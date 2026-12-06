// Motion asked from script follows `prefers-reduced-motion` too (docs/UI_DESIGN.md, section 4): the
// CSS of base.css cuts transitions, animations and `scroll-behavior`, but not a `behavior: 'smooth'`
// passed to scrollIntoView or scrollTo.
//
// Wave U3 (reduce animations): the setting `desktop.reduceMotion` asks the same as the system's
// preference. The shell writes it on <html data-reduce-motion="true">, where the theme is written,
// and base.css applies the same rules to that attribute as to the media query.

const REDUCE_QUERY = '(prefers-reduced-motion: reduce)'

/** Less motion is wanted: the setting of the application, or the system's preference. */
export function reduceMotionWanted(setting: boolean | undefined, systemReduces: boolean): boolean {
  return setting === true || systemReduces
}

/** The system asks for less motion. */
export function systemReducesMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia(REDUCE_QUERY).matches
}

/** Calls `listener` when the system's preference changes; returns the unsubscribe function. */
export function onSystemMotionChange(listener: () => void): () => void {
  if (typeof matchMedia !== 'function') return () => undefined
  const query = matchMedia(REDUCE_QUERY)
  query.addEventListener('change', listener)
  return () => query.removeEventListener('change', listener)
}

/** Writes the setting on <html>: the attribute is present only when the setting asks for less motion. */
export function applyReduceMotion(setting: boolean | undefined, root?: HTMLElement): void {
  const element = root ?? (typeof document === 'undefined' ? null : document.documentElement)
  if (element === null) return
  if (setting === true) element.dataset['reduceMotion'] = 'true'
  else delete element.dataset['reduceMotion']
}

/** The setting written on <html> asks for less motion. */
function settingReducesMotion(): boolean {
  return typeof document !== 'undefined' && document.documentElement.dataset['reduceMotion'] === 'true'
}

/** Less motion is wanted now: the setting written on <html>, or the system's preference. */
export function prefersReducedMotion(): boolean {
  return reduceMotionWanted(settingReducesMotion(), systemReducesMotion())
}

/** `smooth`, or `auto` (an immediate jump) when less motion is wanted. */
export function scrollBehavior(): ScrollBehavior {
  return prefersReducedMotion() ? 'auto' : 'smooth'
}
