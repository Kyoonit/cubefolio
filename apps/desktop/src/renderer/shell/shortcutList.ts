// Every keyboard shortcut of the window (wave 08, section 6.8), as the help shows them (? or the
// button at the foot of the rail): the global ones, handled once by the shell (globalShortcuts.ts),
// then those of the explorer grid (VirtualGrid), of the review of an update and of the comparator,
// handled by their screens. One list, so that the help never says something the keys do not do.
// Descriptions are keys of shell.json (`shortcuts.<group>.<id>`); section names stay in English.
import { SECTION_IDS, type SectionId } from '../layout/sections.ts'

export const SHORTCUT_GROUP_IDS = ['global', 'explorer', 'review', 'comparator'] as const
export type ShortcutGroupId = (typeof SHORTCUT_GROUP_IDS)[number]

export interface ShortcutDefinition {
  readonly id: string
  /** A combination as useShortcuts reads it, or several that do the same. */
  readonly keys: string | readonly string[]
  /** Key of shell.json: what it does. */
  readonly description: string
  /** The section it opens (its name goes into the description). */
  readonly section?: SectionId
}

export interface ShortcutGroupDefinition {
  readonly id: ShortcutGroupId
  /** Key of shell.json: the title of the group. */
  readonly title: string
  readonly shortcuts: readonly ShortcutDefinition[]
}

/** Places the cursor in the search of the screen, or opens the explorer and places it there. */
export const SEARCH_KEYS = ['ctrl+k', '/'] as const
/** Opens the help. */
export const HELP_KEY = '?'
/** Closes the help. */
export const CLOSE_KEY = 'escape'

export interface SectionKey {
  readonly combo: string
  readonly section: SectionId
}

/** Alt+1 to Alt+8: the sections, in the order of the rail. */
export const SECTION_KEYS: readonly SectionKey[] = SECTION_IDS.map((section, index) => ({
  combo: `alt+${String(index + 1)}`,
  section,
}))

/**
 * The keys of the digit row of a French keyboard (AZERTY) without Shift: there Alt and the key of 1
 * gives "&", not "1". The same sections are opened; the help shows Alt+1 to Alt+8 only.
 */
export const AZERTY_DIGIT_ROW = ['&', 'é', '"', "'", '(', '-', 'è', '_'] as const

export const SECTION_KEY_ALIASES: readonly SectionKey[] = SECTION_IDS.map((section, index) => ({
  combo: `alt+${AZERTY_DIGIT_ROW[index] ?? String(index + 1)}`,
  section,
}))

/** The shortcuts of the screens, which the shell must never take (checked by the tests). */
export const SCREEN_KEYS: Readonly<Record<Exclude<ShortcutGroupId, 'global'>, readonly string[]>> = {
  explorer: ['arrowleft', 'arrowright', 'arrowup', 'arrowdown', 'pageup', 'pagedown', 'home', 'end', 'enter'],
  review: ['a', 'r', 's', 'arrowleft', 'arrowright', 'u', 'ctrl+z'],
  comparator: ['1', '2', '3', '4', '+', '-', '0'],
}

export const SHORTCUT_GROUPS: readonly ShortcutGroupDefinition[] = [
  {
    id: 'global',
    title: 'shortcuts.groups.global',
    shortcuts: [
      { id: 'search', keys: SEARCH_KEYS, description: 'shortcuts.global.search' },
      ...SECTION_KEYS.map(({ combo, section }) => ({
        id: `section-${section}`,
        keys: combo,
        description: 'shortcuts.global.section',
        section,
      })),
      { id: 'help', keys: HELP_KEY, description: 'shortcuts.global.help' },
      { id: 'close', keys: CLOSE_KEY, description: 'shortcuts.global.close' },
    ],
  },
  {
    id: 'explorer',
    title: 'shortcuts.groups.explorer',
    shortcuts: [
      {
        id: 'move',
        keys: ['arrowleft', 'arrowright', 'arrowup', 'arrowdown'],
        description: 'shortcuts.explorer.move',
      },
      { id: 'page', keys: ['pageup', 'pagedown'], description: 'shortcuts.explorer.page' },
      { id: 'ends', keys: ['home', 'end'], description: 'shortcuts.explorer.ends' },
      { id: 'open', keys: 'enter', description: 'shortcuts.explorer.open' },
    ],
  },
  {
    id: 'review',
    title: 'shortcuts.groups.review',
    shortcuts: [
      { id: 'accept', keys: 'a', description: 'shortcuts.review.accept' },
      { id: 'reject', keys: 'r', description: 'shortcuts.review.reject' },
      { id: 'skip', keys: 's', description: 'shortcuts.review.skip' },
      { id: 'previous', keys: 'arrowleft', description: 'shortcuts.review.previous' },
      { id: 'next', keys: 'arrowright', description: 'shortcuts.review.next' },
      { id: 'undo', keys: ['u', 'ctrl+z'], description: 'shortcuts.review.undo' },
    ],
  },
  {
    id: 'comparator',
    title: 'shortcuts.groups.comparator',
    shortcuts: [
      { id: 'side', keys: '1', description: 'shortcuts.comparator.side' },
      { id: 'overlay', keys: '2', description: 'shortcuts.comparator.overlay' },
      { id: 'blink', keys: '3', description: 'shortcuts.comparator.blink' },
      { id: 'difference', keys: '4', description: 'shortcuts.comparator.difference' },
      { id: 'zoomIn', keys: '+', description: 'shortcuts.comparator.zoomIn' },
      { id: 'zoomOut', keys: '-', description: 'shortcuts.comparator.zoomOut' },
      { id: 'fit', keys: '0', description: 'shortcuts.comparator.fit' },
    ],
  },
]

/** Every combination of a definition, as a list. */
export function keysOf(shortcut: ShortcutDefinition): readonly string[] {
  return typeof shortcut.keys === 'string' ? [shortcut.keys] : shortcut.keys
}
