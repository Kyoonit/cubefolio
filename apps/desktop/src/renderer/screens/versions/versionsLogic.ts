// What the Versions screen decides from the rows of the versions store, without React: the two
// filters, the series and their pages, what a check of asset changes compares and may download,
// which versions are in use, and why an install, a check or a removal from the cache is not
// offered. The engine refuses the same cases (D-87, D-159); the window says it before the click.
import {
  type AssetChangeClass,
  type AssetChangeSummary,
  type INSTALL_STATES,
  type VersionSupportStatus,
  type VersionsScan,
  type WATCH_STATUSES,
} from '@mas/contracts'
import { type OperationSnapshot } from '@mas/contracts/ipc'
import { type StatusKind } from '../../components/StatusBadge.tsx'
import { type CollectionRow } from '../../state/collectionsStore.ts'
import { type VersionRow } from '../../state/versionsStore.ts'

export const VERSION_FILTERS = ['all', 'supported', 'installed'] as const
export type VersionFilter = (typeof VERSION_FILTERS)[number]

export const VERSION_KIND_FILTERS = ['all', 'stable', 'snapshots'] as const
export type VersionKindFilter = (typeof VERSION_KIND_FILTERS)[number]

/** Versions shown on one page: the full catalog holds several hundred. */
export const VERSIONS_PAGE_SIZE = 20

/** The most versions one check compares (the limit of `versions.scan`). */
export const SCAN_MAX_VERSIONS = 100

/** About what the game files of one version weigh for a check (version file, client jar, asset index). */
export const SCAN_BYTES_PER_VERSION = 40_000_000

const time = (row: Pick<VersionRow, 'releaseTime'>): number => Date.parse(row.releaseTime)

/** Releases and snapshots (pre-releases and release candidates included): what series and checks are made of. */
const takesPart = (row: Pick<VersionRow, 'type'>): boolean => row.type === 'release' || row.type === 'snapshot'

// ---- the filters

/** A version is "in the cache" once some of it is in the data folder. */
export function isInCache(row: VersionRow): boolean {
  return row.install !== 'absent' || (row.bytes !== null && row.bytes > 0)
}

export function filterVersions(rows: readonly VersionRow[], filter: VersionFilter): VersionRow[] {
  switch (filter) {
    case 'all':
      return [...rows]
    case 'supported':
      return rows.filter((row) => row.supported)
    case 'installed':
      return rows.filter(isInCache)
  }
}

/** The first value of the kind filter: the saved preference "show the snapshots" (D-160). */
export function defaultKindFilter(showSnapshots: boolean): VersionKindFilter {
  return showSnapshots ? 'all' : 'stable'
}

/** Stable: the releases. Snapshots: the snapshots, pre-releases and release candidates. All: every kind. */
export function filterByKind(rows: readonly VersionRow[], kind: VersionKindFilter): VersionRow[] {
  switch (kind) {
    case 'all':
      return [...rows]
    case 'stable':
      return rows.filter((row) => row.type === 'release')
    case 'snapshots':
      return rows.filter((row) => row.type === 'snapshot')
  }
}

// ---- series and pages

export interface SeriesGroup {
  readonly series: string
  /** Newest first. */
  readonly rows: readonly VersionRow[]
  /** Release time of its newest version listed. */
  readonly newest: string
  /** Versions listed that have a comparison of their assets. */
  readonly compared: number
}

/** The rows by series, newest first inside each, the series ordered by their newest version. */
export function groupBySeries(rows: readonly VersionRow[]): SeriesGroup[] {
  const groups = new Map<string, VersionRow[]>()
  for (const row of [...rows].sort((a, b) => time(b) - time(a))) {
    const group = groups.get(row.series)
    if (group === undefined) groups.set(row.series, [row])
    else group.push(row)
  }
  // Insertion order is the order of the newest version of each series.
  return [...groups].map(([series, items]) => ({
    series,
    rows: items,
    newest: items[0]?.releaseTime ?? '',
    compared: items.filter((row) => row.changes !== null).length,
  }))
}

export function pageCountOf(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(total / pageSize))
}

