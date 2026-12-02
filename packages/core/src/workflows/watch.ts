// `mas watch check` (wave 06, section 6.10): the latest release of Mojang's version manifest
// (watch/versionWatcher.ts, through the catalog the caller gives) against the version of each
// current collection of a library, with what waits in their staging areas. Nothing is downloaded
// but the manifest, nothing is written into the library (I-6): updating stays the owner's decision.
import type { CollectionKind } from '@mas/contracts'
import { type LibraryHandle, listCollections } from '../library/library.ts'
import {
  checkLatestRelease,
  type CollectionWatchStatus,
  type VersionWatcherDeps,
  type VersionWatchOptions,
  type VersionWatchResult,
  type WatchedCollection,
} from '../watch/versionWatcher.ts'

export interface WatchedCollectionState {
  readonly id: string
  readonly kind: CollectionKind
  readonly minecraftVersion: string
  readonly revision: number | null
  readonly status: CollectionWatchStatus
  /** The latest release has a capture agent: an update can be rendered. */
  readonly supported: boolean
  /** Versions waiting in the staging area, sorted. */
  readonly staged: readonly string[]
  /** A preview of the latest release is already waiting. */
  readonly previewPending: boolean
  /** What to do next, one sentence in English with the command; null when nothing is to be done. */
  readonly action: string | null
}

export interface LibraryWatchResult extends Omit<VersionWatchResult, 'collections'> {
  /** The collections whose collection.json could be read, in the order of library.json. */
  readonly collections: readonly WatchedCollectionState[]
  /** Ids of the current collections behind the latest release. */
  readonly behind: readonly string[]
  /** Collections whose collection.json cannot be read: their version is unknown. */
  readonly unreadable: readonly { readonly id: string; readonly kind: CollectionKind; readonly problem: string }[]
}

function actionFor(state: Omit<WatchedCollectionState, 'action'>, latest: string): string | null {
  if (state.status !== 'behind') return null
  if (!state.supported) {
    return `${latest} is out, but no capture agent supports it yet: the collection stays at ${state.minecraftVersion}`
  }
  if (state.previewPending) {
    return `a preview of ${latest} is waiting: review it with mas update show --collection ${state.id}, then integrate or discard it`
  }
  const stale = state.staged.filter((version) => version !== latest)
  if (stale.length > 0) {
    return (
      `a preview of ${stale.join(', ')} is waiting and is stale: discard or integrate it first ` +
      `(mas update discard --collection ${state.id}), then preview ${latest} with mas update preview --collection ${state.id}`
    )
  }
  return `${latest} is out: preview the update with mas update preview --collection ${state.id}`
}

/**
 * Checks the latest release for every collection of the library: `behind`, `up-to-date` or
 * `not-tracked` (historical, snapshot, custom), whether a capture agent supports it, what waits in
 * the staging area and what to do next. Reads library.json and each collection.json only. Throws
 * the catalog's error (CatalogUnavailableError) when neither the network nor a saved copy gives the
 * manifest, and a LibraryError when the library cannot be read.
 */
export async function watchLibrary(
  library: LibraryHandle | string,
  deps: VersionWatcherDeps,
  options: VersionWatchOptions = {},
): Promise<LibraryWatchResult> {
  const listing = await listCollections(typeof library === 'string' ? library : library.root)
  const readable = listing.collections.flatMap((summary) =>
    summary.minecraftVersion === null ? [] : [{ summary, minecraftVersion: summary.minecraftVersion }],
  )
  const unreadable = listing.collections.flatMap((summary) =>
    summary.minecraftVersion !== null
      ? []
      : [{ id: summary.id, kind: summary.kind, problem: summary.problem ?? 'collection.json cannot be read' }],
  )
  const watched: WatchedCollection[] = readable.map(({ summary, minecraftVersion }) => ({
    id: summary.id,
    kind: summary.kind,
    minecraftVersion,
  }))
  const { collections: checked, ...check } = await checkLatestRelease(deps, watched, options)
  const latest = check.latestRelease
  const collections = readable.map(({ summary, minecraftVersion }, index): WatchedCollectionState => {
    const watch = checked[index]
    if (watch === undefined) throw new Error(`no watch result for ${summary.id}`)
    const state = {
      id: summary.id,
      kind: summary.kind,
      minecraftVersion,
      revision: summary.revision,
      status: watch.status,
      supported: watch.supported,
      staged: [...summary.staged],
      previewPending: summary.staged.includes(latest),
    }
    return { ...state, action: actionFor(state, latest) }
  })
  return {
    ...check,
    collections,
    behind: collections.filter((collection) => collection.status === 'behind').map((collection) => collection.id),
    unreadable,
  }
}
