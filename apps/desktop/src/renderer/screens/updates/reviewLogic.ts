// What the review of a waiting update shows (wave 08, section 6.2), computed without React: where
// the review stands (loading, nothing waiting, an element under review, the end), the images of the
// element compared, the words of its decision and of the undo, and the grouped actions offered.
// Lines are keys of the `updates` namespace with their values; the screen translates them.
import { parseAssetKey, type PlanDecision } from '@mas/contracts'
import { type StatusKind } from '../../components/StatusBadge.tsx'
import {
  type DecisionAction,
  type DecisionsStoreState,
  type PlanEntryView,
  type ReviewClass,
  type ReviewFilter,
  type TakenDecision,
} from '../../state/decisionsStore.ts'
import { type Line } from './updatesLogic.ts'

const line = (key: string, values: Record<string, string | number> = {}): Line => ({ key, values })

/** Where the review stands. */
export type ReviewPhase =
  /** The staging area is read for the first time. */
  | 'loading'
  /** It could not be read (the error is in the state). */
  | 'error'
  /** Nothing waits in the staging area of this collection. */
  | 'nothing'
  /** A plan waits but is not staged (cut while rendering): the Updates screen resumes or discards it. */
  | 'not-staged'
  /** The plan holds nothing to decide (only removed or failed elements). */
  | 'empty'
  /** The filter leaves nothing to show (another filter does). */
  | 'filter-empty'
  /** Every element shown was passed: the integration is next. */
  | 'finished'
  | 'reviewing'

export function reviewPhase(state: DecisionsStoreState): ReviewPhase {
  const { staged } = state
  if (staged.data === null) {
    if (staged.status === 'error') return 'error'
    return staged.status === 'ready' ? 'nothing' : 'loading'
  }
  const plan = staged.data.plan
  if (plan === null) return 'nothing'
  if (plan.status !== 'staged') return 'not-staged'
  if (state.counts.all.total === 0) return 'empty'
  if (state.review.length === 0) return 'filter-empty'
  if (state.position >= state.review.length) return 'finished'
  return 'reviewing'
}

/** An image of the staging area: `NEW/26.4/blocks/stone.png` → area NEW, path `26.4/blocks/stone.png`. */
export interface AreaImage {
  readonly area: 'NEW' | 'UPDATED' | 'LIBRARY'
  readonly path: string
}

export function stagedImage(staged: string | null): AreaImage | null {
  if (staged === null) return null
  const normalized = staged.replaceAll('\\', '/')
  const slash = normalized.indexOf('/')
  if (slash <= 0) return null
  const area = normalized.slice(0, slash)
  const path = normalized.slice(slash + 1)
  if ((area !== 'NEW' && area !== 'UPDATED') || path === '') return null
  return { area, path }
}

/** The images an element is reviewed with: the one in the collection now (updated only) and the new one. */
export interface ReviewImages {
  readonly current: AreaImage | null
  readonly next: AreaImage | null
}

export function reviewImages(entry: PlanEntryView): ReviewImages {
  const next = stagedImage(entry.staged)
  const current = entry.class === 'updated' ? { area: 'LIBRARY' as const, path: entry.path } : null
  return { current, next }
}

/** The parts of an element's key shown with it; null for a key the window cannot read. */
export interface EntryName {
  readonly id: string
  readonly variant: string | null
  readonly render: string
}

export function entryName(key: string): EntryName | null {
  try {
    const parts = parseAssetKey(key)
    return { id: parts.id, variant: parts.variant, render: parts.render }
  } catch {
    return null
  }
}

/** "3 of 12" while reviewing; null at the end or with nothing to show. */
export function positionLine(state: DecisionsStoreState): Line | null {
  if (state.position >= state.review.length) return null
  return line('review.position', { index: state.position + 1, total: state.review.length })
}

export function decisionBadge(decision: PlanDecision | null): StatusKind {
  if (decision === 'accepted') return 'ok'
  if (decision === 'rejected') return 'cancelled'
  return 'idle'
}

export function classBadge(planClass: PlanEntryView['class']): StatusKind {
  if (planClass === 'new') return 'new'
  if (planClass === 'updated') return 'changed'
  if (planClass === 'removed') return 'removed'
  if (planClass === 'failed') return 'error'
  return 'idle'
}

