// What the engine takes from the outside world (wave 07, section 6.3): the Minecraft services of a
// data folder (version catalog, agents, store), the preparation of a version into a GameAccess the
// update workflows run, and the cache of the data folder. The production backend wires @mas/core
// as the command line does (packages/cli/src/commands/game.ts, gameAccess.ts, versions.ts); the
// test entry point (testing/) gives a fake game and an offline catalog instead. Wave 08: each game
// session can be watched (the rendering studio), and a version can be installed or checked on its
// own (the Versions screen), as `mas versions install` and `mas versions status --json` do. Wave U4:
// the assets of versions are compared and the results kept, as `mas versions scan` does. Wave U6A
// (D-215, D-216): a collection with resource packs has its environment resolved once the version is
// prepared, before any launch, and its game runs in the environment's own instance with its packs;
// without packs the preparation is exactly the one before. Wave U6B (D-222, D-223): the collection's
// Fabric mods join its environment, checked against what the version's game gives them (ModGame: the
// agent family's loader, the Java of the version, the agent's own mod id) before any launch, and copied
// into the instance's mods/; a launch Fabric Loader refuses is told by the loader's own sentence.
import { readFile, stat } from 'node:fs/promises'
import {
  ASSET_CHANGES_FILE_NAME,
  CLI_OUTPUT_SCHEMA_VERSION,
  type AgentEntry,
  type InventoryEntry,
  type ModRef,
  type ResourcePackRef,
  type VersionInstall,
  type VersionsScan,
  type VersionStatus,
} from '@mas/contracts'
import {
  agentModIdOf,
  CatalogUnavailableError,
  cleanCache,
  createGameLauncher,
  createMinecraftServices,
  createModStore,
  createPackStore,
  createRenderSession,
  dataFolders,
  expectedFamily,
  fetchVersionAssets,
  findVersion,
  installStateOf,
  javaRequirementOf,
  prepareVersion,
  readCacheReport,
  resolveEnvironment,
  safeJoin,
  scanVersions,
  storePaths,
  UnknownVersionError,
  type AgentCatalog,
  type CacheCleanOptions,
  type CacheCleanRequest,
  type CacheCleanResult,
  type CacheReport,
  type CatalogSnapshot,
  type CrashEvidence,
  type DownloadProgress,
  type GameAccess,
  type InstallStatus,
  type InstanceEnvironment,
  type Logger,
  type ManagedRenderSession,
  type MinecraftServices,
  type ModGame,
  type ModStore,
  type PackStore,
  type RenderBody,
  type RenderOutcome,
  type ResolvedEnvironment,
  type SessionEvents,
  type SessionReady,
  type AssetComparisonPair,
  type VersionCatalog,
  type VersionScanProgress,
} from '@mas/core'

/** The read-only side of the Minecraft services of one data folder. Nothing here downloads a game file. */
export interface EngineServices {
  readonly catalog: Pick<VersionCatalog, 'load'>
  readonly agents: Pick<AgentCatalog, 'agents' | 'notice' | 'supportedVersions' | 'problemOf'>
  /** What the store holds for a version: its vanilla files only when no agent is built for it. */
  installStatus(version: string): Promise<InstallStatus>
}

/**
 * What the rendering studio sees of one game session (wave 08): the events of the session, its
 * `hello`, the elements it listed and each answer of the agent. A watch never changes what the
 * session does; a watch that throws does not stop it, and the error goes to the engine log.
 */
export interface SessionWatch {
  readonly events: SessionEvents
  started(ready: SessionReady): void
  enumerated(entries: readonly InventoryEntry[]): void
  answered(job: RenderBody, outcome: RenderOutcome): void
}

/** Opens the watch of a session: `sessionId` is also the name of its folder under `sessionsDir`. */
export type SessionWatcher = (sessionId: string, sessionDir: string, attempt: number) => SessionWatch