/** The items of one page; `page` counts from 1 and is brought back inside the pages. */
export function pageOf<T>(items: readonly T[], page: number, pageSize: number): { items: T[]; page: number } {
  const last = pageCountOf(items.length, pageSize)
  const shown = Math.min(Math.max(1, Math.trunc(page)), last)
  return { items: items.slice((shown - 1) * pageSize, shown * pageSize), page: shown }
}

/** A series as one page shows it. */
export interface PageGroup extends SeriesGroup {
  /** Versions of the series listed over every page. */
  readonly total: number
  /** Its newer versions are on an earlier page. */
  readonly continued: boolean
  /** Its older versions are on a later page. */
  readonly continues: boolean
}

/**
 * One page of the series: the versions are paged in the order shown (series after series), then
 * gathered again by series, each keeping its total, its comparisons and the date of its newest version.
 */
export function pageOfSeries(
  groups: readonly SeriesGroup[],
  page: number,
  pageSize: number,
): { readonly groups: PageGroup[]; readonly page: number } {
  const shown = pageOf(
    groups.flatMap((group) => group.rows),
    page,
    pageSize,
  )
  const onPage = new Set(shown.items.map((row) => row.id))
  return {
    page: shown.page,
    groups: groups.flatMap((group) => {
      const rows = group.rows.filter((row) => onPage.has(row.id))
      if (rows.length === 0) return []
      return [
        {
          ...group,
          rows,
          total: group.rows.length,
          continued: rows[0]?.id !== group.rows[0]?.id,
          continues: rows.at(-1)?.id !== group.rows.at(-1)?.id,
        },
      ]
    }),
  }
}

// ---- what a check of asset changes compares (D-159)

/**
 * What a check compares each version with: `previous` as the engine gave it on each row (its rule,
 * packages/core/src/minecraft/versionSeries.ts; the window never computes it again).
 */
export function previousVersions(
  rows: readonly Pick<VersionRow, 'id' | 'previous'>[],
): ReadonlyMap<string, string | null> {
  return new Map(rows.map((row) => [row.id, row.previous]))
}

/**
 * The versions a check of a whole series compares: every release and snapshot of it, whatever the
 * filters show, newest first and at most SCAN_MAX_VERSIONS; `left` says how many older ones are left out.
 */
export function seriesTargets(
  rows: readonly VersionRow[],
  series: string,
): { readonly versions: readonly string[]; readonly left: number } {
  const all = rows
    .filter((row) => row.series === series && takesPart(row))
    .sort((a, b) => time(b) - time(a))
    .map((row) => row.id)
  return { versions: all.slice(0, SCAN_MAX_VERSIONS), left: Math.max(0, all.length - SCAN_MAX_VERSIONS) }
}

/** A check asked, as the confirmation states it before anything is downloaded. */
export interface ScanPlan {
  /** The series asked as a whole, or null for one version. */
  readonly series: string | null
  /** The versions compared, newest first. */
  readonly versions: readonly string[]
  /** Older versions of the series left out of this check (above SCAN_MAX_VERSIONS). */
  readonly left: number
  /** Each version with the one it is compared with (null: none is earlier, it cannot be compared). */
  readonly pairs: readonly { readonly version: string; readonly against: string | null }[]
  /** Every version whose game files the check reads: those compared and those they are compared with. */
  readonly involved: readonly string[]
  /** Of those, the ones with nothing in the data folder yet: their files are downloaded. */
  readonly missing: readonly string[]
}

export function scanPlan(
  rows: readonly VersionRow[],
  previous: ReadonlyMap<string, string | null>,
  ask: { readonly series: string | null; readonly versions: readonly string[]; readonly left?: number },
): ScanPlan {
  const pairs = ask.versions.map((version) => ({ version, against: previous.get(version) ?? null }))
  const involved = [
    ...new Set(pairs.flatMap(({ version, against }) => (against === null ? [version] : [version, against]))),
  ]
  const byId = new Map(rows.map((row) => [row.id, row]))
  const missing = involved.filter((id) => {
    const row = byId.get(id)
    return row === undefined || !isInCache(row)
  })
  return { series: ask.series, versions: [...ask.versions], left: ask.left ?? 0, pairs, involved, missing }
}

