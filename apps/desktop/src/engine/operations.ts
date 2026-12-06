// Long operations of the engine (wave 07, section 6.3, D-76): each one has an id, sends a full
// snapshot at every change (`operation.updated`), can be cancelled while it may still stop, and
// runs alone on its collection. Never two game sessions at once: an operation that runs the game
// waits in `queued` for the single game slot. Progress-only changes are throttled; a change of
// stage or state is sent at once.
import { randomUUID } from 'node:crypto'
import {
  OperationSnapshotSchema,
  type IpcError,
  type OperationKind,
  type OperationProgress,
  type OperationSnapshot,
  type OperationStage,
  type OperationState,
} from '@mas/contracts/ipc'
import { z } from 'zod'
import { EngineError, ipcErrorOf } from './errors.ts'

/** The result of a succeeded operation of kind K (the `mas … --json` output it matches). */
export type OperationResult<K extends OperationKind> = NonNullable<Extract<OperationSnapshot, { kind: K }>['result']>

/** What a running operation reports through. */
export interface OperationContext {
  readonly id: string
  /** Aborted by `operations.cancel` or by the shutdown of the engine. */
  readonly signal: AbortSignal
  /** A new stage is sent at once; the same stage only updates the progress (throttled). */
  stage(stage: OperationStage, progress?: OperationProgress | null): void
  progress(progress: OperationProgress | null): void
  /** From now on the operation finishes what it started: `operations.cancel` answers false. */
  commit(): void
}

export interface OperationSpec<K extends OperationKind> {
  readonly kind: K
  /** The collection worked on; null for the library or the data folder. */
  readonly collectionId: string | null
  /** Runs a game session: waits for the single game slot first, in stage `queued`. */
  readonly game: boolean
  /** The stage it starts in, once it may run. */
  readonly stage: OperationStage
  /** False for a short journaled transaction: once started it is finished, never cut. */
  readonly cancellable: boolean
  run(context: OperationContext): Promise<OperationResult<K>>
  /** Called once the operation ended, whatever its state (library.changed…). */
  readonly onFinished?: ((snapshot: OperationSnapshot) => void) | undefined
}

export interface OperationManagerOptions {
  /** Receives every snapshot, already valid against OperationSnapshotSchema. */
  readonly onUpdate: (snapshot: OperationSnapshot) => void
  readonly now?: () => Date
  /** Minimum time between two progress-only snapshots of one operation. Default 100 ms. */
  readonly progressIntervalMs?: number
  readonly log?: (message: string, detail?: unknown) => void
}

/** Finished operations kept for `operations.list`, the oldest dropped first. */
const KEPT_FINISHED = 50

/** Operations that read or write the store of versions: never while the cache is cleaned. */
const USES_CACHE: ReadonlySet<OperationKind> = new Set<OperationKind>([
  'generate',
  'preview',
  'regenerate',
  'install',
  'scan',
  'compare',
])

/** Comparisons of assets (wave U4 scan, wave U7 compare): one at a time. */
const COMPARES_VERSIONS: ReadonlySet<OperationKind> = new Set<OperationKind>(['scan', 'compare'])

interface Mutable {
  id: string
  kind: OperationKind
  collectionId: string | null
  state: OperationState
  stage: OperationStage
  progress: OperationProgress | null
  startedAt: string
  updatedAt: string
  finishedAt: string | null
  error: IpcError | null
  result: unknown
}

interface OperationRecord {
  readonly snapshot: Mutable
  readonly controller: AbortController
  readonly cancellable: boolean
  readonly game: boolean
  abortReason: 'cancel' | 'shutdown' | null
  committed: boolean
  lastEmit: number
  timer: ReturnType<typeof setTimeout> | null
  done: Promise<void>
}

interface GameWaiter {
  readonly id: string
  readonly resolve: () => void
  readonly reject: (reason: unknown) => void
}

/** The reason of an aborted signal as an Error (the manager always aborts with an EngineError). */
function abortReason(signal: AbortSignal): Error {
  const reason: unknown = signal.reason
  return reason instanceof Error ? reason : new EngineError('cancelled', 'the operation was stopped')
}

const INTERRUPTED: IpcError = {
  code: 'interrupted',
  message: 'the engine stopped during the operation: run it again to resume where it stopped',
}