export interface PrepareGameRequest {
  readonly dataDir: string
  readonly version: string
  /**
   * Wave U6A: the resource packs of the collection rendered (profile.resourcePacks, top first), read
   * when its operation starts; empty for the game alone. Every caller that renders a collection gives
   * them: the workflows refuse a game prepared with other packs than the profile's.
   */
  readonly resourcePacks: readonly ResourcePackRef[]
  /**
   * Wave U6B: the Fabric mods of the collection rendered (profile.mods, a set), read with the packs;
   * empty without mods. The workflows refuse a game prepared with other mods than the profile's.
   */
  readonly mods: readonly ModRef[]
  /** Memory of each game session (settings.json, game.memoryMb). */
  readonly memoryMb: number
  readonly signal: AbortSignal
  readonly onProgress: (progress: DownloadProgress) => void
  /** Watches each game session the workflows open (the rendering studio). */
  readonly watcher?: SessionWatcher | undefined
  /**
   * Wave U6B (D-227): told when a session fails because Fabric Loader refused to start the game (the
   * crash evidence `fabric-loader`, read from the instance's logs/latest.log), so that the operation
   * says the loader's own sentence rather than a bare crash (launchRefusals).
   */
  readonly onLaunchRefused?: ((crash: CrashEvidence) => void) | undefined
}

export interface InstallVersionRequest {
  readonly dataDir: string
  readonly version: string
  readonly signal: AbortSignal
  readonly onProgress: (progress: DownloadProgress) => void
}

export interface ScanVersionsRequest {
  readonly dataDir: string
  /** The series asked for, or null when versions were named one by one. */
  readonly series: string | null
  /** The comparisons, oldest version first (versionSeries().scanPairs). */
  readonly pairs: readonly AssetComparisonPair[]
  readonly signal: AbortSignal
  readonly onProgress: (progress: VersionScanProgress) => void
}

/** What `mas versions install --json` prints, without its schema number. */
export type VersionInstalled = Omit<VersionInstall, 'schema'>

export interface EngineBackend {
  services(dataDir: string): Promise<EngineServices>
  /**
   * Downloads and checks the version, its loader, its agent and its Java runtime (official hosts,
   * verified files), then gives the game access of the update workflows. Called only after the
   * licence attestation (D-06). Wave U6A: with resource packs, their environment is resolved then
   * (EnvironmentError before any launch) and set on the access (`environment`); the sessions launch
   * the environment's own instance with its packs.
   */
  prepareGame(request: PrepareGameRequest): Promise<GameAccess>
  /**
   * Wave U6A (D-212): the client jar of `version` when the data folder holds it (its pack format from
   * 1.14 is read there), null otherwise. Downloads nothing.
   */
  installedClientJar(dataDir: string, version: string): Promise<string | null>
  /**
   * Wave U6B (D-222): what the game of `version` gives Fabric mods: its agent family and that family's
   * loader, the major of its Java runtime (null while the version file is not installed) and the agent's
   * own mod id; null when no agent is built for the version (it takes no mod). Downloads nothing.
   */
  modGame(dataDir: string, version: string): Promise<ModGame | null>
  /**
   * Wave 08: downloads and checks a version, its loader, its agent and its Java runtime, as
   * `mas versions install` does (official hosts, verified files). Called only after the attestation.
   */
  installVersion(request: InstallVersionRequest): Promise<VersionInstalled>
  /**
   * Wave U4 (D-159): downloads what is missing of the version files, client jars and asset indexes
   * (official hosts, verified), compares each pair and keeps each result in
   * <data>/catalog/asset-changes.json. Called only after the attestation.
   */
  scanVersions(request: ScanVersionsRequest): Promise<VersionsScan>
  /** Wave 08: what of a version the data folder holds, as `mas versions status --json`. Downloads no game file. */
  versionStatus(dataDir: string, version: string, log: (message: string) => void): Promise<VersionStatus>
  readCacheReport(dataDir: string): Promise<CacheReport>
  cleanCache(dataDir: string, request: CacheCleanRequest, options: CacheCleanOptions): Promise<CacheCleanResult>
}

/** The agent built for exactly this version (agents/dist/agents.json), not verified yet. */
export function agentFor(agents: Pick<AgentCatalog, 'agents'>, version: string): AgentEntry | null {
  return agents.agents.find((entry) => entry.gameVersions.includes(version)) ?? null
}

