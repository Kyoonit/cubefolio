// What the main process says of the application (`app.info`): version, platform, language of
// Windows. Read once at start; Settings shows it under About.
import { type AppInfo } from '@mas/contracts/ipc'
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

export interface AppInfoStore extends ReadableStore<Loadable<AppInfo>> {
  load(): Promise<void>
}

export function createAppInfoStore(context: StoreContext): AppInfoStore {
  const store = createStore<Loadable<AppInfo>>(idle())
  const begin = latestOnly()
  return {
    getState: store.getState,
    subscribe: store.subscribe,
    async load() {
      const isLatest = begin()
      store.setState(loading)
      const outcome = await request(context, 'app.info', {})
      if (!isLatest()) return
      store.setState((state) => (outcome.ok ? loaded(outcome.value) : failed(state, outcome.error)))
    },
  }
}
