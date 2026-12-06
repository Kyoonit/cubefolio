// Transactions on a collection folder (decision D-12, docs/ASSET_FORMAT.md A.1 and A.6). With
// staging.ts, the only module that writes into a library (wave 06, section 7). The model is described in README.md, next to this file.
//
//   prepare   read-only checks (paths, frozen, archive conflicts, disk), then the contents to write
//             are placed under TEMP/<journal id>/ and flushed, each with its SHA-256
//   journal   METADATA/journal.json written and flushed before the first step
//   run       mkdir, copy (refuses to overwrite a different file), move, write (rename of a flushed
//             file): nothing is ever deleted from LIBRARY/ or ARCHIVE/
//   close     journal committed (or rolled back), moved to METADATA/journals/<id>.json
//
// Every step is idempotent and checked by SHA-256, so an open journal is replayed from its first
// step; when a source is missing or damaged, every step is undone in reverse order from what the
// disk shows (the replaced files were copied first, into ARCHIVE/ or under TEMP/).
import { createHash, randomBytes } from 'node:crypto'
import { constants as fsConstants } from 'node:fs'
import {
  access,
  copyFile,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  rmdir,
  stat,
  statfs,
} from 'node:fs/promises'
import path from 'node:path'
import {
  ARCHIVE_DIR,
  checkFormatHeader,
  closedJournalPath,
  COLLECTION_LOCK_PATH,
  COLLECTION_MANIFEST_FILE,
  CollectionIdSchema,
  type CollectionManifest,
  CollectionManifestSchema,
  FILE_FORMATS,
  HistorySchema,
  isNewerMinor,
  isSafeRelativePath,
  type Journal,
  JOURNAL_PATH,
  type JournalOperation,
  JournalSchema,
  type JournalStep,
  JOURNALS_DIR,
  LIBRARY_DIR,
  LIBRARY_LOCK_FILE,
  LIBRARY_MANIFEST_FILE,
  type LibraryManifest,
  LibraryManifestSchema,
  METADATA_DIR,
  metadataFilePath,
  operationId,
  REPORTS_DIR,
  TEMP_DIR,
} from '@mas/contracts'
import { atomicWriteFile, errorCode } from '../platform/atomicWrite.ts'
import { acquireLock, type FileLock, LockHeldError } from '../platform/lock.ts'
import { safeJoin } from '../platform/safePath.ts'

// ---------------------------------------------------------------------------------------------
// Errors

export const LIBRARY_ERROR_CODES = [
  'frozen',
  'locked',
  'disk-unavailable',
  'read-only',
  'disk-full',
  'archive-conflict',
  'journal-open',
  'recovery-failed',
  'invalid-step',
  'source-missing',
  'source-changed',
  'not-a-library',
  'already-exists',
  'not-found',
  'newer-format',
  'invalid-manifest',
  'not-confirmed',
  'write-failed',
  /** The folder a name gives is used by another collection or folder of collections/ (D-139). */
  'name-taken',
  /** Windows keeps a file of the collection folder open, so the folder cannot be moved (D-139). */
  'folder-in-use',
  /** Windows did not send the folder of a deleted collection to the Recycle Bin: nothing changed (D-243). */
  'not-recycled',
  /** The folder of a deleted collection is in the Recycle Bin but library.json still lists it (D-243). */
  'delete-incomplete',
] as const
export type LibraryErrorCode = (typeof LIBRARY_ERROR_CODES)[number]

/** Every refusal of the library: a code for the program, a message for the person. */
export class LibraryError extends Error {
  readonly code: LibraryErrorCode
  /** The file or folder concerned, when there is one. */
  readonly path: string | null

  constructor(code: LibraryErrorCode, message: string, filePath: string | null = null, options?: ErrorOptions) {
    super(message, options)
    this.name = 'LibraryError'
    this.code = code
    this.path = filePath
  }
}

/** A frozen collection (A.5) refuses every change: images, index, collection.json, staging, archive, metadata. */
export class FrozenCollectionError extends LibraryError {
  readonly collectionId: string

  constructor(manifest: Pick<CollectionManifest, 'id' | 'kind' | 'revision'>, attempted: string) {
    const why =
      manifest.kind === 'historical'
        ? `it is a historical collection, frozen after its first integration (revision ${manifest.revision}) so that it stays the faithful record of its version`
        : `it was frozen by choice (revision ${manifest.revision})`
    super(
      'frozen',
      `cannot ${attempted}: the collection "${manifest.id}" is frozen, ${why}. Its images, index, archive, ` +
        'staging area, collection.json and metadata can no longer change; it can only be read and verified. ' +
        'To render this version again, create a new collection.',
    )
    this.name = 'FrozenCollectionError'
    this.collectionId = manifest.id
  }
}

/** Throws a FrozenCollectionError when the collection is frozen. */
export function assertNotFrozen(manifest: CollectionManifest, attempted: string): void {
  if (manifest.frozen) throw new FrozenCollectionError(manifest, attempted)
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

// ---------------------------------------------------------------------------------------------
// Small file helpers (all paths absolute here)

const RETRY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY'])
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** fs.rename, retried while Windows reports the file as in use (antivirus, indexer). */
async function renameRetry(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await rename(from, to)
      return
    } catch (error) {
      if (!RETRY_CODES.has(errorCode(error) ?? '') || attempt >= 10) throw error
      await sleep(20 * attempt)
    }
  }
}

/** SHA-256 of a file, null when it does not exist. */
export async function sha256OfFile(file: string): Promise<string | null> {
  let bytes: Buffer
  try {
    bytes = await readFile(file)
  } catch (error) {
    const code = errorCode(error)
    if (code === 'ENOENT' || code === 'ENOTDIR') return null
    if (code === 'EISDIR') throw new LibraryError('invalid-step', `${file} is a folder where a file was expected`, file)
    throw error
  }
  return createHash('sha256').update(bytes).digest('hex')
}

async function sizeOf(file: string): Promise<number | null> {
  try {
    const info = await stat(file)
    if (info.isDirectory())
      throw new LibraryError('invalid-step', `${file} is a folder where a file was expected`, file)
    return info.size
  } catch (error) {
    const code = errorCode(error)
    if (code === 'ENOENT' || code === 'ENOTDIR') return null
    throw error
  }
}

async function isDirectory(dir: string): Promise<boolean> {
  try {
    return (await stat(dir)).isDirectory()
  } catch (error) {
    const code = errorCode(error)
    if (code === 'ENOENT' || code === 'ENOTDIR') return false
    throw error
  }
}

/** Creates `file` (it must not exist), writes `data`, flushes it to the disk. */
async function writeDurable(file: string, data: string | Uint8Array): Promise<void> {
  const handle = await open(file, 'wx')
  try {
    await handle.writeFile(data)
    await handle.sync()
  } finally {
    await handle.close()
  }
}

async function syncFile(file: string): Promise<void> {
  const handle = await open(file, 'r+')
  try {
    await handle.sync()
  } finally {
    await handle.close()
  }
}

/** Copies `from` to a new file `to` (never a link: a real copy), flushed. */
async function copyDurable(from: string, to: string): Promise<void> {
  await rm(to, { force: true }) // a leftover of an interrupted attempt, under TEMP/ only
  await copyFile(from, to, fsConstants.COPYFILE_EXCL)
  await syncFile(to)
}

const lower = (relative: string) => relative.toLowerCase()

/** True when `relative` is `dir` or inside it, regardless of case (NTFS ignores it). */
function isUnder(relative: string, dir: string): boolean {
  const a = lower(relative)
  const b = lower(dir)
  return a === b || a.startsWith(`${b}/`)
}

