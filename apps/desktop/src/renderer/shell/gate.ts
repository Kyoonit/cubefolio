// What the window shows before the screens (wave 07, sections 6.6 and 8): the startup screen while
// the first reads are on their way, the engine's state when it cannot answer, the first-run wizard
// until it ends (attestation of D-06 and `desktop.firstRunCompletedAt`), the dedicated screen of a
// library folder that cannot be found, and only then the routed screens. Pure: tested without React.
import { type IpcError } from '@mas/contracts/ipc'
import { type EngineStoreState } from '../state/engineStore.ts'
import { type LibraryStoreState } from '../state/libraryStore.ts'
import { type SettingsStoreState } from '../state/settingsStore.ts'

export type Gate =
  | { readonly kind: 'starting' }
  /** settings.json could not be read: the engine is down (restart) or refused (try again). */
  | { readonly kind: 'unavailable'; readonly engineDown: boolean; readonly error: IpcError | null }
  | { readonly kind: 'first-run' }
  | { readonly kind: 'library-missing' }
  | { readonly kind: 'app' }

export interface GateInput {
  /** appState.start() has answered (each first read answered or failed). */
  readonly started: boolean
  readonly settings: SettingsStoreState
  readonly library: LibraryStoreState
  readonly engine: EngineStoreState
}

export function gateOf({ started, settings, library, engine }: GateInput): Gate {
  const view = settings.view.data
  const engineState = engine.status?.state ?? null
  const engineDown = engineState === 'crashed' || engineState === 'stopped'
  if (view === null) {
    if (engineDown) return { kind: 'unavailable', engineDown: true, error: settings.view.error }
    const waiting =
      !started ||
      settings.view.status === 'idle' ||
      settings.view.status === 'loading' ||
      engineState === 'starting' ||
      engineState === 'restarting'
    return waiting ? { kind: 'starting' } : { kind: 'unavailable', engineDown: false, error: settings.view.error }
  }
  if (view.settings.licenseOwnership === undefined || view.settings.desktop?.firstRunCompletedAt === undefined) {
    return { kind: 'first-run' }
  }
  const libraryStatus = library.status.data
  if (libraryStatus?.state === 'missing') return { kind: 'library-missing' }
  if (libraryStatus === null && !started) return { kind: 'starting' }
  return { kind: 'app' }
}

/** How the engine stands, for the context bar and the gated screens. */
export type EngineNotice = 'none' | 'starting' | 'restarting' | 'down'

export function engineNoticeOf(engine: EngineStoreState): EngineNotice {
  switch (engine.status?.state ?? null) {
    case 'starting':
      return 'starting'
    case 'restarting':
      return 'restarting'
    case 'crashed':
    case 'stopped':
      return 'down'
    default:
      return 'none'
  }
}

/**
 * The engine has just become ready for the first time (it was still starting when the window read
 * its first values): the reads that failed meanwhile are sent again. A ready after a crash or a
 * restart is already handled by the application state (refreshAll).
 */
export function shouldRefreshOnReady(previous: string | null, next: string | null, somethingFailed: boolean): boolean {
  return next === 'ready' && (previous === null || previous === 'starting') && somethingFailed
}
