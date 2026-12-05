// Isolated game instances: one folder per (version, family) under <data>/instances/. The engine
// owns these folders and never reads or writes %APPDATA%\.minecraft or another launcher (I-3).
// Every launch starts by locking the instance, emptying mods/ down to the agent jar and rewriting
// options.txt for the family.
import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, rm, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { z } from 'zod'
import { ArchiveError, readArchiveEntry } from '../platform/archive.ts'
import { atomicWriteFile, errorCode } from '../platform/atomicWrite.ts'
import { acquireLock, LockHeldError } from '../platform/lock.ts'
import type { Logger } from '../platform/logger.ts'
import { DATA_SUBFOLDERS } from '../platform/paths.ts'
import { safeJoin } from '../platform/safePath.ts'
import { storePaths } from './installer.ts'
import { GRAPHICS_BACKENDS, InstanceLockedError, type GraphicsBackend } from './types.ts'
import type { InstanceManager, InstanceSpec, PreparedInstance } from './types.ts'

export type OptionsPreset = Readonly<Record<string, string>>
type Env = Readonly<Record<string, string | undefined>>

/** Chooses the graphics backend of the versions that offer one (fabric-26): default, opengl, vulkan. */
export const GRAPHICS_BACKEND_VARIABLE = 'MAS_GRAPHICS_BACKEND'
/** D-16: OpenGL unless asked otherwise, for the same images from one machine to another. */
export const DEFAULT_GRAPHICS_BACKEND: GraphicsBackend = 'opengl'
/** The options.txt key of the backend (26.2 on). Only the presets of the families that have it carry it. */
const BACKEND_OPTION = 'preferredGraphicsBackend'
const quoted = (backend: GraphicsBackend) => `"${backend}"`

/** Options shared by every family. */
const COMMON_OPTIONS: OptionsPreset = {
  pauseOnLostFocus: 'false',
  onboardAccessibility: 'false',
  tutorialStep: 'none',
  skipMultiplayerWarning: 'true',
  joinedFirstServer: 'true',
  narrator: '0',
  renderDistance: '2',
  particles: '2',
  fullscreen: 'false',
  soundCategory_master: '0.0',
  // Render jobs run once per frame: no frame cap and no vertical sync (260 means unlimited).
  maxFps: '260',
  enableVsync: 'false',
}

/**
 * options.txt values forced at every launch, per family; the language code is added per version
 * (languageCodeFor). A family with no entry is refused: an approximate preset could change what the
 * game renders. Families are added with their agent.
 */
export const OPTIONS_PRESETS: Readonly<Record<string, OptionsPreset>> = {
  // D-16: OpenGL unless MAS_GRAPHICS_BACKEND says otherwise; the agent works on both backends.
  'fabric-26': { ...COMMON_OPTIONS, [BACKEND_OPTION]: quoted(DEFAULT_GRAPHICS_BACKEND) },
  'legacy-1.8': COMMON_OPTIONS,
  // Wave 05. No graphics backend option before 26.2.
  'fabric-1.21.5-1.21.11': COMMON_OPTIONS,
  'fabric-1.19.3-1.20.4': COMMON_OPTIONS,
  'fabric-1.15-1.16': COMMON_OPTIONS,
  'legacy-1.9-1.12': COMMON_OPTIONS,
  // Wave U5A (D-164): the families built on demand.
  'legacy-1.13-1.14': COMMON_OPTIONS,
  'fabric-1.17-1.19.2': COMMON_OPTIONS,
  'fabric-1.20.5-1.21.1': COMMON_OPTIONS,
  'fabric-1.21.2-1.21.4': COMMON_OPTIONS,
  // Wave U5B: the option names of the era, read from GameSettings of the version each family proves.
  // 1.7.10: one volume per sound category, maxFps 260 is "no limit"; no narrator, tutorial or
  // multiplayer warning yet.
  'legacy-1.7': {
    pauseOnLostFocus: 'false',
    renderDistance: '2',
    particles: '2',
    fullscreen: 'false',
    soundCategory_master: '0.0',
    maxFps: '260',
    enableVsync: 'false',
  },
  // 1.6.4: the option names of 1.5.2 (GameOptions of 1.6.4 reads the same keys).
  'legacy-1.6': {
    pauseOnLostFocus: 'false',
    viewDistance: '3',
    particles: '2',
    fullscreen: 'false',
    sound: '0.0',
    music: '0.0',
    fpsLimit: '0',
    enableVsync: 'false',
  },
  // 1.5.2: viewDistance 3 is "tiny" (0 is "far"), fpsLimit 0 is "max framerate", one volume for the
  // sounds and one for the music.
  'legacy-1.3-1.5': {
    pauseOnLostFocus: 'false',
    viewDistance: '3',
    particles: '2',
    fullscreen: 'false',
    sound: '0.0',
    music: '0.0',
    fpsLimit: '0',
    enableVsync: 'false',
  },
  // 1.0 to 1.2.5 (GameOptions of 1.0, 1.1 and 1.2.5): the names of 1.5.2, without pauseOnLostFocus
  // (the agent keeps the game running when its window is in the background), fullscreen (a launch
  // argument) and enableVsync (not an option yet); 1.0 has no lang either and skips that line.
  // Before 1.3 the difficulty is a client option the game copies into its world on every tick: 0,
  // peaceful, the studio rule the later agents set with a command.
  'legacy-1.0-1.2': {
    viewDistance: '3',
    particles: '2',
    sound: '0.0',
    music: '0.0',
    fpsLimit: '0',
    difficulty: '0',
  },
}

