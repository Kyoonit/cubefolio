// Isolated game instances under <data>/instances/: one folder per (version, family) for the game
// alone, and one per environment of a collection, <version>__<family>__<env-id> (wave U6A, D-215).
// The engine owns these folders and never reads or writes %APPDATA%\.minecraft or another launcher
// (I-3). Every launch starts by locking the instance, synchronising mods/ to the agent jar and the
// environment's mods (wave U6B, D-223), laying resourcepacks/ out to the environment's packs and
// rewriting options.txt for the family and the packs. A NeoForge instance (wave U6C, D-233) follows
// FancyModLoader's rule for mods/ and gets FML's and NeoForge's settings in config/.
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, mkdir, readdir, readFile, rm, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { z } from 'zod'
import { ArchiveError, readArchiveEntry } from '../platform/archive.ts'
import { atomicWriteFile, errorCode } from '../platform/atomicWrite.ts'
import { acquireLock, LockHeldError } from '../platform/lock.ts'
import type { Logger } from '../platform/logger.ts'
import { DATA_SUBFOLDERS } from '../platform/paths.ts'
import { safeJoin } from '../platform/safePath.ts'
import { storePaths } from './installer.ts'
import { instancePackFileName, resourcePackOptions } from './resourcePackOptions.ts'
import { GRAPHICS_BACKENDS, InstanceError, InstanceLockedError, type GraphicsBackend } from './types.ts'
import type {
  InstanceEnvironment,
  InstanceManager,
  InstanceMod,
  InstanceResourcePack,
  InstanceSpec,
  OptionsPreset,
  PreparedInstance,
} from './types.ts'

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
  // Wave U6C (D-228): the NeoForge families render the versions of the Fabric family of the same name
  // with the same game, so with the same options (the graphics backend from 26.2 on, as fabric-26).
  'neoforge-1.20.5-1.21.1': COMMON_OPTIONS,
  'neoforge-1.21.2-1.21.4': COMMON_OPTIONS,
  'neoforge-1.21.5-1.21.11': COMMON_OPTIONS,
  'neoforge-26': { ...COMMON_OPTIONS, [BACKEND_OPTION]: quoted(DEFAULT_GRAPHICS_BACKEND) },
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

/** `env-<12 hex>`: environmentId of environments/environment.ts, part of the folder name. */
const ENVIRONMENT_ID = /^env-[0-9a-f]{12}$/

/** The folder of an instance under <data>/instances/: shared by the game alone, its own for an environment. */
export function instanceFolderName(spec: Pick<InstanceSpec, 'gameVersion' | 'family' | 'environment'>): string {
  const shared = `${spec.gameVersion}__${spec.family}`
  return spec.environment === undefined ? shared : `${shared}__${spec.environment.id}`
}

/** The name of a mod's copy in game/mods/ (D-223): stable, from its SHA-256, like a pack's. */
export function instanceModFileName(sha256: string): string {
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new InstanceError(`not a SHA-256 of a mod: ${JSON.stringify(sha256)}`)
  return `cubefolio-mod-${sha256.slice(0, 16)}.jar`
}

/**
 * Whether Fabric Loader 0.20.1, the loader of every agent family, proposes a file of mods/ as a mod,
 * by its name: DirectoryModCandidateFinder.isValidFile wants `fileName.endsWith(".jar")` (case counted)
 * and `!fileName.startsWith(".")`. It also wants a regular file once links are followed
 * (Files.isRegularFile) that is not hidden (Files.isHidden) and walks mods/ itself only (maxDepth 1).
 */
export function isFabricModFileName(name: string): boolean {
  return name.endsWith('.jar') && !name.startsWith('.')
}

/**
 * Whether Fabric Loader loads this entry of mods/: its name, then a regular file once links are
 * followed, as Files.isRegularFile (an entry that cannot be read is not one). Files.isHidden reads the
 * DOS attribute on Windows, which Node cannot: a hidden "*.jar" counts as loaded, so it is removed
 * rather than left, and a kept copy is a file Cubefolio wrote itself, never hidden.
 */
