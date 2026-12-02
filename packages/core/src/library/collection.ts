// A collection of a library (docs/ASSET_FORMAT.md, A.5): open (for reading or writing), create,
// rename, duplicate, freeze. Every write is a transaction (transaction.ts); a frozen collection
// refuses them all, except the verification report (README.md).
import { lstat, readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import {
  ARCHIVE_DIR,
  ASSET_INDEX_PATH,
  canonicalAssetIndex,
  checkFormatHeader,
  COLLECTION_LOCK_FILE,
  COLLECTION_MANIFEST_FILE,
  collectionDirPath,
  type CollectionKind,
  type CollectionManifest,
  CollectionManifestSchema,
  type CollectionProfile,
  FILE_FORMATS,
  isNewerMinor,
  JOURNALS_DIR,
  LIBRARY_DIR,
  type LibraryManifest,
  METADATA_DIR,
  METADATA_FILES,
  REPORTS_DIR,
  stringifyAssetIndex,
  TRACKS_LATEST_RELEASE,
} from '@mas/contracts'
import { errorCode } from '../platform/atomicWrite.ts'
import { safeJoin } from '../platform/safePath.ts'
import { collectionFolder, type LibraryHandle, openLibrary, readLibraryManifest, withLibraryLock } from './library.ts'
import {
  acquireCollectionLock,
  assertNotFrozen,
  type CollectionLock,
  type CollectionWriteTarget,
  createCollectionFolder,
  type DiskEnvironment,
  type FaultInjector,
  hasOpenJournal,
  LibraryError,
  type LibraryLock,
  readCollectionManifestFile,
  recoverCollection,
  type RecoveryResult,
  replaceLibraryManifest,
  runTransaction,
  type TransactionStep,
} from './transaction.ts'

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`

/** ISO date to the second, as the library files write it: `2026-12-01T10:00:00Z`. */
function isoSecond(at: Date): string {
  return at.toISOString().replace(/\.\d{3}Z$/, 'Z')
}

export interface CollectionHandle extends CollectionWriteTarget {
  readonly libraryRoot: string
  readonly id: string
  /** Absolute path of the collection folder. */
  readonly dir: string
  /** collection.json as read once the collection was recovered. */
  readonly manifest: CollectionManifest
  /** Held for a write opening; null for a read-only one. */
  readonly lock: CollectionLock | null
  /** What the opening did with a journal left by a cut. */
  readonly recovery: RecoveryResult
  /**
   * Read-only opening while another process holds the collection with a transaction open: the
   * index read stays whole (replaced atomically) but may be the one before that transaction.
   */
  readonly transactionElsewhere: boolean
  /** Releases the lock (idempotent). */
  close(): Promise<void>
}

export interface CollectionOptions {
  readonly now?: () => Date
  readonly disk?: DiskEnvironment
  readonly onWarning?: (message: string) => void
}

export interface OpenCollectionOptions extends CollectionOptions {
  /** Takes collection.lock: a second process is refused. */
  readonly write?: boolean
  /** Fault injection of the recovery (tests). */
  readonly faults?: FaultInjector
}

/** collection.json of a collection folder, validated. */
export async function readCollectionManifest(collectionDir: string): Promise<CollectionManifest> {
  const current = await readCollectionManifestFile(path.resolve(collectionDir))
  if (current === null) {
    throw new LibraryError('not-found', `${collectionDir} has no ${COLLECTION_MANIFEST_FILE}`, collectionDir)
  }
  return current.manifest
}

async function asLibrary(library: LibraryHandle | string): Promise<LibraryHandle> {
  return typeof library === 'string'
    ? openLibrary(library)
    : { root: library.root, manifest: await readLibraryManifest(library.root) }
}

/**
 * Opens a collection. The recovery runs first (wave 06, section 6.7): an open journal is replayed
 * or undone before anything else. `write: true` takes the collection lock (LibraryError `locked`
 * when another process has it) and refuses a collection.json of a newer format.
 */
export async function openCollection(
  library: LibraryHandle | string,
  collectionId: string,
  options: OpenCollectionOptions = {},
): Promise<CollectionHandle> {
  const lib = await asLibrary(library)
  const dir = collectionFolder(lib, collectionId)
  const lockOptions = options.onWarning === undefined ? {} : { onWarning: options.onWarning }
  const recoveryOptions = {
    ...(options.faults === undefined ? {} : { faults: options.faults }),
    ...(options.now === undefined ? {} : { now: options.now }),
  }
  let lock: CollectionLock | null = null
  let recovery: RecoveryResult = { action: 'none', journalId: null, reason: null }
  let transactionElsewhere = false
  try {
    if (options.write === true) {
      lock = await acquireCollectionLock(dir, lockOptions)
      recovery = await recoverCollection({ dir, lock }, recoveryOptions)
    } else if (await hasOpenJournal(dir)) {
      try {
        recovery = await recoverCollection(dir, recoveryOptions)
      } catch (error) {
        if (!(error instanceof LibraryError && error.code === 'locked')) throw error
        transactionElsewhere = true
      }
    }
    const current = await readCollectionManifestFile(dir)
    if (current === null) throw new LibraryError('not-found', `${dir} has no ${COLLECTION_MANIFEST_FILE}`, dir)
    if (current.manifest.id !== collectionId) {
      throw new LibraryError(
        'invalid-manifest',
        `${dir}/${COLLECTION_MANIFEST_FILE} has the id ${current.manifest.id}, not ${collectionId}`,
      )
    }
    if (lock !== null && isNewerMinor(current.formatVersion, 'collection')) {
      throw new LibraryError(
        'newer-format',
        `${COLLECTION_MANIFEST_FILE} of "${collectionId}" is mas.collection ${current.formatVersion}, newer than the ${FILE_FORMATS.collection.version} this version writes: it can be read, not changed. Update Cubefolio.`,
      )
    }
    const held = lock
    return {
      libraryRoot: lib.root,
      id: collectionId,
      dir,
      manifest: current.manifest,
      lock: held,
      recovery,
      transactionElsewhere,
      close: async () => {
        if (held !== null) await held.release()
      },
    }
  } catch (error) {
    if (lock !== null) await lock.release()
    throw error
  }
}

async function withCollection<T>(
  library: LibraryHandle | string,
  collectionId: string,
  options: CollectionOptions,
  work: (collection: CollectionHandle) => Promise<T>,
): Promise<T> {
  const collection = await openCollection(library, collectionId, { ...options, write: true })
  try {
    return await work(collection)
  } finally {
    await collection.close()
  }
}

function transactionOptions(options: CollectionOptions) {
  return {
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.disk === undefined ? {} : { disk: options.disk }),
  }
}

function validManifest(value: unknown): CollectionManifest {
  const parsed = CollectionManifestSchema.safeParse(value)
  if (!parsed.success) {
    throw new LibraryError(
      'invalid-manifest',
      `the collection is not valid: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
    )
  }
  return parsed.data
}

