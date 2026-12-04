// The folder of a collection follows its display name (D-139, docs/ASSET_FORMAT.md A.4 and A.6):
// the folder a name gives and whether it is free (checkCollectionName), the move of the folder
// when a collection is renamed, journaled in library-journal.json at the library root, and the
// recovery of a move that was cut (recoverLibrary), run first when a library is opened.
//
//   prepared  library-journal.json written and flushed; the folder still has its old name
//   moved     one rename of collections/<old> to collections/<new> on the same volume, retried
//             while Windows keeps a file of the folder open; collection.lock moves with it, held
//   listed    library.json rewritten atomically with the new path
//   named     collection.json and the index header hold the new name (a collection transaction)
//   closed    journal committed, moved to <new folder>/METADATA/journals/<id>.json
//
// The library lock is held throughout, and the collection lock too. The recovery reads the stage
// and, above all, the disk: the folder still at its old name → rolled back; at its new name →
// finished forward; both or neither → left for a person to look at, nothing written.
import { mkdir, readdir, readFile, rename, stat } from 'node:fs/promises'
import path from 'node:path'
import {
  ASSET_INDEX_PATH,
  canonicalAssetIndex,
  checkFormatHeader,
  closedJournalPath,
  COLLECTION_MANIFEST_FILE,
  collectionFolderKey,
  collectionFolderName,
  collectionFolderOf,
  collectionFolderPath,
  type CollectionManifest,
  CollectionManifestSchema,
  COLLECTIONS_DIR,
  FILE_FORMATS,
  isNewerMinor,
  JOURNALS_DIR,
  LIBRARY_JOURNAL_FILE,
  type LibraryJournal,
  LibraryJournalSchema,
  type LibraryJournalStage,
  type LibraryManifest,
  METADATA_DIR,
  numberedCollectionFolderName,
  operationId,
  stringifyAssetIndex,
} from '@mas/contracts'
import { atomicWriteFile, errorCode } from '../platform/atomicWrite.ts'
import { safeJoin } from '../platform/safePath.ts'
import { type LibraryHandle, readLibraryManifest } from './library.ts'
import {
  acquireCollectionLock,
  acquireLibraryLock,
  assertDiskReady,
  assertLibraryWritable,
  type CollectionLock,
  type DiskEnvironment,
  explainWriteError,
  LibraryError,
  type LibraryLock,
  moveCollectionLock,
  readCollectionManifestFile,
  recoverCollection,
  renameWithRetry,
  replaceLibraryManifest,
  runTransaction,
  type TransactionStep,
} from './transaction.ts'

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

// ---------------------------------------------------------------------------------------------
// The folder a name gives

/** What a display name gives as a collection folder, and whether that folder is free. */
export interface CollectionFolderChoice {
  /** The name, trimmed: what collection.json receives. */
  readonly name: string
  /** `collections/<folder>` the collection would get (its current one when `unchanged`). */
  readonly path: string
  /** Rename only: the collection keeps its current folder (same name, or `Name (n)` of it). */
  readonly unchanged: boolean
  /** No other collection, nor any other entry of collections/ on the disk, has it (case ignored). */
  readonly free: boolean
  /** When not free: a display name `Name (n)` whose folder is free; null otherwise. */
  readonly suggestion: string | null
}

/** Names of every entry of collections/ (folders and files alike: either blocks a folder name). */
export async function collectionsOnDisk(libraryRoot: string): Promise<string[]> {
  try {
    return (await readdir(path.join(path.resolve(libraryRoot), COLLECTIONS_DIR))).map((name) => name.normalize('NFC'))
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return []
    throw error
  }
}

/** True when `current` is the numbered `folder (n)` a collision gave the folder `folder`. */
function isNumberedForm(current: string, folder: string): boolean {
  const numbered = / \((\d+)\)$/.exec(current)
  if (numbered === null) return false
  const n = Number(numbered[1])
  return Number.isSafeInteger(n) && n >= 2 && numberedCollectionFolderName(folder, n) === current
}

/**
 * The first display name `<name> (n)`, n = 2, 3…, whose folder is free. The name is shortened when
 * its folder would otherwise lose the ` (n)` to the 64-character cap: the suggestion, once
 * submitted, gives exactly the free folder found.
 */
function suggestName(name: string, taken: ReadonlySet<string>): string | null {
  const characters = Array.from(name)
  for (let n = 2; n < 10_000; n++) {
    const tail = ` (${n})`
    let kept = characters.length
    let candidate = `${name}${tail}`
    while (!collectionFolderName(candidate).endsWith(tail) && kept > 0) {
      kept -= 1
      candidate = `${characters.slice(0, kept).join('').trimEnd()}${tail}`
    }
    if (!taken.has(collectionFolderKey(collectionFolderName(candidate)))) return candidate.trim()
  }
  return null
}