async function fabricLoads(dir: string, name: string): Promise<boolean> {
  if (!isFabricModFileName(name)) return false
  const info = await stat(safeJoin(dir, name)).catch(() => null)
  return info?.isFile() === true
}

/**
 * Whether FancyModLoader proposes a file of mods/ as a mod, by its name (wave U6C, D-233):
 * ModsFolderLocator.findCandidates (FML 3.0.45 to 12.0.17, the same code) lists mods/ itself
 * (Files.list, not recursive) and keeps the names whose lower-cased form (StringUtils.toLowerCase,
 * Locale.ROOT) ends with ".jar": "MOD.JAR" and ".hidden.jar" count, hidden files too. It then loads a
 * regular file once links are followed (Files.isRegularFile); any other entry of such a name is only
 * reported (a warning, brokenfile.unknown).
 */
export function isNeoForgeModFileName(name: string): boolean {
  return name.toLowerCase().endsWith('.jar')
}

/** Whether FancyModLoader loads this entry of mods/: its name, then a regular file once links are followed. */
async function neoforgeLoads(dir: string, name: string): Promise<boolean> {
  if (!isNeoForgeModFileName(name)) return false
  const info = await stat(safeJoin(dir, name)).catch(() => null)
  return info?.isFile() === true
}

/** The loader that reads mods/: its name and its rule. */
interface ModsLoader {
  readonly name: string
  readonly loads: (dir: string, name: string) => Promise<boolean>
  readonly takesName: (name: string) => boolean
}

const FABRIC_LOADER: ModsLoader = { name: 'Fabric Loader', loads: fabricLoads, takesName: isFabricModFileName }
const NEOFORGE_LOADER: ModsLoader = { name: 'FancyModLoader', loads: neoforgeLoads, takesName: isNeoForgeModFileName }

/**
 * config/ of a NeoForge instance, written whole before every launch unless the file already holds the
 * same text (NeoForge saves it with the system's line ends) (wave U6C, D-233). Written whole, every launch
 * is the same, and no `dependencyOverrides` is left that would make FML load a set other than the one the
 * checks accepted (D-231). The text is the one FML and NeoForge accept as it is (NEOFORGE_CONFIG_FILES).
 * - fml.toml (FMLPaths.FMLCONFIG): `earlyWindowControl = false`: no early loading window
 *   (ImmediateWindowHandler: DummyProvider, FML 3 to 12), so Minecraft creates its own window with
 *   vanilla's hints (NeoForge's NoVizFallback.windowHandoff calls glfwCreateWindow), and an FML error
 *   never waits on the early display's own error loop (ErrorDisplay.fatal, FML 10+); `versionCheck =
 *   false`: NeoForge's VersionChecker would contact the update URL of every mod.
 * - neoforge-client.toml (ModConfig.Type.CLIENT of the mod neoforge, `<modid>-client.toml`):
 *   `showLoadWarnings = false`: warnings (a Fabric jar, a discouraged mod) are logged instead of shown on
 *   a LoadingErrorScreen that waits for a click (ClientModLoader.completeModLoading, 20.6 to 26.3); in
 *   the `[client]` table on 20.6.
 */
/** NeoForge's pack that holds every mod's resources (ResourcePackLoader, 20.6 to 26.3). */
const MOD_RESOURCES_PACK = 'mod_resources'

/**
 * Wave U6C (D-234): the environment's packs win over the mods with NeoForge as with Fabric. NeoForge puts
 * every mod's pack in a hidden child of the required pack `mod_resources` (Position.TOP, not fixed). When
 * options.txt does not list it, PackRepository.rebuildSelected inserts it at the top, above the user's
 * packs; listed, it keeps its place (the selected ids are read in order, a required pack is inserted only
 * when missing), and its children are expanded right after it. So it is listed explicitly just above
 * `vanilla`, below the environment's packs (lowest priority first, as the game stores them). The real
 * trial (21.1.268) shows the order the game loads. Only the `pack-ids` era exists for NeoForge (1.20.5+).
 */
