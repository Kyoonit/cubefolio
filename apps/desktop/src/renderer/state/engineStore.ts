// The engine process as the main process reports it (`engine.status`): starting, ready,
// restarting, crashed, stopped. The window stays up whatever the engine does (wave 07, section 8).
import { type EngineStatus, type IpcError } from '@mas/contracts/ipc'
import { type IpcOutcome } from '../ipc/ipcClient.ts'
import { createStore, latestOnly, request, type ReadableStore, type StoreContext } from './store.ts'

export interface EngineStoreState {
  /** null until the first status is known. */
  readonly status: EngineStatus | null
  /** The last failure to read the status or to restart. */
  readonly error: IpcError | null
  /** A restart asked by the user is on its way. */
  readonly restartPending: boolean
}

export interface EngineStore extends ReadableStore<EngineStoreState> {
  load(): Promise<void>
  /** Restarts the engine after a crash, on the user's request. */
  restart(): Promise<IpcOutcome<EngineStatus>>
  dispose(): void
}

/** An older status (fewer restarts, or an earlier `since`) never replaces a newer one. */
export function isNewerStatus(current: EngineStatus | null, next: EngineStatus): boolean {
  if (current === null) return true
  if (next.restarts !== current.restarts) return next.restarts > current.restarts
  return Date.parse(next.since) >= Date.parse(current.since)
}

export function createEngineStore(context: StoreContext): EngineStore {
  const store = createStore<EngineStoreState>({ status: null, error: null, restartPending: false })
  const begin = latestOnly()

  const apply = (status: EngineStatus): void =>
    store.setState((state) => (isNewerStatus(state.status, status) ? { ...state, status, error: null } : state))

  const off = context.client.on('engine.status', apply)

  return {
    getState: store.getState,
    subscribe: store.subscribe,
    async load() {
      const isLatest = begin()
      const outcome = await request(context, 'engine.status', {})
      if (!isLatest()) return
      if (outcome.ok) apply(outcome.value)
      else store.setState((state) => ({ ...state, error: outcome.error }))
    },
    async restart() {
      store.setState((state) => ({ ...state, restartPending: true, error: null }))
      const outcome = await request(context, 'engine.restart', {})
      if (outcome.ok) apply(outcome.value)
      store.setState((state) => ({ ...state, restartPending: false, error: outcome.ok ? state.error : outcome.error }))
      return outcome
    },
    dispose: off,
  }
}

// ---- selectors

export function selectEngineState(state: EngineStoreState): EngineStatus['state'] | null {
  return state.status?.state ?? null
}

/** The engine answers commands. */
export function isEngineReady(state: EngineStoreState): boolean {
  return state.status?.state === 'ready'
}

/** The engine is down and waits for the user (crashed or stopped): offer the restart. */
export function isEngineDown(state: EngineStoreState): boolean {
  return state.status?.state === 'crashed' || state.status?.state === 'stopped'
}

/**
 * The engine just stopped under the window: it went down (`crashed`) or straight to `restarting`
 * (what the real host does), from a state where it was not already known to be down. Said once per
 * stop: `crashed` then `restarting` (or the reverse) is the same incident.
 */
export function isEngineStop(previous: EngineStatus['state'] | null, next: EngineStatus['state']): boolean {
  if (next !== 'crashed' && next !== 'restarting') return false
  return previous !== 'crashed' && previous !== 'restarting' && previous !== 'stopped'
}
