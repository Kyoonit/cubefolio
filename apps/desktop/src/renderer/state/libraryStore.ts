// The library folder (`library.status`): ready, missing (disconnected drive), not initialized,
// unreadable; and the journals the engine replayed or undid (`library.recovered`).
import { type IpcError, type IpcEventPayload, type LibraryStatus } from '@mas/contracts/ipc'
import { type IpcOutcome } from '../ipc/ipcClient.ts'
import {
  createStore,
  failed,
  idle,
  isoNow,
  latestOnly,
  loaded,
  loading,
  request,
  type Loadable,
  type ReadableStore,
  type StoreContext,
} from './store.ts'

export type RecoveryEvent = IpcEventPayload<'library.recovered'>

export interface RecoveryNotice extends RecoveryEvent {
  /** Unique in the window's session. */
  readonly id: string
  readonly receivedAt: string
}

export type LibraryAction = 'init' | 'set-folder' | 'choose-folder'

export interface LibraryStoreState {
  readonly status: Loadable<LibraryStatus>
  /** The action on its way, if any. */
  readonly pending: LibraryAction | null
  readonly actionError: IpcError | null
  /** Newest first, at most RECOVERY_LIMIT. */
  readonly recoveries: readonly RecoveryNotice[]
}

export const RECOVERY_LIMIT = 20

export interface LibraryStore extends ReadableStore<LibraryStoreState> {
  load(): Promise<void>
  /** Creates the library at the current folder (created if missing), on the user's request. */
  init(): Promise<IpcOutcome<LibraryStatus>>
  /** Asks the system dialog for a folder; null when the user cancelled. */
  chooseFolder(): Promise<IpcOutcome<string | null>>
  /** Moves the library setting to `path`, after the confirmation dialog (the old folder is left as it is). */
  setFolderConfirmed(path: string): Promise<IpcOutcome<LibraryStatus>>
  dismissRecovery(id: string): void
  dispose(): void
}

export function createLibraryStore(context: StoreContext): LibraryStore {
  const store = createStore<LibraryStoreState>({ status: idle(), pending: null, actionError: null, recoveries: [] })
  const begin = latestOnly()
  let sequence = 0

  async function load(): Promise<void> {
    const isLatest = begin()
    store.setState((state) => ({ ...state, status: loading(state.status) }))
    const outcome = await request(context, 'library.status', {})
    if (!isLatest()) return
    store.setState((state) => ({
      ...state,
      status: outcome.ok ? loaded(outcome.value) : failed(state.status, outcome.error),
    }))
  }

  async function act<T>(
    action: LibraryAction,
    run: () => Promise<IpcOutcome<T>>,
    status?: (value: T) => LibraryStatus,
  ) {
    store.setState((state) => ({ ...state, pending: action, actionError: null }))
    const outcome = await run()
    if (outcome.ok && status !== undefined) begin() // newer than any read on its way
    store.setState((state) => ({
      ...state,
      pending: null,
      actionError: outcome.ok ? null : outcome.error,
      status: outcome.ok && status !== undefined ? loaded(status(outcome.value)) : state.status,
    }))
    return outcome
  }

  const offChanged = context.client.on('library.changed', () => {
    if (store.getState().status.status !== 'idle') void load()
  })
  const offRecovered = context.client.on('library.recovered', (event) => {
    if (event.action === 'none') return
    sequence += 1
    const notice: RecoveryNotice = { ...event, id: `recovery-${sequence}`, receivedAt: isoNow(context) }
    store.setState((state) => ({ ...state, recoveries: [notice, ...state.recoveries].slice(0, RECOVERY_LIMIT) }))
  })

  return {
    getState: store.getState,
    subscribe: store.subscribe,
    load,
    init: () =>
      act(
        'init',
        () => request(context, 'library.init', {}),
        (status) => status,
      ),
    async chooseFolder() {
      const outcome = await act('choose-folder', () => request(context, 'dialog.chooseFolder', { purpose: 'library' }))
      return outcome.ok ? { ok: true, value: outcome.value.path } : outcome
    },
    setFolderConfirmed: (path) =>
      act(
        'set-folder',
        () => request(context, 'library.setFolder', { path, confirm: true }),
        (status) => status,
      ),
    dismissRecovery(id) {
      store.setState((state) => ({ ...state, recoveries: state.recoveries.filter((notice) => notice.id !== id) }))
    },
    dispose() {
      offChanged()
      offRecovered()
    },
  }
}

// ---- selectors

export function selectLibraryState(state: LibraryStoreState): LibraryStatus['state'] | null {
  return state.status.data?.state ?? null
}

export function isLibraryReady(state: LibraryStoreState): boolean {
  return state.status.data?.state === 'ready'
}
