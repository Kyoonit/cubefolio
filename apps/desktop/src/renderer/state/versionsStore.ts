// The Versions screen (wave 08, section 6.5), composed from what the engine knows: the catalog of
// versions with their series, support, asset changes and install state (`versions.list`), the space
// each takes in the data folder (`cache.status`), the collections that use each (the collections
// store), the latest release and how far the current collections are behind it (`watch.check`).
// Every version of the catalog is a row: the screen filters them, and the `showSnapshots` preference
// only gives the first value of its filter (wave U4). `install` and `scan` start operations whose
// progress the operations store follows; when one of them (or a cache cleaning) ends, the catalog
// and the cache are read again.
import { type VersionsList, type VersionStatus, type VersionSupport, type WatchCheckOutput } from '@mas/contracts'
import { type CacheDetail, type IpcError, type OperationStarted } from '@mas/contracts/ipc'
import { type IpcOutcome } from '../ipc/ipcClient.ts'
import { type CollectionsStoreState } from './collectionsStore.ts'
import { type OperationsStoreState } from './operationsStore.ts'
import { type SettingsStoreState } from './settingsStore.ts'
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

type CatalogVersion = VersionsList['versions'][number]
type WatchCollection = WatchCheckOutput['collections'][number]

export interface VersionUse {
  readonly id: string
  readonly name: string | null
  readonly kind: WatchCollection['kind']
}

export interface VersionRow {
  readonly id: string
  readonly type: CatalogVersion['type']
  readonly releaseTime: string
  /** The series it belongs to, "26.4" for 26.4-pre-1 and 26.4 itself. */
  readonly series: string
  readonly family: string | null
  /** True for the statuses `supported` and `partial`. */
  readonly supported: boolean
  readonly support: VersionSupport
  /** What a check of asset changes compares it with, by the engine's rule; null when nothing is earlier. */
  readonly previous: string | null
  /** The last asset comparison of this version; null when never made. */
  readonly changes: CatalogVersion['changes']
  readonly install: CatalogVersion['install']
  readonly javaComponent: string | null
  /** Bytes of this version in the shared store (`cache.status`); null when it holds nothing of it. */
  readonly bytes: number | null
  /** Collections made with this version, in the order of library.json. */
  readonly collections: readonly VersionUse[]
  readonly latestRelease: boolean
  readonly latestSnapshot: boolean
}

export interface CurrentGap {
  readonly collectionId: string
  readonly version: string
  readonly status: WatchCollection['status']
  /** Releases published after the collection's version, up to the latest; null when the catalog does not say. */
  readonly releasesBehind: number | null
  /** A preview of the latest release already waits. */
  readonly previewPending: boolean
}

export interface LatestRelease {
  readonly version: string
  /** The latest release has a capture agent. */
  readonly supported: boolean
  /** Its status in the list of versions; null when the list does not say. */
  readonly support: VersionSupport | null
  readonly checkedAt: string
  readonly source: WatchCheckOutput['source']
  readonly warning: string | null
  /** The current collections (kind `current`) and their gap with the latest release. */
  readonly current: readonly CurrentGap[]
}

export interface VersionsStoreState {
  readonly catalog: Loadable<VersionsList>
  readonly cache: Loadable<CacheDetail>
  readonly watch: Loadable<WatchCheckOutput>
  /** The preference of the settings (off by default): the first value of the screen's filter. */
  readonly showSnapshots: boolean
  /** Every version of the catalog, in its order. */
  readonly rows: readonly VersionRow[]
  /** null until `watch.check` answered. */
  readonly latest: LatestRelease | null
  /** `versions.verify` answers, by version. */
  readonly verified: Readonly<Record<string, Loadable<VersionStatus>>>
  /** Install operations started here, by version: follow them in the operations store. */
  readonly installs: Readonly<Record<string, string>>
  readonly installError: { readonly version: string; readonly error: IpcError } | null
  /** Checks of asset changes started here, by operation id: what was asked (the snapshot does not say). */
  readonly scans: Readonly<Record<string, ScanAsked>>
  /** The ended check the user put away: the screen no longer shows it. */
  readonly dismissedScan: string | null
  /**
   * Wave U7 (D-236): comparisons of two versions started here, by operation id: the pair asked (the
   * snapshot does not say it); its two versions are in use while it runs.
   */
  readonly compares: Readonly<Record<string, { readonly older: string; readonly newer: string }>>
}

