// What the comparator of two versions decides, without React (wave U7, D-236): the pair it opens on,
// what a comparison reads and may download, why it is not offered, the comparison the screen shows,
// and the filters and pages of its files. The engine refuses the same cases; the window says them
// before the click.
import { type ImageFacts, type VersionsDiffFile } from '@mas/contracts'
import { type OperationSnapshot } from '@mas/contracts/ipc'
import { type StatusKind } from '../../components/StatusBadge.tsx'
import { type VersionRow } from '../../state/versionsStore.ts'
import { isInCache, pageOf, type VersionsContext } from './versionsLogic.ts'

export type CompareSnapshot = Extract<OperationSnapshot, { readonly kind: 'compare' }>

/** Files shown on one page of a comparison: a comparison of two distant versions lists thousands. */
export const COMPARE_PAGE_SIZE = 50

export const COMPARE_CHANGE_FILTERS = ['all', 'added', 'modified', 'removed'] as const
export type CompareChangeFilter = (typeof COMPARE_CHANGE_FILTERS)[number]

export interface CompareFilters {
  readonly change: CompareChangeFilter
  /** Only the images whose width or height changed. */
  readonly dimensions: boolean
  /** Only the images whose kind of transparency changed. */
  readonly transparency: boolean
}

export const NO_FILTERS: CompareFilters = { change: 'all', dimensions: false, transparency: false }

// ---- the pair

export interface ComparePair {
  readonly older: string
  readonly newer: string
}

const time = (row: Pick<VersionRow, 'releaseTime'>): number => Date.parse(row.releaseTime)

/**
 * The pair the screen opens on: the latest release and the release before it (the newest two rows
 * otherwise). Null without two versions.
 */
export function defaultPair(rows: readonly VersionRow[], latestRelease: string | null): ComparePair | null {
  if (rows.length < 2) return null
  const known = new Set(rows.map((row) => row.id))
  const sorted = [...rows].sort((a, b) => time(b) - time(a))
  const releases = sorted.filter((row) => row.type === 'release')
  const newer = latestRelease !== null && known.has(latestRelease) ? latestRelease : (sorted[0]?.id ?? null)
  if (newer === null) return null
  const newerRow = rows.find((row) => row.id === newer)
  const older =
    releases.find((row) => row.id !== newer && newerRow !== undefined && time(row) < time(newerRow))?.id ??
    sorted.find((row) => row.id !== newer)?.id ??
    null
  return older === null ? null : { older, newer }
}

/**
 * One side of a PNG in a comparison (D-236): its facts, `absent` where the file is not in that version
 * (the side an addition or a removal lacks), `unreadable` where it is but could not be decoded (the
 * contract gives null for both; `problem` says why).
 */
export function imageSide(file: VersionsDiffFile, side: 'before' | 'after'): ImageFacts | 'absent' | 'unreadable' {
  const facts = file.image?.[side] ?? null
  if (facts !== null) return facts
  const present = side === 'before' ? file.change !== 'added' : file.change !== 'removed'
  return present ? 'unreadable' : 'absent'
}

/** The older version came out after the newer one: the comparison reads them the other way round. */
export function isReversed(rows: readonly VersionRow[], pair: ComparePair): boolean {
  const older = rows.find((row) => row.id === pair.older)
  const newer = rows.find((row) => row.id === pair.newer)
  return older !== undefined && newer !== undefined && time(older) > time(newer)
}

export function swapped(pair: ComparePair): ComparePair {
  return { older: pair.newer, newer: pair.older }
}

/** The versions of the pair with nothing in the data folder yet: their game files are downloaded. */
export function missingOf(rows: readonly VersionRow[], pair: ComparePair): string[] {
  const byId = new Map(rows.map((row) => [row.id, row]))
  return [pair.older, pair.newer].filter((id) => {
    const row = byId.get(id)
    return row === undefined || !isInCache(row)
  })
}

