// The window's application: its state, its translations and its route, provided to the shell.
// The entry points build the state on a bridge (main.ts: the preload's; dev/appMain.ts: the
// simulated engine) and never dispose of it from React, so that StrictMode's second mount finds
// it alive.
import { type i18n as I18n } from 'i18next'
import { useMemo, useReducer } from 'react'
import { I18nextProvider } from 'react-i18next'
import { NavigationContext, type Navigation } from './navigation/navigation.ts'
import { Shell } from './shell/Shell.tsx'
import { INITIAL_ROUTE_STATE, routeReducer } from './shell/routes.ts'
import { type AppState } from './state/appState.ts'
import { AppStateContext } from './state/appStateContext.ts'
import { type DarkModeQuery } from './state/systemTheme.ts'

export interface AppProps {
  readonly appState: AppState
  readonly i18n: I18n
  /** `matchMedia('(prefers-color-scheme: dark)')`; null where there is none. */
  readonly darkQuery: DarkModeQuery | null
}

export function App({ appState, i18n, darkQuery }: AppProps) {
  const [routes, dispatch] = useReducer(routeReducer, INITIAL_ROUTE_STATE)
  const navigation = useMemo<Navigation>(
    () => ({
      route: routes.route,
      navigate: (route) => dispatch({ type: 'navigate', route }),
      back: () => dispatch({ type: 'back' }),
    }),
    [routes.route],
  )
  return (
    <AppStateContext.Provider value={appState}>
      <I18nextProvider i18n={i18n}>
        <NavigationContext.Provider value={navigation}>
          <Shell darkQuery={darkQuery} />
        </NavigationContext.Provider>
      </I18nextProvider>
    </AppStateContext.Provider>
  )
}
