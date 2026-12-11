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
// into the instance's mods/; a launch Fabric Loader refuses is told by the loader's own sentence. Wave
// U6C (D-228, D-231, D-233): a collection of NeoForge mods prepares the version with its NeoForge agent,
// has its mods checked and ordered as FancyModLoader does (ModGame of that agent, GameAccess.modOrder),
// and a launch FML refuses is told by FML's own sentence; anything else is prepared exactly as before.
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import {
  ASSET_CHANGES_FILE_NAME,
  CLI_OUTPUT_SCHEMA_VERSION,
  type AgentEntry,
  type InventoryEntry,
  type KeptModLoader,
  type ModRef,
  type ResourcePackRef,
  type VersionInstall,
  type VersionsDiff,
  type VersionsScan,
  type VersionStatus,
} from '@mas/contracts'
import {
  CatalogUnavailableError,
  collectionAgentLoader,
  cleanCache,
  createGameLauncher,
  createMinecraftServices,
  createModStore,
  createPackStore,
  createRenderSession,
  dataFolders,
  diffVersions,
  expectedFamily,
  fetchVersionAssets,
  findVersion,
  installStateOf,
  javaRequirementOf,
  modGameOf,
  noModGame,
  prepareVersion,
  readCacheReport,
  resolveEnvironment,
  safeJoin,
  scanVersions,
  storePaths,
  UnknownVersionError,
  type AgentCatalog,
  type CacheCleanOptions,
  renderCacheAccessOf,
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
  type VersionDiffProgress,
  type VersionScanProgress,
} from '@mas/core'
import { withModLoader } from './errors.ts'

/** The read-only side of the Minecraft services of one data folder. Nothing here downloads a game file. */
export interface EngineServices {
  readonly catalog: Pick<VersionCatalog, 'load'>
  readonly agents: Pick<AgentCatalog, 'agents' | 'agentsOf' | 'notice' | 'supportedVersions' | 'problemOf'>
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
  /**
   * Wave U6C (D-231): the loader of the collection's mods (collectionModLoader of its profile), read with
   * them. `neoforge` (with mods) prepares the version with its NeoForge agent; absent or `fabric`, the
   * version's own agent, exactly as before.
   */
  readonly modLoader?: KeptModLoader | undefined
  /** Memory of each game session (settings.json, game.memoryMb). */
  readonly memoryMb: number
  readonly signal: AbortSignal
  readonly onProgress: (progress: DownloadProgress) => void
  /** Watches each game session the workflows open (the rendering studio). */
  readonly watcher?: SessionWatcher | undefined
  /**
   * Wave U6B (D-227): told when a session fails because Fabric Loader refused to start the game (the
   * crash evidence `fabric-loader`, read from the instance's logs/latest.log), so that the operation
   * says the loader's own sentence rather than a bare crash (launchRefusals). Wave U6C (D-233): also
   * when FancyModLoader refused it (`neoforge-loader`).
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

export interface CompareVersionsRequest {
  readonly dataDir: string
  /** The version compared against. */
  readonly older: string
  readonly newer: string
  readonly signal: AbortSignal
  readonly onProgress: (progress: VersionDiffProgress) => void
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
   * own mod id; null when no agent is built for the version (it takes no mod). Downloads nothing. Wave
   * U6C (D-228): `loader` `neoforge`, what its NeoForge agent gives NeoForge mods (null without one).
   */
  modGame(dataDir: string, version: string, loader?: KeptModLoader): Promise<ModGame | null>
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
  /**
   * Wave U7 (D-236): as `mas versions diff`, downloads what is missing of the two versions' files
   * (official hosts, verified), compares them with the image facts of every PNG file. Keeps nothing.
   * Called only after the attestation.
   */
  compareVersions(request: CompareVersionsRequest): Promise<VersionsDiff>
  /** Wave 08: what of a version the data folder holds, as `mas versions status --json`. Downloads no game file. */
  versionStatus(dataDir: string, version: string, log: (message: string) => void): Promise<VersionStatus>
  readCacheReport(dataDir: string): Promise<CacheReport>
  cleanCache(dataDir: string, request: CacheCleanRequest, options: CacheCleanOptions): Promise<CacheCleanResult>
}

