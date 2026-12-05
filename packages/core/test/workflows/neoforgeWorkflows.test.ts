// The workflows of a collection of NeoForge mods (wave U6C, D-228, D-231, D-226, D-227, D-233): the
// shared ModGame builder, the loader a change computes from the records (NeoForge: collection.json 1.3
// with `modLoader`; a list of both loaders refused `wrong-loader`, nothing written), the view's support
// of every loader, the checks of the collection's loader, the namespaces of NeoForge records, the
// diagnostics naming NeoForge and asking the caller for NeoForge's log tail, the loader required of a
// prepared game, and the message of a launch NeoForge refused. Every jar here is written by the tests.
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  type CollectionManifest,
  EnvironmentDiagnosticsSchema,
  EnvironmentViewSchema,
  GAME_SOURCE_ID,
  type KeptModLoader,
  type ModRecord,
  modIdOf,
  modSourceId,
  type NeoForgeModRecord,
} from '@mas/contracts'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  collectionAgentLoader,
  EnvironmentError,
  type EnvironmentAccess,
  environmentDiagnostics,
  environmentModChecks,
  environmentModSupport,
  type GameAccess,
  type ModGame,
  modGameOf,
  modLoaderOfRecords,
  namespaceOwner,
  noModGame,
  renderFailureMessage,
  type ResolvedEnvironment,
  setEnvironment,
  WorkflowError,
} from '../../src/index.ts'
import { resolveEnvironment } from '../../src/environments/environment.ts'
import { assertEnvironment } from '../../src/workflows/context.ts'
import { openPlanResources } from '../../src/workflows/preview.ts'
import { writeIn } from '../environments/modFixtures.ts'
import { libraryJar, neoforgeJar } from '../environments/neoforgeFixtures.ts'
import { filesOf } from '../export/exportFixture.ts'
import { tempLibrary } from '../library/libraryFixture.ts'
import { IMAGES, integrated, manifestText, type PackSet, packSet, VERSION } from './environmentFixture.ts'
import { MOD_GAME, type ModSet, modRefOf, modSet } from './modWorkflowFixture.ts'
import { DIAMOND_TEXTURE, environmentOf, gameAccess, importMod, modRef, workflowFixture } from './workflowFixture.ts'

/** The NeoForge agent of 1.21.4 (D-228: NeoForge 21.4.161, FancyModLoader 6.0.18). */
const NEOFORGE_GAME: ModGame = {
  version: VERSION,
  family: 'neoforge-1.21.2-1.21.4',
  loader: { kind: 'neoforge', version: '21.4.161' },
  javaMajor: 21,
  agentModId: 'mas_agent',
  fmlVersion: '6.0.18',
}

const png = Buffer.from('89504e470d0a1a0a', 'hex')

let packs: PackSet
let mods: ModSet
/** u6c_gems and u6c_extra in one jar, assets in u6c_gems, a Jar-in-Jar mod u6c_core and a library. */
let gems: NeoForgeModRecord
/** u6c_alpha, no assets. */
let alpha: NeoForgeModRecord

beforeAll(async () => {
  packs = await packSet()
  mods = await modSet()
  const keep = async (file: string, bytes: Buffer) =>
    (await mods.store.importJar(await writeIn(mods.dataDir, file, bytes))).mod as NeoForgeModRecord
  gems = await keep(
    'u6c-gems-1.0.0.jar',
    neoforgeJar(
      [{ modId: 'u6c_gems', displayName: 'U6C Gems' }, { modId: 'u6c_extra' }],
      { 'assets/u6c_gems/textures/item/ruby.png': png },
      {
        'META-INF/jarjar/u6c-core.jar': {
          bytes: neoforgeJar({ modId: 'u6c_core' }, { 'assets/u6c_core/textures/item/shard.png': png }),
          group: 'com.example',
          artifact: 'u6c-core',
          version: '1.0.0',
        },
        'META-INF/jarjar/u6c-lib.jar': {
          bytes: libraryJar('u6clib'),
          group: 'com.example',
          artifact: 'u6c-lib',
          version: '2.0.0',
        },
      },
    ),
  )
  alpha = await keep('u6c-alpha-1.0.0.jar', neoforgeJar({ modId: 'u6c_alpha', displayName: 'U6C Alpha' }))
}, 60_000)

