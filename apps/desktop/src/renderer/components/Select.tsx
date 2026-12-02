// A drop-down list: the native <select>, drawn with the tokens. Native means keyboard, screen reader
// and the system list for free; an option that cannot be chosen stays visible and says why.
import { ChevronDown } from 'lucide-react'
import { type ReactNode, useId } from 'react'
import { describedBy, Field, fieldIds } from './Field.tsx'
import { Icon } from './Icon.tsx'

export interface SelectOption<V extends string> {
  readonly value: V
  readonly label: string
  /** Shown but not selectable (a version that is not supported, for example). */
  readonly disabled?: boolean
}

export interface SelectProps<V extends string> {
  readonly label: ReactNode
  readonly value: V
  readonly options: readonly SelectOption<V>[]
  readonly onChange: (value: V) => void
  readonly hint?: ReactNode
  readonly error?: ReactNode
  readonly disabled?: boolean
  readonly name?: string
}

export function Select<V extends string>({
  label,
  value,
  options,
  onChange,
  hint,
  error,
  disabled = false,
  name,
}: SelectProps<V>) {
  const ids = fieldIds(useId())
  return (
    <Field ids={ids} label={label} hint={hint} error={error} disabled={disabled}>
      <div className="mas-select">
        <select
          id={ids.control}
          className="mas-input mas-select__control"
          value={value}
          name={name}
          disabled={disabled}
          aria-invalid={error === undefined ? undefined : true}
          aria-describedby={describedBy(ids, hint, error)}
          onChange={(event) => {
            const chosen = options.find((option) => option.value === event.target.value)
            if (chosen !== undefined) onChange(chosen.value)
          }}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value} disabled={option.disabled}>
              {option.label}
            </option>
          ))}
        </select>
        <Icon icon={ChevronDown} size="sm" className="mas-select__chevron" />
      </div>
    </Field>
  )
}
