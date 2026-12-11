// TEST CODE ONLY (I-1, I-4): the backend of the test engine (`electron-vite build --mode e2e`). An offline version catalog, a fake agent built for 26.3 and 26.2, a synthetic client jar
// drawn by us instead of a download, and the fake game of @mas/core/testing, which draws each
// element as a square of one colour. Nothing is downloaded and no game is launched. The synthetic
// jar goes to <data>/e2e-synthetic/, never into the store of real versions. Never imported by the
// production engine (lint: src/engine/testing/ only).
//
// Wave 08 (the update path of the e2e tests: a current collection generated in 26.2, then 26.3
// previewed, reviewed and integrated): the two versions differ as two real releases would.
// 26.3 adds an element (TEST_CHANGES.added) and drops one of 26.2 (TEST_CHANGES.removed); a few
// elements are drawn in another colour (TEST_CHANGES.redrawn), one of them through a new texture
// in the 26.3 jar so that its source fingerprint changes too. The hello the studio shows carries a
// GPU and a game version shaped like a real client's (still marked as the fake agent). Wave U4: a
// comparison of assets (versions.scan) reads the same synthetic jars with a one-file asset index,
// written apart (<data>/e2e-synthetic/scan/) so that a compared version does not read as installed;
// it runs the real comparison and keeps its results as the application does. Wave U6A: the version.json
// of each synthetic jar names the pack format the real release has, so that resource packs are
// checked as for the real game; a collection with packs has its environment resolved by the same
// code as the production backend, and each preparation is kept for the tests (`preparations`). The
// fake game draws the same squares with or without packs. Wave U6B: the fake agent runs Fabric Loader
// 0.20.1 as every real Fabric family does, its versions give Java 21 once installed and its mod id is
// the one of the 26.x agent (`testModGame`); a collection with mods has them checked and resolved by
// the same code as the production backend, and its instance lists them (`preparations`). The fake game
// does not load mods: it draws the same squares. Wave U6C: with `neoforge`, 26.3 also has a NeoForge
// agent (TEST_NEOFORGE_AGENT, family neoforge-26); a collection of NeoForge mods is prepared with it as
// the production backend does (its ModGame, its mod order), and `neoforgeRefusal` makes FancyModLoader
// refuse the launch with the crash evidence `neoforge-loader`.
import { createHash } from 'node:crypto'
import { mkdir, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import {
  ASSET_CHANGES_FILE_NAME,
  assetKey,
  CLI_OUTPUT_SCHEMA_VERSION,
  type AgentEntry,
  type InventoryEntry,
  type VersionStatus,
} from '@mas/contracts'
import {
  agentModIdOf,
  cleanCache,
  modGameOf,
  createRenderSession,
  dataFolders,
  diffVersions,
  installStateOf,
  readCacheReport,
  safeJoin,
  scanVersions,
  UnknownVersionError,
  type CatalogSnapshot,
  type ComparedVersionFiles,
  type CrashEvidence,
  type GameAccess,
  type GameProcess,
  type InstallStatus,
  type InstanceEnvironment,
  type ManagedRenderSession,
  type ModGame,
  type SessionLauncher,
} from '@mas/core'
import {
  buildStoredZip,
  createFakeGame,
  encodeTestPng,
  FAKE_ENTRIES,
  fakeEntry,
  iconImage,
  syntheticClientJarFiles,
  type FakeGame,
} from '@mas/core/testing'
import {
  agentFor,
  agentLoaderOf,
  agentSummary,
  eventsOption,
  gameEnvironment,
  instanceEnvironmentOf,
  modOrderOf,
  neoforgeAgentFor,
  openWatchedSession,
  withLaunchRefusal,
  type EngineBackend,
  type EngineServices,
} from '../backend.ts'

/** The versions of the offline catalog: two with the fake agent, one without any agent. */
export const TEST_VERSIONS = { latest: '26.3', supported: ['26.3', '26.2'], unsupported: '1.8.9' } as const

const RELEASES = [
  { id: '26.3', releaseTime: '2026-11-17T10:00:00Z' },
  { id: '26.2', releaseTime: '2026-08-11T10:00:00Z' },
  { id: '1.8.9', releaseTime: '2015-12-03T09:24:39Z' },
] as const

/** What changes from 26.2 to 26.3, as asset keys of the collections. */
export const TEST_CHANGES = {
  /** Listed by 26.3 only. */
  added: ['inventory/minecraft:copper_lantern'],
  /** Listed by 26.2 only. */
  removed: ['inventory/minecraft:wither_rose'],
  /**
   * Drawn in another colour by 26.3; the diamond also has a new texture in the 26.3 jar. D-249: the
   * diamond is redrawn whole (25 % of its pixels differ), the healing potion only in a corner of its
   * square (0.391 %), so that the modified elements differ by different shares.
   */
  redrawn: ['inventory/minecraft:diamond', 'inventory/minecraft:potion#healing'],
} as const

/** D-249: the redrawn elements that 26.3 changes only in a corner (`touchedUp`). */
const TOUCHED_UP: ReadonlySet<string> = new Set<string>(['inventory/minecraft:potion#healing'])

/** The square of `iconImage` with its top-left corner, a sixteenth of the side wide, in another colour. */
function touchedUp(image: ReturnType<typeof iconImage>, corner: Colour): ReturnType<typeof iconImage> {
  const size = image.width
  const low = Math.floor(size / 4)
  const side = Math.max(1, Math.floor(size / 16))
  const data = Uint8Array.from(image.data)
  for (let y = low; y < low + side; y++) {
    for (let x = low; x < low + side; x++) data.set([...corner, 255], (y * size + x) * 4)
  }
  return { width: size, height: image.height, data }
}

const ONLY_IN: Readonly<Record<string, readonly InventoryEntry[]>> = {
  '26.2': [fakeEntry({ kind: 'item', id: 'minecraft:wither_rose', isBlock: true, order: 3 })],
  '26.3': [fakeEntry({ kind: 'item', id: 'minecraft:copper_lantern', isBlock: true, order: 2 })],
}

/**
 * D-248: with `failures`, four more elements whose render fails, as the owner's 26.4 collection had such
 * failures in every update: air draws nothing (`empty_render`) and the bubble column is not offered
 * (`unsupported`) in both versions; the structure void draws nothing in 26.2 and renders in 26.3; the light
 * block draws nothing in 26.2 and fails with `game_error` in 26.3.
 */
export const TEST_FAILURES = {
  air: 'inventory/minecraft:air',
  bubbleColumn: 'inventory/minecraft:bubble_column',
  structureVoid: 'inventory/minecraft:structure_void',
  light: 'inventory/minecraft:light',
} as const

const FAILING_ENTRIES: readonly InventoryEntry[] = [
  fakeEntry({ kind: 'item', id: 'minecraft:air', order: 30 }),
  fakeEntry({ kind: 'item', id: 'minecraft:bubble_column', order: 31 }),
  fakeEntry({ kind: 'item', id: 'minecraft:structure_void', order: 32 }),
  fakeEntry({ kind: 'item', id: 'minecraft:light', order: 33 }),
]

type FailureCode = 'empty_render' | 'unsupported' | 'game_error'

/** The code each failing element fails with in a version; absent: it renders. */
const FAILURES_IN: Readonly<Record<string, Readonly<Record<string, FailureCode>>>> = {
  '26.2': {
    [TEST_FAILURES.air]: 'empty_render',
    [TEST_FAILURES.bubbleColumn]: 'unsupported',
    [TEST_FAILURES.structureVoid]: 'empty_render',
    [TEST_FAILURES.light]: 'empty_render',
  },
  '26.3': {
    [TEST_FAILURES.air]: 'empty_render',
    [TEST_FAILURES.bubbleColumn]: 'unsupported',
    [TEST_FAILURES.light]: 'game_error',
  },
}

const FAILURE_MESSAGES: Readonly<Record<FailureCode, string>> = {
  empty_render: 'the game drew nothing for this element',
  unsupported: 'this render is not offered for this element',
  game_error: 'the game threw an error while drawing this element',
}

/** The elements the fake game of `version` lists; with `failures` (D-248), the four failing ones too. */
export function testEntries(version: string, failures = false): readonly InventoryEntry[] {
  return [...FAKE_ENTRIES, ...(ONLY_IN[version] ?? []), ...(failures ? FAILING_ENTRIES : [])]
}

const REDRAWN_IN = new Map<string, ReadonlySet<string>>([['26.3', new Set<string>(TEST_CHANGES.redrawn)]])

/**
 * The resource pack format of each version, as the version.json of the real release says it (U6A:
 * `pack_version`, read from the jars by the coordinator): 26.2 reads 88.0, 26.3 reads 97.1.
 */
const PACK_VERSIONS: Readonly<Record<string, object>> = {
  '26.2': { resource_major: 88, resource_minor: 0, data_major: 107, data_minor: 1 },
  '26.3': { resource_major: 97, resource_minor: 1, data_major: 121, data_minor: 0 },
}

/** The client jar of `version`: 26.3 draws the diamond texture in another colour. */
export function testClientJar(version: string): Buffer {
  const files = syntheticClientJarFiles(version)
  const packVersion = PACK_VERSIONS[version]
  if (packVersion !== undefined) {
    files.set(
      'version.json',
      Buffer.from(`${JSON.stringify({ id: version, synthetic: true, pack_version: packVersion })}\n`, 'utf8'),
    )
  }
  if (version === '26.3') {
    files.set('assets/minecraft/textures/item/diamond.png', encodeTestPng(iconImage(16, [70, 120, 230])))
  }
  return buildStoredZip(files)
}

const sha = (algorithm: 'sha1' | 'sha256', text: string) => createHash(algorithm).update(text, 'utf8').digest('hex')

/** Mojang's manifest as the catalog would serve it from its cache, never fetched. */
export function testCatalogSnapshot(): CatalogSnapshot {
  return {
    source: 'cache',
    fetchedAt: new Date('2026-11-28T08:00:00Z'),
    warning: null,
    latest: { release: TEST_VERSIONS.latest, snapshot: TEST_VERSIONS.latest },
    versions: RELEASES.map((release) => {
      const sha1 = sha('sha1', release.id)
      return {
        id: release.id,
        type: 'release' as const,
        url: `https://piston-meta.mojang.com/v1/packages/${sha1}/${release.id}.json`,
        sha1,
        releaseTime: release.releaseTime,
      }
    }),
  }
}

/** The fake agent, as agents/dist/agents.json would list it. Its jar does not exist: nothing loads it. */
export const TEST_AGENT: AgentEntry = {
  family: 'fake',
  agentVersion: '0.0.0-test',
  renderRevision: 0,
  protocol: [1],
  gameVersions: [...TEST_VERSIONS.supported],
  // Wave U6B: the loader of every real Fabric family, so that mods are checked as they would be.
  loader: { kind: 'fabric', version: '0.20.1' },
  jar: { file: 'mas-agent-fake.jar', sha256: sha('sha256', 'mas-agent-fake'), size: 1 },
}

/**
 * Wave U6C (D-228): the NeoForge agent of 26.3 (TestBackendOptions.neoforge), in the real family of
 * the 26.x NeoForge agents so that its mod id is the real one; its jar does not exist either.
 */
export const TEST_NEOFORGE_AGENT: AgentEntry = {
  family: 'neoforge-26',
  agentVersion: '0.0.0-test',
  renderRevision: 0,
  protocol: [1],
  gameVersions: ['26.3'],
  loader: { kind: 'neoforge', version: '26.3.0.119' },
  jar: { file: 'mas-agent-neoforge-26.jar', sha256: sha('sha256', 'mas-agent-neoforge-26'), size: 1 },
}

/**
 * What the fake agent's game gives mods (D-222): its family, loader 0.20.1, Java 21 once the version
 * is "installed" (null before, as for a real version not installed) and the mod id of the 26.x
 * agent it stands for (the `fake` family has no agent of its own, agentModIdOf would refuse it).
 */
export function testModGame(version: string, installed: boolean): ModGame {
  return {
    version,
    family: TEST_AGENT.family,
    loader: { ...TEST_AGENT.loader },
    javaMajor: installed ? TEST_JAVA_MAJOR : null,
    agentModId: agentModIdOf('fabric-26'),
  }
}

/** The GPU the hello of the fake agent names, shaped like a real client's. */
export const TEST_GPU = {
  backend: 'opengl',
  vendor: 'Mesa (fake agent)',
  renderer: 'llvmpipe (LLVM 17.0.6, 256 bits)',
} as const

const TEST_JAVA = { component: 'java-runtime-delta', version: '21.0.7' } as const
const TEST_JAVA_MAJOR = 21

type Colour = readonly [number, number, number]

function colourOf(text: string): Colour {
  const digest = createHash('sha256').update(text, 'utf8').digest()
  // Never close to the magenta of a missing texture: green stays in the middle.
  return [digest[0] ?? 0, 64 + ((digest[1] ?? 0) % 128), digest[2] ?? 0]
}

const FAST_TIMEOUTS = { helloMs: 2000, readyMs: 2000, heartbeatSilenceMs: 1000, stopMs: 500 }

export interface TestBackendOptions {
  /** Time the fake agent spends on each render job (cancel and shutdown tests). Default 1 ms. */
  readonly renderDelayMs?: number
  /** Time the fake download takes. Default 0. */
  readonly prepareDelayMs?: number
  /**
   * Wave U6B: a game prepared with mods is refused by "Fabric Loader" with this sentence: it exits
   * before its agent connects, with the crash evidence `fabric-loader` a real refusal gives (D-227).
   */
  readonly fabricRefusal?: string
  /** Wave U6C: 26.3 also has a NeoForge agent (TEST_NEOFORGE_AGENT). */
  readonly neoforge?: boolean
  /** D-248: the game lists four more elements whose render fails (TEST_FAILURES). */
  readonly failures?: boolean
  /**
   * Wave U6C: a game prepared with NeoForge mods is refused by "FancyModLoader" with this sentence: it
   * exits before its agent connects, with the crash evidence `neoforge-loader` (D-233).
   */
  readonly neoforgeRefusal?: string
}

/** One preparation of the game (wave U6A): what the workflows got, and the instance a real game would use. */
export interface TestPreparation {
  readonly version: string
  readonly access: GameAccess
  /** What the production backend gives createGameLauncher; null for the game alone (shared instance). */
  readonly instance: InstanceEnvironment | null
  /** Wave U6C: `neoforge` when the game was prepared with the NeoForge agent; undefined otherwise. */
  readonly loader: 'neoforge' | undefined
}

export interface TestBackend extends EngineBackend {
  /** The fake games launched, one per preparation. */
  readonly games: readonly FakeGame[]
  /** Every preparation of the game, in order. */
  readonly preparations: readonly TestPreparation[]
  /** Highest number of game processes that ran at the same time. */
  maxConcurrentGames(): number
  /** Game processes alive now. */
  runningGames(): number
}

function syntheticJarPath(dataDir: string, version: string): string {
  return path.join(dataDir, 'e2e-synthetic', `${version}.jar`)
}

async function exists(file: string): Promise<boolean> {
  return stat(file).then(
    () => true,
    () => false,
  )
}

/**
 * The session, its hello carrying the GPU and the game of a real client instead of `fake`. Wave U6C:
 * `agent`, the agent the game was prepared with (the fake agent always says `fake`, so the NeoForge
 * agent's family and loader are put in its hello as a real NeoForge agent would say them).
 */
function withRealisticHello(
  session: ManagedRenderSession,
  version: string,
  agent: AgentEntry = TEST_AGENT,
): ManagedRenderSession {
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
      return {
        ...ready,
        hello: {
          ...ready.hello,
          ...(agent === TEST_AGENT ? {} : { agent: { ...ready.hello.agent, family: agent.family } }),
          game: { version, loader: `${agent.loader.kind} ${agent.loader.version}`, javaVersion: TEST_JAVA.version },
          gpu: { ...TEST_GPU },
        },
      }
    },
    stop: (reason) => session.stop(reason),
    enumerate: (request) => session.enumerate(request),
    render: (job) => session.render(job),
    cancel: (jobs) => session.cancel(jobs),
  }
}

