// A grid of thousands of cells virtualised on the scroll of the window (docs/UI_DESIGN.md, section
// 5, rule 2): the page scrolls, never the grid. The grid reserves the height of every row; only the
// rows in the window and a margin of half a window are in the page. Cells have a fixed size, one of
// three (the size of a Thumbnail), and as many columns as the width holds (ResizeObserver).
//
// Measures: one hidden cell gives the cell size (it follows the text size), the grid's own width
// gives the columns, and one getBoundingClientRect of the grid per animation frame while the window
// scrolls gives the rows: nothing is measured per cell. `onRangeChange(start, end)` says which
// elements are in the page (end excluded) so the screen can fetch their page of data;
// `renderItem(index)` may draw a loading cell (ThumbnailSkeleton) until it has.
//
// With `onActiveChange`, the grid is a list box with one tab stop: the arrows, Page Up, Page Down,
// Home and End move the active cell (the window follows it), Enter or a double click opens it.
import { type KeyboardEvent, type ReactNode, useEffect, useEffectEvent, useRef, useState } from 'react'
import { classNames } from './classNames.ts'
import { type ThumbnailSize } from './Thumbnail.tsx'
import {
  EMPTY_RANGE,
  gridMetrics,
  isGridKey,
  moveIndex,
  overscanRows,
  renderedRows,
  sameRange,
  visibleRange,
  type CellBox,
  type VisibleRange,
} from './virtualGridLogic.ts'

export interface VirtualGridProps {
  readonly count: number
  readonly renderItem: (index: number) => ReactNode
  /** The size of the cells: that of the Thumbnail they hold. */
  readonly cellSize?: ThumbnailSize
  /** A stable key for an element (its id); the index by default. */
  readonly itemKey?: (index: number) => string | number
  /** Called when the elements in the page change: `start` from 0, `end` excluded. */
  readonly onRangeChange?: (start: number, end: number) => void
  /** Names the grid ("Elements of the collection"). */
  readonly label: string
  /** Shown instead of the grid when it has no element (an EmptyState). */
  readonly empty?: ReactNode
  /** Pages of data are being fetched (aria-busy). */
  readonly busy?: boolean
  /** The active (selected) element; with `onActiveChange`, the grid is navigable. */
  readonly activeIndex?: number | null
  readonly onActiveChange?: (index: number) => void
  readonly onOpen?: (index: number) => void
  readonly className?: string
}

interface Measures {
  readonly width: number
  readonly cell: CellBox
  readonly gap: number
}

function sameMeasures(a: Measures | null, b: Measures): boolean {
  return (
    a !== null &&
    a.width === b.width &&
    a.cell.width === b.cell.width &&
    a.cell.height === b.cell.height &&
    a.gap === b.gap
  )
}

