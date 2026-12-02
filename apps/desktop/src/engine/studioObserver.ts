// The rendering studio (wave 08, section 6): what the game client is doing, as the window shows it.
// The game operations (generation, preview, regeneration) hand their run to the observer: it
// watches each session the workflows open (backend.ts, SessionWatch) and the progress of the
// workflow, and keeps the contract's StudioSnapshot. Progress by render type and by category comes
// from the update plan read when rendering starts (an update, a regeneration), or, for a first
// generation that has no plan yet, from the jobs of its render request over the enumerated elements
// (categories decided as the planner will, without the previous index). Done counts come from the
// answers of the agent seen in this run: a resumed session shows only the jobs answered since the
// resume per type and category (its overall count is the workflow's). `studio.updated` is sent at
// most every 250 ms. Nothing here writes anything.
import { performance } from 'node:perf_hooks'
import path from 'node:path'
import {
  assetKey,
  type AssetCategory,
  type CollectionProfile,
  type InventoryEntry,
  type RenderType,
} from '@mas/contracts'
import type { StudioLogLine, StudioSnapshot } from '@mas/contracts/ipc'
import {
  decideCategory,
  MEASURE_DIR,
  planRender,
  readCategoryOverridesFile,
  readUpdatePlan,
  renderRequestFor,
  type RenderBody,
  type SessionState,
  type WorkflowEnv,
  type WorkflowProgress,
} from '@mas/core'
import type { SessionWatch, SessionWatcher } from './backend.ts'
import type { EngineContext } from './context.ts'
import { ipcErrorOf } from './errors.ts'

export const STUDIO_EMIT_INTERVAL_MS = 250
const RECENT_MAX = 24
const LOG_TAIL_MAX = 20
const ERROR_ITEMS_MAX = 20

export type GameOperationKind = NonNullable<StudioSnapshot['operation']>['kind']

/** The game operation a run belongs to. */
export interface GameRunInfo {
  readonly operationId: string
  readonly kind: GameOperationKind
  readonly collectionId: string
  /** The version the sessions run. */
  readonly version: string
  /** The collection folder: its plan is read when rendering starts. */
  readonly collectionDir: string
  /** The render profile of the collection (jobs of a first generation). */
  readonly profile: CollectionProfile
}

/** One game operation, from its start to its end, as the observer sees it. */
export interface GameRun {
  /** Given to the preparation of the game: each session is watched. */
  readonly watcher: SessionWatcher
  /** The workflow environment, its progress also seen by the studio. */
  env(env: WorkflowEnv): WorkflowEnv
  /** The run ended: `error` is null when it succeeded; `stopped` when it was cancelled or interrupted. */
  finish(error: unknown, stopped: boolean): void
}

interface Part {
  done: number
  total: number
}

interface Target {
  readonly render: RenderType
  readonly category: AssetCategory | null
}

interface RunState {
  readonly info: GameRunInfo
  stage: WorkflowProgress['stage'] | null
  session: SessionState | null
  sessionOpened: boolean
  /** The elements of the render, by key; null until the plan or the enumeration gave them. */
  targets: Map<string, Target> | null
  /** Keys the agent answered in this run (rendered or failed). */
  readonly answered: Set<string>
  /** Runs are numbered: what a run that ended still reports is ignored. */
  readonly serial: number
}

type Progress = NonNullable<StudioSnapshot['progress']>
type ErrorGroup = StudioSnapshot['errors'][number]

const STARTING: ReadonlySet<SessionState> = new Set(['created', 'launching', 'handshake', 'studio'])

function isMeasure(job: RenderBody): boolean {
  return job.job.startsWith('m-') || job.out.startsWith(`${MEASURE_DIR}/`)
}

function jobKey(job: RenderBody): string | null {
  try {
    return assetKey(job.target.render, job.target.id, job.target.variant ?? null, job.camera)
  } catch {
    return null
  }
}

function countParts<K extends string>(parts: ReadonlyMap<K, Part>, name: 'render' | 'category') {
  return [...parts].map(([key, part]) => ({ [name]: key, done: part.done, total: part.total }))
}

export class StudioObserver {
  readonly #emit: (snapshot: StudioSnapshot) => void
  readonly #now: () => Date
  readonly #log: (message: string, detail?: unknown) => void
  readonly #intervalMs: number

