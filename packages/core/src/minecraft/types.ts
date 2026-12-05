// Shared types of the minecraft/ folder. They were fixed before the wave 02 lots started
// (wave 02): each module implements its part against them.
// Changing one is a coordination decision, not a local edit.
import type { AgentEntry, AgentLoader } from '@mas/contracts'

// ---------------------------------------------------------------------------------------------
// Verified downloads (download.ts)

/** One file to place on the disk, verified. */
export interface DownloadItem {
  /** Absolute destination, already joined safely by the caller (platform/safePath). */
  readonly path: string
  /** Candidate sources, tried in order. Only https URLs of official hosts are ever contacted. */
  readonly urls: readonly string[]
  /** Expected SHA-1, lower-case hex. Every downloaded file is verified against it. */
  readonly sha1: string
  /** Expected size in bytes, when the source gives it. */
  readonly size?: number
}

export interface DownloadProgress {
  /** What is being installed: "client", "libraries", "assets", "java:java-runtime-epsilon"… */
  readonly phase: string
  readonly doneFiles: number
  readonly totalFiles: number
  readonly doneBytes: number
  /** Null when some sizes are unknown. */
  readonly totalBytes: number | null
}

export interface DownloadOptions {
  readonly phase?: string
  readonly signal?: AbortSignal
  readonly onProgress?: (progress: DownloadProgress) => void
}

export interface DownloadReport {
  /** Files fetched by this call (missing, damaged or partial before). */
  readonly downloadedFiles: number
  readonly downloadedBytes: number
  /** Files already present with the right SHA-1, left untouched. */
  readonly keptFiles: number
}

/**
 * Every network access of the engine goes through a Downloader: official hosts only (checked at
 * each request and each redirect), https only, SHA-1 verified before a file takes its final name.
 */
export interface Downloader {
  /** Makes every item present and verified. Throws DownloadError when one cannot be. */
  ensure(items: readonly DownloadItem[], options?: DownloadOptions): Promise<DownloadReport>
  /** Fetches a small document (manifest, loader profile) from an official host. */
  fetchText(url: string, options?: { readonly signal?: AbortSignal }): Promise<string>
}

// ---------------------------------------------------------------------------------------------
// Version catalog (versionCatalog.ts) and families (families.ts)

export const VERSION_TYPES = ['release', 'snapshot', 'old_beta', 'old_alpha'] as const
export type VersionType = (typeof VERSION_TYPES)[number]

/** One entry of Mojang's version_manifest_v2.json. */
export interface CatalogVersion {
  readonly id: string
  readonly type: VersionType
  /** URL of the version file, and its SHA-1. */
  readonly url: string
  readonly sha1: string
  /** ISO 8601. */
  readonly releaseTime: string
}

export interface CatalogSnapshot {
  /** "cache" when the network failed and the last saved copy was used. */
  readonly source: 'network' | 'cache'
  readonly fetchedAt: Date
  /** Set when the data comes from the cache after a network failure: says how old it is. */
  readonly warning: string | null
  readonly latest: { readonly release: string; readonly snapshot: string }
  /** Newest first, as Mojang lists them. */
  readonly versions: readonly CatalogVersion[]
}

export interface VersionCatalog {
  /** The catalog: cache when fresh, network otherwise, cache with a warning when offline. */
  load(options?: { readonly refresh?: boolean; readonly signal?: AbortSignal }): Promise<CatalogSnapshot>
}

// ---------------------------------------------------------------------------------------------
// Agents (agentCatalog.ts)

/** An agent of agents/dist/agents.json, with the absolute path of its verified jar. */
export interface AgentChoice {
  readonly entry: AgentEntry
  readonly jarPath: string
}

/**
 * The version has no agent built for it: refused before any download (I-1). The message names the
 * version, the expected family and what to do (docs/MAINTENANCE.md).
 */
export class UnsupportedVersionError extends Error {
  readonly version: string
  /** Family of docs/VERSION_COMPATIBILITY.md, section 3, that would cover it, or null. */
  readonly expectedFamily: string | null

  constructor(version: string, expectedFamily: string | null, message: string) {
    super(message)
    this.name = 'UnsupportedVersionError'
    this.version = version
    this.expectedFamily = expectedFamily
  }
}

// ---------------------------------------------------------------------------------------------
// Java runtimes (javaRuntimes.ts)

/** A Java runtime of Mojang, installed under <data>/runtimes/<component>/. Never the system Java. */
export interface JavaRuntime {
  /** Mojang component name: jre-legacy, java-runtime-delta, java-runtime-epsilon… */
  readonly component: string
  /** Version name given by Mojang's runtime manifest, for example "25.0.1" or "8u51". */
  readonly version: string
  readonly home: string
  /** java.exe on Windows (javaw is not used: the engine reads the output). */
  readonly executable: string
}

