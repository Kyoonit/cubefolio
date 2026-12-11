// A library, a data folder and a fake game for the workflow tests (wave U6A): the client jar is the
// synthetic one of session/testing (drawn by us, nothing from the game, I-4) with the pack format of
// 1.21.4 in its version.json; the resource packs are built by the tests; the game is the fake agent
// (I-1: no real render here). Everything lives under the OS temp directory.
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  assetKey,
  COLLECTION_MANIFEST_FILE,
  type CollectionManifest,
  CollectionManifestSchema,
  type CollectionProfile,
  collectionFormatVersion,
  DEFAULT_COLLECTION_PROFILE,
  type InventoryEntry,
  type ModRecord,
  type ModRef,
  type ResourcePackRecord,
  type ResourcePackRef,
  sortModRefs,
} from '@mas/contracts'
import { resolveEnvironment } from '../../src/environments/environment.ts'
import { createModStore } from '../../src/environments/modStore.ts'
import { createPackStore } from '../../src/environments/packStore.ts'
import type { ModGame, ModStore, PackStore, ResolvedEnvironment } from '../../src/environments/types.ts'
import { createCollection, readCollectionManifest } from '../../src/library/collection.ts'
import { initLibrary } from '../../src/library/library.ts'
import { runTransaction } from '../../src/library/transaction.ts'
import { createRenderSession } from '../../src/session/renderSession.ts'
import {
  buildStoredZip,
  createFakeGame,
  type FakeGame,
  fakeEntityEntry,
  fakeEntry,
  syntheticClientJarFiles,
} from '../../src/session/testing/index.ts'
import { decideElements } from '../../src/workflows/decisions.ts'
import { integrateCollection } from '../../src/workflows/integrate.ts'
import { previewCollection } from '../../src/workflows/preview.ts'
import { regenerateCollection } from '../../src/workflows/regenerate.ts'
import type { GameAccess, IntegrateResult, PreviewResult, WorkflowEnv } from '../../src/workflows/types.ts'
import { type FabricJson, fabricJar } from '../environments/modFixtures.ts'
import { mcmeta, packZip } from '../environments/packFixtures.ts'

export const VERSION = '1.21.4'
/** The resource pack format of 1.21.4 (its client jar's version.json `pack_version.resource`). */
export const PACK_FORMAT = 46
export const GENERATOR = { name: 'cubefolio-test', version: '1.0.0' } as const
export const NOW = new Date('2026-12-05T10:00:00Z')
export const ENV: WorkflowEnv = { generator: GENERATOR, now: () => NOW }

/** Stone and diamond (files of the synthetic jar), and a zombie (an entity: drawn by code, no file). */
export const ENTRIES = [
  fakeEntry({ kind: 'item', id: 'minecraft:stone', isBlock: true, order: 1 }),
  fakeEntry({ kind: 'item', id: 'minecraft:diamond', order: 2 }),
  fakeEntityEntry({ id: 'minecraft:zombie', rgb: [60, 140, 70], extent: 2 }),
]
export const STONE = 'inventory/minecraft:stone'
export const DIAMOND = 'inventory/minecraft:diamond'
export const ZOMBIE = 'entity/minecraft:zombie'
export const DIAMOND_TEXTURE = 'assets/minecraft/textures/item/diamond.png'

const FAST_TIMEOUTS = { helloMs: 2000, readyMs: 2000, heartbeatSilenceMs: 1000, stopMs: 500 }

export interface WorkflowFixture {
  /** The folder holding everything below. */
  readonly parent: string
  readonly root: string
  readonly dataDir: string
  readonly sessionsDir: string
  readonly clientJar: string
  readonly packs: PackStore
  /** Wave U6B: the mod store of the data folder. */
  readonly mods: ModStore
}