  #state: StudioSnapshot['state'] = 'stopped'
  #operation: StudioSnapshot['operation'] = null
  #sessionId: string | null = null
  #version: string | null = null
  #agent: StudioSnapshot['agent'] = null
  #gpu: StudioSnapshot['gpu'] = null
  #capabilities: StudioSnapshot['capabilities'] = null
  #startedAt: string | null = null
  #progress: Progress | null = null
  #recent: StudioSnapshot['recent'] = []
  #errors = new Map<string, ErrorGroup>()
  #logTail: StudioLogLine[] = []
  #lastError: StudioSnapshot['lastError'] = null
  #resumable: StudioSnapshot['resumable'] = null

  /** The run in progress, null between runs. */
  #run: RunState | null = null
  /** The run whose progress is shown: the one in progress, or the last one. */
  #shown: RunState | null = null
  #serial = 0
  readonly #sessionDirs = new Map<string, string>()

  #lastEmit = Number.NEGATIVE_INFINITY
  #timer: ReturnType<typeof setTimeout> | null = null

  constructor(options: {
    readonly emit: (snapshot: StudioSnapshot) => void
    readonly now: () => Date
    readonly log: (message: string, detail?: unknown) => void
    readonly intervalMs?: number
  }) {
    this.#emit = options.emit
    this.#now = options.now
    this.#log = options.log
    this.#intervalMs = options.intervalMs ?? STUDIO_EMIT_INTERVAL_MS
  }

  snapshot(): StudioSnapshot {
    return {
      state: this.#state,
      operation: this.#operation === null ? null : { ...this.#operation },
      sessionId: this.#sessionId,
      version: this.#version,
      agent: this.#agent === null ? null : { ...this.#agent },
      gpu: this.#gpu === null ? null : { ...this.#gpu },
      capabilities: this.#capabilities === null ? null : { ...this.#capabilities },
      startedAt: this.#startedAt,
      updatedAt: this.#now().toISOString(),
      progress: this.#progressNow(),
      recent: this.#recent.map((item) => ({ ...item })),
      errors: [...this.#errors.values()]
        .map((group) => ({ ...group, items: group.items.map((item) => ({ ...item })) }))
        .sort((a, b) => b.count - a.count || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0)),
      logTail: this.#logTail.map((line) => ({ ...line })),
      lastError: this.#lastError === null ? null : { ...this.#lastError },
      resumable: this.#resumable === null ? null : { ...this.#resumable },
    }
  }

  /** The session shown now, or the last one; null when none ran since the engine started. */
  latestSessionId(): string | null {
    return this.#sessionId
  }

  /** The folder of a session this engine opened; null when it opened none of that id. */
  sessionDir(sessionId: string): string | null {
    return this.#sessionDirs.get(sessionId) ?? null
  }