function abs(dir: string, relative: string): string {
  return safeJoin(dir, ...relative.split('/'))
}

/**
 * Refuses a path of the collection that goes through a link (symbolic link, junction): a write
 * through it could land in LIBRARY/ or outside the library. Checks every existing component.
 */
export async function assertNoLink(
  dir: string,
  relative: string,
  checked: Map<string, boolean> = new Map(),
): Promise<void> {
  const segments = relative.split('/')
  for (let count = 1; count <= segments.length; count++) {
    const prefix = segments.slice(0, count).join('/')
    const key = lower(prefix)
    let isLink = checked.get(key)
    if (isLink === undefined) {
      try {
        isLink = (await lstat(abs(dir, prefix))).isSymbolicLink()
      } catch (error) {
        const code = errorCode(error)
        if (code === 'ENOENT' || code === 'ENOTDIR') return
        throw error
      }
      checked.set(key, isLink)
    }
    if (isLink)
      throw new LibraryError(
        'invalid-step',
        `${prefix} is a link (or a junction): a collection holds none`,
        abs(dir, prefix),
      )
  }
}

function parentOf(relative: string): string | null {
  const index = relative.lastIndexOf('/')
  return index < 0 ? null : relative.slice(0, index)
}

// ---------------------------------------------------------------------------------------------
// Disk checks: an explicit error before anything is written (wave 06, section 8)

export interface DiskSpace {
  readonly bavail: number | bigint
  readonly bsize: number | bigint
}

/** What the disk checks call; tests replace it to simulate a read-only folder or a full disk. */
export interface DiskEnvironment {
  readonly access?: (file: string, mode: number) => Promise<void>
  readonly statfs?: (file: string) => Promise<DiskSpace>
}

/** Room kept free beyond the bytes a transaction writes. */
export const DISK_MARGIN_BYTES = 8 * 1024 * 1024

const UNAVAILABLE_CODES = new Set(['ENOENT', 'ENOTDIR', 'EIO', 'ENXIO', 'ENODEV', 'EHOSTDOWN', 'ENETUNREACH'])
const READ_ONLY_CODES = new Set(['EACCES', 'EPERM', 'EROFS'])

const megabytes = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`

/** Maps an error of the first write to the refusal it means. */
function explainWriteError(error: unknown, dir: string): unknown {
  const code = errorCode(error) ?? ''
  if (code === 'ENOSPC') return new LibraryError('disk-full', `the disk of ${dir} is full`, dir, { cause: error })
  if (READ_ONLY_CODES.has(code)) {
    return new LibraryError('read-only', `${dir} cannot be written (${code}): read-only folder or disk`, dir, {
      cause: error,
    })
  }
  if (UNAVAILABLE_CODES.has(code)) {
    return new LibraryError(
      'disk-unavailable',
      `${dir} cannot be reached (${code}): disk removed or disconnected?`,
      dir,
      {
        cause: error,
      },
    )
  }
  return error
}

/**
 * Refuses, before any write, a folder that cannot be reached (disk removed), cannot be written
 * (read-only) or sits on a disk without `bytesNeeded` plus DISK_MARGIN_BYTES free.
 */
export async function assertDiskReady(
  dir: string,
  bytesNeeded: number,
  environment: DiskEnvironment = {},
): Promise<void> {
  try {
    if (!(await stat(dir)).isDirectory()) {
      throw new LibraryError('disk-unavailable', `${dir} is not a folder`, dir)
    }
  } catch (error) {
    if (error instanceof LibraryError) throw error
    const code = errorCode(error) ?? 'unknown error'
    throw new LibraryError(
      'disk-unavailable',
      `${dir} cannot be reached (${code}): the disk may have been removed or disconnected, or the folder moved`,
      dir,
      { cause: error },
    )
  }
  try {
    await (environment.access ?? access)(dir, fsConstants.W_OK)
  } catch (error) {
    const code = errorCode(error) ?? 'unknown error'
    throw new LibraryError(
      'read-only',
      `${dir} cannot be written (${code}): the folder or the disk is read-only`,
      dir,
      {
        cause: error,
      },
    )
  }
  let space: DiskSpace
  try {
    space = await (environment.statfs ?? statfs)(dir)
  } catch (error) {
    const code = errorCode(error) ?? 'unknown error'
    throw new LibraryError('disk-unavailable', `the free space of ${dir} cannot be read (${code})`, dir, {
      cause: error,
    })
  }
  const free = Number(space.bavail) * Number(space.bsize)
  const needed = bytesNeeded + DISK_MARGIN_BYTES
  if (free < needed) {
    throw new LibraryError(
      'disk-full',
      `not enough room on the disk of ${dir}: ${megabytes(needed)} needed (${megabytes(bytesNeeded)} to write plus a margin), ${megabytes(free)} free`,
      dir,
    )
  }
}

// ---------------------------------------------------------------------------------------------
// Locks: one process per collection (collection.lock), one writer of library.json (library.lock)

export interface CollectionLock {
  readonly dir: string
  readonly held: boolean
  release(): Promise<void>
}

export interface LibraryLock {
  readonly root: string
  readonly held: boolean
  release(): Promise<void>
}

class HeldLock {
  #dir: string
  #file: FileLock
  #held = true

  constructor(dir: string, file: FileLock) {
    this.#dir = dir
    this.#file = file
  }

  get dir(): string {
    return this.#dir
  }

  get root(): string {
    return this.#dir
  }

  get held(): boolean {
    return this.#held
  }

  async release(): Promise<void> {
    this.#held = false
    await this.#file.release()
  }

  /** The folder was moved with the lock file inside it: the lock now belongs to `dir`. */
  moveTo(dir: string, lockFile: string): void {
    this.#dir = dir
    this.#file.moveTo(lockFile)
  }
}

export interface LockOptions {
  readonly onWarning?: (message: string) => void
}

function lockedError(what: string, error: LockHeldError): LibraryError {
  const who =
    error.holderPid === null
      ? 'an unknown process'
      : `process ${error.holderPid} on ${error.holderHost ?? 'an unknown machine'}`
  return new LibraryError(
    'locked',
    `${what} is already open for writing by ${who}. Close the other window or command, then try again. (${error.message})`,
    error.lockPath,
    { cause: error },
  )
}

/**
 * Takes METADATA/collection.lock of a collection. A second process is refused with a
 * LibraryError `locked` that names the holder; a lock left by a dead process is taken over.
 */
export async function acquireCollectionLock(collectionDir: string, options: LockOptions = {}): Promise<CollectionLock> {
  const dir = path.resolve(collectionDir)
  if (!(await isDirectory(dir))) {
    throw new LibraryError('disk-unavailable', `the collection folder ${dir} cannot be reached`, dir)
  }
  try {
    await mkdir(path.join(dir, METADATA_DIR), { recursive: true })
  } catch (error) {
    throw explainWriteError(error, dir)
  }
  try {
    const lockOptions = options.onWarning === undefined ? {} : { onWarning: options.onWarning }
    return new HeldLock(dir, await acquireLock(abs(dir, COLLECTION_LOCK_PATH), lockOptions))
  } catch (error) {
    if (error instanceof LockHeldError) throw lockedError(`the collection "${path.basename(dir)}"`, error)
    throw explainWriteError(error, dir)
  }
}

/**
 * The collection folder was renamed while this process held its lock (D-139): collection.lock
 * moved with it, so the lock now belongs to `collectionDir`, and its release (and the cleanup at
 * process exit) removes the file at its new place. Moves nothing on the disk.
 */
export function moveCollectionLock(lock: CollectionLock, collectionDir: string): void {
  if (!(lock instanceof HeldLock) || !lock.held) {
    throw new LibraryError('locked', `the lock of ${lock.dir} is not held by this process`, lock.dir)
  }
  const dir = path.resolve(collectionDir)
  lock.moveTo(dir, abs(dir, COLLECTION_LOCK_PATH))
}

/** Takes library.lock at the root of a library, held while library.json changes. */
export async function acquireLibraryLock(libraryRoot: string, options: LockOptions = {}): Promise<LibraryLock> {
  const root = path.resolve(libraryRoot)
  try {
    const lockOptions = options.onWarning === undefined ? {} : { onWarning: options.onWarning }
    return new HeldLock(root, await acquireLock(path.join(root, LIBRARY_LOCK_FILE), lockOptions))
  } catch (error) {
    if (error instanceof LockHeldError) throw lockedError(`the library ${root}`, error)
    throw explainWriteError(error, root)
  }
}

/** What a write needs: the collection folder and the lock of this process on it (null: opened read-only). */
export interface CollectionWriteTarget {
  readonly dir: string
  readonly lock: CollectionLock | null
}

/** The lock of `target`, checked: held, and on this very folder. */
export function requireWriteLock(target: CollectionWriteTarget): CollectionLock {
  const dir = path.resolve(target.dir)
  if (target.lock === null) {
    throw new LibraryError(
      'locked',
      `the collection "${path.basename(dir)}" was opened read-only: open it for writing first`,
      dir,
    )
  }
  if (!target.lock.held) throw new LibraryError('locked', `the lock of "${path.basename(dir)}" was released`, dir)
  if (path.resolve(target.lock.dir).toLowerCase() !== dir.toLowerCase()) {
    throw new LibraryError('locked', `the lock given is the one of ${target.lock.dir}, not of ${dir}`, dir)
  }
  return target.lock
}

// ---------------------------------------------------------------------------------------------
// Library level: library.json and the collection folders (no journal: one file, replaced atomically)

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`

