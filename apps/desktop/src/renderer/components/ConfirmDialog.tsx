// Confirmation of an important operation (docs/UI_DESIGN.md, section 5, rule 5): it says what will
// happen, what will change and what will not be touched. The native modal <dialog> keeps the
// keyboard inside, closes on Escape or a click on the backdrop (= cancel) and starts on the first
// button, Cancel. While `busy`, neither button, Escape nor the backdrop closes it. The shared hook
// (useModalDialog) locks the page behind it and returns focus to the opener; one taller than the
// window is scrolled by its full-window layer, not inside the box.
import { PenLine, ShieldCheck } from 'lucide-react'
import { type ReactNode, useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from './Button.tsx'
import { classNames } from './classNames.ts'
import { Icon } from './Icon.tsx'
import { useModalDialog } from './useModalDialog.ts'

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
  const id = useId()
  const dialog = useModalDialog(open, () => {
    if (busy) return false
    onCancel()
    return true
  })

  return (
    <dialog
      ref={dialog}
      className={classNames('mas-dialog', tone === 'danger' && 'mas-dialog--danger')}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-description`}
    >
      {open ? (
        <div className="mas-dialog__panel">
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
