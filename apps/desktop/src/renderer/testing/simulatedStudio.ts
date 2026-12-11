// The Rendering Studio of the simulated engine: the game client one game operation drives
// (generate, preview, regenerate), its snapshot as `studio.updated` carries it, and the journal of
// each session. Same states as the real observer (src/engine/studioObserver.ts): preparing,
// starting, ready, rendering, stopping, then stopped or error. Synthetic data only: no game runs.
//
// Wave U3 (D-157): the snapshot carries the stages of the run (render, check, integrate, export),
// and each tile of `recent` its answer number (`seq`), render type, category and source. Like the
// real observer, which sends a snapshot at most every 250 ms while the agent answers one element
// after another, the studio spreads the answers an operation step reports over the time until the
// next step, one snapshot every 250 ms: the feed of the window sees answers arrive at a steady,
// measured rate rather than in one jump per step.
import { type AssetCategory } from '@mas/contracts'
import {
  STUDIO_RECENT_MAX,
  type OperationProgress,
  type OperationStage,
  type StudioLogLine,
  type StudioLogPage,
  type StudioSnapshot,
  type StudioStages,
  type StudioStageState,
} from '@mas/contracts/ipc'
import { AGENT_VERSION, RENDER_REVISION } from './simulatedWorld.ts'

/** One element the session renders. */
export interface StudioJob {
  readonly key: string
  readonly render: 'inventory' | 'blockstate' | 'entity'
  readonly category: AssetCategory
  /** Relative to LIBRARY/. */
  readonly path: string
  readonly failure: { readonly code: string; readonly message: string } | null
}

export interface StudioRunSpec {
  readonly operation: NonNullable<StudioSnapshot['operation']>
  readonly sessionId: string
  readonly version: string
  readonly family: string
  readonly jobs: readonly StudioJob[]
  /** The collection has kept outputs (D-155): the `export` stage may follow an integration. */
  readonly keptOutputs?: boolean
}

export type StudioOutcome =
  | { readonly state: 'succeeded' }
  | { readonly state: 'cancelled' }
  | { readonly state: 'failed' | 'interrupted'; readonly error: { readonly code: string; readonly message: string } }

const LOG_TAIL = 20
const ERROR_ITEMS = 20
/** The real observer sends a snapshot at most this often (STUDIO_EMIT_INTERVAL_MS). */
export const SIM_STUDIO_INTERVAL_MS = 250
/** The rate is measured over the answers of the last seconds. */
const RATE_WINDOW_MS = 3_000
/** Bounds of the time the answers of one step are spread over. */
const SPAN_MIN_MS = SIM_STUDIO_INTERVAL_MS
const SPAN_MAX_MS = 10_000

/** Answers of one operation step being spread until the next step. */
interface Pace {
  readonly from: number
  readonly to: number
  readonly startedMs: number
  readonly spanMs: number
  /** The time of the step, as the engine gave it. */
  readonly at: string
  timer: ReturnType<typeof setTimeout> | null
}

const LATER_STAGES: Readonly<Record<keyof StudioStages, readonly (keyof StudioStages)[]>> = {
  render: ['check', 'integrate', 'export'],
  check: ['integrate', 'export'],
  integrate: ['export'],
  export: [],
}

/** The studio and the journals of its sessions. */
export class SimStudio {
  private snapshotValue: StudioSnapshot
  private readonly logs = new Map<string, StudioLogLine[]>()
  private latest: string | null = null
  private run: StudioRunSpec | null = null
  private readonly emit: (snapshot: StudioSnapshot) => void
  private pace: Pace | null = null
  /** When the last operation step of the render arrived (wall clock, ms). */
  private lastCheckpointMs: number | null = null
  /** Answers counted over time, for the measured rate. */
  private samples: { readonly ms: number; readonly done: number }[] = []

  constructor(at: string, emit: (snapshot: StudioSnapshot) => void) {
    this.emit = emit
    this.snapshotValue = {
      state: 'stopped',
      operation: null,
      sessionId: null,
      version: null,
      agent: null,
      gpu: null,
      capabilities: null,
      startedAt: null,
      updatedAt: at,
      progress: null,
      stages: null,
      recent: [],
      errors: [],
      logTail: [],
      lastError: null,
      resumable: null,
    }
  }

  snapshot(): StudioSnapshot {
    return structuredClone(this.snapshotValue)
  }

  /** A journal kept from an earlier run of the application (`<data>/sessions/<id>/session.log`). */
  seedSession(sessionId: string, lines: readonly StudioLogLine[]): void {
    this.logs.set(sessionId, [...lines])
    this.latest = sessionId
  }

  latestSessionId(): string | null {
    return this.latest
  }

  hasSession(sessionId: string): boolean {
    return this.logs.has(sessionId)
  }

