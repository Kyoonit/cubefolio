// A one-line text field with its label, hint and error. Its width follows its container, never more.
// A value longer than the field wraps onto more lines instead of scrolling inside it (owner rule: no
// internal scrolling): it is a one-row <textarea> sized by its content, where Enter adds no line and
// pasted line breaks become spaces.
import { type ReactNode, useId } from 'react'
import { classNames } from './classNames.ts'
import { describedBy, Field, fieldIds } from './Field.tsx'

export interface TextFieldProps {
  readonly label: ReactNode
  readonly value: string
  readonly onChange: (value: string) => void
  readonly hint?: ReactNode
  readonly error?: ReactNode
  readonly placeholder?: string
  readonly type?: 'text' | 'search'
  /** Ids, paths and versions: monospaced font. */
  readonly mono?: boolean
  readonly disabled?: boolean
  readonly readOnly?: boolean
  readonly required?: boolean
  readonly name?: string
  readonly autoComplete?: string
  readonly onBlur?: () => void
  /** Enter pressed in the field (it never adds a line). */
  readonly onEnter?: () => void
}

export function TextField({
  label,
  value,
  onChange,
  hint,
  error,
  placeholder,
  type = 'text',
  mono = false,
  disabled = false,
  readOnly = false,
  required = false,
  name,
  autoComplete = 'off',
  onBlur,
  onEnter,
}: TextFieldProps) {
  const ids = fieldIds(useId())
  return (
    <Field ids={ids} label={label} hint={hint} error={error} disabled={disabled}>
      <textarea
        id={ids.control}
        className={classNames('mas-input', 'mas-input--text', mono && 'mas-mono')}
        rows={1}
        role={type === 'search' ? 'searchbox' : undefined}
        aria-multiline="false"
        enterKeyHint={type === 'search' ? 'search' : undefined}
        value={value}
        name={name}
        placeholder={placeholder}
        disabled={disabled}
        readOnly={readOnly}
        required={required}
        autoComplete={autoComplete}
        spellCheck={false}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={describedBy(ids, hint, error)}
        onChange={(event) => onChange(event.target.value.replace(/[\r\n]+/g, ' '))}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return
          event.preventDefault()
          onEnter?.()
        }}
        onBlur={onBlur}
      />
    </Field>
  )
}
