// The Updates section (wave 08, section 6.3; F-400 to F-409): without a collection, every collection
// with where it stands for its updates (UpdatesOverview); with one, its state, its preview, its plan,
// its integration and its discard (CollectionUpdate).
import { type RouteOf } from '../../navigation/navigation.ts'
import { CollectionUpdate } from './CollectionUpdate.tsx'
import { UpdatesOverview } from './UpdatesOverview.tsx'

export type UpdatesScreenProps = Omit<RouteOf<'updates'>, 'screen'>

export function UpdatesScreen({ collectionId }: UpdatesScreenProps) {
  return collectionId === null ? <UpdatesOverview /> : <CollectionUpdate id={collectionId} />
}