  log(sessionId: string | null, offset: number, limit: number): StudioLogPage {
    const id = sessionId ?? this.latest
    const lines = id === null ? [] : (this.logs.get(id) ?? [])
    return { sessionId: id, total: lines.length, offset, lines: lines.slice(offset, offset + limit) }
  }

  /** A game operation takes the client. */
  begin(spec: StudioRunSpec, at: string): void {
    this.stopPace()
    this.run = spec
    this.latest = spec.sessionId
    this.lastCheckpointMs = null
    this.samples = []
    if (!this.logs.has(spec.sessionId)) this.logs.set(spec.sessionId, [])
    const resumable = this.snapshotValue.resumable
    this.snapshotValue = {
      ...this.snapshotValue,
      state: 'preparing',
      operation: { ...spec.operation },
      sessionId: spec.sessionId,
      version: spec.version,
      agent: null,
      gpu: null,
      capabilities: null,
      startedAt: at,
      progress: null,
      stages: { render: 'pending', check: 'pending', integrate: 'pending', export: this.exportStage(spec) },
      recent: [],
      errors: [],
      logTail: [],
      lastError: null,
      resumable:
        resumable !== null && resumable.collectionId === spec.operation.collectionId
          ? null
          : this.snapshotValue.resumable,
    }
    this.line(
      at,
      'info',
      'engine',
      `${spec.operation.kind} of ${spec.operation.collectionId} in Minecraft ${spec.version}: session ${spec.sessionId}.`,
    )
    this.changed(at)
  }

  /** The operation reached a stage. */
  step(stage: OperationStage, progress: OperationProgress | null, at: string): void {
    const spec = this.run
    if (spec === null) return
    const current = this.snapshotValue.state
    switch (stage) {
      case 'preparing':
        if (current !== 'preparing') this.setState('preparing')
        if (progress === null || progress.done === 0)
          this.line(at, 'info', 'engine', `Preparing Minecraft ${spec.version}: version, loader, agent and Java.`)
        break
      case 'opening':
        this.setState('starting')
        this.line(at, 'info', 'engine', `Starting Minecraft ${spec.version} in a hidden window.`)
        this.line(at, 'info', 'game', `Loading Minecraft ${spec.version} with the capture agent ${spec.family}.`)
        break
      case 'enumerating':
      case 'planning':
        if (this.snapshotValue.agent === null) this.connected(at)
        if (stage === 'enumerating') this.line(at, 'info', 'agent', 'Enumerating the registries of the game.')
        else this.line(at, 'info', 'engine', `${spec.jobs.length} elements to render.`)
        this.setStage('render', 'running')
        this.snapshotValue = { ...this.snapshotValue, progress: this.progressOf(0) }
        break
      case 'rendering': {
        if (this.snapshotValue.agent === null) this.connected(at)
        if (current !== 'rendering') {
          this.setState('rendering')
          this.setStage('render', 'running')
          this.line(at, 'info', 'agent', `Rendering ${spec.jobs.length} elements.`)
        }
        const done = Math.min(spec.jobs.length, progress?.done ?? 0)
        this.checkpoint(done, at)
        break
      }
      case 'comparing':
      case 'staging':
      case 'reporting':
        if (current !== 'stopping') {
          this.stopPace()
          this.rendered(spec.jobs.length, at)
          this.setState('stopping')
          this.setStage('render', 'done')
          this.setStage('check', 'running')
          this.line(at, 'info', 'game', 'Closing the game: every element is rendered.')
        }
        if (stage === 'comparing') this.line(at, 'info', 'engine', 'Comparing the images with those of the collection.')
        if (stage === 'staging') this.line(at, 'info', 'engine', 'Copying the images into the staging area.')
        break
      default:
        break
    }
    this.changed(at)
  }

  /** The operation ended: the client is closed, cleanly or not. */
  end(outcome: StudioOutcome, at: string): void {
    const spec = this.run
    if (spec === null) return
    this.stopPace()
    this.run = null
    const { collectionId, kind } = spec.operation
    switch (outcome.state) {
      case 'succeeded':
        this.line(at, 'info', 'engine', 'Session closed: the game stopped normally.')
        this.snapshotValue = {
          ...this.snapshotValue,
          state: 'stopped',
          resumable: null,
          // Every game operation of the simulation stages its images: the integration may follow.
          stages: { render: 'done', check: 'done', integrate: 'pending', export: this.exportStage(spec) },
        }
        break
      case 'cancelled':
        this.setState('stopping')
        this.line(at, 'warn', 'engine', 'Stopped on request: running the operation again resumes it.')
        this.changed(at)
        // Stopped before the end: running the operation again resumes it, so every stage may still come.
        this.snapshotValue = {
          ...this.snapshotValue,
          state: 'stopped',
          resumable: { collectionId, kind },
          stages: this.stoppedStages('pending'),
        }
        break
      case 'failed':
      case 'interrupted':
        this.line(at, 'error', 'engine', outcome.error.message)
        this.snapshotValue = {
          ...this.snapshotValue,
          state: 'error',
          lastError: { ...outcome.error },
          resumable: { collectionId, kind },
          stages: this.stoppedStages('failed'),
        }
        break
    }
    this.changed(at)
  }