export function withModResources(options: OptionsPreset): OptionsPreset {
  const line = options['resourcePacks']
  if (line === undefined) return options
  const ids = JSON.parse(line) as unknown
  if (!Array.isArray(ids) || ids[0] !== 'vanilla' || ids.includes(MOD_RESOURCES_PACK)) {
    throw new InstanceError(`unexpected resource pack list for a NeoForge instance: ${line}`)
  }
  return { ...options, resourcePacks: JSON.stringify(['vanilla', MOD_RESOURCES_PACK, ...(ids.slice(1) as string[])]) }
}

/**
 * A setting as FML and NeoForge save it: its comment, then `key = value`. FMLConfig.loadFrom logs "is not
 * correct. Correcting" when a key of FMLConfig$ConfigValue is missing or unknown, and NeoForge's
 * ModConfigSpec.isCorrect also compares each comment (FML 4+, ConfigTracker then keeps up to five
 * `<name>-<n>.toml.bak` copies). So the files below are the text FML and NeoForge saved themselves in the
 * real trial (lot R, 5 December 2026) with our three values (and FML's `dependencyOverrides = {}`, below),
 * and nothing is corrected: proved by two launches of 21.1.268 (lot FX2) (wave U6C, D-233).
 */
const setting = (comment: string, line: string): readonly string[] => [`#${comment}`, line]
const tomlFile = (...settings: readonly (readonly string[])[]): string => [...settings.flat(), ''].join('\n')

const FML = {
  windowControl: setting(
    'Should we control the window. Disabling this disables new GL features and can be bad for mods that rely on them.',
    'earlyWindowControl = false',
  ),
  loadingScreen: setting(
    'Shows an early loading screen for mod loading which improves the user experience with early feedback about mod loading.',
    'earlyWindowControl = false',
  ),
  versionCheck: setting('Enable NeoForge global version checking', 'versionCheck = false'),
  watcher: setting(
    'Disables File Watcher. Used to automatically update config if its file has been modified.',
    'disableConfigWatcher = false',
  ),
  threads: setting(
    'Max threads for early initialization parallelism,  -1 is based on processor count',
    'maxThreads = -1',
  ),
  debugOpenGl: setting('Enable synchronous OpenGL debug output and object labeling', 'debugOpenGl = false'),
  configPath: setting('Default config path for servers', 'defaultConfigPath = "defaultconfigs"'),
  dfu: setting('Disables Optimized DFU client-side - already disabled on servers', 'disableOptimizedDFU = true'),
  provider: setting('Early window provider', 'earlyWindowProvider = "fmlearlywindow"'),
  width: setting('Early window width', 'earlyWindowWidth = 854'),
  height: setting('Early window height', 'earlyWindowHeight = 480'),
  scale: setting('Early window framebuffer scale', 'earlyWindowFBScale = 1'),
  maximized: setting('Early window starts maximized', 'earlyWindowMaximized = false'),
  skipGl: setting(
    'Skip specific GL versions, may help with buggy graphics card drivers',
    'earlyWindowSkipGLVersions = []',
  ),
  squir: setting('Squir?', 'earlyWindowSquir = false'),
  theme: setting('Force a given theme-id to be used for the early loading screen', 'earlyLoadingScreenTheme = ""'),
  /**
   * FML 4.0.45 on defines `dependencyOverrides` with a null default, which its writer leaves out: a file
   * without the table is "not correct" at every load, FML's own copy included (seen in the trial). An
   * empty table, written as FML saves it, is a value its rule accepts and holds no override (D-231).
   */
  overrides: [
    '#Define dependency overrides below',
    '#Dependency overrides can be used to forcibly remove a dependency constraint from a mod or to force a mod to load AFTER another mod',
    '#Using dependency overrides can cause issues. Use at your own risk.',
    "#Example dependency override for the mod with the id 'targetMod': dependency constraints (incompatibility clauses or restrictive version ranges) against mod 'dep1' are removed, and the mod will now load after the mod 'dep2'",
    '#dependencyOverrides.targetMod = ["-dep1", "+dep2"]',
    'dependencyOverrides = {}',
  ],
} as const
const FML_HEAD = [FML.versionCheck, FML.watcher, FML.threads] as const
const FML_WINDOW = [FML.provider, FML.width, FML.height] as const
const FML_3_TO_5_SETTINGS = [
  FML.windowControl,
  ...FML_HEAD,
  FML.configPath,
  FML.dfu,
  ...FML_WINDOW,
  FML.scale,
  FML.maximized,
  FML.skipGl,
  FML.squir,
] as const
/** fml.toml of FML 3.0.45 and 4.0.23 (NeoForge 20.6 and 21.0): no dependencyOverrides in the spec. */
const FML_3_TO_4_0_23 = tomlFile(...FML_3_TO_5_SETTINGS)
/** FML 4.0.45 to 5.0 (NeoForge 21.1 and 21.3). */
const FML_4_0_45_TO_5 = tomlFile(...FML_3_TO_5_SETTINGS, FML.overrides)
/** FML 6.0 (NeoForge 21.4): debugOpenGl added. */
const FML_6 = tomlFile(
  FML.windowControl,
  ...FML_HEAD,
  FML.debugOpenGl,
  FML.configPath,
  FML.dfu,
  ...FML_WINDOW,
  FML.scale,
  FML.maximized,
  FML.skipGl,
  FML.squir,
  FML.overrides,
)
/** FML 7.0 (NeoForge 21.5): earlyWindowSkipGLVersions gone, earlyWindowControl described anew. */
const FML_7 = tomlFile(
  FML.loadingScreen,
  ...FML_HEAD,
  FML.debugOpenGl,
  FML.configPath,
  FML.dfu,
  ...FML_WINDOW,
  FML.scale,
  FML.maximized,
  FML.squir,
  FML.overrides,
)
/** FML 9.0 to 12.0 (NeoForge 21.8 to 26.3): the new early window, earlyLoadingScreenTheme. */
const FML_9_TO_12 = tomlFile(
  FML.loadingScreen,
  ...FML_HEAD,
  FML.debugOpenGl,
  FML.configPath,
  FML.dfu,
  ...FML_WINDOW,
  FML.maximized,
  FML.theme,
  FML.overrides,
)

