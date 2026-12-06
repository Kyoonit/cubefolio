// A collection of a library (docs/ASSET_FORMAT.md, A.5): open (for reading or writing), create,
// rename, duplicate, freeze, set its resource packs. Every write is a transaction (transaction.ts); a frozen collection
// refuses them all, except the verification report (README.md).
import { lstat, readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import {
  ARCHIVE_DIR,
  ASSET_INDEX_PATH,
  COLLECTION_LOCK_FILE,
  COLLECTION_MANIFEST_FILE,
  type CollectionKind,
  type CollectionManifest,
  CollectionManifestSchema,
  collectionFormatVersion,
  type CollectionProfile,
  FILE_FORMATS,
  type History,
  HistorySchema,
  isNewerMinor,
  JOURNALS_DIR,
  type KeptModLoader,
  LIBRARY_DIR,
  type LibraryManifest,
  METADATA_DIR,
  METADATA_FILES,
  metadataFilePath,
  parseLibraryFile,
  type ModRef,
  REPORTS_DIR,
  type ResourcePackRef,
  sortModRefs,
  TRACKS_LATEST_RELEASE,
} from '@mas/contracts'
import { errorCode } from '../platform/atomicWrite.ts'
import { safeJoin } from '../platform/safePath.ts'
import {
  chooseCollectionFolder,
  type CollectionFolderChoice,
  type CollectionRenamed,
  collectionNames,
  collectionsOnDisk,
  type FolderRenameOptions,
  indexWithHeader,
  nameSteps,
  nameTakenError,
  renameCollectionFolder,
  settleLibraryJournal,
} from './folderRename.ts'
import { appendHistory, environmentHistoryEntry } from './history.ts'
import { collectionFolder, type LibraryHandle, openLibrary, readLibraryManifest, withLibraryLock } from './library.ts'
import {
  acquireCollectionLock,
  assertLibraryWritable,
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

/**
 * The formatVersion of a collection.json rewritten from another (D-153): its own, raised to 1.1 when
 * its profile has `sizes`, a field of 1.1, so that a manifest with sizes is never written as 1.0.
 */
function keptFormatVersion(manifest: CollectionManifest): string {
  return manifest.formatVersion === '1.0' ? collectionFormatVersion(manifest.profile) : manifest.formatVersion
}

/** Refuses an id that library.json lists, regardless of case (A.4): the id never changes. */
function assertIdFree(library: LibraryManifest, collectionId: string, root: string): void {
  const taken = library.collections.find((entry) => entry.id.toLowerCase() === collectionId.toLowerCase())
  if (taken !== undefined) {
    throw new LibraryError(
      'already-exists',
      `the library ${root} already has a collection "${taken.id}": ids are unique`,
    )
  }
}

/**
 * The folder of a new collection, from its display name (D-139): `collections/<folder>`, refused
 * with LibraryError `name-taken` (and a free suggestion) when another collection or another entry of
 * collections/ has it, case ignored. Under the library lock.
 */
async function newCollectionFolder(root: string, library: LibraryManifest, name: string): Promise<string> {
  assertLibraryWritable(library, root)
  const names = await collectionNames(root, library)
  const choice: CollectionFolderChoice = chooseCollectionFolder(
    library,
    await collectionsOnDisk(root),
    name,
    undefined,
    names,
  )
  if (!choice.free) throw nameTakenError(choice)
  return choice.path
}

function recoveryOptions(options: CollectionOptions) {
  return {
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.disk === undefined ? {} : { disk: options.disk }),
    ...(options.onWarning === undefined ? {} : { onWarning: options.onWarning }),
  }
}

export interface NewCollection {
  readonly id: string
  /** The display name, trimmed; the folder is named after it (D-139). */
  readonly name: string
  readonly kind: CollectionKind
  /** The version chosen at creation (A.5): the content's version until the first integration. */
  readonly minecraftVersion: string
  /** Already validated against the supported versions (library/profiles). */
  readonly profile: CollectionProfile
}

/**
 * Creates a collection: its folder collections/<folder>/ named after the display name (D-139),
 * collection.json (revision 0) by a `create` transaction, then its line in library.json, all under
 * library.lock. Returns collection.json. LibraryError `name-taken` when the folder is used.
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
    // 1.0 for a collection of one size, 1.1 with `sizes` (D-153): never FILE_FORMATS directly.
    formatVersion: collectionFormatVersion(input.profile),
    id: input.id,
    name: input.name.trim(),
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
    await settleLibraryJournal(root, libraryLock, recoveryOptions(options))
    const current = await readLibraryManifest(root)
    assertIdFree(current, manifest.id, root)
    const relative = await newCollectionFolder(root, current, manifest.name)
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

export interface RenameCollectionOptions extends CollectionOptions, FolderRenameOptions {
  readonly now?: () => Date
  readonly disk?: DiskEnvironment
}

/**
 * Changes the display name (collection.json, and the index header when there is one) and moves
 * the folder to the one the new name gives (D-139); the id never changes. Under the library lock,
 * the collection opened for writing. When the folder keeps its name (same name, or `Name (n)` of
 * it), one name transaction; otherwise the journaled move of folderRename.ts. Errors: LibraryError
 * `frozen`, `locked`, `name-taken` (with a free suggestion), `folder-in-use` (nothing changed).
 */
export async function renameCollection(
  library: LibraryHandle | string,
  collectionId: string,
  name: string,
  options: RenameCollectionOptions = {},
): Promise<CollectionRenamed> {
  const root = path.resolve(typeof library === 'string' ? library : library.root)
  return withLibraryLock(root, async (libraryLock) => {
    await settleLibraryJournal(root, libraryLock, { ...recoveryOptions(options), required: true })
    const current = await readLibraryManifest(root)
    const collection = await openCollection({ root, manifest: current }, collectionId, {
      ...recoveryOptions(options),
      write: true,
    })
    try {
      assertNotFrozen(collection.manifest, `rename the collection "${collectionId}"`)
      const names = await collectionNames(root, current)
      const choice = chooseCollectionFolder(current, await collectionsOnDisk(root), name, collectionId, names)
      const next = validManifest({ ...collection.manifest, name: choice.name })
      const previousPath = current.collections.find((entry) => entry.id === collectionId)?.path ?? choice.path
      if (choice.unchanged) {
        const steps = await nameSteps(collection.dir, next)
        await runTransaction(collection, { operation: 'rename', steps }, transactionOptions(options))
        return { manifest: next, path: previousPath, previousPath }
      }
      if (!choice.free) throw nameTakenError(choice)
      const lock = collection.lock
      if (lock === null) throw new LibraryError('locked', `the collection "${collectionId}" is not open for writing`)
      return await renameCollectionFolder(
        {
          root,
          libraryLock,
          dir: collection.dir,
          lock,
          previous: collection.manifest,
          next,
          fromPath: previousPath,
          toPath: choice.path,
        },
        options,
      )
    } finally {
      await collection.close()
    }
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
    const next = validManifest({ ...current, formatVersion: keptFormatVersion(current), frozen: true })
    await runTransaction(
      collection,
      { operation: 'metadata', steps: [{ op: 'write', to: COLLECTION_MANIFEST_FILE, data: json(next) }] },
      transactionOptions(options),
    )
    return next
  })
}

export interface SetResourcePacksOptions extends CollectionOptions {
  /**
   * Runs once the collection is recovered, held by this process and found not frozen, and the new
   * list valid, before anything is written: throws to refuse (the locks and pack checks of
   * workflows/environment.ts, D-216).
   */
  readonly check?: ((collection: CollectionHandle) => Promise<void>) | undefined
}

export interface ResourcePacksSet {
  /** collection.json after the change, or as it was when nothing changed. */
  readonly manifest: CollectionManifest
  /** False when the collection already had exactly these packs: nothing was written. */
  readonly changed: boolean
  /** Id of the transaction (METADATA/journals/<id>.json); null when nothing was written. */
  readonly journal: string | null
}

/** METADATA/history.json of a collection folder, validated; null when it has none yet. */
export async function readHistory(dir: string): Promise<History | null> {
  let text: string
  try {
    text = await readFile(safeJoin(dir, ...metadataFilePath('history').split('/')), 'utf8')
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return null
    throw error
  }
  return parseLibraryFile(HistorySchema, JSON.parse(text), 'history')
}

/**
 * Writes the resource packs of a collection's profile, top first (wave U6A, D-210, D-216): one
 * `metadata` transaction writes collection.json (formatVersion by collectionFormatVersion: 1.1 with
 * packs, 1.0 again without packs nor sizes, byte for byte as before) and one `environment` line of
 * METADATA/history.json. No image, index or metadata file changes: the next generation or update
 * renders every element again (the settings fingerprint covers the packs). The same packs, names and
 * acceptances write nothing. Errors: FrozenCollectionError, LibraryError `locked`, `invalid-manifest`
 * (a list the contract refuses), `newer-format`, and whatever `check` throws.
 */
export async function setCollectionResourcePacks(
  library: LibraryHandle | string,
  collectionId: string,
  resourcePacks: readonly ResourcePackRef[],
  options: SetResourcePacksOptions = {},
): Promise<ResourcePacksSet> {
  return setCollectionEnvironment(library, collectionId, { resourcePacks }, options)
}

/** The environment written by setCollectionEnvironment (wave U6B). */
export interface CollectionEnvironmentInput {
  /** The packs, top first. */
  readonly resourcePacks: readonly ResourcePackRef[]
  /** The mods, a set (written in SHA-256 order); absent: the collection's mods are kept as they are. */
  readonly mods?: readonly ModRef[] | undefined
  /**
   * Wave U6C (D-231): the loader of `mods`, read only with `mods`. `neoforge` writes `profile.modLoader`
   * (collection.json 1.3); absent or `fabric`, no key (Fabric mods, 1.2, as in U6B). Without `mods` the
   * collection's loader is kept with its mods; without any mod the key is never written.
   */
  readonly modLoader?: KeptModLoader | undefined
}

/** The mods of a profile in the order collection.json writes them, `{sha256, name}` only. */
const writtenMods = (mods: readonly ModRef[]): ModRef[] =>
  sortModRefs(mods).map((mod) => ({ sha256: mod.sha256, name: mod.name }))

/**
 * Writes the resource packs and, when given, the mods of a collection's profile (waves U6A and U6B,
 * D-210, D-216, D-219): as setCollectionResourcePacks, with `profile.mods` written in SHA-256 order
 * (sortModRefs) and collection.json 1.2 while there are mods; an empty list removes the key (1.1 or
 * 1.0 again, by collectionFormatVersion). `mods` absent keeps the profile's mods, key and bytes. The
 * history line counts the mods (`mods`, `modsAdded`, `modsRemoved`) only when the collection has or
 * had mods: a change of the packs alone of a collection without mods writes exactly what U6A wrote.
 * The same packs, mods and names write nothing.
 *
 * Wave U6C (D-231): `modLoader` `neoforge` with mods writes `profile.modLoader` and collection.json 1.3;
 * the same mods with the same loader write nothing; a 1.3 collection is refused `newer-format` by a
 * version that writes 1.2 (openCollection), so it never runs NeoForge mods with Fabric.
 */
export async function setCollectionEnvironment(
  library: LibraryHandle | string,
  collectionId: string,
  input: CollectionEnvironmentInput,
  options: SetResourcePacksOptions = {},
): Promise<ResourcePacksSet> {
  const now = options.now ?? (() => new Date())
  return withCollection(library, collectionId, options, async (collection) => {
    const current = collection.manifest
    const subject = input.mods === undefined && current.profile.mods === undefined ? 'resource packs' : 'environment'
    assertNotFrozen(current, `change the ${subject} of the collection "${collectionId}"`)
    const before = current.profile.resourcePacks
    const after = input.resourcePacks.map((pack) => ({
      sha256: pack.sha256,
      name: pack.name,
      allowIncompatible: pack.allowIncompatible,
    }))
    const modsBefore = current.profile.mods ?? []
    const modsAfter = input.mods === undefined ? modsBefore : writtenMods(input.mods)
    // The key keeps its place in the profile (a new one comes last), absent rather than empty (D-219).
    const profile: CollectionProfile = { ...current.profile, resourcePacks: after }
    if (modsAfter.length === 0) delete profile.mods
    else profile.mods = modsAfter
    // D-231: the loader goes with the mods; a new key comes after them, an empty list takes it away.
    const loaderBefore = current.profile.modLoader
    const loaderAfter =
      modsAfter.length === 0
        ? undefined
        : input.mods === undefined
          ? loaderBefore
          : input.modLoader === 'neoforge'
            ? 'neoforge'
            : undefined
    if (loaderAfter === undefined) delete profile.modLoader
    else profile.modLoader = loaderAfter
    const next = validManifest({ ...current, formatVersion: collectionFormatVersion(profile), profile })
    await options.check?.(collection)
    const samePacks =
      before.length === after.length &&
      before.every(
        (pack, index) =>
          pack.sha256 === after[index]?.sha256 &&
          pack.name === after[index]?.name &&
          pack.allowIncompatible === after[index]?.allowIncompatible,
      )
    const sameMods =
      modsBefore.length === modsAfter.length &&
      modsBefore.every((mod, index) => mod.sha256 === modsAfter[index]?.sha256 && mod.name === modsAfter[index]?.name)
    if (samePacks && sameMods && loaderBefore === loaderAfter)
      return { manifest: current, changed: false, journal: null }
    const line = environmentHistoryEntry({
      at: now(),
      revision: current.revision,
      minecraftVersion: current.minecraftVersion,
      before,
      after,
      ...(modsBefore.length === 0 && modsAfter.length === 0 ? {} : { modsBefore, modsAfter }),
    })
    const history = appendHistory(await readHistory(collection.dir), line)
    const result = await runTransaction(
      collection,
      {
        operation: 'metadata',
        minecraftVersion: current.minecraftVersion,
        steps: [
          { op: 'write', to: COLLECTION_MANIFEST_FILE, data: json(next) },
          { op: 'write', to: metadataFilePath('history'), data: json(history) },
        ],
      },
      transactionOptions({ ...options, now }),
    )
    return { manifest: next, changed: true, journal: result.journalId }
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
  /** The display name of the copy, trimmed; its folder is named after it (D-139). */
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
    await settleLibraryJournal(root, libraryLock, recoveryOptions(options))
    const current = await readLibraryManifest(root)
    assertIdFree(current, target.id, root)
    const relative = await newCollectionFolder(root, current, target.name)
    const source = await openCollection({ root, manifest: current }, sourceId, { ...options, write: true })
    try {
      const kind = target.kind ?? source.manifest.kind
      const manifest = validManifest({
        ...source.manifest,
        // The source's format (D-153), 1.1 at least when its profile has sizes.
        formatVersion: keptFormatVersion(source.manifest),
        id: target.id,
        name: target.name.trim(),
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