/** Creates the root folder of a new library and its collections/ folder. */
export async function createLibraryFolders(libraryRoot: string, environment: DiskEnvironment = {}): Promise<void> {
  const root = path.resolve(libraryRoot)
  let existing = root
  while (!(await isDirectory(existing))) {
    const parent = path.dirname(existing)
    if (parent === existing) break
    existing = parent
  }
  await assertDiskReady(existing, 64 * 1024, environment)
  try {
    await mkdir(path.join(root, 'collections'), { recursive: true })
  } catch (error) {
    throw explainWriteError(error, root)
  }
}

/**
 * Refuses a library.json of a newer minor than this version writes (LibraryError `newer-format`):
 * it was read without the fields this version does not know, and rewriting it would lose them and
 * its version mark. Reading it stays possible.
 */
export function assertLibraryWritable(manifest: Pick<LibraryManifest, 'formatVersion'>, root: string): void {
  if (!isNewerMinor(manifest.formatVersion, 'library')) return
  throw new LibraryError(
    'newer-format',
    `${LIBRARY_MANIFEST_FILE} of ${root} has the format ${manifest.formatVersion}, newer than the ` +
      `${FILE_FORMATS.library.version} this version writes: it can be read but not changed without losing fields. ` +
      'Update Cubefolio to change this library',
    root,
  )
}

/**
 * Replaces library.json atomically, under the library lock. Always written in the format this
 * version writes (1.1 since D-139): a 1.0 library becomes 1.1 at its first change; one of a newer
 * minor is refused (assertLibraryWritable).
 */
export async function replaceLibraryManifest(lock: LibraryLock, manifest: LibraryManifest): Promise<void> {
  if (!lock.held) throw new LibraryError('locked', `the lock of the library ${lock.root} was released`, lock.root)
  assertLibraryWritable(manifest, lock.root)
  const valid = LibraryManifestSchema.parse({ ...manifest, formatVersion: FILE_FORMATS.library.version })
  const target = path.join(lock.root, LIBRARY_MANIFEST_FILE)
  try {
    await atomicWriteFile(target, json(valid))
  } catch (error) {
    throw explainWriteError(error, lock.root)
  }
}

/**
 * Creates the folder of a new collection (it must not exist) with METADATA/ and TEMP/, under the
 * library lock. Its content is then written by a `create` or `duplicate` transaction.
 */
export async function createCollectionFolder(
  lock: LibraryLock,
  collectionDir: string,
  environment: DiskEnvironment = {},
): Promise<void> {
  if (!lock.held) throw new LibraryError('locked', `the lock of the library ${lock.root} was released`, lock.root)
  const dir = path.resolve(collectionDir)
  await assertDiskReady(path.dirname(dir), 64 * 1024, environment)
  try {
    await mkdir(dir)
  } catch (error) {
    if (errorCode(error) === 'EEXIST') {
      throw new LibraryError(
        'already-exists',
        `the folder ${dir} already exists: a collection never shares its folder`,
        dir,
      )
    }
    throw explainWriteError(error, dir)
  }
  await mkdir(path.join(dir, METADATA_DIR))
  await mkdir(path.join(dir, TEMP_DIR))
}

// ---------------------------------------------------------------------------------------------
// The transaction

/**
 * One step asked by the caller, paths relative to the collection folder. mkdir: a folder (parents
 * are added by the transaction anyway). copy: `from` to a new file `to`, refused if `to` holds
 * something else (an image into ARCHIVE/). move: a staged image into LIBRARY/. write: `to`
 * replaced atomically by `data`, or by a copy of the file `copyOf` (an absolute path, read only).
 */
export type TransactionStep =
  | { readonly op: 'mkdir'; readonly to: string }
  | { readonly op: 'copy'; readonly from: string; readonly to: string }
  | { readonly op: 'move'; readonly from: string; readonly to: string }
  | { readonly op: 'write'; readonly to: string; readonly data: string | Uint8Array }
  | { readonly op: 'write'; readonly to: string; readonly copyOf: string }

export interface TransactionSpec {
  readonly operation: JournalOperation
  readonly steps: readonly TransactionStep[]
  /** Revision after the commit: the current one (default) or the next (an integration). */
  readonly toRevision?: number
  /** Version that names the journal, as in `20261201-104207-integration-26.3`. */
  readonly minecraftVersion?: string | null
}

/**
 * Where a fault can be injected (tests). before-journal: contents prepared under TEMP/, no journal
 * yet. after-journal: journal written, no step run. before / after: around each step.
 * before-rename: a copy or a write is flushed under TEMP/, its rename not done. before-commit:
 * every step done, journal still open. after-commit: journal committed, not yet moved to journals/.
 */
export type FaultPhase =
  'before-journal' | 'after-journal' | 'before' | 'before-rename' | 'after' | 'before-commit' | 'after-commit'

export interface FaultPoint {
  readonly phase: FaultPhase
  readonly seq: number | null
  readonly op: JournalStep | null
  readonly to: string | null
}

/** Called at each fault point; throwing simulates a crash: nothing more is written, nothing undone. */
export type FaultInjector = (point: FaultPoint) => void

export interface TransactionOptions {
  readonly now?: () => Date
  readonly faults?: FaultInjector
  /**
   * Provisional decision (wave 06, README.md): the verification of a frozen collection may add its
   * report under REPORTS/ and one line to METADATA/history.json, nothing else. Without this
   * option, a frozen collection refuses every transaction.
   */
  readonly frozenAllowance?: 'verification-report'
  readonly disk?: DiskEnvironment
  /** The lock, when `target` is a folder and the caller already holds it. */
  readonly lock?: CollectionLock
}

