// What every form control shares: a visible label above, an optional hint, an error that says what
// to change. The control is tied to them by id (label, aria-describedby, aria-invalid).
import { type ReactNode } from 'react'
import { CircleAlert } from 'lucide-react'
import { Icon } from './Icon.tsx'

export interface FieldIds {
  readonly control: string
  readonly hint: string
  readonly error: string
}

export function fieldIds(base: string): FieldIds {
  return { control: `${base}-control`, hint: `${base}-hint`, error: `${base}-error` }
}

/** aria-describedby of a control: its hint, then its error. */
export function describedBy(ids: FieldIds, hint: ReactNode, error: ReactNode): string | undefined {
  const parts = [hint === undefined ? null : ids.hint, error === undefined ? null : ids.error].filter(
    (part): part is string => part !== null,
  )
  return parts.length === 0 ? undefined : parts.join(' ')
}

export interface FieldProps {
  readonly ids: FieldIds
  readonly label: ReactNode
  readonly hint?: ReactNode
  readonly error?: ReactNode
  readonly disabled?: boolean
  readonly children: ReactNode
}

export function Field({ ids, label, hint, error, disabled = false, children }: FieldProps) {
  return (
    <div
      className="mas-field"
      data-invalid={error === undefined ? undefined : true}
      data-disabled={disabled || undefined}
    >
      <label className="mas-field__label" htmlFor={ids.control}>
        {label}
      </label>
      {children}
      {hint === undefined ? null : (
        <p className="mas-field__hint" id={ids.hint}>
          {hint}
        </p>
      )}
      {error === undefined ? null : (
        <p className="mas-field__error" id={ids.error}>
          <Icon icon={CircleAlert} size="sm" />
          <span>{error}</span>
        </p>
      )}
    </div>
  )
}
