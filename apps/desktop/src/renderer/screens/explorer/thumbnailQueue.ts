// The thumbnails the explorer asks of the engine (`thumbnails.ensure`), before it shows their
// mas-asset://thumbnail/ address: only those of the cells in the page (each part of the screen
// says which it shows: the grid, a section of the gallery, the sheet, the history), each asked
// once, a few at a time. A cell that leaves the page before its turn is not asked; one asked
// already keeps its answer until the library changes (`forget`), or, when the request failed,
// until the engine is back (`retryFailed`). No React here: the hook in useThumbnails.ts watches it.

export interface ThumbnailRef {
  readonly collectionId: string
  /** SHA-256 of the image: the name of its thumbnail. */
  readonly sha256: string
}

/** What the engine answered, or `failed` when the request itself failed. */
export type ThumbnailAnswer = 'ready' | 'missing-source' | 'stale' | 'failed'
/** `pending`: waiting for its turn or asked; undefined: never wanted. */
export type ThumbnailState = 'pending' | ThumbnailAnswer

export type EnsureThumbnail = (ref: ThumbnailRef) => Promise<ThumbnailAnswer>

/** Requests at the same time: enough to fill a screen quickly, few enough for the engine. */
export const THUMBNAIL_CONCURRENCY = 6

export function thumbnailKey(ref: ThumbnailRef): string {
  return `${ref.collectionId}/${ref.sha256}`
}

export class ThumbnailQueue {
  private readonly ensure: EnsureThumbnail
  private readonly concurrency: number
  private readonly answers = new Map<string, ThumbnailAnswer>()
  private readonly refs = new Map<string, ThumbnailRef>()
  /** Waiting for their turn, in the order they were wanted. */
  private readonly queued = new Set<string>()
  private readonly inFlight = new Set<string>()
  private readonly wanted = new Map<string, ReadonlySet<string>>()
  private readonly listeners = new Set<() => void>()
  /** Changes at every answer: the snapshot React compares. */
  private revision = 0
  /** The request of each key in flight: an answer to a request a `forget` dropped is not kept. */
  private readonly tokens = new Map<string, number>()
  private nextToken = 0

  constructor(ensure: EnsureThumbnail, concurrency: number = THUMBNAIL_CONCURRENCY) {
    this.ensure = ensure
    this.concurrency = Math.max(1, concurrency)
  }

  /** What one part of the screen shows now (it replaces what that part showed before). */
  want(consumer: string, refs: readonly ThumbnailRef[]): void {
    const keys = new Set<string>()
    for (const ref of refs) {
      const key = thumbnailKey(ref)
      keys.add(key)
      this.refs.set(key, ref)
    }
    this.wanted.set(consumer, keys)
    for (const key of keys) {
      if (!this.answers.has(key) && !this.inFlight.has(key)) this.queued.add(key)
    }
    this.dropUnwanted()
    this.pump()
  }

  /** The part is gone: what only it wanted is not asked. */
  release(consumer: string): void {
    if (!this.wanted.delete(consumer)) return
    this.dropUnwanted()
  }

  stateOf(ref: ThumbnailRef): ThumbnailState | undefined {
    const key = thumbnailKey(ref)
    const answer = this.answers.get(key)
    if (answer !== undefined) return answer
    return this.queued.has(key) || this.inFlight.has(key) ? 'pending' : undefined
  }

  /** The library changed: the answers about these collections (all when none is given) are dropped and asked again. */
  forget(collectionIds: readonly string[] = []): void {
    const affected = (key: string): boolean => {
      if (collectionIds.length === 0) return true
      const ref = this.refs.get(key)
      return ref !== undefined && collectionIds.includes(ref.collectionId)
    }
    let changed = false
    for (const key of [...this.answers.keys()]) {
      if (!affected(key)) continue
      this.answers.delete(key)
      changed = true
    }
    for (const key of [...this.inFlight]) {
      if (!affected(key)) continue
      this.inFlight.delete(key)
      this.tokens.delete(key)
    }
    this.queueWanted()
    if (changed) this.notify()
    this.pump()
  }

  /**
   * The engine is back (after a crash, a restart): the requests that failed while it was away are
   * asked again, now for the cells shown, later for the others. A true absence (`missing-source`,
   * `stale`) is kept.
   */
  retryFailed(): void {
    let changed = false
    for (const [key, answer] of [...this.answers]) {
      if (answer !== 'failed') continue
      this.answers.delete(key)
      changed = true
    }
    if (!changed) return
    this.queueWanted()
    this.notify()
    this.pump()
  }

  /** Requests asked and not answered yet (for the tests and the measures). */
  get pendingCount(): number {
    return this.queued.size + this.inFlight.size
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  readonly getRevision = (): number => this.revision

  private isWanted(key: string): boolean {
    for (const keys of this.wanted.values()) if (keys.has(key)) return true
    return false
  }

  /** Every cell shown that has no answer and is not asked waits for its turn. */
  private queueWanted(): void {
    for (const keys of this.wanted.values()) {
      for (const key of keys) if (!this.answers.has(key) && !this.inFlight.has(key)) this.queued.add(key)
    }
  }

  private dropUnwanted(): void {
    for (const key of [...this.queued]) if (!this.isWanted(key)) this.queued.delete(key)
  }

  private pump(): void {
    while (this.inFlight.size < this.concurrency && this.queued.size > 0) {
      const next = this.queued.values().next()
      if (next.done === true) return
      const key = next.value
      this.queued.delete(key)
      const ref = this.refs.get(key)
      if (ref === undefined) continue
      this.inFlight.add(key)
      this.nextToken += 1
      const token = this.nextToken
      this.tokens.set(key, token)
      void this.ensure(ref)
        .catch((): ThumbnailAnswer => 'failed')
        .then((answer) => {
          if (this.tokens.get(key) !== token) return
          this.tokens.delete(key)
          this.inFlight.delete(key)
          this.answers.set(key, answer)
          this.notify()
          this.pump()
        })
    }
  }

  private notify(): void {
    this.revision += 1
    for (const listener of [...this.listeners]) listener()
  }
}

/** Runs a callback once, later (the next animation frame in the window). */
export type Schedule = (run: () => void) => void

/** The next animation frame when there is one, else the next task. */
export const nextFrame: Schedule = (run) => {
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => run())
  else setTimeout(run, 0)
}

/**
 * A subscription whose listener is called at most once per `schedule` (an animation frame), however
 * many answers arrived meanwhile: six thumbnails answered in one frame draw the grid once, not six
 * times (D-90, wave 11). A listener removed before its turn is not called.
 */
export function batchedSubscribe(
  subscribe: (listener: () => void) => () => void,
  schedule: Schedule = nextFrame,
): (listener: () => void) => () => void {
  return (listener) => {
    let active = true
    let scheduled = false
    const unsubscribe = subscribe(() => {
      if (scheduled) return
      scheduled = true
      schedule(() => {
        scheduled = false
        if (active) listener()
      })
    })
    return () => {
      active = false
      unsubscribe()
    }
  }
}
