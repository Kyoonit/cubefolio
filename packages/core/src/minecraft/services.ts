// The minecraft/ modules put together over one data folder, for the command line and, later, the
// application. Nothing here downloads by itself: it only wires the official downloader, the
// version catalog, the agents, the store, the Java runtimes and the instances to their folders.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createLogger, type Logger } from '../platform/logger.ts'
import { DATA_SUBFOLDERS } from '../platform/paths.ts'
import { safeJoin } from '../platform/safePath.ts'
import { loadAgentCatalog, type AgentCatalog } from './agentCatalog.ts'
import { createDownloader } from './download.ts'
import { expectedFamily } from './families.ts'
import { createInstanceManager } from './instanceManager.ts'
import { installGame, readInstallStatus, type InstallerDeps } from './installer.ts'
import { createJavaRuntimes } from './javaRuntimes.ts'
import { createInstallPlanner, createMinecraftRuntime } from './minecraftRuntime.ts'
import type {
  CatalogSnapshot,
  CatalogVersion,
  Downloader,
  InstanceManager,
  JavaRuntimes,
  MinecraftRuntime,
  VersionCatalog,
} from './types.ts'
import { createVersionCatalog, findVersion } from './versionCatalog.ts'
import type { VersionServices } from './versionSetup.ts'

/** Replaces the folder of the built agents (packaged application, tests). */
export const AGENTS_DIR_ENV = 'MAS_AGENTS_DIR'

/** Name of the cached copy of Mojang's version manifest, in <data>/catalog/. */
export const CATALOG_CACHE_FILE = 'version_manifest_v2.json'

/** The parts of the data folder (docs/ARCHITECTURE.md, section 4). */
export interface DataFolders {
  readonly dataDir: string
  /** Shared store, official layout: versions/, libraries/, assets/. */
  readonly store: string
  /** Mojang Java runtimes, one folder per component. */
  readonly runtimes: string
  /** One folder per version and family, <version>__<family>/, and per environment, <version>__<family>__<env-id>/. */
  readonly instances: string
  /** One folder per session: session.log, game.log, the agent's output. */
  readonly sessions: string
  /** Cached copy of the version manifest. */
  readonly catalog: string
}

export function dataFolders(dataDir: string): DataFolders {
  return {
    dataDir,
    store: safeJoin(dataDir, DATA_SUBFOLDERS.store),
    runtimes: safeJoin(dataDir, DATA_SUBFOLDERS.runtimes),
    instances: safeJoin(dataDir, DATA_SUBFOLDERS.instances),
    sessions: safeJoin(dataDir, DATA_SUBFOLDERS.sessions),
    catalog: safeJoin(dataDir, DATA_SUBFOLDERS.catalog),
  }
}

/**
 * Folder of the built agents: MAS_AGENTS_DIR when set, otherwise agents/dist of this repository
 * (development and command line). The packaged application passes its own folder (wave 10).
 */
export function defaultAgentsDir(env: Readonly<Record<string, string | undefined>> = process.env): string {
  const chosen = env[AGENTS_DIR_ENV]
  if (chosen !== undefined && chosen.trim() !== '') return chosen
  return fileURLToPath(new URL('../../../../agents/dist/', import.meta.url))
}

export interface MinecraftServicesOptions {
  readonly dataDir: string
  /** Default: defaultAgentsDir(). */
  readonly agentsDir?: string
  /** D-247: the SHA-256 of agents.json the application checked; the catalog refuses another one. */
  readonly agentsSha256?: string
  readonly logger?: Logger
  /** Default: the official downloader (tests inject one bound to a local server). */
  readonly downloader?: Downloader
}

export interface MinecraftServices extends VersionServices {
  readonly folders: DataFolders
  readonly downloader: Downloader
  /** Version catalog; also remembers the last snapshot, used to name the family of a refusal. */
  readonly catalog: VersionCatalog
  readonly agents: AgentCatalog
  readonly runtime: MinecraftRuntime
  readonly javaRuntimes: JavaRuntimes
  readonly instances: InstanceManager
  /** The catalog entry of a version. Throws when the catalog does not list it. */
  resolveVersion(gameVersion: string): Promise<CatalogVersion>
  /** <data>/sessions/<id>, checked to stay inside the data folder. */
  sessionDir(sessionId: string): string
}