/** The plan of a check of one version. */
export function versionPlan(
  rows: readonly VersionRow[],
  previous: ReadonlyMap<string, string | null>,
  version: string,
): ScanPlan {
  return scanPlan(rows, previous, { series: null, versions: [version] })
}

/** The plan of a check of a whole series. */
export function seriesPlan(
  rows: readonly VersionRow[],
  previous: ReadonlyMap<string, string | null>,
  series: string,
): ScanPlan {
  return scanPlan(rows, previous, { series, ...seriesTargets(rows, series) })
}

// ---- badges

export function supportBadge(status: VersionSupportStatus): StatusKind {
  switch (status) {
    case 'supported':
      return 'ok'
    case 'partial':
      return 'warning'
    case 'not-yet':
      return 'idle'
    case 'error':
      return 'error'
  }
}

export function changesBadge(change: AssetChangeClass): StatusKind {
  switch (change) {
    case 'unchanged':
      return 'ok'
    case 'new':
      return 'new'
    case 'modified':
      return 'changed'
    case 'adaptation':
      return 'warning'
  }
}

export function installBadge(install: (typeof INSTALL_STATES)[number]): StatusKind {
  switch (install) {
    case 'absent':
      return 'idle'
    case 'partial':
      return 'warning'
    case 'complete':
      return 'ok'
  }
}

export function gapBadge(status: (typeof WATCH_STATUSES)[number]): StatusKind {
  switch (status) {
    case 'up-to-date':
      return 'ok'
    case 'behind':
      return 'warning'
    case 'not-tracked':
      return 'idle'
  }
}

// ---- what is not offered, and why

/** Operations during which the engine refuses to clean the cache (cache.clean answers `busy`). */
export const CACHE_BUSY_KINDS: ReadonlySet<OperationSnapshot['kind']> = new Set([
  'generate',
  'preview',
  'regenerate',
  'install',
  'cache-clean',
  'scan',
  // Wave U7 (D-236): the comparator of two versions reads and fills the store of versions too.
  'compare',
])

/** Operations that prepare or play a game version. */
const GAME_KINDS: ReadonlySet<OperationSnapshot['kind']> = new Set(['generate', 'preview', 'regenerate'])

export interface VersionsContext {
  readonly licensed: boolean
  readonly active: readonly OperationSnapshot[]
  /** Versions an operation prepares, plays, installs or compares now. */
  readonly inUse: ReadonlySet<string>
  /** A session holds the lock of a game instance. */
  readonly instanceLocked: boolean
}

/**
 * The versions in use now: the ones being installed or compared (by the operations this window
 * started), the version of the game client running, and the version of each collection a game
 * operation works on (a preview may play another version: the client's version covers it while it runs).
 */
export function versionsInUse(input: {
  readonly active: readonly OperationSnapshot[]
  readonly collections: readonly CollectionRow[]
  readonly installs: Readonly<Record<string, string>>
  /** The versions each check of asset changes reads, by operation id. */
  readonly scans?: Readonly<Record<string, { readonly involved: readonly string[] }>>
  /** Wave U7 (D-236): the pair of each comparison of two versions, by operation id. */
  readonly compares?: Readonly<Record<string, { readonly older: string; readonly newer: string }>>
  readonly clientVersion: string | null
}): Set<string> {
  const used = new Set<string>()
  const running = new Set(input.active.map((operation) => operation.id))
  for (const [version, operationId] of Object.entries(input.installs)) if (running.has(operationId)) used.add(version)
  for (const [operationId, scan] of Object.entries(input.scans ?? {})) {
    if (running.has(operationId)) for (const version of scan.involved) used.add(version)
  }
  for (const [operationId, pair] of Object.entries(input.compares ?? {})) {
    if (running.has(operationId)) used.add(pair.older).add(pair.newer)
  }
  if (input.clientVersion !== null) used.add(input.clientVersion)
  for (const operation of input.active) {
    if (!GAME_KINDS.has(operation.kind) || operation.collectionId === null) continue
    const version = input.collections.find((row) => row.id === operation.collectionId)?.collection.minecraftVersion
    if (version !== null && version !== undefined) used.add(version)
  }
  return used
}

