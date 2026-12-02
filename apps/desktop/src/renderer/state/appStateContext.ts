// How components reach the stores: the entry point (main.tsx) builds one AppState on the bridge
// (window.mas, or the simulated engine of the demonstration page) and provides it here.
import { createContext, useContext } from 'react'
import { type AppState } from './appState.ts'

export const AppStateContext = createContext<AppState | null>(null)

/** The stores of the window; only under an AppStateContext provider. */
export function useAppState(): AppState {
  const state = useContext(AppStateContext)
  if (state === null) throw new Error('useAppState is used outside of an AppStateContext provider')
  return state
}
