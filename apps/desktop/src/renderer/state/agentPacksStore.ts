// The capture agents in use and the agents pack of this version (D-247): the state the main process
// keeps (`agentsPack.status`), followed through `agentsPack.state`, and the two actions the window
// asks for: install the pack offered (after a confirmation) and restart the engine on an installed
// one. The check runs with the update check of the application (appUpdate.check). The window never
// decides anything: an action refused while work runs comes back as `refused`.
import { type AgentsPackState, type IpcError, type UpdateBusy } from '@mas/contracts/ipc'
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

export type AgentPacksAction = 'install' | 'restart'

export interface AgentPacksStoreState {
  readonly state: Loadable<AgentsPackState>
  readonly pending: AgentPacksAction | null
  readonly actionError: IpcError | null
  /** What kept the last action from running; cleared by the next state. */
  readonly refusal: UpdateBusy | null
}

export interface AgentPacksStore extends ReadableStore<AgentPacksStoreState> {
  load(): Promise<void>
  install(): Promise<void>
  restartEngine(): Promise<void>
  dispose(): void
}

export function createAgentPacksStore(context: StoreContext): AgentPacksStore {
  const store = createStore<AgentPacksStoreState>({ state: idle(), pending: null, actionError: null, refusal: null })
  const begin = latestOnly()

  const take = (next: AgentsPackState): void =>
    store.setState((current) => ({
      ...current,
      state: loaded(next),
      refusal: next.phase === 'available' || next.phase === 'installed' ? current.refusal : null,
    }))

  async function act(action: AgentPacksAction): Promise<void> {
    store.setState((current) => ({ ...current, pending: action, actionError: null, refusal: null }))
    const outcome =
      action === 'install'
        ? await request(context, 'agentsPack.install', { confirm: true })
        : await request(context, 'agentsPack.restartEngine', {})
    if (outcome.ok) take(outcome.value.state)
    store.setState((current) => ({
      ...current,
      pending: null,
      actionError: outcome.ok ? null : outcome.error,
      refusal: outcome.ok ? outcome.value.refused : null,
    }))
  }

  const off = context.client.on('agentsPack.state', take)

  return {
    getState: store.getState,
    subscribe: store.subscribe,
    async load() {
      const isLatest = begin()
      store.setState((current) => ({ ...current, state: loading(current.state) }))
      const outcome = await request(context, 'agentsPack.status', {})
      if (!isLatest()) return
      if (outcome.ok) take(outcome.value)
      else store.setState((current) => ({ ...current, state: failed(current.state, outcome.error) }))
    },
    install: () => act('install'),
    restartEngine: () => act('restart'),
    dispose: off,
  }
}
