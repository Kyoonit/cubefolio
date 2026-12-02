// Pages of a long list (the journal, the reports): which page buttons to show, with gaps, and which
// elements a page holds. Pages count from 1. Pure, tested without a page.

export type PageItem = { readonly kind: 'page'; readonly page: number } | { readonly kind: 'gap'; readonly key: string }

export function pageCount(totalItems: number, pageSize: number): number {
  if (!(pageSize > 0) || !(totalItems > 0)) return 1
  return Math.ceil(totalItems / pageSize)
}

export function clampPage(page: number, count: number): number {
  if (!Number.isFinite(page)) return 1
  return Math.max(1, Math.min(Math.max(1, count), Math.round(page)))
}

/**
 * The buttons of a pagination: the first and last pages, the current one and `siblings` on each
 * side, a gap where pages are left out. Seven pages or fewer are all shown; the number of items
 * stays the same from one page to the next, so the bar does not jump.
 */
export function pageItems(current: number, count: number, siblings = 1): PageItem[] {
  const total = Math.max(1, Math.floor(count))
  const page = clampPage(current, total)
  const slots = 2 * siblings + 5
  if (total <= slots) return Array.from({ length: total }, (_, index) => ({ kind: 'page', page: index + 1 }))
  const items: PageItem[] = []
  const pages = (from: number, to: number): void => {
    for (let value = from; value <= to; value += 1) items.push({ kind: 'page', page: value })
  }
  const windowStart = Math.max(2, page - siblings)
  const windowEnd = Math.min(total - 1, page + siblings)
  const showStartGap = windowStart > 3
  const showEndGap = windowEnd < total - 2
  if (!showStartGap) {
    pages(1, slots - 2)
    items.push({ kind: 'gap', key: 'end' })
    pages(total, total)
  } else if (!showEndGap) {
    pages(1, 1)
    items.push({ kind: 'gap', key: 'start' })
    pages(total - (slots - 3), total)
  } else {
    pages(1, 1)
    items.push({ kind: 'gap', key: 'start' })
    pages(windowStart, windowEnd)
    items.push({ kind: 'gap', key: 'end' })
    pages(total, total)
  }
  return items
}

/** The elements of a page: `start` from 0, `end` excluded, both within the list. */
export function pageSlice(page: number, pageSize: number, totalItems: number): { start: number; end: number } {
  const total = Math.max(0, totalItems)
  const size = Math.max(1, pageSize)
  const start = Math.min(total, (clampPage(page, pageCount(total, size)) - 1) * size)
  return { start, end: Math.min(total, start + size) }
}
