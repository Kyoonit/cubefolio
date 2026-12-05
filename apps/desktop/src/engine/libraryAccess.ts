// The library as the engine opens it (wave 07, sections 6.3 and 6.7): its state for the window
// (ready, missing, not initialized, unreadable), the recovery of the transactions an interruption
// left open, done at each opening and reported by `library.recovered`, and what the window says of
// each collection. Every read and every write is a call to @mas/core.
import { stat } from 'node:fs/promises'
import { ASSET_INDEX_PATH } from '@mas/contracts'
import type { CollectionListView, CollectionStatus, LibraryStatus } from '@mas/contracts/ipc'
import {
  hasPendingStaging,
  LibraryError,
  libraryJournalProblem,
  listCollections,
  openLibrary,
  readCollectionIndex,
  readCollectionManifest,
  readLibraryManifest,
  recoverCollection,
  recoverLibrary,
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

/**
 * The state of the library folder, read only. A ready library carries a problem when a
 * library-journal.json is left that blocks renames (D-139): what happened and what to do.
 */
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
    const journal = await libraryJournalProblem(root)
    return status('ready', journal?.problem ?? null, manifest.collections.length)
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

/**
 * Finishes or undoes the rename an interruption cut (D-139), before the library is read, and logs
 * what it did. A `failed` recovery (neither finishable nor undoable) leaves the journal and the
 * collection concerned shows a problem: it never keeps the window from opening the library.
 */
export async function recoverRename(ctx: EngineContext, root: string): Promise<void> {
  try {
    const result = await recoverLibrary(root, { now: () => ctx.now() })
    if (result.action === 'none') return
    const where = result.collectionId === null ? 'the library' : `the collection "${result.collectionId}"`
    const why = result.reason === null ? '' : `: ${result.reason}`
    if (result.action === 'failed') {
      ctx.log(`an interrupted rename of ${where} can be neither finished nor undone, it is left as it is${why}`)
    } else if (result.action === 'skipped-locked') {
      ctx.log(`an interrupted rename of ${where} is left to the process that holds it`)
    } else {
      ctx.log(`an interrupted rename of ${where} was ${result.action === 'finished' ? 'finished' : 'undone'}${why}`)
      ctx.emit('library.changed', { collectionIds: result.collectionId === null ? [] : [result.collectionId] })
    }
  } catch (error) {
    ctx.log('the journal of an interrupted rename could not be handled: the library opens as it is', error)
  }
}

export interface OpenedLibrary {
  readonly root: string
  readonly library: LibraryHandle
  readonly listing: CollectionListing
}

/**
 * The folder of the library of the settings, once it holds a library: `library-missing` when the
 * folder does not exist, `library-not-initialized` when it holds no library.json. Read only.
 */
export async function readyLibraryRoot(ctx: EngineContext): Promise<string> {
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
  return root
}

/**
 * The library of the settings, ready to be read and written (refusals of readyLibraryRoot, then the
 * error of core when library.json cannot be read). Open transactions and a cut folder rename are
 * recovered first, logged and announced by `library.changed`, unless `recover` is false: then
 * nothing is written at all (a verification, a report or a setting reports them instead).
 */
export async function openReadyLibrary(
  ctx: EngineContext,
  options: { recover?: boolean } = {},
): Promise<OpenedLibrary> {
  const root = await readyLibraryRoot(ctx)
  // A rename of this engine holds its collection: its journal is its own, not one to recover.
  if (options.recover !== false && !ctx.operations.holdsAny()) await recoverRename(ctx, root)
  // Unreadable: openLibrary throws the error of core (invalid-manifest, newer-format…). The
  // recovery is the one above, never a silent one in core.
  const library = await openLibrary(root, { recover: false })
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
 * Active elements counted in an index.json, by folder, with the identity of the file they were
 * counted in (wave U7, D-241): the window lists the collections often, and validating each whole
 * index again each time cost about 50 ms a collection. Any write of the index (a transaction
 * replaces it by a rename) changes its identity, so a count is never served for another file.
 */
const activeCounts = new Map<string, { readonly identity: string; readonly active: number }>()

/**
 * What identifies a version of a file: size, inode, modification and change times (ns). Null when
 * it cannot be said (no file, or no stat): the index is then read as it always was.
 */
async function fileIdentity(file: string): Promise<string | null> {
  try {
    const info = await stat(file, { bigint: true })
    return `${info.size}:${info.ino}:${info.mtimeNs}:${info.ctimeNs}`
  } catch {
    return null
  }
}

/** Active elements of the index of a collection, null without index; throws on an unreadable index. */
export async function activeElements(dir: string): Promise<number | null> {
  const identity = await fileIdentity(safeJoin(dir, ...ASSET_INDEX_PATH.split('/')))
  const known = identity === null ? undefined : activeCounts.get(dir)
  if (known !== undefined && known.identity === identity) return known.active
  const index = await readCollectionIndex(dir)
  if (index === null) {
    activeCounts.delete(dir)
    return null
  }
  const active = index.assets.filter((asset) => asset.status === 'active').length
  if (identity !== null) activeCounts.set(dir, { identity, active })
  return active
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
        // listStagedVersions(dir).some(isPendingStaging), without validating whole plans (D-241).
        pending = await hasPendingStaging(dir)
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
      elements = await activeElements(dir)
    } catch (error) {
      log(`the index.json of the collection "${summary.id}" could not be read: its elements are not counted`, error)
      elements = null
    }
  }
  return { id: summary.id, status: collectionStatusOf(summary, pending), elements, createdAt, lastGeneratedAt }
}
