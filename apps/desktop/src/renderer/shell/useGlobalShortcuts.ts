// The global keyboard shortcuts, listened to once by the shell (globalShortcuts.ts says which key
// does what): Alt+1 to Alt+8 open the sections, Ctrl+K or "/" place the cursor in the search, "?"
// opens the help, Escape closes it. Nothing happens while a dialog of a screen is open.
import { useCallback, useEffect, useState } from 'react'
import { useShortcuts } from '../components/shortcuts.ts'
import { type Navigation } from '../navigation/navigation.ts'
import { GLOBAL_KEYS_IN_FIELDS, createSearchWait, focusSearchField, globalShortcutMap } from './globalShortcuts.ts'

export interface ShortcutsHelpState {
  readonly helpOpen: boolean
  readonly openHelp: () => void
  readonly closeHelp: () => void
}

/** A dialog of a screen is open (the help is not counted: its keys stop inside it). */
function screenDialogOpen(): boolean {
  return typeof document !== 'undefined' && document.querySelector('dialog[open]') !== null
}

export function useGlobalShortcuts(navigation: Navigation): ShortcutsHelpState {
  const [helpOpen, setHelpOpen] = useState(false)
  const openHelp = useCallback(() => setHelpOpen(true), [])
  const closeHelp = useCallback(() => setHelpOpen(false), [])
  // The wait for the search of the explorer, stopped by another wait, another screen or the end.
  const [wait] = useState(createSearchWait)
  useEffect(() => () => wait.stop(), [wait])
  const screen = navigation.route.screen
  useEffect(() => {
    if (screen !== 'explorer') wait.stop()
  }, [screen, wait])

  const focusSearch = (): void => {
    wait.stop()
    if (focusSearchField(document)) return
    if (navigation.route.screen !== 'explorer') navigation.navigate({ screen: 'explorer', collectionId: null })
    wait.start(() => focusSearchField(document))
  }

  useShortcuts(
    globalShortcutMap(
      { navigate: (route) => navigation.navigate(route), focusSearch, openHelp, closeHelp, blocked: screenDialogOpen },
      helpOpen,
    ),
    { allowInFields: GLOBAL_KEYS_IN_FIELDS },
  )
  return { helpOpen, openHelp, closeHelp }
}
