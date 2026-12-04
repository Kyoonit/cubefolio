// A list of records: a table while it fits its container, a stack of cards otherwise. "Fits" is
// measured, not guessed: the table needs at least its longest word per column (a word never splits
// over two lines, docs/UI_DESIGN.md), so the list becomes cards when the table, laid out at its
// narrowest, is still wider than its container, or when the container is under the breakpoint of
// `stackBelow` (in em, so 150 % text stacks sooner). It never scrolls sideways. A row opens through
// a real button in its primary cell, so the keyboard reaches it; the whole row is the click target.
// A long list is paged by the screen (no internal scrolling).
import { type ReactNode, useLayoutEffect, useRef } from 'react'
import { breakable } from './BreakableText.tsx'
import { classNames } from './classNames.ts'

export interface DataColumn<R> {
  readonly id: string
  readonly header: ReactNode
  readonly cell: (row: R) => ReactNode
  readonly align?: 'start' | 'end'
  /** Ids, versions, paths. */
  readonly mono?: boolean
  /** Numbers: tabular figures, aligned at the end. */
  readonly numeric?: boolean
  /** The cell that names the row: card title, and the button that opens the row. */
  readonly primary?: boolean
}

export interface DataListProps<R> {
  /** Names the table for assistive technologies. */
  readonly caption: string
  readonly columns: readonly DataColumn<R>[]
  readonly rows: readonly R[]
  readonly rowKey: (row: R) => string
  readonly onOpen?: (row: R) => void
  readonly selectedKey?: string | null
  /** Container width (em) under which rows become cards even when the table would fit. */
  readonly stackBelow?: 'sm' | 'md' | 'lg'
}

const STACK_BELOW_EM = { sm: 30, md: 44, lg: 58 } as const

export type DataListLayout = 'table' | 'cards'

/** Cards when the container is under the breakpoint, or when the table is wider than the container. */
export function dataListLayout(containerWidth: number, breakpoint: number, tableWidth: number): DataListLayout {
  return containerWidth < breakpoint || tableWidth > containerWidth + 0.5 ? 'cards' : 'table'
}

/** Lays the list out as a table, measures it, then keeps the table or switches to cards (no paint between). */
function fitLayout(list: HTMLElement, table: HTMLElement, stackBelow: keyof typeof STACK_BELOW_EM): void {
  list.dataset['layout'] = 'table'
  const width = list.clientWidth
  const breakpoint = STACK_BELOW_EM[stackBelow] * Number.parseFloat(getComputedStyle(list).fontSize)
  list.dataset['layout'] = dataListLayout(width, breakpoint, table.getBoundingClientRect().width)
}

function useFittedLayout(stackBelow: keyof typeof STACK_BELOW_EM) {
  const listRef = useRef<HTMLDivElement>(null)
  const tableRef = useRef<HTMLTableElement>(null)
  // Every render (rows and columns change the table's narrowest width), before the browser paints.
  useLayoutEffect(() => {
    const list = listRef.current
    const table = tableRef.current
    if (list !== null && table !== null) fitLayout(list, table, stackBelow)
  })
  // Later changes of width or text size: measured in the next frame (a change made inside the
  // observer's callback would resize what it observes).
  useLayoutEffect(() => {
    const list = listRef.current
    const table = tableRef.current
    if (list === null || table === null || typeof ResizeObserver === 'undefined') return
    let frame = 0
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => fitLayout(list, table, stackBelow))
    })
    observer.observe(list)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [stackBelow])
  return { listRef, tableRef }
}

export function DataList<R>({
  caption,
  columns,
  rows,
  rowKey,
  onOpen,
  selectedKey = null,
  stackBelow = 'md',
}: DataListProps<R>) {
  const { listRef, tableRef } = useFittedLayout(stackBelow)
  return (
    <div ref={listRef} className="mas-datalist">
      <table ref={tableRef} className="mas-datalist__table">
        <caption className="mas-visually-hidden">{caption}</caption>
        <thead className="mas-datalist__head">
          <tr>
            {columns.map((column) => (
              <th key={column.id} scope="col" className={classNames('mas-datalist__th', cellClass(column))}>
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const key = rowKey(row)
            const selected = key === selectedKey
            return (
              <tr
                key={key}
                className={classNames('mas-datalist__row', onOpen !== undefined && 'mas-datalist__row--open')}
                data-selected={selected || undefined}
              >
                {columns.map((column) => (
                  <td
                    key={column.id}
                    className={classNames(
                      'mas-datalist__td',
                      column.primary === true && 'mas-datalist__td--primary',
                      cellClass(column),
                    )}
                  >
                    {column.primary === true ? null : (
                      <span className="mas-datalist__label" aria-hidden="true">
                        {column.header}
                      </span>
                    )}
                    <span className="mas-datalist__value">
                      {column.primary === true && onOpen !== undefined ? (
                        <button
                          type="button"
                          className="mas-datalist__open"
                          aria-current={selected || undefined}
                          onClick={() => onOpen(row)}
                        >
                          {column.cell(row)}
                        </button>
                      ) : column.mono === true ? (
                        breakable(column.cell(row))
                      ) : (
                        column.cell(row)
                      )}
                    </span>
                  </td>
                ))}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function cellClass<R>(column: DataColumn<R>): string {
  return classNames(
    (column.align === 'end' || column.numeric === true) && 'mas-datalist__cell--end',
    column.numeric === true && 'mas-num',
    column.mono === true && 'mas-mono',
  )
}