/**
 * The folder `name` gives in a library whose library.json is `manifest` and whose collections/
 * holds `onDisk`. Taken: the folder of every other collection listed, the folder the display name
 * of every other collection gives (`names`, by id: two collections never share a name, even in a
 * 1.0 library whose folders are named after the ids) and every other entry of collections/
 * (orphans included), all compared without case (Windows ignores it). For a rename
 * (`collectionId`), the collection's own folder never counts as taken; it keeps that folder when
 * it already is the one the name gives, or its numbered `<folder> (n)` while `<folder>` is free.
 */
export function chooseCollectionFolder(
  manifest: LibraryManifest,
  onDisk: readonly string[],
  name: string,
  collectionId?: string,
  names: ReadonlyMap<string, string> = new Map(),
): CollectionFolderChoice {
  const trimmed = name.trim()
  const own = collectionId === undefined ? undefined : manifest.collections.find((entry) => entry.id === collectionId)
  if (collectionId !== undefined && own === undefined) {
    throw new LibraryError('not-found', `no collection "${collectionId}" in the library`)
  }
  const ownFolder = own === undefined ? null : collectionFolderOf(own.path)
  const taken = new Set<string>(onDisk.map(collectionFolderKey))
  if (ownFolder !== null) taken.delete(collectionFolderKey(ownFolder))
  for (const entry of manifest.collections) {
    if (entry === own) continue
    taken.add(collectionFolderKey(collectionFolderOf(entry.path)))
    const other = names.get(entry.id)
    if (other !== undefined) taken.add(collectionFolderKey(collectionFolderName(other)))
  }
  const folder = collectionFolderName(trimmed)
  const free = !taken.has(collectionFolderKey(folder))
  const keeps = ownFolder !== null && free && (ownFolder === folder || isNumberedForm(ownFolder, folder))
  if (own !== undefined && keeps) {
    return { name: trimmed, path: own.path, unchanged: true, free: true, suggestion: null }
  }
  return {
    name: trimmed,
    path: collectionFolderPath(folder),
    unchanged: false,
    free,
    suggestion: free ? null : suggestName(trimmed, taken),
  }
}

/**
 * The display names of the collections of `manifest`, by id, read from each collection.json (one
 * that cannot be read is left out: the listing shows its problem, and its folder still counts).
 */
export async function collectionNames(root: string, manifest: LibraryManifest): Promise<Map<string, string>> {
  const names = new Map<string, string>()
  for (const entry of manifest.collections) {
    try {
      const current = await readCollectionManifestFile(folderDir(root, entry.path))
      if (current !== null) names.set(entry.id, current.manifest.name)
    } catch {
      // Unreadable: left out, see above.
    }
  }
  return names
}

/**
 * The folder `name` would give, read from the disk now (library.json, each collection.json and
 * collections/). With `collectionId`, as the new name of that collection. Read only: no lock, no
 * recovery, nothing written; create, duplicate and rename check again under the library lock.
 */
export async function checkCollectionName(
  library: LibraryHandle | string,
  name: string,
  collectionId?: string,
): Promise<CollectionFolderChoice> {
  const root = path.resolve(typeof library === 'string' ? library : library.root)
  const manifest = await readLibraryManifest(root)
  const names = await collectionNames(root, manifest)
  return chooseCollectionFolder(manifest, await collectionsOnDisk(root), name, collectionId, names)
}

/** LibraryError `name-taken`, naming the free suggestion. */
export function nameTakenError(choice: CollectionFolderChoice): LibraryError {
  const instead =
    choice.suggestion === null ? 'choose another name' : `choose another name, for example "${choice.suggestion}"`
  return new LibraryError(
    'name-taken',
    `the name "${choice.name}" gives the folder ${choice.path}, already used by another collection or folder of ` +
      `${COLLECTIONS_DIR}/ (case is ignored): ${instead}`,
    choice.path,
  )
}

// ---------------------------------------------------------------------------------------------
// The name step: collection.json and the index header, in one collection transaction