/**
 * The agent built for exactly this version (agents/dist/agents.json), not verified yet: its own one
 * (Fabric or Ornithe), never its NeoForge agent (wave U6C, D-228: that one runs NeoForge mods only).
 */
export function agentFor(agents: Pick<AgentCatalog, 'agentsOf'>, version: string): AgentEntry | null {
  return agents.agentsOf(version).find((entry) => entry.loader.kind !== 'neoforge') ?? null
}

/** Wave U6C (D-228): the NeoForge agent built for exactly this version, null when it has none. */
export function neoforgeAgentFor(agents: Pick<AgentCatalog, 'agentsOf'>, version: string): AgentEntry | null {
  return agents.agentsOf(version).find((entry) => entry.loader.kind === 'neoforge') ?? null
}

/** The agent of the version that runs the mods of `loader` (D-228): its NeoForge one, or its own. */
export function agentOfLoader(
  agents: Pick<AgentCatalog, 'agentsOf'>,
  version: string,
  loader: KeptModLoader,
): AgentEntry | null {
  return loader === 'neoforge' ? neoforgeAgentFor(agents, version) : agentFor(agents, version)
}

/**
 * The loader whose agent prepares the game of a request (D-228): `neoforge` for NeoForge mods, undefined
 * otherwise (no mod, Fabric mods: the version's own agent), as collectionAgentLoader says of a profile.
 */
export function agentLoaderOf(request: Pick<PrepareGameRequest, 'mods' | 'modLoader'>): 'neoforge' | undefined {
  return collectionAgentLoader({
    mods: [...request.mods],
    ...(request.modLoader === 'neoforge' ? { modLoader: 'neoforge' as const } : {}),
  })
}

/**
 * The context of FancyModLoader's order for a NeoForge game (D-234, GameAccess.modOrder): the agent's
 * mod id and its file name in mods/ (instanceManager.ts copies the agent jar there under its own name).
 */