const access = (overrides: Partial<EnvironmentAccess> = {}): EnvironmentAccess => ({
  store: packs.store,
  clientJar: packs.jar,
  modStore: mods.store,
  modGame: MOD_GAME,
  neoforgeModGame: NEOFORGE_GAME,
  ...overrides,
})

const element = { key: 'inventory/minecraft:stone', path: 'blocks/stone.png', image: IMAGES.stone }

async function contents(dir: string): Promise<Map<string, string>> {
  const result = new Map<string, string>()
  for (const file of (await filesOf(dir)).filter((name) => !name.startsWith('METADATA/journals/'))) {
    result.set(file, await readFile(path.join(dir, ...file.split('/')), 'base64'))
  }
  return result
}

const approvals = async () =>
  Object.fromEntries((await mods.store.list()).mods.map((record) => [record.fileName, record.approvedAt]))

async function refusal(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error('not refused')
    },
    (error: unknown) => error,
  )
}

describe('the shared ModGame builder', () => {
  it('gives a Fabric agent the U6B game, a NeoForge agent its loader and FML, and no game without agent', () => {
    expect(
      modGameOf('1.21.4', { family: 'fabric-1.21.2-1.21.4', loader: { kind: 'fabric', version: '0.20.1' } }, 21),
    ).toEqual(MOD_GAME)
    const neoforge = { family: 'neoforge-1.21.2-1.21.4', loader: { kind: 'neoforge' as const, version: '21.4.161' } }
    expect(modGameOf('1.21.4', neoforge, 21, '6.0.18')).toEqual(NEOFORGE_GAME)
    // Without the FML version the checks take the pinned release's (neoforgeChecks.ts): no key.
    expect(modGameOf('1.21.4', neoforge, 21)).not.toHaveProperty('fmlVersion')
    // A Fabric agent never carries an FML version.
    expect(
      modGameOf('1.21.4', { family: 'fabric-1.21.2-1.21.4', loader: { kind: 'fabric', version: '0.20.1' } }, 21, '6.0'),
    ).not.toHaveProperty('fmlVersion')
    expect(modGameOf('1.8.9', null, 8)).toBeNull()
    expect(modGameOf('26.2', { family: 'test', loader: { kind: 'fabric', version: '0.20.1' } }, 21)).toBeNull()
    expect(noModGame('1.8.9')).toEqual({
      version: '1.8.9',
      family: null,
      loader: null,
      javaMajor: null,
      agentModId: null,
    })
  })

  it('prepares a NeoForge collection with the NeoForge agent, any other with the version own agent', () => {
    const mod = [{ sha256: 'a'.repeat(64), name: 'A' }]
    expect(collectionAgentLoader({ mods: mod, modLoader: 'neoforge' })).toBe('neoforge')
    expect(collectionAgentLoader({ mods: mod })).toBeUndefined()
    expect(collectionAgentLoader({})).toBeUndefined()
  })

  it('reads the loader of a list from its records', () => {
    expect(modLoaderOfRecords([gems, alpha])).toBe('neoforge')
    expect(modLoaderOfRecords([mods.gems, null])).toBe('fabric')
    expect(modLoaderOfRecords([gems, mods.gems])).toBe('mixed')
    expect(modLoaderOfRecords([null])).toBeNull()
  })

  it('lists every loader the version offers, and describes the collection one', () => {
    const both = environmentModSupport(access(), 'neoforge')
    expect(both).toEqual({
      supported: true,
      family: 'neoforge-1.21.2-1.21.4',
      loader: { kind: 'neoforge', version: '21.4.161' },
      java: 21,
      modLoader: 'neoforge',
      loaders: [
        { kind: 'fabric', family: 'fabric-1.21.2-1.21.4', version: '0.20.1' },
        { kind: 'neoforge', family: 'neoforge-1.21.2-1.21.4', version: '21.4.161' },
      ],
    })
    expect(environmentModSupport(access({ neoforgeModGame: null }), 'neoforge')).toMatchObject({
      supported: false,
      family: null,
      modLoader: 'neoforge',
      loaders: [{ kind: 'fabric' }],
    })
    expect(environmentModSupport(access(), 'fabric')).toMatchObject({ supported: true, family: 'fabric-1.21.2-1.21.4' })
  })
})

