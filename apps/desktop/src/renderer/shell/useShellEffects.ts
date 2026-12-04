// What the shell keeps in step with the stores: the first reads (once per application state, even
// under StrictMode), Windows' dark mode, the theme of the settings, the reads sent
// again once the engine has finished starting, the setting that reduces animations (wave U3), and
// the page back at the top on each new screen.
import { useEffect, useState } from 'react'
import { type Route } from '../navigation/navigation.ts'
import { type AppState } from '../state/appState.ts'
import { selectThemePreference } from '../state/settingsStore.ts'
import { bindPrefersDark, type DarkModeQuery } from '../state/systemTheme.ts'
import { useStore } from '../state/useStore.ts'
import { applyReduceMotion } from '../styles/motion.ts'
import { applyTheme } from '../styles/theme.ts'
import { shouldRefreshOnReady } from './gate.ts'

const starts = new WeakMap<AppState, Promise<void>>()

/** appState.start(), sent once whatever the number of mounts. */
export function startOnce(app: AppState): Promise<void> {
  let started = starts.get(app)
  if (started === undefined) {
    started = app.start()
    starts.set(app, started)
  }
  return started
}

/** True once every first read has answered or failed. */
export function useStarted(app: AppState): boolean {
  const [started, setStarted] = useState(false)
  useEffect(() => {
    let live = true
    void startOnce(app).then(() => {
      if (live) setStarted(true)
    })
    return () => {
      live = false
    }
  }, [app])
  return started
}

/** Whether a first read failed (the engine was not ready yet when the window asked). */
export function somethingFailed(app: AppState): boolean {
  return (
    app.settings.getState().view.status === 'error' ||
    app.library.getState().status.status === 'error' ||
    app.appInfo.getState().status === 'error'
  )
}

export function useShellEffects(app: AppState, darkQuery: DarkModeQuery | null, route: Route): void {
  // Windows' dark mode, for `theme: system` (the title bar buttons follow it through appState).
  useEffect(() => (darkQuery === null ? undefined : bindPrefersDark(app.settings, darkQuery)), [app, darkQuery])

  const theme = useStore(app.settings, selectThemePreference)
  useEffect(() => {
    applyTheme(theme)
  }, [theme])

  // Wave U3: the setting "Reduce animations", written on <html> beside the theme (base.css).
  const reduceMotion = useStore(app.settings, (state) => state.view.data?.settings.desktop?.reduceMotion === true)
  useEffect(() => {
    applyReduceMotion(reduceMotion)
  }, [reduceMotion])

  // The engine answers `engine-unavailable` while it starts: once it is ready, read again.
  useEffect(() => {
    let previous = app.engine.getState().status?.state ?? null
    return app.engine.subscribe(() => {
      const next = app.engine.getState().status?.state ?? null
      if (next === previous) return
      const before = previous
      previous = next
      if (shouldRefreshOnReady(before, next, somethingFailed(app))) void app.refreshAll()
    })
  }, [app])

  useEffect(() => {
    if (typeof window !== 'undefined') window.scrollTo(0, 0)
  }, [route])
}
