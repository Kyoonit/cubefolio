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
// it runs the real comparison and keeps its results as the application does.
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
  cleanCache,
  createRenderSession,
  dataFolders,
  installStateOf,
  readCacheReport,
  safeJoin,
  scanVersions,
  UnknownVersionError,
  type CatalogSnapshot,
  type ComparedVersionFiles,
  type GameAccess,
  type GameProcess,
  type InstallStatus,
  type ManagedRenderSession,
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
import { agentFor, agentSummary, openWatchedSession, type EngineBackend, type EngineServices } from '../backend.ts'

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
  /** Drawn in another colour by 26.3; the diamond also has a new texture in the 26.3 jar. */
  redrawn: ['inventory/minecraft:diamond', 'inventory/minecraft:potion#healing'],
} as const

const ONLY_IN: Readonly<Record<string, readonly InventoryEntry[]>> = {
  '26.2': [fakeEntry({ kind: 'item', id: 'minecraft:wither_rose', isBlock: true, order: 3 })],
  '26.3': [fakeEntry({ kind: 'item', id: 'minecraft:copper_lantern', isBlock: true, order: 2 })],
}

/** The elements the fake game of `version` lists. */
export function testEntries(version: string): readonly InventoryEntry[] {
  return [...FAKE_ENTRIES, ...(ONLY_IN[version] ?? [])]
}

const REDRAWN_IN = new Map<string, ReadonlySet<string>>([['26.3', new Set<string>(TEST_CHANGES.redrawn)]])

/** The client jar of `version`: 26.3 draws the diamond texture in another colour. */
export function testClientJar(version: string): Buffer {
  const files = syntheticClientJarFiles(version)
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
  loader: { kind: 'fabric', version: '0.0.0-test' },
  jar: { file: 'mas-agent-fake.jar', sha256: sha('sha256', 'mas-agent-fake'), size: 1 },
}

/** The GPU the hello of the fake agent names, shaped like a real client's. */
export const TEST_GPU = {
  backend: 'opengl',
  vendor: 'Mesa (fake agent)',
  renderer: 'llvmpipe (LLVM 17.0.6, 256 bits)',
} as const

const TEST_JAVA = { component: 'java-runtime-delta', version: '21.0.7' } as const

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
}

export interface TestBackend extends EngineBackend {
  /** The fake games launched, one per preparation. */
  readonly games: readonly FakeGame[]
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

/** The session, its hello carrying the GPU and the game of a real client instead of `fake`. */
function withRealisticHello(session: ManagedRenderSession, version: string): ManagedRenderSession {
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
          game: { version, loader: `fabric ${TEST_AGENT.loader.version}`, javaVersion: TEST_JAVA.version },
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
  let running = 0
  let maxRunning = 0

  /** Counts the game processes alive, to prove that two never run at once. */
  const counted = (game: FakeGame): SessionLauncher => ({
    async start(properties) {
      const process: GameProcess = await game.start(properties)
      running++
      maxRunning = Math.max(maxRunning, running)
      void process.exited.then(() => {
        running--
      })
      return process
    },
  })

  const catalog: EngineServices['catalog'] = { load: () => Promise.resolve(testCatalogSnapshot()) }
  const agents: EngineServices['agents'] = {
    agents: [TEST_AGENT],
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
    maxConcurrentGames: () => maxRunning,
    runningGames: () => running,

    services: (dataDir) =>
      Promise.resolve({ catalog, agents, installStatus: (version) => installStatus(dataDir, version) }),

    async prepareGame(request): Promise<GameAccess> {
      const { clientJar } = await download(request.dataDir, request.version, request.signal, request.onProgress)
      const redrawn = REDRAWN_IN.get(request.version)
      const game = createFakeGame({
        heartbeatMs: 20,
        agent: {
          entries: testEntries(request.version),
          renderer: (body) => {
            const size = body.canvas.size
            const key = `${body.target.render}:${body.target.id}#${body.target.variant ?? ''}`
            const asset = assetKey(body.target.render, body.target.id, body.target.variant ?? null, body.camera)
            const colour = colourOf(redrawn?.has(asset) === true ? `${key}@${request.version}` : key)
            return { kind: 'image', image: iconImage(size, colour), pixelsPerBlock: size / 2 }
          },
          ...(options.renderDelayMs === undefined ? {} : { renderDelayMs: options.renderDelayMs }),
        },
      })
      games.push(game)
      const launcher = counted(game)
      return {
        version: request.version,
        clientJar,
        agent: { family: TEST_AGENT.family, renderRevision: TEST_AGENT.renderRevision },
        sessionsDir: dataFolders(request.dataDir).sessions,
        openSession: (attempt, sessionDir, sessionId) =>
          openWatchedSession(request.watcher, attempt, sessionDir, sessionId, (events) =>
            withRealisticHello(
              createRenderSession({
                launcher,
                sessionDir,
                id: `${sessionId}-${attempt}`,
                timeouts: FAST_TIMEOUTS,
                exitGraceMs: 200,
                ...(events === undefined ? {} : { events }),
              }),
              request.version,
            ),
          ),
        run: { manifestIntervalMs: 20, abortDrainMs: 2000 },
      }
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
