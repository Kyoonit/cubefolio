// A useful error (docs/UI_DESIGN.md, section 5, rule 6): what happened, what was not modified, what
// can be done, and the technical detail behind a disclosure. Never "An error occurred".
import { CircleAlert, ShieldCheck } from 'lucide-react'
import { type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Icon } from './Icon.tsx'

export interface ErrorStateProps {
  /** What happened, in the user's words. */
  readonly title: ReactNode
  /** Why, and what can be done. */
  readonly description: ReactNode
  /** What was not modified ("Your collection is unchanged"). */
  readonly untouched?: ReactNode
  /** Error code of the engine (`library-missing`…), shown with the detail. */
  readonly code?: string
  /** Technical detail: message, path, cause. Folded until asked for. */
  readonly detail?: string
  /** The action that resolves it (a Button). */
  readonly action?: ReactNode
  /** `section` inside a screen; `inline` inside a card or a row. */
  readonly size?: 'section' | 'inline'
}

export function ErrorState({ title, description, untouched, code, detail, action, size = 'section' }: ErrorStateProps) {
  const { t } = useTranslation('components')
  const hasDetail = detail !== undefined || code !== undefined
  return (
    <div className="mas-error-box" role="alert">
      <div className={`mas-state mas-state--error mas-state--${size}`}>
        <span className="mas-state__icon">
          <Icon icon={CircleAlert} size="lg" />
        </span>
        <div className="mas-state__text">
          <p className="mas-state__title">{title}</p>
          <p className="mas-state__description">{description}</p>
          {untouched === undefined ? null : (
            <p className="mas-state__untouched">
              <Icon icon={ShieldCheck} size="sm" />
              <span>{untouched}</span>
            </p>
          )}
        </div>
        {action === undefined ? null : <div className="mas-state__actions">{action}</div>}
        {hasDetail ? (
          <details className="mas-state__detail">
            <summary className="mas-state__summary">{t('errorState.detail')}</summary>
            {code === undefined ? null : (
              <p className="mas-state__code">
                <span>{t('errorState.code')}</span> <code>{code}</code>
              </p>
            )}
            {detail === undefined ? null : <pre className="mas-state__pre">{detail}</pre>}
          </details>
        ) : null}
      </div>
    </div>
  )
}