  /** A game operation starts (it holds the single game slot): the studio shows it from now on. */
  begin(info: GameRunInfo): GameRun {
    const serial = ++this.#serial
    this.#run = {
      info,
      stage: null,
      session: null,
      sessionOpened: false,
      targets: null,
      answered: new Set(),
      serial,
    }
    this.#shown = this.#run
    this.#state = 'preparing'
    this.#operation = { id: info.operationId, kind: info.kind, collectionId: info.collectionId }
    this.#sessionId = null
    this.#version = info.version
    this.#agent = null
    this.#gpu = null
    this.#capabilities = null
    this.#startedAt = this.#now().toISOString()
    this.#progress = null
    this.#recent = []
    this.#errors = new Map()
    this.#logTail = []
    this.#lastError = null
    this.#resumable = null
    this.#line(
      'info',
      'engine',
      `${info.kind} of "${info.collectionId}" in Minecraft ${info.version}: preparing the game`,
    )
    this.#changed()

    const current = () => (this.#run?.serial === serial ? this.#run : null)
    return {
      watcher: (sessionId, sessionDir) => this.#watch(serial, sessionId, sessionDir),
      env: (env) => ({
        ...env,
        onProgress: (progress) => {
          env.onProgress?.(progress)
          const run = current()
          if (run !== null) this.#onProgress(run, progress)
        },
      }),
      finish: (error, stopped) => {
        if (current() === null) return
        this.#finish(error, stopped)
      },
    }
  }

  // -------------------------------------------------------------------------------------------

  #watch(serial: number, sessionId: string, sessionDir: string): SessionWatch {
    const live = () => this.#run !== null && this.#run.serial === serial && this.#sessionId === sessionId
    const run = this.#run
    if (run !== null && run.serial === serial) {
      run.sessionOpened = true
      run.session = null
      this.#sessionId = sessionId
      this.#sessionDirs.set(sessionId, sessionDir)
      this.#line('info', 'engine', `session ${sessionId}: opening`)
      this.#changed()
    }
    return {
      events: {
        onState: (state) => {
          if (!live() || this.#run === null) return
          this.#run.session = state
          this.#line(state === 'failed' ? 'error' : 'info', 'engine', `session ${sessionId}: ${state}`)
          this.#derive()
          this.#changed()
        },
        onLog: (log) => {
          if (!live()) return
          this.#line(log.level, 'agent', log.message)
          this.#changed()
        },
        onFailed: (error) => {
          if (!live()) return
          this.#lastError = { code: error.code, message: error.message }
          this.#line('error', 'engine', `session ${sessionId} failed: ${error.message}`)
          this.#derive()
          this.#changed()
        },
      },
      started: (ready) => {
        if (!live()) return
        this.#agent = { ...ready.hello.agent }
        this.#gpu = { ...ready.hello.gpu }
        this.#capabilities = { ...ready.hello.capabilities }
        this.#lastError = null
        this.#derive()
        this.#changed()
      },
      enumerated: (entries) => {
        const current = this.#run
        if (!live() || current === null || current.stage !== 'rendering' || current.targets !== null) return
        void this.#targetsFromEntries(current.serial, current.info, entries)
      },
      answered: (job, outcome) => {
        const current = this.#run
        if (!live() || current === null || isMeasure(job)) return
        const key = jobKey(job)
        if (key === null) return
        const at = this.#now().toISOString()
        if (outcome.kind === 'rendered') {
          this.#recent.unshift({ key, sessionId, file: outcome.body.file, at })
          if (this.#recent.length > RECENT_MAX) this.#recent.length = RECENT_MAX
        } else {
          const group = this.#errors.get(outcome.body.code) ?? { code: outcome.body.code, count: 0, items: [] }
          group.count++
          if (group.items.length < ERROR_ITEMS_MAX) group.items.push({ key, message: outcome.body.message })
          this.#errors.set(outcome.body.code, group)
        }
        current.answered.add(key)
        this.#changed()
      },
    }
  }

  #onProgress(run: RunState, progress: WorkflowProgress): void {
    const stageChanged = run.stage !== progress.stage
    run.stage = progress.stage
    if (stageChanged && progress.stage === 'rendering' && run.targets === null) {
      void this.#targetsFromPlan(run.serial, run.info)
    }
    if (progress.stage === 'rendering' && progress.render !== undefined) {
      const render = progress.render
      const total = render.total > 0 ? render.total : null
      const rate = render.ratePerSecond
      this.#progress = {
        total,
        done: render.done,
        rendered: render.rendered,
        failed: render.failed,
        ratePerSecond: rate,
        etaSeconds:
          total === null || rate === null || rate <= 0 ? null : Math.max(0, Math.ceil((total - render.done) / rate)),
        byRender: [],
        byCategory: [],
      }
    }
    if (stageChanged) this.#derive()
    this.#changed()
  }

  /** Update and regeneration: the elements the plan renders. Null when there is no plan yet. */
  async #targetsFromPlan(serial: number, info: GameRunInfo): Promise<void> {
    try {
      const plan = await readUpdatePlan(info.collectionDir, info.version)
      if (plan === null) return
      const targets = new Map<string, Target>()
      for (const entry of plan.entries) {
        if (entry.toRender) targets.set(entry.key, { render: entry.render, category: entry.category })
      }
      this.#setTargets(serial, targets)
    } catch (error) {
      this.#log(`the studio could not read the plan of "${info.collectionId}": progress by type is not shown`, error)
    }
  }

  /** First generation: the jobs of its render request over what the game listed. */
  async #targetsFromEntries(serial: number, info: GameRunInfo, entries: readonly InventoryEntry[]): Promise<void> {
    try {
      const overrides = await readCategoryOverridesFile(info.collectionDir)
      const targets = new Map<string, Target>()
      for (const job of planRender(renderRequestFor(info.profile, info.version), entries).jobs) {
        const key = assetKey(job.render, job.entry.id, job.entry.variant, job.camera)
        const category = decideCategory(job.entry, job.render, { key, previous: null, overrides }).category
        targets.set(key, { render: job.render, category })
      }
      this.#setTargets(serial, targets)
    } catch (error) {
      this.#log(`the studio could not plan the jobs of "${info.collectionId}": progress by type is not shown`, error)
    }
  }

  #setTargets(serial: number, targets: Map<string, Target>): void {
    const run = this.#run
    if (run === null || run.serial !== serial || run.targets !== null) return
    run.targets = targets
    this.#changed()
  }

  #progressNow(): Progress | null {
    if (this.#progress === null) return null
    const run = this.#shown
    const byRender = new Map<RenderType, Part>()
    const byCategory = new Map<AssetCategory, Part>()
    if (run !== null && run.targets !== null) {
      for (const [key, target] of run.targets) {
        const done = run.answered.has(key) ? 1 : 0
        const render = byRender.get(target.render) ?? { done: 0, total: 0 }
        render.done += done
        render.total++
        byRender.set(target.render, render)
        if (target.category !== null) {
          const category = byCategory.get(target.category) ?? { done: 0, total: 0 }
          category.done += done
          category.total++
          byCategory.set(target.category, category)
        }
      }
    }
    return {
      ...this.#progress,
      byRender: countParts(byRender, 'render') as Progress['byRender'],
      byCategory: countParts(byCategory, 'category') as Progress['byCategory'],
    }
  }

  /** The state of the client, from the session and the stage of the workflow. */
  #derive(): void {
    const run = this.#run
    if (run === null) return
    const session = run.session
    if (session === null) this.#state = 'preparing'
    else if (STARTING.has(session)) this.#state = 'starting'
    else if (session === 'ready') {
      this.#state = run.stage === 'rendering' || run.stage === 'enumerating' ? 'rendering' : 'ready'
    } else if (session === 'stopping') this.#state = 'stopping'
    else if (session === 'failed') this.#state = 'error'
    else this.#state = 'stopped'
  }

  #finish(error: unknown, stopped: boolean): void {
    const run = this.#run
    if (run === null) return
    this.#run = null
    if (error === null) {
      this.#state = 'stopped'
      this.#line('info', 'engine', `${run.info.kind} of "${run.info.collectionId}" finished`)
    } else if (stopped) {
      this.#state = 'stopped'
      this.#line('warn', 'engine', `${run.info.kind} of "${run.info.collectionId}" stopped: run it again to resume`)
    } else {
      const failure = ipcErrorOf(error)
      this.#lastError ??= { code: failure.code, message: failure.message }
      this.#state = 'error'
      this.#line('error', 'engine', `${run.info.kind} of "${run.info.collectionId}" failed: ${failure.message}`)
    }
    if (error !== null && run.sessionOpened) {
      this.#resumable = { collectionId: run.info.collectionId, kind: run.info.kind }
    }
    // The last progress stays visible (this.#shown), frozen at what was answered.
    this.#changed()
  }

  #line(level: StudioLogLine['level'], source: StudioLogLine['source'], message: string): void {
    this.#logTail.push({ at: this.#now().toISOString(), level, source, message })
    if (this.#logTail.length > LOG_TAIL_MAX) this.#logTail.splice(0, this.#logTail.length - LOG_TAIL_MAX)
  }

  /** Sends the snapshot now, or at the end of the interval when one was sent less than an interval ago. */
  #changed(): void {
    if (this.#timer !== null) return
    const wait = this.#lastEmit + this.#intervalMs - performance.now()
    if (wait <= 0) {
      this.#send()
      return
    }
    this.#timer = setTimeout(() => {
      this.#timer = null
      this.#send()
    }, wait)
    this.#timer.unref?.()
  }

  #send(): void {
    this.#lastEmit = performance.now()
    try {
      this.#emit(this.snapshot())
    } catch (error) {
      this.#log('studio.updated could not be sent', error)
    }
  }
}