export async function workflowFixture(): Promise<WorkflowFixture> {
  const parent = await mkdtemp(path.join(tmpdir(), 'cubefolio-u6a-workflow-'))
  const root = path.join(parent, 'library')
  await initLibrary(root)
  const dataDir = path.join(parent, 'data')
  const sessionsDir = path.join(dataDir, 'sessions')
  await mkdir(sessionsDir, { recursive: true })
  const files = syntheticClientJarFiles(VERSION)
  files.set(
    'version.json',
    new Uint8Array(Buffer.from(JSON.stringify({ id: VERSION, pack_version: { resource: PACK_FORMAT, data: 61 } }))),
  )
  const clientJar = path.join(parent, `${VERSION}.jar`)
  await writeFile(clientJar, buildStoredZip(files))
  return {
    parent,
    root,
    dataDir,
    sessionsDir,
    clientJar,
    packs: createPackStore({ dataDir, now: () => NOW }),
    mods: createModStore({ dataDir, now: () => NOW }),
  }
}

/**
 * A small profile: icons and entity portraits at 32 px, no block view. `mods` (wave U6B) is written
 * only when not empty, as the environment workflow writes it (D-219).
 */
export function testProfile(
  resourcePacks: readonly ResourcePackRef[] = [],
  mods: readonly ModRef[] = [],
): CollectionProfile {
  const profile = structuredClone(DEFAULT_COLLECTION_PROFILE)
  return {
    ...profile,
    render: { ...profile.render, size: 32, supersample: 1 },
    include: { ...profile.include, blockstate: false },
    resourcePacks: [...resourcePacks],
    ...(mods.length === 0 ? {} : { mods: sortModRefs(mods) }),
  }
}

export async function addCollection(
  fixture: WorkflowFixture,
  id: string,
  resourcePacks: readonly ResourcePackRef[] = [],
  mods: readonly ModRef[] = [],
): Promise<CollectionManifest> {
  return createCollection(fixture.root, {
    id,
    name: id,
    kind: 'custom',
    minecraftVersion: VERSION,
    profile: testProfile(resourcePacks, mods),
  })
}

/** Absolute folder of a collection (library.json). */
export async function collectionDir(fixture: WorkflowFixture, id: string): Promise<string> {
  const library = JSON.parse(await readFile(path.join(fixture.root, 'library.json'), 'utf8')) as {
    collections: { id: string; path: string }[]
  }
  const entry = library.collections.find((collection) => collection.id === id)
  if (entry === undefined) throw new Error(`no ${id} in library.json`)
  return path.join(fixture.root, ...entry.path.split('/'))
}

/** Writes `profile.resourcePacks` of a collection as the environment workflow would (test only). */
export async function setPacks(fixture: WorkflowFixture, id: string, refs: readonly ResourcePackRef[]): Promise<void> {
  const dir = await collectionDir(fixture, id)
  const manifest = await readCollectionManifest(dir)
  const profile = { ...manifest.profile, resourcePacks: [...refs] }
  const next = CollectionManifestSchema.parse({
    ...manifest,
    formatVersion: collectionFormatVersion(profile),
    profile,
  })
  await runTransaction(dir, {
    operation: 'metadata',
    steps: [{ op: 'write', to: COLLECTION_MANIFEST_FILE, data: `${JSON.stringify(next, null, 2)}\n` }],
  })
}

/** Keeps a pack of `files` (besides its pack.mcmeta) in the fixture's store. */
export async function importPack(
  fixture: WorkflowFixture,
  name: string,
  files: Readonly<Record<string, Uint8Array | string>>,
  packFormat = PACK_FORMAT,
): Promise<ResourcePackRecord> {
  const zip = path.join(fixture.parent, `${name}.zip`)
  await writeFile(zip, packZip({ 'pack.mcmeta': mcmeta({ pack_format: packFormat }), ...files }))
  return (await fixture.packs.import(zip, 'zip')).pack
}

export function packRef(record: ResourcePackRecord, allowIncompatible = false): ResourcePackRef {
  return { sha256: record.sha256, name: record.name, allowIncompatible }
}

