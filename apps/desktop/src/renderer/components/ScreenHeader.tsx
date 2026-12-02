// The head of a screen: its title (the one h1), what it is for, a few facts, and its actions. The
// actions go under the title when the screen is narrow.
import { type ReactNode } from 'react'

export interface ScreenHeaderProps {
  readonly title: ReactNode
  readonly description?: ReactNode
  /** Facts about what the screen shows (status badges, counts). */
  readonly meta?: ReactNode
  /** Buttons; at most one primary. */
  readonly actions?: ReactNode
}

export function ScreenHeader({ title, description, meta, actions }: ScreenHeaderProps) {
  return (
    <header className="mas-screen-header">
      <div className="mas-screen-header__text">
        <h1 className="mas-screen-header__title">{title}</h1>
        {description === undefined ? null : <p className="mas-screen-header__description">{description}</p>}
        {meta === undefined ? null : <div className="mas-screen-header__meta">{meta}</div>}
      </div>
      {actions === undefined ? null : <div className="mas-screen-header__actions">{actions}</div>}
    </header>
  )
}
