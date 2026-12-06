// The only file of the repository that imports @xmcl (D-05, enforced by the mas/boundaries ESLint
// rule). It reads the version files of the shared store (inheritance, libraries, natives) and
// builds the command line; downloading and verification stay in installer.ts through the Downloader.
import { MinecraftFolder, Version, generateArguments, type ResolvedLibrary, type ResolvedVersion } from '@xmcl/core'
import { mkdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { extractArchive } from '../platform/archive.ts'
import type { Logger } from '../platform/logger.ts'
import { safeJoin } from '../platform/safePath.ts'
import {
  installGame,
  readInstallStatus,
  storePaths,
  type InstallPlan,
  type InstallPlanner,
  type InstallerDeps,
  type PlannedLibrary,
} from './installer.ts'
import { layOutLegacyAssets } from './legacyAssets.ts'
import { classpathLibraries } from './legacyClasspath.ts'
import type {
  CatalogVersion,
  DownloadOptions,
  Downloader,
  InstallReport,
  InstallStatus,
  JavaRuntimes,
  LaunchCommand,
  LaunchRequest,
  LoaderSpec,
  MinecraftRuntime,
} from './types.ts'

export interface MinecraftRuntimeDeps {
  /** <data>/minecraft */
  readonly storeDir: string
  readonly downloader: Downloader
  /** When given, install() also makes the Java runtime the version needs present and verified. */
  readonly javaRuntimes?: JavaRuntimes
  /** The catalog entry of a vanilla version (URL and SHA-1 of its version file). Throws when unknown. */
  readonly resolveVersion: (gameVersion: string) => Promise<CatalogVersion>
  readonly logger?: Logger
}

/** Limits of the natives extraction: LWJGL natives are a few MiB. */
const NATIVES_LIMITS = { maxEntries: 500, maxEntryBytes: 64 * 1024 * 1024, maxTotalBytes: 256 * 1024 * 1024 } as const

/** Offline profile (D-06): no account, so the access token is a placeholder the game never sends. */
const OFFLINE_ACCESS_TOKEN = '0'

function plannedLibrary(library: ResolvedLibrary): PlannedLibrary {
  return {
    name: library.name,
    relativePath: library.download.path ?? library.path,
    urls: library.download.url ? [library.download.url] : [],
    sha1: library.download.sha1 ?? '',
    ...(library.download.size >= 0 ? { size: library.download.size } : {}),
  }
}

/** The files a launchable version needs, from the version files in the store (and its parent). */
export function createInstallPlanner(storeDir: string): InstallPlanner {
  return {
    async plan(versionId: string): Promise<InstallPlan> {
      storePaths(storeDir).versionJson(versionId)
      const version = await Version.parse(MinecraftFolder.from(storeDir), versionId)
      const client = version.downloads.client
      const seen = new Set<string>()
      const libraries: PlannedLibrary[] = []
      for (const library of version.libraries) {
        const planned = plannedLibrary(library)
        if (seen.has(planned.relativePath)) continue
        seen.add(planned.relativePath)
        libraries.push(planned)
      }
      const log = version.logging?.['client']?.file
      return {
        minecraftVersion: version.minecraftVersion,
        client:
          client === undefined
            ? null
            : { urls: [client.url], sha1: client.sha1, ...(client.size >= 0 ? { size: client.size } : {}) },
        libraries,
        assetIndex:
          version.assetIndex === undefined
            ? null
            : {
                id: version.assets,
                urls: [version.assetIndex.url],
                sha1: version.assetIndex.sha1,
                ...(version.assetIndex.size >= 0 ? { size: version.assetIndex.size } : {}),
              },
        logConfig:
          log === undefined
            ? null
            : { id: log.id, urls: [log.url], sha1: log.sha1, ...(log.size >= 0 ? { size: log.size } : {}) },
      }
    },
  }
}

/** xmcl's own platform names, as used in the `os/arch/` folders some natives jars contain. */
function nativesPlatform(): { os: string; arch: string } {
  const os = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'osx' : 'linux'
  const arch = process.arch === 'ia32' ? 'x86' : process.arch
  return { os, arch }
}

/** Entries of a natives jar that are not libraries to load: signatures, folders of other platforms. */
function nativesFilter(library: ResolvedLibrary): (entry: string) => boolean {
  const excludes = library.extractExclude ?? []
  const wanted = nativesPlatform()
  return (entry) => {
    if (entry.includes('META-INF/') || entry.endsWith('.sha1') || entry.endsWith('.git')) return true
    if (excludes.some((prefix) => entry.startsWith(prefix))) return true
    const parts = entry.split('/')
    // "windows/x64/lwjgl.dll": only the folder of this platform.
    if (parts.length > 1 && parts[0] !== wanted.os) return true
    if (parts.length > 1 && parts[1] !== wanted.arch) return true
    return false
  }
}

async function extractNatives(storeDir: string, version: ResolvedVersion, nativesDir: string): Promise<number> {
  let count = 0
  for (const library of version.libraries.filter((l) => l.isNative)) {
    const jar = safeJoin(storeDir, 'libraries', library.download.path ?? library.path)
    if (!(await stat(jar).catch(() => null))?.isFile()) {
      throw new Error(`natives library ${library.name} is not in the store (${jar}): install the version first`)
    }
    const files = await extractArchive(jar, nativesDir, {
      ...NATIVES_LIMITS,
      flatten: true,
      keepSameSize: true,
      exclude: nativesFilter(library),
    })
    count += files.length
  }
  return count
}

/** The main class of NeoForge 20.6 to 21.8 (ModLauncher era): it builds its module layer from the classpath. */
const BOOTSTRAP_LAUNCHER = 'cpw.mods.bootstraplauncher.BootstrapLauncher'

/**
 * Wave U6C (D-233). NeoForge 20.6 to 21.8 start with BootstrapLauncher, which turns every classpath entry
 * into a module unless its file name starts with an entry of `-DignoreList` (BootstrapLauncher.main,
 * `Path.getFileName().toString().startsWith`); the vanilla client jar must be ignored, its packages are
 * those of the patched game FML loads from libraries/. The official launcher puts a copy of it at
 * versions/<profile>/<profile>.jar and the profile ignores `${version_name}.jar`. xmcl (2.16.3
 * generateArguments) puts versions/<mc>/<mc>.jar on the classpath and gives `${version_name}` in the JVM
 * arguments the value <mc>: the same jar, ignored under its own name, and no copy in the store. From 21.10
 * FML's GameLocator claims an unmodified client jar on the classpath whatever its name
 * (preventLoadingOfObfuscatedClientJar). This check keeps that agreement true if xmcl ever changes: a
 * client jar on the classpath that the ignore list does not name refuses the launch.
 */
export function checkIgnoredGameJar(mainClass: string, args: readonly string[]): void {
  if (mainClass !== BOOTSTRAP_LAUNCHER) return
  const ignore = args.find((arg) => arg.startsWith('-DignoreList='))
  const cp = args[args.indexOf('-cp') + 1]
  if (ignore === undefined || args.indexOf('-cp') < 0 || cp === undefined) {
    throw new Error('a BootstrapLauncher profile needs -DignoreList and -cp: the NeoForge profile is not as expected')
  }
  const prefixes = ignore.slice('-DignoreList='.length).split(',')
  for (const entry of cp.split(path.delimiter)) {
    const parts = entry.split(/[\\/]/)
    const name = parts[parts.length - 1] ?? ''
    const isGameJar =
      parts.length >= 3 && parts[parts.length - 3] === 'versions' && name === `${parts[parts.length - 2] ?? ''}.jar`
    if (isGameJar && !prefixes.some((prefix) => prefix !== '' && name.startsWith(prefix))) {
      throw new Error(
        `the client jar ${entry} is on the classpath but not in -DignoreList: BootstrapLauncher would load it`,
      )
    }
  }
}

export function createMinecraftRuntime(deps: MinecraftRuntimeDeps): MinecraftRuntime {
  const storeDir = path.resolve(deps.storeDir)
  const installerDeps: InstallerDeps = {
    storeDir,
    downloader: deps.downloader,
    resolveVersion: deps.resolveVersion,
    planner: createInstallPlanner(storeDir),
    ...(deps.logger === undefined ? {} : { logger: deps.logger }),
  }

  return {
    async install(gameVersion: string, loader: LoaderSpec, options?: DownloadOptions): Promise<InstallReport> {
      const report = await installGame(installerDeps, gameVersion, loader, options)
      if (deps.javaRuntimes !== undefined) {
        await deps.javaRuntimes.ensure(report.game.javaComponent, options)
      }
      return report
    },

    status(gameVersion: string, loader: LoaderSpec): Promise<InstallStatus> {
      return readInstallStatus(installerDeps, gameVersion, loader)
    },

    async buildLaunch(request: LaunchRequest): Promise<LaunchCommand> {
      storePaths(storeDir).versionJson(request.game.profileId)
      const version = await Version.parse(MinecraftFolder.from(storeDir), request.game.profileId)
      const nativesDir = path.resolve(request.nativesDir)
      await mkdir(nativesDir, { recursive: true })
      const natives = await extractNatives(storeDir, version, nativesDir)
      deps.logger?.debug('natives extracted', { profile: request.game.profileId, files: natives, nativesDir })
      // Before 1.7.3 the game reads its sounds by name (legacyAssets.ts); later indexes write nothing.
      const assets = await layOutLegacyAssets({
        storeDir,
        assetIndexId: version.assets,
        gameDir: path.resolve(request.gameDir),
        onWarning: (message) => deps.logger?.warn(message, { profile: request.game.profileId }),
      })
      if (assets.layouts.length > 0) {
        deps.logger?.info('legacy assets laid out', { profile: request.game.profileId, ...assets })
      }

      const argv = await generateArguments({
        // Before 1.8, the version's ASM 4.1 would sit next to the loader's ASM 9 (legacyClasspath.ts).
        version: { ...version, libraries: classpathLibraries(version.libraries) },
        gamePath: path.resolve(request.gameDir),
        resourcePath: storeDir,
        javaPath: request.java.executable,
        gameProfile: { name: request.player.name, id: request.player.uuid },
        accessToken: OFFLINE_ACCESS_TOKEN,
        userType: 'legacy',
        launcherName: 'MAS',
        maxMemory: request.memoryMb,
        // An array (even a short one) switches off xmcl's default JVM flags: the caller is in charge.
        extraJVMArgs: [...request.extraJvmArgs],
        resolution: { width: request.window.width, height: request.window.height },
        nativeRoot: nativesDir,
        // 26.2 and 26.3 (javap): Main reads --graphicsBackend into GameConfig.forcedGraphicsApi, which
        // wins over options.txt and skips the reset that follows a startup cut short. Main accepts
        // unknown arguments, so the instance manager names a backend only for fabric-26.
        ...(request.graphicsBackend === undefined
          ? {}
          : { extraMCArgs: ['--graphicsBackend', request.graphicsBackend] }),
      })
      const [command, ...args] = argv
      if (command === undefined) throw new Error('xmcl built an empty command line')
      checkIgnoredGameJar(version.mainClass, args)
      return { command, args, cwd: path.resolve(request.gameDir) }
    },
  }
}
