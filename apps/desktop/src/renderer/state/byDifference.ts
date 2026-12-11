// D-249: decide by difference. A modified element of a preview carries the share of its pixels that
// differ from the image in the collection (`comparison.differentPercent` of its plan entry, which the
// window receives for every element but the unchanged ones). The plan's list in Updates and the
// review order the modified elements by that share; the review decides the pending ones within a
// threshold at once and walks only the others. Pure, without React: the decisions store and the
// Updates screens share these rules, and the tests read them.
import { type PlanDecision } from '@mas/contracts'

/** What these rules read of a plan entry (an entry of `UpdateShow.plan.entries`). */
export interface DifferenceEntry {
  readonly key: string
  readonly class: string
  readonly decision: PlanDecision | null
  readonly comparison: { readonly differentPercent: number | null } | null
}

/** The plan's own order, the least different first, or the most different first. */
export const DIFFERENCE_ORDERS = ['plan', 'ascending', 'descending'] as const
export type DifferenceOrder = (typeof DIFFERENCE_ORDERS)[number]

/**
 * The thresholds offered, in % of the pixels. Under the default profile an image within 0.1 % is
 * already equivalent (unchanged, not listed): every modified element differs by more.
 */
export const DIFFERENCE_THRESHOLDS = [0.5, 1, 2, 5] as const
export const DEFAULT_DIFFERENCE_THRESHOLD = 0.5

/** The share is compared as the window writes it (`{{percent, number}}`: three decimals at most). */
const SHOWN = 1000

/** The share of differing pixels of a modified element, as shown; null for any other or without a measure. */
export function differenceOf(entry: DifferenceEntry): number | null {
  if (entry.class !== 'updated') return null
  const percent = entry.comparison?.differentPercent ?? null
  return percent === null ? null : Math.round(percent * SHOWN) / SHOWN
}

/** At least one modified element has a measure: ordering and a threshold mean something. */
export function hasDifferences(entries: readonly DifferenceEntry[]): boolean {
  return entries.some((entry) => differenceOf(entry) !== null)
}

/**
 * The entries in the order asked. Measured ones by their share (equal shares keep the plan's order),
 * then every entry without a measure (new elements, sizes that changed) in the plan's order.
 */
export function orderByDifference<T extends DifferenceEntry>(entries: readonly T[], order: DifferenceOrder): T[] {
  if (order === 'plan') return [...entries]
  const measured: { readonly entry: T; readonly share: number }[] = []
  const others: T[] = []
  for (const entry of entries) {
    const share = differenceOf(entry)
    if (share === null) others.push(entry)
    else measured.push({ entry, share })
  }
  const sign = order === 'ascending' ? 1 : -1
  // Array.prototype.sort is stable: equal shares keep their order.
  measured.sort((a, b) => sign * (a.share - b.share))
  return [...measured.map((item) => item.entry), ...others]
}

/** A modified element whose share is at most the threshold. */
export function isWithin(entry: DifferenceEntry, threshold: number): boolean {
  const share = differenceOf(entry)
  return share !== null && share <= threshold
}

/** A modified element to check by eye: it differs by more, or has no measure (its size changed). */
export function isBeyond(entry: DifferenceEntry, threshold: number): boolean {
  return entry.class === 'updated' && !isWithin(entry, threshold)
}

/** The keys of the pending modified elements within the threshold, in the plan's order. */
export function pendingWithin(entries: readonly DifferenceEntry[], threshold: number): string[] {
  return entries.filter((entry) => entry.decision === 'pending' && isWithin(entry, threshold)).map((entry) => entry.key)
}
