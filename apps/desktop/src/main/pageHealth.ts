// The health of the window's page (audit of wave 07, #4; I-8): a crashed page is reloaded once on
// its own, and the user is asked if it dies again soon after; a hung page asks to wait or reload; a
// failed load of the entry page is a native error, not only a log line. Pure decisions over a small
// state: index.ts wires them to Electron, the tests drive them directly.
import { isAllowedNavigation } from './security.ts'

/** A second crash within this time of the previous one asks the user instead of reloading again. */
export const CRASH_REPEAT_WINDOW_MS = 5 * 60_000
/** Chromium's ERR_ABORTED: a load replaced by another (a reload, a refused navigation), not a failure. */
export const ERR_ABORTED = -3

/** What to do when the page's process is gone. */
export type GoneDecision = 'ignore' | 'reload' | 'ask'

export interface PageHealth {
  /** Whether the page can receive a message and answer it: not gone, not hung. */
  alive(): boolean
  /** `render-process-gone`; `closing` when the window is closing or destroyed. */
  gone(closing: boolean): GoneDecision
  /** `unresponsive`: ask once, then nothing while the page stays hung. */
  hung(): 'ask' | 'ignore'
  /** `responsive`. */
  responsive(): void
  /** The page is crashed on purpose to reload it (a hung page): its end is not a crash. */
  forcedReload(): void
  /** `did-finish-load`: the page is back. */
  loaded(): void
}

export function createPageHealth(now: () => number = Date.now): PageHealth {
  let lastCrashAt: number | null = null
  let gone = false
  let hung = false
  let forced = false

  return {
    alive: () => !gone && !hung,
    gone(closing) {
      gone = true
      if (closing) return 'ignore'
      if (forced) {
        forced = false
        return 'ignore'
      }
      const at = now()
      const repeated = lastCrashAt !== null && at - lastCrashAt < CRASH_REPEAT_WINDOW_MS
      lastCrashAt = at
      return repeated ? 'ask' : 'reload'
    },
    hung() {
      if (hung) return 'ignore'
      hung = true
      return 'ask'
    },
    responsive() {
      hung = false
    },
    forcedReload() {
      forced = true
    },
    loaded() {
      gone = false
      hung = false
      forced = false
    },
  }
}

export interface LoadFailure {
  readonly errorCode: number
  readonly isMainFrame: boolean
  /** The address that failed (`validatedURL` of `did-fail-load`). */
  readonly url: string
}

/** Whether a failed load is the window's own page failing, not an aborted load or another frame. */
export function isEntryLoadFailure(failure: LoadFailure, entries: readonly string[]): boolean {
  return failure.isMainFrame && failure.errorCode !== ERR_ABORTED && isAllowedNavigation(failure.url, entries)
}
