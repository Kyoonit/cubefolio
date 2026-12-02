import { type ReactNode } from 'react'

/** Text read by assistive technologies and not drawn (the state of a step, the unit of a value). */
export function VisuallyHidden({ children }: { readonly children: ReactNode }) {
  return <span className="mas-visually-hidden">{children}</span>
}