/** Refuses an id that library.json lists, or whose folder exists, regardless of case (A.4). */
function assertIdFree(library: LibraryManifest, collectionId: string, root: string): string {
  const relative = collectionDirPath(collectionId)
  const taken = library.collections.find(
    (entry) =>
      entry.id.toLowerCase() === collectionId.toLowerCase() || entry.path.toLowerCase() === relative.toLowerCase(),
  )
  if (taken !== undefined) {
    throw new LibraryError(
      'already-exists',
      `the library ${root} already has a collection "${taken.id}": ids and folders are unique`,
    )
  }
  return relative
}

/** A new index header (id, name, kind) on the current index.json, or null without index. */
async function indexWithHeader(
  dir: string,
  header: Pick<CollectionManifest, 'id' | 'name' | 'kind'>,
): Promise<string | null> {
  let text: string
  try {
    text = await readFile(safeJoin(dir, ...ASSET_INDEX_PATH.split('/')), 'utf8')
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return null
    throw error
  }
  const value: unknown = JSON.parse(text)
  const version = checkFormatHeader(value, 'assetIndex')
  if (isNewerMinor(`${version.major}.${version.minor}`, 'assetIndex')) {
    throw new LibraryError(
      'newer-format',
      `${ASSET_INDEX_PATH} is newer than this version writes: it cannot be rewritten without losing fields`,
    )
  }
  const index = canonicalAssetIndex(value)
  return stringifyAssetIndex({ ...index, collection: { ...index.collection, ...header } })
}

export interface NewCollection {
  readonly id: string
  readonly name: string
  readonly kind: CollectionKind
  /** The version chosen at creation (A.5): the content's version until the first integration. */
  readonly minecraftVersion: string
  /** Already validated against the supported versions (library/profiles). */
  readonly profile: CollectionProfile
}

