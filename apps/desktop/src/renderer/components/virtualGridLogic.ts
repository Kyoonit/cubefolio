// Arithmetic of the virtualised grid (VirtualGrid.tsx): how many columns fit, how tall the whole grid
// is, which rows the window shows, and where the keyboard goes. Pure, so it is tested without a page.

export interface CellBox {
  readonly width: number
  readonly height: number
}

export interface GridMetrics {
  readonly columns: number
  readonly rows: number
  /** Height of one row plus the gap under it. */
  readonly rowStride: number
  /** Height reserved for the whole grid, every row counted, rendered or not. */
  readonly totalHeight: number
}

export interface VisibleRange {
  /** First row rendered, from 0. */
  readonly startRow: number
  /** Row after the last one rendered. */
  readonly endRow: number
  /** First element rendered, from 0. */
  readonly start: number
  /** Element after the last one rendered (`end - start` elements). */
  readonly end: number
}

export const EMPTY_RANGE: VisibleRange = { startRow: 0, endRow: 0, start: 0, end: 0 }

/** Columns of cells at least `cell` wide, `gap` apart, in `width`: one at least. */
export function columnsFor(width: number, cell: number, gap: number): number {
  if (!(width > 0) || !(cell > 0)) return 1
  return Math.max(1, Math.floor((width + gap) / (cell + gap)))
}

export function gridMetrics(count: number, width: number, cell: CellBox, gap: number): GridMetrics {
  const columns = columnsFor(width, cell.width, gap)
  const rows = count > 0 ? Math.ceil(count / columns) : 0
  return {
    columns,
    rows,
    rowStride: cell.height + gap,
    totalHeight: rows === 0 ? 0 : rows * cell.height + (rows - 1) * gap,
  }
}

export interface RangeInput {
  readonly count: number
  readonly metrics: GridMetrics
  /** Top and bottom of the window, in pixels from the top of the grid (negative above it). */
  readonly viewportTop: number
  readonly viewportBottom: number
  /** Rows rendered above and below the window, so a fast scroll does not show holes. */
  readonly overscan: number
}

/** The rows the window shows, plus the overscan; empty when the grid is out of sight. */
export function visibleRange({ count, metrics, viewportTop, viewportBottom, overscan }: RangeInput): VisibleRange {
  const { rows, columns, rowStride } = metrics
  if (count <= 0 || rows === 0 || !(rowStride > 0)) return EMPTY_RANGE
  const clampRow = (row: number): number => Math.max(0, Math.min(rows, row))
  const startRow = clampRow(Math.floor(viewportTop / rowStride) - overscan)
  const endRow = Math.max(startRow, clampRow(Math.ceil(viewportBottom / rowStride) + overscan))
  return { startRow, endRow, start: startRow * columns, end: Math.min(count, endRow * columns) }
}

export function sameRange(a: VisibleRange, b: VisibleRange): boolean {
  return a.startRow === b.startRow && a.endRow === b.endRow && a.start === b.start && a.end === b.end
}

/** Rows of margin: half a window, two rows at least. */
export function overscanRows(viewportHeight: number, rowStride: number): number {
  if (!(rowStride > 0)) return 2
  return Math.max(2, Math.ceil((viewportHeight * 0.5) / rowStride))
}

/** The rows to render: the visible ones and, if it lies elsewhere, the row of the active element. */
export function renderedRows(range: VisibleRange, activeRow: number | null): number[] {
  const rows: number[] = []
  for (let row = range.startRow; row < range.endRow; row += 1) rows.push(row)
  if (activeRow !== null && activeRow >= 0 && (activeRow < range.startRow || activeRow >= range.endRow)) {
    rows.push(activeRow)
    rows.sort((a, b) => a - b)
  }
  return rows
}

export type GridKey = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown' | 'Home' | 'End' | 'PageUp' | 'PageDown'

export const GRID_KEYS: readonly GridKey[] = [
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
  'PageUp',
  'PageDown',
]

export function isGridKey(key: string): key is GridKey {
  return (GRID_KEYS as readonly string[]).includes(key)
}

/**
 * Where a key moves from `index` in a grid of `columns` columns and `count` elements. Down from
 * the row above an incomplete last row lands on its last element; the edges hold.
 */
export function moveIndex(index: number, key: GridKey, columns: number, count: number, pageRows: number): number {
  if (count <= 0) return 0
  const last = count - 1
  const from = Math.max(0, Math.min(last, index))
  const lastRow = Math.floor(last / columns)
  const down = (rows: number): number => {
    const target = from + rows * columns
    if (target <= last) return target
    return Math.floor(from / columns) < lastRow ? last : from
  }
  switch (key) {
    case 'ArrowLeft':
      return Math.max(0, from - 1)
    case 'ArrowRight':
      return Math.min(last, from + 1)
    case 'ArrowUp':
      return from - columns >= 0 ? from - columns : from
    case 'ArrowDown':
      return down(1)
    case 'PageUp':
      return Math.max(from % columns, from - Math.max(1, pageRows) * columns)
    case 'PageDown':
      return down(Math.max(1, pageRows))
    case 'Home':
      return 0
    case 'End':
      return last
  }
}
