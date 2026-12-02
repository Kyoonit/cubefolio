// Pieces shared by the dashboard and the collections screens: a titled section, a card, a banner
// that explains a state, a counter, and the list of reasons why actions are not offered. Their
// styles are in screens.css, next to this file.
import { ChevronRight, Info, Lock, TriangleAlert, type LucideIcon } from 'lucide-react'
import { type ReactNode } from 'react'
import { classNames } from '../../components/classNames.ts'
import { Icon } from '../../components/Icon.tsx'
import './screens.css'

export function Section({
  heading,
  sub,
  actions,
  children,
}: {
  readonly heading: ReactNode
  readonly sub?: ReactNode
  readonly actions?: ReactNode
  readonly children: ReactNode
}) {
  return (
    <section className="mas-section">
      <div className="mas-section__head">
        <h2 className="mas-section__title">{heading}</h2>
        {sub === undefined ? null : <p className="mas-section__sub">{sub}</p>}
        {actions === undefined ? null : <div className="mas-section__actions">{actions}</div>}
      </div>
      {children}
    </section>
  )
}

export function Card({ children, tone }: { readonly children: ReactNode; readonly tone?: 'accent' }) {
  return <div className={classNames('mas-card', tone === 'accent' && 'mas-card--accent')}>{children}</div>
}

export type BannerTone = 'info' | 'warning' | 'frozen'

const BANNER_ICON: Readonly<Record<BannerTone, LucideIcon>> = { info: Info, warning: TriangleAlert, frozen: Lock }

/** A state explained: what it is, why, and what can be done (the actions). */
export function Banner({
  tone,
  heading,
  children,
  actions,
}: {
  readonly tone: BannerTone
  readonly heading: ReactNode
  readonly children?: ReactNode
  readonly actions?: ReactNode
}) {
  return (
    <div className={classNames('mas-banner', `mas-banner--${tone}`)} role={tone === 'warning' ? 'alert' : undefined}>
      <span className="mas-banner__icon">
        <Icon icon={BANNER_ICON[tone]} />
      </span>
      <div className="mas-banner__text">
        <p className="mas-banner__title">{heading}</p>
        {children === undefined ? null : <div className="mas-banner__body">{children}</div>}
      </div>
      {actions === undefined ? null : <div className="mas-banner__actions">{actions}</div>}
    </div>
  )
}

/**
 * A counter. With `onOpen` it leads to a list (chevron and hover); without, its destination does
 * not exist yet (Explorer, wave 08) and it does not present itself as a link.
 */
export function StatTile({
  label,
  value,
  hint,
  onOpen,
}: {
  readonly label: ReactNode
  readonly value: ReactNode
  readonly hint?: ReactNode
  readonly onOpen?: () => void
}) {
  const content = (
    <>
      <span className="mas-tile__label">{label}</span>
      <span className="mas-tile__value mas-num">{value}</span>
      {hint === undefined ? null : <span className="mas-tile__hint">{hint}</span>}
    </>
  )
  if (onOpen === undefined) return <div className="mas-tile">{content}</div>
  return (
    <button type="button" className="mas-tile mas-tile--link" onClick={onOpen}>
      {content}
      <span className="mas-tile__chevron">
        <Icon icon={ChevronRight} size="sm" />
      </span>
    </button>
  )
}

export function Tiles({ children }: { readonly children: ReactNode }) {
  return <div className="mas-tiles">{children}</div>
}

export interface ReasonItem {
  readonly id: string
  readonly action: ReactNode
  readonly reason: ReactNode
}

/** Why the actions shown disabled are not offered, said in words next to them. */
export function ReasonList({ items }: { readonly items: readonly ReasonItem[] }) {
  if (items.length === 0) return null
  return (
    <ul className="mas-reasons">
      {items.map((item) => (
        <li key={item.id} className="mas-reasons__item">
          <span className="mas-reasons__action">{item.action}</span>
          <span className="mas-reasons__text">{item.reason}</span>
        </li>
      ))}
    </ul>
  )
}

/** Command lines, one per line, in monospace; they wrap rather than scroll. */
export function Commands({ lines }: { readonly lines: readonly string[] }) {
  return (
    <pre className="mas-commands mas-mono">
      {lines.map((commandLine) => (
        <code key={commandLine} className="mas-commands__line">
          {commandLine}
        </code>
      ))}
    </pre>
  )
}