export interface JavaRuntimes {
  /** Runtimes installed and verified in the data folder. */
  list(): Promise<readonly JavaRuntime[]>
  /** Installs (or verifies) the component and returns it. */
  ensure(component: string, options?: DownloadOptions): Promise<JavaRuntime>
}

// ---------------------------------------------------------------------------------------------
// Installation of a version and its loader (installer.ts, loaderInstaller.ts). @xmcl/core only
// resolves version files and builds the command line, in minecraftRuntime.ts (D-05).

export interface LoaderSpec {
  readonly kind: AgentLoader
  readonly version: string
}

/** A game version installed in the shared store, with its loader profile. */
export interface InstalledGame {
  /** Vanilla version id, as in Mojang's manifest. */
  readonly gameVersion: string
  /** Id of the launchable profile in the store, for example "fabric-loader-0.20.1-26.3". */
  readonly profileId: string
  readonly loader: LoaderSpec
  /** javaVersion.component of the version file. */
  readonly javaComponent: string
  /** javaVersion.majorVersion of the version file. */
  readonly javaMajor: number
}

export interface InstallReport {
  readonly game: InstalledGame
  readonly durationMs: number
  readonly downloadedFiles: number
  readonly downloadedBytes: number
  readonly keptFiles: number
}

/** What is already in the store for one version, without any network access. */
export interface InstallStatus {
  readonly gameVersion: string
  readonly versionFile: boolean
  readonly clientJar: boolean
  readonly loaderProfile: boolean
  readonly libraries: { readonly present: number; readonly total: number } | null
  readonly assets: { readonly present: number; readonly total: number } | null
  /** Null until the version file is in the store. */
  readonly javaComponent: string | null
  readonly complete: boolean
}

export interface LaunchRequest {
  readonly game: InstalledGame
  readonly java: JavaRuntime
  /** The instance game folder (options.txt, mods/, saves/). */
  readonly gameDir: string
  /** Where natives are extracted for this launch (inside the instance). */
  readonly nativesDir: string
  /** Offline profile (D-06): fixed name, UUID v3 of "OfflinePlayer:<name>". */
  readonly player: { readonly name: string; readonly uuid: string }
  readonly memoryMb: number
  /** -D properties and loader flags added by the caller (mas.port, mas.token…). */
  readonly extraJvmArgs: readonly string[]
  readonly window: { readonly width: number; readonly height: number }
  /**
   * The backend forced by the game argument `--graphicsBackend` (26.2 on), from
   * PreparedInstance.graphicsBackend. Absent: no argument, the game follows options.txt.
   */
  readonly graphicsBackend?: GraphicsBackend
}

/** Values of the game's PreferredGraphicsApi (26.2 on), and of MAS_GRAPHICS_BACKEND (D-16). */
export const GRAPHICS_BACKENDS = ['default', 'opengl', 'vulkan'] as const
export type GraphicsBackend = (typeof GRAPHICS_BACKENDS)[number]

/** A command ready to spawn: no shell, arguments as a list. */
export interface LaunchCommand {
  readonly command: string
  readonly args: readonly string[]
  readonly cwd: string
}

export interface MinecraftRuntime {
  /** Installs the version, its loader profile, libraries, assets and natives, verified. */
  install(gameVersion: string, loader: LoaderSpec, options?: DownloadOptions): Promise<InstallReport>
  status(gameVersion: string, loader: LoaderSpec): Promise<InstallStatus>
  /** Extracts the natives safely and builds the command line. Reads only the store. */
  buildLaunch(request: LaunchRequest): Promise<LaunchCommand>
}

// ---------------------------------------------------------------------------------------------
// Instances (instanceManager.ts)

export interface InstanceSpec {
  readonly gameVersion: string
  readonly family: string
  /**
   * Wave U6C (D-233): the loader of the agent, which says what mods/ must hold (Fabric Loader and
   * NeoForge do not read the same files). Absent: the family's loader as before (Fabric or Ornithe).
   */
  readonly loader?: AgentLoader | undefined
  /**
   * The verified agent jar copied into mods/: alone for the game alone or packs only, beside the
   * environment's mods otherwise (wave U6B, D-223).
   */
  readonly agentJar: string
  /**
   * Wave U6A (D-215): the environment of the collection; absent for the game alone, which keeps the
   * shared instance <version>__<family>.
   */
  readonly environment?: InstanceEnvironment | undefined
}

/** A resource pack the instance loads, kept by Cubefolio (<data>/environments/packs/<sha256>.zip). */
export interface InstanceResourcePack {
  readonly path: string
  /** SHA-256 of the file: the copy in the instance is checked against it. */
  readonly sha256: string
  /**
   * Loaded although the version's game says it was made for another version (a `partial` pack the
   * user accepted): listed in `incompatibleResourcePacks` where the version reads that option.
   */
  readonly acceptIncompatible: boolean
}

