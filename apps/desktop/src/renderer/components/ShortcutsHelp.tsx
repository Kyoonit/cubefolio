// The keyboard shortcuts of a screen, in a dialog (opened with "?" or from a menu): groups of keys
// and what they do, the same combinations as useShortcuts (shortcuts.ts) receives. Keys are drawn as
// keycaps in the language shown ("Ctrl", "Maj"); a shortcut with alternatives lists them all. The
// list alone (ShortcutsList) can also sit in a page.
import { Fragment, useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from './Button.tsx'
import { comboParts } from './shortcuts.ts'
import { useModalDialog } from './useModalDialog.ts'

export interface ShortcutEntry {
  readonly id: string
  /** A combination ("mod+f", "?", "shift+arrowdown"), or several that do the same. */
  readonly keys: string | readonly string[]
  /** What it does ("Search the collection"). */
  readonly description: string
}

export interface ShortcutGroup {
  readonly id: string
  readonly title: string
  readonly shortcuts: readonly ShortcutEntry[]
}

export interface ShortcutsHelpProps {
  readonly open: boolean
  readonly onClose: () => void
  readonly groups: readonly ShortcutGroup[]
  /** "Keyboard shortcuts" by default. */
  readonly title?: string
}

/** Keys with a name in the language shown. */
const NAMED_KEYS = new Set([
  'ctrl',
  'alt',
  'shift',
  'meta',
  'escape',
  'enter',
  'space',
  'tab',
  'delete',
  'backspace',
  'home',
  'end',
  'pageup',
  'pagedown',
])

/** Arrows, drawn as such (assistive technologies read their names). */
const ARROWS: Readonly<Record<string, string>> = {
  arrowup: '↑',
  arrowdown: '↓',
  arrowleft: '←',
  arrowright: '→',
}

function Keycap({ part }: { readonly part: string }) {
  const { t } = useTranslation('components')
  const text = NAMED_KEYS.has(part) ? t(`shortcuts.keys.${part}`) : (ARROWS[part] ?? part.toUpperCase())
  return <kbd className="mas-kbd">{text}</kbd>
}

function Combination({ combo }: { readonly combo: string }) {
  const parts = comboParts(combo)
  return (
    <span className="mas-shortcuts__combo">
      {parts.map((part, index) => (
        <Fragment key={`${part}-${index}`}>
          {index === 0 ? null : (
            <span className="mas-shortcuts__plus" aria-hidden="true">
              +
            </span>
          )}
          <Keycap part={part} />
        </Fragment>
      ))}
    </span>
  )
}

export function ShortcutsList({ groups }: { readonly groups: readonly ShortcutGroup[] }) {
  const { t } = useTranslation('components')
  return (
    <div className="mas-shortcuts">
      {groups.map((group) => (
        <section key={group.id} className="mas-shortcuts__group">
          <h3 className="mas-shortcuts__title">{group.title}</h3>
          <dl className="mas-shortcuts__list">
            {group.shortcuts.map((shortcut) => {
              const combos = typeof shortcut.keys === 'string' ? [shortcut.keys] : shortcut.keys
              return (
                <div key={shortcut.id} className="mas-shortcuts__row">
                  <dt className="mas-shortcuts__keys">
                    {combos.map((combo, index) => (
                      <Fragment key={combo}>
                        {index === 0 ? null : <span className="mas-shortcuts__or">{t('shortcuts.or')}</span>}
                        <Combination combo={combo} />
                      </Fragment>
                    ))}
                  </dt>
                  <dd className="mas-shortcuts__description">{shortcut.description}</dd>
                </div>
              )
            })}
          </dl>
        </section>
      ))}
    </div>
  )
}

export function ShortcutsHelp({ open, onClose, groups, title }: ShortcutsHelpProps) {
  const { t } = useTranslation('components')
  const dialog = useModalDialog(open)
  const id = useId()
  return (
    <dialog
      ref={dialog}
      className="mas-dialog mas-dialog--shortcuts"
      aria-labelledby={`${id}-title`}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
    >
      {open ? (
        <div className="mas-dialog__body">
          <h2 className="mas-dialog__title" id={`${id}-title`}>
            {title ?? t('shortcuts.title')}
          </h2>
          <ShortcutsList groups={groups} />
          <div className="mas-dialog__actions">
            <Button variant="primary" onClick={onClose}>
              {t('shortcuts.close')}
            </Button>
          </div>
        </div>
      ) : null}
    </dialog>
  )
}
