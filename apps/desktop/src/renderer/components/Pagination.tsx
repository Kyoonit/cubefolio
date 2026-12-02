// Pages of a long list (docs/UI_DESIGN.md, section 5, rule 2: a long table pages or stacks, it does
// not scroll inside): previous, the page numbers with gaps, next, and what the page holds. The
// current page is said, not a button (it would do nothing); the bar wraps onto more lines when
// narrow. Nothing is drawn for a single page unless the summary is asked for.
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { IconButton } from './Button.tsx'
import { pageItems, pageSlice, clampPage } from './paginationLogic.ts'

export interface PaginationProps {
  /** The current page, from 1. */
  readonly page: number
  readonly pageCount: number
  readonly onChange: (page: number) => void
  /** Names the navigation ("Pages of the journal"). */
  readonly label: string
  /** With `pageSize`: shows "21–40 of 312". */
  readonly totalItems?: number
  readonly pageSize?: number
  /** Pages shown on each side of the current one; 1 by default. */
  readonly siblings?: number
}

export function Pagination({ page, pageCount, onChange, label, totalItems, pageSize, siblings = 1 }: PaginationProps) {
  const { t, i18n } = useTranslation('components')
  const count = Math.max(1, Math.floor(pageCount))
  const current = clampPage(page, count)
  const number = new Intl.NumberFormat(i18n.language)
  const summary =
    totalItems !== undefined && pageSize !== undefined && totalItems > 0
      ? (() => {
          const slice = pageSlice(current, pageSize, totalItems)
          return t('pagination.summary', {
            start: number.format(slice.start + 1),
            end: number.format(slice.end),
            total: number.format(totalItems),
          })
        })()
      : null
  if (count <= 1 && summary === null) return null
  return (
    <nav className="mas-pages" aria-label={label}>
      {count > 1 ? (
        <ol className="mas-pages__list">
          <li>
            <IconButton
              icon={ChevronLeft}
              label={t('pagination.previous')}
              size="sm"
              variant="secondary"
              disabled={current === 1}
              onClick={() => onChange(current - 1)}
            />
          </li>
          {pageItems(current, count, siblings).map((item) =>
            item.kind === 'gap' ? (
              <li key={`gap-${item.key}`} className="mas-pages__gap" aria-hidden="true">
                …
              </li>
            ) : (
              <li key={item.page}>
                {item.page === current ? (
                  <span className="mas-pages__page mas-pages__page--current mas-num" aria-current="page">
                    {number.format(item.page)}
                  </span>
                ) : (
                  <button
                    type="button"
                    className="mas-pages__page mas-num"
                    aria-label={t('pagination.page', { page: number.format(item.page) })}
                    onClick={() => onChange(item.page)}
                  >
                    {number.format(item.page)}
                  </button>
                )}
              </li>
            ),
          )}
          <li>
            <IconButton
              icon={ChevronRight}
              label={t('pagination.next')}
              size="sm"
              variant="secondary"
              disabled={current === count}
              onClick={() => onChange(current + 1)}
            />
          </li>
        </ol>
      ) : null}
      {summary === null ? null : <p className="mas-pages__summary mas-num">{summary}</p>}
    </nav>
  )
}
