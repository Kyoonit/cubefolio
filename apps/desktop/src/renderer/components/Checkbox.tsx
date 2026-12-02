// A check box with its label and an optional description: the native input (keyboard, forms,
// screen readers), drawn with the tokens. `indeterminate` shows a partly selected group.
import { Check, Minus } from 'lucide-react'
import { type ReactNode, useEffect, useId, useRef } from 'react'
import { Icon } from './Icon.tsx'

export interface CheckboxProps {
  readonly label: ReactNode
  readonly checked: boolean
  readonly onChange: (checked: boolean) => void
  readonly description?: ReactNode
  readonly indeterminate?: boolean
  readonly disabled?: boolean
  readonly name?: string
}

export function Checkbox({
  label,
  checked,
  onChange,
  description,
  indeterminate = false,
  disabled = false,
  name,
}: CheckboxProps) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (input.current !== null) input.current.indeterminate = indeterminate
  }, [indeterminate])
  const descriptionId = `${id}-description`
  return (
    <div className="mas-check" data-disabled={disabled || undefined}>
      <span className="mas-check__box">
        <input
          ref={input}
          id={id}
          type="checkbox"
          className="mas-check__input"
          checked={checked}
          name={name}
          disabled={disabled}
          aria-describedby={description === undefined ? undefined : descriptionId}
          onChange={(event) => onChange(event.target.checked)}
        />
        <Icon icon={indeterminate ? Minus : Check} size="sm" className="mas-check__mark" />
      </span>
      <span className="mas-check__text">
        <label className="mas-check__label" htmlFor={id}>
          {label}
        </label>
        {description === undefined ? null : (
          <span className="mas-check__description" id={descriptionId}>
            {description}
          </span>
        )}
      </span>
    </div>
  )
}