/** A new index header (id, name, kind) on the current index.json, or null without index. */
export async function indexWithHeader(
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

/** The steps that give the collection of `dir` the name of `next`: collection.json, index header. */
export async function nameSteps(dir: string, next: CollectionManifest): Promise<TransactionStep[]> {
  const steps: TransactionStep[] = [{ op: 'write', to: COLLECTION_MANIFEST_FILE, data: json(next) }]
  const index = await indexWithHeader(dir, { id: next.id, name: next.name, kind: next.kind })
  if (index !== null) steps.unshift({ op: 'write', to: ASSET_INDEX_PATH, data: index })
  return steps
}

async function runNameStep(
  dir: string,
  lock: CollectionLock,
  steps: TransactionStep[],
  options: { readonly now?: () => Date; readonly disk?: DiskEnvironment },
): Promise<void> {
  await runTransaction(
    { dir, lock },
    { operation: 'rename', steps },
    {
      ...(options.now === undefined ? {} : { now: options.now }),
      ...(options.disk === undefined ? {} : { disk: options.disk }),
    },
  )
}

// ---------------------------------------------------------------------------------------------
// The library journal

/**
 * Where a fault can be injected in a folder rename (tests). after-journal: journal written, folder
 * not moved. after-move: folder moved, stage still `prepared`. after-list: library.json lists the
 * new folder, stage still `moved`. after-name: collection.json renamed, stage still `listed`.
 * after-commit: journal committed, not yet filed in the collection.
 */
export type LibraryFaultPoint = 'after-journal' | 'after-move' | 'after-list' | 'after-name' | 'after-commit'

/** Called at each fault point; throwing simulates a crash: nothing more is written, nothing undone. */
export type LibraryFaultInjector = (point: LibraryFaultPoint) => void

/** Pauses between the attempts to move a folder Windows keeps open: 8 attempts, about 5.5 s. */
export const FOLDER_MOVE_RETRY_DELAYS_MS: readonly number[] = [100, 200, 400, 600, 900, 1300, 2000]

const RETRY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY'])

export interface FolderRenameOptions {
  readonly now?: () => Date
  readonly disk?: DiskEnvironment
  readonly faults?: LibraryFaultInjector
  /** Pauses between the attempts of the move; one attempt more than pauses. Default above. */
  readonly retryDelaysMs?: readonly number[]
  /** Replaces fs.rename for the folder move (tests). */
  readonly moveFolder?: (from: string, to: string) => Promise<void>
}

/** What a rename did: the collection.json written and where the folder is. */
export interface CollectionRenamed {
  readonly manifest: CollectionManifest
  /** `collections/<folder>` after the rename. */
  readonly path: string
  /** Before the rename; the same when the folder did not move. */
  readonly previousPath: string
}

/** A fault injected by a test: it propagates untouched, as a process that dies. */
class FolderCrash extends Error {
  constructor(cause: unknown) {
    super('injected fault', { cause })
  }
}

type MutableJournal = { -readonly [K in keyof LibraryJournal]: LibraryJournal[K] }

function journalFile(root: string): string {
  return path.join(root, LIBRARY_JOURNAL_FILE)
}

function folderDir(root: string, collectionPath: string): string {
  return safeJoin(root, ...collectionPath.split('/'))
}

/** Writes library-journal.json atomically and flushed. */
async function writeJournal(root: string, journal: MutableJournal, now: () => Date): Promise<void> {
  journal.updatedAt = now().toISOString()
  const valid = LibraryJournalSchema.parse(journal)
  try {
    await atomicWriteFile(journalFile(root), json(valid))
  } catch (error) {
    throw explainWriteError(error, root)
  }
}

async function advance(root: string, journal: MutableJournal, stage: LibraryJournalStage, now: () => Date) {
  journal.stage = stage
  await writeJournal(root, journal, now)
}

async function closeJournal(
  root: string,
  journal: MutableJournal,
  state: 'committed' | 'rolled-back',
  now: () => Date,
): Promise<void> {
  journal.state = state
  journal.closedAt = now().toISOString()
  await writeJournal(root, journal, now)
}

/** Moves the closed journal to <collection folder>/METADATA/journals/<id>.json, as a record. */
async function fileJournal(root: string, journalId: string, collectionDir: string): Promise<void> {
  await mkdir(path.join(collectionDir, METADATA_DIR, JOURNALS_DIR), { recursive: true })
  await renameWithRetry(journalFile(root), safeJoin(collectionDir, ...closedJournalPath(journalId).split('/')))
}

async function fileExists(file: string): Promise<boolean> {
  try {
    await stat(file)
    return true
  } catch (error) {
    const code = errorCode(error)
    if (code === 'ENOENT' || code === 'ENOTDIR') return false
    throw error
  }
}

async function freeJournalId(collectionDir: string, at: Date): Promise<string> {
  for (let attempt = 1; attempt <= 1000; attempt++) {
    const id = operationId('folder-rename', at, null, attempt)
    if (!(await fileExists(safeJoin(collectionDir, ...closedJournalPath(id).split('/'))))) return id
  }
  throw new LibraryError('invalid-step', 'no free journal id: too many renames in the same second')
}

/** The library journal as it is on the disk; null when there is none. Throws when unreadable. */
async function readJournal(root: string): Promise<LibraryJournal | null> {
  let text: string
  try {
    text = await readFile(journalFile(root), 'utf8')
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return null
    throw error
  }
  const value: unknown = JSON.parse(text)
  checkFormatHeader(value, 'libraryJournal')
  return LibraryJournalSchema.parse(value)
}

/** The open library journal; null when none, or when it cannot be read (libraryJournalProblem says why). */
export async function readOpenLibraryJournal(libraryRoot: string): Promise<LibraryJournal | null> {
  try {
    const journal = await readJournal(path.resolve(libraryRoot))
    return journal?.state === 'open' ? journal : null
  } catch {
    return null
  }
}

/** True when library-journal.json exists: a folder rename is running or was cut. */
export async function hasOpenLibraryJournal(libraryRoot: string): Promise<boolean> {
  return fileExists(journalFile(path.resolve(libraryRoot)))
}

/**
 * Which of the two folders exist. Compared without case, as Windows does: library.json may say
 * `collections/Foo` of a folder renamed `foo` by hand. For a case-only rename the two names are
 * one folder: the exact new spelling means moved, any other spelling not moved.
 */
async function folderFacts(root: string, journal: LibraryJournal): Promise<{ from: boolean; to: boolean }> {
  let names: string[]
  try {
    names = await readdir(path.join(root, COLLECTIONS_DIR))
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return { from: false, to: false }
    throw error
  }
  const fromName = collectionFolderOf(journal.fromPath).normalize('NFC')
  const toName = collectionFolderOf(journal.toPath).normalize('NFC')
  const fromKey = collectionFolderKey(fromName)
  const toKey = collectionFolderKey(toName)
  const folderWhere = async (pick: (name: string) => boolean): Promise<boolean> => {
    for (const name of names) {
      if (pick(name.normalize('NFC')) && (await stat(path.join(root, COLLECTIONS_DIR, name))).isDirectory()) return true
    }
    return false
  }
  if (fromKey !== toKey) {
    return {
      from: await folderWhere((name) => collectionFolderKey(name) === fromKey),
      to: await folderWhere((name) => collectionFolderKey(name) === toKey),
    }
  }
  return {
    from: await folderWhere((name) => collectionFolderKey(name) === fromKey && name !== toName),
    to: await folderWhere((name) => name === toName),
  }
}

/** The collection id a damaged journal still names, when its JSON can be read at all. */
function namedCollection(text: string): string | null {
  try {
    const value: unknown = JSON.parse(text)
    if (typeof value !== 'object' || value === null || !('collection' in value)) return null
    return typeof value.collection === 'string' && value.collection !== '' ? value.collection : null
  } catch {
    return null
  }
}

/** What a library-journal.json left after a recovery means, and what the owner can do about it. */
export interface LibraryJournalProblem {
  /** The collection it concerns; null when the journal is too damaged to say. */
  readonly collectionId: string | null
  /** Absolute path of library-journal.json. */
  readonly file: string
  /** The journal is still open (the folder may be at either name). */
  readonly open: boolean
  /** What happened and what to do, in one sentence; it names the file. */
  readonly problem: string
}

const STAYS_REFUSED = 'renames of collections are refused until then (create and duplicate still work)'

/**
 * Why a library-journal.json is still there, read only (no lock, nothing written): null when there
 * is none, or when the next opening of the library files it without help (a closed journal whose
 * folder exists). Otherwise the problem the listing shows on its collection, the engine on the
 * library, and the reason a rename is refused: the journal is never deleted by Cubefolio (I-5), so
 * a person decides, and the sentence says how.
 */
export async function libraryJournalProblem(libraryRoot: string): Promise<LibraryJournalProblem | null> {
  const root = path.resolve(libraryRoot)
  const file = journalFile(root)
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return null
    return {
      collectionId: null,
      file,
      open: true,
      problem:
        `${file} cannot be read (${message(error)}): ${STAYS_REFUSED}. Check that the library folder can be read, ` +
        'then open the library again',
    }
  }
  let journal: LibraryJournal
  try {
    const value: unknown = JSON.parse(text)
    checkFormatHeader(value, 'libraryJournal')
    journal = LibraryJournalSchema.parse(value)
  } catch (error) {
    return {
      collectionId: namedCollection(text),
      file,
      open: true,
      problem:
        `${file}, the journal of a collection folder rename, is damaged (${message(error)}) and Cubefolio does not ` +
        `delete it: ${STAYS_REFUSED}. Check that library.json lists each collection at a folder that exists in ` +
        `${COLLECTIONS_DIR}/, then move the file out of the library folder (keep it as a record)`,
    }
  }
  const facts = await folderFacts(root, journal)
  const move = `the rename of the folder ${journal.fromPath} to ${journal.toPath}`
  if (journal.state !== 'open') {
    const where = journal.state === 'committed' ? journal.toPath : journal.fromPath
    if (journal.state === 'committed' ? facts.to : facts.from) return null
    return {
      collectionId: journal.collection,
      file,
      open: false,
      problem:
        `${move} ended (${journal.state}) but ${where} no longer exists, so ${file} cannot be filed: ` +
        `${STAYS_REFUSED}. Put the collection's folder back as ${where}, or move the file out of the library ` +
        'folder (keep it as a record), then open the library again',
    }
  }
  if (facts.from && facts.to) {
    return {
      collectionId: journal.collection,
      file,
      open: true,
      problem:
        `${move} was cut and both folders exist, so it can be neither finished nor undone (${file} is kept): ` +
        `${STAYS_REFUSED}. Keep the folder that holds the collection, move the other one out of ` +
        `${COLLECTIONS_DIR}/, then open the library again`,
    }
  }
  if (!facts.from && !facts.to) {
    return {
      collectionId: journal.collection,
      file,
      open: true,
      problem:
        `${move} was cut and neither folder exists, so it can be neither finished nor undone (${file} is kept): ` +
        `${STAYS_REFUSED}. Put the collection's folder back as ${journal.fromPath} or ${journal.toPath}, then ` +
        'open the library again',
    }
  }
  return {
    collectionId: journal.collection,
    file,
    open: true,
    problem:
      `${move} is running or was cut (${file}): it is finished or undone when the library is next opened ` +
      'and no other window or command uses it',
  }
}