export class UnknownVersionError extends Error {
  readonly version: string

  constructor(version: string, message: string) {
    super(message)
    this.name = 'UnknownVersionError'
    this.version = version
  }
}

export async function createMinecraftServices(options: MinecraftServicesOptions): Promise<MinecraftServices> {
  const folders = dataFolders(options.dataDir)
  const logger = options.logger ?? createLogger({ scope: 'minecraft', sink: () => {} })
  const downloader = options.downloader ?? createDownloader({ logger: logger.child('download') })

  const inner = createVersionCatalog({
    downloader,
    cacheFile: safeJoin(folders.catalog, CATALOG_CACHE_FILE),
    logger: logger.child('catalog'),
  })
  let lastSnapshot: CatalogSnapshot | null = null
  const catalog: VersionCatalog = {
    async load(loadOptions) {
      const snapshot = await inner.load(loadOptions)
      lastSnapshot = snapshot
      return snapshot
    },
  }

  async function resolveVersion(gameVersion: string): Promise<CatalogVersion> {
    const snapshot = await catalog.load()
    const version = findVersion(snapshot, gameVersion)
    if (version === undefined) {
      throw new UnknownVersionError(
        gameVersion,
        `Minecraft ${gameVersion} is not in Mojang's version manifest (${snapshot.source}, ${snapshot.fetchedAt.toISOString()}): check the spelling with "mas versions list --snapshots"`,
      )
    }
    return version
  }

  const loaded = await loadAgentCatalog(options.agentsDir ?? defaultAgentsDir(), {
    ...(options.agentsSha256 === undefined ? {} : { expectedSha256: options.agentsSha256 }),
    expectedFamily: (gameVersion, loader) =>
      lastSnapshot === null ? null : expectedFamily(gameVersion, lastSnapshot, loader),
  })
  const agents: AgentCatalog = {
    ...loaded,
    async choose(gameVersion, loader) {
      // The refusal names the family that would cover the version: read the catalog first when it
      // can be read (cache or network, never a game file). Its failure must not hide the refusal.
      if (lastSnapshot === null) {
        await catalog.load().catch((error: unknown) => {
          logger.debug('catalog unavailable while choosing an agent', { gameVersion, error: String(error) })
        })
      }
      return loader === 'neoforge' ? loaded.choose(gameVersion, 'neoforge') : loaded.choose(gameVersion)
    },
  }

  const javaRuntimes = createJavaRuntimes({
    runtimesDir: folders.runtimes,
    downloader,
    logger: logger.child('java'),
  })
  // Java is installed by prepareVersion (versionSetup.ts), not by install(): no javaRuntimes here.
  const base = createMinecraftRuntime({
    storeDir: folders.store,
    downloader,
    resolveVersion,
    logger: logger.child('runtime'),
  })
  // Wave U6C (D-233): a NeoForge install runs the installer's processors with the version's Mojang
  // Java runtime, so its installer gets the runtimes; Fabric and Ornithe keep the runtime above as is.
  const neoforgeDeps: InstallerDeps = {
    storeDir: path.resolve(folders.store),
    downloader,
    resolveVersion,
    planner: createInstallPlanner(path.resolve(folders.store)),
    logger: logger.child('runtime'),
    javaRuntimes,
  }
  const runtime: MinecraftRuntime = {
    ...base,
    install: (gameVersion, loader, installOptions) =>
      loader.kind === 'neoforge'
        ? installGame(neoforgeDeps, gameVersion, loader, installOptions)
        : base.install(gameVersion, loader, installOptions),
    status: (gameVersion, loader) =>
      loader.kind === 'neoforge'
        ? readInstallStatus(neoforgeDeps, gameVersion, loader)
        : base.status(gameVersion, loader),
  }
  const instances = createInstanceManager({ dataDir: folders.dataDir, logger: logger.child('instances') })

  return {
    folders,
    downloader,
    catalog,
    agents,
    runtime,
    javaRuntimes,
    instances,
    resolveVersion,
    sessionDir: (sessionId) => safeJoin(folders.sessions, sessionId),
  }
}
