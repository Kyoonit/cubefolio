// Starts an operation of the Updates screens that no store method starts (`updates.preview`,
// `collections.regenerate`), and keeps why the engine refused it. Once started, the operation is
// followed from the operations store (`operation.updated`), like every other one.
import { type IpcError } from '@mas/contracts/ipc'
import { useCallback, useState } from 'react'
import { useAppState } from '../../state/appStateContext.ts'

export interface PreviewRequest {
  readonly version: string | null
  readonly full: boolean
}

export interface StartOperation {
  readonly starting: boolean
  readonly error: IpcError | null
  /** Resolves true once the engine started it. */
  readonly preview: (request: PreviewRequest) => Promise<boolean>
  readonly regenerate: (keys: readonly string[]) => Promise<boolean>
  readonly clearError: () => void
}

/** Keys per `collections.regenerate` (the contract's limit). */
const KEYS_PER_REGENERATE = 50_000

export function useStartOperation(collectionId: string): StartOperation {
  const { client } = useAppState()
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState<IpcError | null>(null)

  const preview = useCallback(
    async ({ version, full }: PreviewRequest) => {
      setStarting(true)
      setError(null)
      const outcome = await client.call('updates.preview', {
        id: collectionId,
        ...(version === null ? {} : { version }),
        ...(full ? { full: true } : {}),
      })
      setStarting(false)
      if (!outcome.ok) setError(outcome.error)
      return outcome.ok
    },
    [client, collectionId],
  )

  const regenerate = useCallback(
    async (keys: readonly string[]) => {
      if (keys.length === 0) return false
      setStarting(true)
      setError(null)
      const outcome = await client.call('collections.regenerate', {
        id: collectionId,
        keys: keys.slice(0, KEYS_PER_REGENERATE),
      })
      setStarting(false)
      if (!outcome.ok) setError(outcome.error)
      return outcome.ok
    },
    [client, collectionId],
  )

  const clearError = useCallback(() => setError(null), [])
  return { starting, error, preview, regenerate, clearError }
}