const observers = new WeakMap<EngineContext, StudioObserver>()

/** The studio of an engine, made at its first use. */
export function studioOf(ctx: EngineContext): StudioObserver {
  let observer = observers.get(ctx)
  if (observer === undefined) {
    observer = new StudioObserver({
      emit: (snapshot) => ctx.emit('studio.updated', snapshot),
      now: () => ctx.now(),
      log: (message, detail) => ctx.log(message, detail),
    })
    observers.set(ctx, observer)
  }
  return observer
}

/**
 * Runs the body of a game operation under the studio: the run begins once the operation holds the
 * game slot and ends with it, whatever happens.
 */
export async function observeGameRun<T>(
  ctx: EngineContext,
  signal: AbortSignal,
  info: GameRunInfo,
  body: (run: GameRun) => Promise<T>,
): Promise<T> {
  const run = studioOf(ctx).begin(info)
  try {
    const result = await body(run)
    run.finish(null, false)
    return result
  } catch (error) {
    run.finish(error, signal.aborted)
    throw error
  }
}

/** The folder of sessions of a data folder (`<data>/sessions`, GameAccess.sessionsDir). */
export function sessionFolderOf(sessionsDir: string, sessionId: string): string | null {
  if (sessionId === '.' || sessionId === '..' || !/^[A-Za-z0-9._-]{1,128}$/.test(sessionId)) return null
  return path.join(sessionsDir, sessionId)
}
