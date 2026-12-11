// A data folder, a library and resource packs for the `mas packs` and `mas environment` tests (wave
// U6A): the client jar of 1.21.4 is the synthetic one of session/testing with the pack format of
// 1.21.4 in its version.json (drawn by us, nothing from the game, I-4); the packs are folders and ZIP
// archives written by the tests; the game is the fake agent (I-1: no real render here), prepared by a
// fake `prepareVersion`. Everything lives under the OS temp directory.
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DEFAULT_COLLECTION_PROFILE, type CollectionProfile } from '@mas/contracts'
import {
  createCollection,
  createRenderSession,
  dataFolders,
  initLibrary,
  storePaths,
  type GameLauncherOptions,
  type MinecraftServices,
  type PreparedVersion,
  type Recycler,
  type SessionLauncher,
} from '@mas/core'
import { buildStoredZip, createFakeGame, fakeEntry, syntheticClientJarFiles } from '@mas/core/testing'
import { run } from '../src/cli.ts'
import { systemRenderEngine } from '../src/commands/engine.ts'
import type { CliDependencies } from '../src/commands/shared.ts'

export const VERSION = '1.21.4'
/** The resource pack format of 1.21.4 (its client jar's version.json `pack_version.resource`). */
export const PACK_FORMAT = 46
export const NOW = new Date('2026-12-05T10:00:00Z')
export const DIAMOND_TEXTURE = 'assets/minecraft/textures/item/diamond.png'
/** Wave U6B: the agent family of VERSION in the tests, its Fabric Loader, and the Java of the version. */
export const AGENT_FAMILY = 'fabric-1.21.2-1.21.4'
export const LOADER_VERSION = '0.20.1'
export const JAVA_MAJOR = 21
/** A version whose agent runs Ornithe: it takes no Fabric mod. */
export const ORNITHE_VERSION = '1.8.9'
/** Wave U6C: the NeoForge agent of VERSION (FixtureOptions `neoforge`), its family and NeoForge release. */
export const NEOFORGE_FAMILY = 'neoforge-1.21.2-1.21.4'
export const NEOFORGE_VERSION = '21.4.161'
/** The NeoForge agent's jar as prepareVersion names it: its file name is the agent's name in mods/. */
export const NEOFORGE_AGENT_FILE = 'mas-agent-neoforge-1.21.2-1.21.4.jar'

const FAST_TIMEOUTS = { helloMs: 2000, readyMs: 2000, heartbeatSilenceMs: 1000, stopMs: 500 }