/** Weekly snapshot 16w32a (1.11) is the first to spell language codes in lower case. */
const SNAPSHOT_LOWER_CASE_LANGUAGE = 1632

/**
 * The `lang` value of options.txt for a version: `en_US` before 1.11, `en_us` from 1.11 (weekly
 * snapshot 16w32a), as for the year-numbered versions. A code the game does not know leaves it in its
 * default language (D-164). InstanceError for an id it cannot place.
 */
export function languageCodeFor(gameVersion: string): 'en_US' | 'en_us' {
  const text = gameVersion.trim()
  const release = /^1\.(\d+)(?:\.\d+)?(?:[-_ ].*)?$/i.exec(text)
  if (release !== null) return Number(release[1]) < 11 ? 'en_US' : 'en_us'
  const weekly = /^(\d{2})w(\d{2})[a-z]$/.exec(text)
  if (weekly !== null) {
    return Number(weekly[1]) * 100 + Number(weekly[2]) < SNAPSHOT_LOWER_CASE_LANGUAGE ? 'en_US' : 'en_us'
  }
  const yearly = /^(\d+)\.\d+(?:\.\d+)?(?:-[a-z0-9.-]+)?$/i.exec(text)
  if (yearly !== null && Number(yearly[1]) >= 25) return 'en_us'
  throw new InstanceError(`cannot tell how version ${JSON.stringify(gameVersion)} spells its language codes`)
}

export class UnknownFamilyError extends Error {
  readonly family: string

  constructor(family: string) {
    super(
      `no options.txt preset for family "${family}" (known: ${Object.keys(OPTIONS_PRESETS).join(', ')}); ` +
        'add one to OPTIONS_PRESETS together with the agent of that family',
    )
    this.name = 'UnknownFamilyError'
    this.family = family
  }
}

export class InstanceError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'InstanceError'
  }
}

/** A value of MAS_GRAPHICS_BACKEND that cannot apply: never ignored, the launch does not start. */
export class GraphicsBackendError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'GraphicsBackendError'
  }
}

function presetOf(family: string): OptionsPreset {
  const preset = Object.hasOwn(OPTIONS_PRESETS, family) ? OPTIONS_PRESETS[family] : undefined
  if (preset === undefined) throw new UnknownFamilyError(family)
  return preset
}

/** MAS_GRAPHICS_BACKEND, opengl when it is unset or empty. Any other value is a GraphicsBackendError. */
export function graphicsBackendSetting(env: Env = process.env): GraphicsBackend {
  const value = env[GRAPHICS_BACKEND_VARIABLE] ?? ''
  if (value.trim() === '') return DEFAULT_GRAPHICS_BACKEND
  const backend = GRAPHICS_BACKENDS.find((known) => known === value.trim())
  if (backend === undefined) {
    throw new GraphicsBackendError(
      `${GRAPHICS_BACKEND_VARIABLE}=${JSON.stringify(value)} is not a graphics backend; accepted values: ${GRAPHICS_BACKENDS.join(', ')}`,
    )
  }
  return backend
}

