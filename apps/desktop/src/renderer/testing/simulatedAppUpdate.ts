// The updates of the application on the simulated engine (wave 10, section 6.5): the four
// `appUpdate.*` commands the main process answers. A check ends as the page's script says
// (`outcome`: nothing new, a version, or any error code), a download advances by timers, an
// installation is refused while a long operation runs and proposed again once nothing runs. Tests
// of the window drive it through `control` (window.masSimulatedEngine.appUpdate). Synthetic data
// only.
import {
  type IpcEventPayload,
  type OperationSnapshot,
  type UpdateErrorCode,
  type UpdateInstallResult,
  type UpdateState,
} from '@mas/contracts/ipc'
import { type UpdateChannel } from '@mas/contracts'

/** What the next check finds. */
export type SimAppUpdateOutcome = 'up-to-date' | 'available' | UpdateErrorCode

export interface SimAppUpdateControl {
  /** The state the main process would report now. */
  readonly state: UpdateState
  /** What the next check finds (a version, by default). */
  outcome: SimAppUpdateOutcome
  /** A game client is open in the studio: an installation is refused for it too. */
  studioOpen: boolean
  /** Replaces fields of the state at once (no timer) and tells the window. */
  set(patch: Partial<UpdateState>): void
  /** The channel setting changed (settings.update): the state follows. */
  setChannel(channel: UpdateChannel): void
}

export interface SimAppUpdateHandlers {
  readonly 'appUpdate.status': (payload: Record<string, never>) => UpdateState
  readonly 'appUpdate.check': (payload: Record<string, never>) => UpdateState
  readonly 'appUpdate.download': (payload: Record<string, never>) => UpdateState
  readonly 'appUpdate.install': (payload: { when: 'now' | 'on-quit' }) => UpdateInstallResult
}

export interface SimAppUpdateHost {
  readonly iso: () => string
  readonly stepMs: number
  readonly later: (ms: number, run: () => void) => void
  readonly emit: (payload: IpcEventPayload<'appUpdate.state'>) => void
  /** The operations running now (generation, preview, integration, export…). */
  readonly running: () => readonly OperationSnapshot[]
  readonly installedVersion: string
  readonly channel: () => UpdateChannel
}

export const SIM_UPDATE_BYTES = 84_000_000

const NOTES = [
  'Added',
  '- The installer asks for a folder and creates a Start menu shortcut.',
  '- Updates are checked, downloaded and installed from Settings.',
  '',
  'Fixed',
  '- An export no longer keeps the collection busy.',
].join('\n')

export function createSimAppUpdate(host: SimAppUpdateHost): {
  readonly handlers: SimAppUpdateHandlers
  readonly control: SimAppUpdateControl
} {
  let state: UpdateState = {
    phase: 'idle',
    installedVersion: host.installedVersion,
    channel: host.channel(),
    unavailableReason: null,
    available: null,
    progress: null,
    error: null,
    lastCheckedAt: null,
    nextRetryAt: null,
    installOnQuit: false,
    waitingForOperations: false,
    proposeInstall: false,
  }

  const apply = (patch: Partial<UpdateState>): UpdateState => {
    state = { ...state, ...patch }
    const snapshot = state
    host.later(0, () => host.emit(snapshot))
    return state
  }

  const control: SimAppUpdateControl = {
    get state() {
      return state
    },
    outcome: 'available',
    studioOpen: false,
    set(patch) {
      apply(patch)
    },
    setChannel(channel) {
      if (state.channel !== channel) apply({ channel })
    },
  }

  const busy = () => ({ operations: [...host.running()], studio: control.studioOpen })
  const isBusy = (): boolean => {
    const now = busy()
    return now.operations.length > 0 || now.studio
  }

  function download(transferred: number): void {
    if (state.phase !== 'downloading') return
    if (transferred >= SIM_UPDATE_BYTES) {
      apply({
        phase: 'downloaded',
        progress: { transferred: SIM_UPDATE_BYTES, total: SIM_UPDATE_BYTES, bytesPerSecond: 0 },
      })
      return
    }
    apply({ progress: { transferred, total: SIM_UPDATE_BYTES, bytesPerSecond: 12_000_000 } })
    host.later(host.stepMs, () => download(transferred + SIM_UPDATE_BYTES / 8))
  }

  /** After a refusal: proposes the installation once nothing runs any more. */
  function waitForEnd(): void {
    host.later(host.stepMs, () => {
      if (!state.waitingForOperations) return
      if (isBusy()) waitForEnd()
      else apply({ waitingForOperations: false, proposeInstall: true })
    })
  }

  const handlers: SimAppUpdateHandlers = {
    'appUpdate.status': () => state,
    'appUpdate.check': () => {
      if (state.phase === 'unavailable' || state.phase === 'downloading' || state.phase === 'installing') return state
      const lastCheckedAt = host.iso()
      const outcome = control.outcome
      if (outcome === 'up-to-date') {
        return apply({ phase: 'up-to-date', available: null, error: null, lastCheckedAt, nextRetryAt: null })
      }
      if (outcome === 'available') {
        const beta = host.channel() === 'beta'
        return apply({
          phase: 'available',
          available: {
            version: beta ? '0.10.0-beta.2' : '0.10.0',
            prerelease: beta,
            releaseDate: lastCheckedAt,
            notes: NOTES,
          },
          error: null,
          lastCheckedAt,
          nextRetryAt: null,
          proposeInstall: false,
        })
      }
      const nextRetryAt = outcome === 'network' ? new Date(Date.parse(lastCheckedAt) + 15 * 60_000).toISOString() : null
      return apply({
        phase: 'error',
        error: { code: outcome, message: `Simulated failure (${outcome}).` },
        lastCheckedAt,
        nextRetryAt,
      })
    },
    'appUpdate.download': () => {
      if (state.phase !== 'available') return state
      apply({
        phase: 'downloading',
        error: null,
        progress: { transferred: 0, total: SIM_UPDATE_BYTES, bytesPerSecond: 0 },
      })
      host.later(host.stepMs, () => download(SIM_UPDATE_BYTES / 8))
      return state
    },
    'appUpdate.install': ({ when }) => {
      if (state.phase !== 'downloaded') return { state, refused: null }
      if (when === 'on-quit') return { state: apply({ installOnQuit: true }), refused: null }
      if (isBusy()) {
        const refused = busy()
        const wasWaiting = state.waitingForOperations
        const next = apply({ waitingForOperations: true, proposeInstall: false })
        if (!wasWaiting) waitForEnd()
        return { state: next, refused }
      }
      return {
        state: apply({ phase: 'installing', waitingForOperations: false, proposeInstall: false }),
        refused: null,
      }
    },
  }

  return { handlers, control }
}
