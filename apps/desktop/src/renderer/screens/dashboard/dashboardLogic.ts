// The dashboard without React (F-502): which collection is the active one, the one main action the
// state calls for (D-75, extended), the counters and the latest versions of Minecraft.
import { type VersionsList, type WatchCheckOutput } from '@mas/contracts'
import { type CollectionStatus, type LibraryStatus, type OperationSnapshot } from '@mas/contracts/ipc'
import { countByStatus, type CollectionRow } from '../../state/collectionsStore.ts'
import { type Loadable } from '../../state/store.ts'
import { type WatchStatus } from '../collections/collectionStatus.ts'

/**
 * The collection the dashboard is about. No store keeps a chosen one in wave 07: the preferred id
 * when given, else the first current collection that can be read (it follows Minecraft), else the
 * one generated last, else the first one.
 */
export function pickActiveCollection(
  rows: readonly CollectionRow[],
  preferredId: string | null = null,
): CollectionRow | null {
  if (preferredId !== null) {
    const preferred = rows.find((row) => row.id === preferredId)
    if (preferred !== undefined) return preferred
  }
  const current = rows.find((row) => row.collection.kind === 'current' && row.facts?.status !== 'problem')
  if (current !== undefined) return current
  let latest: CollectionRow | null = null
  for (const row of rows) {
    const at = row.facts?.lastGeneratedAt ?? null
    if (at !== null && (latest === null || Date.parse(at) > Date.parse(latest.facts?.lastGeneratedAt ?? '')))
      latest = row
  }
  return latest ?? rows[0] ?? null
}

export type MainAction =
  | { readonly kind: 'loading' }
  /** The library state could not be read from the engine. */
  | { readonly kind: 'library-error' }
  | { readonly kind: 'library-missing'; readonly path: string }
  | { readonly kind: 'library-not-initialized'; readonly path: string }
  | { readonly kind: 'library-unreadable'; readonly path: string; readonly problem: string | null }
  | { readonly kind: 'interrupted'; readonly operation: OperationSnapshot }
  | { readonly kind: 'no-collections' }
  | { readonly kind: 'running'; readonly collectionId: string; readonly operation: OperationSnapshot }
  | { readonly kind: 'problem'; readonly collectionId: string }
  | { readonly kind: 'recovering'; readonly collectionId: string }
  | { readonly kind: 'staged'; readonly collectionId: string }
  | { readonly kind: 'never-generated'; readonly collectionId: string }
  | { readonly kind: 'new-version'; readonly collectionId: string; readonly latest: string; readonly current: string }
  | { readonly kind: 'ready'; readonly collectionId: string; readonly watch: WatchStatus | null }

export interface DashboardState {
  readonly library: Loadable<LibraryStatus>
  /** The list of collections is read (its status is `ready`). */
  readonly listRead: boolean
  readonly rows: readonly CollectionRow[]
  readonly active: CollectionRow | null
  /** The latest interrupted generation nothing replaced (selectResumable), of any collection. */
  readonly resumable: OperationSnapshot | null
  /** The operation running on the active collection. */
  readonly running: OperationSnapshot | null
  /** `watch.check`, or null while it is not read or could not be. */
  readonly watch: WatchCheckOutput | null
}

/** Where the active collection stands against the latest release, when watch.check knows it. */
export function watchStatusOf(watch: WatchCheckOutput | null, collectionId: string): WatchStatus | null {
  return watch?.collections.find((item) => item.id === collectionId)?.status ?? null
}

/**
 * The one main action, by priority: folder missing, no library, library unreadable, an interrupted
 * operation, no collection (D-75); then for the active collection: an operation running, a problem,
 * a recovery, staged images (not in D-75: they wait for the user), never generated, a new version
 * out (D-75), and up to date.
 */
export function chooseMainAction(state: DashboardState): MainAction {
  const library = state.library.data
  if (library === null) return state.library.status === 'error' ? { kind: 'library-error' } : { kind: 'loading' }
  if (library.state === 'missing') return { kind: 'library-missing', path: library.path }
  if (library.state === 'not-initialized') return { kind: 'library-not-initialized', path: library.path }
  if (library.state === 'unreadable')
    return { kind: 'library-unreadable', path: library.path, problem: library.problem }
  if (state.resumable !== null) return { kind: 'interrupted', operation: state.resumable }
  if (!state.listRead && state.rows.length === 0) return { kind: 'loading' }
  const active = state.active
  if (active === null) return { kind: 'no-collections' }
  const collectionId = active.id
  if (state.running !== null) return { kind: 'running', collectionId, operation: state.running }
  const status: CollectionStatus | null =
    active.facts?.status ?? (active.collection.problem === null ? null : 'problem')
  if (status === 'problem') return { kind: 'problem', collectionId }
  if (status === 'recovering') return { kind: 'recovering', collectionId }
  if (status === 'staged') return { kind: 'staged', collectionId }
  if (status === 'empty') return { kind: 'never-generated', collectionId }
  const watched = state.watch?.collections.find((item) => item.id === collectionId) ?? null
  if (watched?.status === 'behind' && state.watch !== null) {
    return { kind: 'new-version', collectionId, latest: state.watch.latestRelease, current: watched.minecraftVersion }
  }
  return { kind: 'ready', collectionId, watch: watched?.status ?? null }
}

export interface LibraryCounters {
  readonly collections: number
  /** Collections whose images wait for an integration. */
  readonly staged: number
  readonly problems: number
  readonly byStatus: Readonly<Record<CollectionStatus, number>>
}

export function libraryCounters(rows: readonly CollectionRow[]): LibraryCounters {
  const byStatus = countByStatus(rows)
  return {
    collections: rows.length,
    staged: byStatus.staged,
    problems: byStatus.problem + byStatus.recovering,
    byStatus,
  }
}

export interface LatestVersion {
  readonly id: string
  readonly supported: boolean
}

export interface LatestVersions {
  readonly release: LatestVersion
  readonly snapshot: LatestVersion | null
  readonly source: 'network' | 'cache'
  readonly fetchedAt: string
  /** Mojang could not be reached: the copy saved earlier was read. */
  readonly warning: string | null
}

/** The latest release and snapshot of the catalog, and whether a capture agent covers them. */
export function latestVersions(list: VersionsList): LatestVersions {
  const supportedOf = (id: string) => list.versions.find((version) => version.id === id)?.supported ?? false
  const { release, snapshot } = list.catalog.latest
  return {
    release: { id: release, supported: supportedOf(release) },
    snapshot: snapshot === release ? null : { id: snapshot, supported: supportedOf(snapshot) },
    source: list.catalog.source,
    fetchedAt: list.catalog.fetchedAt,
    warning: list.catalog.warning,
  }
}

/** The operations of the dashboard: the running ones first, then the latest finished ones. */
export function recentOperations(
  active: readonly OperationSnapshot[],
  recent: readonly OperationSnapshot[],
  limit = 5,
): OperationSnapshot[] {
  return [...[...active].reverse(), ...recent].slice(0, limit)
}
