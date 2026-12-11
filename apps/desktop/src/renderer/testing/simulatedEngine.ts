// A MasBridge in memory, for the development pages (MAS_DEV_PAGE) (D-78): it answers every
// command of the contract, `main` ones included, and emits the events the main process and the
// engine would, from a named scenario. Operations advance on timers. Every response and every
// event is checked against the contract before it leaves; a mismatch is a defect of the
// simulation, recorded in `defects` (a test requires it to stay empty). Synthetic data only: the
// real application never shows it (wave 07, section 7).
import {
  commandOwner,
  IPC_COMMANDS,
  IPC_EVENTS,
  IPC_PROTOCOL_VERSION,
  isIpcCommand,
  toIpcError,
  type EngineStatus,
  type IpcCommandName,
  type IpcError,
  type IpcEventName,
  type IpcEventPayload,
  type IpcPayload,
  type IpcResponseEnvelope,
  type IpcResult,
  type MasBridge,
  type OperationSnapshot,
} from '@mas/contracts/ipc'
import {
  CLI_OUTPUT_SCHEMA_VERSION,
  collectionFolderKey,
  collectionFolderName,
  type HistorySummaryCode,
  type HistorySummaryParams,
} from '@mas/contracts'
import { describeValidationError } from '../ipc/ipcClient.ts'
import { PRODUCT } from '../../shared/product.ts'
import { type ImageUrls } from '../ipc/imageUrls.ts'
import { createSimAgentPacks, type SimAgentPacksControl } from './simulatedAgentPacks.ts'
import { createSimAppUpdate, type SimAppUpdateControl } from './simulatedAppUpdate.ts'
import { SimError } from './simulatedErrors.ts'
import { addNeoForgeDemo, createSimulatedEnvironments } from './simulatedEnvironments.ts'
import { DROPPED_FOLDER } from './simulatedMods.ts'
import { createSimulatedExports, EXPORT_FOLDER } from './simulatedExports.ts'
import { expectFailures, unexpectFailures } from './simulatedExpectedFailures.ts'
import { createSimulatedImages } from './simulatedImages.ts'
import {
  cleanRenderCache,
  setRenderCacheCheck,
  withRenderCache,
  type SimRenderCacheCheck,
} from './simulatedRenderCache.ts'
import { buildScenario, DEFAULT_SCENARIO, type SimulatedScenario } from './simulatedScenarios.ts'
import { SimStudio } from './simulatedStudio.ts'
import { createWorkflows, type GameRun, type OperationSpec, type Step } from './simulatedWorkflows.ts'
import {
  addEnvironmentChangesDemo,
  addSizesDemo,
  CATALOG,
  CHOSEN_FOLDER,
  CONFIG_DIR,
  DATA_DIR,
  cacheDetailOf,
  collectionDir,
  detailOf,
  folderOf,
  force,
  idFromName,
  isoSecond,
  join,
  libraryDirOf,
  libraryStatusOf,
  listViewOf,
  manifestOf,
  settingsViewOf,
  versionsListOf,
  watchCheckOf,
  type SimCollection,
  type SimLibrary,
} from './simulatedWorld.ts'

export { scenarioFromSearch, SIMULATED_SCENARIOS, type SimulatedScenario } from './simulatedScenarios.ts'

export interface SimulatedEngineOptions {
  readonly scenario?: SimulatedScenario
  /** Duration of one step of an operation, in milliseconds. */
  readonly stepMs?: number
  readonly now?: () => Date
  /** Wave U7 (D-235): `mismatch`, the check of the images served from the render cache finds other bytes. */
  readonly renderCache?: SimRenderCacheCheck
}

export interface SimulatedEngine extends MasBridge {
  readonly scenario: SimulatedScenario
  /** Responses and events that did not match the contract: always empty unless the simulation is wrong. */
  readonly defects: readonly string[]
  /** Commands received, in order. */
  readonly received: readonly IpcCommandName[]
  /** The theme last given by window.setTheme. */
  readonly windowTheme: 'dark' | 'light' | null
  /** Answers given to app.closeRequested, in order. */
  readonly closeAnswers: readonly string[]
  /** The updates of the application: scripts what a check finds and sets the state (wave 10). */
  readonly appUpdate: SimAppUpdateControl
  /** D-247: the agents pack of this version, checked with every update check. */
  readonly agentPacks: SimAgentPacksControl
  /** The engine process dies now; the main process restarts it shortly after. */
  crash(): void
  /** The user closes the window: app.closeRequested with the running operations; false if none runs. */
  requestClose(): boolean
  /** Stops every timer and every listener. */
  dispose(): void
  /** Synthetic images of the simulated world (abstract drawings), for mountApp's `images`. */
  readonly imageUrls: ImageUrls
}

/** Commands refused with `not-confirmed` when sent without their confirmation. */
const CONFIRMED_COMMANDS: ReadonlySet<string> = new Set([
  'license.attest',
  'library.setFolder',
  'collections.integrate',
  'collections.discard',
  'cache.clean',
  'exports.deleteProfile',
  'exports.forget',
  // Wave U6A (I-6, D-216): sent only after the confirmation that says what changes.
  'environment.set',
])