export type InstallBlock = 'license' | 'inUse' | 'cleaning'

/**
 * Why the install of a version that can be rendered is not offered, or null. A version that cannot be
 * rendered is not offered an install at all: its support status says why.
 */
export function installBlock(row: VersionRow, context: VersionsContext): InstallBlock | null {
  if (!context.licensed) return 'license'
  if (context.inUse.has(row.id)) return 'inUse'
  if (context.active.some((operation) => operation.kind === 'cache-clean')) return 'cleaning'
  return null
}

/** The install action's wording: a first install, the end of one left partial, or none. */
export function installAction(row: VersionRow): 'install' | 'complete' | null {
  if (!row.supported || row.install === 'complete') return null
  return row.install === 'partial' ? 'complete' : 'install'
}

export type ScanBlock = 'license' | 'cleaning' | 'scanning' | 'inUse'

/**
 * Why a check of asset changes is not offered, or null. It downloads game files: attested first; it
 * waits for a cleaning of the cache, for the check already running, and for any operation that uses
 * one of the versions it reads (`involved`).
 */
export function scanBlock(
  context: Pick<VersionsContext, 'licensed' | 'active' | 'inUse'>,
  involved: readonly string[] = [],
): ScanBlock | null {
  if (!context.licensed) return 'license'
  if (context.active.some((operation) => operation.kind === 'cache-clean')) return 'cleaning'
  if (context.active.some((operation) => operation.kind === 'scan')) return 'scanning'
  if (involved.some((version) => context.inUse.has(version))) return 'inUse'
  return null
}

export type RemoveBlock = 'notInCache' | 'inUse' | 'busy' | 'locked'

/** Why the removal of a version from the cache is not offered, or null. */
export function removeBlock(row: VersionRow, context: VersionsContext): RemoveBlock | null {
  if (row.bytes === null || row.bytes === 0) return 'notInCache'
  if (context.inUse.has(row.id)) return 'inUse'
  if (context.active.some((operation) => CACHE_BUSY_KINDS.has(operation.kind))) return 'busy'
  if (context.instanceLocked) return 'locked'
  return null
}

/** The page that shows a version in a filtered list, from 1; null when the filter hides it. */
export function pageWith(rows: readonly VersionRow[], id: string, pageSize: number): number | null {
  const index = rows.findIndex((row) => row.id === id)
  return index < 0 ? null : Math.floor(index / pageSize) + 1
}

// ---- the check of asset changes

export type ScanSnapshot = Extract<OperationSnapshot, { readonly kind: 'scan' }>

const isScan = (operation: OperationSnapshot): operation is ScanSnapshot => operation.kind === 'scan'

/**
 * The check the screen shows: the one running, else the last one that ended (`recent` is latest
 * first), unless the user put that one away.
 */
export function currentScan(
  active: readonly OperationSnapshot[],
  recent: readonly OperationSnapshot[],
  dismissed: string | null = null,
): ScanSnapshot | null {
  const running = active.find(isScan)
  if (running !== undefined) return running
  const last = recent.find(isScan) ?? null
  return last === null || last.id === dismissed ? null : last
}

/** Why the last check could not compare this version; null when it did, or never tried. */
export function scanFailure(scan: ScanSnapshot | null, version: string): string | null {
  if (scan?.state !== 'succeeded') return null
  return scan.result?.failed.find((item) => item.version === version)?.message ?? null
}

/** The results of a check by verdict, strongest first, each list newest version first. */
export function resultsByClass(
  result: Pick<VersionsScan, 'results'>,
  order: ReadonlyMap<string, number> = new Map(),
): { readonly change: AssetChangeClass; readonly versions: readonly AssetChangeSummary[] }[] {
  const strongest: readonly AssetChangeClass[] = ['adaptation', 'modified', 'new', 'unchanged']
  const rank = (summary: AssetChangeSummary): number => order.get(summary.version) ?? Number.MAX_SAFE_INTEGER
  return strongest.flatMap((change) => {
    const versions = result.results.filter((summary) => summary.class === change).sort((a, b) => rank(a) - rank(b))
    return versions.length === 0 ? [] : [{ change, versions }]
  })
}
