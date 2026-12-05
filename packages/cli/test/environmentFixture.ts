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
  /** Runs `mas <args>` with the fixture's folders (MAS_DATA_DIR, MAS_CONFIG_DIR, MAS_LIBRARY_DIR). */
  mas(...args: string[]): Promise<Run>
  /** A folder holding a pack: pack.mcmeta of `packFormat` and `files`. */
  packFolder(name: string, packFormat: number, files?: Readonly<Record<string, string>>): Promise<string>
  /** A ZIP archive of a pack: pack.mcmeta of `packFormat` and `files`. */
  packZip(name: string, packFormat: number, files?: Readonly<Record<string, string>>): Promise<string>
  addCollection(id: string): Promise<void>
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

const mcmeta = (packFormat: number) => JSON.stringify({ pack: { pack_format: packFormat, description: 'A test pack' } })

export async function cliFixture(): Promise<CliFixture> {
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
  const services = {
    folders,
    runtime: {},
    instances: {},
    catalog: {
      load: () => Promise.reject(new Error('no catalog in the tests')),
    },
  } as unknown as MinecraftServices
  const prepared = (version: string) =>
    ({
      game: { gameVersion: version, profileId: `fake-${version}` },
      agent: { entry: { family: 'fake', agentVersion: '0.0.0', renderRevision: 0 } },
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
    prepareVersion: (_services, version) => Promise.resolve(prepared(version)),
    createLauncher: (options) => {
      launched.push(options)
      return createFakeGame({
        heartbeatMs: 20,
        agent: {
          entries: [
            fakeEntry({ kind: 'item', id: 'minecraft:stone', isBlock: true, order: 1 }),
            fakeEntry({ kind: 'item', id: 'minecraft:diamond', order: 2 }),
          ],
        },
      })
    },
    render: {
      ...systemRenderEngine,
      createRenderSession: (options) => createRenderSession({ ...options, timeouts: FAST_TIMEOUTS, exitGraceMs: 200 }),
    },
    now: () => NOW,
    onInterrupt: () => () => undefined,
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
    async addCollection(id) {
      await createCollection(root, { id, name: id, kind: 'custom', minecraftVersion: VERSION, profile: testProfile() })
    },
  }
}