/** A mod the instance loads (Fabric, or NeoForge since wave U6C), kept by Cubefolio (<data>/environments/mods/<sha256>.jar). */
export interface InstanceMod {
  readonly path: string
  /** SHA-256 of the jar: the copy in mods/ is checked against it. */
  readonly sha256: string
}

/**
 * What a collection's environment asks of its instance (D-215). The instance folder is
 * <version>__<family>__<id>; the packs are copied into game/resourcepacks/ and written in
 * options.txt in the version's own option names, lowest priority first as the game stores them.
 * Wave U6B (D-223): the mods are copied into mods/ next to the agent, which is synchronised to that
 * set (a copy that matches its SHA-256 is kept, anything else in mods/ goes).
 */
export interface InstanceEnvironment {
  /** environmentId (environments/environment.ts): `env-<12 hex>`. */
  readonly id: string
  /** Top first: the first wins. Empty only when there are mods. */
  readonly resourcePacks: readonly InstanceResourcePack[]
  /** Wave U6B: the mods, a set. Absent or empty: the agent alone in mods/, as before. */
  readonly mods?: readonly InstanceMod[] | undefined
}

/** An instance prepared and locked for one launch. Release the lock with release(). */
export interface PreparedInstance {
  /** <data>/instances/<version>__<family>/, or <version>__<family>__<env-id>/ for an environment (D-215). */
  readonly dir: string
  /** Game folder handed to Minecraft (options.txt, mods/, saves/, logs/, crash-reports/). */
  readonly gameDir: string
  readonly modsDir: string
  readonly nativesDir: string
  readonly savesDir: string
  /**
   * The backend written in options.txt, for a family whose versions offer the choice (fabric-26);
   * absent otherwise. The caller hands it to the launch, which forces it (LaunchRequest.graphicsBackend).
   */
  readonly graphicsBackend?: GraphicsBackend
  release(): Promise<void>
}

/** options.txt values forced at a launch, key → value as written (instanceManager.ts, resourcePackOptions.ts). */
export type OptionsPreset = Readonly<Record<string, string>>

/** An instance that cannot be prepared as asked (an unknown version, a pack the era cannot take). */
export class InstanceError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'InstanceError'
  }
}

/** Another command is using this instance. */
export class InstanceLockedError extends Error {
  readonly instanceDir: string
  readonly holderPid: number | null

  constructor(instanceDir: string, holderPid: number | null, message: string) {
    super(message)
    this.name = 'InstanceLockedError'
    this.instanceDir = instanceDir
    this.holderPid = holderPid
  }
}

export interface InstanceManager {
  /**
   * Locks the instance, then lays out mods/ (the agent, and an environment's mods, wave U6B: each copy
   * checked by SHA-256, anything else removed), resourcepacks/ (an environment's packs,
   * checked by SHA-256; untouched without an environment) and options.txt for the family and the packs, with
   * the data version of the game when the file has none (COMP-04).
   */
  prepare(spec: InstanceSpec): Promise<PreparedInstance>
}

// ---------------------------------------------------------------------------------------------
// Game process (gameProcess.ts)

export interface GameStart {
  readonly launch: LaunchCommand
  /** stdout and stderr of the game are appended to this file. */
  readonly logFile: string
  /** Game folder, searched for crash-reports/ and hs_err_pid*.log after an abnormal exit. */
  readonly gameDir: string
}

export interface CrashEvidence {
  /**
   * `fabric-loader` (wave U6B, D-227): no crash report, but the game's log (logs/latest.log) shows
   * Fabric Loader refusing the launch (minecraft/fabricLog.ts). `neoforge-loader` (wave U6C, D-233): the
   * same for NeoForge's FancyModLoader (minecraft/neoforgeLog.ts), including a launch the engine stopped
   * because the loader showed its error screen instead of starting the game.
   */
  readonly kind: 'crash-report' | 'jvm-crash' | 'fabric-loader' | 'neoforge-loader' | 'exit-code'
  /** The crash report, hs_err file or game log, when there is one. */
  readonly file: string | null
  /** First meaningful line (crash description, JVM error, the loader's own sentence), for the user. */
  readonly summary: string
}

export interface GameExit {
  readonly code: number | null
  readonly signal: string | null
  /** True when the engine killed the process tree. */
  readonly forced: boolean
  /** Null after a clean exit (code 0, not forced). */
  readonly crash: CrashEvidence | null
  readonly durationMs: number
}

export interface GameProcess {
  readonly pid: number
  /** Resolves once the process has exited, never rejects. */
  readonly exited: Promise<GameExit>
  isRunning(): boolean
  /** Kills the whole process tree and waits for the exit. */
  kill(): Promise<GameExit>
}