/** A check of asset changes as it was asked and confirmed. */
export interface ScanAsked {
  /** The series asked as a whole, or null for versions named one by one. */
  readonly series: string | null
  /** The versions compared, newest first. */
  readonly versions: readonly string[]
  /** Every version whose game files it reads: those compared and those they are compared with. */
  readonly involved: readonly string[]
}

export interface VersionsSources {
  readonly collections: ReadableStore<CollectionsStoreState> & { loadList(): Promise<void> }
  readonly settings: ReadableStore<SettingsStoreState>
  /** When given, the end of an install, a check or a cache cleaning reads the catalog and the cache again. */
  readonly operations?: ReadableStore<OperationsStoreState>
}

export interface VersionsStore extends ReadableStore<VersionsStoreState> {
  /** Reads the catalog (from Mojang again with `refresh`), the cache, the watch, and the collections if unread. */
  load(options?: { readonly refresh?: boolean }): Promise<void>
  verify(version: string): Promise<IpcOutcome<VersionStatus>>
  /** Starts the install; the operation id is also kept in `installs`. */
  install(version: string): Promise<IpcOutcome<OperationStarted>>
  /** After the confirmation: compares the assets of the versions asked; kept in `scans` once started. */
  scan(asked: ScanAsked): Promise<IpcOutcome<OperationStarted>>
  /** Puts an ended check away from the screen (nothing is deleted: the comparisons stay on their versions). */
  dismissScan(operationId: string): void
  /** A comparison of two versions started from the comparator: its pair is kept in `compares`. */
  compareStarted(operationId: string, pair: { readonly older: string; readonly newer: string }): void
  /** Reads again what a screen read (the engine came back). */
  refresh(): Promise<void>
  dispose(): void
}

export function selectShowSnapshots(settings: SettingsStoreState): boolean {
  return settings.view.data?.settings.desktop?.showSnapshots === true
}

export function buildVersionRows(
  catalog: VersionsList | null,
  cache: CacheDetail | null,
  collections: CollectionsStoreState['rows'],
): VersionRow[] {
  if (catalog === null) return []
  const bytes = new Map((cache?.versions ?? []).map((item) => [item.id, item.bytes]))
  const uses = new Map<string, VersionUse[]>()
  for (const row of collections) {
    const version = row.collection.minecraftVersion
    if (version === null) continue
    const list = uses.get(version) ?? []
    list.push({ id: row.id, name: row.collection.name, kind: row.collection.kind })
    uses.set(version, list)
  }
  return catalog.versions.map((version) => ({
    id: version.id,
    type: version.type,
    releaseTime: version.releaseTime,
    series: version.series,
    family: version.family,
    supported: version.supported,
    support: version.support,
    previous: version.previous,
    changes: version.changes,
    install: version.install,
    javaComponent: version.javaComponent,
    bytes: bytes.get(version.id) ?? null,
    collections: uses.get(version.id) ?? [],
    latestRelease: version.id === catalog.catalog.latest.release,
    latestSnapshot: version.id === catalog.catalog.latest.snapshot,
  }))
}

