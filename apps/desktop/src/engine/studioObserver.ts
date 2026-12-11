// The rendering studio (wave 08, section 6): what the game client is doing, as the window shows it.
// The game operations (generation, preview, regeneration) hand their run to the observer: it
// watches each session the workflows open (backend.ts, SessionWatch) and the progress of the
// workflow, and keeps the contract's StudioSnapshot. Progress by render type and by category
// (wave U3, D-157, audit A-8) counts the jobs the run really renders: the elements the update plan
// marks `toRender` (an update preview, a regeneration: the workflow writes its plan before the
// render session starts), or, for a first generation that has no plan yet, the jobs of its render
// request over what its render session enumerated (categories decided as the planner will, without
// the previous index). The enumeration of an update (stage `enumerating`) is never used: it lists
// every element, not those the plan renders. Done counts come from the answers of the agent seen in
// this run: a resumed session shows only the jobs answered since the resume per type and category
// (its overall count is the workflow's). The stages of the run (render, check, then integrate and
// export reported by the operations that follow it) come from engine reports only. `studio.updated`
// is sent at most every 250 ms. Nothing here writes anything.
import { performance } from 'node:perf_hooks'
import path from 'node:path'
import {
  assetKey,
  type AssetCategory,
  type CollectionProfile,
  expectedFailureLookup,
  type ExpectedFailureLookup,
  type InventoryEntry,
  type RenderType,
} from '@mas/contracts'
import {
  STUDIO_RECENT_MAX,
  STUDIO_STAGES,
  type StudioLogLine,
  type StudioSnapshot,
  type StudioStage,
  type StudioStages,
  type StudioStageState,
} from '@mas/contracts/ipc'
import {
  decideCategory,
  expectedFailuresOf,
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
const RECENT_MAX = STUDIO_RECENT_MAX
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
  /**
   * Wave U3 (D-155, D-157): the collection has kept outputs in the current library, so an
   * integration of what this run stages exports them again (stage `export` pending).
   */
  readonly hasKeptOutputs?: boolean | undefined
  /**
   * D-248: the failures the collection acknowledged as expected, by key (read by observeGameRun when
   * absent): grouped apart in `errors`, after the new ones.
   */
  readonly expectedFailures?: ExpectedFailureLookup | undefined
}

/** One game operation, from its start to its end, as the observer sees it. */
export interface GameRun {
  /** Given to the preparation of the game: each session is watched. */
  readonly watcher: SessionWatcher
  /** The workflow environment, its progress also seen by the studio. */
  env(env: WorkflowEnv): WorkflowEnv
  /**
   * Wave U3 (D-157): what the workflow left in the staging area: true when something waits to be
   * integrated (new, updated or removed elements). Said by the operation before it returns.
   */
  staged(something: boolean): void
  /** The run ended: `error` is null when it succeeded; `stopped` when it was cancelled or interrupted. */
  finish(error: unknown, stopped: boolean): void
}

/** The stages the operations that follow a game run report (D-157). */
export type FollowUpStage = Extract<StudioStage, 'integrate' | 'export'>

/** Workflow stages of the `render` stage of the studio (enumeration and planning included). */
const RENDER_STAGES: ReadonlySet<WorkflowProgress['stage']> = new Set(['enumerating', 'planning', 'rendering'])
/** Workflow stages of the `check` stage: quality checks and comparison, staging, report. */
const CHECK_STAGES: ReadonlySet<WorkflowProgress['stage']> = new Set(['comparing', 'staging', 'reporting'])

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
  /** Answers of the agent in this run, measures left out: the `seq` of the latest tile. */
  answers: number
  /** The plan read when rendering started (null when there is none); null until then. */
  planTargets: Promise<Map<string, Target> | null> | null
  /** Something waits in the staging area after this run (GameRun.staged). */
  staged: boolean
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

/** Something waits to be integrated after a preview: new, updated or removed elements. */
export function hasStaged(counts: { readonly new: number; readonly updated: number; readonly removed: number }) {
  return counts.new + counts.updated + counts.removed > 0
}