const CLIENT = {
  warnings: setting(
    'When enabled, NeoForge will show any warnings that occurred during loading.',
    'showLoadWarnings = false',
  ),
  pipeline: setting(
    'EXPERIMENTAL: Enable the NeoForge block rendering pipeline - fixes the lighting of custom models.',
    'experimentalForgeLightPipelineEnabled = false',
  ),
  combinedDepth: setting(
    'Set to true to use a combined DEPTH_STENCIL attachment instead of two separate ones.',
    'useCombinedDepthStencilAttachment = false',
  ),
  untranslated: setting(
    'A config option mainly for developers. Logs out configuration values that do not have translations when running a client in a development environment.',
    'logUntranslatedConfigurationWarnings = true',
  ),
  untranslatedTags: [
    '#A config option mainly for developers. Logs out modded item tags that do not have translations when running on integrated server. Format desired is tag.item.<namespace>.<path> for the translation key. Defaults to SILENCED.',
    '#Allowed Values: SILENCED, DEV_SHORT, DEV_VERBOSE, PROD_SHORT, PROD_VERBOSE',
    'logUntranslatedItemTagWarnings = "SILENCED"',
  ],
  reducedDepth: setting(
    'Configures how many bits are used for the depth buffer when stenciling has been enabled by a mod. Set to true for 24+8 bits and to false for 32+8 bits. Setting to true will slightly reduce VRAM usage, but risks introducing visual artifacts.',
    'reducedDepthStencilFormat = false',
  ),
  lighting: setting(
    'Enable the enhanced block model lighting pipeline - fixes the lighting of custom models, as well as many vanilla bugs.',
    'enhancedLighting = true',
  ),
  occlusion: setting(
    "When enabled, AO will be handled per BlockModelPart instead of using the first part's AO setting",
    'handleAmbientOcclusionPerPart = true',
  ),
  validation: setting(
    'When enabled, all usage of Blaze3D will be validated against allowed usage',
    'enableB3DValidationLayer = false',
  ),
  splashes: setting(
    'When enabled, modded splashes will not be loaded if the vanilla splash text is modified.',
    'skipModdedSplashesIfVanillaModified = true',
  ),
} as const
const indented = (lines: readonly string[]) => lines.map((line) => `\t${line}`)
/** NeoForge 20.6 defines its client settings in a `[client]` table: a top-level key there is dropped. */
const CLIENT_20_6 = tomlFile(
  setting('Client only settings, mostly things related to rendering', '[client]'),
  indented(CLIENT.pipeline),
  indented(CLIENT.warnings),
  indented(CLIENT.combinedDepth),
)
const CLIENT_21_0 = tomlFile(CLIENT.warnings, CLIENT.pipeline, CLIENT.combinedDepth, CLIENT.untranslated)
const CLIENT_21_3 = tomlFile(CLIENT.warnings, CLIENT.pipeline, CLIENT.untranslated)
const CLIENT_21_4 = tomlFile(CLIENT.warnings, CLIENT.pipeline, CLIENT.untranslated, CLIENT.reducedDepth)
const CLIENT_21_5 = [CLIENT.warnings, CLIENT.lighting, CLIENT.untranslated, CLIENT.reducedDepth, CLIENT.occlusion]
const CLIENT_21_8 = [...CLIENT_21_5, CLIENT.validation]
const CLIENT_26 = [
  ...CLIENT_21_8.slice(0, 3),
  CLIENT.untranslatedTags,
  ...CLIENT_21_8.slice(3),
  CLIENT.splashes,
] as const