export interface TransactionResult {
  readonly journalId: string
  /** METADATA/journals/<id>.json, relative to the collection folder. */
  readonly closedJournal: string
  readonly fromRevision: number
  readonly toRevision: number
  /** Steps of the journal, the mkdir and the backups the transaction added included. */
  readonly steps: number
  /** Steps asked that had nothing to do: an image already archived, a file already identical. */
  readonly skipped: number
  /** Bytes prepared under TEMP/ and copied. */
  readonly bytesWritten: number
}

export type RecoveryAction = 'none' | 'closed' | 'replayed' | 'rolled-back'

export interface RecoveryResult {
  /** none: no journal; closed: a closed journal filed; replayed: finished; rolled-back: undone. */
  readonly action: RecoveryAction
  readonly journalId: string | null
  /** Why a replay was impossible (rolled-back). */
  readonly reason: string | null
}

export interface RecoveryOptions {
  readonly lock?: CollectionLock
  readonly faults?: FaultInjector
  readonly now?: () => Date
}

/** A fault injected by a test: it propagates untouched, as a process that dies. */
class CrashSignal extends Error {
  constructor(cause: unknown) {
    super('injected fault', { cause })
  }
}

/** A step that cannot be run from what the disk shows: replay impossible, roll back. */
class StepImpossible extends Error {
  readonly code: 'source-missing' | 'source-changed' | 'archive-conflict'
  constructor(code: 'source-missing' | 'source-changed' | 'archive-conflict', text: string) {
    super(text)
    this.code = code
  }
}

type Entry = { -readonly [K in keyof Journal['operations'][number]]: Journal['operations'][number][K] }
type MutableJournal = Omit<Journal, 'operations' | 'state' | 'updatedAt' | 'closedAt'> & {
  state: Journal['state']
  updatedAt: string
  closedAt: string | null
  operations: Entry[]
}

interface Context {
  readonly dir: string
  readonly journal: MutableJournal
  readonly tempDir: string
  readonly now: () => Date
  readonly fault: (point: FaultPoint) => void
  /** Recovery: a backup under TEMP/ that cannot be made again is only needed if an undo follows. */
  readonly replaying: boolean
  writes: number
}

const JOURNAL_PERSIST_EVERY = 64
const NOT_CALLER_PATHS = [TEMP_DIR, `${METADATA_DIR}/${JOURNALS_DIR}`]
const TOP_LEVEL = new Set(['library', 'archive', 'reports', 'metadata', 'new', 'updated'])

function isoNow(now: () => Date): string {
  return now().toISOString()
}

function makeFault(faults: FaultInjector | undefined): (point: FaultPoint) => void {
  return (point) => {
    if (faults === undefined) return
    try {
      faults(point)
    } catch (error) {
      throw new CrashSignal(error)
    }
  }
}

function tempOf(journalId: string, name: string): string {
  return `${TEMP_DIR}/${journalId}/${name}`
}

async function persistJournal(ctx: Context): Promise<void> {
  ctx.journal.updatedAt = isoNow(ctx.now)
  ctx.writes += 1
  const temp = path.join(ctx.tempDir, `journal-${ctx.writes}.tmp`)
  await rm(temp, { force: true })
  await writeDurable(temp, json(ctx.journal))
  await renameRetry(temp, abs(ctx.dir, JOURNAL_PATH))
}

/** Reads collection.json when it exists. */
async function readManifestFile(dir: string): Promise<{ manifest: CollectionManifest; formatVersion: string } | null> {
  let text: string
  try {
    text = await readFile(path.join(dir, COLLECTION_MANIFEST_FILE), 'utf8')
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return null
    throw error
  }
  try {
    const value: unknown = JSON.parse(text)
    const version = checkFormatHeader(value, 'collection')
    return { manifest: CollectionManifestSchema.parse(value), formatVersion: `${version.major}.${version.minor}` }
  } catch (error) {
    throw new LibraryError(
      'invalid-manifest',
      `${COLLECTION_MANIFEST_FILE} of ${dir} is not valid: ${message(error)}`,
      dir,
      {
        cause: error,
      },
    )
  }
}

function decodeText(data: string | Uint8Array): string {
  return typeof data === 'string' ? data : Buffer.from(data).toString('utf8')
}

function checkStepPaths(step: TransactionStep, operation: JournalOperation): void {
  const paths = step.op === 'mkdir' || step.op === 'write' ? [step.to] : [step.from, step.to]
  for (const relative of paths) {
    if (!isSafeRelativePath(relative)) {
      throw new LibraryError(
        'invalid-step',
        `${step.op}: not a safe path relative to the collection: ${JSON.stringify(relative)}`,
      )
    }
    if (
      NOT_CALLER_PATHS.some((dir) => isUnder(relative, dir)) ||
      [JOURNAL_PATH, COLLECTION_LOCK_PATH].some((p) => lower(p) === lower(relative))
    ) {
      throw new LibraryError('invalid-step', `${step.op}: ${relative} belongs to the transaction itself`)
    }
    const top = lower(relative.split('/')[0] ?? '')
    if (!TOP_LEVEL.has(top) && lower(relative) !== lower(COLLECTION_MANIFEST_FILE)) {
      throw new LibraryError('invalid-step', `${step.op}: ${relative} is outside the folders of a collection (A.1)`)
    }
  }
  // ARCHIVE/ receives copies of LIBRARY/ images; a duplication writes the copies of the source's
  // archive into a new collection. Never a move, never a replacement (archive-conflict).
  const archiveWrite = step.op === 'write' && operation === 'duplicate'
  if (step.op !== 'mkdir' && step.op !== 'copy' && !archiveWrite && isUnder(step.to, ARCHIVE_DIR)) {
    throw new LibraryError(
      'invalid-step',
      `${step.op} into ${step.to}: ARCHIVE/ only receives copies, never a replacement`,
    )
  }
  if (step.op === 'move' && (isUnder(step.from, LIBRARY_DIR) || isUnder(step.from, ARCHIVE_DIR))) {
    throw new LibraryError('invalid-step', `move from ${step.from}: nothing ever leaves LIBRARY/ or ARCHIVE/`)
  }
  if (step.op === 'write' && 'copyOf' in step && !path.isAbsolute(step.copyOf)) {
    throw new LibraryError('invalid-step', `write ${step.to}: the file to copy is given by an absolute path`)
  }
  if (step.op === 'write' && 'copyOf' in step && lower(step.to) === lower(COLLECTION_MANIFEST_FILE)) {
    throw new LibraryError('invalid-step', `${COLLECTION_MANIFEST_FILE} is written from its content, not copied`)
  }
}

interface Policy {
  readonly dir: string
  readonly collectionId: string
  readonly current: { manifest: CollectionManifest; formatVersion: string } | null
  readonly toRevision: number
  readonly frozenAllowance: 'verification-report' | undefined
}

