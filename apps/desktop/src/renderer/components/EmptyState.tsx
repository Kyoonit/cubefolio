// Nothing to show yet: what is missing, why it matters and the one thing to do about it.
import type { LucideIcon } from 'lucide-react'
import { Inbox } from 'lucide-react'
import { type ReactNode } from 'react'
import { Icon } from './Icon.tsx'

export interface EmptyStateProps {
  readonly title: ReactNode
  readonly description?: ReactNode
  readonly icon?: LucideIcon
  /** The action that fills the state (a Button); omitted when there is nothing to do. */
  readonly action?: ReactNode
}

export function EmptyState({ title, description, icon = Inbox, action }: EmptyStateProps) {
  return (
    <div className="mas-state mas-state--empty">
      <span className="mas-state__icon">
        <Icon icon={icon} size="lg" />
      </span>
      <div className="mas-state__text">
        <p className="mas-state__title">{title}</p>
        {description === undefined ? null : <p className="mas-state__description">{description}</p>}
      </div>
      {action === undefined ? null : <div className="mas-state__actions">{action}</div>}
    </div>
  )
}
