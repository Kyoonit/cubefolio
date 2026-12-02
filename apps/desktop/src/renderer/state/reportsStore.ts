// Reports (wave 08, section 6.6): the history of the operations of every collection, filtered and
// read one page at a time (`reports.list`, newest first), the report opened in the window
// (`reports.get`), and its standalone HTML page opened in the system browser (`shell.openReport`).
// The list is read again when the library changes: an operation that ends writes its report.
import { type ReportKind } from '@mas/contracts'
import {
  type IpcError,
  type IpcPayload,
  type IpcResult,
  type ReportDetail,
  type ReportResult,
  type ReportsList,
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

/** Reports per page (the contract allows up to 200). */
export const REPORTS_PAGE_SIZE = 50

export interface ReportsFilters {
  readonly collectionId?: string
  readonly kinds?: readonly ReportKind[]
  /** Finish time, inclusive bounds (ISO dates). */
  readonly from?: string
  readonly to?: string
  readonly results?: readonly ReportResult[]
}

/** Fields to change; undefined (or an empty list) removes a filter. */
export type ReportsFiltersPatch = { readonly [K in keyof ReportsFilters]?: ReportsFilters[K] | undefined }

export interface ReportRef {
  readonly collectionId: string
  readonly reportId: string
}

export interface ReportsStoreState {
  readonly filters: ReportsFilters
  /** 0 for the first page. */
  readonly page: number
  readonly pageSize: number
  readonly list: Loadable<ReportsList>
  /** The report opened in the window, if any. */
  readonly opened: ReportRef | null
  readonly report: Loadable<ReportDetail>
  /** shell.openReport on its way, and the error of the last one. */
  readonly openingHtml: boolean
  readonly htmlError: IpcError | null
}

export interface ReportsStore extends ReadableStore<ReportsStoreState> {
  load(): Promise<void>
  /** Changes the filters and reads the first page. */
  setFilters(patch: ReportsFiltersPatch): Promise<void>
  clearFilters(): Promise<void>
  goToPage(page: number): Promise<void>
  open(ref: ReportRef): Promise<void>
  close(): void
  /** Opens the standalone HTML page of a report in the system browser. */
  openHtml(ref: ReportRef): Promise<IpcOutcome<IpcResult<'shell.openReport'>>>
  /** Reads again what a screen read (the engine came back). */
  refresh(): Promise<void>
  dispose(): void
}

/** The filters without undefined values, empty strings nor empty lists. */
export function normalizeReportsFilters(filters: ReportsFiltersPatch): ReportsFilters {
  const next: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(filters) as [string, unknown][]) {
    if (value === undefined || value === '' || (Array.isArray(value) && value.length === 0)) continue
    next[name] = Array.isArray(value) ? [...(value as unknown[])] : value
  }
  return next
}

function payloadOf(filters: ReportsFilters, page: number, pageSize: number): IpcPayload<'reports.list'> {
  return {
    ...(filters.collectionId === undefined ? {} : { collectionId: filters.collectionId }),
    ...(filters.kinds === undefined ? {} : { kinds: [...filters.kinds] }),
    ...(filters.from === undefined ? {} : { from: filters.from }),
    ...(filters.to === undefined ? {} : { to: filters.to }),
    ...(filters.results === undefined ? {} : { results: [...filters.results] }),
    offset: page * pageSize,
    limit: pageSize,
  }
}

export function createReportsStore(context: StoreContext): ReportsStore {
  const store = createStore<ReportsStoreState>({
    filters: {},
    page: 0,
    pageSize: REPORTS_PAGE_SIZE,
    list: idle(),
    opened: null,
    report: idle(),
    openingHtml: false,
    htmlError: null,
  })
  const beginList = latestOnly()
  const beginReport = latestOnly()

  async function load(): Promise<void> {
    const isLatest = beginList()
    const { filters, page, pageSize } = store.getState()
    store.setState((state) => ({ ...state, list: loading(state.list) }))
    const outcome = await request(context, 'reports.list', payloadOf(filters, page, pageSize))
    if (!isLatest()) return
    if (!outcome.ok) {
      store.setState((state) => ({ ...state, list: failed(state.list, outcome.error) }))
      return
    }
    // Fewer reports than the page shown (a filter, a collection gone): the last page instead.
    const lastPage = Math.max(0, Math.ceil(outcome.value.total / pageSize) - 1)
    if (page > lastPage) {
      store.setState((state) => ({ ...state, page: lastPage }))
      await load()
      return
    }
    store.setState((state) => ({ ...state, list: loaded(outcome.value) }))
  }

  async function open(ref: ReportRef): Promise<void> {
    const isLatest = beginReport()
    const same = store.getState().opened
    const again = same !== null && same.collectionId === ref.collectionId && same.reportId === ref.reportId
    store.setState((state) => ({
      ...state,
      opened: { collectionId: ref.collectionId, reportId: ref.reportId },
      report: loading(again ? state.report : idle()),
    }))
    const outcome = await request(context, 'reports.get', { collectionId: ref.collectionId, reportId: ref.reportId })
    if (!isLatest()) return
    store.setState((state) => ({
      ...state,
      report: outcome.ok ? loaded(outcome.value) : failed(state.report, outcome.error),
    }))
  }

  const off = context.client.on('library.changed', () => {
    if (store.getState().list.status !== 'idle') void load()
  })

  return {
    getState: store.getState,
    subscribe: store.subscribe,
    load,
    setFilters(patch) {
      const filters = normalizeReportsFilters({ ...store.getState().filters, ...patch })
      store.setState((state) => ({ ...state, filters, page: 0 }))
      return load()
    },
    clearFilters() {
      store.setState((state) => ({ ...state, filters: {}, page: 0 }))
      return load()
    },
    goToPage(page) {
      store.setState((state) => ({ ...state, page: Math.max(0, Math.trunc(page)) }))
      return load()
    },
    open,
    close() {
      beginReport()
      store.setState((state) => ({ ...state, opened: null, report: idle() }))
    },
    async openHtml(ref) {
      store.setState((state) => ({ ...state, openingHtml: true, htmlError: null }))
      const outcome = await request(context, 'shell.openReport', {
        collectionId: ref.collectionId,
        reportId: ref.reportId,
      })
      store.setState((state) => ({ ...state, openingHtml: false, htmlError: outcome.ok ? null : outcome.error }))
      return outcome
    },
    async refresh() {
      const state = store.getState()
      const reads: Promise<void>[] = []
      if (state.list.status !== 'idle') reads.push(load())
      if (state.opened !== null) reads.push(open(state.opened))
      await Promise.all(reads)
    },
    dispose: off,
  }
}

// ---- selectors

/** Pages of the list (at least 1). */
export function selectPageCount(state: ReportsStoreState): number {
  return Math.max(1, Math.ceil((state.list.data?.total ?? 0) / state.pageSize))
}

export function selectHasReportFilters(state: ReportsStoreState): boolean {
  return Object.keys(state.filters).length > 0
}
