// Space used by the data folder and its explicit cleaning (wave 07, moved from the CLI so that the
// window and `mas cache` share it). Cleaning stays inside the data folder (links are removed as
// links, never followed), needs `confirm`, and is refused while a session holds an instance lock,
// or, for the sessions, while a render run holds the lock of its session folder (TEC-13).
import { lstat, readdir, readFile, rm } from 'node:fs/promises'
import { dirname, relative } from 'node:path'
import { CACHE_PARTS } from '@mas/contracts'
import { errorCode } from '../platform/atomicWrite.ts'
import { acquireLock, isLockHeld, type FileLock } from '../platform/lock.ts'
import { safeJoin, safeJoinReal } from '../platform/safePath.ts'
import { storePaths } from './installer.ts'
import { dataFolders, type DataFolders } from './services.ts'

/** A part of the data folder that the cache can measure and clean. */
export type CachePart = (typeof CACHE_PARTS)[number]

/** Name of the lock file of an instance (instanceManager.ts). */
const INSTANCE_LOCK = 'instance.lock'

/** Name of the lock file a render run holds in its session folder while it runs (session/renderRun.ts). */
export const SESSION_LOCK = 'session.lock'

export interface CacheReport {
  readonly dataDir: string
  readonly parts: readonly { part: CachePart; path: string; bytes: number; files: number }[]
  readonly totalBytes: number
  /** Version folders of the store, loader profiles included. */
  readonly versions: readonly { id: string; bytes: number }[]
  /** Java runtime components. */
  readonly runtimes: readonly { component: string; bytes: number }[]
  /** Instance folders; `locked` when a session holds the lock. */
  readonly instances: readonly { id: string; bytes: number; locked: boolean }[]
}

export interface CacheCleanRequest {
  readonly versions?: readonly string[]
  readonly parts?: readonly CachePart[]
}

export interface CacheCleanOptions {
  /** Without it, nothing is removed: the result lists what would be. */
  readonly confirm: boolean
  readonly signal?: AbortSignal
  readonly onWarning?: (message: string) => void
}

export interface CacheEntry {
  path: string
  bytes: number
}

export interface CacheCleanResult {
  confirmed: boolean
  removed: CacheEntry[]
  freedBytes: number
}

/** A version id that the store cannot hold (empty, or with a path separator). */
export class CacheVersionError extends Error {
  constructor(version: string) {
    super(`"${version}" is not a version id the store can hold`)
    this.name = 'CacheVersionError'
  }
}

interface Size {
  readonly bytes: number
  readonly files: number
}

/** Bytes and regular files under `path`. A link is never followed (it counts for nothing). */
async function measure(path: string): Promise<Size> {
  let info
  try {
    info = await lstat(path)
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return { bytes: 0, files: 0 }
    throw error
  }
  if (info.isSymbolicLink()) return { bytes: 0, files: 0 }
  if (info.isFile()) return { bytes: info.size, files: 1 }
  if (!info.isDirectory()) return { bytes: 0, files: 0 }
  const children = await Promise.all((await readdir(path)).map((name) => measure(safeJoin(path, name))))
  return children.reduce((sum, size) => ({ bytes: sum.bytes + size.bytes, files: sum.files + size.files }), {
    bytes: 0,
    files: 0,
  })
}

async function names(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir)).sort()
  } catch (error) {
    if (errorCode(error) === 'ENOENT' || errorCode(error) === 'ENOTDIR') return []
    throw error
  }
}

async function isRealDirectory(path: string): Promise<boolean> {
  try {
    const info = await lstat(path)
    return info.isDirectory() && !info.isSymbolicLink()
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return false
    throw error
  }
}

/** The real sub-folders of `dir` (links and files are skipped), sorted by name. */
async function subFolders(dir: string): Promise<string[]> {
  const found: string[] = []
  for (const name of await names(dir)) {
    if (await isRealDirectory(safeJoin(dir, name))) found.push(name)
  }
  return found
}

/**
 * A part folder that may be cleaned: absent (null), or a real folder whose real path stays in the
 * data folder. A part that is itself a link is refused, whatever it points to.
 */
async function cleanablePart(dataDir: string, folder: string): Promise<string | null> {
  let info
  try {
    info = await lstat(folder)
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return null
    throw error
  }
  if (info.isSymbolicLink() || !info.isDirectory()) {
    throw new Error(`${folder} is not a plain folder of the data folder (a link or a file): it is left alone`)
  }
  await safeJoinReal(dataDir, relative(dataDir, folder))
  return folder
}

/** Refuses an entry whose folder, links followed, is not inside the data folder. */
async function checkInside(dataDir: string, entry: string): Promise<void> {
  await safeJoinReal(dataDir, relative(dataDir, dirname(entry)))
}

// ---------------------------------------------------------------------------------------------

/** Whether a session holds the lock of the instance folder `dir` (read only: nothing is created). */
async function isLocked(dir: string): Promise<boolean> {
  return isLockHeld(safeJoin(dir, INSTANCE_LOCK))
}

function versionsFolder(folders: DataFolders): string {
  return dirname(dirname(storePaths(folders.store).versionJson('0')))
}