function checkSpec(spec: TransactionSpec, policy: Policy): void {
  const targets = new Set<string>()
  const written = new Set<string>()
  const moved = new Set<string>()
  let writesManifest = false
  for (const step of spec.steps) {
    checkStepPaths(step, spec.operation)
    const to = lower(step.to)
    if (step.op !== 'mkdir') {
      if (targets.has(to)) throw new LibraryError('invalid-step', `${step.to} is the target of two steps`)
      targets.add(to)
    }
    if (step.op === 'copy' || step.op === 'move') {
      const from = lower(step.from)
      if (written.has(from))
        throw new LibraryError('invalid-step', `${step.op} reads ${step.from}, written earlier in the transaction`)
      if (moved.has(from))
        throw new LibraryError('invalid-step', `${step.op} reads ${step.from}, moved earlier in the transaction`)
      if (step.op === 'move') moved.add(from)
    }
    if (step.op !== 'mkdir') written.add(to)
    if (step.op === 'write' && to === lower(COLLECTION_MANIFEST_FILE)) {
      writesManifest = true
      if (!('data' in step))
        throw new LibraryError('invalid-step', `${COLLECTION_MANIFEST_FILE} is written from its content`)
      let next: CollectionManifest
      try {
        next = CollectionManifestSchema.parse(JSON.parse(decodeText(step.data)))
      } catch (error) {
        throw new LibraryError(
          'invalid-manifest',
          `the new ${COLLECTION_MANIFEST_FILE} is not valid: ${message(error)}`,
          null,
          {
            cause: error,
          },
        )
      }
      if (next.id !== policy.collectionId) {
        throw new LibraryError(
          'invalid-manifest',
          `the new ${COLLECTION_MANIFEST_FILE} has the id ${next.id}, the collection is ${policy.collectionId}`,
        )
      }
      if (next.revision !== policy.toRevision) {
        throw new LibraryError(
          'invalid-manifest',
          `the new ${COLLECTION_MANIFEST_FILE} has revision ${next.revision}, the transaction ends at ${policy.toRevision}`,
        )
      }
      if (policy.current !== null && isNewerMinor(policy.current.formatVersion, 'collection')) {
        throw new LibraryError(
          'newer-format',
          `${COLLECTION_MANIFEST_FILE} is mas.collection ${policy.current.formatVersion}, newer than the ${FILE_FORMATS.collection.version} this version writes: update Cubefolio`,
        )
      }
    }
  }
  if (policy.current === null && !writesManifest) {
    throw new LibraryError(
      'invalid-manifest',
      `${policy.dir} has no ${COLLECTION_MANIFEST_FILE}: only a creation can write into it`,
      policy.dir,
    )
  }
}

/** A frozen collection refuses every step, but what the verification may add (provisional decision, README.md). */
function checkFrozen(spec: TransactionSpec, policy: Policy): void {
  const manifest = policy.current?.manifest
  if (manifest?.frozen !== true) return
  if (policy.frozenAllowance !== 'verification-report')
    throw new FrozenCollectionError(manifest, `run a ${spec.operation} transaction`)
  for (const step of spec.steps) {
    const allowed =
      (step.op === 'write' || step.op === 'mkdir') &&
      (isUnder(step.to, REPORTS_DIR) || lower(step.to) === lower(metadataFilePath('history')))
    if (!allowed) {
      throw new FrozenCollectionError(
        manifest,
        `${step.op} ${step.to} (the verification of a frozen collection only adds its report under REPORTS/ and one line to METADATA/history.json)`,
      )
    }
  }
}

/** A history that adds exactly one line to the current one (frozen verification). */
async function checkOneHistoryLine(dir: string, data: string | Uint8Array): Promise<void> {
  const historyPath = abs(dir, metadataFilePath('history'))
  let before: unknown = null
  try {
    before = JSON.parse(await readFile(historyPath, 'utf8'))
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') throw error
  }
  const next = HistorySchema.parse(JSON.parse(decodeText(data)))
  const previous = before === null ? [] : HistorySchema.parse(before).operations
  const same = previous.every((line, index) => JSON.stringify(line) === JSON.stringify(next.operations[index]))
  if (next.operations.length !== previous.length + 1 || !same) {
    throw new LibraryError(
      'invalid-step',
      'the verification of a frozen collection adds exactly one line to METADATA/history.json',
    )
  }
}

/** Facts read before anything is written. */
interface Facts {
  readonly hash: Map<string, string | null>
  readonly size: Map<string, number | null>
  readonly dirs: Map<string, boolean>
  readonly links: Map<string, boolean>
}

async function hashOf(facts: Facts, dir: string, relative: string): Promise<string | null> {
  const key = lower(relative)
  if (!facts.hash.has(key)) facts.hash.set(key, await sha256OfFile(abs(dir, relative)))
  return facts.hash.get(key) ?? null
}

async function sizeOfRelative(facts: Facts, dir: string, relative: string): Promise<number | null> {
  const key = lower(relative)
  if (!facts.size.has(key)) facts.size.set(key, await sizeOf(abs(dir, relative)))
  return facts.size.get(key) ?? null
}

async function dirExists(facts: Facts, dir: string, relative: string): Promise<boolean> {
  const key = lower(relative)
  if (!facts.dirs.has(key)) facts.dirs.set(key, await isDirectory(abs(dir, relative)))
  return facts.dirs.get(key) ?? false
}

const byteLength = (data: string | Uint8Array) => (typeof data === 'string' ? Buffer.byteLength(data) : data.byteLength)

/** Bytes the transaction will write, and the sources that must exist. Read-only. */
async function measure(dir: string, steps: readonly TransactionStep[], facts: Facts): Promise<number> {
  let bytes = 0
  for (const step of steps) {
    await assertNoLink(dir, step.to, facts.links)
    if (step.op === 'copy' || step.op === 'move') await assertNoLink(dir, step.from, facts.links)
    if (step.op === 'mkdir') continue
    if (step.op === 'write' && 'data' in step) bytes += byteLength(step.data)
    else if (step.op === 'write') {
      const size = await sizeOf(step.copyOf)
      if (size === null)
        throw new LibraryError('source-missing', `the file to copy ${step.copyOf} does not exist`, step.copyOf)
      bytes += size
    } else {
      const size = await sizeOfRelative(facts, dir, step.from)
      if (size === null) throw new LibraryError('source-missing', `${step.op}: ${step.from} does not exist`, step.from)
      if (step.op === 'copy') bytes += size
    }
    if (step.op !== 'copy') bytes += (await sizeOfRelative(facts, dir, step.to)) ?? 0 // a backup copy
  }
  return bytes + steps.length * 400 * 4 // the journal, rewritten
}

