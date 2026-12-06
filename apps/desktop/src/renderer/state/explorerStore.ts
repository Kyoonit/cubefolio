// The explorer (wave 08, section 6.1): the query the screen builds (collection, text, filters,
// grouping, sort), the pages of results the virtualised grid asks for, and the card of the selected
// element. The window never holds the index: `explorer.search` answers one page at a time from the
// engine's in-memory index, and only the pages near what the grid shows are kept (MAX_CACHED_PAGES).
// Every change of the query makes the answers to the older ones stale (latestOnly): a keystroke
// never shows the results of the text typed before it. Until the first page of a new query
// answers, the pages of the previous one stay, so that the grid does not flash.
import {
  type AcrossVersions,
  type ExplorerAsset,
  type ExplorerFacets,
  type ExplorerFilters,
  type ExplorerItem,
  type ExplorerSearch,
  type ExplorerSort,
  type IpcError,
  type IpcPayload,
  type NameLanguage,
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

/** Items asked per `explorer.search` (the contract allows up to 1000). */
export const DEFAULT_PAGE_SIZE = 200
/** Pages kept at most; the farthest from what the grid shows are forgotten first. */
export const MAX_CACHED_PAGES = 12

export interface ExplorerQuery {
  /** null: no collection chosen, nothing is read. */
  readonly collectionId: string | null
  readonly text: string
  readonly language: NameLanguage
  readonly filters: ExplorerFilters
  /** One item per group of variants (with `groupSize`). */
  readonly group: boolean
  /** Only the elements of that group (`ExplorerItem.group`), each variant listed. */
  readonly groupOf: string | null
  readonly sort: ExplorerSort
  readonly pageSize: number
}

export const INITIAL_QUERY: ExplorerQuery = Object.freeze({
  collectionId: null,
  text: '',
  language: 'en',
  filters: {},
  group: true,
  groupOf: null,
  sort: 'game',
  pageSize: DEFAULT_PAGE_SIZE,
})

/** What the latest answer says of the whole result set (every page). */
export interface ExplorerSummary {
  readonly collectionId: string
  /** Revision of the index searched; a page of another revision makes the store read again. */
  readonly revision: number
  readonly state: ExplorerSearch['state']
  /** Items (or groups) matching, over every page. */
  readonly total: number
  /** Counts over the whole collection, filters not applied. */
  readonly facets: ExplorerFacets
  readonly corrected: ExplorerSearch['corrected']
  readonly tookMs: number
  /** Wave U7 (D-240): the sources and mods the Source, Pack and Mod filters name. */
  readonly sources: ExplorerSearch['sources']
  readonly mods: ExplorerSearch['mods']
}

export type ExplorerPage = Loadable<readonly ExplorerItem[]>

/** Where the regeneration of the selected element stands, asked from its sheet. */
export type SheetRegeneration =
  | { readonly state: 'idle' | 'confirming' | 'starting' | 'started' }
  | { readonly state: 'refused'; readonly error: IpcError }

/**
 * What the sheet of the selected element is doing (AUD-C-07). The explorer shows the sheet in the
 * page under the 64 em threshold and in the inspector above it: two instances, one mounted at a
 * time. Kept here, crossing the threshold (a window resized, a text size changed) loses neither a
 * regeneration waiting for its confirmation, nor the page of the variants, nor the comparison.
 * Starts again for each element.
 */
export interface ExplorerSheet {
  readonly regeneration: SheetRegeneration
  /** The verification of the library asked from the sheet (an image file missing). */
  readonly verify: 'idle' | 'starting' | 'started'
  /** Page of the variants, from 1. */
  readonly variantsPage: number
  /** A variant chosen opens its comparison with the element instead of selecting it. */
  readonly comparing: boolean
}

export const INITIAL_SHEET: ExplorerSheet = {
  regeneration: { state: 'idle' },
  verify: 'idle',
  variantsPage: 1,
  comparing: false,
}

export interface ExplorerStoreState {
  readonly query: ExplorerQuery
  /** The first page of the query, read again at every change of it. */
  readonly results: Loadable<ExplorerSummary>
  /** Pages read or being read, keyed by their offset (a multiple of query.pageSize). */
  readonly pages: Readonly<Record<number, ExplorerPage>>
  readonly selectedKey: string | null
  /** The inspector's card of the selected element (`explorer.asset`). */
  readonly asset: Loadable<ExplorerAsset>
  /** The same element in the other collections (`explorer.across`), read after the card. */
  readonly across: Loadable<AcrossVersions>
  /** What the sheet of the selected element is doing; INITIAL_SHEET without a selection. */
  readonly sheet: ExplorerSheet
}

/** Filters holding a list of values (OR between the values). */
export const LIST_FILTERS = [
  'types',
  'renders',
  'categories',
  'tabs',
  'addedIn',
  'lastUpdate',
  'statuses',
  'entityGroups',
  'namespaces',
  'sourceKinds',
  'sources',
  'mods',
  'renderedWith',
] as const satisfies readonly (keyof ExplorerFilters)[]
export type ListFilterName = (typeof LIST_FILTERS)[number]
export type ListFilterValue<N extends ListFilterName> = NonNullable<ExplorerFilters[N]>[number]

/** One removable chip of the filter bar: one value of a list filter, or a single-valued filter. */
export interface FilterChip {
  readonly name: keyof ExplorerFilters
  readonly value: string
}

export interface ExplorerStore extends ReadableStore<ExplorerStoreState> {
  /** Changes the query and reads its first page; another collection drops the selection. */
  setQuery(patch: Partial<ExplorerQuery>): Promise<void>
  addFilterValue<N extends ListFilterName>(name: N, value: ListFilterValue<N>): Promise<void>
  removeFilterValue<N extends ListFilterName>(name: N, value: ListFilterValue<N>): Promise<void>
  /** Sets one filter as a whole; undefined (or an empty list) removes it. */
  setFilter<K extends keyof ExplorerFilters>(name: K, value: ExplorerFilters[K] | undefined): Promise<void>
  removeFilterChip(chip: FilterChip): Promise<void>
  clearFilters(): Promise<void>
  /**
   * The grid shows the items from `start` to `end` (excluded): reads the pages missing there (never
   * again a page that failed: `refresh` does). Called before the first page answered, the range is
   * remembered and read once it has.
   */
  ensureRange(start: number, end: number): Promise<void>
  /** Selects an element (null: none) and reads its card, then the other versions. */
  select(key: string | null): Promise<void>
  /** Reads the other versions of the selected element again. */
  loadAcross(): Promise<void>
  /**
   * Changes what the sheet of `key` is doing; ignored once another element (or none) is selected,
   * so that an answer that comes late never lands on the sheet of another element.
   */
  updateSheet(key: string, patch: Partial<ExplorerSheet>): void
  /** Reads again the query and the selection (the index changed, the engine came back). */
  refresh(): Promise<void>
  dispose(): void
}

/** The filters without empty lists nor undefined values (the contract refuses an empty list). */
export function normalizeFilters(filters: ExplorerFilters): ExplorerFilters {
  const next: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(filters) as [string, unknown][]) {
    if (value === undefined || (Array.isArray(value) && value.length === 0)) continue
    next[name] = Array.isArray(value) ? [...(value as unknown[])] : value
  }
  return next
}

