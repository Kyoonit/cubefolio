// The navigation rail: full height, fixed, the only part of the window allowed to scroll on its own
// (docs/UI_DESIGN.md, section 5, rule 2). Icon above name; the current section is marked by
// aria-current="page" and drawn as selected. Only delivered sections appear. The foot may also hold
// buttons that are not sections (the help of the keyboard shortcuts, wave 08), drawn the same way.
import type { LucideIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Icon } from '../components/Icon.tsx'
import { classNames } from '../components/classNames.ts'
import { FOOT_SECTIONS, SECTION_ICONS, SECTION_IDS, type SectionId } from './sections.ts'

/** A button of the foot of the rail that opens something other than a section (the shortcuts help). */
export interface RailAction {
  readonly id: string
  readonly label: string
  readonly icon: LucideIcon
  readonly onClick: () => void
  /** What it opens, for assistive technologies (`dialog`). */
  readonly opens?: 'dialog'
}

export interface RailProps {
  /** Sections whose screen exists; the others are not shown at all. */
  readonly available: readonly SectionId[]
  readonly current: SectionId | null
  readonly onNavigate: (section: SectionId) => void
  /** Drawn at the foot, above the foot sections, like a section. */
  readonly footActions?: readonly RailAction[]
}

export function Rail({ available, current, onNavigate, footActions = [] }: RailProps) {
  const { t } = useTranslation(['components', 'common'])
  const shown = SECTION_IDS.filter((id) => available.includes(id))
  const main = shown.filter((id) => !FOOT_SECTIONS.includes(id))
  const foot = shown.filter((id) => FOOT_SECTIONS.includes(id))
  const item = (id: SectionId) => (
    <li key={id}>
      <button
        type="button"
        className={classNames('mas-rail__item', id === current && 'mas-rail__item--current')}
        aria-current={id === current ? 'page' : undefined}
        onClick={() => onNavigate(id)}
      >
        <Icon icon={SECTION_ICONS[id]} size="lg" />
        <span className="mas-rail__label">{t(`common:sections.${id}`)}</span>
      </button>
    </li>
  )
  const action = (entry: RailAction) => (
    <li key={entry.id}>
      <button type="button" className="mas-rail__item" aria-haspopup={entry.opens} onClick={entry.onClick}>
        <Icon icon={entry.icon} size="lg" />
        <span className="mas-rail__label">{entry.label}</span>
      </button>
    </li>
  )
  return (
    <nav className="mas-rail" aria-label={t('components:rail.label')}>
      <ul className="mas-rail__list">{main.map(item)}</ul>
      {foot.length === 0 && footActions.length === 0 ? null : (
        <ul className="mas-rail__list mas-rail__list--foot">
          {footActions.map(action)}
          {foot.map(item)}
        </ul>
      )}
    </nav>
  )
}