/** library.json with the collection at `collectionPath`; unchanged when it already is. */
async function listAt(root: string, lock: LibraryLock, collectionId: string, collectionPath: string): Promise<void> {
  const latest = await readLibraryManifest(root)
  const entry = latest.collections.find((collection) => collection.id === collectionId)
  if (entry === undefined) throw new LibraryError('not-found', `library.json no longer lists "${collectionId}"`, root)
  if (entry.path === collectionPath) return
  await replaceLibraryManifest(lock, {
    ...latest,
    collections: latest.collections.map((collection) =>
      collection.id === collectionId ? { ...collection, path: collectionPath } : collection,
    ),
  })
}

/** fs.rename of a whole folder, retried while Windows reports a file of it as in use. */
async function moveWithRetry(from: string, to: string, options: FolderRenameOptions): Promise<void> {
  const move = options.moveFolder ?? rename
  const delays = options.retryDelaysMs ?? FOLDER_MOVE_RETRY_DELAYS_MS
  for (let attempt = 0; ; attempt++) {
    try {
      await move(from, to)
      return
    } catch (error) {
      const pause = delays[attempt]
      if (!RETRY_CODES.has(errorCode(error) ?? '') || pause === undefined) throw error
      await sleep(pause)
    }
  }
}

function folderInUse(collectionPath: string, error: unknown): LibraryError {
  return new LibraryError(
    'folder-in-use',
    `the folder ${collectionPath} cannot be renamed: a window or program keeps one of its files open ` +
      `(an Explorer window, an antivirus scan, a terminal opened in it, an image viewer). Close it and try ` +
      'again; nothing was changed',
    collectionPath,
    { cause: error },
  )
}