const configFiles = (fml: string, client: string) => ({ 'fml.toml': fml, 'neoforge-client.toml': client })

/**
 * config/fml.toml and config/neoforge-client.toml for each Minecraft version NeoForge is offered on, with
 * the NeoForge release D-228 pins (its FML version in brackets). A new pinned release is checked again:
 * its spec classes, and a launch whose log has no "Correcting".
 */
export const NEOFORGE_CONFIG_FILES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  '1.20.6': configFiles(FML_3_TO_4_0_23, CLIENT_20_6), // 20.6.144 (FML 3.0.45)
  '1.21': configFiles(FML_3_TO_4_0_23, CLIENT_21_0), // 21.0.167 (4.0.23)
  '1.21.1': configFiles(FML_4_0_45_TO_5, CLIENT_21_0), // 21.1.268 (4.0.45)
  '1.21.3': configFiles(FML_4_0_45_TO_5, CLIENT_21_3), // 21.3.100 (5.0.8)
  '1.21.4': configFiles(FML_6, CLIENT_21_4), // 21.4.161 (6.0.18)
  '1.21.5': configFiles(FML_7, tomlFile(...CLIENT_21_5)), // 21.5.101 (7.0.13)
  '1.21.8': configFiles(FML_9_TO_12, tomlFile(...CLIENT_21_8)), // 21.8.57 (9.0.18)
  '1.21.10': configFiles(FML_9_TO_12, tomlFile(...CLIENT_21_8)), // 21.10.64 (10.0.32)
  '1.21.11': configFiles(FML_9_TO_12, tomlFile(...CLIENT_21_8)), // 21.11.48 (10.0.36)
  '26.2': configFiles(FML_9_TO_12, tomlFile(...CLIENT_26)), // 26.2.0.95 (11.0.16)
  '26.3': configFiles(FML_9_TO_12, tomlFile(...CLIENT_26)), // 26.3.0.119 (12.0.17)
}

/** The settings files of a NeoForge instance of this version; InstanceError for a version not listed. */
export function neoforgeConfigFiles(gameVersion: string): Readonly<Record<string, string>> {
  const files = Object.hasOwn(NEOFORGE_CONFIG_FILES, gameVersion) ? NEOFORGE_CONFIG_FILES[gameVersion] : undefined
  if (files === undefined) {
    throw new InstanceError(
      `no known FML and NeoForge settings for Minecraft ${gameVersion}: NeoForge is offered on ${Object.keys(NEOFORGE_CONFIG_FILES).join(', ')} (D-228)`,
    )
  }
  return files
}

/** A copy cut short by atomicWriteFile (`.<name>.<12 hex>.tmp`) of a jar Cubefolio writes into mods/. */
const JAR_WRITE_LEFTOVER = /^\..+\.jar\.[0-9a-f]{12}\.tmp$/

