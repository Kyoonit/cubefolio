// Windows' dark mode, as the window sees it (`prefers-color-scheme: dark`), fed to the settings
// store for `theme: system`. The entry point passes `matchMedia('(prefers-color-scheme: dark)')`.
import { type SettingsStore } from './settingsStore.ts'

/** The part of a MediaQueryList this needs. */
export interface DarkModeQuery {
  readonly matches: boolean
  addEventListener(type: 'change', listener: (event: { readonly matches: boolean }) => void): void
  removeEventListener(type: 'change', listener: (event: { readonly matches: boolean }) => void): void
}

/** Keeps `system.prefersDark` in step with the query; returns the unsubscribe. */
export function bindPrefersDark(settings: Pick<SettingsStore, 'setSystem'>, query: DarkModeQuery): () => void {
  settings.setSystem({ prefersDark: query.matches })
  const listener = (event: { readonly matches: boolean }): void => settings.setSystem({ prefersDark: event.matches })
  query.addEventListener('change', listener)
  return () => query.removeEventListener('change', listener)
}