/** Wave U6A (D-210): the resource packs kept under <data>/environments/packs/. */
export function packStoreOf(dataDir: string, logger?: Logger): PackStore {
  return createPackStore({ dataDir, ...(logger === undefined ? {} : { logger }) })
}

/** Wave U6B (D-220): the Fabric mods kept under <data>/environments/mods/. */
export function modStoreOf(dataDir: string, logger?: Logger): ModStore {
  return createModStore({ dataDir, ...(logger === undefined ? {} : { logger }) })
}

/**
 * What the game of `version` gives Fabric mods (D-222), from the agent built for it: its family, that
 * family's loader (an Ornithe family gives `mods-not-supported` in the checks), the major of the
 * version's Java runtime (`javaVersion.majorVersion` of its version file, the runtime Mojang ships for
 * it; null while not installed) and the agent's own mod id, which is in mods/ beside the user's mods
 * (a mod giving that id is a `duplicate-mod`). Null without agent, or for a family without a capture
 * agent of ours (agentModIdOf throws for it): such a version takes no mod.
 */
export function modGameOf(version: string, entry: AgentEntry | null, javaMajor: number | null): ModGame | null {
  if (entry === null) return null
  let agentModId: string
  try {
    agentModId = agentModIdOf(entry.family)
  } catch {
    return null
  }
  return {
    version,
    family: entry.family,
    loader: { kind: entry.loader.kind, version: entry.loader.version },
    javaMajor,
    agentModId,
  }
}

/** The game of a version that takes no mod (no agent): the checks say `mods-not-supported` (D-222). */
export function noModGame(version: string): ModGame {
  return { version, family: null, loader: null, javaMajor: null, agentModId: null }
}

/**
 * The environment a game of `version` launches with for these packs (top first) and these mods (a
 * set): every pack kept, checked against the version's own rule and accepted where the game would ask
 * (D-212, D-216); every mod kept, accepted to run and its checks without error (D-222, D-225), against
 * `modGame` (null: the version takes no mod). EnvironmentError for the first problem; null without
 * packs or mods. `clientJar` must exist: call it once the version is prepared (its pack format from
 * 1.14 is read there). Without mods, exactly the U6A call: same environment, same id.
 */
export async function gameEnvironment(
  dataDir: string,
  resourcePacks: readonly ResourcePackRef[],
  mods: readonly ModRef[],
  version: string,
  clientJar: string,
  modGame: ModGame | null,
  logger?: Logger,
): Promise<ResolvedEnvironment | null> {
  if (resourcePacks.length === 0 && mods.length === 0) return null
  const packs = packStoreOf(dataDir, logger)
  if (mods.length === 0) return resolveEnvironment(packs, resourcePacks, version, clientJar)
  return resolveEnvironment(packs, resourcePacks, version, clientJar, {
    store: modStoreOf(dataDir, logger),
    refs: mods,
    game: modGame ?? noModGame(version),
  })
}

/**
 * What the instance of an environment loads (D-215): the kept ZIPs, top first, each checked by its
 * SHA-256 when copied. A pack is written as accepted (`incompatibleResourcePacks`) only when the
 * version's game says it was made for another version (`partial`): from 1.13 the game skips a pack it
 * deems compatible when that option lists it, whatever the user accepted (lot C, U6A). Wave U6B
 * (D-223): the kept jars of its mods, copied into mods/ beside the agent and checked by SHA-256; no
 * `mods` key without mods, so a packs-only instance is asked exactly what U6A asked.
 */
export function instanceEnvironmentOf(environment: ResolvedEnvironment): InstanceEnvironment {
  const mods = environment.mods ?? []
  return {
    id: environment.id,
    resourcePacks: environment.packs.map((pack) => ({
      path: pack.zipPath,
      sha256: pack.record.sha256,
      acceptIncompatible: pack.compatibility.verdict === 'partial',
    })),
    ...(mods.length === 0 ? {} : { mods: mods.map((mod) => ({ path: mod.jarPath, sha256: mod.record.sha256 })) }),
  }
}