export interface FolderRenameTarget {
  readonly root: string
  readonly libraryLock: LibraryLock
  /** The collection, opened for writing (its lock held, its own recovery done). */
  readonly dir: string
  readonly lock: CollectionLock
  /** collection.json before and after the rename. */
  readonly previous: CollectionManifest
  readonly next: CollectionManifest
  readonly fromPath: string
  readonly toPath: string
}

/**
 * Renames a collection whose folder moves, as one operation: the end state is the rename finished
 * (folder, library.json, collection.json, index header) or nothing changed, even when the process
 * stops at any moment (recoverLibrary then finishes or undoes it). Both locks are held by the
 * caller throughout. LibraryError `folder-in-use` when Windows keeps the folder open after the
 * retries: nothing was changed then.
 */
export async function renameCollectionFolder(
  target: FolderRenameTarget,
  options: FolderRenameOptions = {},
): Promise<CollectionRenamed> {
  try {
    return await moveAndName(target, options)
  } catch (error) {
    throw error instanceof FolderCrash ? error.cause : error
  }
}

async function moveAndName(target: FolderRenameTarget, options: FolderRenameOptions): Promise<CollectionRenamed> {
  const { root, libraryLock, lock, previous, next, fromPath, toPath } = target
  const now = options.now ?? (() => new Date())
  const fault = (point: LibraryFaultPoint) => {
    if (options.faults === undefined) return
    try {
      options.faults(point)
    } catch (error) {
      throw new FolderCrash(error)
    }
  }
  const fromDir = folderDir(root, fromPath)
  const toDir = folderDir(root, toPath)
  if (await hasOpenLibraryJournal(root)) {
    throw new LibraryError('journal-open', `${LIBRARY_JOURNAL_FILE} of ${root} is still open: open the library again`)
  }
  // On Windows a rename onto an existing (even empty) folder fails, elsewhere it replaces it: the
  // target must be absent, which the choice under the library lock already checked.
  const caseOnly = collectionFolderKey(fromPath) === collectionFolderKey(toPath)
  if (!caseOnly && (await fileExists(toDir))) {
    throw new LibraryError('name-taken', `${toPath} appeared in the meantime: choose another name`, toPath)
  }
  // Everything that can refuse the rename is checked before the folder moves, so that a refusal
  // never needs the move to be undone: library.json and the index of a newer minor (they would
  // lose fields), and a disk that cannot be written.
  assertLibraryWritable(await readLibraryManifest(root), root)
  const steps = await nameSteps(fromDir, next)
  const bytes = steps.reduce(
    (total, step) => total + (step.op === 'write' && 'data' in step ? Buffer.byteLength(step.data) : 0),
    0,
  )
  await assertDiskReady(fromDir, bytes + 64 * 1024, options.disk)

  const at = now()
  const journal: MutableJournal = {
    format: FILE_FORMATS.libraryJournal.format,
    formatVersion: FILE_FORMATS.libraryJournal.version,
    id: await freeJournalId(fromDir, at),
    operation: 'rename',
    collection: next.id,
    previousName: previous.name,
    name: next.name,
    fromPath,
    toPath,
    stage: 'prepared',
    state: 'open',
    createdAt: at.toISOString(),
    updatedAt: at.toISOString(),
    closedAt: null,
  }
  await writeJournal(root, journal, now)
  fault('after-journal')

  try {
    await moveWithRetry(fromDir, toDir, options)
  } catch (error) {
    const facts = await folderFacts(root, journal)
    if (!(facts.from && !facts.to)) throw error // the disk is not as before: the journal stays for the recovery
    await closeJournal(root, journal, 'rolled-back', now)
    await fileJournal(root, journal.id, fromDir)
    if (RETRY_CODES.has(errorCode(error) ?? '')) throw folderInUse(fromPath, error)
    throw explainWriteError(error, fromDir)
  }
  moveCollectionLock(lock, toDir)
  fault('after-move')
  await advance(root, journal, 'moved', now)

  try {
    await listAt(root, libraryLock, next.id, toPath)
    fault('after-list')
    await advance(root, journal, 'listed', now)
    await runNameStep(toDir, lock, steps, options)
    fault('after-name')
  } catch (error) {
    if (error instanceof FolderCrash) throw error
    await undoMove(target, journal, error, options)
  }
  await advance(root, journal, 'named', now)
  await closeJournal(root, journal, 'committed', now)
  fault('after-commit')
  await fileJournal(root, journal.id, toDir)
  return { manifest: next, path: toPath, previousPath: fromPath }
}

