// A choice among a few values that applies at once: a comparison mode, a thumbnail size, an interval.
// Buttons side by side in one band, the chosen one pressed (aria-pressed); an option may carry an
// icon, and `iconOnly` draws the icon alone, its label kept for assistive technologies and as a
// tooltip. The band wraps onto more lines rather than scroll.
import type { LucideIcon } from 'lucide-react'
import { classNames } from './classNames.ts'
import { Icon } from './Icon.tsx'

export interface SegmentedControlOption<V extends string> {
  readonly value: V
  readonly label: string
  readonly icon?: LucideIcon
  readonly disabled?: boolean
}

export interface SegmentedControlProps<V extends string> {
  /** Names the group for assistive technologies (a visible label may sit next to it). */
  readonly label: string
  readonly value: V
  readonly options: readonly SegmentedControlOption<V>[]
  readonly onChange: (value: V) => void
  readonly disabled?: boolean
  readonly size?: 'md' | 'sm'
  /** Icons alone (every option then needs one). */
  readonly iconOnly?: boolean
  readonly className?: string
}

export function SegmentedControl<V extends string>({
  label,
  value,
  options,
  onChange,
  disabled = false,
  size = 'md',
  iconOnly = false,
  className,
}: SegmentedControlProps<V>) {
  return (
    <div
      className={classNames('mas-segmented', `mas-segmented--${size}`, className)}
      role="group"
      aria-label={label}
      data-disabled={disabled || undefined}
    >
      {options.map((option) => {
        const pressed = option.value === value
        const bare = iconOnly && option.icon !== undefined
        return (
          <button
            key={option.value}
            type="button"
            className={classNames('mas-segmented__option', bare && 'mas-segmented__option--icon')}
            aria-pressed={pressed}
            aria-label={bare ? option.label : undefined}
            title={bare ? option.label : undefined}
            disabled={disabled || option.disabled === true}
            onClick={() => {
              if (!pressed) onChange(option.value)
            }}
          >
            {option.icon === undefined ? null : <Icon icon={option.icon} size="sm" />}
            {bare ? null : <span className="mas-segmented__label">{option.label}</span>}
          </button>
        )
      })}
    </div>
  )
}
