// Facts about one thing, label then value (the inspector's sheet, a collection's profile). Pairs sit
// side by side when there is room and stack otherwise.
import { type ReactNode } from 'react'
import { breakable } from './BreakableText.tsx'
import { classNames } from './classNames.ts'

export interface Property {
  readonly id: string
  readonly label: ReactNode
  readonly value: ReactNode
  readonly mono?: boolean
  readonly numeric?: boolean
}

export function PropertyList({ items }: { readonly items: readonly Property[] }) {
  return (
    <dl className="mas-props">
      {items.map((item) => (
        <div key={item.id} className="mas-props__pair">
          <dt className="mas-props__label">{item.label}</dt>
          <dd
            className={classNames(
              'mas-props__value',
              item.mono === true && 'mas-mono',
              item.numeric === true && 'mas-num',
            )}
          >
            {item.mono === true ? breakable(item.value) : item.value}
          </dd>
        </div>
      ))}
    </dl>
  )
}
