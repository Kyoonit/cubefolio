// Advisory lock between processes: a file created exclusively (flag `wx`) that holds the pid of
// the owner, the machine name and the date. A lock whose owner is dead (same machine) is stale and
// is taken over with a warning. Locks still held are released when the process exits normally.
import { randomBytes } from 'node:crypto'
import { readFileSync, unlinkSync } from 'node:fs'
import { open, readFile, rename, rm, stat } from 'node:fs/promises'
import { hostname } from 'node:os'
import { errorCode } from './atomicWrite.ts'
import { isProcessAlive } from './processTree.ts'

interface LockContent {
  readonly pid: number
  readonly host: string
  readonly createdAt: string
  readonly token: string
}

/** Another process holds the lock. */
export class LockHeldError extends Error {
  readonly lockPath: string
  /** Null when the owner is unknown (unreadable lock file). */
  readonly holderPid: number | null
  readonly holderHost: string | null

  constructor(lockPath: string, holderPid: number | null, holderHost: string | null, message: string) {
    super(message)
    this.name = 'LockHeldError'
    this.lockPath = lockPath
    this.holderPid = holderPid
    this.holderHost = holderHost
  }
}

export interface FileLock {
  /** Where the lock file is now (it changes when its folder is moved, see moveTo). */
  readonly path: string
  /** Idempotent: a second call does nothing. Removes the file only if it is still ours. */
  release(): Promise<void>
  /**
   * The lock file was moved with its folder while held (a collection folder renamed, D-139): from
   * now on the release and the cleanup at process exit use `path`. Moves nothing on the disk.
   */
  moveTo(path: string): void
}

export interface AcquireLockOptions {
  /** Called when a stale lock is taken over. */
  readonly onWarning?: (message: string) => void
  /** An unreadable lock file younger than this is assumed to be mid-creation. Default: 10000. */
  readonly unreadableGraceMs?: number
}

const held = new Map<string, LockContent>()
let exitHookInstalled = false

function parse(text: string): LockContent | null {
  try {
    const value: unknown = JSON.parse(text)
    if (typeof value !== 'object' || value === null) return null
    const { pid, host, createdAt, token } = value as Record<string, unknown>
    if (typeof pid !== 'number' || typeof host !== 'string' || typeof createdAt !== 'string') return null
    return { pid, host, createdAt, token: typeof token === 'string' ? token : '' }
  } catch {
    return null
  }
}

function removeIfOurs(path: string, token: string): void {
  try {
    const current = parse(readFileSync(path, 'utf8'))
    if (current?.token === token) unlinkSync(path)
  } catch {
    // Already gone or unreadable: nothing of ours to remove.
  }
}

function installExitHook(): void {
  if (exitHookInstalled) return
  exitHookInstalled = true
  // Synchronous on purpose: nothing asynchronous runs inside an `exit` handler.
  process.on('exit', () => {
    for (const [path, content] of held) removeIfOurs(path, content.token)
    held.clear()
  })
}

async function tryCreate(path: string, content: LockContent): Promise<boolean> {
  try {
    const handle = await open(path, 'wx')
    try {
      await handle.writeFile(`${JSON.stringify(content)}\n`)
      await handle.sync()
    } finally {
      await handle.close()
    }
    return true
  } catch (error) {
    if (errorCode(error) === 'EEXIST') return false
    throw error
  }
}

/** Moves the stale lock aside (atomic: only one contender wins), then deletes it. */
async function evict(path: string): Promise<void> {
  const aside = `${path}.stale-${randomBytes(4).toString('hex')}`
  try {
    await rename(path, aside)
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return // somebody else evicted it first
    throw error
  }
  await rm(aside, { force: true })
}

/**
 * Takes the lock at `path` (its parent folder must exist). Throws LockHeldError when a live
 * process holds it. A lock left by a dead process of this machine is recovered with a warning.
 */
export async function acquireLock(path: string, options: AcquireLockOptions = {}): Promise<FileLock> {
  const grace = options.unreadableGraceMs ?? 10_000
  const mine: LockContent = {
    pid: process.pid,
    host: hostname(),
    createdAt: new Date().toISOString(),
    token: randomBytes(8).toString('hex'),
  }

  for (let attempt = 0; attempt < 5; attempt++) {
    if (await tryCreate(path, mine)) {
      installExitHook()
      held.set(path, mine)
      let released = false
      let where = path
      return {
        get path() {
          return where
        },
        release: async () => {
          if (released) return
          released = true
          held.delete(where)
          try {
            const current = parse(await readFile(where, 'utf8'))
            if (current?.token === mine.token) await rm(where, { force: true })
          } catch (error) {
            if (errorCode(error) !== 'ENOENT') throw error
          }
        },
        moveTo: (next: string) => {
          if (released || next === where) return
          held.delete(where)
          held.set(next, mine)
          where = next
        },
      }
    }

    let text: string
    try {
      text = await readFile(path, 'utf8')
    } catch (error) {
      if (errorCode(error) === 'ENOENT') continue // released between our two calls: try again
      throw error
    }
    const owner = parse(text)
    if (owner === null) {
      let ageMs: number
      try {
        ageMs = Date.now() - (await stat(path)).mtimeMs
      } catch (error) {
        if (errorCode(error) === 'ENOENT') continue
        throw error
      }
      if (ageMs < grace) {
        throw new LockHeldError(path, null, null, `lock ${path} is held by an unknown process (file being written)`)
      }
      options.onWarning?.(`unreadable lock ${path} (${Math.round(ageMs / 1000)} s old) was taken over`)
      await evict(path)
      continue
    }
    if (owner.host === hostname() && !isProcessAlive(owner.pid)) {
      options.onWarning?.(`stale lock ${path} left by dead process ${owner.pid} (${owner.createdAt}) was taken over`)
      await evict(path)
      continue
    }
    throw new LockHeldError(
      path,
      owner.pid,
      owner.host,
      `lock ${path} is held by process ${owner.pid} on ${owner.host} since ${owner.createdAt}`,
    )
  }
  throw new LockHeldError(path, null, null, `could not take lock ${path}: it keeps changing hands`)
}

/**
 * Removes the lock at `path` when it was left by a dead process of this machine (taken over with the
 * warning of acquireLock, then released). Returns true when it is gone (or was not there), false when
 * a live process, another machine or an unreadable file holds it. Meant for locks with unique names
 * (one per holder), which nobody else would ever take over.
 */
export async function evictStaleLock(path: string, options: AcquireLockOptions = {}): Promise<boolean> {
  if (await isLockHeld(path)) return false
  let lock: FileLock
  try {
    lock = await acquireLock(path, options)
  } catch (error) {
    if (error instanceof LockHeldError) return false
    throw error
  }
  await lock.release()
  return true
}

/**
 * Whether a live process holds the lock at `path`, read without taking it: nothing is created,
 * moved nor removed. A lock of another machine, or an unreadable one, counts as held (the careful
 * answer); a lock left by a dead process of this machine does not.
 */
export async function isLockHeld(path: string): Promise<boolean> {
  if (held.has(path)) return true
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    if (errorCode(error) === 'ENOENT' || errorCode(error) === 'ENOTDIR') return false
    throw error
  }
  const owner = parse(text)
  if (owner === null) return true
  return owner.host !== hostname() || isProcessAlive(owner.pid)
}
