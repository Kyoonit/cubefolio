// A library on the disk (docs/ASSET_FORMAT.md, A.1 and A.4): the folder the user chose, its
// library.json and its collections/. Reads here; every write goes through transaction.ts (and
// folderRename.ts for the move of a collection folder, D-139).
import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import {
  type CollectionKind,
  COLLECTIONS_DIR,
  FILE_FORMATS,
  LIBRARY_LOCK_FILE,
  LIBRARY_MANIFEST_FILE,
  type LibraryManifest,
  LibraryManifestSchema,
  parseLibraryFile,
} from '@mas/contracts'
import { errorCode } from '../platform/atomicWrite.ts'
import { safeJoin } from '../platform/safePath.ts'
import {
  type LibraryJournalProblem,
  libraryJournalProblem,
  type LibraryRecoveryOptions,
  type LibraryRecoveryResult,
  recoverLibrary,
} from './folderRename.ts'
import { listWaitingVersions } from './staging.ts'
import {
  acquireLibraryLock,
  createLibraryFolders,
  type DiskEnvironment,
  hasOpenJournal,
  LibraryError,
  type LibraryLock,
  readCollectionManifestFile,
  replaceLibraryManifest,
} from './transaction.ts'

export interface LibraryHandle {
  /** Absolute path of the library folder. */
  readonly root: string
  /** library.json as read when the library was opened. */
  readonly manifest: LibraryManifest
  /** What openLibrary did with a folder rename left by a cut (absent when it did not recover). */
  readonly recovery?: LibraryRecoveryResult
}

