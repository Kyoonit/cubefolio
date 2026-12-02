// A choice among a few values that applies at once (theme, language, render size): buttons side by
// side, the chosen one pressed (aria-pressed). They wrap onto more lines rather than scroll.
import { classNames } from '../components/classNames.ts'

export interface SegmentedOption<V extends string> {
  readonly value: V
  readonly label: string
  readonly disabled?: boolean
}

export interface SegmentedProps<V extends string> {
  /** Names the group for assistive technologies (the visible label is next to it). */
  readonly label: string
  readonly value: V
  readonly options: readonly SegmentedOption<V>[]
  readonly onChange: (value: V) => void
  readonly disabled?: boolean
}

export function Segmented<V extends string>({ label, value, options, onChange, disabled = false }: SegmentedProps<V>) {
  return (
    <div className="mas-seg" role="group" aria-label={label}>
      {options.map((option) => {
        const pressed = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            className={classNames('mas-seg__option', pressed && 'mas-seg__option--pressed')}
            aria-pressed={pressed}
            disabled={disabled || option.disabled === true}
            onClick={() => {
              if (!pressed) onChange(option.value)
            }}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
