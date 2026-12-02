// Where an assistant stands: its steps in order, done, current and to come. A done step can be
// reopened when the screen allows it (`onSelect`). In a row when there is room, stacked otherwise.
import { Check } from 'lucide-react'
import { type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { classNames } from './classNames.ts'
import { Icon } from './Icon.tsx'
import { VisuallyHidden } from './VisuallyHidden.tsx'

export interface WizardStep {
  readonly id: string
  readonly label: ReactNode
}

export interface WizardStepsProps {
  readonly steps: readonly WizardStep[]
  /** Index of the current step, from 0. */
  readonly current: number
  /** Reopens a step already done; omitted when steps cannot be reopened. */
  readonly onSelect?: (index: number) => void
  /** Names the list ("Create a collection"). */
  readonly label: string
}

export function WizardSteps({ steps, current, onSelect, label }: WizardStepsProps) {
  const { t } = useTranslation('components')
  return (
    <nav className="mas-steps" aria-label={label}>
      <p className="mas-steps__position mas-num">
        {t('wizard.position', { current: Math.min(current + 1, steps.length), total: steps.length })}
      </p>
      <ol className="mas-steps__list">
        {steps.map((step, index) => {
          const state = index < current ? 'done' : index === current ? 'current' : 'upcoming'
          const content = (
            <>
              <span className="mas-steps__marker mas-num" aria-hidden="true">
                {state === 'done' ? <Icon icon={Check} size="sm" /> : index + 1}
              </span>
              <span className="mas-steps__label">{step.label}</span>
              {state === 'done' ? <VisuallyHidden>{t('wizard.done')}</VisuallyHidden> : null}
            </>
          )
          return (
            <li
              key={step.id}
              className={classNames('mas-steps__step', `mas-steps__step--${state}`)}
              aria-current={state === 'current' ? 'step' : undefined}
            >
              {state === 'done' && onSelect !== undefined ? (
                <button type="button" className="mas-steps__button" onClick={() => onSelect(index)}>
                  {content}
                </button>
              ) : (
                <span className="mas-steps__item">{content}</span>
              )}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}