interface PackCopy {
  readonly pack: InstanceResourcePack
  /** Its name in game/resourcepacks/ (instancePackFileName). */
  readonly fileName: string
}

interface ModCopy {
  readonly mod: InstanceMod
  /** Its name in game/mods/ (instanceModFileName). */
  readonly fileName: string
}

/**
 * The environment's packs and mods and the names of their copies. InstanceError for an id or a list it
 * cannot use: an environment holds a pack or a mod (the game alone uses the shared instance), each once.
 */
function copiesOf(environment: InstanceEnvironment): { packs: PackCopy[]; mods: ModCopy[] } {
  if (!ENVIRONMENT_ID.test(environment.id)) {
    throw new InstanceError(`invalid environment id for an instance folder: ${JSON.stringify(environment.id)}`)
  }
  const mods = environment.mods ?? []
  if (environment.resourcePacks.length === 0 && mods.length === 0) {
    throw new InstanceError(
      `environment ${environment.id} has neither resource pack nor mod: the game alone uses the shared instance`,
    )
  }
  const packs = environment.resourcePacks.map((pack) => ({ pack, fileName: instancePackFileName(pack.sha256) }))
  const packNames = new Set<string>()
  for (const { pack, fileName } of packs) {
    if (packNames.has(fileName)) {
      throw new InstanceError(
        `environment ${environment.id} lists the resource pack ${pack.sha256} twice, or two packs named ${fileName}`,
      )
    }
    packNames.add(fileName)
  }
  const modCopies = mods.map((mod) => ({ mod, fileName: instanceModFileName(mod.sha256) }))
  const modNames = new Set<string>()
  for (const { mod, fileName } of modCopies) {
    if (modNames.has(fileName)) {
      throw new InstanceError(
        `environment ${environment.id} lists the mod ${mod.sha256} twice, or two mods named ${fileName}`,
      )
    }
    modNames.add(fileName)
  }
  return { packs, mods: modCopies }
}

