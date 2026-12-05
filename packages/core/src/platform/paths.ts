// The three locations of docs/ARCHITECTURE.md, section 4, computed without Electron so that the
// command line and the application agree on them.
import { homedir } from 'node:os'
import path from 'node:path'
import { SETTINGS_FILE_NAME, type Settings } from '@mas/contracts'

/** Environment variables that replace the default locations (development, tests). */
export const PATH_ENV = {
  configDir: 'MAS_CONFIG_DIR',
  dataDir: 'MAS_DATA_DIR',
  libraryDir: 'MAS_LIBRARY_DIR',
} as const

export const FOLDER_NAMES = {
  /** Under %APPDATA%: the userData folder of the Electron application. */
  windowsConfig: 'Cubefolio',
  /** Under %LOCALAPPDATA%. */
  windowsData: 'Cubefolio',
  /** Under the XDG folders, outside Windows (continuous integration, development). */
  unix: 'cubefolio',
  /** Under the Documents folder. */
  library: 'Cubefolio Library',
} as const

/**
 * Folders of the data folder (docs/ARCHITECTURE.md, section 4) that more than one process names:
 * the engine writes them, the main process serves the PNG files of two of them (mas-asset://).
 */
export const DATA_SUBFOLDERS = {
  store: 'minecraft',
  runtimes: 'runtimes',
  instances: 'instances',
  /** One folder per game session: session.log, game.log, the agent's output. */
  sessions: 'sessions',
  catalog: 'catalog',
  /** Thumbnails of 128 px, by collection and by fingerprint of the image (D-82). */
  thumbnails: 'thumbnails',
  /** Wave U6A (D-210): resource packs kept by SHA-256 (environments/packs/), never in a library. */
  environments: 'environments',
  /**
   * Wave U7 (D-235): the render cache shared across collections, outside every library:
   * `buckets/<bucketId>.json`, `images/<sha256[0..2]>/<sha256>.png`, and its locks (RENDER_CACHE_LOCKS).
   */
  renderCache: 'render-cache',
} as const

/**
 * The locks of the render cache (D-235), in `<data>/render-cache/locks/`: a preview that reads or fills
 * the cache holds one `use-*.lock` of its own for its whole time; adding entries, refusing a bucket and
 * cleaning take `write.lock`. A cleaning takes `write.lock` then refuses while any use lock is held; a
 * preview takes its use lock then leaves the cache alone while `write.lock` is held: so a cleaning never
 * removes an image a preview is about to serve. The cleaning never removes this folder.
 */
export const RENDER_CACHE_LOCKS = {
  dir: 'locks',
  write: 'write.lock',
  usePrefix: 'use-',
  suffix: '.lock',
} as const

/** Where a location comes from. */
export type PathSource = 'env' | 'settings' | 'default'

export interface ResolvedPath {
  readonly path: string
  readonly source: PathSource
}

export interface MasPaths {
  /** Light settings: settings.json, window state. */
  readonly configDir: ResolvedPath
  /** Heavy, rebuildable data: Minecraft store, Java runtimes, instances, sessions, logs. */
  readonly dataDir: ResolvedPath
  /** The asset library. */
  readonly libraryDir: ResolvedPath
  readonly settingsFile: string
}

export interface PathContext {
  readonly env: Readonly<Record<string, string | undefined>>
  readonly platform: NodeJS.Platform
  readonly homeDir: string
  /** Relative values of the MAS_* variables are resolved against this folder. */
  readonly cwd: string
}

export function currentPathContext(): PathContext {
  return { env: process.env, platform: process.platform, homeDir: homedir(), cwd: process.cwd() }
}

/**
 * Resolves the three locations. Order: MAS_* variable, then settings.json (library only), then the
 * platform default. Pure: reads nothing from the disk.
 */
export function resolvePaths(context: PathContext, settings?: Pick<Settings, 'libraryDir'>): MasPaths {
  const p = context.platform === 'win32' ? path.win32 : path.posix
  const nonEmpty = (value: string | undefined) => (value !== undefined && value.trim() !== '' ? value : undefined)
  const fromEnv = (name: string): ResolvedPath | undefined => {
    const value = nonEmpty(context.env[name])
    return value === undefined ? undefined : { path: p.resolve(context.cwd, value), source: 'env' }
  }
  const absoluteEnv = (name: string) => {
    const value = nonEmpty(context.env[name])
    return value !== undefined && p.isAbsolute(value) ? value : undefined
  }

  let defaultConfig: string
  let defaultData: string
  if (context.platform === 'win32') {
    defaultConfig = p.join(
      absoluteEnv('APPDATA') ?? p.join(context.homeDir, 'AppData', 'Roaming'),
      FOLDER_NAMES.windowsConfig,
    )
    defaultData = p.join(
      absoluteEnv('LOCALAPPDATA') ?? p.join(context.homeDir, 'AppData', 'Local'),
      FOLDER_NAMES.windowsData,
    )
  } else {
    defaultConfig = p.join(absoluteEnv('XDG_CONFIG_HOME') ?? p.join(context.homeDir, '.config'), FOLDER_NAMES.unix)
    defaultData = p.join(absoluteEnv('XDG_DATA_HOME') ?? p.join(context.homeDir, '.local', 'share'), FOLDER_NAMES.unix)
  }

  const configDir = fromEnv(PATH_ENV.configDir) ?? { path: defaultConfig, source: 'default' }
  const dataDir = fromEnv(PATH_ENV.dataDir) ?? { path: defaultData, source: 'default' }
  const chosenLibrary = nonEmpty(settings?.libraryDir)
  const libraryDir =
    fromEnv(PATH_ENV.libraryDir) ??
    (chosenLibrary !== undefined
      ? { path: p.resolve(configDir.path, chosenLibrary), source: 'settings' }
      : { path: p.join(context.homeDir, 'Documents', FOLDER_NAMES.library), source: 'default' })

  return { configDir, dataDir, libraryDir, settingsFile: p.join(configDir.path, SETTINGS_FILE_NAME) }
}
