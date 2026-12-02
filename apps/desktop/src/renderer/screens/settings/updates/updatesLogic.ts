// The rules of the Updates section of Settings (wave 10, section 6.5): what each phase offers,
// when a check may start, and what a refusal to install shows. Pure: the section only draws it.
import { type UpdateChannel } from '@mas/contracts'
import { type OperationSnapshot, type UpdateBusy, type UpdateState } from '@mas/contracts/ipc'

/** The phases in which a check may be asked for. */
const CHECKABLE: ReadonlySet<UpdateState['phase']> = new Set(['idle', 'up-to-date', 'available', 'downloaded', 'error'])

/** Whether "Check for updates" can be pressed: not while it, a download or an installation runs. */
export function canCheck(state: UpdateState, pending: boolean): boolean {
  return !pending && CHECKABLE.has(state.phase)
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
