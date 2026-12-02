// Motion asked from script follows `prefers-reduced-motion` too (docs/UI_DESIGN.md, section 4): the
// CSS of base.css cuts transitions, animations and `scroll-behavior`, but not a `behavior: 'smooth'`
// passed to scrollIntoView or scrollTo.

/** The system asks for less motion. */
export function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** `smooth`, or `auto` (an immediate jump) when the system asks for less motion. */
export function scrollBehavior(): ScrollBehavior {
  return prefersReducedMotion() ? 'auto' : 'smooth'
}