export function createTestBackend(options: TestBackendOptions = {}): TestBackend {
  const games: FakeGame[] = []
  const preparations: TestPreparation[] = []
  let running = 0
  let maxRunning = 0

  /**
   * Counts the game processes alive, to prove that two never run at once. With `refusal`, each process
   * exits at once as a game Fabric Loader refused would.
   */
  const counted = (game: FakeGame, refusal: CrashEvidence | null): SessionLauncher => ({
    async start(properties) {
      const process: GameProcess = await game.start(properties)
      running++
      maxRunning = Math.max(maxRunning, running)
      void process.exited.then(() => {
        running--
      })
      if (refusal !== null) setTimeout(() => game.processes.at(-1)?.crash(refusal), 10)
      return process
    },
  })

  const catalog: EngineServices['catalog'] = { load: () => Promise.resolve(testCatalogSnapshot()) }
  const listed = options.neoforge === true ? [TEST_AGENT, TEST_NEOFORGE_AGENT] : [TEST_AGENT]
  const agents: EngineServices['agents'] = {
    agents: listed,
    agentsOf: (version) => listed.filter((entry) => entry.gameVersions.includes(version)),
    notice: null,
    supportedVersions: () => [...TEST_VERSIONS.supported].sort(),
    problemOf: () => Promise.resolve(null),
  }

  /** "Installed" once the synthetic jar of the version was drawn. */
  const installStatus = async (dataDir: string, version: string): Promise<InstallStatus> => {
    const prepared = agentFor(agents, version) !== null && (await exists(syntheticJarPath(dataDir, version)))
    return {
      gameVersion: version,
      versionFile: prepared,
      clientJar: prepared,
      loaderProfile: prepared,
      libraries: null,
      assets: null,
      javaComponent: prepared ? TEST_JAVA.component : null,
      complete: prepared,
    }
  }

  /** The fake download: the synthetic jar of the version, written once. */
  const download = async (
    dataDir: string,
    version: string,
    signal: AbortSignal,
    onProgress: Parameters<EngineBackend['prepareGame']>[0]['onProgress'],
  ) => {
    signal.throwIfAborted()
    if (agentFor(agents, version) === null) throw new Error(`no fake agent for Minecraft ${version}`)
    const jar = testClientJar(version)
    const clientJar = syntheticJarPath(dataDir, version)
    const kept = await exists(clientJar)
    onProgress({ phase: 'client', doneFiles: 0, totalFiles: 1, doneBytes: 0, totalBytes: jar.length })
    if ((options.prepareDelayMs ?? 0) > 0) await delay(options.prepareDelayMs, undefined, { signal })
    await mkdir(path.dirname(clientJar), { recursive: true })
    await writeFile(clientJar, jar)
    onProgress({ phase: 'client', doneFiles: 1, totalFiles: 1, doneBytes: jar.length, totalBytes: jar.length })
    return { clientJar, bytes: jar.length, kept }
  }

  /** The fake fetch of a comparison: the jar and the asset index of a version, written once. */
  const fetchForScan = async (
    dataDir: string,
    version: string,
    signal: AbortSignal | undefined,
  ): Promise<ComparedVersionFiles> => {
    signal?.throwIfAborted()
    const listed = testCatalogSnapshot().versions.find((item) => item.id === version)
    if (listed === undefined) {
      throw new UnknownVersionError(version, `Minecraft ${version} is not in the test catalog`)
    }
    if ((options.prepareDelayMs ?? 0) > 0) {
      await delay(options.prepareDelayMs, undefined, signal === undefined ? {} : { signal })
    }
    const folder = path.join(dataDir, 'e2e-synthetic', 'scan')
    const jarPath = path.join(folder, `${version}.jar`)
    const assetIndexPath = path.join(folder, `${version}.index.json`)
    const files = { versionSha1: listed.sha1, jarPath, assetIndexPath, javaMajor: 21 }
    if ((await exists(jarPath)) && (await exists(assetIndexPath))) {
      return { ...files, downloadedFiles: 0, downloadedBytes: 0 }
    }
    const jar = testClientJar(version)
    // Only the language differs from one version to another: it changes no image.
    const index = JSON.stringify({ objects: { 'minecraft/lang/fr_fr.json': { hash: listed.sha1, size: 1 } } })
    await mkdir(folder, { recursive: true })
    await writeFile(assetIndexPath, index)
    await writeFile(jarPath, jar)
    return { ...files, downloadedFiles: 2, downloadedBytes: jar.length + Buffer.byteLength(index) }
  }

  return {
    games,
    preparations,
    maxConcurrentGames: () => maxRunning,
    runningGames: () => running,

    services: (dataDir) =>
      Promise.resolve({ catalog, agents, installStatus: (version) => installStatus(dataDir, version) }),

    async installedClientJar(dataDir, version) {
      const clientJar = syntheticJarPath(dataDir, version)
      return (await exists(clientJar)) ? clientJar : null
    },

    async modGame(dataDir, version, loader = 'fabric') {
      const installed = await exists(syntheticJarPath(dataDir, version))
      if (loader === 'neoforge') {
        return modGameOf(version, neoforgeAgentFor(agents, version), installed ? TEST_JAVA_MAJOR : null)
      }
      if (agentFor(agents, version) === null) return null
      return testModGame(version, installed)
    },

    async prepareGame(request): Promise<GameAccess> {
      // Wave U6C: NeoForge mods need the version's NeoForge agent, refused before any download.
      const loader = agentLoaderOf(request)
      const neoforgeAgent = loader === 'neoforge' ? neoforgeAgentFor(agents, request.version) : null
      if (loader === 'neoforge' && neoforgeAgent === null) {
        throw new Error(`no NeoForge agent for Minecraft ${request.version}`)
      }
      const { clientJar } = await download(request.dataDir, request.version, request.signal, request.onProgress)
      const modGame =
        neoforgeAgent === null
          ? testModGame(request.version, true)
          : modGameOf(request.version, neoforgeAgent, TEST_JAVA_MAJOR)
      // The same check as the production backend, once the jar is here (D-216); wave U6B: the mods too.
      const environment = await gameEnvironment(
        request.dataDir,
        request.resourcePacks,
        request.mods,
        request.version,
        clientJar,
        modGame,
        undefined,
        loader,
      )
      const redrawn = REDRAWN_IN.get(request.version)
      const withMods = (environment?.mods ?? []).length > 0
      const sentence = loader === 'neoforge' ? options.neoforgeRefusal : options.fabricRefusal
      const refusal: CrashEvidence | null =
        sentence === undefined || !withMods
          ? null
          : {
              kind: loader === 'neoforge' ? 'neoforge-loader' : 'fabric-loader',
              file: path.join(dataFolders(request.dataDir).instances, 'fake', 'game', 'logs', 'latest.log'),
              summary: sentence,
            }
      const game = createFakeGame({
        ...(refusal === null ? {} : { connect: false }),
        heartbeatMs: 20,
        agent: {
          entries: testEntries(request.version, options.failures === true),
          renderer: (body) => {
            const size = body.canvas.size
            const key = `${body.target.render}:${body.target.id}#${body.target.variant ?? ''}`
            const asset = assetKey(body.target.render, body.target.id, body.target.variant ?? null, body.camera)
            const failure = options.failures === true ? FAILURES_IN[request.version]?.[asset] : undefined
            if (failure !== undefined) return { kind: 'failed', code: failure, message: FAILURE_MESSAGES[failure] }
            const redraw = redrawn?.has(asset) === true
            const corner = redraw && TOUCHED_UP.has(asset)
            const colour = colourOf(redraw && !corner ? `${key}@${request.version}` : key)
            const icon = iconImage(size, colour)
            const image = corner ? touchedUp(icon, colourOf(`${key}@${request.version}`)) : icon
            return { kind: 'image', image, pixelsPerBlock: size / 2 }
          },
          ...(options.renderDelayMs === undefined ? {} : { renderDelayMs: options.renderDelayMs }),
        },
      })
      games.push(game)
      const launcher = counted(game, refusal)
      const access: GameAccess = {
        version: request.version,
        clientJar,
        agent: {
          family: (neoforgeAgent ?? TEST_AGENT).family,
          renderRevision: (neoforgeAgent ?? TEST_AGENT).renderRevision,
        },
        sessionsDir: dataFolders(request.dataDir).sessions,
        ...(environment === null ? {} : { environment }),
        ...(neoforgeAgent === null ? {} : { modOrder: modOrderOf(modGame, neoforgeAgent.jar.file) }),
        openSession: (attempt, sessionDir, sessionId) =>
          openWatchedSession(request.watcher, attempt, sessionDir, sessionId, (events) =>
            withRealisticHello(
              createRenderSession({
                launcher,
                sessionDir,
                id: `${sessionId}-${attempt}`,
                timeouts: FAST_TIMEOUTS,
                exitGraceMs: 200,
                ...eventsOption(withLaunchRefusal(events, request.onLaunchRefused)),
              }),
              request.version,
              neoforgeAgent ?? TEST_AGENT,
            ),
          ),
        run: { manifestIntervalMs: 20, abortDrainMs: 2000 },
      }
      preparations.push({
        version: request.version,
        access,
        instance: environment === null ? null : instanceEnvironmentOf(environment),
        loader,
      })
      return access
    },

    async installVersion(request) {
      const started = Date.now()
      const { bytes, kept } = await download(request.dataDir, request.version, request.signal, request.onProgress)
      return {
        version: request.version,
        agent: agentSummary(TEST_AGENT),
        profileId: `fabric-loader-${TEST_AGENT.loader.version}-${request.version}`,
        java: { ...TEST_JAVA },
        durationMs: Math.max(0, Date.now() - started),
        downloadedFiles: kept ? 0 : 1,
        downloadedBytes: kept ? 0 : bytes,
        keptFiles: kept ? 1 : 0,
      }
    },

    scanVersions: (request) =>
      scanVersions(
        {
          fetch: (version, signal) => fetchForScan(request.dataDir, version, signal),
          now: () => new Date(),
          cacheFile: safeJoin(dataFolders(request.dataDir).catalog, ASSET_CHANGES_FILE_NAME),
          signal: request.signal,
          onProgress: request.onProgress,
        },
        request.pairs,
        request.series,
      ),

    // Wave U7 (D-236): the synthetic jars of the scan, their PNGs decoded for the image facts.
    compareVersions: (request) =>
      diffVersions(
        {
          fetch: (version, signal) => fetchForScan(request.dataDir, version, signal),
          now: () => new Date(),
          signal: request.signal,
          onProgress: request.onProgress,
        },
        request.older,
        request.newer,
      ),

    async versionStatus(dataDir, version): Promise<VersionStatus> {
      const listed = testCatalogSnapshot().versions.find((item) => item.id === version) ?? null
      const agent = agentFor(agents, version)
      if (listed === null && agent === null) {
        throw new UnknownVersionError(version, `Minecraft ${version} is not in the test catalog`)
      }
      const status = await installStatus(dataDir, version)
      const instanceDir = path.join(dataFolders(dataDir).instances, `${version}__${TEST_AGENT.family}`)
      return {
        schema: CLI_OUTPUT_SCHEMA_VERSION,
        version,
        type: listed?.type ?? null,
        family: agent?.family ?? null,
        agent: agent === null ? null : { ...agentSummary(agent), jar: path.join(dataDir, 'agents', agent.jar.file) },
        install: {
          state: installStateOf(status),
          versionFile: status.versionFile,
          clientJar: status.clientJar,
          loaderProfile: status.loaderProfile,
          libraries: status.libraries,
          assets: status.assets,
        },
        java: {
          component: status.javaComponent,
          installed: status.complete,
          version: status.complete ? TEST_JAVA.version : null,
        },
        instance: agent === null ? null : { dir: instanceDir, exists: await exists(instanceDir) },
      }
    },

    readCacheReport: (dataDir) => readCacheReport(dataDir),
    cleanCache: (dataDir, request, cleanOptions) => cleanCache(dataDir, request, cleanOptions),
  }
}