  /**
   * What followed the run shown (D-157): the integration of its staged images, then the export of
   * the collection's kept outputs. Ignored for another collection, or while no run was shown.
   */
  followUp(collectionId: string, stage: 'integrate' | 'export', state: StudioStageState, at: string): void {
    const stages = this.snapshotValue.stages
    if (stages === null || this.snapshotValue.operation?.collectionId !== collectionId) return
    const next: StudioStages = { ...stages, [stage]: state }
    if (stage === 'integrate' && state === 'failed') next.export = 'none'
    this.snapshotValue = { ...this.snapshotValue, stages: next }
    this.changed(at)
  }

  // ---- inside

  private exportStage(spec: StudioRunSpec): StudioStageState {
    return spec.keptOutputs === true ? 'pending' : 'none'
  }

  /** The stage that was running becomes `state`, the later ones `none` (failure) or `pending` (stop). */
  private stoppedStages(state: 'failed' | 'pending'): StudioStages | null {
    const stages = this.snapshotValue.stages
    if (stages === null) return null
    const running = (['render', 'check', 'integrate', 'export'] as const).find((stage) => stages[stage] === 'running')
    const stopped = running ?? (stages.render === 'done' ? 'check' : 'render')
    const next: StudioStages = { ...stages, [stopped]: state }
    for (const later of LATER_STAGES[stopped]) {
      if (state === 'failed') next[later] = 'none'
      else if (next[later] !== 'none') next[later] = 'pending'
    }
    return next
  }

  private setStage(stage: keyof StudioStages, state: StudioStageState): void {
    const stages = this.snapshotValue.stages
    if (stages === null) return
    this.snapshotValue = { ...this.snapshotValue, stages: { ...stages, [stage]: state } }
  }

  /**
   * An operation step says `done` answers are in: they arrive one after another until the next
   * step, a snapshot every SIM_STUDIO_INTERVAL_MS, over the time the previous step took.
   */
  private checkpoint(done: number, at: string): void {
    const now = Date.now()
    const spanMs = this.lastCheckpointMs === null ? SPAN_MIN_MS : now - this.lastCheckpointMs
    this.lastCheckpointMs = now
    this.stopPace()
    const from = this.snapshotValue.progress?.done ?? 0
    if (done <= from) {
      this.rendered(Math.max(from, done), at)
      return
    }
    this.pace = {
      from,
      to: done,
      startedMs: now,
      spanMs: Math.min(SPAN_MAX_MS, Math.max(SPAN_MIN_MS, spanMs)),
      at,
      timer: null,
    }
    this.schedulePace()
  }

  private schedulePace(): void {
    const pace = this.pace
    if (pace === null) return
    pace.timer = setTimeout(() => {
      if (this.pace !== pace) return
      pace.timer = null
      const elapsed = Date.now() - pace.startedMs
      const share = Math.min(1, elapsed / pace.spanMs)
      const done = share >= 1 ? pace.to : pace.from + Math.floor((pace.to - pace.from) * share)
      const at = new Date(Date.parse(pace.at) + elapsed).toISOString()
      this.rendered(done, at)
      this.changed(at)
      if (done >= pace.to) this.pace = null
      else this.schedulePace()
    }, SIM_STUDIO_INTERVAL_MS)
  }

  private stopPace(): void {
    if (this.pace !== null && this.pace.timer !== null) clearTimeout(this.pace.timer)
    this.pace = null
  }

  private connected(at: string): void {
    const spec = this.run
    if (spec === null) return
    this.snapshotValue = {
      ...this.snapshotValue,
      state: 'ready',
      agent: { family: spec.family, version: AGENT_VERSION, renderRevision: RENDER_REVISION },
      gpu: { backend: 'opengl', vendor: 'Simulated GPU vendor', renderer: 'Simulated renderer (no game runs)' },
      capabilities: {
        inventory: true,
        blockstate: true,
        entity: true,
        variants: true,
        hiddenWindow: true,
        directAlpha: true,
        maxCanvas: 2048,
      },
    }
    this.line(
      at,
      'info',
      'agent',
      `hello: agent ${spec.family} ${AGENT_VERSION}, render revision ${RENDER_REVISION}, OpenGL.`,
    )
  }

