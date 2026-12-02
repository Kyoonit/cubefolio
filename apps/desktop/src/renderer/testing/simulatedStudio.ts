// The Rendering Studio of the simulated engine: the game client one game operation drives
// (generate, preview, regenerate), its snapshot as `studio.updated` carries it, and the journal of
// each session. Same states as the real observer (src/engine/studioObserver.ts): preparing,
// starting, ready, rendering, stopping, then stopped or error. Synthetic data only: no game runs.
import { type AssetCategory } from '@mas/contracts'
import {
  type OperationProgress,
  type OperationStage,
  type StudioLogLine,
  type StudioLogPage,
  type StudioSnapshot,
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
}

export type StudioOutcome =
  | { readonly state: 'succeeded' }
  | { readonly state: 'cancelled' }
  | { readonly state: 'failed' | 'interrupted'; readonly error: { readonly code: string; readonly message: string } }

const LOG_TAIL = 20
const RECENT = 24
const ERROR_ITEMS = 20
const RATE_PER_SECOND = 42

/** The studio and the journals of its sessions. */
export class SimStudio {
  private snapshotValue: StudioSnapshot
  private readonly logs = new Map<string, StudioLogLine[]>()
  private latest: string | null = null
  private run: StudioRunSpec | null = null
  private readonly emit: (snapshot: StudioSnapshot) => void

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
    this.run = spec
    this.latest = spec.sessionId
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
        this.snapshotValue = { ...this.snapshotValue, progress: this.progressOf(0) }
        break
      case 'rendering': {
        if (this.snapshotValue.agent === null) this.connected(at)
        if (current !== 'rendering') {
          this.setState('rendering')
          this.line(at, 'info', 'agent', `Rendering ${spec.jobs.length} elements.`)
        }
        const done = Math.min(spec.jobs.length, progress?.done ?? 0)
        this.rendered(done, at)
        break
      }
      case 'comparing':
      case 'staging':
      case 'reporting':
        if (current !== 'stopping') {
          this.rendered(spec.jobs.length, at)
          this.setState('stopping')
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
    this.run = null
    const { collectionId, kind } = spec.operation
    switch (outcome.state) {
      case 'succeeded':
        this.line(at, 'info', 'engine', 'Session closed: the game stopped normally.')
        this.snapshotValue = { ...this.snapshotValue, state: 'stopped', resumable: null }
        break
      case 'cancelled':
        this.setState('stopping')
        this.line(at, 'warn', 'engine', 'Stopped on request: running the operation again resumes it.')
        this.changed(at)
        this.snapshotValue = { ...this.snapshotValue, state: 'stopped', resumable: { collectionId, kind } }
        break
      case 'failed':
      case 'interrupted':
        this.line(at, 'error', 'engine', outcome.error.message)
        this.snapshotValue = {
          ...this.snapshotValue,
          state: 'error',
          lastError: { ...outcome.error },
          resumable: { collectionId, kind },
        }
        break
    }
    this.changed(at)
  }

  // ---- inside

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

  private progressOf(done: number): NonNullable<StudioSnapshot['progress']> {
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
      ratePerSecond: done === 0 ? null : RATE_PER_SECOND,
      etaSeconds: done === 0 ? null : Math.ceil(left / RATE_PER_SECOND),
      byRender: [...byRender].map(([render, part]) => ({ render, ...part })),
      byCategory: [...byCategory].map(([category, part]) => ({ category, ...part })),
    }
  }

  private rendered(done: number, at: string): void {
    const spec = this.run
    if (spec === null) return
    const before = this.snapshotValue.progress?.done ?? 0
    const newly = spec.jobs.slice(before, done)
    const failures = newly.filter((job) => job.failure !== null)
    for (const job of failures)
      this.line(at, 'warn', 'agent', `${job.key}: ${job.failure?.code ?? 'error'}: ${job.failure?.message ?? ''}`)
    if (newly.length > 0) this.line(at, 'debug', 'agent', `Rendered ${done} of ${spec.jobs.length}.`)
    const recent = [
      ...newly
        .filter((job) => job.failure === null)
        .slice(-RECENT)
        .reverse()
        .map((job) => ({ key: job.key, sessionId: spec.sessionId, file: `renders/${job.path}`, at })),
      ...this.snapshotValue.recent,
    ].slice(0, RECENT)
    const groups = new Map<string, { count: number; items: { key: string; message: string }[] }>()
    for (const job of spec.jobs.slice(0, done)) {
      if (job.failure === null) continue
      const group = groups.get(job.failure.code) ?? { count: 0, items: [] }
      group.count += 1
      if (group.items.length < ERROR_ITEMS) group.items.push({ key: job.key, message: job.failure.message })
      groups.set(job.failure.code, group)
    }
    const errors = [...groups]
      .map(([code, group]) => ({ code, ...group }))
      .sort((a, b) => b.count - a.count || (a.code < b.code ? -1 : 1))
    this.snapshotValue = { ...this.snapshotValue, progress: this.progressOf(done), recent, errors }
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