/** Space used by each part of the data folder, and the detail by version, runtime and instance. */
export async function readCacheReport(dataDir: string): Promise<CacheReport> {
  const folders = dataFolders(dataDir)
  const parts = []
  for (const part of CACHE_PARTS) {
    parts.push({ part, path: folders[part], ...(await measure(folders[part])) })
  }
  const totalBytes = parts.reduce((sum, part) => sum + part.bytes, 0)

  const versionsDir = versionsFolder(folders)
  const versions = []
  for (const id of await subFolders(versionsDir)) {
    versions.push({ id, bytes: (await measure(safeJoin(versionsDir, id))).bytes })
  }
  const runtimes = []
  for (const component of await subFolders(folders.runtimes)) {
    runtimes.push({ component, bytes: (await measure(safeJoin(folders.runtimes, component))).bytes })
  }
  const instances = []
  for (const id of await subFolders(folders.instances)) {
    const dir = safeJoin(folders.instances, id)
    instances.push({ id, bytes: (await measure(dir)).bytes, locked: await isLocked(dir) })
  }
  return { dataDir, parts, totalBytes, versions, runtimes, instances }
}

// ---------------------------------------------------------------------------------------------

/**
 * The lock `lockName` of every real sub-folder of `parent` (links skipped), taken for the time of the
 * cleaning. Throws LockHeldError, every lock released, when one is held by a live process.
 */
async function lockFolders(
  parent: string,
  lockName: string,
  onWarning: ((message: string) => void) | undefined,
  locks: FileLock[],
): Promise<void> {
  for (const name of await names(parent)) {
    const dir = safeJoin(parent, name)
    if (!(await isRealDirectory(dir))) continue
    locks.push(await acquireLock(safeJoin(dir, lockName), onWarning === undefined ? {} : { onWarning }))
  }
}

/**
 * Every instance lock and, when the sessions are cleaned, every session lock (held by a render run
 * from its start to its end, game relaunches included). Throws LockHeldError when a session runs.
 */
async function lockSessions(
  folders: DataFolders,
  sessions: boolean,
  onWarning?: (message: string) => void,
): Promise<FileLock[]> {
  const locks: FileLock[] = []
  try {
    await lockFolders(folders.instances, INSTANCE_LOCK, onWarning, locks)
    if (sessions && (await isRealDirectory(folders.sessions))) {
      await lockFolders(folders.sessions, SESSION_LOCK, onWarning, locks)
    }
    return locks
  } catch (error) {
    await releaseAll(locks)
    throw error
  }
}

async function releaseAll(locks: readonly FileLock[]): Promise<void> {
  for (const lock of locks) await lock.release()
}

/** The folder of a version in the store, and of every loader profile that inherits from it. */
async function versionFolders(folders: DataFolders, version: string): Promise<string[]> {
  const paths = storePaths(folders.store)
  try {
    paths.versionJson(version)
  } catch {
    throw new CacheVersionError(version)
  }
  const versionsDir = versionsFolder(folders)
  const parents = new Map<string, string>()
  for (const id of await names(versionsDir)) {
    let file: string
    try {
      file = paths.versionJson(id)
    } catch {
      continue
    }
    try {
      const json: unknown = JSON.parse(await readFile(file, 'utf8'))
      const parent =
        typeof json === 'object' && json !== null ? (json as Record<string, unknown>)['inheritsFrom'] : null
      if (typeof parent === 'string') parents.set(id, parent)
    } catch {
      // No readable version file: not a profile of this version.
    }
  }
  const chosen = new Set([version])
  for (let grew = true; grew;) {
    grew = false
    for (const [id, parent] of parents) {
      if (chosen.has(parent) && !chosen.has(id)) {
        chosen.add(id)
        grew = true
      }
    }
  }
  const found: string[] = []
  for (const id of [...chosen].sort()) {
    const dir = safeJoin(versionsDir, id)
    if (await isRealDirectory(dir)) found.push(dir)
    else if ((await lstat(dir).catch(() => null))?.isSymbolicLink() === true) found.push(dir)
  }
  return found
}

/**
 * Removes the chosen versions (store folders only, never the shared libraries and assets) and
 * parts, inside the data folder. Without `confirm`, lists the entries and removes nothing. Throws
 * LockHeldError when a session holds an instance, CacheVersionError for an invalid version id.
 */
export async function cleanCache(
  dataDir: string,
  request: CacheCleanRequest,
  options: CacheCleanOptions,
): Promise<CacheCleanResult> {
  const versions = request.versions ?? []
  for (const version of versions) {
    if (version.trim() === '' || /[\\/]/.test(version)) throw new CacheVersionError(version)
  }
  const parts = [...new Set(request.parts ?? [])]
  const folders = dataFolders(dataDir)
  const locks = await lockSessions(folders, parts.includes('sessions'), options.onWarning)
  try {
    options.signal?.throwIfAborted()
    const targets = new Set<string>()
    if (versions.length > 0 && (await cleanablePart(dataDir, folders.store)) !== null) {
      for (const version of versions) {
        for (const path of await versionFolders(folders, version)) targets.add(path)
      }
    }
    for (const part of parts) {
      const dir = await cleanablePart(dataDir, folders[part])
      if (dir !== null) for (const name of await names(dir)) targets.add(safeJoin(dir, name))
    }
    const candidates: CacheEntry[] = []
    for (const path of targets) {
      await checkInside(dataDir, path)
      candidates.push({ path, bytes: (await measure(path)).bytes })
    }
    const total = candidates.reduce((sum, c) => sum + c.bytes, 0)
    if (!options.confirm) return { confirmed: false, removed: candidates, freedBytes: total }

    const removed: CacheEntry[] = []
    for (const candidate of candidates) {
      options.signal?.throwIfAborted()
      const info = await lstat(candidate.path).catch(() => null)
      if (info === null) continue
      // A link is removed as a link: rm never follows it, recursive or not.
      await rm(candidate.path, { recursive: !info.isSymbolicLink(), force: true })
      removed.push(candidate)
    }
    return { confirmed: true, removed, freedBytes: removed.reduce((sum, c) => sum + c.bytes, 0) }
  } finally {
    await releaseAll(locks)
  }
}