/** Writes `profile.mods` of a collection as the environment workflow would (test only; D-219). */
export async function setMods(fixture: WorkflowFixture, id: string, refs: readonly ModRef[]): Promise<void> {
  const dir = await collectionDir(fixture, id)
  const manifest = await readCollectionManifest(dir)
  const { mods: _dropped, ...rest } = manifest.profile
  const profile = refs.length === 0 ? rest : { ...rest, mods: sortModRefs(refs) }
  const next = CollectionManifestSchema.parse({ ...manifest, formatVersion: collectionFormatVersion(profile), profile })
  await runTransaction(dir, {
    operation: 'metadata',
    steps: [{ op: 'write', to: COLLECTION_MANIFEST_FILE, data: `${JSON.stringify(next, null, 2)}\n` }],
  })
}

/**
 * The game a 1.21.4 Fabric agent gives mods (wave U6B): Fabric Loader 0.20.1, Java 21, as the engine
 * builds it from the agent entry of the version.
 */
export const MOD_GAME: ModGame = {
  version: VERSION,
  family: 'fabric-1.21.2-1.21.4',
  loader: { kind: 'fabric', version: '0.20.1' },
  javaMajor: 21,
  agentModId: 'cubefolio-agent',
}

/**
 * Keeps a Fabric mod made by the test (modFixtures' fabricJar: our own bytes, never a real mod) in
 * the fixture's store, accepted to run (D-225).
 */
export async function importMod(
  fixture: WorkflowFixture,
  fields: FabricJson,
  files: Readonly<Record<string, Uint8Array | string>> = {},
  nested: Readonly<Record<string, Uint8Array>> = {},
): Promise<ModRecord> {
  const file = path.join(fixture.parent, `${fields.id}-${String(Math.random()).slice(2)}.jar`)
  await writeFile(file, fabricJar(fields, files, nested))
  const { mod } = await fixture.mods.importJar(file)
  await fixture.mods.approve([mod.sha256], NOW)
  return (await fixture.mods.get(mod.sha256)) ?? mod
}

export function modRef(record: ModRecord): ModRef {
  return { sha256: record.sha256, name: record.name }
}

/**
 * The environment of `refs` and `mods` (at least one of them) for 1.21.4, resolved as the engine does
 * (lot A; mods: wave U6B). Without mods, exactly the U6A call.
 */
export async function environmentOf(
  fixture: WorkflowFixture,
  refs: readonly ResourcePackRef[],
  mods: readonly ModRef[] = [],
): Promise<ResolvedEnvironment> {
  const environment =
    mods.length === 0
      ? await resolveEnvironment(fixture.packs, refs, VERSION, fixture.clientJar)
      : await resolveEnvironment(fixture.packs, refs, VERSION, fixture.clientJar, {
          store: fixture.mods,
          refs: mods,
          game: MOD_GAME,
        })
  if (environment === null) throw new Error('no environment without packs or mods')
  return environment
}

/**
 * What the game draws for an element without model or texture: its magenta and black checkerboard
 * (#F800F8 / #000000, MISSING_TEXTURE_PIXEL), here 4-pixel squares inside a 2-pixel transparent margin.
 */
export function missingTextureImage(size: number): { width: number; height: number; data: Uint8Array } {
  const data = new Uint8Array(size * size * 4)
  for (let y = 2; y < size - 2; y++) {
    for (let x = 2; x < size - 2; x++) {
      const magenta = (Math.floor(x / 4) + Math.floor(y / 4)) % 2 === 0
      data.set(magenta ? [248, 0, 248, 255] : [0, 0, 0, 255], (y * size + x) * 4)
    }
  }
  return { width: size, height: size, data }
}

export interface TestGame extends GameAccess {
  readonly fake: FakeGame
}

/**
 * The fake game of 1.21.4 with `environment`; the asset keys of `failing` answer `game_error`;
 * `onRender` is called before each job is answered. The default drawings of the fake agent never
 * depend on the packs: what the tests check is what the workflows read and write around the render.
 */