/** Builds the journal steps: parents created, replaced files copied first, nothing-to-do steps dropped. */
async function buildEntries(
  dir: string,
  journalId: string,
  steps: readonly TransactionStep[],
  sources: ReadonlyMap<number, { from: string; sha256: string }>,
  facts: Facts,
): Promise<{ entries: Entry[]; skipped: number }> {
  const entries: Entry[] = []
  const planned = new Set<string>()
  const copies = new Map<string, { to: string; sha256: string }>()
  let skipped = 0
  let backups = 0
  const push = (op: JournalStep, from: string | null, to: string, sha256: string | null) => {
    entries.push({ seq: entries.length + 1, op, from, to, sha256, done: false })
  }
  const ensureDir = async (relative: string) => {
    const parent = parentOf(relative)
    if (parent !== null) await ensureDir(parent)
    if (planned.has(lower(relative)) || (await dirExists(facts, dir, relative))) return
    planned.add(lower(relative))
    push('mkdir', null, relative, null)
  }
  for (const [index, step] of steps.entries()) {
    if (step.op === 'mkdir') {
      await ensureDir(step.to)
      continue
    }
    if (step.op === 'copy') {
      const sha = await hashOf(facts, dir, step.from)
      if (sha === null) throw new LibraryError('source-missing', `copy: ${step.from} does not exist`, step.from)
      const existing = await hashOf(facts, dir, step.to)
      copies.set(lower(step.from), { to: step.to, sha256: sha })
      if (existing === sha) {
        skipped += 1
        continue
      }
      if (existing !== null) {
        throw new LibraryError(
          'archive-conflict',
          `copy of ${step.from}: ${step.to} already holds a different file, and an archived file is never overwritten`,
          step.to,
        )
      }
      const parent = parentOf(step.to)
      if (parent !== null) await ensureDir(parent)
      push('copy', step.from, step.to, sha)
      continue
    }
    const source =
      step.op === 'move'
        ? { from: step.from, sha256: await hashOf(facts, dir, step.from) }
        : (sources.get(index) ?? { from: '', sha256: null })
    if (source.sha256 === null)
      throw new LibraryError('source-missing', `${step.op}: ${source.from} does not exist`, source.from)
    const existing = await hashOf(facts, dir, step.to)
    if (step.op === 'write' && existing === source.sha256) {
      skipped += 1 // unchanged: not rewritten
      continue
    }
    if (existing !== null) {
      if (isUnder(step.to, ARCHIVE_DIR)) {
        throw new LibraryError(
          'archive-conflict',
          `${step.to} already holds a different file: an archived file is never overwritten`,
          step.to,
        )
      }
      if (isUnder(step.to, REPORTS_DIR)) {
        throw new LibraryError('invalid-step', `${step.to} exists: a report is never overwritten (A.1)`, step.to)
      }
      const archived = copies.get(lower(step.to))
      if (
        isUnder(step.to, LIBRARY_DIR) &&
        lower(step.to).endsWith('.png') &&
        existing !== source.sha256 &&
        (archived === undefined || !isUnder(archived.to, ARCHIVE_DIR))
      ) {
        throw new LibraryError(
          'invalid-step',
          `${step.op} over ${step.to}: an image of LIBRARY/ is replaced only after its copy into ARCHIVE/ (I-5)`,
          step.to,
        )
      }
      if (archived === undefined) {
        backups += 1
        const backup = tempOf(journalId, `b-${backups}`)
        push('copy', step.to, backup, existing)
        copies.set(lower(step.to), { to: backup, sha256: existing })
      }
    }
    const parent = parentOf(step.to)
    if (parent !== null) await ensureDir(parent)
    push(step.op, source.from, step.to, source.sha256)
  }
  return { entries, skipped }
}

/** The copy step that kept the content `to` had before the step at `index`, if any. */
function backupOf(entries: readonly Entry[], index: number): Entry | null {
  const target = lower(entries[index]?.to ?? '')
  for (let k = index - 1; k >= 0; k--) {
    const entry = entries[k]
    if (entry?.op === 'copy' && entry.from !== null && lower(entry.from) === target) return entry
  }
  return null
}

/** Runs one step, or finds it already done; throws StepImpossible when the disk does not allow it. */
async function applyStep(ctx: Context, entry: Entry): Promise<void> {
  const { dir } = ctx
  const to = abs(dir, entry.to)
  const point = { seq: entry.seq, op: entry.op, to: entry.to }
  if (entry.op === 'mkdir') {
    await mkdir(to, { recursive: true })
    return
  }
  const from = abs(dir, entry.from ?? '')
  if (entry.op === 'copy') {
    const present = await sha256OfFile(to)
    if (present === entry.sha256) return
    if (present !== null) {
      throw new StepImpossible(
        'archive-conflict',
        `${entry.to} holds a different file: an archived file is never overwritten`,
      )
    }
    const temp = path.join(ctx.tempDir, `c-${entry.seq}`)
    try {
      await copyDurable(from, temp)
    } catch (error) {
      if (errorCode(error) === 'ENOENT') throw new StepImpossible('source-missing', `${entry.from} is missing`)
      throw error
    }
    if ((await sha256OfFile(temp)) !== entry.sha256) {
      throw new StepImpossible('source-changed', `${entry.from} no longer has the content the journal recorded`)
    }
    ctx.fault({ phase: 'before-rename', ...point })
    await renameRetry(temp, to)
    return
  }
  // move and write: rename of a file whose content the journal recorded.
  const source = await sha256OfFile(from)
  if (source === entry.sha256) {
    if (entry.op === 'write') ctx.fault({ phase: 'before-rename', ...point })
    await renameRetry(from, to)
    return
  }
  if (source === null && (await sha256OfFile(to)) === entry.sha256) return
  throw new StepImpossible(
    source === null ? 'source-missing' : 'source-changed',
    source === null ? `${entry.from} is missing` : `${entry.from} no longer has the content the journal recorded`,
  )
}

/** Undoes one step from what the disk shows (idempotent). */
async function undoStep(ctx: Context, index: number): Promise<void> {
  const entry = ctx.journal.operations[index]
  if (entry === undefined || isUnder(entry.to, TEMP_DIR)) return // backups under TEMP/ stay until the end
  const to = abs(ctx.dir, entry.to)
  if (entry.op === 'mkdir') {
    try {
      await rmdir(to) // only an empty folder the transaction created
    } catch (error) {
      if (!['ENOENT', 'ENOTEMPTY', 'EEXIST', 'ENOTDIR', 'EPERM'].includes(errorCode(error) ?? '')) throw error
    }
    return
  }
  if (entry.op === 'copy') {
    // The target did not exist before (checked when the journal was built): set the copy aside.
    if ((await sha256OfFile(to)) === entry.sha256) await renameRetry(to, path.join(ctx.tempDir, `q-${entry.seq}`))
    return
  }
  const from = abs(ctx.dir, entry.from ?? '')
  let present = await sha256OfFile(to)
  if (present === entry.sha256 && (await sha256OfFile(from)) === null) {
    await mkdir(path.dirname(from), { recursive: true })
    await renameRetry(to, from)
    present = null
  }
  const backup = backupOf(ctx.journal.operations, index)
  if (backup === null || present === backup.sha256) return
  const kept = abs(ctx.dir, backup.to)
  if ((await sha256OfFile(kept)) !== backup.sha256) {
    throw new LibraryError(
      'recovery-failed',
      `cannot restore ${entry.to}: its copy ${backup.to} is missing or damaged`,
      kept,
    )
  }
  const temp = path.join(ctx.tempDir, `r-${entry.seq}`)
  await copyDurable(kept, temp)
  await renameRetry(temp, to)
}

/**
 * Checks, before anything is undone, that every copy an undo would restore is still there: an
 * undo that stops half-way (TEMP/ emptied by hand, for example) would leave a third state.
 */
async function assertUndoable(ctx: Context): Promise<void> {
  const entries = ctx.journal.operations
  for (const [index, entry] of entries.entries()) {
    if (entry.op === 'mkdir' || entry.op === 'copy' || isUnder(entry.to, TEMP_DIR)) continue
    const backup = backupOf(entries, index)
    if (backup === null || (await sha256OfFile(abs(ctx.dir, entry.to))) === backup.sha256) continue
    const kept = abs(ctx.dir, backup.to)
    if ((await sha256OfFile(kept)) !== backup.sha256) {
      throw new LibraryError(
        'recovery-failed',
        `cannot restore ${entry.to}: its copy ${backup.to} is missing or damaged`,
        kept,
      )
    }
  }
}

async function rollBack(ctx: Context): Promise<void> {
  await assertUndoable(ctx)
  await mkdir(ctx.tempDir, { recursive: true })
  for (let index = ctx.journal.operations.length - 1; index >= 0; index--) await undoStep(ctx, index)
}

