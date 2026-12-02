// Confirmation of an important operation (docs/UI_DESIGN.md, section 5, rule 5): it says what will
// happen, what will change and what will not be touched. The native modal <dialog> keeps the
// keyboard inside, closes on Escape (= cancel) and starts on the first button, Cancel. While `busy`,
// neither button nor Escape closes it. It never scrolls inside: keep the lists short; one taller
// than the window is laid in the page instead, which scrolls to the rest of it.
import { PenLine, ShieldCheck } from 'lucide-react'
import { type ReactNode, useEffect, useId, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from './Button.tsx'
import { classNames } from './classNames.ts'
import { Icon } from './Icon.tsx'

export interface ConfirmDialogProps {
  readonly open: boolean
  readonly title: ReactNode
  /** What will happen, in one or two sentences. */
  readonly description: ReactNode
  /** What the operation changes, removes or creates. */
  readonly affects: readonly ReactNode[]
  /** What it leaves as it is: said every time, so the user knows what is safe. */
  readonly untouched: readonly ReactNode[]
  readonly confirmLabel: ReactNode
  /** Defaults to the translation of "Cancel". */
  readonly cancelLabel?: ReactNode
  /** `danger` for an operation that removes or replaces something. */
  readonly tone?: 'default' | 'danger'
  readonly busy?: boolean
  readonly onConfirm: () => void
  readonly onCancel: () => void
}

export function ConfirmDialog({
  open,
  title,
  description,
  affects,
  untouched,
  confirmLabel,
  cancelLabel,
  tone = 'default',
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const { t } = useTranslation('components')
  const dialog = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const element = dialog.current
    if (element === null) return
    if (open && !element.open) element.showModal()
    if (!open && element.open) element.close()
  }, [open])
  // A dialog taller than the window leaves the fixed centre for the page, from where it was opened.
  useEffect(() => {
    const element = dialog.current
    if (element === null || !open) return
    const top = window.scrollY + 16
    const place = (): void => {
      const tall = element.offsetHeight + 32 > window.innerHeight
      element.toggleAttribute('data-tall', tall)
      if (tall) element.style.setProperty('--mas-dialog-top', `${top}px`)
      else element.style.removeProperty('--mas-dialog-top')
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(element)
    window.addEventListener('resize', place)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', place)
      element.removeAttribute('data-tall')
    }
  }, [open])

  return (
    <dialog
      ref={dialog}
      className={classNames('mas-dialog', tone === 'danger' && 'mas-dialog--danger')}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-description`}
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) onCancel()
      }}
    >
      {open ? (
        <div className="mas-dialog__body">
          <h2 className="mas-dialog__title" id={`${id}-title`}>
            {title}
          </h2>
          <p className="mas-dialog__description" id={`${id}-description`}>
            {description}
          </p>
          <div className="mas-dialog__lists">
            <ImpactList title={t('dialog.affects')} items={affects} kind="affects" />
            <ImpactList title={t('dialog.untouched')} items={untouched} kind="untouched" />
          </div>
          <div className="mas-dialog__actions">
            <Button variant="secondary" onClick={onCancel} disabled={busy}>
              {cancelLabel ?? t('dialog.cancel')}
            </Button>
            <Button variant={tone === 'danger' ? 'danger' : 'primary'} onClick={onConfirm} loading={busy}>
              {confirmLabel}
            </Button>
          </div>
        </div>
      ) : null}
    </dialog>
  )
}

function ImpactList({
  title,
  items,
  kind,
}: {
  readonly title: string
  readonly items: readonly ReactNode[]
  readonly kind: 'affects' | 'untouched'
}) {
  if (items.length === 0) return null
  return (
    <section className={classNames('mas-impact', `mas-impact--${kind}`)}>
      <h3 className="mas-impact__title">
        <Icon icon={kind === 'affects' ? PenLine : ShieldCheck} size="sm" />
        <span>{title}</span>
      </h3>
      <ul className="mas-impact__list">
        {items.map((item, index) => (
          <li key={index}>{item}</li>
        ))}
      </ul>
    </section>
  )
}