/** What the pixel comparison of an updated element found, when there is one. */
export function comparisonLine(entry: PlanEntryView): Line | null {
  const comparison = entry.comparison
  if (comparison === null) return null
  if (comparison.result === 'different' && comparison.differentPercent !== null) {
    return line('review.comparison.differentPercent', { percent: comparison.differentPercent })
  }
  return line(`review.comparison.${comparison.result}`)
}

/** The label of the undo button: what the next undo takes back. */
export function undoLine(action: DecisionAction): Line {
  switch (action.kind) {
    case 'one':
      return line(`review.undo.one.${action.decision}`)
    case 'class':
      return line(`review.undo.class.${action.class}.${action.decision}`, { count: action.count })
    case 'keys':
      return line(`review.undo.keys.${action.decision}`, { count: action.count })
  }
}

/** A grouped action of the review, each confirmed before it is sent. */
export type GroupAction =
  | { readonly kind: 'class'; readonly class: ReviewClass; readonly decision: TakenDecision; readonly count: number }
  | {
      readonly kind: 'pending'
      readonly filter: ReviewFilter
      readonly decision: TakenDecision
      readonly keys: readonly string[]
    }

/** The keys still pending among the elements the filter shows. */
export function pendingKeys(review: readonly PlanEntryView[]): string[] {
  return review.filter((entry) => entry.decision === 'pending').map((entry) => entry.key)
}

/**
 * The grouped actions offered: accept or reject every element of a class (earlier decisions
 * included), and accept or reject the elements still pending in the current filter.
 */
export function groupActions(state: DecisionsStoreState): GroupAction[] {
  const actions: GroupAction[] = []
  for (const reviewClass of ['new', 'updated'] as const) {
    const total = state.counts[reviewClass].total
    if (total === 0) continue
    for (const decision of ['accepted', 'rejected'] as const) {
      actions.push({ kind: 'class', class: reviewClass, decision, count: total })
    }
  }
  const keys = pendingKeys(state.review)
  if (keys.length > 0) {
    for (const decision of ['accepted', 'rejected'] as const) {
      actions.push({ kind: 'pending', filter: state.filter, decision, keys })
    }
  }
  return actions
}

export function groupActionId(action: GroupAction): string {
  return action.kind === 'class'
    ? `class-${action.class}-${action.decision}`
    : `pending-${action.filter}-${action.decision}`
}

export function groupActionLine(action: GroupAction): Line {
  return action.kind === 'class'
    ? line(`review.group.class.${action.class}.${action.decision}`, { count: action.count })
    : line(`review.group.pending.${action.filter}.${action.decision}`, { count: action.keys.length })
}

/** What a grouped action changes, and what it does not, for its confirmation. */
export function groupActionImpact(action: GroupAction): { readonly affects: Line[]; readonly untouched: Line[] } {
  const count = action.kind === 'class' ? action.count : action.keys.length
  const affects = [line(`review.groupImpact.${action.decision}`, { count })]
  if (action.kind === 'class') affects.push(line('review.groupImpact.overrides'))
  return {
    affects,
    untouched: [line('review.groupImpact.library'), line('review.groupImpact.undo')],
  }
}

/** What the end of the review says: the decisions taken and what integrating would do with them. */
export function finishedLines(state: DecisionsStoreState): Line[] {
  const { all } = state.counts
  const lines = [line('review.finished.accepted', { count: all.accepted })]
  lines.push(line('review.finished.rejected', { count: all.rejected }))
  if (all.pending > 0) lines.push(line('review.finished.pending', { count: all.pending }))
  return lines
}

/** The keys of the review, for the shortcuts help (the same combinations as the screen listens to). */
export const REVIEW_SHORTCUTS = [
  { id: 'accept', keys: 'a' },
  { id: 'reject', keys: 'r' },
  { id: 'skip', keys: 's' },
  { id: 'previous', keys: 'arrowleft' },
  { id: 'next', keys: 'arrowright' },
  { id: 'undo', keys: ['u', 'ctrl+z'] },
] as const