describe('a change with NeoForge mods', () => {
  it('writes 1.3 with modLoader, approves them, and the view says NeoForge', async () => {
    const root = await tempLibrary()
    await integrated(root, { id: 'neo', name: 'Neo', elements: [element] })
    const view = await setEnvironment(
      root,
      'neo',
      { resourcePacks: [], mods: [modRefOf(gems), modRefOf(alpha)], confirm: true },
      access(),
    )
    expect(EnvironmentViewSchema.parse(view)).toEqual(view)
    const manifest = JSON.parse(await manifestText(root, 'neo')) as CollectionManifest
    expect(manifest.formatVersion).toBe('1.3')
    expect(manifest.profile.modLoader).toBe('neoforge')
    expect(view.modSupport).toMatchObject({ modLoader: 'neoforge', supported: true, family: 'neoforge-1.21.2-1.21.4' })
    // Sorted by mod id; namespaces from the assets until elements are drawn.
    expect(view.mods.map((mod) => [mod.record && modIdOf(mod.record), mod.namespaces])).toEqual([
      ['u6c_alpha', []],
      ['u6c_gems', ['u6c_core', 'u6c_gems']],
    ])
    expect(await approvals()).toMatchObject({ 'u6c-gems-1.0.0.jar': expect.any(String) as unknown })
    // NeoForge checks of the collection's loader: no wrong-loader, no unsupported.
    const codes = view.modChecks.checks.map((check) => check.code)
    expect(codes).not.toContain('wrong-loader')
    expect(codes).not.toContain('mods-not-supported')

    // A change of the packs alone keeps the loader; Fabric mods instead: 1.2 and no key.
    await setEnvironment(root, 'neo', { resourcePacks: [], confirm: true }, access())
    expect((JSON.parse(await manifestText(root, 'neo')) as CollectionManifest).profile.modLoader).toBe('neoforge')
    await setEnvironment(root, 'neo', { resourcePacks: [], mods: [modRefOf(mods.gems)], confirm: true }, access())
    const fabric = JSON.parse(await manifestText(root, 'neo')) as CollectionManifest
    expect(fabric.formatVersion).toBe('1.2')
    expect('modLoader' in fabric.profile).toBe(false)
  })

  it('refuses a list of both loaders with wrong-loader, and NeoForge mods without NeoForge agent', async () => {
    const root = await tempLibrary()
    const dir = await integrated(root, { id: 'both', name: 'Both', elements: [element] })
    const before = await contents(dir)
    const approved = await approvals()
    const mixed = await refusal(
      setEnvironment(
        root,
        'both',
        { resourcePacks: [], mods: [modRefOf(alpha), modRefOf(mods.loader)], confirm: true },
        access(),
      ),
    )
    expect(mixed).toBeInstanceOf(EnvironmentError)
    expect((mixed as EnvironmentError).problem).toBe('mod-checks')
    const wrong = (mixed as EnvironmentError).modChecks?.checks.filter((check) => check.code === 'wrong-loader') ?? []
    // The collection has no mod (Fabric by default): the NeoForge mod is the one of the wrong loader.
    expect(wrong.map((check) => check.mod?.sha256)).toEqual([alpha.sha256])
    expect((mixed as EnvironmentError).mod).toEqual(modRefOf(alpha))
    // U6C R-4: the message says the list mixes the two loaders, naming each side, blaming neither.
    expect((mixed as EnvironmentError).message).toContain(
      `the list mixes Fabric mods (${modRefOf(mods.loader).name}) and NeoForge mods (${modRefOf(alpha).name}): ` +
        'the mods of one collection are all Fabric mods or all NeoForge mods; keep the mods of one loader',
    )
    expect((mixed as EnvironmentError).message).not.toContain("this collection's mods are")

    const unsupported = await refusal(
      setEnvironment(
        root,
        'both',
        { resourcePacks: [], mods: [modRefOf(alpha)], confirm: true },
        access({ neoforgeModGame: null }),
      ),
    )
    expect((unsupported as EnvironmentError).problem).toBe('mods-not-supported')
    expect(await contents(dir)).toEqual(before)
    expect(await approvals()).toEqual(approved)
  })

  it('checks a list being edited with its own loader, and a list of both with wrong-loader', async () => {
    const root = await tempLibrary()
    await integrated(root, { id: 'edit', name: 'Edit', elements: [element] })
    const own = await environmentModChecks(root, { collectionId: 'edit', mods: [modRefOf(alpha)] }, access())
    expect(own.checks.map((check) => check.code)).not.toContain('wrong-loader')
    const both = await environmentModChecks(
      root,
      { collectionId: 'edit', mods: [modRefOf(alpha), modRefOf(mods.gems)] },
      access(),
    )
    expect(both.launchable).toBe(false)
    expect(both.checks.filter((check) => check.code === 'wrong-loader').map((check) => check.mod?.sha256)).toEqual([
      alpha.sha256,
    ])
  })
})