export function VirtualGrid({
  count,
  renderItem,
  cellSize = 'md',
  itemKey,
  onRangeChange,
  label,
  empty,
  busy = false,
  activeIndex = null,
  onActiveChange,
  onOpen,
  className,
}: VirtualGridProps) {
  const root = useRef<HTMLDivElement>(null)
  const sizer = useRef<HTMLDivElement>(null)
  const pendingFocus = useRef<number | null>(null)
  const [measures, setMeasures] = useState<Measures | null>(null)
  const [range, setRange] = useState<VisibleRange>(EMPTY_RANGE)
  const navigable = onActiveChange !== undefined
  const metrics = measures === null ? null : gridMetrics(count, measures.width, measures.cell, measures.gap)

  // Width of the grid and size of one cell: on mount and whenever either changes (window, text size).
  useEffect(() => {
    const grid = root.current
    const probe = sizer.current
    if (grid === null || probe === null || typeof ResizeObserver === 'undefined') return
    const measure = (): void => {
      const style = getComputedStyle(grid)
      const gap = Number.parseFloat(style.rowGap) || 0
      const next: Measures = {
        width: grid.clientWidth,
        cell: { width: probe.offsetWidth, height: probe.offsetHeight },
        gap,
      }
      setMeasures((current) => (sameMeasures(current, next) ? current : next))
    }
    const observer = new ResizeObserver(measure)
    observer.observe(grid)
    observer.observe(probe)
    return () => observer.disconnect()
  }, [])

  // Which rows the window shows: on scroll and resize, at most once per frame.
  const update = useEffectEvent(() => {
    const grid = root.current
    if (grid === null || metrics === null) return
    const top = grid.getBoundingClientRect().top
    const viewportHeight = window.innerHeight
    const next = visibleRange({
      count,
      metrics,
      viewportTop: -top,
      viewportBottom: viewportHeight - top,
      overscan: overscanRows(viewportHeight, metrics.rowStride),
    })
    setRange((current) => (sameRange(current, next) ? current : next))
  })
  const columns = metrics?.columns ?? 0
  const rowStride = metrics?.rowStride ?? 0
  useEffect(() => {
    let frame = 0
    const schedule = (): void => {
      if (frame !== 0) return
      frame = requestAnimationFrame(() => {
        frame = 0
        update()
      })
    }
    schedule()
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    // Content above the grid that grows or shrinks moves it without a scroll: the page's height says so.
    const page = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule)
    page?.observe(document.body)
    return () => {
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      page?.disconnect()
      if (frame !== 0) cancelAnimationFrame(frame)
    }
  }, [count, columns, rowStride])

  const reportRange = useEffectEvent((start: number, end: number) => onRangeChange?.(start, end))
  useEffect(() => {
    reportRange(range.start, range.end)
  }, [range.start, range.end])

  // The cell the keyboard moved to gets the focus once it is in the page, and the window follows it.
  useEffect(() => {
    const target = pendingFocus.current
    if (target === null || target !== activeIndex) return
    pendingFocus.current = null
    const cell = root.current?.querySelector<HTMLElement>(`[data-index="${target}"]`)
    if (cell === null || cell === undefined) return
    cell.focus({ preventScroll: true })
    cell.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeIndex])

  const clampedActive = activeIndex !== null && activeIndex >= 0 && activeIndex < count ? activeIndex : null
  const tabStop = clampedActive ?? (range.end > range.start ? range.start : null)
  const rows =
    metrics === null
      ? []
      : renderedRows(range, clampedActive === null || columns === 0 ? null : Math.floor(clampedActive / columns))

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!navigable || metrics === null || event.altKey || event.ctrlKey || event.metaKey) return
    const from = Number((event.target as HTMLElement).dataset['index'])
    if (!Number.isInteger(from)) return
    if (event.key === 'Enter') {
      if (onOpen !== undefined) {
        event.preventDefault()
        onOpen(from)
      }
      return
    }
    if (!isGridKey(event.key)) return
    event.preventDefault()
    const pageRows = Math.max(1, Math.floor(window.innerHeight / metrics.rowStride) - 1)
    const next = moveIndex(from, event.key, metrics.columns, count, pageRows)
    if (next === from) return
    pendingFocus.current = next
    onActiveChange(next)
  }

  // The grid stays in the page while empty (hidden), so that its measures follow it.
  return (
    <>
      {count === 0 ? empty : null}
      <div
        ref={root}
        className={classNames('mas-vgrid', `mas-vgrid--${cellSize}`, className)}
        role={navigable ? 'listbox' : 'list'}
        aria-label={label}
        aria-busy={busy || undefined}
        hidden={count === 0}
        data-count={count}
        data-columns={columns || undefined}
        style={{ blockSize: metrics === null || count === 0 ? undefined : `${metrics.totalHeight}px` }}
        onKeyDown={navigable ? onKeyDown : undefined}
      >
        <div ref={sizer} className="mas-vgrid__sizer" aria-hidden="true" />
        {metrics === null
          ? null
          : rows.map((row) => {
              const first = row * metrics.columns
              const last = Math.min(count, first + metrics.columns)
              const cells = Array.from({ length: Math.max(0, last - first) }, (_, offset) => {
                const index = first + offset
                const active = index === clampedActive
                return (
                  <div
                    key={itemKey === undefined ? index : itemKey(index)}
                    className="mas-vgrid__cell"
                    role={navigable ? 'option' : 'listitem'}
                    aria-posinset={index + 1}
                    aria-setsize={count}
                    aria-selected={navigable ? active : undefined}
                    tabIndex={navigable ? (index === tabStop ? 0 : -1) : undefined}
                    data-index={index}
                    onClick={navigable ? () => onActiveChange(index) : undefined}
                    onDoubleClick={onOpen === undefined ? undefined : () => onOpen(index)}
                  >
                    {renderItem(index)}
                  </div>
                )
              })
              return (
                <div
                  key={row}
                  className="mas-vgrid__row"
                  role="none"
                  style={{
                    insetBlockStart: `${row * metrics.rowStride}px`,
                    gridTemplateColumns: `repeat(${metrics.columns}, minmax(0, 1fr))`,
                  }}
                >
                  {cells}
                </div>
              )
            })}
      </div>
    </>
  )
}
