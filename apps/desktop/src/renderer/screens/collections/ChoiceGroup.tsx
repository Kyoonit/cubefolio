// One choice among a few (a radio group): in a row of segments that wraps (`row`), or as stacked
// options with a description each (`list`). A disabled option stays visible with its reason.
import { useId, type ReactNode } from 'react'
import { classNames } from '../../components/classNames.ts'
import './screens.css'

export interface ChoiceOption<V extends string> {
  readonly value: V
  readonly label: ReactNode
  readonly description?: ReactNode
  /** Facts shown after the label (a family, a tag), never the only sign. */
  readonly meta?: ReactNode
  readonly disabled?: boolean
  /** Why the option is disabled. */
  readonly reason?: ReactNode
}

export interface ChoiceGroupProps<V extends string> {
  readonly legend: ReactNode
  readonly value: V | null
  readonly options: readonly ChoiceOption<V>[]
  readonly onChange: (value: V) => void
  readonly layout?: 'row' | 'list'
  readonly hint?: ReactNode
  readonly error?: ReactNode
}

export function ChoiceGroup<V extends string>({
  legend,
  value,
  options,
  onChange,
  layout = 'row',
  hint,
  error,
}: ChoiceGroupProps<V>) {
  const name = useId()
  return (
    <fieldset
      className={classNames('mas-choices', `mas-choices--${layout}`)}
      data-invalid={error === undefined ? undefined : true}
    >
      <legend className="mas-choices__legend">{legend}</legend>
      <div className="mas-choices__options">
        {options.map((option) => (
          <label
            key={option.value}
            className="mas-choice"
            data-checked={option.value === value || undefined}
            data-disabled={option.disabled === true || undefined}
          >
            <input
              type="radio"
              className="mas-choice__input"
              name={name}
              value={option.value}
              checked={option.value === value}
              disabled={option.disabled === true}
              onChange={() => onChange(option.value)}
            />
            <span className="mas-choice__mark" aria-hidden="true" />
            <span className="mas-choice__text">
              <span className="mas-choice__label">
                {option.label}
                {option.meta === undefined ? null : <span className="mas-choice__meta">{option.meta}</span>}
              </span>
              {option.description === undefined ? null : (
                <span className="mas-choice__description">{option.description}</span>
              )}
              {option.reason === undefined ? null : <span className="mas-choice__reason">{option.reason}</span>}
            </span>
          </label>
        ))}
      </div>
      {hint === undefined ? null : <p className="mas-choices__hint">{hint}</p>}
      {error === undefined ? null : <p className="mas-choices__error">{error}</p>}
    </fieldset>
  )
}
