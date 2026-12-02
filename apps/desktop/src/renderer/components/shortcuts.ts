// Keyboard shortcuts of a screen: `useShortcuts({ 'ctrl+f': focusSearch, a: accept }, options)`.
// A combination is written with `+` between its parts: modifiers (ctrl, alt, shift, meta, mod = ctrl,
// or the Command key on a Mac) then one key, as KeyboardEvent.key names it, case ignored (`f`, `?`,
// `arrowright`, `escape`, `space`). A key typed in a text field, a list or an editable element is
// left to it, except the combinations named in `allowInFields`. ShortcutsHelp shows the list.
import { useEffect, useEffectEvent } from 'react'

export interface ParsedCombo {
  readonly key: string
  readonly ctrl: boolean
  readonly alt: boolean
  readonly shift: boolean
  readonly meta: boolean
}

/** The part of a KeyboardEvent the matching reads. */
export interface KeyLike {
  readonly key: string
  readonly ctrlKey: boolean
  readonly altKey: boolean
  readonly shiftKey: boolean
  readonly metaKey: boolean
}

export const MODIFIERS = ['ctrl', 'alt', 'shift', 'meta'] as const

const KEY_ALIASES: Readonly<Record<string, string>> = {
  esc: 'escape',
  space: ' ',
  spacebar: ' ',
  plus: '+',
  up: 'arrowup',
  down: 'arrowdown',
  left: 'arrowleft',
  right: 'arrowright',
  del: 'delete',
  return: 'enter',
}

/** Whether the platform's main modifier is the Command key (macOS). */
function isMac(): boolean {
  return typeof navigator !== 'undefined' && /mac/i.test(navigator.platform)
}

/** `ctrl+shift+f` → its parts. `mod` is ctrl, or meta on a Mac. */
export function parseCombo(combo: string, mac = isMac()): ParsedCombo {
  // A combination ending in "+" names the plus key itself ("ctrl++").
  const trimmed = combo.trim().toLowerCase()
  const plusKey = trimmed.endsWith('++') || trimmed === '+'
  const parts = (plusKey ? trimmed.slice(0, -1) : trimmed).split('+').filter((part) => part !== '')
  const keyPart = plusKey ? '+' : (parts.pop() ?? '')
  const flags = new Set(parts.map((part) => (part === 'mod' ? (mac ? 'meta' : 'ctrl') : part)))
  return {
    key: KEY_ALIASES[keyPart] ?? keyPart,
    ctrl: flags.has('ctrl') || flags.has('control'),
    alt: flags.has('alt') || flags.has('option'),
    shift: flags.has('shift'),
    meta: flags.has('meta') || flags.has('cmd') || flags.has('win'),
  }
}

/** A key that is a printed character other than a letter: Shift is how it is typed, not a modifier. */
function isSymbol(key: string): boolean {
  return [...key].length === 1 && !/\p{L}/u.test(key) && key !== ' '
}

export function matchesCombo(event: KeyLike, combo: ParsedCombo | string): boolean {
  const wanted = typeof combo === 'string' ? parseCombo(combo) : combo
  const key = event.key.toLowerCase()
  if (key !== wanted.key) return false
  if (event.ctrlKey !== wanted.ctrl || event.altKey !== wanted.alt || event.metaKey !== wanted.meta) return false
  return isSymbol(key) ? true : event.shiftKey === wanted.shift
}

const NON_TEXT_INPUTS = new Set(['button', 'checkbox', 'color', 'file', 'image', 'radio', 'range', 'reset', 'submit'])

/** The part of an element `isTypingTarget` reads (an Element in the window, a plain object in tests). */
export interface TargetLike {
  readonly tagName?: string
  readonly type?: string
  readonly isContentEditable?: boolean
}

/** Whether a key pressed on `target` is typed into it: text fields, lists, editable elements. */
export function isTypingTarget(target: unknown): boolean {
  if (typeof target !== 'object' || target === null) return false
  const element = target as TargetLike
  if (element.isContentEditable === true) return true
  const tag = (element.tagName ?? '').toUpperCase()
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (tag === 'INPUT') return !NON_TEXT_INPUTS.has((element.type ?? 'text').toLowerCase())
  return false
}

/** The parts of a combination, in the order they are pressed, for ShortcutsHelp (`['ctrl', 'f']`). */
export function comboParts(combo: string, mac = isMac()): string[] {
  const parsed = parseCombo(combo, mac)
  const parts: string[] = MODIFIERS.filter((modifier) => parsed[modifier])
  parts.push(parsed.key === ' ' ? 'space' : parsed.key)
  return parts
}

/** Returns false when it leaves the key to the page (a slider moved by the arrows): nothing is prevented. */
export type ShortcutHandler = (event: KeyboardEvent) => void | boolean
export type ShortcutMap = Readonly<Record<string, ShortcutHandler>>

export interface ShortcutOptions {
  /** false switches the shortcuts off (a dialog is open, the screen is busy); true by default. */
  readonly enabled?: boolean
  /** Combinations still handled while typing in a field (`escape`, `mod+f`). */
  readonly allowInFields?: readonly string[]
}

/** The handler of the first combination matching the event, or null. Exported for the tests. */
export function findShortcut(
  map: ShortcutMap,
  event: KeyLike & { readonly target?: unknown },
  allowInFields: readonly string[] = [],
): ShortcutHandler | null {
  const typing = isTypingTarget(event.target)
  for (const [combo, handler] of Object.entries(map)) {
    if (!matchesCombo(event, combo)) continue
    if (typing && !allowInFields.some((allowed) => matchesCombo(event, allowed))) continue
    return handler
  }
  return null
}

/** A key event as the window gives it; a plain object in the tests. */
export interface ShortcutEvent extends KeyLike {
  readonly target?: unknown
  readonly defaultPrevented: boolean
  readonly isComposing: boolean
  preventDefault(): void
}

/**
 * Runs the shortcut of the event, if any. True when the key was taken: its default is then prevented.
 * A handler that returns false leaves the key to the page (nothing prevented).
 */
export function dispatchShortcut(
  map: ShortcutMap,
  event: ShortcutEvent,
  allowInFields: readonly string[] = [],
): boolean {
  if (event.defaultPrevented || event.isComposing) return false
  const handler = findShortcut(map, event, allowInFields)
  // The window always hands a KeyboardEvent; the tests a plain object of the same shape.
  if (handler === null || handler(event as KeyboardEvent) === false) return false
  event.preventDefault()
  return true
}

/**
 * Listens to the keys of the whole window while the component is shown. The map may change from
 * one render to the next (handlers closing over state): the latest one is used.
 */
export function useShortcuts(map: ShortcutMap, options: ShortcutOptions = {}): void {
  const enabled = options.enabled ?? true
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    dispatchShortcut(map, event, options.allowInFields ?? [])
  })
  useEffect(() => {
    if (!enabled) return
    const listener = (event: KeyboardEvent): void => onKey(event)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [enabled])
}