export function buildLatestRelease(watch: WatchCheckOutput | null, catalog: VersionsList | null): LatestRelease | null {
  if (watch === null) return null
  const releases = (catalog?.versions ?? []).filter((version) => version.type === 'release')
  const times = new Map(releases.map((version) => [version.id, Date.parse(version.releaseTime)]))
  const latestTime = times.get(watch.latestRelease)
  const behind = (version: string): number | null => {
    const time = times.get(version)
    if (time === undefined || latestTime === undefined) return null
    return releases.filter((release) => {
      const at = Date.parse(release.releaseTime)
      return at > time && at <= latestTime
    }).length
  }
  return {
    version: watch.latestRelease,
    supported: watch.latestSupported,
    support: releases.find((version) => version.id === watch.latestRelease)?.support ?? null,
    checkedAt: watch.checkedAt,
    source: watch.source,
    warning: watch.warning,
    current: watch.collections
      .filter((collection) => collection.kind === 'current')
      .map((collection) => ({
        collectionId: collection.id,
        version: collection.minecraftVersion,
        status: collection.status,
        releasesBehind: behind(collection.minecraftVersion),
        previewPending: collection.previewPending,
      })),
  }
}

const FOLLOWED_KINDS: ReadonlySet<string> = new Set(['install', 'cache-clean', 'scan', 'compare'])

