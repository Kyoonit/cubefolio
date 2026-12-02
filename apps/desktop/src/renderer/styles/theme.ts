// Theme switching (docs/UI_DESIGN.md, section 4): the setting is written on <html data-theme>, and
// tokens.css does the rest at once, without a reload. `system` follows Windows through
// prefers-color-scheme. The resolved theme (dark or light) is what the title bar buttons need
// (command `window.setTheme`); the caller sends it, this module never talks to the main process.
import type { UiTheme } from '@mas/contracts'

export type ResolvedTheme = 'dark' | 'light'

const LIGHT_QUERY = '(prefers-color-scheme: light)'

/** The theme actually shown for a setting. Without a system preference, dark (tokens.css base). */
export function resolveTheme(setting: UiTheme, systemPrefersLight: boolean): ResolvedTheme {
  if (setting === 'system') return systemPrefersLight ? 'light' : 'dark'
  return setting
}

/** Whether Windows asks for a light theme right now. */
export function systemPrefersLight(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(LIGHT_QUERY).matches
}

/** Writes the setting on <html>; returns the theme now shown. */
export function applyTheme(setting: UiTheme, root: HTMLElement = document.documentElement): ResolvedTheme {
  root.dataset['theme'] = setting
  return resolveTheme(setting, systemPrefersLight())
}