/** The name step failed after the move: library.json and the folder go back, the journal is rolled back. */
async function undoMove(
  target: FolderRenameTarget,
  journal: MutableJournal,
  cause: unknown,
  options: FolderRenameOptions,
): Promise<never> {
  const { root, libraryLock, lock, fromPath } = target
  const now = options.now ?? (() => new Date())
  const fromDir = folderDir(root, fromPath)
  try {
    await listAt(root, libraryLock, journal.collection, fromPath)
    await moveWithRetry(folderDir(root, journal.toPath), fromDir, options)
    moveCollectionLock(lock, fromDir)
    await closeJournal(root, journal, 'rolled-back', now)
    await fileJournal(root, journal.id, fromDir)
  } catch (undoError) {
    throw new LibraryError(
      'recovery-failed',
      `the rename of ${fromPath} to ${journal.toPath} failed (${message(cause)}) and could not be undone ` +
        `(${message(undoError)}): ${LIBRARY_JOURNAL_FILE} stays open and the rename is finished or undone ` +
        'when the library is next opened',
      root,
      { cause },
    )
  }
  if (cause instanceof LibraryError) throw cause
  throw explainWriteError(cause, root)
}

// ---------------------------------------------------------------------------------------------
// Recovery

export interface LibraryRecoveryResult {
  /**
   * none: no library journal. finished: a cut rename was completed. rolled-back: it was undone (the
   * folder had not moved). skipped-locked: another live process holds the library or the
   * collection, nothing done. failed: neither finishable nor undoable from what the disk shows
   * (or the journal is unreadable): nothing written, the journal stays, the library still opens and
   * the collection concerned shows a problem.
   */
  readonly action: 'none' | 'finished' | 'rolled-back' | 'skipped-locked' | 'failed'
  readonly journalId: string | null
  readonly collectionId: string | null
  readonly reason: string | null
}