export interface Run {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

export interface CliFixture {
  readonly parent: string
  readonly root: string
  readonly dataDir: string
  /** Every game the command line asked for, with its options (environment included). */
  readonly launched: GameLauncherOptions[]
  /** Wave U6C: every prepareVersion call, with the loader asked for (undefined: the version's own agent). */
  readonly prepared: { readonly version: string; readonly loader: string | undefined }[]
  /** Runs `mas <args>` with the fixture's folders (MAS_DATA_DIR, MAS_CONFIG_DIR, MAS_LIBRARY_DIR). */
  mas(...args: string[]): Promise<Run>
  /** A folder holding a pack: pack.mcmeta of `packFormat` and `files`. */
  packFolder(name: string, packFormat: number, files?: Readonly<Record<string, string>>): Promise<string>
  /** A ZIP archive of a pack: pack.mcmeta of `packFormat` and `files`. */
  packZip(name: string, packFormat: number, files?: Readonly<Record<string, string>>): Promise<string>
  addCollection(id: string, version?: string): Promise<void>
  /** Wave U6B: a jar written by the test: `fabric.mod.json` of `fabric` (none when null) and `files`. */
  modJar(
    name: string,
    fabric: Readonly<Record<string, unknown>> | null,
    files?: Readonly<Record<string, string | Uint8Array>>,
  ): Promise<string>
}

/** A small profile: icons at 32 px, no block view, no entity. */
export function testProfile(): CollectionProfile {
  const profile = structuredClone(DEFAULT_COLLECTION_PROFILE)
  return {
    ...profile,
    render: { ...profile.render, size: 32, supersample: 1 },
    include: { ...profile.include, blockstate: false, entity: false },
  }
}

export interface FixtureOptions {
  /**
   * The agent family `prepareVersion` gives VERSION (default `fake`, the family the fake agent
   * announces, so that a preview renders). AGENT_FAMILY gives the game a Fabric Loader for mods (wave
   * U6B): the game is launched with them, then the fake agent's `fake` is refused (`agent-mismatch`).
   */
  readonly preparedFamily?: string
  /**
   * Wave U6C: VERSION also has a NeoForge agent (NEOFORGE_FAMILY) in agents.json, which
   * `prepareVersion(…, { loader: 'neoforge' })` gives.
   */
  readonly neoforge?: boolean
  /** Wave U6C: the launcher of the games instead of the fake agent's (a loader that refuses the launch). */
  readonly launcher?: (options: GameLauncherOptions) => SessionLauncher
  /** D-243: where `mas collection delete --yes` sends a folder (a fake: never the machine's Recycle Bin). */
  readonly recycle?: Recycler
  /** D-248: the game also lists minecraft:air, whose render fails with this code (none: no such item). */
  readonly airFails?: 'empty_render' | 'unsupported' | 'game_error'
}

const mcmeta = (packFormat: number) => JSON.stringify({ pack: { pack_format: packFormat, description: 'A test pack' } })

export async function cliFixture(options: FixtureOptions = {}): Promise<CliFixture> {
  const parent = await mkdtemp(path.join(tmpdir(), 'cubefolio-cli-u6a-'))
  const root = path.join(parent, 'library')
  await initLibrary(root)
  const dataDir = path.join(parent, 'data')
  const configDir = path.join(parent, 'config')
  const sources = path.join(parent, 'sources')
  await mkdir(sources, { recursive: true })

  // The client jar where the store keeps it: installed, as far as the environment commands can tell.
  const folders = dataFolders(dataDir)
  const files = syntheticClientJarFiles(VERSION)
  files.set(
    'version.json',
    new Uint8Array(Buffer.from(JSON.stringify({ id: VERSION, pack_version: { resource: PACK_FORMAT, data: 61 } }))),
  )
  const clientJar = storePaths(folders.store).clientJar(VERSION)
  await mkdir(path.dirname(clientJar), { recursive: true })
  await writeFile(clientJar, buildStoredZip(files))

  const launched: GameLauncherOptions[] = []
  // Wave U6B: the agents listed for the versions of the tests (agents.json), as ModGame reads them:
  // 1.21.4 and 1.21.5 on a Fabric family, OLD_VERSION on an Ornithe one (no mod).
  const agents = {
    agents: [
      { gameVersions: [VERSION, '1.21.5'], family: AGENT_FAMILY, loader: { kind: 'fabric', version: LOADER_VERSION } },
      { gameVersions: [ORNITHE_VERSION], family: 'legacy-1.8', loader: { kind: 'ornithe', version: LOADER_VERSION } },
      ...(options.neoforge === true
        ? [
            {
              gameVersions: [VERSION],
              family: NEOFORGE_FAMILY,
              loader: { kind: 'neoforge', version: NEOFORGE_VERSION },
            },
          ]
        : []),
    ],
  }
  const services = {
    folders,
    runtime: {},
    instances: {},
    agents,
    catalog: {
      load: () => Promise.reject(new Error('no catalog in the tests')),
    },
  } as unknown as MinecraftServices
  const preparedCalls: { version: string; loader: string | undefined }[] = []
  const prepared = (version: string, loader: string | undefined) =>
    ({
      game: { gameVersion: version, profileId: `fake-${version}`, javaMajor: JAVA_MAJOR },
      agent: {
        entry:
          loader === 'neoforge'
            ? {
                family: NEOFORGE_FAMILY,
                loader: { kind: 'neoforge', version: NEOFORGE_VERSION },
                agentVersion: '0.0.0',
                renderRevision: 0,
                jar: { file: NEOFORGE_AGENT_FILE, sha256: 'a'.repeat(64), size: 1 },
              }
            : {
                family: version === ORNITHE_VERSION ? 'legacy-1.8' : (options.preparedFamily ?? 'fake'),
                loader: { kind: version === ORNITHE_VERSION ? 'ornithe' : 'fabric', version: LOADER_VERSION },
                agentVersion: '0.0.0',
                renderRevision: 0,
                jar: { file: 'mas-agent.jar', sha256: 'b'.repeat(64), size: 1 },
              },
        jarPath: path.join(parent, 'agents', loader === 'neoforge' ? NEOFORGE_AGENT_FILE : 'mas-agent.jar'),
      },
      java: { component: 'fake', version: '0' },
      durationMs: 0,
    }) as unknown as PreparedVersion

  const deps: Partial<CliDependencies> = {
    pathContext: () => ({
      env: { MAS_DATA_DIR: dataDir, MAS_CONFIG_DIR: configDir, MAS_LIBRARY_DIR: root },
      platform: process.platform,
      homeDir: parent,
      cwd: sources,
    }),
    createServices: () => Promise.resolve(services),
    prepareVersion: (_services, version, prepareOptions) => {
      preparedCalls.push({ version, loader: prepareOptions?.loader })
      return Promise.resolve(prepared(version, prepareOptions?.loader))
    },
    createLauncher: (launcherOptions) => {
      launched.push(launcherOptions)
      if (options.launcher !== undefined) return options.launcher(launcherOptions)
      return createFakeGame({
        heartbeatMs: 20,
        agent: {
          entries: [
            fakeEntry({ kind: 'item', id: 'minecraft:stone', isBlock: true, order: 1 }),
            fakeEntry({ kind: 'item', id: 'minecraft:diamond', order: 2 }),
            ...(options.airFails === undefined ? [] : [fakeEntry({ kind: 'item', id: 'minecraft:air', order: 3 })]),
          ],
          ...(options.airFails === undefined
            ? {}
            : {
                renderer: (body: { readonly target: { readonly id: string } }) =>
                  body.target.id === 'minecraft:air'
                    ? {
                        kind: 'failed' as const,
                        code: options.airFails ?? 'empty_render',
                        message: 'the game drew nothing',
                      }
                    : { kind: 'image' as const },
              }),
        },
      })
    },
    render: {
      ...systemRenderEngine,
      createRenderSession: (options) => createRenderSession({ ...options, timeouts: FAST_TIMEOUTS, exitGraceMs: 200 }),
    },
    now: () => NOW,
    onInterrupt: () => () => undefined,
    ...(options.recycle === undefined ? {} : { recycle: options.recycle }),
  }

  const mas = async (...args: string[]): Promise<Run> => {
    let stdout = ''
    let stderr = ''
    const code = await run(
      args,
      {
        stdout: (text) => {
          stdout += text
        },
        stderr: (text) => {
          stderr += text
        },
      },
      deps,
    )
    return { code, stdout, stderr }
  }

  const writeFiles = async (dir: string, packFormat: number, extra: Readonly<Record<string, string>>) => {
    for (const [name, text] of Object.entries({ 'pack.mcmeta': mcmeta(packFormat), ...extra })) {
      const file = path.join(dir, ...name.split('/'))
      await mkdir(path.dirname(file), { recursive: true })
      await writeFile(file, text)
    }
  }

  return {
    parent,
    root,
    dataDir,
    launched,
    prepared: preparedCalls,
    mas,
    async packFolder(name, packFormat, extra = {}) {
      const dir = path.join(sources, name)
      await writeFiles(dir, packFormat, extra)
      return dir
    },
    async packZip(name, packFormat, extra = {}) {
      const entries = Object.entries({ 'pack.mcmeta': mcmeta(packFormat), ...extra })
      const file = path.join(sources, `${name}.zip`)
      await writeFile(
        file,
        buildStoredZip(new Map(entries.map(([entry, text]) => [entry, new Uint8Array(Buffer.from(text, 'utf8'))]))),
      )
      return file
    },
    async addCollection(id, version = VERSION) {
      await createCollection(root, { id, name: id, kind: 'custom', minecraftVersion: version, profile: testProfile() })
    },
    async modJar(name, fabric, extra = {}) {
      const entries = new Map<string, Uint8Array>()
      if (fabric !== null) entries.set('fabric.mod.json', new Uint8Array(Buffer.from(JSON.stringify(fabric), 'utf8')))
      for (const [entry, content] of Object.entries(extra)) {
        entries.set(entry, typeof content === 'string' ? new Uint8Array(Buffer.from(content, 'utf8')) : content)
      }
      const file = path.join(sources, `${name}.jar`)
      await writeFile(file, buildStoredZip(entries))
      return file
    },
  }
}
