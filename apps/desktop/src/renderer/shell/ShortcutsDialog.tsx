// The help of the keyboard shortcuts (wave 08, section 6.8): every shortcut of the window, by group,
// in the language shown (shortcutList.ts), in the modal ShortcutsHelp. Opened by "?" or the button at
// the foot of the rail; Escape or its button closes it. While it is open, the keys stop inside it:
// a key pressed in the help never accepts or rejects an element of the screen under it.
import { useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { ShortcutsHelp, type ShortcutGroup } from '../components/ShortcutsHelp.tsx'
import { SHORTCUT_GROUPS } from './shortcutList.ts'

export interface ShortcutsDialogProps {
  readonly open: boolean
  readonly onClose: () => void
}

export function ShortcutsDialog({ open, onClose }: ShortcutsDialogProps) {
  const { t } = useTranslation(['shell', 'common'])
  const groups = useMemo<ShortcutGroup[]>(
    () =>
      SHORTCUT_GROUPS.map((group) => ({
        id: group.id,
        title: t(`shell:${group.title}`),
        shortcuts: group.shortcuts.map((shortcut) => ({
          id: shortcut.id,
          keys: shortcut.keys,
          description:
            shortcut.section === undefined
              ? t(`shell:${shortcut.description}`)
              : t(`shell:${shortcut.description}`, { section: t(`common:sections.${shortcut.section}`) }),
        })),
      })),
    [t],
  )
  // A native listener, so that the key stops here, before the window where the screens listen
  // (useShortcuts). Escape still closes the dialog: that is its default action, not a listener.
  const keys = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const element = keys.current
    if (element === null) return undefined
    const stop = (event: KeyboardEvent): void => event.stopPropagation()
    element.addEventListener('keydown', stop)
    return () => element.removeEventListener('keydown', stop)
  }, [])
  return (
    <div ref={keys} className="mas-shell-shortcuts">
      <ShortcutsHelp open={open} onClose={onClose} groups={groups} />
    </div>
  )
}
