// The filters in force, as removable chips (docs/UI_DESIGN.md, section 6, Explorer): each says what
// it filters and on what value, and has its own remove button; "Clear all" appears from two chips.
// Nothing is drawn when no filter is set. Chips wrap onto more lines rather than scroll.
import { X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from './Button.tsx'
import { Icon } from './Icon.tsx'

export interface FilterChip {
  readonly id: string
  /** What the filter is on ("Type"). */
  readonly label: string
  /** The value kept ("Block", "Added after 26.1"). */
  readonly value: string
}

export interface FilterChipsProps {
  readonly chips: readonly FilterChip[]
  readonly onRemove: (id: string) => void
  /** Omitted when the screen has no way to clear every filter at once. */
  readonly onClearAll?: () => void
  /** Names the group ("Filters in force"). */
  readonly label: string
}

export function FilterChips({ chips, onRemove, onClearAll, label }: FilterChipsProps) {
  const { t } = useTranslation('components')
  if (chips.length === 0) return null
  return (
    <div className="mas-chips" role="group" aria-label={label}>
      <ul className="mas-chips__list">
        {chips.map((chip) => {
          const remove = t('chips.remove', { label: chip.label, value: chip.value })
          return (
            <li key={chip.id} className="mas-chip">
              <span className="mas-chip__text">
                <span className="mas-chip__label">{chip.label}</span>
                <span className="mas-chip__value">{chip.value}</span>
              </span>
              <button
                type="button"
                className="mas-chip__remove"
                aria-label={remove}
                title={remove}
                onClick={() => onRemove(chip.id)}
              >
                <Icon icon={X} size="sm" />
              </button>
            </li>
          )
        })}
      </ul>
      {onClearAll !== undefined && chips.length > 1 ? (
        <Button variant="quiet" size="sm" onClick={onClearAll}>
          {t('chips.clearAll')}
        </Button>
      ) : null}
    </div>
  )
}
