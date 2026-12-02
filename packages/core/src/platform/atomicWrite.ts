// Atomic file replacement: write a temporary file next to the target, flush it to the disk, then
// rename it over the target. A reader sees the old content or the new one, never a mix, even
// after a power cut in the middle.
import { randomBytes } from 'node:crypto'
import { open, rename as fsRename, rm, type FileHandle } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

export type AtomicWriteData = string | Uint8Array | Iterable<Uint8Array> | AsyncIterable<Uint8Array>

export interface AtomicWriteOptions {
  /** Attempts of the final rename while the target is locked by another process. Default: 10. */
  readonly attempts?: number
  /** The pause before attempt n is n × retryDelayMs. Default: 50 (about 2.3 s in all). */
  readonly retryDelayMs?: number
  /** Replaces fs.rename (tests). */
  readonly rename?: (from: string, to: string) => Promise<void>
}

export class AtomicWriteError extends Error {
  readonly target: string

  constructor(message: string, target: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'AtomicWriteError'
    this.target = target
  }
}

/** Errors Windows returns while another process holds the target open. */
const LOCKED_CODES = new Set(['EPERM', 'EACCES', 'EBUSY'])

export function errorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined
  return typeof error.code === 'string' ? error.code : undefined
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

async function writeAll(handle: FileHandle, data: AtomicWriteData): Promise<void> {
  if (typeof data === 'string' || data instanceof Uint8Array) {
    await handle.writeFile(data)
    return
  }
  // writeFile on a handle continues from the current position and writes the whole chunk.
  for await (const chunk of data) await handle.writeFile(chunk)
}

async function syncDirectory(dir: string): Promise<void> {
  // Makes the rename itself durable. Windows cannot open a directory for this; NTFS journals it.
  if (process.platform === 'win32') return
  const handle = await open(dir, 'r')
  try {
    await handle.sync()
  } catch (error) {
    if (!['EINVAL', 'ENOTSUP', 'EISDIR'].includes(errorCode(error) ?? '')) throw error
  } finally {
    await handle.close()
  }
}

/**
 * Replaces `target` with `data` atomically. The parent folder must exist. On failure the target
 * keeps its previous content, the temporary file is removed, and an AtomicWriteError is thrown.
 */
export async function atomicWriteFile(
  target: string,
  data: AtomicWriteData,
  options: AtomicWriteOptions = {},
): Promise<void> {
  const attempts = Math.max(1, options.attempts ?? 10)
  const retryDelayMs = options.retryDelayMs ?? 50
  const rename = options.rename ?? fsRename
  const dir = dirname(target)
  const temp = join(dir, `.${basename(target)}.${randomBytes(6).toString('hex')}.tmp`)

  try {
    const handle = await open(temp, 'wx')
    try {
      await writeAll(handle, data)
      await handle.sync()
    } finally {
      await handle.close()
    }
    for (let attempt = 1; ; attempt++) {
      try {
        await rename(temp, target)
        break
      } catch (error) {
        const code = errorCode(error)
        if (code === undefined || !LOCKED_CODES.has(code) || attempt >= attempts) {
          throw new AtomicWriteError(
            `could not replace ${target} after ${attempt} attempt(s) (${code ?? 'unknown error'}); is it open in another program?`,
            target,
            { cause: error },
          )
        }
        await sleep(retryDelayMs * attempt)
      }
    }
  } catch (error) {
    let message = error instanceof AtomicWriteError ? error.message : `could not write ${target}`
    try {
      await rm(temp, { force: true })
    } catch (cleanupError) {
      message += `; the temporary file ${temp} could not be removed (${errorCode(cleanupError) ?? 'unknown error'})`
    }
    throw new AtomicWriteError(message, target, { cause: error instanceof AtomicWriteError ? error.cause : error })
  }
  await syncDirectory(dir)
}
