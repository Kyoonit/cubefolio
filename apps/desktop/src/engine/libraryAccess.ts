// The library as the engine opens it (wave 07, sections 6.3 and 6.7): its state for the window
// (ready, missing, not initialized, unreadable), the recovery of the transactions an interruption
// left open, done at each opening and reported by `library.recovered`, and what the window says of
// each collection. Every read and every write is a call to @mas/core.
import { stat } from 'node:fs/promises'
import type { CollectionListView, CollectionStatus, LibraryStatus } from '@mas/contracts/ipc'
import {
  isPendingStaging,
  LibraryError,
  listCollections,
  listStagedVersions,
  openLibrary,
  readCollectionIndex,
  readCollectionManifest,
  readLibraryManifest,
  recoverCollection,
  safeJoin,
  type CollectionListing,
  type CollectionSummary,
  type LibraryHandle,
} from '@mas/core'
import type { EngineContext } from './context.ts'
import { EngineError } from './errors.ts'

export type CollectionFacts = CollectionListView['facts'][number]

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error))

function systemCode(error: unknown): string | null {
  return typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
    ? error.code
    : null
}

/** The state of the library folder, read only. */
export async function libraryStatusOf(root: string): Promise<LibraryStatus> {
  const status = (state: LibraryStatus['state'], problem: string | null, collections: number | null = null) => ({
    state,
    path: root,
    problem,
    collections,
  })
  let info
  try {
    info = await stat(root)
  } catch (error) {
    const code = systemCode(error)
    return status('missing', code === 'ENOENT' || code === 'ENOTDIR' ? null : describe(error))
  }
  if (!info.isDirectory()) return status('unreadable', `${root} is a file, not a folder`)
  try {
    const manifest = await readLibraryManifest(root)
    return status('ready', null, manifest.collections.length)
  } catch (error) {
    if (error instanceof LibraryError && error.code === 'not-a-library') return status('not-initialized', null)
    if (error instanceof LibraryError && error.code === 'disk-unavailable') return status('missing', describe(error))
    return status('unreadable', describe(error))
  }
}

/**
 * Replays or undoes every transaction an interruption left open, except on the collections the
 * engine is working on (their transaction is running). A collection held by another process (the
 * command line) is left alone; a journal that can be neither replayed nor undone is logged and the
 * collection then refuses every change (`mas library verify` lists it). Returns the listing after.
 */
export async function recoverOpenJournals(ctx: EngineContext, root: string): Promise<CollectionListing> {
  const listing = await listCollections(root)
  const open = listing.collections.filter(
    (collection) => collection.transactionOpen && !ctx.operations.isBusy(collection.id),
  )
  if (open.length === 0) return listing
  const changed: string[] = []
  for (const collection of open) {
    try {
      const result = await recoverCollection(safeJoin(root, ...collection.path.split('/')), { now: () => ctx.now() })
      if (result.action === 'none') continue
      changed.push(collection.id)
      ctx.emit('library.recovered', {
        collectionId: collection.id,
        action: result.action,
        journalId: result.journalId,
        reason: result.reason,
      })
    } catch (error) {
      if (error instanceof LibraryError && error.code === 'locked') continue
      ctx.log(`the open transaction of the collection "${collection.id}" can be neither replayed nor undone`, error)
    }
  }
  if (changed.length > 0) ctx.emit('library.changed', { collectionIds: changed })
  return listCollections(root)
}

export interface OpenedLibrary {
  readonly root: string
  readonly library: LibraryHandle
  readonly listing: CollectionListing
}

/**
 * The library of the settings, ready to be read and written: `library-missing` when its folder does
 * not exist, `library-not-initialized` when it holds no library.json, the error of core when
 * library.json cannot be read. Open transactions are recovered first, unless `recover` is false
 * (a verification reports them instead).
 */
export async function openReadyLibrary(
  ctx: EngineContext,
  options: { recover?: boolean } = {},
): Promise<OpenedLibrary> {
  const root = (await ctx.locations()).paths.libraryDir.path
  const status = await libraryStatusOf(root)
  if (status.state === 'missing') {
    throw new EngineError(
      'library-missing',
      `the library folder ${root} does not exist (removed, or a drive disconnected)`,
      status.problem ?? undefined,
    )
  }
  if (status.state === 'not-initialized') {
    throw new EngineError(
      'library-not-initialized',
      `${root} holds no library: create one there or choose another folder`,
    )
  }
  // Unreadable: openLibrary throws the error of core (invalid-manifest, newer-format…).
  const library = await openLibrary(root)
  const listing = options.recover === false ? await listCollections(root) : await recoverOpenJournals(ctx, root)
  return { root, library, listing }
}

/** The line of the listing of a collection; `not-found` when library.json does not list it. */
export function summaryOf(listing: CollectionListing, id: string): CollectionSummary {
  const summary = listing.collections.find((collection) => collection.id === id)
  if (summary === undefined) {
    const known = listing.collections.map((collection) => collection.id).join(', ') || 'none'
    throw new EngineError('not-found', `no collection "${id}" in the library (collections: ${known})`)
  }
  return summary
}

export function collectionDir(root: string, summary: CollectionSummary): string {
  return safeJoin(root, ...summary.path.split('/'))
}

/**
 * What the window says of a collection, by precedence (contract COLLECTION_STATUSES). `pending`:
 * a preview waits for a decision (planned, rendering, staged or unreadable). The images an
 * integration left in the staging area (elements rejected or undecided) are not one: the listing
 * of core keeps their version, the window says the integration is done.
 */
export function collectionStatusOf(summary: CollectionSummary, pending = summary.staged.length > 0): CollectionStatus {
  if (summary.problem !== null) return 'problem'
  if (summary.transactionOpen) return 'recovering'
  if (pending) return 'staged'
  if (summary.revision === 0) return 'empty'
  if (summary.frozen === true) return 'frozen'
  return 'ready'
}

/**
 * The facts of a collection: its status, its active elements, its creation and last generation. A
 * manifest or index.json that cannot be read leaves its facts unknown (null) and is logged (I-8):
 * the contract has no field to carry it, and the detail of the collection fails on it openly.
 */
export async function collectionFacts(
  root: string,
  summary: CollectionSummary,
  log: (message: string, detail?: unknown) => void,
): Promise<CollectionFacts> {
  let elements: number | null = null
  let createdAt: string | null = null
  let lastGeneratedAt: string | null = null
  let pending = summary.staged.length > 0
  if (summary.problem === null) {
    const dir = collectionDir(root, summary)
    if (pending) {
      try {
        pending = (await listStagedVersions(dir)).some(isPendingStaging)
      } catch (error) {
        // Said to wait: the detail of the collection reads the staging area again and says why.
        log(`the staging area of the collection "${summary.id}" could not be read`, error)
      }
    }
    try {
      const manifest = await readCollectionManifest(dir)
      createdAt = manifest.createdAt
      lastGeneratedAt = manifest.lastGeneration?.at ?? null
    } catch (error) {
      // Read again by the listing next time: the facts stay unknown.
      log(`the manifest of the collection "${summary.id}" could not be read: its dates are unknown`, error)
    }
    try {
      const index = await readCollectionIndex(dir)
      elements = index === null ? null : index.assets.filter((asset) => asset.status === 'active').length
    } catch (error) {
      log(`the index.json of the collection "${summary.id}" could not be read: its elements are not counted`, error)
      elements = null
    }
  }
  return { id: summary.id, status: collectionStatusOf(summary, pending), elements, createdAt, lastGeneratedAt }
}