/**
 * Creates a collection: its folder collections/<id>/, collection.json (revision 0) by a `create`
 * transaction, then its line in library.json, all under library.lock. Returns collection.json.
 */
export async function createCollection(
  library: LibraryHandle | string,
  input: NewCollection,
  options: CollectionOptions = {},
): Promise<CollectionManifest> {
  const root = path.resolve(typeof library === 'string' ? library : library.root)
  const now = options.now ?? (() => new Date())
  const manifest = validManifest({
    format: FILE_FORMATS.collection.format,
    formatVersion: FILE_FORMATS.collection.version,
    id: input.id,
    name: input.name,
    kind: input.kind,
    frozen: false,
    minecraftVersion: input.minecraftVersion,
    tracks: input.kind === 'current' ? TRACKS_LATEST_RELEASE : input.minecraftVersion,
    revision: 0,
    profile: input.profile,
    createdAt: isoSecond(now()),
    lastGeneration: null,
  })
  return withLibraryLock(root, async (libraryLock) => {
    const current = await readLibraryManifest(root)
    const relative = assertIdFree(current, manifest.id, root)
    const dir = safeJoin(root, ...relative.split('/'))
    await createCollectionFolder(libraryLock, dir, options.disk)
    const steps: TransactionStep[] = [
      { op: 'mkdir', to: LIBRARY_DIR },
      { op: 'mkdir', to: REPORTS_DIR },
      { op: 'write', to: COLLECTION_MANIFEST_FILE, data: json(manifest) },
    ]
    await runInNewCollection(dir, steps, 'create', options)
    await register(libraryLock, root, { id: manifest.id, path: relative, kind: manifest.kind })
    return manifest
  })
}

async function runInNewCollection(
  dir: string,
  steps: TransactionStep[],
  operation: 'create' | 'duplicate',
  options: CollectionOptions,
): Promise<void> {
  const lock = await acquireCollectionLock(dir)
  try {
    await runTransaction({ dir, lock }, { operation, steps }, transactionOptions(options))
  } finally {
    await lock.release()
  }
}

async function register(
  libraryLock: LibraryLock,
  root: string,
  entry: LibraryManifest['collections'][number],
): Promise<void> {
  const latest = await readLibraryManifest(root)
  await replaceLibraryManifest(libraryLock, { ...latest, collections: [...latest.collections, entry] })
}

/** Changes the display name (collection.json, and the index header when there is one); never the id nor the folder. */
export async function renameCollection(
  library: LibraryHandle | string,
  collectionId: string,
  name: string,
  options: CollectionOptions = {},
): Promise<CollectionManifest> {
  return withCollection(library, collectionId, options, async (collection) => {
    assertNotFrozen(collection.manifest, `rename the collection "${collectionId}"`)
    const next = validManifest({ ...collection.manifest, name })
    const steps: TransactionStep[] = [{ op: 'write', to: COLLECTION_MANIFEST_FILE, data: json(next) }]
    const index = await indexWithHeader(collection.dir, { id: next.id, name: next.name, kind: next.kind })
    if (index !== null) steps.unshift({ op: 'write', to: ASSET_INDEX_PATH, data: index })
    await runTransaction(collection, { operation: 'rename', steps }, transactionOptions(options))
    return next
  })
}

/**
 * Freezes a historical or custom collection after its first integration (A.5): from then on it
 * refuses every change. An integration of a historical collection freezes it in its own transaction.
 */
export async function freezeCollection(
  library: LibraryHandle | string,
  collectionId: string,
  options: CollectionOptions = {},
): Promise<CollectionManifest> {
  return withCollection(library, collectionId, options, async (collection) => {
    const current = collection.manifest
    if (current.frozen) return current
    if (current.kind === 'current' || current.kind === 'snapshot') {
      throw new LibraryError('invalid-manifest', `a ${current.kind} collection is never frozen (A.5)`)
    }
    if (current.revision === 0) {
      throw new LibraryError(
        'invalid-manifest',
        `"${collectionId}" has nothing integrated yet: a collection is frozen after its first integration`,
      )
    }
    const next = validManifest({ ...current, frozen: true })
    await runTransaction(
      collection,
      { operation: 'metadata', steps: [{ op: 'write', to: COLLECTION_MANIFEST_FILE, data: json(next) }] },
      transactionOptions(options),
    )
    return next
  })
}