async function runSteps(ctx: Context): Promise<void> {
  let pending = 0
  for (const entry of ctx.journal.operations) {
    ctx.fault({ phase: 'before', seq: entry.seq, op: entry.op, to: entry.to })
    try {
      await applyStep(ctx, entry)
    } catch (error) {
      if (!(ctx.replaying && error instanceof StepImpossible && isUnder(entry.to, TEMP_DIR))) throw error
    }
    entry.done = true
    ctx.fault({ phase: 'after', seq: entry.seq, op: entry.op, to: entry.to })
    if (++pending >= JOURNAL_PERSIST_EVERY) {
      pending = 0
      await persistJournal(ctx)
    }
  }
}

/** Marks the journal closed, then files it in METADATA/journals/ and empties TEMP/<id>/. */
async function closeJournal(ctx: Context, state: 'committed' | 'rolled-back'): Promise<string> {
  const at = isoNow(ctx.now)
  ctx.journal.state = state
  ctx.journal.closedAt = at
  if (state === 'committed') for (const entry of ctx.journal.operations) entry.done = true
  JournalSchema.parse(ctx.journal)
  await persistJournal(ctx)
  ctx.fault({ phase: 'after-commit', seq: null, op: null, to: null })
  return fileClosedJournal(ctx.dir, ctx.journal.id)
}

async function fileClosedJournal(dir: string, journalId: string): Promise<string> {
  const closed = closedJournalPath(journalId)
  await mkdir(abs(dir, `${METADATA_DIR}/${JOURNALS_DIR}`), { recursive: true })
  await renameRetry(abs(dir, JOURNAL_PATH), abs(dir, closed))
  try {
    await rm(abs(dir, `${TEMP_DIR}/${journalId}`), { recursive: true, force: true })
  } catch {
    // TEMP/ is scratch space, emptied at any time: a leftover is harmless.
  }
  return closed
}

async function journalOpen(dir: string): Promise<boolean> {
  return (await sizeOf(abs(dir, JOURNAL_PATH))) !== null
}

/** True when METADATA/journal.json exists: a transaction is running or was cut. */
export async function hasOpenJournal(collectionDir: string): Promise<boolean> {
  return journalOpen(path.resolve(collectionDir))
}

async function freeJournalId(dir: string, spec: TransactionSpec, at: Date): Promise<string> {
  for (let attempt = 1; attempt <= 1000; attempt++) {
    const id = operationId(spec.operation, at, spec.minecraftVersion ?? null, attempt)
    const taken =
      (await sizeOf(abs(dir, closedJournalPath(id)))) !== null || (await isDirectory(abs(dir, `${TEMP_DIR}/${id}`)))
    if (!taken) return id
  }
  throw new LibraryError('invalid-step', 'no free journal id: too many transactions in the same second')
}

/** Revision of the collection.json a spec writes, when it writes a readable one. */
function writtenRevision(spec: TransactionSpec): number | null {
  for (const step of spec.steps) {
    if (step.op !== 'write' || !('data' in step) || lower(step.to) !== lower(COLLECTION_MANIFEST_FILE)) continue
    try {
      const value: unknown = JSON.parse(decodeText(step.data))
      const revision = typeof value === 'object' && value !== null ? (value as Record<string, unknown>).revision : null
      return typeof revision === 'number' && Number.isInteger(revision) && revision >= 0 ? revision : null
    } catch {
      return null // checkSpec explains what is wrong with it
    }
  }
  return null
}

/** Id of the collection.json a spec writes, when it writes a readable one. */
function writtenCollectionId(spec: TransactionSpec): string | null {
  for (const step of spec.steps) {
    if (step.op !== 'write' || !('data' in step) || lower(step.to) !== lower(COLLECTION_MANIFEST_FILE)) continue
    try {
      const value: unknown = JSON.parse(decodeText(step.data))
      const id = typeof value === 'object' && value !== null ? (value as Record<string, unknown>).id : null
      return typeof id === 'string' ? id : null
    } catch {
      return null // checkSpec explains what is wrong with it
    }
  }
  return null
}

function resolveLock(target: CollectionWriteTarget | string, given: CollectionLock | undefined): CollectionLock | null {
  if (typeof target !== 'string') return requireWriteLock(target)
  if (given === undefined) return null
  return requireWriteLock({ dir: target, lock: given })
}

/**
 * Runs `spec` on a collection as one transaction: the collection ends in the state before or the
 * state after, never in between, even when the process stops at any moment (recoverCollection then
 * replays or undoes it). Errors: LibraryError (frozen, locked, disk-unavailable, read-only,
 * disk-full, archive-conflict, source-missing, invalid-step, journal-open, recovery-failed…).
 */
export async function runTransaction(
  target: CollectionWriteTarget | string,
  spec: TransactionSpec,
  options: TransactionOptions = {},
): Promise<TransactionResult> {
  const dir = path.resolve(typeof target === 'string' ? target : target.dir)
  const held = resolveLock(target, options.lock)
  const lock = held ?? (await acquireCollectionLock(dir))
  try {
    return await transact(dir, spec, options)
  } catch (error) {
    throw error instanceof CrashSignal ? error.cause : error
  } finally {
    if (held === null) await lock.release()
  }
}

