// The title bar drawn by the window (docs/UI_DESIGN.md, section 7: integrated in the theme). Its
// empty space drags the window; anything interactive inside it does not. Frame places it in the
// title bar area Windows leaves free, left of the window buttons (titlebar-area-* variables).
import { type ReactNode } from 'react'

export interface TitleBarProps {
  /** The product name (src/shared/product.ts), never written here. */
  readonly title: string
  /** Optional content after the title (kept small: the bar is one line high). */
  readonly children?: ReactNode
}

export function TitleBar({ title, children }: TitleBarProps) {
  return (
    <header className="mas-titlebar">
      <span className="mas-titlebar__title">{title}</span>
      {children === undefined ? null : <div className="mas-titlebar__content">{children}</div>}
    </header>
  )
}
