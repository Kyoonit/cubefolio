// The Rendering Studio (wave 08, section 6.4): the live state of the game client, read once with
// `studio.status` and then followed through `studio.updated` (each event carries the full
// snapshot, throttled by the engine), and the full journal of a session, read one page at a time
// with `studio.log` (the snapshot only carries its last lines). Snapshots may cross: an older one
// never replaces a newer one.
import { type StudioLogPage, type StudioSnapshot } from '@mas/contracts/ipc'
import {
  createStore,
  failed,
  idle,
  latestOnly,
  loaded,
  loading,
  request,
  type Loadable,
  type ReadableStore,
  type StoreContext,
} from './store.ts'

/** Lines per page of the full journal (the contract allows up to 500). */
export const LOG_PAGE_SIZE = 200

export interface StudioLogQuery {
  /** The session read; null: the latest one. */
  readonly sessionId: string | null
  /** 0 for the first page. */
  readonly page: number
  readonly pageSize: number
}

export interface StudioStoreState {
  readonly snapshot: Loadable<StudioSnapshot>
  /** The page of the full journal shown; idle until a screen opens it. */
  readonly log: Loadable<StudioLogPage>
  readonly logQuery: StudioLogQuery
}

export interface StudioStore extends ReadableStore<StudioStoreState> {
  /** Reads the state of the client (events keep it up to date afterwards). */
  load(): Promise<void>
  /** Reads a page of a session journal: the latest session when sessionId is null. */
  openLog(sessionId?: string | null, page?: number): Promise<void>
  goToLogPage(page: number): Promise<void>
  /** Reads again what a screen read (the engine came back). */
  refresh(): Promise<void>
  dispose(): void
}

/** The client states during which the game runs. */
const RUNNING_STATES: ReadonlySet<StudioSnapshot['state']> = new Set([
  'preparing',
  'starting',
  'ready',
  'rendering',
  'stopping',
])

function isNewer(current: StudioSnapshot | null, next: StudioSnapshot): boolean {
  return current === null || Date.parse(next.updatedAt) >= Date.parse(current.updatedAt)
}

export function createStudioStore(context: StoreContext): StudioStore {
  const store = createStore<StudioStoreState>({
    snapshot: idle(),
    log: idle(),
    logQuery: { sessionId: null, page: 0, pageSize: LOG_PAGE_SIZE },
  })
  const beginStatus = latestOnly()
  const beginLog = latestOnly()

  const take = (snapshot: StudioSnapshot): void =>
    store.setState((state) =>
      isNewer(state.snapshot.data, snapshot) ? { ...state, snapshot: loaded(snapshot) } : state,
    )

  async function load(): Promise<void> {
    const isLatest = beginStatus()
    store.setState((state) => ({ ...state, snapshot: loading(state.snapshot) }))
    const outcome = await request(context, 'studio.status', {})
    if (!isLatest()) return
    if (outcome.ok) {
      const value = outcome.value
      // A newer event arrived meanwhile: it stays, and the read is over.
      store.setState((state) =>
        isNewer(state.snapshot.data, value)
          ? { ...state, snapshot: loaded(value) }
          : { ...state, snapshot: loaded(state.snapshot.data ?? value) },
      )
    } else {
      store.setState((state) =>
        state.snapshot.status === 'loading' ? { ...state, snapshot: failed(state.snapshot, outcome.error) } : state,
      )
    }
  }

  async function readLog(query: StudioLogQuery): Promise<void> {
    const isLatest = beginLog()
    store.setState((state) => ({ ...state, logQuery: query, log: loading(state.log) }))
    const outcome = await request(context, 'studio.log', {
      sessionId: query.sessionId,
      offset: query.page * query.pageSize,
      limit: query.pageSize,
    })
    if (!isLatest()) return
    store.setState((state) => ({
      ...state,
      log: outcome.ok ? loaded(outcome.value) : failed(state.log, outcome.error),
    }))
  }

  const off = context.client.on('studio.updated', take)

  return {
    getState: store.getState,
    subscribe: store.subscribe,
    load,
    openLog(sessionId = null, page = 0) {
      const { pageSize } = store.getState().logQuery
      return readLog({ sessionId, page: Math.max(0, Math.trunc(page)), pageSize })
    },
    goToLogPage(page) {
      const { logQuery } = store.getState()
      return readLog({ ...logQuery, page: Math.max(0, Math.trunc(page)) })
    },
    async refresh() {
      const state = store.getState()
      const reads: Promise<void>[] = []
      if (state.snapshot.status !== 'idle') reads.push(load())
      if (state.log.status !== 'idle') reads.push(readLog(state.logQuery))
      await Promise.all(reads)
    },
    dispose: off,
  }
}

// ---- selectors

/** Pages of the journal read (at least 1 once read). */
export function selectLogPageCount(state: StudioStoreState): number {
  const total = state.log.data?.total ?? 0
  return Math.max(1, Math.ceil(total / state.logQuery.pageSize))
}

/** The game runs (preparing to stopping): the reminder not to touch its window is shown. */
export function selectGameRunning(state: StudioStoreState): boolean {
  const snapshot = state.snapshot.data
  return snapshot !== null && RUNNING_STATES.has(snapshot.state)
}
