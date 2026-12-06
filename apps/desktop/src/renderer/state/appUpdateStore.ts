// The update of the application itself (wave 10, section 6.5): the state the main process keeps
// (`appUpdate.status`), followed through `appUpdate.state`, and the actions the window asks for
// (check, download, install now or when the application closes; since wave U2, open the release
// page, a link of the notes or the installer's log, and dismiss a failed installation). The window
// never decides anything: an installation refused while a long operation runs comes back as
// `refused`, and the main process proposes it again by itself (`proposeInstall`). It never holds an
// address either: it names what to open (UpdateOpenRequest) and the main process opens it.
import {
  type IpcError,
  type UpdateBusy,
  type UpdateInstallResult,
  type UpdateOpenRequest,
  type UpdateState,
} from '@mas/contracts/ipc'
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

export type AppUpdateAction = 'check' | 'download' | 'install-now' | 'install-on-quit' | 'open' | 'dismiss-failure'

export interface AppUpdateStoreState {
  readonly state: Loadable<UpdateState>
  /** The action sent and not yet answered. */
  readonly pending: AppUpdateAction | null
  /** The last action that failed to reach the main process. */
  readonly actionError: IpcError | null
  /** What kept the last installation from starting; cleared once it is proposed again or done. */
  readonly refusal: UpdateBusy | null
  /** The last thing asked to open that the main process could not open (gone, or unknown). */
  readonly notOpened: UpdateOpenRequest['target'] | null
}

export interface AppUpdateStore extends ReadableStore<AppUpdateStoreState> {
  load(): Promise<void>
  check(): Promise<void>
  download(): Promise<void>
  install(when: 'now' | 'on-quit'): Promise<UpdateInstallResult | null>
  /** Opens the release page, a link of the notes or the installer's log; true when it was opened. */
  open(request: UpdateOpenRequest): Promise<boolean>
  /** The user read the failed installation: it goes. */
  dismissFailure(): Promise<void>
  dispose(): void
}

export function createAppUpdateStore(context: StoreContext): AppUpdateStore {
  const store = createStore<AppUpdateStoreState>({
    state: idle(),
    pending: null,
    actionError: null,
    refusal: null,
    notOpened: null,
  })
  const begin = latestOnly()

  /** The state reported by an event or an answer; the refusal goes when its reason is gone. */
  const take = (next: UpdateState): void =>
    store.setState((current) => ({
      ...current,
      state: loaded(next),
      refusal: next.phase !== 'downloaded' || next.proposeInstall ? null : current.refusal,
    }))

  async function act(
    action: AppUpdateAction,
    command: 'appUpdate.check' | 'appUpdate.download' | 'appUpdate.dismissFailure',
  ): Promise<void> {
    store.setState((current) => ({ ...current, pending: action, actionError: null }))
    const outcome = await request(context, command, {})
    if (outcome.ok) take(outcome.value)
    store.setState((current) => ({ ...current, pending: null, actionError: outcome.ok ? null : outcome.error }))
  }

  const off = context.client.on('appUpdate.state', take)

  return {
    getState: store.getState,
    subscribe: store.subscribe,
    async load() {
      const isLatest = begin()
      store.setState((current) => ({ ...current, state: loading(current.state) }))
      const outcome = await request(context, 'appUpdate.status', {})
      if (!isLatest()) return
      if (outcome.ok) take(outcome.value)
      else store.setState((current) => ({ ...current, state: failed(current.state, outcome.error) }))
    },
    check: () => act('check', 'appUpdate.check'),
    download: () => act('download', 'appUpdate.download'),
    async install(when) {
      const action = when === 'now' ? 'install-now' : 'install-on-quit'
      store.setState((current) => ({ ...current, pending: action, actionError: null }))
      const outcome = await request(context, 'appUpdate.install', { when })
      if (!outcome.ok) {
        store.setState((current) => ({ ...current, pending: null, actionError: outcome.error }))
        return null
      }
      const { state, refused } = outcome.value
      take(state)
      store.setState((current) => ({ ...current, pending: null, refusal: refused }))
      return outcome.value
    },
    async open(target) {
      store.setState((current) => ({ ...current, pending: 'open', actionError: null, notOpened: null }))
      const outcome = await request(context, 'appUpdate.open', target)
      const opened = outcome.ok && outcome.value.opened
      store.setState((current) => ({
        ...current,
        pending: null,
        actionError: outcome.ok ? null : outcome.error,
        notOpened: outcome.ok && !opened ? target.target : null,
      }))
      return opened
    },
    dismissFailure: () => act('dismiss-failure', 'appUpdate.dismissFailure'),
    dispose: off,
  }
}
