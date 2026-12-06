// The collections of the library: the list (`collections.list`), the detail of each one opened
// (`collections.get`), and the changes that do not start an operation (create, rename, duplicate,
// delete).
// Both are read again when the engine says the library changed (`library.changed`).
import { type CollectionListOutput } from '@mas/contracts'
import {
  type CollectionDetail,
  type CollectionListView,
  type CollectionStatus,
  type IpcError,
  type IpcPayload,
  type IpcResult,
} from '@mas/contracts/ipc'
import { type IpcOutcome } from '../ipc/ipcClient.ts'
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

export type CollectionListing = CollectionListOutput['collections'][number]
export type CollectionFacts = CollectionListView['facts'][number]

/** One line of the list: what library.json and collection.json say, and what the window shows. */
export interface CollectionRow {
  readonly id: string
  readonly collection: CollectionListing
  /** null if the engine gave no facts for it (never expected: one per collection, same order). */
  readonly facts: CollectionFacts | null
}

export type CollectionChange = 'create' | 'rename' | 'duplicate' | 'delete'

export interface CollectionsStoreState {
  readonly list: Loadable<CollectionListView>
  /** Built from `list` when it is read, in its order. */
  readonly rows: readonly CollectionRow[]
  /** Keyed by collection id; only the collections opened by a screen. */
  readonly details: Readonly<Record<string, Loadable<CollectionDetail>>>
  /** The change on its way, if any, and the error of the last one. */
  readonly pending: CollectionChange | null
  readonly changeError: IpcError | null
}

export interface CollectionsStore extends ReadableStore<CollectionsStoreState> {
  loadList(): Promise<void>
  loadDetail(id: string): Promise<void>
  /** Drops a detail a screen no longer shows: it is no longer read again on changes. */
  forgetDetail(id: string): void
  create(input: IpcPayload<'collections.create'>): Promise<IpcOutcome<IpcResult<'collections.create'>>>
  rename(id: string, name: string): Promise<IpcOutcome<IpcResult<'collections.rename'>>>
  duplicate(id: string, name: string, newId?: string): Promise<IpcOutcome<IpcResult<'collections.duplicate'>>>
  /**
   * D-243: sends confirm: true, so only from the confirmation dialog. Once deleted, its detail is
   * forgotten (a read of it would only find it gone) and the list is read again.
   */
  delete(id: string): Promise<IpcOutcome<IpcResult<'collections.delete'>>>
  dispose(): void
}

export function buildRows(view: CollectionListView): CollectionRow[] {
  const facts = new Map(view.facts.map((item) => [item.id, item]))
  return view.listing.collections.map((collection) => ({
    id: collection.id,
    collection,
    facts: facts.get(collection.id) ?? null,
  }))
}

export function createCollectionsStore(context: StoreContext): CollectionsStore {
  const store = createStore<CollectionsStoreState>({
    list: idle(),
    rows: [],
    details: {},
    pending: null,
    changeError: null,
  })
  const beginList = latestOnly()
  const beginDetail = new Map<string, () => () => boolean>()

  async function loadList(): Promise<void> {
    const isLatest = beginList()
    store.setState((state) => ({ ...state, list: loading(state.list) }))
    const outcome = await request(context, 'collections.list', {})
    if (!isLatest()) return
    store.setState((state) =>
      outcome.ok
        ? { ...state, list: loaded(outcome.value), rows: buildRows(outcome.value) }
        : { ...state, list: failed(state.list, outcome.error) },
    )
  }

  async function loadDetail(id: string): Promise<void> {
    let begin = beginDetail.get(id)
    if (begin === undefined) {
      begin = latestOnly()
      beginDetail.set(id, begin)
    }
    const isLatest = begin()
    store.setState((state) => ({
      ...state,
      details: { ...state.details, [id]: loading(state.details[id] ?? idle()) },
    }))
    const outcome = await request(context, 'collections.get', { id })
    if (!isLatest() || !Object.hasOwn(store.getState().details, id)) return
    store.setState((state) => {
      const previous = state.details[id] ?? idle<CollectionDetail>()
      return {
        ...state,
        details: { ...state.details, [id]: outcome.ok ? loaded(outcome.value) : failed(previous, outcome.error) },
      }
    })
  }

  async function change<T>(kind: CollectionChange, run: () => Promise<IpcOutcome<T>>, touched: string[]) {
    store.setState((state) => ({ ...state, pending: kind, changeError: null }))
    const outcome = await run()
    store.setState((state) => ({ ...state, pending: null, changeError: outcome.ok ? null : outcome.error }))
    if (outcome.ok) refresh(touched)
    return outcome
  }

  /** Reads again the list and the details of `ids` (every detail when `ids` is empty). */
  function refresh(ids: readonly string[]): void {
    const state = store.getState()
    if (state.list.status !== 'idle') void loadList()
    const opened = Object.keys(state.details)
    for (const id of ids.length === 0 ? opened : opened.filter((item) => ids.includes(item))) void loadDetail(id)
  }

  function forget(id: string): void {
    beginDetail.delete(id)
    store.setState((state) => {
      if (!Object.hasOwn(state.details, id)) return state
      const details = { ...state.details }
      delete details[id]
      return { ...state, details }
    })
  }

  const offChanged = context.client.on('library.changed', ({ collectionIds }) => refresh(collectionIds))
  const offRecovered = context.client.on('library.recovered', ({ collectionId }) => refresh([collectionId]))

  return {
    getState: store.getState,
    subscribe: store.subscribe,
    loadList,
    loadDetail,
    forgetDetail: forget,
    create: (input) => change('create', () => request(context, 'collections.create', input), []),
    rename: (id, name) => change('rename', () => request(context, 'collections.rename', { id, name }), [id]),
    duplicate: (id, name, newId) =>
      change(
        'duplicate',
        () => request(context, 'collections.duplicate', newId === undefined ? { id, name } : { id, name, newId }),
        [id],
      ),
    async delete(id) {
      const outcome = await change('delete', () => request(context, 'collections.delete', { id, confirm: true }), [])
      if (outcome.ok) forget(id)
      return outcome
    },
    dispose() {
      offChanged()
      offRecovered()
    },
  }
}

// ---- selectors

export function selectRow(state: CollectionsStoreState, id: string): CollectionRow | null {
  return state.rows.find((row) => row.id === id) ?? null
}

export function selectDetail(state: CollectionsStoreState, id: string): Loadable<CollectionDetail> {
  return state.details[id] ?? idle()
}

/** How many collections of each status the list holds (for the dashboard). */
export function countByStatus(rows: readonly CollectionRow[]): Record<CollectionStatus, number> {
  const counts: Record<CollectionStatus, number> = {
    problem: 0,
    recovering: 0,
    staged: 0,
    empty: 0,
    frozen: 0,
    ready: 0,
  }
  for (const row of rows) if (row.facts !== null) counts[row.facts.status] += 1
  return counts
}