export type CompareBlock = 'same' | 'license' | 'cleaning' | 'comparing' | 'inUse'

/**
 * Why a comparison is not offered, or null: the same version twice; no attestation (it downloads game
 * files); a cleaning of the cache, a check or another comparison running; an operation using one of the two.
 */
export function compareBlock(
  context: Pick<VersionsContext, 'licensed' | 'active' | 'inUse'>,
  pair: ComparePair,
): CompareBlock | null {
  if (pair.older === pair.newer) return 'same'
  if (!context.licensed) return 'license'
  if (context.active.some((operation) => operation.kind === 'cache-clean')) return 'cleaning'
  if (context.active.some((operation) => operation.kind === 'compare' || operation.kind === 'scan')) return 'comparing'
  if (context.inUse.has(pair.older) || context.inUse.has(pair.newer)) return 'inUse'
  return null
}

// ---- the comparison shown

const isCompare = (operation: OperationSnapshot): operation is CompareSnapshot => operation.kind === 'compare'

/** The comparison running, else the last one that ended (`recent` is latest first), unless put away. */
export function currentCompare(
  active: readonly OperationSnapshot[],
  recent: readonly OperationSnapshot[],
  dismissed: string | null = null,
): CompareSnapshot | null {
  const running = active.find(isCompare)
  if (running !== undefined) return running
  const last = recent.find(isCompare) ?? null
  return last === null || last.id === dismissed ? null : last
}

export function compareStatus(operation: CompareSnapshot): StatusKind {
  switch (operation.state) {
    case 'running':
      return 'running'
    case 'succeeded':
      return 'ok'
    case 'cancelled':
      return 'cancelled'
    case 'interrupted':
      return 'warning'
    case 'failed':
      return 'error'
  }
}

// ---- the files

export function changeBadge(change: VersionsDiffFile['change']): StatusKind {
  switch (change) {
    case 'added':
      return 'new'
    case 'modified':
      return 'changed'
    case 'removed':
      return 'removed'
  }
}

export function filterFiles(files: readonly VersionsDiffFile[], filters: CompareFilters): VersionsDiffFile[] {
  return files.filter(
    (file) =>
      (filters.change === 'all' || file.change === filters.change) &&
      (!filters.dimensions || file.image?.dimensions === 'changed') &&
      (!filters.transparency || file.image?.transparency === 'changed'),
  )
}

export interface FileCounts {
  readonly all: number
  readonly added: number
  readonly modified: number
  readonly removed: number
  /** PNG files, with facts or not. */
  readonly images: number
  readonly dimensions: number
  readonly transparency: number
  /** PNG files of which a side could not be read. */
  readonly problems: number
}

export function fileCounts(files: readonly VersionsDiffFile[]): FileCounts {
  const count = (keep: (file: VersionsDiffFile) => boolean): number => files.filter(keep).length
  return {
    all: files.length,
    added: count((file) => file.change === 'added'),
    modified: count((file) => file.change === 'modified'),
    removed: count((file) => file.change === 'removed'),
    images: count((file) => file.image !== undefined),
    dimensions: count((file) => file.image?.dimensions === 'changed'),
    transparency: count((file) => file.image?.transparency === 'changed'),
    problems: count((file) => (file.image?.problem ?? null) !== null),
  }
}

/** One page of the files filtered; `page` counts from 1 and is brought back inside the pages. */
export function filesPage(
  files: readonly VersionsDiffFile[],
  filters: CompareFilters,
  page: number,
): { readonly items: VersionsDiffFile[]; readonly page: number; readonly total: number; readonly pageCount: number } {
  const filtered = filterFiles(files, filters)
  const shown = pageOf(filtered, page, COMPARE_PAGE_SIZE)
  return {
    items: shown.items,
    page: shown.page,
    total: filtered.length,
    pageCount: Math.max(1, Math.ceil(filtered.length / COMPARE_PAGE_SIZE)),
  }
}