/**
 * The events of a session, with a failure caused by Fabric Loader refusing the launch (the crash
 * evidence `fabric-loader`, D-227) also told to `onRefused`. Unchanged without `onRefused`.
 */
export function withLaunchRefusal(
  events: SessionEvents | undefined,
  onRefused: ((crash: CrashEvidence) => void) | undefined,
): SessionEvents | undefined {
  if (onRefused === undefined) return events
  return {
    ...events,
    onFailed: (error) => {
      if (error.crash?.kind === 'fabric-loader') onRefused(error.crash)
      events?.onFailed?.(error)
    },
  }
}

/** `{ events }` for createRenderSession, nothing when there are none. */
export function eventsOption(events: SessionEvents | undefined): { events?: SessionEvents } {
  return events === undefined ? {} : { events }
}

/**
 * javaVersion.majorVersion of the version file in `store` (the Java runtime the game launches with);
 * null while the file is not installed, cannot be read, or the id cannot be stored.
 */
export async function installedJavaMajor(store: string, version: string): Promise<number | null> {
  let file: string
  try {
    file = storePaths(store).versionJson(version)
  } catch {
    return null
  }
  try {
    return javaRequirementOf(JSON.parse(await readFile(file, 'utf8'))).majorVersion
  } catch {
    return null
  }
}

async function isFile(file: string): Promise<boolean> {
  return stat(file).then(
    (info) => info.isFile(),
    () => false,
  )
}

/** A version without agent has no loader profile: only its vanilla files are looked at (as `mas versions list`). */
export async function vanillaStatus(store: string, version: string): Promise<InstallStatus> {
  const absent: InstallStatus = {
    gameVersion: version,
    versionFile: false,
    clientJar: false,
    loaderProfile: false,
    libraries: null,
    assets: null,
    javaComponent: null,
    complete: false,
  }
  let paths
  try {
    const files = storePaths(store)
    paths = { versionJson: files.versionJson(version), clientJar: files.clientJar(version) }
  } catch {
    return absent // an id the store cannot hold: never installed
  }
  const versionFile = await isFile(paths.versionJson)
  let javaComponent: string | null = null
  if (versionFile) {
    try {
      javaComponent = javaRequirementOf(JSON.parse(await readFile(paths.versionJson, 'utf8'))).component
    } catch {
      javaComponent = null
    }
  }
  return { ...absent, versionFile, clientJar: await isFile(paths.clientJar), javaComponent }
}

/**
 * The session, with its start, its enumeration and each answer also handed to the watch. A watch
 * that throws never takes the session down; what it threw is said on `logger` (TEC-09 a).
 */
export function watchedSession(
  session: ManagedRenderSession,
  watch: SessionWatch,
  logger?: Logger,
): ManagedRenderSession {
  const quietly = (call: 'started' | 'enumerated' | 'answered', notify: () => void): void => {
    try {
      notify()
    } catch (error) {
      logger?.warn('a session watch threw; the session goes on', { session: session.id, call, error })
    }
  }
  return {
    get id() {
      return session.id
    },
    get state() {
      return session.state
    },
    get failure() {
      return session.failure
    },
    get outstanding() {
      return session.outstanding
    },
    get lastHeartbeat() {
      return session.lastHeartbeat
    },
    async start() {
      const ready = await session.start()
      quietly('started', () => watch.started(ready))
      return ready
    },
    stop: (reason) => session.stop(reason),
    async enumerate(request) {
      const entries = await session.enumerate(request)
      quietly('enumerated', () => watch.enumerated(entries))
      return entries
    },
    render(job) {
      const answer = session.render(job)
      answer.then(
        (outcome) => quietly('answered', () => watch.answered(job, outcome)),
        () => undefined,
      )
      return answer
    },
    cancel: (jobs) => session.cancel(jobs),
  }
}

