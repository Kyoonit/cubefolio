// settings.json as the engine reads it (`settings.get`, `settings.update`, `license.attest`), and
// the theme the window actually uses: a `system` preference follows Windows. The window is English
// only (D-134): a `desktop.language` left by an older version is ignored.
import {
  DEFAULT_UPDATE_SETTINGS,
  type DesktopPreferences,
  type GameSettings,
  type UiTheme,
  type UpdateChannel,
  type UpdateSettings,
} from '@mas/contracts'
import { type IpcError, type IpcPayload, type IpcResult, type SettingsView } from '@mas/contracts/ipc'
import { type IpcOutcome } from '../ipc/ipcClient.ts'
import {
  createStore,
  failed,
  idle,
  isoNow,
  latestOnly,
  loaded,
  loading,
  request,
  type Loadable,
  type ReadableStore,
  type StoreContext,
} from './store.ts'

/** What the window knows of Windows: dark mode (prefers-color-scheme). */
export interface SystemPreferences {
  readonly prefersDark: boolean
}

export interface SettingsStoreState {
  readonly view: Loadable<SettingsView>
  /** An update or an attestation is being written. */
  readonly saving: boolean
  readonly saveError: IpcError | null
  readonly system: SystemPreferences
}

export type EffectiveTheme = 'dark' | 'light'

export interface SettingsStore extends ReadableStore<SettingsStoreState> {
  load(): Promise<void>
  /** Sends the fields given as they are (see updateDesktop and updateGame to merge). */
  update(patch: IpcPayload<'settings.update'>): Promise<IpcOutcome<SettingsView>>
  /** Merges the preferences given into the current ones, so that nothing else is erased. */
  updateDesktop(preferences: DesktopPreferences): Promise<IpcOutcome<SettingsView>>
  updateGame(game: GameSettings): Promise<IpcOutcome<SettingsView>>
  /** Sends the update settings given; the main process merges them field by field (wave 10). */
  updateUpdates(updates: UpdateSettings): Promise<IpcOutcome<SettingsView>>
  /** Ends the first-run wizard (`desktop.firstRunCompletedAt`). */
  completeFirstRun(): Promise<IpcOutcome<SettingsView>>
  /** The user ticked the attestation (D-06): sent with `accept: true`. */
  attestLicense(): Promise<IpcOutcome<IpcResult<'license.attest'>>>
  setSystem(system: Partial<SystemPreferences>): void
}

export function createSettingsStore(context: StoreContext): SettingsStore {
  const store = createStore<SettingsStoreState>({
    view: idle(),
    saving: false,
    saveError: null,
    system: { prefersDark: false },
  })
  const begin = latestOnly()

  async function write<T>(
    run: () => Promise<IpcOutcome<T>>,
    apply: (state: SettingsStoreState, value: T) => SettingsStoreState,
  ) {
    store.setState((state) => ({ ...state, saving: true, saveError: null }))
    const outcome = await run()
    store.setState((state) =>
      outcome.ok
        ? { ...apply(state, outcome.value), saving: false }
        : { ...state, saving: false, saveError: outcome.error },
    )
    return outcome
  }

  const update = (patch: IpcPayload<'settings.update'>): Promise<IpcOutcome<SettingsView>> => {
    begin() // a read already on its way is older than what this update answers
    return write(
      () => request(context, 'settings.update', patch),
      (state, view) => ({ ...state, view: loaded(view) }),
    )
  }

  const current = (): SettingsView['settings'] | null => store.getState().view.data?.settings ?? null

  return {
    getState: store.getState,
    subscribe: store.subscribe,
    async load() {
      const isLatest = begin()
      store.setState((state) => ({ ...state, view: loading(state.view) }))
      const outcome = await request(context, 'settings.get', {})
      if (!isLatest()) return
      store.setState((state) => ({
        ...state,
        view: outcome.ok ? loaded(outcome.value) : failed(state.view, outcome.error),
      }))
    },
    update,
    updateDesktop: (preferences) => update({ desktop: { ...current()?.desktop, ...preferences } }),
    updateGame: (game) => update({ game: { ...current()?.game, ...game } }),
    updateUpdates: (updates) => update({ updates }),
    completeFirstRun: () => update({ desktop: { ...current()?.desktop, firstRunCompletedAt: isoNow(context) } }),
    attestLicense: () =>
      write(
        () => request(context, 'license.attest', { accept: true }),
        (state, { licenseOwnership }) => {
          const view = state.view.data
          if (view === null) return state
          return { ...state, view: loaded({ ...view, settings: { ...view.settings, licenseOwnership } }) }
        },
      ),
    setSystem(system) {
      store.setState((state) => ({ ...state, system: { ...state.system, ...system } }))
    },
  }
}

// ---- selectors

export function selectThemePreference(state: SettingsStoreState): UiTheme {
  return state.view.data?.settings.desktop?.theme ?? 'system'
}

/** The theme drawn: the preference, or Windows' for `system`. */
export function selectEffectiveTheme(state: SettingsStoreState): EffectiveTheme {
  const preference = selectThemePreference(state)
  if (preference !== 'system') return preference
  return state.system.prefersDark ? 'dark' : 'light'
}

/**
 * The update settings, an absent field meaning its default (wave 10). The channel is null while the
 * user has chosen none: the installed version's channel applies then (`defaultUpdateChannel`).
 */
export interface EffectiveUpdateSettings {
  readonly autoCheck: boolean
  readonly autoDownload: boolean
  readonly channel: UpdateChannel | null
}

export function selectUpdateSettings(state: SettingsStoreState): EffectiveUpdateSettings {
  const own = state.view.data?.settings.updates
  return {
    autoCheck: own?.autoCheck ?? DEFAULT_UPDATE_SETTINGS.autoCheck,
    autoDownload: own?.autoDownload ?? DEFAULT_UPDATE_SETTINGS.autoDownload,
    channel: own?.channel ?? null,
  }
}

/** null while the settings are unknown; true until the first-run wizard ends. */
export function selectFirstRunNeeded(state: SettingsStoreState): boolean | null {
  const view = state.view.data
  if (view === null) return null
  return view.settings.desktop?.firstRunCompletedAt === undefined
}

/** Nothing is downloaded nor launched before the attestation (D-06). */
export function selectLicenseAttested(state: SettingsStoreState): boolean {
  return state.view.data?.settings.licenseOwnership !== undefined
}

/** The library folder is fixed by MAS_LIBRARY_DIR: Settings cannot change it. */
export function selectLibraryDirOverridden(state: SettingsStoreState): boolean {
  return state.view.data?.overridden.libraryDir ?? false
}
