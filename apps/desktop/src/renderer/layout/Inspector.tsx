// The inspector (docs/UI_DESIGN.md, section 2): the sheet of the selected element. Frame puts it on
// the right on a wide window and under the content below that. Beside the content it stays still
// while the page scrolls; taller than the window, it scrolls inside itself (Frame, D-242).
//
// A sheet may group its head and its `pinned` part (the preview: image, name, main actions) in a
// block marked `data-mas-pin` that its owner measures (D-140); the details (`children`) follow it.
import { X } from 'lucide-react'
import { type ReactNode, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { IconButton } from '../components/Button.tsx'

export interface InspectorProps {
  /** What is inspected (the element's name); names the region too. */
  readonly title: string
  readonly children: ReactNode
  /** Clears the selection; without it there is no close button. */
  readonly onClose?: () => void
  /** The part kept in view beside the content (the preview), placed under the title. */
  readonly pinned?: ReactNode
  /** Ref of the pinned block (its owner measures it). */
  readonly pinRef?: Ref<HTMLDivElement>
}

export function Inspector({ title, children, onClose, pinned, pinRef }: InspectorProps) {
  const { t } = useTranslation('components')
  const head = (
    <header className="mas-inspector__head">
      <h2 className="mas-inspector__title">{title}</h2>
      {onClose === undefined ? null : <IconButton icon={X} size="sm" label={t('inspector.close')} onClick={onClose} />}
    </header>
  )
  if (pinned === undefined) {
    return (
      <aside className="mas-inspector" aria-label={title}>
        {head}
        <div className="mas-inspector__body">{children}</div>
      </aside>
    )
  }
  return (
    <aside className="mas-inspector mas-inspector--pinned" aria-label={title}>
      <div className="mas-inspector__pin" data-mas-pin="" ref={pinRef}>
        {head}
        {pinned}
      </div>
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
