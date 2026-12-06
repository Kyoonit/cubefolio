// The rules of the Updates section of Settings (wave 10, section 6.5): what each phase offers,
// when a check may start, what a refusal to install shows and, since wave U2, which failure points to
// the release page and what the indicator of the title bar says. Pure: the section only draws it.
import { type UpdateChannel } from '@mas/contracts'
import {
  type OperationSnapshot,
  type ReleaseNotes,
  type UpdateBusy,
  type UpdateErrorCode,
  type UpdateState,
} from '@mas/contracts/ipc'

/** The phases in which a check may be asked for. */
const CHECKABLE: ReadonlySet<UpdateState['phase']> = new Set(['idle', 'up-to-date', 'available', 'downloaded', 'error'])

/**
 * Whether "Check for updates" can be pressed: not while it, a download or an installation runs, and
 * not while the server's wait runs (rate-limited: nothing is asked of it before `nextRetryAt`).
 */
export function canCheck(state: UpdateState, pending: boolean, now: number): boolean {
  return !pending && CHECKABLE.has(state.phase) && !waitsForServer(state, now)
}

/** Whether the version installed is a pre-release (`0.10.0-beta.1`). */
export function isPrereleaseVersion(version: string): boolean {
  return version.includes('-')
}

/**
 * Choosing `stable` while a beta is installed does not go back to a stable version: the
 * application waits for a stable version higher than the one installed (no downgrade).
 */
export function waitsForHigherStable(state: UpdateState, channel: UpdateChannel): boolean {
  return channel === 'stable' && isPrereleaseVersion(state.installedVersion)
}

/** The share of the download done, from 0 to 1; null while the total is unknown. */
export function downloadShare(progress: UpdateState['progress']): number | null {
  if (progress === null || progress.total <= 0) return null
  return Math.min(1, Math.max(0, progress.transferred / progress.total))
}

/** What keeps the installation waiting: the operations (the refusal says them, else the live ones) and the studio. */
export interface Waiting {
  readonly operations: readonly OperationSnapshot[]
  readonly studio: boolean
}

/**
 * The installation is waiting for long operations: it was refused, or the main process says so.
 * Null when it is not waiting.
 */
export function waitingOf(
  state: UpdateState,
  refusal: UpdateBusy | null,
  live: readonly OperationSnapshot[],
): Waiting | null {
  if (refusal !== null) return { operations: refusal.operations, studio: refusal.studio }
  if (state.waitingForOperations) return { operations: live, studio: false }
  return null
}

/** The technical line behind an update error (the main process writes it in English; it is the detail, never the sentence). */
export function updateErrorDetail(state: UpdateState): string | undefined {
  const message = state.error?.message ?? ''
  return message === '' ? undefined : message
}

// ---- Wave U2: release notes, failures that point to the release page, the indicator outside Settings

/**
 * The tag of a heading of the release notes. The section's heading is an h2 and "Release notes" an
 * h3; with several versions each version has an h4, so the notes' own headings start one level lower.
 * A heading never goes deeper than h6.
 */
export function noteHeadingTag(level: 1 | 2 | 3, underVersion: boolean): 'h4' | 'h5' | 'h6' {
  const depth = Math.min(6, (underVersion ? 5 : 4) + level - 1)
  return depth === 4 ? 'h4' : depth === 5 ? 'h5' : 'h6'
}

/** Whether the notes hold anything to draw (a version with at least one block). */
export function hasNotes(notes: ReleaseNotes): boolean {
  return notes.entries.some((entry) => entry.blocks.length > 0)
}

/**
 * Failures of a check or a download that the release page can get around (decision T-3: no mirror
 * of our own; the application points to the page where the installer can be downloaded by hand).
 */
const RELEASE_PAGE_ERRORS: ReadonlySet<UpdateErrorCode> = new Set(['network', 'rate-limited', 'stalled', 'feed'])

/** Whether an error offers "Open the release page". */
export function offersReleasePage(state: UpdateState): boolean {
  return state.phase === 'error' && state.error !== null && RELEASE_PAGE_ERRORS.has(state.error.code)
}

/** The errors after which the main process plans another attempt itself (`nextRetryAt`). */
const RETRIED_ERRORS: ReadonlySet<UpdateErrorCode> = new Set(['network', 'rate-limited', 'stalled'])

/** The note under an error that says when the next attempt comes; null when there is none. */
export function retryNoteOf(
  state: UpdateState,
): { readonly kind: 'retry' | 'rate-limited'; readonly at: string } | null {
  const code = state.error?.code
  if (state.phase !== 'error' || code === undefined || state.nextRetryAt === null) return null
  if (!RETRIED_ERRORS.has(code)) return null
  return { kind: code === 'rate-limited' ? 'rate-limited' : 'retry', at: state.nextRetryAt }
}

/** The server asked to wait (rate-limited) and the wait is not over: nothing may be asked of it. */
export function waitsForServer(state: UpdateState, now: number): boolean {
  if (state.error?.code !== 'rate-limited' || state.nextRetryAt === null) return false
  return Date.parse(state.nextRetryAt) > now
}

/** How many times the watchdog started the download again; 0 outside a download. */
export function downloadResumes(state: UpdateState): number {
  return state.phase === 'downloading' ? (state.progress?.resumes ?? 0) : 0
}

/** The small control of the title bar: what it says, or null when there is nothing to say. */
export type UpdateIndicator = 'failed' | 'ready' | 'available'

export function updateIndicatorOf(state: UpdateState | null): UpdateIndicator | null {
  if (state === null) return null
  if (state.installFailure !== null) return 'failed'
  if (state.phase === 'downloaded') return 'ready'
  if (state.phase === 'available') return 'available'
  return null
}