/**
 * The backend the launch of a family asks for: the setting, for a family whose versions offer the
 * choice; null for the others, which only render with OpenGL (vulkan is refused there, not ignored).
 * UnknownFamilyError, GraphicsBackendError.
 */
export function graphicsBackendForFamily(family: string, env: Env = process.env): GraphicsBackend | null {
  const preset = presetOf(family)
  const backend = graphicsBackendSetting(env)
  if (Object.hasOwn(preset, BACKEND_OPTION)) return backend
  if (backend === 'vulkan') {
    throw new GraphicsBackendError(
      `${GRAPHICS_BACKEND_VARIABLE}=vulkan cannot apply to family ${family}: its versions only render with OpenGL`,
    )
  }
  return null
}

/**
 * The options of one launch: the family's preset, the language code of the version and the backend
 * of MAS_GRAPHICS_BACKEND. UnknownFamilyError, GraphicsBackendError, InstanceError.
 */
export function optionsForInstance(family: string, gameVersion: string, env: Env = process.env): OptionsPreset {
  const backend = graphicsBackendForFamily(family, env)
  // The language before the backend, as the presets had it before wave U5: a new options.txt
  // keeps its key order (applyOptions appends the keys it does not find).
  const options: Record<string, string> = {}
  for (const [key, value] of Object.entries(presetOf(family))) {
    if (key !== BACKEND_OPTION) options[key] = value
  }
  options['lang'] = languageCodeFor(gameVersion)
  if (backend !== null) options[BACKEND_OPTION] = quoted(backend)
  return options
}

/** A client jar holds tens of thousands of entries (34 227 for 26.3): the bound of resources/. */
const CLIENT_JAR_LIMITS = { maxEntries: 200_000, maxBytes: 1024 * 1024 } as const
const VersionJson = z.object({ world_version: z.number().int().nonnegative() })

/**
 * The data version of a client jar ("world_version" of its version.json), or null for a jar
 * without version.json (before 1.14). The game migrates options.txt from its `version:` line, from
 * 0 when there is none: a preset written without it goes through every migration (COMP-04).
 */
export async function readDataVersion(clientJar: string): Promise<number | null> {
  let data: Buffer
  try {
    data = await readArchiveEntry(clientJar, 'version.json', CLIENT_JAR_LIMITS)
  } catch (error) {
    if (error instanceof ArchiveError && error.problem === 'not-found') return null
    throw error
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(data.toString('utf8'))
  } catch (error) {
    throw new InstanceError(`version.json of ${clientJar} is not JSON`, { cause: error })
  }
  const result = VersionJson.safeParse(parsed)
  if (!result.success) throw new InstanceError(`version.json of ${clientJar} has no world_version (data version)`)
  return result.data.world_version
}

const hasVersionLine = (options: string) => options.split(/\r?\n/).some((line) => line.startsWith('version:'))

/**
 * Sets `wanted` in the text of an options.txt: matching lines are replaced in place, missing
 * keys are appended, every other line is kept as it is.
 */
export function applyOptions(existing: string, wanted: OptionsPreset): string {
  const lines = existing.split(/\r?\n/)
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  for (const [key, value] of Object.entries(wanted)) {
    const index = lines.findIndex((line) => line.startsWith(`${key}:`))
    if (index >= 0) lines[index] = `${key}:${value}`
    else lines.push(`${key}:${value}`)
  }
  return `${lines.join('\n')}\n`
}