async function transact(dir: string, spec: TransactionSpec, options: TransactionOptions): Promise<TransactionResult> {
  const now = options.now ?? (() => new Date())
  const fault = makeFault(options.faults)
  if (!(await isDirectory(dir))) {
    throw new LibraryError(
      'disk-unavailable',
      `the collection folder ${dir} cannot be reached: disk removed or disconnected, or folder moved?`,
      dir,
    )
  }
  if (await journalOpen(dir)) {
    throw new LibraryError(
      'journal-open',
      `a transaction is still open in ${dir}: recover the collection first (recoverCollection)`,
      dir,
    )
  }
  const current = await readManifestFile(dir)
  // A creation (or a duplication) takes the id of the collection.json it writes: since D-139 the
  // folder is named after the display name, not the id. A 1.0 folder still bears its id.
  const collectionId = current?.manifest.id ?? writtenCollectionId(spec) ?? path.basename(dir)
  if (!CollectionIdSchema.safeParse(collectionId).success) {
    throw new LibraryError(
      'invalid-manifest',
      `${dir} is not a collection folder: it has no ${COLLECTION_MANIFEST_FILE} and its creation writes none`,
      dir,
    )
  }
  // A creation (or a duplication) starts at the revision of the collection.json it writes.
  const fromRevision = current?.manifest.revision ?? writtenRevision(spec) ?? 0
  const toRevision = spec.toRevision ?? fromRevision
  if (toRevision !== fromRevision && toRevision !== fromRevision + 1) {
    throw new LibraryError(
      'invalid-step',
      `revision ${fromRevision} can only stay or become ${fromRevision + 1}, not ${toRevision}`,
    )
  }
  const policy: Policy = { dir, collectionId, current, toRevision, frozenAllowance: options.frozenAllowance }
  checkFrozen(spec, policy) // first: a frozen collection says so, whatever the steps
  checkSpec(spec, policy)
  if (current?.manifest.frozen === true) {
    for (const step of spec.steps) {
      if (step.op === 'write' && 'data' in step && lower(step.to) === lower(metadataFilePath('history'))) {
        await checkOneHistoryLine(dir, step.data)
      }
    }
  }

  // Read-only facts, then the disk: an explicit error before anything is written.
  const facts: Facts = { hash: new Map(), size: new Map(), dirs: new Map(), links: new Map() }
  const bytes = await measure(dir, spec.steps, facts)
  await assertDiskReady(dir, bytes, options.disk)

  const journalId = await freeJournalId(dir, spec, now())
  const tempDir = abs(dir, `${TEMP_DIR}/${journalId}`)
  try {
    await mkdir(tempDir, { recursive: true })
  } catch (error) {
    throw explainWriteError(error, dir)
  }

  let entries: Entry[]
  let skipped: number
  try {
    // Contents to write, prepared and flushed under TEMP/ with their SHA-256.
    const sources = new Map<number, { from: string; sha256: string }>()
    for (const [index, step] of spec.steps.entries()) {
      if (step.op !== 'write') continue
      const from = tempOf(journalId, `w-${index + 1}`)
      const file = abs(dir, from)
      if ('data' in step) {
        await writeDurable(file, step.data)
        sources.set(index, { from, sha256: createHash('sha256').update(step.data).digest('hex') })
      } else {
        await copyDurable(step.copyOf, file)
        sources.set(index, { from, sha256: (await sha256OfFile(file)) ?? '' })
      }
    }
    ;({ entries, skipped } = await buildEntries(dir, journalId, spec.steps, sources, facts))
  } catch (error) {
    await rm(tempDir, { recursive: true, force: true })
    throw explainWriteError(error, dir)
  }

  const at = isoNow(now)
  const journal: MutableJournal = {
    format: FILE_FORMATS.journal.format,
    formatVersion: FILE_FORMATS.journal.version,
    id: journalId,
    collection: collectionId,
    operation: spec.operation,
    state: 'open',
    createdAt: at,
    updatedAt: at,
    closedAt: null,
    fromRevision,
    toRevision,
    operations: entries,
  }
  JournalSchema.parse(journal)
  const ctx: Context = { dir, journal, tempDir, now, fault, replaying: false, writes: 0 }
  fault({ phase: 'before-journal', seq: null, op: null, to: null })
  await persistJournal(ctx)
  fault({ phase: 'after-journal', seq: null, op: null, to: null })

  try {
    await runSteps(ctx)
    fault({ phase: 'before-commit', seq: null, op: null, to: null })
  } catch (error) {
    if (error instanceof CrashSignal) throw error
    await undoAfterFailure(ctx, error)
  }
  const closed = await closeJournal(ctx, 'committed')
  return {
    journalId,
    closedJournal: closed,
    fromRevision,
    toRevision,
    steps: entries.length,
    skipped,
    bytesWritten: bytes,
  }
}

/** A step failed while running: undo everything, close the journal as rolled back, report. */
async function undoAfterFailure(ctx: Context, error: unknown): Promise<never> {
  const cause = error instanceof StepImpossible ? new LibraryError(error.code, error.message) : error
  try {
    await rollBack(ctx)
    await closeJournal(ctx, 'rolled-back')
  } catch (undoError) {
    if (undoError instanceof CrashSignal) throw undoError
    throw new LibraryError(
      'recovery-failed',
      `transaction ${ctx.journal.id} failed (${message(cause)}) and could not be undone (${message(undoError)}): ` +
        `${JOURNAL_PATH} stays open and the collection is recovered when it is next opened`,
      ctx.dir,
      { cause },
    )
  }
  const explained = cause instanceof LibraryError ? cause : explainWriteError(cause, ctx.dir)
  const code: LibraryErrorCode = explained instanceof LibraryError ? explained.code : 'write-failed'
  throw new LibraryError(code, `transaction ${ctx.journal.id} failed and was undone: ${message(cause)}`, ctx.dir, {
    cause,
  })
}

/**
 * To call at the start of every command (wave 06, section 6.7): an open journal is replayed
 * (every step from the first, idempotent), or undone when a source is missing or damaged; a
 * closed one is filed. Throws LibraryError `recovery-failed` when neither is possible: nothing is
 * written then, and the journal stays for a person to look at.
 */
export async function recoverCollection(
  target: CollectionWriteTarget | string,
  options: RecoveryOptions = {},
): Promise<RecoveryResult> {
  const dir = path.resolve(typeof target === 'string' ? target : target.dir)
  if (typeof target === 'string' && options.lock === undefined && !(await journalOpen(dir))) {
    return { action: 'none', journalId: null, reason: null }
  }
  const held = resolveLock(target, options.lock)
  const lock = held ?? (await acquireCollectionLock(dir))
  try {
    return await recover(dir, options)
  } catch (error) {
    throw error instanceof CrashSignal ? error.cause : error
  } finally {
    if (held === null) await lock.release()
  }
}

async function recover(dir: string, options: RecoveryOptions): Promise<RecoveryResult> {
  let text: string
  try {
    text = await readFile(abs(dir, JOURNAL_PATH), 'utf8')
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return { action: 'none', journalId: null, reason: null }
    throw error
  }
  let journal: Journal
  try {
    const value: unknown = JSON.parse(text)
    checkFormatHeader(value, 'journal')
    journal = JournalSchema.parse(value)
  } catch (error) {
    throw new LibraryError(
      'recovery-failed',
      `${JOURNAL_PATH} of ${dir} cannot be read (${message(error)}): nothing was changed; the collection stays blocked until it is examined`,
      abs(dir, JOURNAL_PATH),
      { cause: error },
    )
  }
  if (journal.state !== 'open') {
    await fileClosedJournal(dir, journal.id)
    return { action: 'closed', journalId: journal.id, reason: null }
  }
  const tempDir = abs(dir, `${TEMP_DIR}/${journal.id}`)
  await mkdir(tempDir, { recursive: true })
  const ctx: Context = {
    dir,
    journal: { ...journal, operations: journal.operations.map((entry) => ({ ...entry })) },
    tempDir,
    now: options.now ?? (() => new Date()),
    fault: makeFault(options.faults),
    replaying: true,
    writes: 1000,
  }
  try {
    // From the first step: the done marks lag behind, and an interrupted undo may have reverted some.
    await runSteps(ctx)
  } catch (error) {
    if (!(error instanceof StepImpossible)) throw error
    try {
      await rollBack(ctx)
    } catch (undoError) {
      if (undoError instanceof CrashSignal) throw undoError
      throw new LibraryError(
        'recovery-failed',
        `${JOURNAL_PATH} of ${dir} can be neither replayed (${error.message}) nor undone (${message(undoError)}): ` +
          'nothing more was changed; the collection stays blocked until it is examined',
        abs(dir, JOURNAL_PATH),
        { cause: undoError },
      )
    }
    await closeJournal(ctx, 'rolled-back')
    return { action: 'rolled-back', journalId: journal.id, reason: error.message }
  }
  await closeJournal(ctx, 'committed')
  return { action: 'replayed', journalId: journal.id, reason: null }
}

/** Closed journals of a collection, oldest first (ids sort by date). */
export async function listClosedJournals(collectionDir: string): Promise<string[]> {
  try {
    const names = await readdir(abs(path.resolve(collectionDir), `${METADATA_DIR}/${JOURNALS_DIR}`))
    return names
      .filter((name) => name.endsWith('.json'))
      .map((name) => name.slice(0, -5))
      .sort()
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return []
    throw error
  }
}

export {
  explainWriteError,
  readManifestFile as readCollectionManifestFile,
  renameRetry as renameWithRetry,
  writeDurable as writeFlushedFile,
}

/** A random suffix for scratch files under TEMP/. */
export function scratchName(prefix: string): string {
  return `${prefix}-${randomBytes(6).toString('hex')}.tmp`
}
