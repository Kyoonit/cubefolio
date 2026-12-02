// The global keyboard shortcuts of the window (wave 08, section 6.8), without React: which key does
// what (one map for useShortcuts, listened to once by the shell), and how the cursor is placed in
// the search of the screen. A screen marks its search field (or the box holding it) with
// `data-mas-search`; when the screen has none, the explorer is opened and the cursor goes into its
// search as soon as the field appears. The keys of the screens (review, comparator) are never taken.
import { type ShortcutHandler, type ShortcutMap } from '../components/shortcuts.ts'
import { type Route } from '../navigation/navigation.ts'
import { routeOfSection } from './routes.ts'
import { CLOSE_KEY, HELP_KEY, SEARCH_KEYS, SECTION_KEY_ALIASES, SECTION_KEYS } from './shortcutList.ts'

export interface GlobalShortcutActions {
  readonly navigate: (route: Route) => void
  readonly focusSearch: () => void
  readonly openHelp: () => void
  readonly closeHelp: () => void
  /** True while a dialog of a screen is open: the global keys then do nothing. */
  readonly blocked?: () => boolean
}

/** What the keys do: with the help open, only Escape (which closes it); else search, sections, help. */
export function globalShortcutMap(actions: GlobalShortcutActions, helpOpen: boolean): ShortcutMap {
  if (helpOpen) return { [CLOSE_KEY]: () => actions.closeHelp() }
  const guarded =
    (run: () => void): ShortcutHandler =>
    () => {
      if (actions.blocked?.() === true) return
      run()
    }
  const map: Record<string, ShortcutHandler> = {}
  for (const combo of SEARCH_KEYS) map[combo] = guarded(actions.focusSearch)
  for (const { combo, section } of [...SECTION_KEYS, ...SECTION_KEY_ALIASES]) {
    map[combo] = guarded(() => actions.navigate(routeOfSection(section)))
  }
  map[HELP_KEY] = guarded(actions.openHelp)
  return map
}

/**
 * Combinations handled even while typing in a field: they type nothing there. "/" and "?" are
 * characters, so they stay with the field.
 */
export const GLOBAL_KEYS_IN_FIELDS: readonly string[] = [
  'ctrl+k',
  ...SECTION_KEYS.map((key) => key.combo),
  ...SECTION_KEY_ALIASES.map((key) => key.combo),
]

export const SEARCH_SELECTOR = '[data-mas-search]'

/** The part of an element focusSearchField uses (an Element in the window, a plain object in tests). */
export interface FieldLike {
  readonly tagName?: string
  focus?: (options?: { readonly preventScroll?: boolean }) => void
  select?: () => void
  querySelector?: (selector: string) => FieldLike | null
}

export interface SearchRoot {
  querySelector(selector: string): FieldLike | null
}

function isTextField(element: FieldLike): boolean {
  const tag = (element.tagName ?? '').toUpperCase()
  return tag === 'INPUT' || tag === 'TEXTAREA'
}

/** Places the cursor in the search of the screen, its text selected; false when there is none. */
export function focusSearchField(root: SearchRoot): boolean {
  const marked = root.querySelector(SEARCH_SELECTOR)
  if (marked === null) return false
  const field = isTextField(marked) ? marked : (marked.querySelector?.('input, textarea') ?? marked)
  if (typeof field.focus !== 'function') return false
  field.focus()
  if (typeof field.select === 'function') field.select()
  return true
}

export interface RetryOptions {
  /** Milliseconds between two attempts. */
  readonly interval: number
  /** Milliseconds after which it gives up. */
  readonly timeout: number
}

/** How long the cursor waits for the search of the explorer opened by Ctrl+K or "/". */
export const SEARCH_WAIT: RetryOptions = { interval: 50, timeout: 5000 }

/**
 * Tries `attempt` every `interval` until it returns true or `timeout` has passed (the first try
 * after one interval: the screen is drawn after the navigation). Returns what stops it early.
 */
export function retryUntil(attempt: () => boolean, options: RetryOptions): () => void {
  let elapsed = 0
  let handle: ReturnType<typeof setTimeout> | null = null
  const tick = (): void => {
    handle = null
    elapsed += options.interval
    if (attempt() || elapsed >= options.timeout) return
    handle = setTimeout(tick, options.interval)
  }
  handle = setTimeout(tick, options.interval)
  return () => {
    if (handle !== null) clearTimeout(handle)
    handle = null
  }
}

/** One wait at a time: a new one stops the one before. */
export interface SearchWait {
  start(attempt: () => boolean): void
  stop(): void
}

export function createSearchWait(options: RetryOptions = SEARCH_WAIT): SearchWait {
  let stopCurrent: (() => void) | null = null
  const stop = (): void => {
    stopCurrent?.()
    stopCurrent = null
  }
  return {
    start(attempt) {
      stop()
      stopCurrent = retryUntil(attempt, options)
    },
    stop,
  }
}
