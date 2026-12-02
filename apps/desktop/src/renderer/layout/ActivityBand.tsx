// The activity band (docs/UI_DESIGN.md, section 2; wave 07, section 6.5): every engine operation
// under way or just ended (name, stage, progress, error), stuck to the bottom of the window and
// folded away when nothing runs. A click on an operation leads to its screen. It shows the first
// `maxVisible` operations and counts the others (no internal scrolling).
import { type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ProgressBar } from '../components/ProgressBar.tsx'
import { StatusBadge, type StatusKind } from '../components/StatusBadge.tsx'
import { classNames } from '../components/classNames.ts'

export type ActivityState = 'running' | 'succeeded' | 'failed' | 'cancelled' | 'interrupted'

const STATE_STATUS: Readonly<Record<ActivityState, StatusKind>> = {
  running: 'running',
  succeeded: 'ok',
  failed: 'error',
  cancelled: 'cancelled',
  interrupted: 'paused',
}

export interface ActivityItem {
  readonly id: string
  /** What runs ("Generate · My blocks 1.21"). */
  readonly title: ReactNode
  readonly state: ActivityState
  /** The state in words ("Running", "Failed"): shown next to its colour and icon. */
  readonly stateLabel: string
  /** The stage in words ("Rendering"). */
  readonly stage: ReactNode
  /** Done and total (null while unknown); null when the operation has no measurable progress. */
  readonly progress: { readonly done: number; readonly total: number | null; readonly text: string } | null
  /** What went wrong, for a failed or interrupted operation. */
  readonly error?: ReactNode
  /** Leads to the screen of the operation; without it the row is not clickable. */
  readonly onOpen?: () => void
}

export interface ActivityBandProps {
  readonly items: readonly ActivityItem[]
  readonly maxVisible?: number
}

export function ActivityBand({ items, maxVisible = 3 }: ActivityBandProps) {
  const { t } = useTranslation('components')
  if (items.length === 0) return null
  const shown = items.slice(0, maxVisible)
  const hidden = items.length - shown.length
  return (
    <section className="mas-activity" aria-label={t('activity.label')}>
      <ul className="mas-activity__list">
        {shown.map((item) => (
          <li key={item.id} className={classNames('mas-activity__item', `mas-activity__item--${item.state}`)}>
            <ActivityRow item={item} />
          </li>
        ))}
      </ul>
      {hidden > 0 ? <p className="mas-activity__more mas-num">{t('activity.more', { count: hidden })}</p> : null}
      {/* Drawn only in a short window (layout.css): the band folds to its first operation and counts the others. */}
      {items.length > 1 ? (
        <p className="mas-activity__rest mas-num">{t('activity.more', { count: items.length - 1 })}</p>
      ) : null}
    </section>
  )
}

function ActivityRow({ item }: { readonly item: ActivityItem }) {
  return (
    <div className={classNames('mas-activity__row', item.onOpen !== undefined && 'mas-activity__row--open')}>
      <span className="mas-activity__head">
        <StatusBadge status={STATE_STATUS[item.state]}>{item.stateLabel}</StatusBadge>
        {item.onOpen === undefined ? (
          <span className="mas-activity__title">{item.title}</span>
        ) : (
          <button type="button" className="mas-activity__title mas-activity__open" onClick={item.onOpen}>
            {item.title}
          </button>
        )}
        <span className="mas-activity__stage">{item.stage}</span>
      </span>
      {item.progress === null ? null : (
        <div className="mas-activity__progress">
          <ProgressBar
            label={item.title}
            value={item.progress.total === null ? null : item.progress.done}
            max={item.progress.total ?? 1}
            valueText={item.progress.text}
            tone={item.state === 'failed' ? 'danger' : item.state === 'running' ? 'accent' : 'neutral'}
            compact
          />
          <span className="mas-activity__count mas-num" aria-hidden="true">
            {item.progress.text}
          </span>
        </div>
      )}
      {item.error === undefined ? null : <span className="mas-activity__error">{item.error}</span>}
    </div>
  )
}