export interface LibraryRecoveryOptions {
  readonly now?: () => Date
  readonly disk?: DiskEnvironment
  readonly onWarning?: (message: string) => void
}

const NOTHING: LibraryRecoveryResult = { action: 'none', journalId: null, collectionId: null, reason: null }

/**
 * Finishes or undoes a folder rename that was cut (library-journal.json present), under the library
 * lock; does nothing when another live process holds it (`skipped-locked`). openLibrary runs it
 * first. Never throws for the state of the library: see LibraryRecoveryResult.
 */
export async function recoverLibrary(
  libraryRoot: string,
  options: LibraryRecoveryOptions = {},
): Promise<LibraryRecoveryResult> {
  const root = path.resolve(libraryRoot)
  if (!(await hasOpenLibraryJournal(root))) return NOTHING
  let lock: LibraryLock
  try {
    lock = await acquireLibraryLock(root, options.onWarning === undefined ? {} : { onWarning: options.onWarning })
  } catch (error) {
    const journal = await readOpenLibraryJournal(root)
    const action = error instanceof LibraryError && error.code === 'locked' ? 'skipped-locked' : 'failed'
    return { action, journalId: journal?.id ?? null, collectionId: journal?.collection ?? null, reason: message(error) }
  }
  try {
    return await recoverLibraryUnderLock(root, lock, options)
  } finally {
    await lock.release()
  }
}

/** recoverLibrary for a caller that already holds the library lock (rename, create, duplicate). */
export async function recoverLibraryUnderLock(
  libraryRoot: string,
  libraryLock: LibraryLock,
  options: LibraryRecoveryOptions = {},
): Promise<LibraryRecoveryResult> {
  const root = path.resolve(libraryRoot)
  let read: LibraryJournal | null
  try {
    read = await readJournal(root)
  } catch (error) {
    const described = await libraryJournalProblem(root)
    return {
      action: 'failed',
      journalId: null,
      collectionId: described?.collectionId ?? null,
      reason: described?.problem ?? `${LIBRARY_JOURNAL_FILE} cannot be read (${message(error)}): nothing was changed`,
    }
  }
  if (read === null) return NOTHING
  const journal: MutableJournal = { ...read }
  const result = (action: LibraryRecoveryResult['action'], reason: string | null): LibraryRecoveryResult => ({
    action,
    journalId: journal.id,
    collectionId: journal.collection,
    reason,
  })
  const now = options.now ?? (() => new Date())
  try {
    const facts = await folderFacts(root, journal)
    if (journal.state !== 'open') {
      // Closed but not filed yet: file it where the folder now is.
      const where = journal.state === 'committed' ? journal.toPath : journal.fromPath
      if (!(journal.state === 'committed' ? facts.to : facts.from)) {
        const described = await libraryJournalProblem(root)
        return result('failed', described?.problem ?? `the journal is ${journal.state} but ${where} does not exist`)
      }
      await fileJournal(root, journal.id, folderDir(root, where))
      return result(journal.state === 'committed' ? 'finished' : 'rolled-back', null)
    }
    if (facts.from && !facts.to) return await rollBackRename(root, libraryLock, journal, now, options, result)
    if (!facts.from && facts.to) return await finishRename(root, libraryLock, journal, now, options, result)
    const both = facts.from && facts.to
    const described = await libraryJournalProblem(root)
    return result(
      'failed',
      described?.problem ??
        `${both ? 'both' : 'neither'} ${journal.fromPath} and ${journal.toPath} exist${both ? '' : 's'}: the rename ` +
          `can be neither finished nor undone from what the disk shows; ${LIBRARY_JOURNAL_FILE} is kept for a person to look at`,
    )
  } catch (error) {
    return result('failed', message(error))
  }
}