export function gameAccess(
  fixture: WorkflowFixture,
  options: {
    readonly environment?: ResolvedEnvironment | null
    readonly failing?: readonly string[]
    readonly onRender?: (key: string) => void
    readonly renderDelayMs?: number
    /** The enumeration (default ENTRIES); wave U6B adds the elements of mods. */
    readonly entries?: readonly InventoryEntry[]
    /** Asset keys drawn as the game's missing-texture checkerboard (a mod whose files the game never read). */
    readonly checkerboard?: readonly string[]
    /** D-248: asset keys that fail with the agent code given (`empty_render`, `unsupported`…). */
    readonly failures?: Readonly<Record<string, 'empty_render' | 'unsupported' | 'game_error'>>
  } = {},
): TestGame {
  const failing = new Set(options.failing ?? [])
  const checkerboard = new Set(options.checkerboard ?? [])
  const failures = new Map(Object.entries(options.failures ?? {}))
  const fake = createFakeGame({
    heartbeatMs: 20,
    agent: {
      entries: options.entries ?? ENTRIES,
      renderer: (body) => {
        const key = assetKey(body.target.render, body.target.id, body.target.variant ?? null, body.camera)
        options.onRender?.(key)
        if (checkerboard.has(key)) return { kind: 'image', image: missingTextureImage(body.canvas.size) }
        const code = failures.get(key)
        if (code !== undefined) return { kind: 'failed', code, message: `${code} on purpose by the test` }
        return failing.has(key)
          ? { kind: 'failed', code: 'game_error', message: 'failed on purpose by the test' }
          : { kind: 'image' }
      },
      ...(options.renderDelayMs === undefined ? {} : { renderDelayMs: options.renderDelayMs }),
    },
  })
  return {
    fake,
    version: VERSION,
    clientJar: fixture.clientJar,
    agent: { family: 'fake', renderRevision: 0 },
    ...(options.environment === undefined ? {} : { environment: options.environment }),
    sessionsDir: fixture.sessionsDir,
    openSession: (attempt, sessionDir, sessionId) =>
      createRenderSession({
        launcher: fake,
        sessionDir,
        id: `${sessionId}-${attempt}`,
        timeouts: FAST_TIMEOUTS,
        exitGraceMs: 200,
      }),
    run: { manifestIntervalMs: 20, abortDrainMs: 2000 },
  }
}

/**
 * A preview (or, with `keys`, a regeneration of those elements only), every new and updated element
 * accepted, then the integration.
 */
export async function previewAndIntegrate(
  fixture: WorkflowFixture,
  id: string,
  game: GameAccess,
  keys?: readonly string[],
): Promise<{ preview: PreviewResult; integration: IntegrateResult }> {
  const preview =
    keys === undefined
      ? await previewCollection({ library: fixture.root, collection: id, game }, ENV)
      : await regenerateCollection({ library: fixture.root, collection: id, game, scope: { keys: [...keys] } }, ENV)
  if (preview.counts.new + preview.counts.updated > 0) {
    await decideElements(
      {
        library: fixture.root,
        collection: id,
        selection: { allNew: true, allUpdated: true },
        decision: 'accepted',
      },
      ENV,
    )
  }
  const integration = await integrateCollection({ library: fixture.root, collection: id, confirm: true }, ENV)
  return { preview, integration }
}

export async function readText(dir: string, relative: string): Promise<string> {
  return readFile(path.join(dir, ...relative.split('/')), 'utf8')
}

export async function readJson<T = Record<string, unknown>>(dir: string, relative: string): Promise<T> {
  return JSON.parse(await readText(dir, relative)) as T
}

export function sha256Text(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

/** Every file under `dir`, relative with `/`, with the SHA-256 of its bytes. */
export async function filesOf(dir: string): Promise<Record<string, string>> {
  const files: Record<string, string> = {}
  const walk = async (relative: string): Promise<void> => {
    let names: string[]
    try {
      names = await readdir(path.join(dir, ...relative.split('/').filter(Boolean)))
    } catch {
      return
    }
    for (const name of names.sort()) {
      const child = relative === '' ? name : `${relative}/${name}`
      const full = path.join(dir, ...child.split('/'))
      if ((await stat(full)).isDirectory()) await walk(child)
      else
        files[child] = createHash('sha256')
          .update(await readFile(full))
          .digest('hex')
    }
  }
  await walk('')
  return files
}