/** Opens a session through `open`, watched when the preparation was given a watcher. */
export function openWatchedSession(
  watcher: SessionWatcher | undefined,
  attempt: number,
  sessionDir: string,
  sessionId: string,
  open: (events: SessionEvents | undefined) => ManagedRenderSession,
  logger?: Logger,
): ManagedRenderSession {
  if (watcher === undefined) return open(undefined)
  const watch = watcher(sessionId, sessionDir, attempt)
  return watchedSession(open(watch.events), watch, logger)
}

export function agentSummary(entry: AgentEntry): VersionInstalled['agent'] {
  return {
    family: entry.family,
    agentVersion: entry.agentVersion,
    renderRevision: entry.renderRevision,
    loader: { kind: entry.loader.kind, version: entry.loader.version },
  }
}

/** `mas versions status --json` over the services of a data folder (packages/cli/src/commands/versions.ts). */
async function versionStatusOf(
  services: MinecraftServices,
  version: string,
  log: (message: string) => void,
): Promise<VersionStatus> {
  let snapshot: CatalogSnapshot | null = null
  try {
    snapshot = await services.catalog.load()
  } catch (error) {
    if (!(error instanceof CatalogUnavailableError)) throw error
    log(`${error.message} Type and family of ${version} are unknown.`)
  }
  const listed = snapshot === null ? null : (findVersion(snapshot, version) ?? null)
  const entry = agentFor(services.agents, version)
  if (snapshot !== null && listed === null && entry === null) {
    throw new UnknownVersionError(version, `Minecraft ${version} is not in Mojang's version manifest`)
  }
  // The agent is reported only once its jar matches agents.json (SHA-256 and size).
  let agent: VersionStatus['agent'] = null
  if (entry !== null) {
    try {
      const chosen = await services.agents.choose(version)
      agent = { ...agentSummary(chosen.entry), jar: chosen.jarPath }
    } catch (error) {
      log(`the agent of ${version} is unusable: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  const install =
    entry === null
      ? await vanillaStatus(services.folders.store, version)
      : await services.runtime.status(version, entry.loader)
  const runtime = (await services.javaRuntimes.list()).find((item) => item.component === install.javaComponent) ?? null
  const instanceDir = entry === null ? null : safeJoin(services.folders.instances, `${version}__${entry.family}`)
  return {
    schema: CLI_OUTPUT_SCHEMA_VERSION,
    version,
    type: listed?.type ?? null,
    family: entry?.family ?? (snapshot === null ? null : expectedFamily(version, snapshot)),
    agent,
    install: {
      state: installStateOf(install),
      versionFile: install.versionFile,
      clientJar: install.clientJar,
      loaderProfile: install.loaderProfile,
      libraries: install.libraries,
      assets: install.assets,
    },
    java: { component: install.javaComponent, installed: runtime !== null, version: runtime?.version ?? null },
    instance:
      instanceDir === null
        ? null
        : {
            dir: instanceDir,
            exists: await stat(instanceDir).then(
              (info) => info.isDirectory(),
              () => false,
            ),
          },
  }
}

/**
 * The backend of the application: @mas/core over the data folder, the agents of `agentsDir`. The
 * services of a data folder are made once (the agent catalog is read then) and kept.
 */
export function createSystemBackend(agentsDir: string, logger?: Logger): EngineBackend {
  const made = new Map<string, Promise<MinecraftServices>>()
  const servicesOf = (dataDir: string): Promise<MinecraftServices> => {
    let services = made.get(dataDir)
    if (services === undefined) {
      services = createMinecraftServices({ dataDir, agentsDir, ...(logger === undefined ? {} : { logger }) })
      made.set(dataDir, services)
      services.catch(() => made.delete(dataDir))
    }
    return services
  }

  return {
    async services(dataDir) {
      const services = await servicesOf(dataDir)
      return {
        catalog: services.catalog,
        agents: services.agents,
        installStatus: (version) => {
          const agent = agentFor(services.agents, version)
          return agent === null
            ? vanillaStatus(services.folders.store, version)
            : services.runtime.status(version, agent.loader)
        },
      }
    },

    async prepareGame(request) {
      const services = await servicesOf(request.dataDir)
      const prepared = await prepareVersion(services, request.version, {
        signal: request.signal,
        onProgress: request.onProgress,
      })
      const version = prepared.game.gameVersion
      const clientJar = storePaths(services.folders.store).clientJar(version)
      // D-216: the packs are checked once the jar is here, before any session is opened. Wave U6B
      // (D-222): the mods too, against the agent just verified and the Java of the installed version.
      const modGame = modGameOf(version, prepared.agent.entry, prepared.game.javaMajor)
      const environment = await gameEnvironment(
        request.dataDir,
        request.resourcePacks,
        request.mods,
        version,
        clientJar,
        modGame,
        logger,
      )
      const instanceEnvironment = environment === null ? null : instanceEnvironmentOf(environment)
      return {
        version,
        clientJar,
        agent: { family: prepared.agent.entry.family, renderRevision: prepared.agent.entry.renderRevision },
        sessionsDir: services.folders.sessions,
        // Without packs the access has no `environment` key, as before U6A.
        ...(environment === null ? {} : { environment }),
        ...(logger === undefined ? {} : { logger }),
        openSession: (attempt, sessionDir, sessionId) =>
          openWatchedSession(
            request.watcher,
            attempt,
            sessionDir,
            sessionId,
            (events) =>
              createRenderSession({
                launcher: createGameLauncher({
                  runtime: services.runtime,
                  instances: services.instances,
                  agent: prepared.agent,
                  game: prepared.game,
                  java: prepared.java,
                  ...(instanceEnvironment === null ? {} : { environment: instanceEnvironment }),
                  logDir: sessionDir,
                  memoryMb: request.memoryMb,
                  ...(logger === undefined ? {} : { logger }),
                }),
                sessionDir,
                id: sessionId,
                ...eventsOption(withLaunchRefusal(events, request.onLaunchRefused)),
                ...(logger === undefined ? {} : { logger }),
              }),
            logger,
          ),
      }
    },

    async installedClientJar(dataDir, version) {
      let clientJar: string
      try {
        // The store of the services (dataFolders), without reading the agent catalog.
        clientJar = storePaths(dataFolders(dataDir).store).clientJar(version)
      } catch {
        return null // an id the store cannot hold: never installed
      }
      return (await isFile(clientJar)) ? clientJar : null
    },

    async modGame(dataDir, version) {
      const services = await servicesOf(dataDir)
      const entry = agentFor(services.agents, version)
      if (entry === null) return null
      return modGameOf(version, entry, await installedJavaMajor(services.folders.store, version))
    },

    async installVersion(request) {
      const services = await servicesOf(request.dataDir)
      const prepared = await prepareVersion(services, request.version, {
        signal: request.signal,
        onProgress: request.onProgress,
      })
      return {
        version: request.version,
        agent: agentSummary(prepared.agent.entry),
        profileId: prepared.game.profileId,
        java: { component: prepared.java.component, version: prepared.java.version },
        durationMs: Math.max(0, Math.round(prepared.durationMs)),
        downloadedFiles: prepared.install.downloadedFiles,
        downloadedBytes: prepared.install.downloadedBytes,
        keptFiles: prepared.install.keptFiles,
      }
    },

    async scanVersions(request) {
      const services = await servicesOf(request.dataDir)
      const deps = {
        storeDir: services.folders.store,
        catalogDir: services.folders.catalog,
        downloader: services.downloader,
        resolveVersion: (version: string) => services.resolveVersion(version),
      }
      return scanVersions(
        {
          fetch: (version, signal) => fetchVersionAssets(deps, version, signal === undefined ? {} : { signal }),
          now: () => new Date(),
          cacheFile: safeJoin(services.folders.catalog, ASSET_CHANGES_FILE_NAME),
          signal: request.signal,
          onProgress: request.onProgress,
          onWarning: (message) => logger?.warn(message),
        },
        request.pairs,
        request.series,
      )
    },

    versionStatus: async (dataDir, version, log) => versionStatusOf(await servicesOf(dataDir), version, log),

    readCacheReport: (dataDir) => readCacheReport(dataDir),
    cleanCache: (dataDir, request, options) => cleanCache(dataDir, request, options),
  }
}
