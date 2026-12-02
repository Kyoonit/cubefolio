// Progress of a long operation. `value` null means the total is not known yet: the bar moves
// without a value (and stands still under prefers-reduced-motion). The label and the value wrap
// above the bar rather than squeeze it.
import { type ReactNode, useId } from 'react'
import { useTranslation } from 'react-i18next'
import { classNames } from './classNames.ts'

export interface ProgressBarProps {
  /** What progresses ("Rendering blocks"). Always given: it names the bar for assistive technologies. */
  readonly label: ReactNode
  /** Done so far, between 0 and `max`; null while the total is unknown. */
  readonly value: number | null
  readonly max?: number
  /** The value in words ("1,204 of 3,310 elements"); defaults to a percentage in the current language. */
  readonly valueText?: string
  readonly tone?: 'accent' | 'danger' | 'neutral'
  /** Hides the label row (the label still names the bar). */
  readonly compact?: boolean
}

export function ProgressBar({ label, value, max = 1, valueText, tone = 'accent', compact = false }: ProgressBarProps) {
  const { t, i18n } = useTranslation('components')
  const labelId = useId()
  const ratio = value === null || max <= 0 ? null : Math.min(1, Math.max(0, value / max))
  const shownValue =
    valueText ??
    (ratio === null
      ? t('progress.indeterminate')
      : new Intl.NumberFormat(i18n.language, { style: 'percent', maximumFractionDigits: 0 }).format(ratio))
  return (
    <div className={classNames('mas-progress', `mas-progress--${tone}`, compact && 'mas-progress--compact')}>
      <div className={classNames('mas-progress__row', compact && 'mas-visually-hidden')}>
        <span className="mas-progress__label" id={labelId}>
          {label}
        </span>
        <span className="mas-progress__value mas-num">{shownValue}</span>
      </div>
      <div
        className="mas-progress__track"
        role="progressbar"
        aria-labelledby={labelId}
        aria-valuemin={ratio === null ? undefined : 0}
        aria-valuemax={ratio === null ? undefined : 100}
        aria-valuenow={ratio === null ? undefined : Math.round(ratio * 100)}
        aria-valuetext={shownValue}
        data-indeterminate={ratio === null || undefined}
      >
        <span
          className="mas-progress__fill"
          style={ratio === null ? undefined : { transform: `scaleX(${ratio.toFixed(4)})` }}
        />
      </div>
    </div>
  )
}