/** The stages of a run that begins: nothing done yet; `export` only when kept outputs may follow. */
function initialStages(hasKeptOutputs: boolean): StudioStages {
  return { render: 'pending', check: 'pending', integrate: 'pending', export: hasKeptOutputs ? 'pending' : 'none' }
}

/**
 * The stages once the run ended without success. Stopped (cancelled or interrupted, resumable): the
 * stage that ran goes back to `pending`, since running it again resumes it, and the later stages
 * keep their value. Failed: the stage that ran (or the first still to come) failed, the later ones
 * are `none`.
 */
function endedStages(stages: StudioStages, stopped: boolean): StudioStages {
  const next = { ...stages }
  if (stopped) {
    for (const stage of STUDIO_STAGES) if (next[stage] === 'running') next[stage] = 'pending'
    return next
  }
  let at = STUDIO_STAGES.findIndex((stage) => next[stage] === 'running')
  if (at < 0) at = STUDIO_STAGES.findIndex((stage) => next[stage] === 'pending')
  if (at < 0) return next
  next[STUDIO_STAGES[at] as StudioStage] = 'failed'
  for (const stage of STUDIO_STAGES.slice(at + 1)) next[stage] = 'none'
  return next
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
  #stages: StudioStages | null = null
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
      stages: this.#stages === null ? null : { ...this.#stages },
      recent: this.#recent.map((item) => ({ ...item })),
      errors: [...this.#errors.values()]
        .map((group) => ({ ...group, items: group.items.map((item) => ({ ...item })) }))
        // D-248: the new failures first, then the expected ones; each part largest group first.
        .sort(
          (a, b) =>
            Number(a.expected) - Number(b.expected) ||
            b.count - a.count ||
            (a.code < b.code ? -1 : a.code > b.code ? 1 : 0),
        ),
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
      answers: 0,
      planTargets: null,
      staged: false,
      serial,
    }
    this.#shown = this.#run
    this.#stages = initialStages(info.hasKeptOutputs === true)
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
      staged: (something) => {
        const run = current()
        if (run !== null) run.staged = something
      },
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
        // Only a first generation counts its jobs from an enumeration: its one session enumerates
        // and renders everything. An update or a regeneration renders what its plan says.
        if (!live() || current === null || current.info.kind !== 'generate' || current.targets !== null) return
        const { serial, info } = current
        const planned = current.planTargets ?? Promise.resolve(null)
        void planned.then((targets) => (targets !== null ? undefined : this.#targetsFromEntries(serial, info, entries)))
      },
      answered: (job, outcome) => {
        const current = this.#run
        if (!live() || current === null || isMeasure(job)) return
        const key = jobKey(job)
        if (key === null) return
        const at = this.#now().toISOString()
        current.answers++
        if (outcome.kind === 'rendered') {
          this.#recent.unshift({
            key,
            sessionId,
            file: outcome.body.file,
            at,
            seq: current.answers,
            render: job.target.render,
            category: current.targets?.get(key)?.category ?? null,
            // Wave U6A (D-211): a collection with packs renders with them over the game's jar.
            source: current.info.profile.resourcePacks.length > 0 ? 'resource-packs' : 'vanilla',
          })
          if (this.#recent.length > RECENT_MAX) this.#recent.length = RECENT_MAX
        } else {
          const code = outcome.body.code
          const expected = current.info.expectedFailures?.get(key) === code
          const id = `${code}\n${String(expected)}`
          const group = this.#errors.get(id) ?? { code, expected, count: 0, items: [] }
          group.count++
          if (group.items.length < ERROR_ITEMS_MAX) group.items.push({ key, message: outcome.body.message })
          this.#errors.set(id, group)
        }
        current.answered.add(key)
        this.#changed()
      },
    }
  }

  #onProgress(run: RunState, progress: WorkflowProgress): void {
    const stageChanged = run.stage !== progress.stage
    run.stage = progress.stage
    if (stageChanged) this.#stagesFrom(progress.stage)
    if (progress.stage === 'rendering' && run.targets === null && run.planTargets === null) {
      // The plan of an update or a regeneration is on disk once its render session starts.
      const serial = run.serial
      run.planTargets = this.#targetsFromPlan(run.info)
      void run.planTargets.then((targets) => {
        if (targets !== null) this.#setTargets(serial, targets)
      })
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
  async #targetsFromPlan(info: GameRunInfo): Promise<Map<string, Target> | null> {
    try {
      const plan = await readUpdatePlan(info.collectionDir, info.version)
      if (plan === null) {
        if (info.kind !== 'generate') {
          this.#log(
            `the studio found no plan for the ${info.kind} of "${info.collectionId}": progress by type is not shown`,
          )
        }
        return null
      }
      const targets = new Map<string, Target>()
      for (const entry of plan.entries) {
        if (entry.toRender) targets.set(entry.key, { render: entry.render, category: entry.category })
      }
      return targets
    } catch (error) {
      this.#log(`the studio could not read the plan of "${info.collectionId}": progress by type is not shown`, error)
      return null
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
    // Tiles answered before the targets were known learn their category now.
    this.#recent = this.#recent.map((tile) =>
      tile.category === null ? { ...tile, category: targets.get(tile.key)?.category ?? null } : tile,
    )
    this.#changed()
  }

  /** `render` runs while the game enumerates, plans and renders; `check` once the workflow compares. */
  #stagesFrom(stage: WorkflowProgress['stage']): void {
    const stages = this.#stages
    if (stages === null) return
    if (RENDER_STAGES.has(stage) && stages.render === 'pending') {
      this.#stages = { ...stages, render: 'running' }
    } else if (CHECK_STAGES.has(stage) && stages.check !== 'running') {
      this.#stages = { ...stages, render: 'done', check: 'running' }
    }
  }

  /**
   * Wave U3 (D-157): an operation that follows the game run reports its stage (`integrate` of what
   * the run staged, then `export` of the kept outputs). Ignored unless it concerns the collection of
   * the run shown, once that run ended with something to integrate.
   */
  followUp(collectionId: string, stage: FollowUpStage, state: StudioStageState): void {
    const stages = this.#stages
    const shown = this.#shown
    if (this.#run !== null || stages === null || shown === null || shown.info.collectionId !== collectionId) return
    if (stages.render !== 'done' || stages.check !== 'done' || stages.integrate === 'none') return
    if (stage === 'export' && stages.integrate !== 'done') return
    const next: StudioStages = { ...stages, [stage]: state }
    // A failed integration exports nothing; a succeeded one says next whether kept outputs follow.
    if (stage === 'integrate' && state === 'failed') next.export = 'none'
    this.#stages = next
    const what = stage === 'integrate' ? 'integration' : 'export of the kept outputs'
    if (state === 'running') this.#line('info', 'engine', `${what} of "${collectionId}": started`)
    else if (state === 'done') this.#line('info', 'engine', `${what} of "${collectionId}": done`)
    else if (state === 'failed') this.#line('error', 'engine', `${what} of "${collectionId}": failed`)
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
    if (this.#stages !== null) {
      if (error === null) {
        const integrate = run.staged ? 'pending' : 'none'
        this.#stages = {
          render: 'done',
          check: 'done',
          integrate,
          export: integrate === 'pending' && this.#stages.export === 'pending' ? 'pending' : 'none',
        }
      } else {
        this.#stages = endedStages(this.#stages, stopped)
      }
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
  let expectedFailures = info.expectedFailures
  if (expectedFailures === undefined) {
    try {
      expectedFailures = expectedFailureLookup(await expectedFailuresOf(info.collectionDir))
    } catch (error) {
      // Every failure then shows as new, never the other way round.
      ctx.log(
        `the expected failures of "${info.collectionId}" cannot be read: the studio shows every failure as new`,
        error,
      )
      expectedFailures = new Map()
    }
  }
  const run = studioOf(ctx).begin({ ...info, expectedFailures })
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