/**
 * Run under the library lock before library.json changes (create, duplicate, rename): a cut folder
 * rename is finished or undone first. Throws LibraryError `journal-open` when `required` and
 * library-journal.json is still there after it: a second rename cannot start (there is one journal
 * file, and overwriting it would lose the record of the first). Blocking is the safe choice (I-5):
 * the file is never deleted by Cubefolio; the error names it and says what the owner can do.
 */
export async function settleLibraryJournal(
  libraryRoot: string,
  libraryLock: LibraryLock,
  options: LibraryRecoveryOptions & { readonly required?: boolean } = {},
): Promise<LibraryRecoveryResult> {
  const recovery = await recoverLibraryUnderLock(libraryRoot, libraryLock, options)
  if (options.required === true && (await hasOpenLibraryJournal(libraryRoot))) {
    const file = journalFile(path.resolve(libraryRoot))
    const described = await libraryJournalProblem(libraryRoot)
    const why =
      recovery.action === 'skipped-locked'
        ? `${recovery.reason ?? 'another process holds the library or the collection'}: close the other windows ` +
          'or commands that use the library, then try again'
        : (described?.problem ?? recovery.reason ?? `${file} is still there`)
    throw new LibraryError(
      'journal-open',
      `a collection cannot be renamed while ${LIBRARY_JOURNAL_FILE} is there: ${why}`,
      file,
    )
  }
  return recovery
}

type Result = (action: LibraryRecoveryResult['action'], reason: string | null) => LibraryRecoveryResult

async function lockOrNull(dir: string, options: LibraryRecoveryOptions): Promise<CollectionLock | null> {
  try {
    return await acquireCollectionLock(dir, options.onWarning === undefined ? {} : { onWarning: options.onWarning })
  } catch (error) {
    if (error instanceof LibraryError && error.code === 'locked') return null
    throw error
  }
}

/** The folder never moved: library.json lists the old folder again, the journal is rolled back. */
async function rollBackRename(
  root: string,
  libraryLock: LibraryLock,
  journal: MutableJournal,
  now: () => Date,
  options: LibraryRecoveryOptions,
  result: Result,
): Promise<LibraryRecoveryResult> {
  const fromDir = folderDir(root, journal.fromPath)
  const lock = await lockOrNull(fromDir, options)
  if (lock === null) return result('skipped-locked', `another process holds the collection "${journal.collection}"`)
  try {
    await listAt(root, libraryLock, journal.collection, journal.fromPath)
    await closeJournal(root, journal, 'rolled-back', now)
    await fileJournal(root, journal.id, fromDir)
    return result('rolled-back', `the folder ${journal.fromPath} had not moved yet`)
  } finally {
    await lock.release()
  }
}

/** The folder moved: library.json, then the name, then the commit. */
async function finishRename(
  root: string,
  libraryLock: LibraryLock,
  journal: MutableJournal,
  now: () => Date,
  options: LibraryRecoveryOptions,
  result: Result,
): Promise<LibraryRecoveryResult> {
  const toDir = folderDir(root, journal.toPath)
  const lock = await lockOrNull(toDir, options)
  if (lock === null) return result('skipped-locked', `another process holds the collection "${journal.collection}"`)
  try {
    await recoverCollection({ dir: toDir, lock }, options.now === undefined ? {} : { now: options.now })
    if (journal.stage === 'prepared') await advance(root, journal, 'moved', now)
    await listAt(root, libraryLock, journal.collection, journal.toPath)
    if (journal.stage === 'moved') await advance(root, journal, 'listed', now)
    const current = await readCollectionManifestFile(toDir)
    if (current === null) throw new LibraryError('not-found', `${journal.toPath} has no ${COLLECTION_MANIFEST_FILE}`)
    if (current.manifest.name !== journal.name) {
      const next = CollectionManifestSchema.parse({ ...current.manifest, name: journal.name })
      await runNameStep(toDir, lock, await nameSteps(toDir, next), options)
    }
    if (journal.stage === 'listed') await advance(root, journal, 'named', now)
    await closeJournal(root, journal, 'committed', now)
    await fileJournal(root, journal.id, toDir)
    return result('finished', null)
  } finally {
    await lock.release()
  }
}
