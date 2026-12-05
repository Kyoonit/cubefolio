// The packs and mods of one collection, for a confirmation that only holds the library's summary row
// (the dashboard's and the studio's Generate, wave U6B review R): read with collections.get when a
// collection is chosen, null until it answers or when it fails (the confirmation then says nothing of them).
import { type CollectionProfile } from '@mas/contracts'
import { useEffect, useState } from 'react'
import { useAppState } from '../../state/appStateContext.ts'

// Wave U6C: `modLoader` names NeoForge mods (D-231), which the confirmations name.
export type CollectionEnvironment = Pick<CollectionProfile, 'resourcePacks' | 'mods' | 'modLoader'>

export function useCollectionEnvironment(collectionId: string | null): CollectionEnvironment | null {
  const { client } = useAppState()
  const [read, setRead] = useState<{ readonly id: string; readonly profile: CollectionEnvironment } | null>(null)

  useEffect(() => {
    if (collectionId === null) return
    let live = true
    void client.call('collections.get', { id: collectionId }).then((outcome) => {
      if (live && outcome.ok) setRead({ id: collectionId, profile: outcome.value.show.collection.profile })
    })
    return () => {
      live = false
    }
  }, [client, collectionId])

  return read !== null && read.id === collectionId ? read.profile : null
}
