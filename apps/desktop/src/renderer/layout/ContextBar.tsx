// The context bar (docs/UI_DESIGN.md, section 2): active collection, Minecraft version, state of
// synchronisation. Stuck to the top of the workspace, always visible; its items wrap onto a second
// line rather than scroll.
import { type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { breakable } from '../components/BreakableText.tsx'

export function ContextBar({ children }: { readonly children: ReactNode }) {
  const { t } = useTranslation('components')
  return (
    <section className="mas-contextbar" aria-label={t('contextBar.label')}>
      {children}
    </section>
  )
}

export interface ContextItemProps {
  readonly label: ReactNode
  readonly children: ReactNode
  readonly mono?: boolean
}

/** One fact of the context bar: a small label, then its value. */
export function ContextItem({ label, children, mono = false }: ContextItemProps) {
  return (
    <div className="mas-contextbar__item">
      <span className="mas-contextbar__label">{label}</span>
      <span className={mono ? 'mas-contextbar__value mas-mono' : 'mas-contextbar__value'}>
        {mono ? breakable(children) : children}
      </span>
    </div>
  )
}
