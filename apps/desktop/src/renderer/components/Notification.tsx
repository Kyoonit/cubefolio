// Notifications: a short message about something that just happened, with at most one action.
// An error is announced at once (role="alert"), the others politely (role="status"). The stack sits
// above the activity band, shows the newest few and never scrolls. In a narrow box (a phone, 150 %
// text) the text goes under the icon, so that no word has to split over two lines.
import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from 'lucide-react'
import { type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, IconButton } from './Button.tsx'
import { classNames } from './classNames.ts'
import { Icon } from './Icon.tsx'

export type NotificationTone = 'info' | 'success' | 'warning' | 'error'

const TONE_ICON = { info: Info, success: CircleCheck, warning: TriangleAlert, error: CircleAlert } as const

export interface NotificationAction {
  readonly label: ReactNode
  readonly onClick: () => void
}

export interface NotificationProps {
  readonly tone?: NotificationTone
  readonly title: ReactNode
  readonly message?: ReactNode
  readonly action?: NotificationAction
  readonly onDismiss?: () => void
}

export function Notification({ tone = 'info', title, message, action, onDismiss }: NotificationProps) {
  const { t } = useTranslation('components')
  return (
    <div className="mas-note-frame">
      <div className={classNames('mas-note', `mas-note--${tone}`)} role={tone === 'error' ? 'alert' : 'status'}>
        <Icon icon={TONE_ICON[tone]} className="mas-note__icon" />
        <div className="mas-note__text">
          <p className="mas-note__title">{title}</p>
          {message === undefined ? null : <p className="mas-note__message">{message}</p>}
          {action === undefined ? null : (
            <div className="mas-note__action">
              <Button variant="secondary" size="sm" onClick={action.onClick}>
                {action.label}
              </Button>
            </div>
          )}
        </div>
        {onDismiss === undefined ? null : (
          <IconButton icon={X} size="sm" label={t('notification.dismiss')} onClick={onDismiss} />
        )}
      </div>
    </div>
  )
}

export interface NotificationStackProps {
  /** Newest last. */
  readonly children: readonly ReactNode[]
  /** How many are shown at once; the oldest beyond it wait. */
  readonly max?: number
}

/** Fixed at the bottom right of the window, above the activity band (--mas-activity-height). */
export function NotificationStack({ children, max = 3 }: NotificationStackProps) {
  const { t } = useTranslation('components')
  const shown = children.slice(-max)
  return (
    <section className="mas-note-stack" aria-label={t('notification.region')}>
      {shown}
    </section>
  )
}
