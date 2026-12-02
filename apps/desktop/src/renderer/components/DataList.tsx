// A list of records: a table while its container is wide enough, a stack of cards below that (a
// container query, so it also stacks at 150 % text). It never scrolls sideways: cells wrap. A row
// opens through a real button in its primary cell, so the keyboard reaches it; the whole row is the
// click target. A long list is paged by the screen (no internal scrolling).
import { type ReactNode } from 'react'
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
  /** Container width under which rows become cards. More columns need a wider breakpoint. */
  readonly stackBelow?: 'sm' | 'md' | 'lg'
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
  return (
    <div className={classNames('mas-datalist', `mas-datalist--stack-${stackBelow}`)}>
      <table className="mas-datalist__table">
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