  private setState(state: StudioSnapshot['state']): void {
    this.snapshotValue = { ...this.snapshotValue, state }
  }

  /** Answers per second over the last seconds; null before enough answers. */
  private measuredRate(done: number): number | null {
    const now = Date.now()
    this.samples.push({ ms: now, done })
    this.samples = this.samples.filter((sample) => now - sample.ms <= RATE_WINDOW_MS)
    const first = this.samples[0]
    if (first === undefined || done === 0) return null
    const seconds = (now - first.ms) / 1000
    if (seconds * 1000 < SIM_STUDIO_INTERVAL_MS) return this.snapshotValue.progress?.ratePerSecond ?? null
    return Math.round(((done - first.done) / seconds) * 10) / 10
  }

  private progressOf(done: number, ratePerSecond: number | null = null): NonNullable<StudioSnapshot['progress']> {
    const jobs = this.run?.jobs ?? []
    const byRender = new Map<StudioJob['render'], { done: number; total: number }>()
    const byCategory = new Map<AssetCategory, { done: number; total: number }>()
    let failed = 0
    jobs.forEach((job, position) => {
      const finished = position < done
      const render = byRender.get(job.render) ?? { done: 0, total: 0 }
      render.total += 1
      if (finished) render.done += 1
      byRender.set(job.render, render)
      const category = byCategory.get(job.category) ?? { done: 0, total: 0 }
      category.total += 1
      if (finished) category.done += 1
      byCategory.set(job.category, category)
      if (finished && job.failure !== null) failed += 1
    })
    const left = jobs.length - done
    return {
      total: jobs.length,
      done,
      rendered: done - failed,
      failed,
      ratePerSecond,
      etaSeconds: ratePerSecond === null || ratePerSecond <= 0 ? null : Math.ceil(left / ratePerSecond),
      byRender: [...byRender].map(([render, part]) => ({ render, ...part })),
      byCategory: [...byCategory].map(([category, part]) => ({ category, ...part })),
    }
  }

  private rendered(done: number, at: string): void {
    const spec = this.run
    if (spec === null) return
    const before = this.snapshotValue.progress?.done ?? 0
    const newly = spec.jobs.slice(before, done).map((job, offset) => ({ job, seq: before + offset + 1 }))
    const failures = newly.filter(({ job }) => job.failure !== null)
    for (const { job } of failures)
      this.line(at, 'warn', 'agent', `${job.key}: ${job.failure?.code ?? 'error'}: ${job.failure?.message ?? ''}`)
    if (newly.length > 0) this.line(at, 'debug', 'agent', `Rendered ${done} of ${spec.jobs.length}.`)
    const recent = [
      ...newly
        .filter(({ job }) => job.failure === null)
        .slice(-STUDIO_RECENT_MAX)
        .reverse()
        .map(({ job, seq }) => ({
          key: job.key,
          sessionId: spec.sessionId,
          file: `renders/${job.path}`,
          at,
          seq,
          render: job.render,
          category: job.category,
          source: 'vanilla' as const,
        })),
      ...this.snapshotValue.recent,
    ].slice(0, STUDIO_RECENT_MAX)
    const groups = new Map<string, { count: number; items: { key: string; message: string }[] }>()
    for (const job of spec.jobs.slice(0, done)) {
      if (job.failure === null) continue
      const group = groups.get(job.failure.code) ?? { count: 0, items: [] }
      group.count += 1
      if (group.items.length < ERROR_ITEMS) group.items.push({ key: job.key, message: job.failure.message })
      groups.set(job.failure.code, group)
    }
    const errors = [...groups]
      // D-248: the simulated studio does not read acknowledgements: every failure of a run is new.
      .map(([code, group]) => ({ code, expected: false, ...group }))
      .sort((a, b) => b.count - a.count || (a.code < b.code ? -1 : 1))
    const rate = this.measuredRate(done)
    this.snapshotValue = { ...this.snapshotValue, progress: this.progressOf(done, rate), recent, errors }
  }

  private line(at: string, level: StudioLogLine['level'], source: StudioLogLine['source'], message: string): void {
    const sessionId = this.run?.sessionId ?? this.snapshotValue.sessionId
    if (sessionId === null) return
    const lines = this.logs.get(sessionId) ?? []
    lines.push({ at, level, source, message })
    this.logs.set(sessionId, lines)
  }

  private changed(at: string): void {
    const sessionId = this.snapshotValue.sessionId
    const lines = sessionId === null ? [] : (this.logs.get(sessionId) ?? [])
    this.snapshotValue = { ...this.snapshotValue, updatedAt: at, logTail: lines.slice(-LOG_TAIL) }
    this.emit(this.snapshot())
  }
}
