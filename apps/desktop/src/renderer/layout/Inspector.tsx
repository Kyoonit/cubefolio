// The inspector (docs/UI_DESIGN.md, section 2): the sheet of the selected element. Frame puts it on
// the right on a wide window (stuck to the top while it fits the window) and under the content
// below that. It never scrolls on its own.
import { X } from 'lucide-react'
import { type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { IconButton } from '../components/Button.tsx'

export interface InspectorProps {
  /** What is inspected (the element's name); names the region too. */
  readonly title: string
  readonly children: ReactNode
  /** Clears the selection; without it there is no close button. */
  readonly onClose?: () => void
}

export function Inspector({ title, children, onClose }: InspectorProps) {
  const { t } = useTranslation('components')
  return (
    <aside className="mas-inspector" aria-label={title}>
      <header className="mas-inspector__head">
        <h2 className="mas-inspector__title">{title}</h2>
        {onClose === undefined ? null : (
          <IconButton icon={X} size="sm" label={t('inspector.close')} onClick={onClose} />
        )}
      </header>
      <div className="mas-inspector__body">{children}</div>
    </aside>
  )
}

export function InspectorSection({ title, children }: { readonly title: ReactNode; readonly children: ReactNode }) {
  return (
    <section className="mas-inspector__section">
      <h3 className="mas-inspector__section-title">{title}</h3>
      {children}
    </section>
  )
}