describe('the namespaces of NeoForge records (D-226)', () => {
  it('owns every [[mods]] modId first, then its Jar-in-Jar mods, then its assets', () => {
    const records: ModRecord[] = [gems, alpha, mods.gems]
    expect(namespaceOwner('u6c_extra', records)?.sha256).toBe(gems.sha256)
    expect(namespaceOwner('u6c_core', records)?.sha256).toBe(gems.sha256)
    expect(namespaceOwner('u6c_alpha', records)?.sha256).toBe(alpha.sha256)
    // A plain library nested by Jar-in-Jar claims no namespace.
    expect(namespaceOwner('u6clib', records)).toBeNull()
    expect(namespaceOwner('minecraft', records)).toBeNull()
  })
})

describe('the diagnostics of a NeoForge collection (D-227)', () => {
  it('names NeoForge, each NeoForge mod with its entries and nested jars, and asks for its log tail', async () => {
    const root = await tempLibrary()
    await integrated(root, { id: 'neo', name: 'Neo', elements: [element] })
    await setEnvironment(root, 'neo', { resourcePacks: [], mods: [modRefOf(gems)], confirm: true }, access())
    const asked: KeptModLoader[] = []
    const diagnostics = await environmentDiagnostics(
      root,
      { collectionId: 'neo' },
      access({
        logTail: (loader) => {
          asked.push(loader)
          return Promise.resolve('[12:00:00] [main/INFO] [n.n.f.l.FMLLoader/]: Starting FancyModLoader version 6.0.18')
        },
      }),
    )
    expect(EnvironmentDiagnosticsSchema.parse(diagnostics)).toEqual(diagnostics)
    expect(asked).toEqual(['neoforge'])
    const text = diagnostics.text
    expect(text).toContain('Agent family: neoforge-1.21.2-1.21.4\nLoader: NeoForge 21.4.161\n')
    expect(text).toContain(`- U6C Gems (u6c_gems 1.0.0), file u6c-gems-1.0.0.jar, NeoForge\n  SHA-256: ${gems.sha256}`)
    expect(text).toContain('  Language loader: javafml [1,); license: MIT;')
    expect(text).toContain('  also: u6c_extra 1.0.0\n')
    expect(text).toContain(
      '  nested: META-INF/jarjar/u6c-core.jar: u6c_core 1.0.0, Jar-in-Jar com.example:u6c-core 1.0.0 in [1.0.0,)',
    )
    expect(text).toContain(
      '  nested: META-INF/jarjar/u6c-lib.jar: library, Jar-in-Jar com.example:u6c-lib 2.0.0 in [2.0.0,)',
    )
    expect(text).toContain(
      'Game log (last lines of logs/latest.log about NeoForge, FancyModLoader, Mixin and errors):\n',
    )
    expect(text).not.toContain('Fabric')
  })

  it('asks a Fabric collection for the Fabric tail', async () => {
    const root = await tempLibrary()
    await integrated(root, { id: 'fab', name: 'Fab', elements: [element] })
    const asked: KeptModLoader[] = []
    await environmentDiagnostics(
      root,
      { collectionId: 'fab' },
      access({
        logTail: (loader) => {
          asked.push(loader)
          return Promise.resolve(null)
        },
      }),
    )
    expect(asked).toEqual(['fabric'])
  })
})

