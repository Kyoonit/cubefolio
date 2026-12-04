// The update settings the manager follows, read from the reply of `settings.get` or
// `settings.update` (the engine owns settings.json; the main process only reads what it answered).
import { DEFAULT_UPDATE_SETTINGS, defaultUpdateChannel, UpdateSettingsSchema } from '@mas/contracts'
import type { UpdatePreferences } from './updateManager.ts'

/**
 * Preferences from a settings view; null when the reply holds no readable settings. With no channel
 * chosen, the channel of the installed version (a pre-release follows beta).
 */
export function preferencesFromSettingsView(view: unknown, installedVersion: string): UpdatePreferences | null {
  if (typeof view !== 'object' || view === null || !('settings' in view)) return null
  const settings = view.settings
  if (typeof settings !== 'object' || settings === null) return null
  const raw = 'updates' in settings ? settings.updates : undefined
  const parsed = UpdateSettingsSchema.safeParse(raw ?? {})
  const updates = parsed.success ? parsed.data : {}
  return {
    autoCheck: updates.autoCheck ?? DEFAULT_UPDATE_SETTINGS.autoCheck,
    autoDownload: updates.autoDownload ?? DEFAULT_UPDATE_SETTINGS.autoDownload,
    channel: updates.channel ?? defaultUpdateChannel(installedVersion),
  }
}