/**
 * The filters a newly opened collection can answer (finding R-3 of wave U7): the values of each list
 * filter that its facets (counts over the whole collection) do not offer are dropped, as a Pack of
 * another collection would otherwise stay set under its raw id and match nothing. The text, the single
 * valued filters (dates, variants) and the element types (the entity gallery keeps its mode) stay.
 */
export function filtersOfferedBy(filters: ExplorerFilters, facets: ExplorerFacets): ExplorerFilters {
  const next: Record<string, unknown> = { ...filters }
  for (const name of LIST_FILTERS) {
    const values = filters[name]
    if (name === 'types' || values === undefined) continue
    const offered = new Set(facets[name].map((facet) => facet.value))
    next[name] = (values as readonly string[]).filter((value) => offered.has(value))
  }
  return normalizeFilters(next)
}

/** A key of the filters that does not depend on the order of their fields. */
function filtersKey(filters: ExplorerFilters): string {
  const entries = Object.entries(filters) as [string, unknown][]
  return JSON.stringify(entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
}

function sameQuery(a: ExplorerQuery, b: ExplorerQuery): boolean {
  return (
    a.collectionId === b.collectionId &&
    a.text === b.text &&
    a.language === b.language &&
    a.group === b.group &&
    a.groupOf === b.groupOf &&
    a.sort === b.sort &&
    a.pageSize === b.pageSize &&
    (a.filters === b.filters || filtersKey(a.filters) === filtersKey(b.filters))
  )
}

function payloadOf(query: ExplorerQuery, collectionId: string, offset: number): IpcPayload<'explorer.search'> {
  return {
    collectionId,
    text: query.text,
    language: query.language,
    filters: query.filters,
    group: query.group,
    ...(query.groupOf === null ? {} : { groupOf: query.groupOf }),
    sort: query.sort,
    offset,
    limit: query.pageSize,
  }
}

function summaryOf(search: ExplorerSearch): ExplorerSummary {
  return {
    collectionId: search.collectionId,
    revision: search.revision,
    state: search.state,
    total: search.total,
    facets: search.facets,
    corrected: search.corrected,
    tookMs: search.tookMs,
    sources: search.sources,
    mods: search.mods,
  }
}

/** Keeps the pages that cross [from, to), then the nearest others, MAX_CACHED_PAGES in all. */
function evict(
  pages: Record<number, ExplorerPage>,
  from: number,
  to: number,
  pageSize: number,
): Record<number, ExplorerPage> {
  const offsets = Object.keys(pages).map(Number)
  if (offsets.length <= MAX_CACHED_PAGES) return pages
  const crosses = (offset: number): boolean => offset + pageSize > from && offset < Math.max(to, from + 1)
  const keep = new Set(offsets.filter(crosses))
  const center = (from + to) / 2
  const distance = (offset: number): number => Math.abs(offset + pageSize / 2 - center)
  const others = offsets.filter((offset) => !keep.has(offset)).sort((a, b) => distance(a) - distance(b))
  for (const offset of others) {
    if (keep.size >= MAX_CACHED_PAGES) break
    keep.add(offset)
  }
  const kept: Record<number, ExplorerPage> = {}
  for (const offset of keep) {
    const page = pages[offset]
    if (page !== undefined) kept[offset] = page
  }
  return kept
}

export function createExplorerStore(context: StoreContext): ExplorerStore {
  const store = createStore<ExplorerStoreState>({
    query: INITIAL_QUERY,
    results: idle(),
    pages: {},
    selectedKey: null,
    asset: idle(),
    across: idle(),
    sheet: INITIAL_SHEET,
  })
  const beginSearch = latestOnly()
  const beginAsset = latestOnly()
  const beginAcross = latestOnly()
  /** The check of the latest search: the pages read for it share it. */
  let current = beginSearch()
  /** The range the grid asked last, read again after each new first page. */
  let wanted: { readonly start: number; readonly end: number } | null = null
  /** The collection just opened: its first answer drops the filter values it does not offer (R-3). */
  let opened: string | null = null

  async function runSearch(): Promise<void> {
    const isLatest = beginSearch()
    current = isLatest
    const { query } = store.getState()
    const { collectionId } = query
    if (collectionId === null) {
      store.setState((state) =>
        state.results.status === 'idle' && Object.keys(state.pages).length === 0
          ? state
          : { ...state, results: idle(), pages: {} },
      )
      return
    }
    store.setState((state) => ({ ...state, results: loading(state.results) }))
    const outcome = await request(context, 'explorer.search', payloadOf(query, collectionId, 0))
    if (!isLatest()) return
    if (!outcome.ok) {
      store.setState((state) => ({ ...state, results: failed(state.results, outcome.error) }))
      return
    }
    const search = outcome.value
    if (opened === collectionId) {
      opened = null
      const offered = search.state === 'ready' ? filtersOfferedBy(query.filters, search.facets) : query.filters
      if (filtersKey(offered) !== filtersKey(query.filters)) {
        store.setState((state) => ({ ...state, query: { ...state.query, filters: offered } }))
        await runSearch()
        return
      }
    }
    store.setState((state) => ({ ...state, results: loaded(summaryOf(search)), pages: { 0: loaded(search.items) } }))
    if (wanted !== null) await ensureRange(wanted.start, wanted.end)
  }

  async function loadPage(
    query: ExplorerQuery,
    collectionId: string,
    offset: number,
    pending: ExplorerPage,
    isLatest: () => boolean,
    revision: number,
  ): Promise<void> {
    const outcome = await request(context, 'explorer.search', payloadOf(query, collectionId, offset))
    if (!isLatest() || store.getState().pages[offset] !== pending) return
    if (!outcome.ok) {
      store.setState((state) => ({ ...state, pages: { ...state.pages, [offset]: failed(pending, outcome.error) } }))
      return
    }
    // The index changed between the first page and this one: its pages no longer fit together.
    if (outcome.value.revision !== revision) {
      await runSearch()
      return
    }
    const items = outcome.value.items
    store.setState((state) => ({ ...state, pages: { ...state.pages, [offset]: loaded(items) } }))
  }

  async function ensureRange(start: number, end: number): Promise<void> {
    const from = Math.max(0, Math.floor(start))
    const to = Math.max(from, Math.ceil(end))
    wanted = { start: from, end: to }
    const state = store.getState()
    const { query } = state
    const summary = state.results.data
    if (state.results.status !== 'ready' || summary === null || query.collectionId === null) return
    const last = Math.min(to, summary.total)
    const pages: Record<number, ExplorerPage> = { ...state.pages }
    const missing: { offset: number; pending: ExplorerPage }[] = []
    for (let offset = Math.floor(from / query.pageSize) * query.pageSize; offset < last; offset += query.pageSize) {
      if (pages[offset] !== undefined) continue
      const pending = loading<readonly ExplorerItem[]>(idle())
      pages[offset] = pending
      missing.push({ offset, pending })
    }
    if (missing.length === 0) return
    store.setState((previous) => ({ ...previous, pages: evict(pages, from, to, query.pageSize) }))
    const collectionId = query.collectionId
    const isLatest = current
    await Promise.all(
      missing.map(({ offset, pending }) => loadPage(query, collectionId, offset, pending, isLatest, summary.revision)),
    )
  }

  async function loadAcross(): Promise<void> {
    const { asset, query, selectedKey } = store.getState()
    const record = asset.data?.record
    if (record === undefined || record.key !== selectedKey) return
    const isLatest = beginAcross()
    store.setState((state) => ({ ...state, across: loading(state.across) }))
    const outcome = await request(context, 'explorer.across', {
      id: record.id,
      variant: record.variant,
      language: query.language,
    })
    if (!isLatest()) return
    store.setState((state) => ({
      ...state,
      across: outcome.ok ? loaded(outcome.value) : failed(state.across, outcome.error),
    }))
  }

  async function select(key: string | null): Promise<void> {
    const isLatest = beginAsset()
    beginAcross()
    const { query, selectedKey } = store.getState()
    const same = key !== null && key === selectedKey
    store.setState((state) => ({
      ...state,
      selectedKey: key,
      asset: key === null ? idle() : loading(same ? state.asset : idle()),
      across: same ? state.across : idle(),
      sheet: same ? state.sheet : INITIAL_SHEET,
    }))
    if (key === null || query.collectionId === null) return
    const outcome = await request(context, 'explorer.asset', {
      collectionId: query.collectionId,
      key,
      language: query.language,
    })
    if (!isLatest()) return
    if (!outcome.ok) {
      store.setState((state) => ({ ...state, asset: failed(state.asset, outcome.error) }))
      return
    }
    store.setState((state) => ({ ...state, asset: loaded(outcome.value) }))
    await loadAcross()
  }

  function apply(next: ExplorerQuery): Promise<void> {
    const previous = store.getState().query
    if (sameQuery(previous, next)) return Promise.resolve()
    const otherCollection = previous.collectionId !== next.collectionId
    if (otherCollection) {
      beginAsset()
      beginAcross()
    }
    opened = otherCollection ? next.collectionId : opened === next.collectionId ? opened : null
    store.setState((state) => ({
      ...state,
      query: next,
      ...(otherCollection || previous.pageSize !== next.pageSize ? { pages: {} } : {}),
      ...(otherCollection
        ? { results: idle(), selectedKey: null, asset: idle(), across: idle(), sheet: INITIAL_SHEET }
        : {}),
    }))
    return runSearch()
  }

  function setFilters(filters: ExplorerFilters): Promise<void> {
    return apply({ ...store.getState().query, filters: normalizeFilters(filters) })
  }

  function listOf<N extends ListFilterName>(name: N): readonly ListFilterValue<N>[] {
    return store.getState().query.filters[name] ?? []
  }

  function setFilter<K extends keyof ExplorerFilters>(name: K, value: ExplorerFilters[K] | undefined): Promise<void> {
    const filters: Record<string, unknown> = { ...store.getState().query.filters }
    if (value === undefined) delete filters[name]
    else filters[name] = value
    return setFilters(filters)
  }

  function addFilterValue<N extends ListFilterName>(name: N, value: ListFilterValue<N>): Promise<void> {
    const values = listOf(name)
    if (values.includes(value)) return Promise.resolve()
    return setFilter(name, [...values, value] as ExplorerFilters[N])
  }

  function removeFilterValue<N extends ListFilterName>(name: N, value: ListFilterValue<N>): Promise<void> {
    const values = listOf(name)
    if (!values.includes(value)) return Promise.resolve()
    return setFilter(name, values.filter((item) => item !== value) as ExplorerFilters[N])
  }

  function removeFilterChip(chip: FilterChip): Promise<void> {
    const isList = (name: keyof ExplorerFilters): name is ListFilterName =>
      (LIST_FILTERS as readonly string[]).includes(name)
    const { name } = chip
    if (isList(name)) return removeFilterValue(name, chip.value)
    return setFilter(name, undefined)
  }

  const affects = (collectionIds: readonly string[]): boolean => {
    const { collectionId } = store.getState().query
    return collectionId !== null && (collectionIds.length === 0 || collectionIds.includes(collectionId))
  }

  async function refresh(): Promise<void> {
    const { query, selectedKey } = store.getState()
    if (query.collectionId === null) return
    await Promise.all([runSearch(), ...(selectedKey === null ? [] : [select(selectedKey)])])
  }

  const offChanged = context.client.on('library.changed', ({ collectionIds }) => {
    if (affects(collectionIds)) void refresh()
  })
  const offRecovered = context.client.on('library.recovered', ({ collectionId }) => {
    if (affects([collectionId])) void refresh()
  })

  return {
    getState: store.getState,
    subscribe: store.subscribe,
    setQuery(patch) {
      const query = { ...store.getState().query, ...patch }
      return apply(patch.filters === undefined ? query : { ...query, filters: normalizeFilters(patch.filters) })
    },
    addFilterValue,
    removeFilterValue,
    setFilter,
    removeFilterChip,
    clearFilters: () => setFilters({}),
    ensureRange,
    select,
    loadAcross,
    updateSheet(key, patch) {
      store.setState((state) => (state.selectedKey === key ? { ...state, sheet: { ...state.sheet, ...patch } } : state))
    },
    refresh,
    dispose() {
      offChanged()
      offRecovered()
    },
  }
}

// ---- selectors

/** The item at an index of the result set; null while its page is not read (a placeholder). */
export function selectItemAt(state: ExplorerStoreState, index: number): ExplorerItem | null {
  const { pageSize } = state.query
  const offset = Math.floor(index / pageSize) * pageSize
  return state.pages[offset]?.data?.[index - offset] ?? null
}

/** Items (or groups) of the result set; 0 before the first answer. */
export function selectTotal(state: ExplorerStoreState): number {
  return state.results.data?.total ?? 0
}

/** The collection has no index yet (never generated). */
export function selectNotGenerated(state: ExplorerStoreState): boolean {
  return state.results.data?.state === 'not-generated'
}

/** The chips of the filter bar, in the order the filters were set (a new array: memoise it). */
export function selectFilterChips(state: ExplorerStoreState): FilterChip[] {
  const chips: FilterChip[] = []
  // Every filter holds a string or a list of strings (ExplorerFiltersSchema).
  const entries = Object.entries(state.query.filters) as [
    keyof ExplorerFilters,
    string | readonly string[] | undefined,
  ][]
  for (const [name, value] of entries) {
    if (typeof value === 'string') chips.push({ name, value })
    else if (value !== undefined) for (const item of value) chips.push({ name, value: item })
  }
  return chips
}

export function selectHasFilters(state: ExplorerStoreState): boolean {
  return Object.keys(state.query.filters).length > 0
}