const INVALID_ID_CHARS = /[\\/:*?"<>|]/
const hasControlCharacter = (text: string) => [...text].some((c) => c.charCodeAt(0) < 32)

/** A version or family id becomes part of a folder name: no separator, no "..", nothing odd. */
function checkId(kind: string, id: string): void {
  if (
    id === '' ||
    INVALID_ID_CHARS.test(id) ||
    hasControlCharacter(id) ||
    id.includes('..') ||
    id.startsWith('.') ||
    id !== id.trim() ||
    id.endsWith('.')
  ) {
    throw new InstanceError(`invalid ${kind} for an instance folder: ${JSON.stringify(id)}`)
  }
}

const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')

async function emptyDirectory(dir: string): Promise<void> {
  for (const entry of await readdir(dir)) await rm(safeJoin(dir, entry), { recursive: true, force: true })
}

async function copyVerified(source: string, target: string): Promise<void> {
  const data = await readFile(source)
  await atomicWriteFile(target, data)
  const copied = sha256(await readFile(target))
  if (copied !== sha256(data))
    throw new InstanceError(`the copy of ${basename(source)} does not match its source (SHA-256)`)
}

export interface InstanceManagerOptions {
  /** The engine data folder; instances live in <dataDir>/instances/, client jars in <dataDir>/minecraft/. */
  readonly dataDir: string
  readonly logger?: Logger
  /** Read at each prepare, for MAS_GRAPHICS_BACKEND. Default: process.env. */
  readonly env?: Env
}

export function createInstanceManager(options: InstanceManagerOptions): InstanceManager {
  const { dataDir, logger } = options
  const instancesDir = safeJoin(dataDir, 'instances')
  const store = storePaths(safeJoin(dataDir, DATA_SUBFOLDERS.store))

  /** The data version of the client jar of a version installed in the store. */
  async function dataVersionOf(gameVersion: string): Promise<number | null> {
    const clientJar = store.clientJar(gameVersion)
    if (!(await stat(clientJar).catch(() => null))?.isFile()) {
      throw new InstanceError(
        `the client jar of ${gameVersion} is not in the store (${clientJar}): install the version first`,
      )
    }
    return readDataVersion(clientJar)
  }

  return {
    async prepare(spec: InstanceSpec): Promise<PreparedInstance> {
      checkId('game version', spec.gameVersion)
      checkId('family', spec.family)
      const env = options.env ?? process.env
      const graphicsBackend = graphicsBackendForFamily(spec.family, env)
      const preset = optionsForInstance(spec.family, spec.gameVersion, env)
      const jarName = basename(spec.agentJar)
      if (!jarName.toLowerCase().endsWith('.jar'))
        throw new InstanceError(`the agent file is not a jar: ${spec.agentJar}`)

      const dir = safeJoin(instancesDir, `${spec.gameVersion}__${spec.family}`)
      const gameDir = safeJoin(dir, 'game')
      const modsDir = safeJoin(gameDir, 'mods')
      const savesDir = safeJoin(gameDir, 'saves')
      const nativesDir = safeJoin(dir, 'natives')

      await mkdir(dir, { recursive: true })
      let lock
      try {
        lock = await acquireLock(safeJoin(dir, 'instance.lock'), {
          onWarning: (message) => logger?.warn(message, { instance: dir }),
        })
      } catch (error) {
        if (error instanceof LockHeldError) {
          throw new InstanceLockedError(
            dir,
            error.holderPid,
            `instance ${spec.gameVersion} (${spec.family}) is in use${error.holderPid === null ? '' : ` by process ${error.holderPid}`}: ${dir}`,
          )
        }
        throw error
      }

      try {
        for (const folder of [
          modsDir,
          savesDir,
          nativesDir,
          safeJoin(gameDir, 'logs'),
          safeJoin(gameDir, 'crash-reports'),
        ]) {
          await mkdir(folder, { recursive: true })
        }
        await emptyDirectory(modsDir)
        await copyVerified(spec.agentJar, safeJoin(modsDir, jarName))

        const optionsFile = safeJoin(gameDir, 'options.txt')
        let existing = ''
        try {
          existing = await readFile(optionsFile, 'utf8')
        } catch (error) {
          if (errorCode(error) !== 'ENOENT') throw error
        }
        let text = applyOptions(existing, preset)
        let dataVersion: number | null = null
        if (!hasVersionLine(existing)) {
          dataVersion = await dataVersionOf(spec.gameVersion)
          if (dataVersion !== null) text = `version:${String(dataVersion)}\n${text}`
          else if (graphicsBackend !== null) {
            throw new InstanceError(
              `the client jar of ${spec.gameVersion} has no version.json: without its data version, the game ` +
                `would reset ${BACKEND_OPTION} at the first launch (COMP-04)`,
            )
          }
        }
        await atomicWriteFile(optionsFile, text)
        logger?.info('instance prepared', {
          instance: dir,
          family: spec.family,
          agent: jarName,
          ...(graphicsBackend === null ? {} : { graphicsBackend }),
          ...(dataVersion === null ? {} : { dataVersionWritten: dataVersion }),
        })
      } catch (error) {
        await lock.release()
        throw error
      }

      return {
        dir,
        gameDir,
        modsDir,
        nativesDir,
        savesDir,
        ...(graphicsBackend === null ? {} : { graphicsBackend }),
        release: () => lock.release(),
      }
    },
  }
}