/** Files of a collection copied by a duplication: everything but staging, TEMP/ and the transaction's own files. */
async function collectionFiles(dir: string): Promise<string[]> {
  const files: string[] = []
  const skip = new Set(
    [
      `${METADATA_DIR}/${METADATA_FILES.journal}`,
      `${METADATA_DIR}/${COLLECTION_LOCK_FILE}`,
      `${METADATA_DIR}/${JOURNALS_DIR}`,
    ].map((p) => p.toLowerCase()),
  )
  const walk = async (relative: string): Promise<void> => {
    let names: string[]
    try {
      names = await readdir(safeJoin(dir, ...relative.split('/')))
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return
      throw error
    }
    for (const name of names.sort()) {
      const child = `${relative}/${name}`
      if (skip.has(child.toLowerCase())) continue
      if (relative === METADATA_DIR && name.startsWith(`${COLLECTION_LOCK_FILE}.`)) continue // a lock being evicted
      const info = await lstat(safeJoin(dir, ...child.split('/')))
      if (info.isSymbolicLink()) throw new LibraryError('invalid-step', `${child} is a link: a collection holds none`)
      if (info.isDirectory()) await walk(child)
      else files.push(child)
    }
  }
  for (const top of [LIBRARY_DIR, ARCHIVE_DIR, REPORTS_DIR, METADATA_DIR]) await walk(top)
  return files
}

function frozenAfterCopy(kind: CollectionKind, source: CollectionManifest): boolean {
  if (source.revision === 0) return false
  if (kind === 'historical') return true
  return kind === 'custom' && source.frozen
}

export interface DuplicateTarget {
  readonly id: string
  readonly name: string
  /** Kind of the copy; the source's by default. */
  readonly kind?: CollectionKind
}

/**
 * Copies a collection into a new one, file by file (real copies, never links: two collections share
 * no file, A.4). The staging area, TEMP/ and the journals stay with the source. The source is
 * locked during the copy and only read: duplicating a frozen collection is allowed.
 */
export async function duplicateCollection(
  library: LibraryHandle | string,
  sourceId: string,
  target: DuplicateTarget,
  options: CollectionOptions = {},
): Promise<CollectionManifest> {
  const root = path.resolve(typeof library === 'string' ? library : library.root)
  const now = options.now ?? (() => new Date())
  return withLibraryLock(root, async (libraryLock) => {
    const current = await readLibraryManifest(root)
    const relative = assertIdFree(current, target.id, root)
    const source = await openCollection({ root, manifest: current }, sourceId, { ...options, write: true })
    try {
      const kind = target.kind ?? source.manifest.kind
      const manifest = validManifest({
        ...source.manifest,
        id: target.id,
        name: target.name,
        kind,
        tracks: kind === 'current' ? TRACKS_LATEST_RELEASE : source.manifest.minecraftVersion,
        frozen: frozenAfterCopy(kind, source.manifest),
        createdAt: isoSecond(now()),
      })
      const index = await indexWithHeader(source.dir, { id: manifest.id, name: manifest.name, kind: manifest.kind })
      const steps: TransactionStep[] = []
      for (const file of await collectionFiles(source.dir)) {
        if (file.toLowerCase() === ASSET_INDEX_PATH.toLowerCase() && index !== null) {
          steps.push({ op: 'write', to: file, data: index })
        } else {
          steps.push({ op: 'write', to: file, copyOf: safeJoin(source.dir, ...file.split('/')) })
        }
      }
      steps.push({ op: 'mkdir', to: LIBRARY_DIR }, { op: 'mkdir', to: REPORTS_DIR })
      steps.push({ op: 'write', to: COLLECTION_MANIFEST_FILE, data: json(manifest) })
      const dir = safeJoin(root, ...relative.split('/'))
      await createCollectionFolder(libraryLock, dir, options.disk)
      await runInNewCollection(dir, steps, 'duplicate', options)
      await register(libraryLock, root, { id: manifest.id, path: relative, kind: manifest.kind })
      return manifest
    } catch (error) {
      throw error instanceof LibraryError
        ? error
        : new LibraryError('write-failed', `duplication failed: ${message(error)}`, null, { cause: error })
    } finally {
      await source.close()
    }
  })
}