describe('the loader of a prepared game (assertEnvironment)', () => {
  const manifestOf = async (root: string, id: string) => JSON.parse(await manifestText(root, id)) as CollectionManifest
  const game = (family: string, environment: ResolvedEnvironment | null): GameAccess => ({
    version: VERSION,
    clientJar: packs.jar,
    agent: { family, renderRevision: 1 },
    environment,
    sessionsDir: mods.dataDir,
    openSession: () => {
      throw new Error('never launched here')
    },
  })
  const environmentOf = (loader: KeptModLoader | undefined, record: ModRecord): ResolvedEnvironment => ({
    id: 'env-test',
    version: VERSION,
    packs: [],
    mods: [
      {
        ref: modRefOf(record),
        record,
        jarPath: '',
        nestedJarPaths: {},
        sourceId: `mod-${record.sha256.slice(0, 12)}`,
      },
    ],
    ...(loader === undefined ? {} : { modLoader: loader }),
  })

  it('takes a NeoForge collection only with its NeoForge agent and environment', async () => {
    const root = await tempLibrary()
    await integrated(root, { id: 'neo', name: 'Neo', elements: [element] })
    await setEnvironment(root, 'neo', { resourcePacks: [], mods: [modRefOf(alpha)], confirm: true }, access())
    const manifest = await manifestOf(root, 'neo')
    expect(() =>
      assertEnvironment(manifest, game('neoforge-1.21.2-1.21.4', environmentOf('neoforge', alpha))),
    ).not.toThrow()
    for (const wrong of [
      game('fabric-1.21.2-1.21.4', environmentOf('neoforge', alpha)),
      game('neoforge-1.21.2-1.21.4', environmentOf(undefined, alpha)),
    ]) {
      const error = (() => {
        try {
          assertEnvironment(manifest, wrong)
        } catch (caught) {
          return caught
        }
        return null
      })()
      expect(error).toBeInstanceOf(WorkflowError)
      expect((error as WorkflowError).code).toBe('invalid-input')
      expect((error as WorkflowError).message).toMatch(/renders with NeoForge mods .* prepare the game again/)
    }
  })

  it('refuses the NeoForge agent for a collection without NeoForge mods', async () => {
    const root = await tempLibrary()
    await integrated(root, { id: 'plain', name: 'Plain', elements: [element] })
    const manifest = await manifestOf(root, 'plain')
    expect(() => assertEnvironment(manifest, game('fabric-1.21.2-1.21.4', null))).not.toThrow()
    expect(() => assertEnvironment(manifest, game('neoforge-1.21.2-1.21.4', null))).toThrow(WorkflowError)
  })
})

describe('the resources of a plan with NeoForge mods (D-234)', () => {
  it('reads every NeoForge mod assets without any resource loader mod; Fabric mods stay unread', async () => {
    const fixture = await workflowFixture()
    const keep = async (bytes: Buffer) => {
      const file = path.join(fixture.parent, `${createHash('sha256').update(bytes).digest('hex')}.jar`)
      await writeFile(file, bytes)
      const { mod } = await fixture.mods.importJar(file)
      await fixture.mods.approve([mod.sha256], new Date('2026-12-05T10:00:00Z'))
      return mod
    }
    const neo = await keep(neoforgeJar({ modId: 'u6c_gems' }, { [DIAMOND_TEXTURE]: png }))
    const fabric = await importMod(fixture, { id: 'u6b_gems', name: 'U6B Gems' }, { [DIAMOND_TEXTURE]: png })
    const neoEnvironment = await resolveEnvironment(fixture.packs, [], VERSION, fixture.clientJar, {
      store: fixture.mods,
      refs: [modRef(neo)],
      game: NEOFORGE_GAME,
      loader: 'neoforge',
    })
    const fabricEnvironment = await environmentOf(fixture, [], [modRef(fabric)])
    const opened = await openPlanResources(gameAccess(fixture, { environment: neoEnvironment }))
    try {
      expect(opened.layered?.providers(DIAMOND_TEXTURE)).toEqual([modSourceId(neo.sha256), GAME_SOURCE_ID])
    } finally {
      await opened.close()
    }
    const unread = await openPlanResources(gameAccess(fixture, { environment: fabricEnvironment }))
    try {
      expect(unread.layered?.providers(DIAMOND_TEXTURE)).toEqual([GAME_SOURCE_ID])
    } finally {
      await unread.close()
    }
  })
})

describe('a launch NeoForge refused (D-233)', () => {
  it('gives NeoForge sentence and what to do, never "run it again"', () => {
    const message = renderFailureMessage(
      'session-1',
      'neo',
      {
        code: 'game_crashed',
        message: 'the Minecraft client crashed: Mod u6c_gems requires u6c_absent 1.0 or above',
        crash: 'neoforge-loader',
      },
      'C:/sessions/session-1',
    )
    expect(message).toContain('NeoForge refused to start the game: Mod u6c_gems requires u6c_absent 1.0 or above. ')
    expect(message).toContain('Running it again changes nothing')
  })
})