export class OperationManager {
  readonly #options: OperationManagerOptions
  readonly #now: () => Date
  readonly #interval: number
  readonly #records = new Map<string, OperationRecord>()
  /** Collections held by a short command that is not an operation (a rename), with what holds them. */
  readonly #holds = new Map<string, string>()
  #gameHolder: string | null = null
  readonly #gameQueue: GameWaiter[] = []
  #closed = false

  constructor(options: OperationManagerOptions) {
    this.#options = options
    this.#now = options.now ?? (() => new Date())
    this.#interval = options.progressIntervalMs ?? 100
  }

  /** Every operation known, running ones and the last finished ones, in start order. */
  list(): OperationSnapshot[] {
    return [...this.#records.values()].map((record) => this.#copy(record.snapshot))
  }

  /** Operations still running (queued included). */
  running(): OperationSnapshot[] {
    return this.list().filter((snapshot) => snapshot.state === 'running')
  }

  /** True when an operation runs on that collection, or a command holds it (hold). */
  isBusy(collectionId: string): boolean {
    return (
      this.#holds.has(collectionId) || this.#active().some((record) => record.snapshot.collectionId === collectionId)
    )
  }

  /**
   * Holds a collection for a short command that is not an operation (a rename moves its folder,
   * D-139): until the release, every operation on it is refused (`busy`), an export included, and so
   * is a verification of the whole library. Throws `busy` when it is held already. The release is
   * idempotent.
   */
  hold(collectionId: string, what: string): () => void {
    const holder = this.#holds.get(collectionId)
    if (holder !== undefined) {
      throw new EngineError('busy', `the collection "${collectionId}" is busy (${holder}): wait for it to end`)
    }
    this.#holds.set(collectionId, what)
    let released = false
    return () => {
      if (released) return
      released = true
      this.#holds.delete(collectionId)
    }
  }

  /** What holds the collection (hold), or undefined. */
  heldBy(collectionId: string): string | undefined {
    return this.#holds.get(collectionId)
  }

  /** True when a command holds any collection (hold). */
  holdsAny(): boolean {
    return this.#holds.size > 0
  }

  /** Starts an operation; throws `busy` when it conflicts with one that runs. */
  start<K extends OperationKind>(spec: OperationSpec<K>): OperationSnapshot {
    if (this.#closed) throw new EngineError('engine-unavailable', 'the engine is stopping: no new operation starts')
    this.#assertFree(spec)
    const at = this.#now().toISOString()
    const record: OperationRecord = {
      snapshot: {
        id: `op-${randomUUID()}`,
        kind: spec.kind,
        collectionId: spec.collectionId,
        state: 'running',
        stage: spec.game ? 'queued' : spec.stage,
        progress: null,
        startedAt: at,
        updatedAt: at,
        finishedAt: null,
        error: null,
        result: null,
      },
      controller: new AbortController(),
      cancellable: spec.cancellable,
      game: spec.game,
      abortReason: null,
      committed: false,
      lastEmit: 0,
      timer: null,
      done: Promise.resolve(),
    }
    this.#records.set(record.snapshot.id, record)
    this.#emit(record)
    record.done = this.#run(record, spec)
    return this.#copy(record.snapshot)
  }

  /** Cancels an operation; false when it ended already or can no longer stop. */
  cancel(operationId: string): boolean {
    const record = this.#records.get(operationId)
    if (record === undefined) throw new EngineError('not-found', `no operation ${operationId}`)
    if (record.snapshot.state !== 'running' || !record.cancellable || record.committed) return false
    if (record.controller.signal.aborted) return true
    record.abortReason = 'cancel'
    record.controller.abort(new EngineError('cancelled', 'cancelled by the user'))
    this.#setStage(record, 'stopping', null)
    return true
  }

  /**
   * Stops every operation (game sessions closed cleanly, previews left resumable) and waits for
   * them, at most `graceMs`. An operation that may not be cut (a journaled transaction) finishes.
   * New operations are refused from now on. True when every operation ended in time.
   */
  async shutdown(graceMs: number): Promise<boolean> {
    this.#closed = true
    const active = this.#active()
    for (const record of active) {
      if (record.cancellable && !record.committed && !record.controller.signal.aborted) {
        record.abortReason = 'shutdown'
        record.controller.abort(new EngineError('interrupted', 'the engine is stopping'))
        this.#setStage(record, 'stopping', null)
      }
    }
    if (active.length === 0) return true
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), graceMs)
    })
    try {
      return await Promise.race([Promise.allSettled(active.map((record) => record.done)).then(() => true), timeout])
    } finally {
      clearTimeout(timer)
    }
  }

  // -------------------------------------------------------------------------------------------

  #active(): OperationRecord[] {
    return [...this.#records.values()].filter((record) => record.snapshot.state === 'running')
  }

  #assertFree(spec: { readonly kind: OperationKind; readonly collectionId: string | null }): void {
    const active = this.#active().map((record) => record.snapshot)
    const busy = (message: string): never => {
      throw new EngineError('busy', message)
    }
    // A held collection (a rename moving its folder) refuses everything, an export included.
    const holder = spec.collectionId === null ? undefined : this.#holds.get(spec.collectionId)
    if (holder !== undefined) {
      busy(`the collection "${String(spec.collectionId)}" is busy (${holder}): start once it ends`)
    }
    if (spec.kind === 'verify' && spec.collectionId === null && this.#holds.size > 0) {
      busy('a collection is being renamed: the library is verified once the rename ends')
    }
    // An export reads the latest integrated revision only (wave 09): it runs beside the other
    // operations, a generation or a verification included, and refuses only a second export of the
    // same collection. A change of the index while it reads makes it fail (source-changed).
    if (spec.kind === 'export') {
      if (active.some((item) => item.kind === 'export' && item.collectionId === spec.collectionId)) {
        busy(`an export of the collection "${String(spec.collectionId)}" already runs: wait for it or cancel it`)
      }
      return
    }
    if (COMPARES_VERSIONS.has(spec.kind) && active.some((item) => COMPARES_VERSIONS.has(item.kind))) {
      busy('versions are already being compared: wait for that comparison to end or cancel it')
    }
    const others = active.filter((item) => item.kind !== 'export')
    if (spec.collectionId !== null) {
      const same = others.find((item) => item.collectionId === spec.collectionId)
      if (same !== undefined) {
        busy(
          `an operation (${same.kind}) already runs on the collection "${spec.collectionId}": wait for it or cancel it`,
        )
      }
      if (others.some((item) => item.kind === 'verify' && item.collectionId === null)) {
        busy('the library is being verified: wait for the verification to end')
      }
    }
    if (
      spec.kind === 'verify' &&
      spec.collectionId === null &&
      others.some((item) => item.collectionId !== null || item.kind === 'verify')
    ) {
      busy('operations run on collections: the library is verified once they end')
    }
    if (
      spec.kind === 'cache-clean' &&
      active.some((item) => USES_CACHE.has(item.kind) || item.kind === 'cache-clean')
    ) {
      busy('a game session or a cleaning runs: the cache is cleaned once it ends')
    }
    if (USES_CACHE.has(spec.kind) && active.some((item) => item.kind === 'cache-clean')) {
      busy('the cache is being cleaned: start once the cleaning ends')
    }
  }

  async #run<K extends OperationKind>(record: OperationRecord, spec: OperationSpec<K>): Promise<void> {
    const { snapshot, controller } = record
    const context: OperationContext = {
      id: snapshot.id,
      signal: controller.signal,
      stage: (stage, progress) => {
        if (snapshot.state === 'running') this.#setStage(record, stage, progress)
      },
      progress: (progress) => {
        if (snapshot.state === 'running') this.#setProgress(record, progress)
      },
      commit: () => {
        record.committed = true
      },
    }
    let holdsGame = false
    try {
      if (spec.game) {
        await this.#acquireGame(record)
        holdsGame = true
      }
      controller.signal.throwIfAborted()
      this.#setStage(record, spec.stage, null)
      const result = await spec.run(context)
      this.#finish(record, 'succeeded', null, result)
    } catch (error) {
      if (controller.signal.aborted) {
        if (record.abortReason === 'shutdown') this.#finish(record, 'interrupted', INTERRUPTED, null)
        else this.#finish(record, 'cancelled', null, null)
      } else {
        this.#finish(record, 'failed', ipcErrorOf(error), null)
      }
    } finally {
      if (holdsGame) this.#releaseGame(snapshot.id)
      try {
        spec.onFinished?.(this.#copy(snapshot))
      } catch (error) {
        this.#options.log?.(`after operation ${snapshot.id}`, error)
      }
      this.#prune()
    }
  }

  #acquireGame(record: OperationRecord): Promise<void> {
    if (this.#gameHolder === null) {
      this.#gameHolder = record.snapshot.id
      return Promise.resolve()
    }
    return new Promise<void>((resolve, reject) => {
      const waiter: GameWaiter = { id: record.snapshot.id, resolve, reject }
      this.#gameQueue.push(waiter)
      record.controller.signal.addEventListener(
        'abort',
        () => {
          const at = this.#gameQueue.indexOf(waiter)
          if (at >= 0) this.#gameQueue.splice(at, 1)
          reject(abortReason(record.controller.signal))
        },
        { once: true },
      )
    })
  }

  #releaseGame(id: string): void {
    if (this.#gameHolder !== id) return
    this.#gameHolder = null
    const next = this.#gameQueue.shift()
    if (next !== undefined) {
      this.#gameHolder = next.id
      next.resolve()
    }
  }

  #setStage(record: OperationRecord, stage: OperationStage, progress: OperationProgress | null | undefined): void {
    if (record.snapshot.stage === stage && progress !== undefined) {
      this.#setProgress(record, progress)
      return
    }
    if (record.snapshot.stage === stage) return
    record.snapshot.stage = stage
    record.snapshot.progress = progress ?? null
    record.snapshot.updatedAt = this.#now().toISOString()
    this.#emit(record)
  }

  #setProgress(record: OperationRecord, progress: OperationProgress | null): void {
    record.snapshot.progress = progress
    record.snapshot.updatedAt = this.#now().toISOString()
    const elapsed = Date.now() - record.lastEmit
    if (elapsed >= this.#interval) {
      this.#emit(record)
      return
    }
    if (record.timer === null) {
      record.timer = setTimeout(() => {
        record.timer = null
        if (record.snapshot.state === 'running') this.#emit(record)
      }, this.#interval - elapsed)
      record.timer.unref?.()
    }
  }

  #finish(record: OperationRecord, state: OperationState, error: IpcError | null, result: unknown): void {
    const { snapshot } = record
    const at = this.#now().toISOString()
    snapshot.state = state
    snapshot.error = error
    snapshot.result = state === 'succeeded' ? result : null
    snapshot.finishedAt = at
    snapshot.updatedAt = at
    if (state === 'succeeded' && snapshot.progress !== null && snapshot.progress.total !== null) {
      snapshot.progress = { ...snapshot.progress, done: snapshot.progress.total }
    }
    this.#emit(record)
  }

  #emit(record: OperationRecord): void {
    if (record.timer !== null) {
      clearTimeout(record.timer)
      record.timer = null
    }
    record.lastEmit = Date.now()
    const { snapshot } = record
    let parsed = OperationSnapshotSchema.safeParse(snapshot)
    if (!parsed.success && snapshot.state === 'succeeded') {
      // A result that does not match its schema is a defect of the engine: the operation fails.
      snapshot.state = 'failed'
      snapshot.result = null
      snapshot.error = {
        code: 'invalid-result',
        message: `the result of the ${snapshot.kind} operation does not match its schema`,
        detail: z.prettifyError(parsed.error).slice(0, 8000),
      }
      parsed = OperationSnapshotSchema.safeParse(snapshot)
    }
    if (!parsed.success) {
      this.#options.log?.(`invalid snapshot of operation ${snapshot.id}`, z.prettifyError(parsed.error))
      return
    }
    this.#options.onUpdate(parsed.data)
  }

  #copy(snapshot: Mutable): OperationSnapshot {
    return structuredClone(snapshot) as OperationSnapshot
  }

  #prune(): void {
    const finished = [...this.#records.values()].filter((record) => record.snapshot.state !== 'running')
    for (const record of finished.slice(0, Math.max(0, finished.length - KEPT_FINISHED))) {
      this.#records.delete(record.snapshot.id)
    }
  }
}