export interface LibraryOptions {
  readonly disk?: DiskEnvironment
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

async function reachable(root: string): Promise<void> {
  try {
    if ((await stat(root)).isDirectory()) return
  } catch (error) {
    throw new LibraryError(
      'disk-unavailable',
      `the library folder ${root} cannot be reached (${errorCode(error) ?? 'unknown error'}): disk removed, or folder moved?`,
      root,
      { cause: error },
    )
  }
  throw new LibraryError('not-a-library', `${root} is a file, not a library folder`, root)
}

/** Reads and validates library.json. */
export async function readLibraryManifest(libraryRoot: string): Promise<LibraryManifest> {
  const root = path.resolve(libraryRoot)
  await reachable(root)
  let text: string
  try {
    text = await readFile(path.join(root, LIBRARY_MANIFEST_FILE), 'utf8')
  } catch (error) {
    if (errorCode(error) === 'ENOENT') {
      throw new LibraryError('not-a-library', `${root} is not a library: it has no ${LIBRARY_MANIFEST_FILE}`, root)
    }
    throw error
  }
  try {
    return parseLibraryFile(LibraryManifestSchema, JSON.parse(text), 'library')
  } catch (error) {
    throw new LibraryError(
      'invalid-manifest',
      `${LIBRARY_MANIFEST_FILE} of ${root} is not valid: ${message(error)}`,
      root,
      {
        cause: error,
      },
    )
  }
}

/**
 * Creates a library in `libraryRoot`, a folder that does not exist yet or is empty: collections/
 * and an empty library.json. Refuses a folder that already holds a library or anything else.
 */
export async function initLibrary(libraryRoot: string, options: LibraryOptions = {}): Promise<LibraryHandle> {
  const root = path.resolve(libraryRoot)
  let names: string[] = []
  try {
    names = await readdir(root)
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') throw error
  }
  if (names.includes(LIBRARY_MANIFEST_FILE)) {
    throw new LibraryError('already-exists', `${root} already holds a library: open it instead`, root)
  }
  if (names.length > 0) {
    throw new LibraryError('already-exists', `${root} is not empty: a new library needs an empty folder`, root)
  }
  await createLibraryFolders(root, options.disk)
  return withLibraryLock(root, async (lock) => {
    const again = (await readdir(root)).filter((name) => name !== LIBRARY_LOCK_FILE && name !== COLLECTIONS_DIR)
    if (again.length > 0) throw new LibraryError('already-exists', `${root} changed while it was being created`, root)
    const manifest: LibraryManifest = {
      format: FILE_FORMATS.library.format,
      formatVersion: FILE_FORMATS.library.version,
      collections: [],
    }
    await replaceLibraryManifest(lock, manifest)
    return { root, manifest }
  })
}

export interface OpenLibraryOptions extends LibraryRecoveryOptions {
  /**
   * False for a read-only opening (a verification, a report, the explorer, an export): nothing is
   * written, a folder rename left by a cut stays as it is (the listing shows it). Default true.
   */
  readonly recover?: boolean
}

/**
 * Opens an existing library: a folder rename left by a cut is finished or undone first
 * (recoverLibrary, D-139), unless `recover` is false, then its library.json is read and validated.
 * A rename that cannot be recovered does not prevent the opening: the listing shows the problem.
 */
export async function openLibrary(libraryRoot: string, options: OpenLibraryOptions = {}): Promise<LibraryHandle> {
  const root = path.resolve(libraryRoot)
  const { recover, ...recoveryOptions } = options
  if (recover === false) return { root, manifest: await readLibraryManifest(root) }
  const recovery = await recoverLibrary(root, recoveryOptions)
  return { root, manifest: await readLibraryManifest(root), recovery }
}

/** Runs `change` under library.lock: a second process changing library.json is refused. */
export async function withLibraryLock<T>(libraryRoot: string, change: (lock: LibraryLock) => Promise<T>): Promise<T> {
  const lock = await acquireLibraryLock(libraryRoot)
  try {
    return await change(lock)
  } finally {
    await lock.release()
  }
}

/** Absolute folder of a collection listed in library.json. */
export function collectionFolder(library: LibraryHandle, collectionId: string): string {
  const entry = library.manifest.collections.find((collection) => collection.id === collectionId)
  if (entry === undefined) {
    const known = library.manifest.collections.map((collection) => collection.id).join(', ') || 'none'
    throw new LibraryError(
      'not-found',
      `no collection "${collectionId}" in the library ${library.root} (collections: ${known})`,
    )
  }
  return safeJoin(library.root, ...entry.path.split('/'))
}

export interface CollectionSummary {
  readonly id: string
  /** Folder relative to the library root. */
  readonly path: string
  readonly kind: CollectionKind
  /** From collection.json; null when it cannot be read (see problem). */
  readonly name: string | null
  readonly frozen: boolean | null
  readonly minecraftVersion: string | null
  readonly revision: number | null
  /** A transaction is open or was cut: it is replayed or undone when the collection is next opened. */
  readonly transactionOpen: boolean
  /** Versions waiting in the staging area. */
  readonly staged: readonly string[]
  /** Why the collection cannot be used as listed; null when all is well. */
  readonly problem: string | null
}

export interface CollectionListing {
  readonly collections: readonly CollectionSummary[]
  /** Folders of collections/ that library.json does not list (an interrupted creation, a copy by hand). */
  readonly orphans: readonly string[]
  /**
   * Why library-journal.json is still there (a folder rename cut and not recovered, or a damaged
   * journal): renames are refused while it is. Also set as the problem of the collection it
   * concerns, when it names one listed; null when there is no such journal.
   */
  readonly journalProblem: LibraryJournalProblem | null
}

export interface ListCollectionsOptions {
  /**
   * False: the staging areas are not read and every `staged` is empty. Only to check, before a
   * recovery, that the library can be listed at all: the listing throws exactly when it would
   * with the staging areas (their errors are problems of a collection, never thrown).
   */
  readonly stagingArea?: boolean
}

/** Collections read at the same time by listCollections (wave U7, D-241); the order stays library.json's. */
const LISTING_CONCURRENCY = 8

/** `map` of `items` with at most `limit` calls running at once; results in the order of `items`. */
async function mapLimited<T, R>(items: readonly T[], limit: number, map: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await map(items[index] as T)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

/**
 * The collections of a library, read from library.json and from each collection.json. `staged`
 * gives the versions of the staging area that still wait for something: a plan that is neither
 * integrated nor discarded (or unreadable), or images left there (pending or rejected elements).
 * The folder of an integrated version keeps its plan, fingerprints and difference images as a
 * record; it no longer waits (listWaitingVersions).
 */
export async function listCollections(
  library: LibraryHandle | string,
  options: ListCollectionsOptions = {},
): Promise<CollectionListing> {
  const root = path.resolve(typeof library === 'string' ? library : library.root)
  const manifest = await readLibraryManifest(root)
  const journalProblem = await libraryJournalProblem(root)
  // The folders first, in order: a path that leaves the library throws, as it always did.
  const entries = manifest.collections.map((entry) =>
    journalProblem !== null && journalProblem.collectionId === entry.id
      ? { entry, journal: journalProblem, dir: '' }
      : { entry, journal: null, dir: safeJoin(root, ...entry.path.split('/')) },
  )
  const stagingArea = options.stagingArea !== false
  const collections = await mapLimited(entries, LISTING_CONCURRENCY, async ({ entry, journal, dir }) =>
    journal === null
      ? summarize(entry, dir, stagingArea)
      : // A folder rename was cut and not recovered, or its journal is damaged: the folder may be at
        // either name, and a person may have to decide (the problem says how).
        {
          id: entry.id,
          path: entry.path,
          kind: entry.kind,
          name: null,
          frozen: null,
          minecraftVersion: null,
          revision: null,
          transactionOpen: journal.open,
          staged: [],
          problem: journal.problem,
        },
  )
  const listed = new Set(manifest.collections.map((entry) => entry.path.toLowerCase()))
  let names: string[] = []
  try {
    names = await readdir(path.join(root, COLLECTIONS_DIR))
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') throw error
  }
  const orphans: string[] = []
  for (const name of names.sort()) {
    const relative = `${COLLECTIONS_DIR}/${name}`
    if (listed.has(relative.toLowerCase())) continue
    if ((await stat(path.join(root, COLLECTIONS_DIR, name))).isDirectory()) orphans.push(relative)
  }
  return { collections, orphans, journalProblem }
}

/** The line of one collection of listCollections; its errors become its problem, never thrown. */
async function summarize(
  entry: LibraryManifest['collections'][number],
  dir: string,
  stagingArea: boolean,
): Promise<CollectionSummary> {
  const base = { id: entry.id, path: entry.path, kind: entry.kind }
  try {
    const current = await readCollectionManifestFile(dir)
    if (current === null) {
      return {
        ...base,
        name: null,
        frozen: null,
        minecraftVersion: null,
        revision: null,
        transactionOpen: false,
        staged: [],
        problem: `the folder ${entry.path} or its collection.json is missing`,
      }
    }
    const { manifest: collection } = current
    let problem: string | null = null
    if (collection.id !== entry.id) problem = `collection.json has the id ${collection.id}, library.json ${entry.id}`
    else if (collection.kind !== entry.kind)
      problem = `collection.json has the kind ${collection.kind}, library.json ${entry.kind}`
    return {
      ...base,
      name: collection.name,
      frozen: collection.frozen,
      minecraftVersion: collection.minecraftVersion,
      revision: collection.revision,
      transactionOpen: await hasOpenJournal(dir),
      staged: stagingArea ? await listWaitingVersions(dir) : [],
      problem,
    }
  } catch (error) {
    return {
      ...base,
      name: null,
      frozen: null,
      minecraftVersion: null,
      revision: null,
      transactionOpen: false,
      staged: [],
      problem: message(error),
    }
  }
}
