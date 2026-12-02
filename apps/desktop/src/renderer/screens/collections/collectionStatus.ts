// How a collection's status is drawn: a badge (colour, icon) and its words. The engine derives the
// status (problem, recovering, staged, empty, frozen, ready); `mas watch check` adds, for a current
// collection, whether a newer stable version came out ("behind") or not ("up to date").
import { type WATCH_STATUSES } from '@mas/contracts'
import { type CollectionStatus } from '@mas/contracts/ipc'
import { type StatusKind } from '../../components/StatusBadge.tsx'

export type WatchStatus = (typeof WATCH_STATUSES)[number]

export interface StatusView {
  readonly badge: StatusKind
  /** Key in the collections namespace. */
  readonly key: string
}

const STATUS_VIEWS: Readonly<Record<CollectionStatus, StatusView>> = {
  problem: { badge: 'error', key: 'status.problem' },
  recovering: { badge: 'warning', key: 'status.recovering' },
  staged: { badge: 'changed', key: 'status.staged' },
  empty: { badge: 'idle', key: 'status.empty' },
  frozen: { badge: 'frozen', key: 'status.frozen' },
  ready: { badge: 'ok', key: 'status.ready' },
}

/** The badge of a status; a ready collection says whether it follows the latest stable version. */
export function statusView(status: CollectionStatus, watch: WatchStatus | null = null): StatusView {
  if (status === 'ready' && watch === 'behind') return { badge: 'new', key: 'status.behind' }
  if (status === 'ready' && watch === 'up-to-date') return { badge: 'ok', key: 'status.upToDate' }
  return STATUS_VIEWS[status]
}

/** The order of the list's filters and counts: what needs the user first. */
export const STATUS_ORDER: readonly CollectionStatus[] = ['problem', 'recovering', 'staged', 'empty', 'frozen', 'ready']
