// Mounting the window, shared by the real entry point (main.ts) and the development page
// (dev/appMain.ts): translations and theme first (the theme follows Windows until the settings
// are read), then the application on the bridge given. A .ts file without JSX (createElement).
import { type MasBridge } from '@mas/contracts/ipc'
import { type i18n as I18n } from 'i18next'
import { createElement, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { App } from '../App.tsx'
import { type TranslationResources } from '../i18n/resources.ts'
import { type ImageUrls } from '../ipc/imageUrls.ts'
import { createI18n } from '../i18n/setup.ts'
import { createAppState, type AppState } from '../state/appState.ts'
import { type DarkModeQuery } from '../state/systemTheme.ts'
import { applyTheme } from '../styles/theme.ts'
import { BridgeMissingScreen } from './BridgeMissingScreen.tsx'

export interface MountOptions {
  readonly translations?: TranslationResources
  readonly onMissingKey?: (language: string, namespace: string, key: string) => void
  /** Where the images come from; mas-asset:// by default (the development page gives synthetic ones). */
  readonly images?: ImageUrls
}

function windowI18n(options: MountOptions): I18n {
  return createI18n({
    language: 'en',
    ...(options.translations === undefined ? {} : { translations: options.translations }),
    ...(options.onMissingKey === undefined ? {} : { onMissingKey: options.onMissingKey }),
  })
}

function darkModeQuery(): DarkModeQuery | null {
  return typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null
}

/** Mounts the application on `bridge`; returns its state (read by the development page). */
export function mountApp(container: HTMLElement, bridge: MasBridge, options: MountOptions = {}): AppState {
  applyTheme('system')
  const i18n = windowI18n(options)
  const appState = createAppState(bridge, options.images === undefined ? {} : { images: options.images })
  createRoot(container).render(
    createElement(StrictMode, null, createElement(App, { appState, i18n, darkQuery: darkModeQuery() })),
  )
  return appState
}

/** The window without a bridge: an explicit, translated error, never a simulated engine. */
export function mountBridgeMissing(container: HTMLElement, options: MountOptions = {}): void {
  applyTheme('system')
  const i18n = windowI18n(options)
  createRoot(container).render(
    createElement(StrictMode, null, createElement(I18nextProvider, { i18n }, createElement(BridgeMissingScreen))),
  )
}