export function createVersionsStore(context: StoreContext, sources: VersionsSources): VersionsStore {
  let inputs: readonly unknown[] = []

  /** Recomputes the rows and the latest release when one of their inputs changed. */
  function derive(state: VersionsStoreState): VersionsStoreState {
    const collectionRows = sources.collections.getState().rows
    const showSnapshots = selectShowSnapshots(sources.settings.getState())
    const next = [state.catalog.data, state.cache.data, state.watch.data, collectionRows, showSnapshots]
    if (next.length === inputs.length && next.every((value, index) => Object.is(value, inputs[index]))) return state
    inputs = next
    return {
      ...state,
      showSnapshots,
      rows: buildVersionRows(state.catalog.data, state.cache.data, collectionRows),
      latest: buildLatestRelease(state.watch.data, state.catalog.data),
    }
  }

  const store = createStore<VersionsStoreState>(
    derive({
      catalog: idle(),
      cache: idle(),
      watch: idle(),
      showSnapshots: false,
      rows: [],
      latest: null,
      verified: {},
      installs: {},
      installError: null,
      scans: {},
      dismissedScan: null,
      compares: {},
    }),
  )
  const update = (change: (state: VersionsStoreState) => VersionsStoreState): void =>
    store.setState((state) => derive(change(state)))
  const beginCatalog = latestOnly()
  const beginCache = latestOnly()
  const beginWatch = latestOnly()
  const beginVerify = new Map<string, () => () => boolean>()

  async function loadCatalog(refresh: boolean): Promise<void> {
    const isLatest = beginCatalog()
    update((state) => ({ ...state, catalog: loading(state.catalog) }))
    const outcome = await request(context, 'versions.list', refresh ? { refresh: true } : {})
    if (!isLatest()) return
    update((state) => ({
      ...state,
      catalog: outcome.ok ? loaded(outcome.value) : failed(state.catalog, outcome.error),
    }))
  }

  async function loadCache(): Promise<void> {
    const isLatest = beginCache()
    update((state) => ({ ...state, cache: loading(state.cache) }))
    const outcome = await request(context, 'cache.status', {})
    if (!isLatest()) return
    update((state) => ({ ...state, cache: outcome.ok ? loaded(outcome.value) : failed(state.cache, outcome.error) }))
  }

  async function loadWatch(): Promise<void> {
    const isLatest = beginWatch()
    update((state) => ({ ...state, watch: loading(state.watch) }))
    const outcome = await request(context, 'watch.check', {})
    if (!isLatest()) return
    update((state) => ({ ...state, watch: outcome.ok ? loaded(outcome.value) : failed(state.watch, outcome.error) }))
  }

  async function verify(version: string): Promise<IpcOutcome<VersionStatus>> {
    let begin = beginVerify.get(version)
    if (begin === undefined) {
      begin = latestOnly()
      beginVerify.set(version, begin)
    }
    const isLatest = begin()
    update((state) => ({
      ...state,
      verified: { ...state.verified, [version]: loading(state.verified[version] ?? idle()) },
    }))
    const outcome = await request(context, 'versions.verify', { version })
    if (isLatest()) {
      update((state) => {
        const previous = state.verified[version] ?? idle<VersionStatus>()
        return {
          ...state,
          verified: {
            ...state.verified,
            [version]: outcome.ok ? loaded(outcome.value) : failed(previous, outcome.error),
          },
        }
      })
    }
    return outcome
  }

  async function load(options: { readonly refresh?: boolean } = {}): Promise<void> {
    const reads = [loadCatalog(options.refresh === true), loadCache(), loadWatch()]
    if (sources.collections.getState().list.status === 'idle') reads.push(sources.collections.loadList())
    await Promise.all(reads)
  }

  /** After an install, a check of asset changes or a cache cleaning: the list or the disk changed. */
  async function afterOperation(): Promise<void> {
    const state = store.getState()
    if (state.catalog.status === 'idle') return
    await Promise.all([
      loadCatalog(false),
      loadCache(),
      ...Object.keys(state.verified).map((version) => verify(version)),
    ])
  }

  const cleanups = [
    sources.collections.subscribe(() => update((state) => state)),
    sources.settings.subscribe(() => update((state) => state)),
  ]

  // Operations that change the data folder or the list, followed from their start to their end.
  const followed = new Set<string>()
  const operations = sources.operations
  const checkFollowed = (): void => {
    if (operations === undefined) return
    const { active, byId } = operations.getState()
    for (const operation of active) if (FOLLOWED_KINDS.has(operation.kind)) followed.add(operation.id)
    let ended = false
    for (const id of [...followed]) {
      const operation = byId[id]
      if (operation === undefined || operation.state === 'running') continue
      followed.delete(id)
      ended = true
    }
    if (ended) void afterOperation()
  }
  if (operations !== undefined) cleanups.push(operations.subscribe(checkFollowed))

  return {
    getState: store.getState,
    subscribe: store.subscribe,
    load,
    verify,
    async install(version) {
      update((state) => ({ ...state, installError: null }))
      const outcome = await request(context, 'versions.install', { version })
      if (outcome.ok) {
        followed.add(outcome.value.operationId)
        update((state) => ({ ...state, installs: { ...state.installs, [version]: outcome.value.operationId } }))
      } else {
        update((state) => ({ ...state, installError: { version, error: outcome.error } }))
      }
      return outcome
    },
    async scan(asked) {
      const outcome = await request(context, 'versions.scan', { versions: [...asked.versions], series: asked.series })
      if (outcome.ok) {
        const { operationId } = outcome.value
        followed.add(operationId)
        update((state) => ({ ...state, scans: { ...state.scans, [operationId]: asked } }))
        // A short check may be over before this answer arrives.
        checkFollowed()
      }
      return outcome
    },
    dismissScan(operationId) {
      update((state) => ({ ...state, dismissedScan: operationId }))
    },
    compareStarted(operationId, pair) {
      update((state) => ({
        ...state,
        compares: { ...state.compares, [operationId]: { older: pair.older, newer: pair.newer } },
      }))
    },
    async refresh() {
      const state = store.getState()
      const reads: Promise<unknown>[] = []
      if (state.catalog.status !== 'idle') reads.push(loadCatalog(false))
      if (state.cache.status !== 'idle') reads.push(loadCache())
      if (state.watch.status !== 'idle') reads.push(loadWatch())
      for (const version of Object.keys(state.verified)) reads.push(verify(version))
      await Promise.all(reads)
    },
    dispose() {
      for (const cleanup of cleanups) cleanup()
    },
  }
}

// ---- selectors

export function selectVersionRow(state: VersionsStoreState, id: string): VersionRow | null {
  return state.rows.find((row) => row.id === id) ?? null
}

export function selectVerified(state: VersionsStoreState, version: string): Loadable<VersionStatus> {
  return state.verified[version] ?? idle()
}
