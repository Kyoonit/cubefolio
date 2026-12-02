// The display names of the collections, as the list of collections gives them (an id otherwise).
import { useCallback } from 'react'
import { useAppState } from '../state/appStateContext.ts'
import { useStore } from '../state/useStore.ts'
import { type NameOf } from './operationText.ts'

export function useNameOf(): NameOf {
  const app = useAppState()
  const rows = useStore(app.collections, (state) => state.rows)
  return useCallback((id: string) => rows.find((row) => row.id === id)?.collection.name ?? null, [rows])
}