function isConfirmed(payload: unknown): boolean {
  if (typeof payload !== 'object' || payload === null) return false
  return ('confirm' in payload && payload.confirm === true) || ('accept' in payload && payload.accept === true)
}

interface RunningOperation {
  snapshot: OperationSnapshot
  readonly steps: readonly Step[]
  index: number
  readonly finish: () => unknown
  /** Collections whose files the operation changes (library.changed at its end). */
  readonly changes: readonly string[]
  /** The Minecraft version it prepares, plays or installs. */
  readonly version: string | null
  /** Other versions it claims (a check of asset changes). */
  readonly versions: readonly string[]
  /** Called as each step starts. */
  readonly onStep: ((index: number) => void) | null
  /** The game session it drives; null for an operation that plays no game. */
  readonly game: GameRun | null
  /** A game operation waiting for the single game slot (stage `queued`). */
  waiting: boolean
  /** Cancelled: no step runs any more, the operation only waits to end. */
  stopping: boolean
}

type Handlers = { [C in IpcCommandName]: (payload: IpcPayload<C>) => IpcResult<C> }

export function createSimulatedEngine(options: SimulatedEngineOptions = {}): SimulatedEngine {
  const scenario = options.scenario ?? DEFAULT_SCENARIO
  const stepMs = options.stepMs ?? 300
  const now = options.now ?? (() => new Date())
  const iso = (): string => now().toISOString()
  const script = buildScenario(scenario)
  const world = script.world
  world.engine = { ...world.engine, since: iso() }
  // Wave U3: a collection of several sizes and its kept outputs, in the default scenario.
  if (scenario === 'populated') addSizesDemo(world)
  // Wave U6C: a NeoForge collection of 1.21.11 (simulatedEnvironments.ts, D-231).
  if (scenario === 'populated') addNeoForgeDemo(world)
  // Wave U7 (D-239): environment changes before the first generation of Crisp 26.2.
  if (scenario === 'populated') addEnvironmentChangesDemo(world)
  if (options.renderCache !== undefined) setRenderCacheCheck(world, options.renderCache)

  const listeners = new Map<string, Set<(payload: unknown) => void>>()
  const timers = new Set<ReturnType<typeof setTimeout>>()
  const running = new Map<string, RunningOperation>()
  const defects: string[] = []
  const received: IpcCommandName[] = []
  const closeAnswers: string[] = []
  let windowTheme: 'dark' | 'light' | null = null
  let requestCount = 0
  let operationCount = 0
  let stepsRun = 0
  let crashedOnce = false
  let listed = false
  let disposed = false

  function later(ms: number, run: () => void): void {
    if (disposed) return
    const handle = setTimeout(() => {
      timers.delete(handle)
      if (!disposed) run()
    }, ms)
    timers.add(handle)
  }

  function emit<E extends IpcEventName>(event: E, payload: IpcEventPayload<E>): void {
    if (disposed) return
    const checked = IPC_EVENTS[event].safeParse(payload)
    if (!checked.success) {
      defects.push(`event ${event}: ${describeValidationError(checked.error)}`)
      return
    }
    for (const listener of [...(listeners.get(event) ?? [])]) listener(structuredClone(payload))
  }

  // ---- the library

  const libraryDir = (): string => libraryDirOf(world)
  const licensed = (): boolean => world.settings.licenseOwnership !== undefined

  function library(): SimLibrary {
    const status = libraryStatusOf(world)
    const folder = world.folders.get(status.path)
    if (status.state === 'missing' || folder === undefined) {
      throw new SimError('library-missing', status.problem ?? `The folder ${status.path} does not exist.`)
    }
    if (folder === null) {
      throw new SimError('library-not-initialized', `The folder ${status.path} holds no library.json.`)
    }
    return folder
  }

  function find(id: string): SimCollection {
    const found = library().collections.find((item) => item.id === id)
    if (found === undefined) throw new SimError('not-found', `No collection "${id}" in the library.`)
    return found
  }

  /** Opening a collection replays the journal a cut left open (library/transaction.ts). */
  function open(id: string): SimCollection {
    const collection = find(id)
    if (collection.problem !== null) throw new SimError('invalid-manifest', collection.problem)
    if (collection.transactionOpen) recover(collection)
    return collection
  }

  function recover(collection: SimCollection): void {
    if (!collection.transactionOpen) return
    collection.transactionOpen = false
    const journal = collection.journal
    collection.journal = null
    later(0, () => {
      emit('library.recovered', {
        collectionId: collection.id,
        action: 'replayed',
        journalId: journal?.id ?? null,
        reason: journal?.reason ?? null,
      })
      emit('library.changed', { collectionIds: [collection.id] })
    })
  }

  // An export only reads the latest integrated revision: it keeps no collection busy (wave 09).
  const busyOn = (id: string): boolean =>
    [...running.values()].some(
      (operation) => operation.snapshot.collectionId === id && operation.snapshot.kind !== 'export',
    )

  /** The folders in use under collections/ (case ignored), the one of `except` left out. */
  function usedFolders(except: string | null): Set<string> {
    const lib = library()
    const used = new Set<string>()
    for (const item of lib.collections) if (item.id !== except) used.add(collectionFolderKey(folderOf(item)))
    for (const orphan of lib.orphans) used.add(collectionFolderKey(orphan.split('/').pop() ?? orphan))
    return used
  }

  /** What `collections.checkName` answers (core library/folders.ts): the folder, whether it is free, a free name to use. */
  function checkName(name: string, id: string | null) {
    const trimmed = name.trim()
    const folder = collectionFolderName(trimmed)
    const current = id === null ? null : folderOf(find(id))
    const unchanged = current !== null && collectionFolderKey(current) === collectionFolderKey(folder)
    const used = usedFolders(id)
    const free = unchanged || !used.has(collectionFolderKey(folder))
    let suggestion: string | null = null
    if (!free) {
      for (let n = 2; suggestion === null; n += 1) {
        const candidate = `${trimmed} (${n})`
        if (!used.has(collectionFolderKey(collectionFolderName(candidate)))) suggestion = candidate
      }
    }
    const shown = unchanged && current !== null ? current : folder
    return { name: trimmed, path: `collections/${shown}`, unchanged, free, suggestion }
  }

  function refuseTakenName(name: string, id: string | null): void {
    const check = checkName(name, id)
    if (check.free) return
    throw new SimError(
      'name-taken',
      `The folder "${check.path}" is used already by another collection or folder: use "${check.suggestion ?? ''}".`,
    )
  }

  function refuseBusy(id: string | null): void {
    if (id !== null && busyOn(id)) throw new SimError('busy', `An operation already runs on "${id}".`)
  }

  function changed(ids: string[]): void {
    later(0, () => emit('library.changed', { collectionIds: ids }))
  }

  /**
   * METADATA/history.json gains one line: the English sentence, and the code and values the window
   * says it with (mas.history 1.1), as core/workflows writes them; none for a creation or a copy,
   * which core writes without a code either.
   */
  function history(
    collection: SimCollection,
    operation: SimCollection['history'][number]['operation'],
    summary: string,
    report: string | null,
    coded?: { readonly code: HistorySummaryCode; readonly params: HistorySummaryParams },
  ): void {
    collection.history.push({
      at: isoSecond(now()),
      operation,
      revision: collection.revision,
      minecraftVersion: collection.minecraftVersion,
      report,
      summary,
      ...(coded === undefined ? {} : { summaryCode: coded.code, summaryParams: coded.params }),
    })
  }

  // ---- operations

  function store(snapshot: OperationSnapshot): void {
    world.operations.set(snapshot.id, snapshot)
    emit('operation.updated', snapshot)
  }

  /** The operation that plays the game now; the others wait in `queued`, in order (one game at a time). */
  let gameHolder: string | null = null
  const gameQueue: string[] = []

  const studio = new SimStudio(iso(), (snapshot) => {
    later(0, () => emit('studio.updated', snapshot))
  })
  for (const session of script.sessions) studio.seedSession(session.sessionId, session.lines)

  function beginGame(id: string, operation: RunningOperation): void {
    const game = operation.game
    const { kind, collectionId } = operation.snapshot
    if (game === null || collectionId === null) return
    if (kind !== 'generate' && kind !== 'preview' && kind !== 'regenerate') return
    gameHolder = id
    operation.waiting = false
    studio.begin(
      {
        operation: { id, kind, collectionId },
        sessionId: game.sessionId,
        version: game.version,
        family: game.family,
        jobs: game.jobs,
        keptOutputs: exports.hasKept(collectionId),
      },
      iso(),
    )
    later(stepMs, () => advance(id))
  }

  /** The game slot passes to the next operation waiting for it, while the engine is up. */
  function nextGame(): void {
    while (gameHolder === null && world.engine.state === 'ready') {
      const id = gameQueue.shift()
      if (id === undefined) return
      const operation = running.get(id)
      if (operation !== undefined && !operation.stopping) beginGame(id, operation)
    }
  }

  function releaseGame(id: string): void {
    const queued = gameQueue.indexOf(id)
    if (queued >= 0) gameQueue.splice(queued, 1)
    if (gameHolder !== id) return
    gameHolder = null
    nextGame()
  }

  function startOperation(spec: OperationSpec): { operationId: string } {
    operationCount += 1
    const id = `op-${spec.kind}-${operationCount}`
    const at = iso()
    const snapshot = {
      kind: spec.kind,
      id,
      collectionId: spec.collectionId,
      state: 'running',
      stage: 'queued',
      progress: null,
      startedAt: at,
      updatedAt: at,
      finishedAt: null,
      error: null,
      result: null,
    } as OperationSnapshot
    const operation: RunningOperation = {
      snapshot,
      steps: spec.steps,
      index: -1,
      finish: spec.finish,
      changes: spec.changes,
      version: spec.version,
      versions: spec.versions ?? [],
      onStep: spec.onStep ?? null,
      game: spec.game,
      waiting: spec.game !== null,
      stopping: false,
    }
    running.set(id, operation)
    world.operations.set(id, snapshot)
    later(0, () => emit('operation.updated', snapshot))
    // Wave U3 (D-157): an integration of the studio's shown run moves its `integrate` stage.
    if (spec.kind === 'integrate' && spec.collectionId !== null)
      studio.followUp(spec.collectionId, 'integrate', 'running', at)
    if (spec.game === null) later(stepMs, () => advance(id))
    else if (gameHolder === null) beginGame(id, operation)
    else gameQueue.push(id)
    return { operationId: id }
  }

  function advance(id: string): void {
    const operation = running.get(id)
    if (operation === undefined || operation.stopping || operation.waiting || world.engine.state !== 'ready') return
    stepsRun += 1
    if (script.crashAfterSteps !== null && !crashedOnce && stepsRun >= script.crashAfterSteps) {
      crash()
      return
    }
    operation.index += 1
    const step = operation.steps[operation.index]
    if (step !== undefined) {
      operation.onStep?.(operation.index)
      operation.snapshot = { ...operation.snapshot, stage: step.stage, progress: step.progress, updatedAt: iso() }
      store(operation.snapshot)
      if (operation.game !== null) studio.step(step.stage, step.progress, iso())
      later(stepMs, () => advance(id))
      return
    }
    running.delete(id)
    const at = iso()
    try {
      const result = operation.finish()
      store({ ...operation.snapshot, state: 'succeeded', updatedAt: at, finishedAt: at, result } as OperationSnapshot)
      if (operation.game !== null) studio.end({ state: 'succeeded' }, at)
      if (operation.changes.length > 0) changed([...operation.changes])
      // Wave U3 (D-155, D-157): an integration that succeeded exports its collection again to each kept
      // output; the studio's shown run follows both (`integrate`, then `export`).
      const { kind, collectionId } = operation.snapshot
      if (kind === 'integrate' && collectionId !== null) {
        environments.integrated(collectionId)
        studio.followUp(collectionId, 'integrate', 'done', at)
        later(0, () =>
          exports.refreshKept(collectionId, (state) => studio.followUp(collectionId, 'export', state, iso())),
        )
      }
    } catch (error) {
      const failure = error instanceof SimError ? error.toIpcError() : toIpcError(error)
      store({
        ...operation.snapshot,
        state: 'failed',
        updatedAt: at,
        finishedAt: at,
        error: failure,
      })
      if (operation.game !== null) studio.end({ state: 'failed', error: failure }, at)
      const { kind, collectionId } = operation.snapshot
      if (kind === 'integrate' && collectionId !== null) studio.followUp(collectionId, 'integrate', 'failed', at)
    }
    releaseGame(id)
  }

  /** Ends a running operation without its result: cancelled by the user, or interrupted by a crash. */
  function end(id: string, state: 'cancelled' | 'interrupted', error: IpcError | null): void {
    const operation = running.get(id)
    if (operation === undefined) return
    running.delete(id)
    const at = iso()
    const { kind, collectionId } = operation.snapshot
    const played = operation.game !== null && !operation.waiting
    // The next game operation on the collection resumes from the session's renders.
    if (state === 'interrupted' && played && collectionId !== null) world.interrupted.add(collectionId)
    store({ ...operation.snapshot, state, updatedAt: at, finishedAt: at, error, result: null })
    // A stopped integration may run again (`pending`); an interrupted one failed.
    if (kind === 'integrate' && collectionId !== null) {
      studio.followUp(collectionId, 'integrate', state === 'cancelled' ? 'pending' : 'failed', at)
    }
    if (played) {
      studio.end(
        state === 'cancelled'
          ? { state: 'cancelled' }
          : {
              state: 'interrupted',
              error: error ?? { code: 'engine-crashed', message: `The engine stopped while ${kind} ran.` },
            },
        at,
      )
    }
    releaseGame(id)
  }

  const runningInfo = () =>
    [...running.values()].map((operation) => ({
      kind: operation.snapshot.kind,
      collectionId: operation.snapshot.collectionId,
      version: operation.version,
      versions: operation.versions,
    }))
  const workflows = createWorkflows({
    world,
    studio,
    ...(script.renderMs === undefined ? {} : { renderSteps: Math.max(8, Math.round(script.renderMs / stepMs)) }),
    now,
    libraryDir,
    library,
    find,
    open,
    // Exports run beside the other operations: the workflows do not see them.
    running: () => runningInfo().filter((operation) => operation.kind !== 'export'),
    start: startOperation,
    changed: (ids) => changed([...ids]),
    history,
  })
  const exports = createSimulatedExports({ world, now, libraryDir, open, running: runningInfo, start: startOperation })
  const environments = createSimulatedEnvironments({
    world,
    now,
    library,
    find,
    open,
    busyOn,
    history,
    changed,
    start: startOperation,
  })
  const imageUrls = createSimulatedImages(workflows.images)

  /** The logs folder of a collection's instance (wave U6B); not-found before its first launch. */
  function environmentLogs(collectionId: string | null | undefined): string {
    const collection = find(collectionId ?? '')
    const folder = environments.logFolder(collection.id)
    if (folder === null) {
      throw new SimError('not-found', `"${collection.name}" was never launched: its environment has no logs yet.`)
    }
    return folder
  }

  /** Wave U7 (D-235): a game operation renders, so it may read and fill the shared render cache. */
  function renderCacheLocked(): boolean {
    return runningInfo().some(
      (operation) => operation.kind === 'generate' || operation.kind === 'preview' || operation.kind === 'regenerate',
    )
  }

  function startCacheClean(selection: IpcPayload<'cache.clean'>['selection']): { operationId: string } {
    // A check of asset changes or a comparison writes into the store of versions: never both at once (D-87).
    if (runningInfo().some((operation) => operation.kind === 'scan' || operation.kind === 'compare')) {
      throw new SimError('busy', 'versions are being compared: clean the cache once the comparison ends')
    }
    const detail = cacheDetailOf(world, workflows.lockedVersions())
    const locked = detail.instances.filter((instance) => instance.locked)
    const versions = selection.versions ?? []
    const parts = selection.parts ?? []
    if (locked.length > 0 && (parts.includes('instances') || locked.some((item) => versions.includes(item.id)))) {
      throw new SimError('locked', `A game session uses the instance ${locked[0]?.id ?? ''}: cleaning it is refused.`)
    }
    // Wave U7 (D-235): the shared render cache is never cleaned while an operation renders.
    if (parts.includes('renders') && renderCacheLocked()) {
      throw new SimError('busy', 'an operation renders with the shared render cache: clean it once the operation ends')
    }
    return startOperation({
      kind: 'cache-clean',
      collectionId: null,
      steps: [{ stage: 'cleaning', progress: null }],
      changes: [],
      version: null,
      game: null,
      finish: () => {
        const { cache } = world
        const removed: { path: string; bytes: number }[] = []
        const take = <T extends { bytes: number }>(
          items: T[],
          keep: (item: T) => boolean,
          path: (item: T) => string,
        ): T[] => {
          for (const item of items) if (!keep(item)) removed.push({ path: path(item), bytes: item.bytes })
          return items.filter(keep)
        }
        const all = parts.includes('store')
        cache.versions = take(
          cache.versions,
          (item) => !all && !versions.includes(item.id),
          (item) => join(DATA_DIR, 'store', 'versions', item.id),
        )
        if (parts.includes('runtimes'))
          cache.runtimes = take(
            cache.runtimes,
            () => false,
            (item) => join(DATA_DIR, 'runtimes', item.component),
          )
        if (parts.includes('instances'))
          cache.instances = take(
            cache.instances,
            () => false,
            (item) => join(DATA_DIR, 'instances', item.id),
          )
        for (const part of ['sessions', 'catalog'] as const) {
          if (!parts.includes(part) || cache[part].bytes === 0) continue
          removed.push({ path: join(DATA_DIR, part), bytes: cache[part].bytes })
          cache[part] = { bytes: 0, files: 0 }
        }
        if (parts.includes('renders')) {
          const renders = cleanRenderCache(world)
          if (renders !== null) removed.push(renders)
        }
        return {
          schema: CLI_OUTPUT_SCHEMA_VERSION,
          confirmed: true,
          removed,
          freedBytes: removed.reduce((total, item) => total + item.bytes, 0),
        }
      },
    })
  }

  // ---- the engine process

  function setEngine(status: EngineStatus): void {
    world.engine = status
    emit('engine.status', status)
  }

  function crash(): void {
    if (world.engine.state !== 'ready') return
    crashedOnce = true
    const lastError = {
      code: 'engine-crashed',
      message: 'The engine process stopped unexpectedly (exit code 3221225477).',
    }
    setEngine({ state: 'crashed', restarts: world.engine.restarts, since: iso(), lastError })
    for (const id of [...running.keys()]) {
      end(id, 'interrupted', { code: 'engine-crashed', message: 'The engine stopped while the operation ran.' })
    }
    later(stepMs * 5, restart)
  }

  function restart(): void {
    if (world.engine.state === 'ready' || world.engine.state === 'restarting') return
    setEngine({ ...world.engine, state: 'restarting', restarts: world.engine.restarts + 1, since: iso() })
    later(stepMs * 3, () =>
      setEngine({ state: 'ready', restarts: world.engine.restarts, since: iso(), lastError: null }),
    )
  }

  // ---- the updates of the application (answered by the main process in the real window)

  const appUpdate = createSimAppUpdate({
    iso,
    stepMs,
    later,
    emit: (payload) => emit('appUpdate.state', payload),
    running: () => [...running.values()].map((operation) => operation.snapshot),
    installedVersion: '0.9.0',
    channel: () => world.settings.updates?.channel ?? 'stable',
  })

  // D-247: the agents pack, checked with the update check; installed, the engine restarts on it
  // (ready, starting, ready: not a crash).
  const agentPacks = createSimAgentPacks({
    iso,
    stepMs,
    later,
    emit: (payload) => emit('agentsPack.state', payload),
    running: () => [...running.values()].map((operation) => operation.snapshot),
    restartEngine: () => {
      if (world.engine.state !== 'ready') return
      setEngine({ ...world.engine, state: 'starting', since: iso() })
      later(stepMs * 2, () => setEngine({ ...world.engine, state: 'ready', since: iso(), lastError: null }))
    },
  })

  // ---- the commands

  const handlers: Handlers = {
    ...appUpdate.handlers,
    'appUpdate.check': (payload) => {
      if (appUpdate.control.state.phase !== 'unavailable') agentPacks.control.check()
      return appUpdate.handlers['appUpdate.check'](payload)
    },
    ...agentPacks.handlers,
    ...environments.handlers,
    'app.info': () => ({
      productName: PRODUCT.name,
      version: '0.9.0',
      versions: { electron: '44.11.3', chrome: 'simulated', node: 'simulated' },
      platform: 'win32',
      dev: true,
    }),
    'engine.status': () => world.engine,
    'engine.restart': () => {
      restart()
      return world.engine
    },
    'dialog.chooseFolder': ({ purpose }) => ({ path: purpose === 'export' ? EXPORT_FOLDER : CHOSEN_FOLDER }),
    'shell.openFolder': ({ target, collectionId }) => {
      if (target === 'collection') find(collectionId ?? '')
      if (target === 'library' || target === 'collection') return { opened: world.folders.has(libraryDir()) }
      // Wave U6B (D-227): the main process refuses a folder that does not exist (`not-found`).
      if (target === 'environment-logs') environmentLogs(collectionId)
      return { opened: true }
    },
    'shell.openExternal': () => ({ opened: true }),
    'window.setTheme': ({ theme }) => {
      windowTheme = theme
      return {}
    },
    'app.answerClose': ({ answer }) => {
      closeAnswers.push(answer)
      if (answer === 'stop-and-close') for (const id of [...running.keys()]) end(id, 'cancelled', null)
      return {}
    },

    'settings.get': () => settingsViewOf(world),
    'settings.update': ({ desktop, game, renderDefaults, updates }) => {
      const next = { ...world.settings }
      if (desktop !== undefined) next.desktop = { ...next.desktop, ...desktop }
      if (game !== undefined) next.game = { ...next.game, ...game }
      if (renderDefaults === null) delete next.renderDefaults
      else if (renderDefaults !== undefined) next.renderDefaults = renderDefaults
      if (updates !== undefined) next.updates = { ...next.updates, ...updates }
      world.settings = next
      if (updates?.channel !== undefined) appUpdate.control.setChannel(updates.channel)
      return settingsViewOf(world)
    },
    'license.attest': () => {
      const licenseOwnership = { acceptedAt: isoSecond(now()), via: 'desktop' as const }
      world.settings = { ...world.settings, licenseOwnership }
      return { licenseOwnership }
    },
    'paths.folder': ({ target, collectionId }) => {
      switch (target) {
        case 'library':
          return { path: libraryDir() }
        case 'collection':
          return { path: collectionDir(libraryDir(), folderOf(find(collectionId ?? ''))) }
        case 'logs':
          return { path: join(DATA_DIR, 'logs') }
        case 'data':
          return { path: DATA_DIR }
        case 'config':
          return { path: CONFIG_DIR }
        case 'environment-logs':
          return { path: environmentLogs(collectionId) }
      }
    },

    'library.status': () => libraryStatusOf(world),
    'library.init': () => {
      const path = libraryDir()
      if ((world.folders.get(path) ?? null) === null) world.folders.set(path, { collections: [], orphans: [] })
      return libraryStatusOf(world)
    },
    'library.setFolder': ({ path }) => {
      world.settings = { ...world.settings, libraryDir: path }
      if (!world.folders.has(path)) world.folders.set(path, null)
      changed([])
      return libraryStatusOf(world)
    },

    'collections.list': () => {
      const view = listViewOf(libraryDir(), library())
      if (script.recoverAfterListing && !listed) {
        later(stepMs * 2, () => {
          for (const item of world.folders.get(libraryDir())?.collections ?? []) recover(item)
        })
      }
      listed = true
      return view
    },
    'collections.get': ({ id }) => {
      const collection = open(id)
      return detailOf(libraryDir(), collection, { busy: busyOn(id), licensed: licensed() })
    },
    'collections.create': ({ id, name, kind, minecraftVersion, profile }) => {
      const lib = library()
      const taken = lib.collections.map((item) => item.id)
      if (id !== undefined && taken.includes(id))
        throw new SimError('already-exists', `A collection "${id}" exists already.`)
      refuseTakenName(name, null)
      if (!CATALOG.some((entry) => entry.id === minecraftVersion)) {
        throw new SimError('invalid-input', `${minecraftVersion} is not a version of the catalog.`)
      }
      const created = isoSecond(now())
      const collection: SimCollection = {
        id: id ?? idFromName(name, taken),
        name,
        folder: collectionFolderName(name),
        kind,
        frozen: false,
        minecraftVersion,
        revision: 0,
        profile,
        choice: {},
        createdAt: created,
        lastGeneration: null,
        transactionOpen: false,
        journal: null,
        staged: null,
        problem: null,
        index: null,
        missing: new Set(),
        reports: [],
        history: [],
      }
      history(collection, 'create', `Created the ${kind} collection "${collection.id}".`, null)
      lib.collections.push(collection)
      changed([collection.id])
      const warnings = [
        ...(profile.render.size > 1024
          ? [{ field: 'render.size', message: 'Images larger than 1024 pixels take much more space and time.' }]
          : []),
        // Wave U3 (core library/profiles.ts): a derived size whose ratio to the master is not whole.
        ...(profile.sizes ?? [])
          .filter((size) => size < profile.render.size && profile.render.size % size !== 0)
          .map((size) => ({
            field: 'sizes',
            message: `${String(size)} px is derived from ${String(profile.render.size)} px by a ratio that is not a whole number: its images may look slightly blurred.`,
          })),
      ]
      return {
        schema: CLI_OUTPUT_SCHEMA_VERSION,
        library: libraryDir(),
        dir: collectionDir(libraryDir(), folderOf(collection)),
        collection: manifestOf(collection),
        warnings,
      }
    },
    'collections.checkName': ({ id, name }) => checkName(name, id ?? null),
    'collections.expectFailures': ({ id, failures }) => {
      const collection = open(id)
      refuseBusy(id)
      const count = expectFailures(collection, failures, now())
      if (count > 0) changed([id])
      return { collectionId: id, changed: count, failures: [...(collection.expectedFailures ?? [])] }
    },
    'collections.unexpectFailures': ({ id, keys }) => {
      const collection = open(id)
      refuseBusy(id)
      const count = unexpectFailures(collection, keys)
      if (count > 0) changed([id])
      return { collectionId: id, changed: count, failures: [...(collection.expectedFailures ?? [])] }
    },
    'collections.rename': ({ id, name }) => {
      const collection = open(id)
      if (collection.frozen) throw new SimError('frozen', `The collection "${id}" is frozen: read and verify only.`)
      refuseBusy(id)
      const previousPath = `collections/${folderOf(collection)}`
      const check = checkName(name, id)
      if (!check.free) refuseTakenName(name, id)
      if (collection.renameRefusal !== undefined && !check.unchanged) {
        throw new SimError(
          collection.renameRefusal,
          `Windows keeps a file of "${previousPath}" open: nothing was changed.`,
          'EBUSY: resource busy or locked, rename',
        )
      }
      const previousName = collection.name
      collection.name = name
      collection.folder = check.path.slice('collections/'.length)
      history(collection, 'rename', `Renamed from "${previousName}".`, null)
      changed([id])
      return {
        schema: CLI_OUTPUT_SCHEMA_VERSION,
        library: libraryDir(),
        previousName,
        previousPath,
        path: check.path,
        collection: manifestOf(collection),
      }
    },
    'collections.duplicate': ({ id, newId, name }) => {
      const source = open(id)
      const lib = library()
      const taken = lib.collections.map((item) => item.id)
      const copyId = newId ?? idFromName(name, taken)
      if (taken.includes(copyId)) throw new SimError('already-exists', `A collection "${copyId}" exists already.`)
      refuseTakenName(name, null)
      const copy: SimCollection = {
        ...source,
        id: copyId,
        name,
        folder: collectionFolderName(name),
        frozen: source.revision > 0 && (source.kind === 'historical' || (source.kind === 'custom' && source.frozen)),
        createdAt: isoSecond(now()),
        transactionOpen: false,
        journal: null,
        staged: null,
        // A copy file by file: the index and the reports come along, the staging area stays.
        missing: new Set(source.missing),
        reports: [...source.reports],
        history: [],
      }
      delete copy.renameRefusal
      delete copy.deleteRefusal
      history(copy, 'duplicate', `Copied from "${id}".`, null)
      lib.collections.push(copy)
      changed([copyId])
      return {
        schema: CLI_OUTPUT_SCHEMA_VERSION,
        library: libraryDir(),
        source: id,
        dir: collectionDir(libraryDir(), folderOf(copy)),
        collection: manifestOf(copy),
      }
    },

    // D-243: the folder "to the Recycle Bin", then out of the library; a frozen collection too.
    'collections.delete': ({ id }) => {
      const collection = open(id)
      refuseBusy(id)
      const path = `collections/${folderOf(collection)}`
      const dir = collectionDir(libraryDir(), folderOf(collection))
      if (collection.deleteRefusal !== undefined) {
        throw new SimError(
          collection.deleteRefusal,
          `the folder ${path} of the collection "${id}" was not sent to the Recycle Bin (not-local-drive: it is on a removable drive): nothing was changed, the collection stays in the library`,
        )
      }
      const lib = library()
      lib.collections = lib.collections.filter((item) => item.id !== id)
      changed([id])
      return {
        schema: CLI_OUTPUT_SCHEMA_VERSION,
        library: libraryDir(),
        deleted: true,
        collection: {
          id,
          name: collection.problem === null ? collection.name : null,
          kind: collection.kind,
          frozen: collection.problem === null ? collection.frozen : null,
          minecraftVersion: collection.problem === null ? collection.minecraftVersion : null,
          revision: collection.problem === null ? collection.revision : null,
          path,
          dir,
          elements: collection.index === null ? null : force(collection.index).active,
        },
        folder: 'recycle-bin' as const,
        keptOutputsStopped: 0,
        warnings: [],
      }
    },
    'versions.list': () => versionsListOf(world, iso()),
    'watch.check': () => watchCheckOf(libraryDir(), library(), iso()),
    'cache.status': () => withRenderCache(cacheDetailOf(world, workflows.lockedVersions()), world, renderCacheLocked()),
    'cache.clean': ({ selection }) => startCacheClean(selection),

    'operations.list': () => ({ operations: [...world.operations.values()] }),
    'operations.cancel': ({ operationId }) => {
      if (!world.operations.has(operationId)) throw new SimError('not-found', `No operation ${operationId}.`)
      const operation = running.get(operationId)
      if (operation === undefined) return { cancelled: false }
      if (!operation.stopping) {
        operation.stopping = true
        operation.snapshot = { ...operation.snapshot, stage: 'stopping', updatedAt: iso() }
        store(operation.snapshot)
        later(stepMs, () => end(operationId, 'cancelled', null))
      }
      return { cancelled: true }
    },

    ...workflows.handlers,
    ...exports.handlers,
  }

  function handle(command: string, payload: unknown): unknown {
    if (!isIpcCommand(command)) throw new SimError('unknown-command', `No such command: ${command}.`)
    const parsed = IPC_COMMANDS[command].request.safeParse(payload)
    if (!parsed.success) {
      if (CONFIRMED_COMMANDS.has(command) && !isConfirmed(payload)) {
        throw new SimError('not-confirmed', `${command} changes or removes something: it needs the confirmation.`)
      }
      throw new SimError(
        'invalid-request',
        `The request of ${command} does not match its schema.`,
        describeValidationError(parsed.error),
      )
    }
    if (commandOwner(command) === 'engine' && world.engine.state !== 'ready') {
      throw new SimError('engine-unavailable', `The engine is ${world.engine.state}: try again once it is ready.`)
    }
    received.push(command)
    return (handlers[command] as (payload: unknown) => unknown)(parsed.data)
  }

  async function invoke(command: IpcCommandName, payload: unknown): Promise<IpcResponseEnvelope> {
    await Promise.resolve()
    requestCount += 1
    const id = `sim-${requestCount}`
    try {
      const result = handle(command, payload)
      const checked = isIpcCommand(command) ? IPC_COMMANDS[command].result.safeParse(result) : null
      if (checked !== null && !checked.success) {
        const detail = describeValidationError(checked.error)
        defects.push(`result of ${command}: ${detail}`)
        return {
          id,
          ok: false,
          error: { code: 'invalid-result', message: `The result of ${command} does not match its schema.`, detail },
        }
      }
      return { id, ok: true, result: structuredClone(result) }
    } catch (error) {
      if (error instanceof SimError) return { id, ok: false, error: error.toIpcError() }
      defects.push(`${command} threw: ${describeValidationError(error)}`)
      return { id, ok: false, error: toIpcError(error) }
    }
  }

  if (script.startGeneration !== null) workflows.handlers['collections.generate']({ id: script.startGeneration })

  return {
    protocolVersion: IPC_PROTOCOL_VERSION,
    scenario,
    defects,
    received,
    get windowTheme() {
      return windowTheme
    },
    closeAnswers,
    invoke,
    on(event, listener) {
      let set = listeners.get(event)
      if (set === undefined) {
        set = new Set()
        listeners.set(event, set)
      }
      set.add(listener)
      return () => {
        set.delete(listener)
      }
    },
    // A dropped file's path (wave U6B): Electron gives the real one; here a demonstration folder.
    pathForFile(file: unknown) {
      if (typeof file !== 'object' || file === null || !('name' in file) || typeof file.name !== 'string') return ''
      return file.name === '' ? '' : `${DROPPED_FOLDER}\\${file.name}`
    },
    crash,
    appUpdate: appUpdate.control,
    agentPacks: agentPacks.control,
    imageUrls,
    requestClose() {
      const operations = [...running.values()].map((operation) => operation.snapshot)
      if (operations.length === 0) return false
      emit('app.closeRequested', { operations })
      return true
    },
    dispose() {
      disposed = true
      for (const handle of timers) clearTimeout(handle)
      timers.clear()
      listeners.clear()
    },
  }
}
