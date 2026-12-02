// A list of element keys of a report, fifty a page: a report of a full generation can list
// thousands of them, and the page never holds a scrolling frame.
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Pagination } from '../../components/Pagination.tsx'
import { pageCountOf, pageOf } from '../versions/versionsLogic.ts'
import { KEYS_PAGE_SIZE } from './reportsLogic.ts'
import './reports.css'

export interface KeyListProps<T> {
  readonly items: readonly T[]
  readonly itemKey: (item: T) => string
  readonly render: (item: T) => ReactNode
  /** Names the list and its pages for assistive technologies. */
  readonly label: string
  /** One key a line with its details, or keys side by side. */
  readonly layout?: 'grid' | 'rows'
}

export function KeyList<T>({ items, itemKey, render, label, layout = 'grid' }: KeyListProps<T>) {
  const { t } = useTranslation('reports')
  const [page, setPage] = useState(1)
  const shown = pageOf(items, page, KEYS_PAGE_SIZE)
  return (
    <div className="mas-reports-keys">
      <ul className={layout === 'grid' ? 'mas-reports-keys__grid' : 'mas-reports-keys__rows'} aria-label={label}>
        {shown.items.map((item) => (
          <li key={itemKey(item)} className="mas-reports-keys__item">
            {render(item)}
          </li>
        ))}
      </ul>
      <Pagination
        page={shown.page}
        pageCount={pageCountOf(items.length, KEYS_PAGE_SIZE)}
        onChange={setPage}
        label={t('report.pagesOf', { list: label })}
        totalItems={items.length}
        pageSize={KEYS_PAGE_SIZE}
      />
    </div>
  )
}
