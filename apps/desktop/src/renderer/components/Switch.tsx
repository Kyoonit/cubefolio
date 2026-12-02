// An on/off switch for a setting that applies at once (a check box is for a choice confirmed later).
// role="switch" with aria-checked; Space and Enter toggle it like any button.
import { type ReactNode, useId } from 'react'

export interface SwitchProps {
  readonly label: ReactNode
  readonly checked: boolean
  readonly onChange: (checked: boolean) => void
  readonly description?: ReactNode
  readonly disabled?: boolean
}

export function Switch({ label, checked, onChange, description, disabled = false }: SwitchProps) {
  const id = useId()
  const labelId = `${id}-label`
  const descriptionId = `${id}-description`
  return (
    <div className="mas-switch" data-disabled={disabled || undefined}>
      <span className="mas-switch__text">
        <span className="mas-switch__label" id={labelId}>
          {label}
        </span>
        {description === undefined ? null : (
          <span className="mas-switch__description" id={descriptionId}>
            {description}
          </span>
        )}
      </span>
      <button
        type="button"
        role="switch"
        className="mas-switch__control"
        aria-checked={checked}
        aria-labelledby={labelId}
        aria-describedby={description === undefined ? undefined : descriptionId}
        disabled={disabled}
        onClick={() => onChange(!checked)}
      >
        <span className="mas-switch__thumb" />
      </button>
    </div>
  )
}
