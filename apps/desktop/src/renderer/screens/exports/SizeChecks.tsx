// A choice of one or several image sizes (wave U3): one check box per size, wrapping on as many
// lines as they need, under a legend, with a hint, a warning and an error. Used by the wizard's render
// step, the export panel and the export profile form; the sizes come from SIZE_PRESETS (sizeLogic.ts).
import { CircleAlert, TriangleAlert } from 'lucide-react'
import { type ReactNode } from 'react'
import { Checkbox } from '../../components/Checkbox.tsx'
import { Icon } from '../../components/Icon.tsx'
import './exports.css'

export interface SizeCheck<V extends string | number> {
  readonly value: V
  readonly label: ReactNode
  readonly description?: ReactNode
  readonly disabled?: boolean
}

export interface SizeChecksProps<V extends string | number> {
  readonly legend: ReactNode
  readonly options: readonly SizeCheck<V>[]
  readonly chosen: readonly V[]
  readonly onToggle: (value: V, on: boolean) => void
  readonly hint?: ReactNode
  /** Allowed, but worth knowing (a ratio that is not a whole number). */
  readonly warning?: ReactNode
  readonly error?: ReactNode
}

export function SizeChecks<V extends string | number>({
  legend,
  options,
  chosen,
  onToggle,
  hint,
  warning,
  error,
}: SizeChecksProps<V>) {
  return (
    <fieldset className="mas-export-checks mas-size-checks" data-invalid={error === undefined ? undefined : true}>
      <legend className="mas-export-checks__legend">{legend}</legend>
      <div className="mas-export-checks__options">
        {options.map((option) => (
          <Checkbox
            key={String(option.value)}
            label={option.label}
            checked={chosen.includes(option.value)}
            disabled={option.disabled === true}
            onChange={(on) => onToggle(option.value, on)}
            {...(option.description === undefined ? {} : { description: option.description })}
          />
        ))}
      </div>
      {hint === undefined ? null : <p className="mas-size-checks__hint">{hint}</p>}
      {warning === undefined ? null : (
        <p className="mas-size-checks__warning">
          <Icon icon={TriangleAlert} size="sm" />
          <span>{warning}</span>
        </p>
      )}
      {error === undefined ? null : (
        <p className="mas-field__error">
          <Icon icon={CircleAlert} size="sm" />
          <span>{error}</span>
        </p>
      )}
    </fieldset>
  )
}
