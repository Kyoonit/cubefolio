// The page scroll lock shared by every modal dialog (docs/UI_DESIGN.md, section 5). While at least
// one dialog is open the page behind it does not scroll. The page's own scrollbar track stays in
// place (`scrollbar-gutter: stable`), so that nothing jumps sideways when the scrollbar would
// otherwise disappear, and the scroll position is put back when the last dialog closes. Dialogs
// may nest (a confirmation over the shortcuts help): the lock is counted, and only the first one
// locks and the last one unlocks. The logic works on a small host object, so that it can be tested
// without a browser; useModalDialog.ts binds it to the real document.

/** The part of CSSStyleDeclaration the lock writes to. */
export interface ScrollLockStyle {
  getPropertyValue(property: string): string
  setProperty(property: string, value: string): void
  removeProperty(property: string): string
}

/** What the lock needs to know about the page it locks. */
export interface ScrollLockHost {
  /** The style of the scrolling root element (`<html>`). */
  readonly style: ScrollLockStyle
  /** The current vertical scroll position of the page. */
  scrollTop(): number
  /** Puts the page back at a vertical scroll position. */
  scrollTo(top: number): void
  /** True when the page shows a scrollbar that takes room (a track of some width). */
  hasScrollbar(): boolean
}

export interface ScrollLock {
  /** Locks the page; the returned function releases this lock once (calling it again does nothing). */
  acquire(): () => void
  /** How many locks are held right now. */
  readonly depth: number
}

const OVERFLOW = 'overflow'
const GUTTER = 'scrollbar-gutter'

interface Saved {
  readonly overflow: string
  readonly gutter: string
  readonly top: number
}

export function createScrollLock(host: ScrollLockHost): ScrollLock {
  let depth = 0
  let saved: Saved | null = null

  const restore = (property: string, value: string): void => {
    if (value === '') host.style.removeProperty(property)
    else host.style.setProperty(property, value)
  }

  return {
    get depth() {
      return depth
    },
    acquire() {
      if (depth === 0) {
        saved = {
          overflow: host.style.getPropertyValue(OVERFLOW),
          gutter: host.style.getPropertyValue(GUTTER),
          top: host.scrollTop(),
        }
        // Only a page that shows a scrollbar keeps its track: otherwise the gutter would be new room.
        if (host.hasScrollbar()) host.style.setProperty(GUTTER, 'stable')
        host.style.setProperty(OVERFLOW, 'hidden')
      }
      depth += 1
      let released = false
      return () => {
        if (released) return
        released = true
        depth -= 1
        if (depth === 0 && saved !== null) {
          const { overflow, gutter, top } = saved
          saved = null
          restore(OVERFLOW, overflow)
          restore(GUTTER, gutter)
          host.scrollTo(top)
        }
      }
    },
  }
}