async function sha256OfFile(file: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

/** A regular file (not a link, not a folder) whose content has this SHA-256. */
async function isCopyOf(file: string, expected: string): Promise<boolean> {
  const info = await lstat(file).catch((error: unknown) => {
    if (errorCode(error) === 'ENOENT') return null
    throw error
  })
  return info !== null && info.isFile() && (await sha256OfFile(file)) === expected
}

/** A file Cubefolio keeps (a pack, a mod, the agent) and what its errors say. */
interface KeptFile {
  readonly path: string
  readonly sha256: string
  /** The kept file is gone. */
  readonly missing: string
  /** The kept file no longer has its SHA-256 (changed behind Cubefolio, or while it was copied). */
  readonly changed: string
}

const keptPack = (pack: InstanceResourcePack): KeptFile => ({
  path: pack.path,
  sha256: pack.sha256,
  missing: `the resource pack ${pack.sha256} is not kept any more: ${pack.path} is missing`,
  changed: `the kept pack ${pack.path} does not match its SHA-256 ${pack.sha256}`,
})

const keptMod = (mod: InstanceMod): KeptFile => ({
  path: mod.path,
  sha256: mod.sha256,
  missing: `the mod ${mod.sha256} is not kept any more: ${mod.path} is missing`,
  changed: `the kept mod ${mod.path} does not match its SHA-256 ${mod.sha256}`,
})

/** The agent jar, verified by agentCatalog before the launch: its SHA-256 is read here to keep a right copy. */
async function keptAgent(agentJar: string): Promise<KeptFile> {
  if (!(await stat(agentJar).catch(() => null))?.isFile())
    throw new InstanceError(`the agent jar is missing: ${agentJar}`)
  return {
    path: agentJar,
    sha256: await sha256OfFile(agentJar),
    missing: `the agent jar is missing: ${agentJar}`,
    changed: `the agent jar ${agentJar} changed while it was copied`,
  }
}

/**
 * Copies a kept file to `target`, streamed, atomically, then checks the copy: the bytes read must
 * have the SHA-256 the file is kept under (the store file could have changed), and so must the copy.
 * InstanceError, the copy removed, when the kept file is missing or does not match, or the copy differs.
 */
async function copyKept(file: KeptFile, target: string): Promise<void> {
  if (!(await stat(file.path).catch(() => null))?.isFile()) throw new InstanceError(file.missing)
  const source = createHash('sha256')
  async function* chunks(): AsyncGenerator<Uint8Array> {
    for await (const chunk of createReadStream(file.path)) {
      source.update(chunk as Buffer)
      yield chunk as Buffer
    }
  }
  await atomicWriteFile(target, chunks())
  let problem: string | null = null
  if (source.digest('hex') !== file.sha256) problem = file.changed
  else if ((await sha256OfFile(target)) !== file.sha256)
    problem = `the copy of ${basename(file.path)} does not match its source (SHA-256)`
  if (problem !== null) {
    await rm(target, { force: true })
    throw new InstanceError(problem)
  }
}

interface ModsLayout {
  readonly copied: number
  readonly kept: number
  /** Entries removed: what the loader would have loaded besides the set, and copies cut short. */
  readonly removed: readonly string[]
  /** Entries the loader never loads (folders, other names), left where they are. */
  readonly left: readonly string[]
}

/**
 * game/mods/ synchronised to its set (D-223): the agent jar under its own name and one copy per mod of
 * the environment, never emptied and filled again. A copy whose name is listed exactly and whose
 * SHA-256 is right is kept; anything else Fabric Loader would load goes, with a copy cut short and an
 * entry taking a copy's name in other letter cases (one file on Windows' disks, which Fabric would not
 * load as such); what Fabric never loads is left and reported. Without mods, mods/ ends with the agent
 * alone as before wave U6B (D-215). A NeoForge instance applies FancyModLoader's rule instead (`loader`,
 * wave U6C, D-233).
 */
async function layOutMods(
  modsDir: string,
  agentJar: string,
  jarName: string,
  copies: readonly ModCopy[],
  loader: ModsLoader,
): Promise<ModsLayout> {
  const wanted = new Map<string, KeptFile>([[jarName, await keptAgent(agentJar)]])
  for (const { mod, fileName } of copies) {
    if (wanted.has(fileName))
      throw new InstanceError(`the copy of the mod ${mod.sha256} would take the name of ${fileName}`)
    wanted.set(fileName, keptMod(mod))
  }
  const byLowerCase = new Set([...wanted.keys()].map((name) => name.toLowerCase()))
  const entries = await readdir(modsDir)
  const removed: string[] = []
  const left: string[] = []
  for (const entry of entries) {
    if (wanted.has(entry)) continue
    const path = safeJoin(modsDir, entry)
    if (byLowerCase.has(entry.toLowerCase()) || JAR_WRITE_LEFTOVER.test(entry)) {
      // A folder or a link of that name is removed as such, never followed.
      await rm(path, { recursive: true, force: true })
      removed.push(entry)
    } else if (await loader.loads(modsDir, entry)) {
      // A regular file or a link to one: the link goes, never the file it points to.
      await rm(path, { force: true })
      removed.push(entry)
    } else left.push(entry)
  }
  let copied = 0
  let kept = 0
  for (const [fileName, file] of wanted) {
    const target = safeJoin(modsDir, fileName)
    if (entries.includes(fileName) && (await isCopyOf(target, file.sha256))) {
      kept++
      continue
    }
    await rm(target, { recursive: true, force: true })
    await copyKept(file, target)
    copied++
  }
  return { copied, kept, removed, left }
}

/**
 * game/resourcepacks/ holds exactly the environment's packs (D-215): every other entry goes (the
 * instance is Cubefolio's own folder), a copy is kept when it matches its SHA-256 and copied again
 * otherwise. Says what it did.
 */
async function layOutResourcePacks(
  dir: string,
  copies: readonly PackCopy[],
): Promise<{ copied: number; kept: number; removed: number }> {
  await mkdir(dir, { recursive: true })
  const wanted = new Set(copies.map((copy) => copy.fileName))
  let removed = 0
  for (const entry of await readdir(dir)) {
    if (wanted.has(entry)) continue
    await rm(safeJoin(dir, entry), { recursive: true, force: true })
    removed++
  }
  let copied = 0
  let kept = 0
  for (const { pack, fileName } of copies) {
    const target = safeJoin(dir, fileName)
    if (await isCopyOf(target, pack.sha256)) {
      kept++
      continue
    }
    // A folder or a link of that name is removed as such, never followed.
    await rm(target, { recursive: true, force: true })
    await copyKept(keptPack(pack), target)
    copied++
  }
  return { copied, kept, removed }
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
      const { environment } = spec
      const env = options.env ?? process.env
      const graphicsBackend = graphicsBackendForFamily(spec.family, env)
      const preset = optionsForInstance(spec.family, spec.gameVersion, env)
      // D-214: the packs in the version's own option names, refused here (texture packs, two packs in
      // 1.6.x) before anything is written. The game alone keeps the preset alone, byte for byte, and so
      // does an environment of mods only (D-223): no pack line, the game keeps what it chose itself.
      const copies = environment === undefined ? { packs: [], mods: [] } : copiesOf(environment)
      const packCopies = copies.packs
      // Wave U6C: the loader says what mods/ must hold; a NeoForge agent belongs to a neoforge-* family.
      const neoforge = spec.loader === 'neoforge'
      const packOptions =
        packCopies.length === 0
          ? null
          : resourcePackOptions(
              spec.gameVersion,
              packCopies.map(({ pack, fileName }) => ({ fileName, acceptIncompatible: pack.acceptIncompatible })),
            )
      const wanted: OptionsPreset =
        packOptions === null ? preset : { ...preset, ...(neoforge ? withModResources(packOptions) : packOptions) }
      if (neoforge !== spec.family.startsWith('neoforge-')) {
        throw new InstanceError(
          `family ${spec.family} cannot run with the loader ${spec.loader ?? 'of its agent'}: NeoForge agents are the neoforge-* families`,
        )
      }
      const configFilesToWrite = neoforge ? neoforgeConfigFiles(spec.gameVersion) : null
      const modsLoader = neoforge ? NEOFORGE_LOADER : FABRIC_LOADER
      const jarName = basename(spec.agentJar)
      if (!modsLoader.takesName(jarName))
        throw new InstanceError(`the agent file is not a jar ${modsLoader.name} loads from mods/: ${spec.agentJar}`)

      const dir = safeJoin(instancesDir, instanceFolderName(spec))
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
            `instance ${spec.gameVersion} (${spec.family}${environment === undefined ? '' : `, ${environment.id}`}) is in use${error.holderPid === null ? '' : ` by process ${error.holderPid}`}: ${dir}`,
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
        const mods = await layOutMods(modsDir, spec.agentJar, jarName, copies.mods, modsLoader)
        if (mods.left.length > 0) {
          logger?.warn(`mods/ holds entries ${modsLoader.name} never loads: left in place`, {
            instance: dir,
            entries: mods.left,
          })
        }
        if (configFilesToWrite !== null) {
          const configDir = safeJoin(gameDir, 'config')
          await mkdir(configDir, { recursive: true })
          for (const [name, text] of Object.entries(configFilesToWrite)) {
            const file = safeJoin(configDir, name)
            const current = await readFile(file, 'utf8').catch(() => null)
            if (current?.replaceAll('\r\n', '\n') !== text) await atomicWriteFile(file, text)
          }
        }
        const packs =
          environment === undefined ? null : await layOutResourcePacks(safeJoin(gameDir, 'resourcepacks'), packCopies)

        const optionsFile = safeJoin(gameDir, 'options.txt')
        let existing = ''
        try {
          existing = await readFile(optionsFile, 'utf8')
        } catch (error) {
          if (errorCode(error) !== 'ENOENT') throw error
        }
        let text = applyOptions(existing, wanted)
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
          ...(environment === undefined || packs === null
            ? {}
            : { environment: environment.id, resourcePacks: packCopies.length, packCopies: packs }),
          ...(copies.mods.length === 0
            ? {}
            : { mods: copies.mods.length, modCopies: { copied: mods.copied, kept: mods.kept } }),
          ...(mods.removed.length === 0 ? {} : { modsRemoved: mods.removed }),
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
