// What the Versions screen decides from the rows of the versions store, without React: the
// filters, the pages, which versions are in use, and why an install or a removal from the cache is
// not offered. The engine refuses the same cases; the window says it before the click.
import { type INSTALL_STATES, type WATCH_STATUSES } from '@mas/contracts'
import { type OperationSnapshot } from '@mas/contracts/ipc'
import { type StatusKind } from '../../components/StatusBadge.tsx'
import { type CollectionRow } from '../../state/collectionsStore.ts'
import { type VersionRow } from '../../state/versionsStore.ts'

export const VERSION_FILTERS = ['all', 'supported', 'installed'] as const
export type VersionFilter = (typeof VERSION_FILTERS)[number]

/** Versions shown on one page: the full catalog holds several hundred. */
export const VERSIONS_PAGE_SIZE = 20

/** A version is "installed" once some of it is in the data folder. */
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

export function pageCountOf(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(total / pageSize))
}

/** The items of one page; `page` counts from 1 and is brought back inside the pages. */
export function pageOf<T>(items: readonly T[], page: number, pageSize: number): { items: T[]; page: number } {
  const last = pageCountOf(items.length, pageSize)
  const shown = Math.min(Math.max(1, Math.trunc(page)), last)
  return { items: items.slice((shown - 1) * pageSize, shown * pageSize), page: shown }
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

/** Operations during which the engine refuses to clean the cache (cache.clean answers `busy`). */
export const CACHE_BUSY_KINDS: ReadonlySet<OperationSnapshot['kind']> = new Set([
  'generate',
  'preview',
  'regenerate',
  'install',
  'cache-clean',
])

/** Operations that prepare or play a game version. */
const GAME_KINDS: ReadonlySet<OperationSnapshot['kind']> = new Set(['generate', 'preview', 'regenerate'])

export interface VersionsContext {
  readonly licensed: boolean
  readonly active: readonly OperationSnapshot[]
  /** Versions an operation prepares, plays or installs now. */
  readonly inUse: ReadonlySet<string>
  /** A session holds the lock of a game instance. */
  readonly instanceLocked: boolean
}

/**
 * The versions in use now: the ones being installed, the version of the game client running, and
 * the version of each collection a game operation works on (a preview may play another version:
 * the client's version covers it while it runs).
 */
export function versionsInUse(input: {
  readonly active: readonly OperationSnapshot[]
  readonly collections: readonly CollectionRow[]
  readonly installs: Readonly<Record<string, string>>
  readonly clientVersion: string | null
}): Set<string> {
  const used = new Set<string>()
  const running = new Set(input.active.map((operation) => operation.id))
  for (const [version, operationId] of Object.entries(input.installs)) if (running.has(operationId)) used.add(version)
  if (input.clientVersion !== null) used.add(input.clientVersion)
  for (const operation of input.active) {
    if (!GAME_KINDS.has(operation.kind) || operation.collectionId === null) continue
    const version = input.collections.find((row) => row.id === operation.collectionId)?.collection.minecraftVersion
    if (version !== null && version !== undefined) used.add(version)
  }
  return used
}

export type InstallBlock = 'unsupported' | 'license' | 'inUse' | 'cleaning'

/** Why the install of a version is not offered, or null. A complete install is verified, not installed. */
export function installBlock(row: VersionRow, context: VersionsContext): InstallBlock | null {
  if (!row.supported) return 'unsupported'
  if (!context.licensed) return 'license'
  if (context.inUse.has(row.id)) return 'inUse'
  if (context.active.some((operation) => operation.kind === 'cache-clean')) return 'cleaning'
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

/** The install action's wording: a first install, or the end of one left partial. */
export function installAction(row: VersionRow): 'install' | 'complete' | null {
  if (row.install === 'complete') return null
  return row.install === 'partial' ? 'complete' : 'install'
}

/** The page that shows a version in a filtered list, from 1; null when the filter hides it. */
export function pageWith(rows: readonly VersionRow[], id: string, pageSize: number): number | null {
  const index = rows.findIndex((row) => row.id === id)
  return index < 0 ? null : Math.floor(index / pageSize) + 1
}