export function modOrderOf(modGame: ModGame | null, agentJar: string): NonNullable<GameAccess['modOrder']> {
  return { agentModId: modGame?.agentModId ?? null, agentFileName: path.basename(agentJar) }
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
 * The environment a game of `version` launches with for these packs (top first) and these mods (a
 * set): every pack kept, checked against the version's own rule and accepted where the game would ask
 * (D-212, D-216); every mod kept, accepted to run and its checks without error (D-222, D-225), against
 * `modGame` (null: the version takes no mod). EnvironmentError for the first problem; null without
 * packs or mods. `clientJar` must exist: call it once the version is prepared (its pack format from
 * 1.14 is read there). Without mods, exactly the U6A call: same environment, same id. The ModGame is
 * built by core's modGameOf, shared with the command line (wave U6C). Wave U6C (D-231): `loader`
 * `neoforge` checks the mods with FancyModLoader's rules against the NeoForge agent's `modGame`;
 * absent, the U6B call. An EnvironmentError keeps the loader for its check sentences (errors.ts).
 */
export async function gameEnvironment(
  dataDir: string,
  resourcePacks: readonly ResourcePackRef[],
  mods: readonly ModRef[],
  version: string,
  clientJar: string,
  modGame: ModGame | null,
  logger?: Logger,
  loader?: KeptModLoader,
): Promise<ResolvedEnvironment | null> {
  if (resourcePacks.length === 0 && mods.length === 0) return null
  const packs = packStoreOf(dataDir, logger)
  if (mods.length === 0) return resolveEnvironment(packs, resourcePacks, version, clientJar)
  return resolveEnvironment(packs, resourcePacks, version, clientJar, {
    store: modStoreOf(dataDir, logger),
    refs: mods,
    game: modGame ?? noModGame(version),
    // Fabric is resolveEnvironment's default: a Fabric list is asked exactly what U6B asked.
    ...(loader === 'neoforge' ? { loader } : {}),
  }).catch((error: unknown) => {
    throw withModLoader(error, loader ?? 'fabric')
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
 * evidence `fabric-loader`, D-227) or FancyModLoader refusing it (`neoforge-loader`, D-233) also told
 * to `onRefused`. Unchanged without `onRefused`.
 */
export function withLaunchRefusal(
  events: SessionEvents | undefined,
  onRefused: ((crash: CrashEvidence) => void) | undefined,
): SessionEvents | undefined {
  if (onRefused === undefined) return events
  return {
    ...events,
    onFailed: (error) => {
      const crash = error.crash
      if (crash !== undefined && crash !== null && (crash.kind === 'fabric-loader' || crash.kind === 'neoforge-loader'))
        onRefused(crash)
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
 * services of a data folder are made once (the agent catalog is read then) and kept. D-247: with
 * `agentsSha256`, the catalog refuses an agents.json that is not the one the main process checked.
 */
export function createSystemBackend(
  agentsDir: string,
  agentsSha256: string | undefined,
  logger?: Logger,
): EngineBackend {
  const made = new Map<string, Promise<MinecraftServices>>()
  const servicesOf = (dataDir: string): Promise<MinecraftServices> => {
    let services = made.get(dataDir)
    if (services === undefined) {
      services = createMinecraftServices({
        dataDir,
        agentsDir,
        ...(agentsSha256 === undefined ? {} : { agentsSha256 }),
        ...(logger === undefined ? {} : { logger }),
      })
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
      // Wave U6C (D-228): NeoForge mods need the version's NeoForge agent (refused before any download
      // when it has none); otherwise the version's own agent, as before.
      const loader = agentLoaderOf(request)
      const prepared = await prepareVersion(services, request.version, {
        signal: request.signal,
        onProgress: request.onProgress,
        ...(loader === undefined ? {} : { loader }),
      })
      const version = prepared.game.gameVersion
      const clientJar = storePaths(services.folders.store).clientJar(version)
      // D-216: the packs are checked once the jar is here, before any session is opened. Wave U6B
      // (D-222): the mods too, against the agent just verified and the Java of the installed version.
      // Wave U6C: no ModGame.fmlVersion, so the checks take the FML of the pinned NeoForge release.
      const modGame = modGameOf(version, prepared.agent.entry, prepared.game.javaMajor)
      const environment = await gameEnvironment(
        request.dataDir,
        request.resourcePacks,
        request.mods,
        version,
        clientJar,
        modGame,
        logger,
        loader,
      )
      const instanceEnvironment = environment === null ? null : instanceEnvironmentOf(environment)
      return {
        version,
        clientJar,
        agent: { family: prepared.agent.entry.family, renderRevision: prepared.agent.entry.renderRevision },
        sessionsDir: services.folders.sessions,
        // Without packs the access has no `environment` key, as before U6A.
        ...(environment === null ? {} : { environment }),
        // Wave U6C (D-234): the agent's jar sits in mods/ beside the NeoForge mods, under its own name.
        ...(loader === 'neoforge' ? { modOrder: modOrderOf(modGame, prepared.agent.jarPath) } : {}),
        // Wave U7 (D-235): the render cache shared across collections, for this agent.
        renderCache: renderCacheAccessOf(request.dataDir, prepared.agent.entry),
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

    async modGame(dataDir, version, loader = 'fabric') {
      const services = await servicesOf(dataDir)
      const entry = agentOfLoader(services.agents, version, loader)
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

    async compareVersions(request) {
      const services = await servicesOf(request.dataDir)
      const deps = {
        storeDir: services.folders.store,
        catalogDir: services.folders.catalog,
        downloader: services.downloader,
        resolveVersion: (version: string) => services.resolveVersion(version),
      }
      return diffVersions(
        {
          fetch: (version, signal) => fetchVersionAssets(deps, version, signal === undefined ? {} : { signal }),
          now: () => new Date(),
          signal: request.signal,
          onProgress: request.onProgress,
          assetObjectPath: storePaths(services.folders.store).assetObject,
        },
        request.older,
        request.newer,
      )
    },

    versionStatus: async (dataDir, version, log) => versionStatusOf(await servicesOf(dataDir), version, log),

    readCacheReport: (dataDir) => readCacheReport(dataDir),
    cleanCache: (dataDir, request, options) => cleanCache(dataDir, request, options),
  }
}
