// Verified downloads: every network access of the engine goes through here. Official hosts only
// (exact names, https, checked on every redirect hop), SHA-1 and size verified before a file takes
// its final name, resumable partial files, bounded parallelism.
//
// The final write is "download to <path>.part, verify, rename": that is this module's atomic
// replacement (a reader never sees a file that was not verified). atomicWrite.ts is not used here
// because a resumable download needs a stable partial file that outlives a crash.
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, open, rename as fsRename, rm, stat, statfs as fsStatfs } from 'node:fs/promises'
import { dirname, isAbsolute } from 'node:path'
import { errorCode } from '../platform/atomicWrite.ts'
import { createLogger, type Logger } from '../platform/logger.ts'
import type { Downloader, DownloadItem, DownloadOptions, DownloadProgress, DownloadReport } from './types.ts'
import { assertOfficialUrl, DisallowedHostError } from './officialHosts.ts'

/** Redirect hops followed for one request. The sixth redirect is refused. */
export const MAX_REDIRECTS = 5

/**
 * Free space kept in reserve on top of the bytes to download: the volume must offer at least
 * total + 256 MiB (temporary files, the game's own writes, a disk that fills while we work).
 */
export const DISK_SPACE_MARGIN_BYTES = 256 * 1024 * 1024

/** Largest document fetchText accepts: 16 MiB (a version manifest is about 0.5 MiB). */
export const MAX_TEXT_BYTES = 16 * 1024 * 1024

/** One failed attempt, as listed by DownloadError. */
export interface DownloadAttempt {
  readonly url: string
  /** 1-based number of the attempt on this URL. */
  readonly attempt: number
  readonly reason: string
}

export class DownloadError extends Error {
  /** The destination file, or null for fetchText. */
  readonly path: string | null
  readonly attempts: readonly DownloadAttempt[]

  constructor(message: string, path: string | null, attempts: readonly DownloadAttempt[], options?: ErrorOptions) {
    super(message, options)
    this.name = 'DownloadError'
    this.path = path
    this.attempts = attempts
  }
}

function formatMiB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
}

export class InsufficientSpaceError extends Error {
  readonly requiredBytes: number
  readonly availableBytes: number
  /** A folder on the volume that is too full. */
  readonly directory: string

  constructor(requiredBytes: number, availableBytes: number, directory: string) {
    super(
      `Not enough free disk space for ${directory}: ${formatMiB(requiredBytes)} needed ` +
        `(including a ${formatMiB(DISK_SPACE_MARGIN_BYTES)} safety margin), ${formatMiB(availableBytes)} available. ` +
        'Free some space and retry.',
    )
    this.name = 'InsufficientSpaceError'
    this.requiredBytes = requiredBytes
    this.availableBytes = availableBytes
    this.directory = directory
  }
}

export interface FileSystemStats {
  readonly bavail: number | bigint
  readonly bsize: number | bigint
}

export interface DownloaderOptions {
  /** Default: the global fetch. Tests inject one that maps official URLs to a local server. */
  readonly fetch?: typeof globalThis.fetch
  /** Files downloaded at the same time. Default: 8. */
  readonly concurrency?: number
  /** Attempts on each URL before the next one is tried. Default: 3. */
  readonly attemptsPerUrl?: number
  /** A request that receives nothing for this long is cut. Default: 30 000 ms. */
  readonly idleTimeoutMs?: number
  /** Pause before attempt n on a URL is (n - 1) x retryDelayMs. Default: 300 ms. */
  readonly retryDelayMs?: number
  /** Largest document fetchText accepts. Default: MAX_TEXT_BYTES. */
  readonly maxTextBytes?: number
  /** Minimum time between two progress events (the last one is always sent). Default: 100 ms. */
  readonly progressIntervalMs?: number
  /** Attempts of the final rename while an antivirus holds the file. Default: 8. */
  readonly renameAttempts?: number
  /** Pause before rename attempt n is n x renameRetryDelayMs. Default: 100 ms. */
  readonly renameRetryDelayMs?: number
  readonly logger?: Logger
  /** Clock in epoch milliseconds, used to space progress events. */
  readonly now?: () => number
  /** Replaces fs.rename (tests). */
  readonly rename?: (from: string, to: string) => Promise<void>
  /** Replaces fs.statfs (tests). */
  readonly statfs?: (path: string) => Promise<FileSystemStats>
}

// ---------------------------------------------------------------------------------------------

const LOCKED_CODES = new Set(['EBUSY', 'EPERM', 'EACCES'])
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])
const SHA1_PATTERN = /^[0-9a-f]{40}$/i

function describe(error: unknown): string {
  if (error instanceof Error) {
    const code = errorCode(error)
    return code === undefined ? error.message : `${error.message} (${code})`
  }
  return String(error)
}

function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true
}

function abortReason(signal: AbortSignal | undefined): Error {
  return signal?.reason instanceof Error ? signal.reason : new DOMException('The operation was aborted', 'AbortError')
}

function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
  if (isAborted(signal)) return Promise.reject(abortReason(signal))
  if (ms <= 0) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer)
      reject(abortReason(signal))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/** A failure that no other attempt or URL can fix (local disk problem, oversized text). */
class FatalItemError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'FatalItemError'
  }
}

class HttpStatusError extends Error {
  readonly status: number

  constructor(status: number, url: string) {
    super(`HTTP ${status} for ${url}`)
    this.name = 'HttpStatusError'
    this.status = status
  }
}

/** True when trying the same URL again can help. */
function isTransient(error: unknown): boolean {
  if (error instanceof DisallowedHostError || error instanceof FatalItemError) return false
  if (error instanceof HttpStatusError) return error.status >= 500 || error.status === 408 || error.status === 429
  return true
}

interface RequestScope {
  readonly signal: AbortSignal
  /** Called whenever data arrives: restarts the inactivity timer. */
  touch(): void
  end(): void
  timedOut(): boolean
}

/** One abort signal that fires on the caller's abort or after `idleMs` without activity. */
function openScope(outer: AbortSignal | undefined, idleMs: number, label: string): RequestScope {
  const controller = new AbortController()
  let fired = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const arm = () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      fired = true
      controller.abort(new Error(`no data received from ${label} for ${idleMs} ms`))
    }, idleMs)
  }
  const onOuterAbort = () => controller.abort(outer === undefined ? undefined : abortReason(outer))
  if (isAborted(outer)) onOuterAbort()
  else outer?.addEventListener('abort', onOuterAbort, { once: true })
  arm()
  return {
    signal: controller.signal,
    touch: arm,
    end: () => {
      clearTimeout(timer)
      outer?.removeEventListener('abort', onOuterAbort)
    },
    timedOut: () => fired,
  }
}

async function sha1OfFile(path: string): Promise<string> {
  const hash = createHash('sha1')
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

/** Size of a regular file, null when absent. */
async function fileSize(path: string): Promise<number | null> {
  try {
    const info = await stat(path)
    if (!info.isFile()) throw new DownloadError(`${path} exists but is not a file`, path, [])
    return info.size
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return null
    throw error
  }
}

function parseContentRange(value: string | null): { start: number; total: number | null } | null {
  const match = value === null ? null : /^bytes (\d+)-(\d+)\/(\d+|\*)$/.exec(value.trim())
  if (match === null) return null
  return { start: Number(match[1]), total: match[3] === '*' ? null : Number(match[3]) }
}

/** The deepest existing folder of `path` (the volume that will receive the file). */
async function nearestExisting(path: string): Promise<string> {
  let current = path
  for (;;) {
    try {
      if ((await stat(current)).isDirectory()) return current
    } catch (error) {
      if (errorCode(error) !== 'ENOENT') throw error
    }
    const parent = dirname(current)
    if (parent === current) return current
    current = parent
  }
}

interface PoolResult {
  readonly failed: boolean
  readonly firstError: unknown
}

/** Runs `worker` on every entry with at most `limit` in parallel; stops starting new ones on failure. */
async function runPool<T>(
  entries: readonly T[],
  limit: number,
  worker: (entry: T) => Promise<void>,
  onFailure: () => void,
): Promise<PoolResult> {
  let next = 0
  let failed = false
  let firstError: unknown
  const run = async () => {
    while (!failed && next < entries.length) {
      const entry = entries[next++]!
      try {
        await worker(entry)
      } catch (error) {
        if (!failed) {
          failed = true
          firstError = error
          onFailure()
        }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, entries.length) }, run))
  return { failed, firstError }
}

// ---------------------------------------------------------------------------------------------

export function createDownloader(options: DownloaderOptions = {}): Downloader {
  const fetchFn = options.fetch ?? globalThis.fetch
  const concurrency = Math.max(1, options.concurrency ?? 8)
  const attemptsPerUrl = Math.max(1, options.attemptsPerUrl ?? 3)
  const idleTimeoutMs = options.idleTimeoutMs ?? 30_000
  const retryDelayMs = options.retryDelayMs ?? 300
  const maxTextBytes = options.maxTextBytes ?? MAX_TEXT_BYTES
  const progressIntervalMs = options.progressIntervalMs ?? 100
  const renameAttempts = Math.max(1, options.renameAttempts ?? 8)
  const renameRetryDelayMs = options.renameRetryDelayMs ?? 100
  const now = options.now ?? Date.now
  const rename = options.rename ?? fsRename
  const statfs = options.statfs ?? ((path: string) => fsStatfs(path))
  const logger = options.logger ?? createLogger({ scope: 'minecraft.download', sink: () => {} })

  /** GET with manual redirects: every hop is checked against the official hosts. */
  async function request(url: string, headers: Record<string, string>, scope: RequestScope): Promise<Response> {
    let current = url
    for (let hop = 0; ; hop++) {
      assertOfficialUrl(current)
      const response = await fetchFn(current, { redirect: 'manual', headers, signal: scope.signal })
      scope.touch()
      const location = response.headers.get('location')
      if (REDIRECT_STATUSES.has(response.status) && location !== null) {
        await response.body?.cancel().catch(() => {})
        if (hop >= MAX_REDIRECTS) throw new Error(`more than ${MAX_REDIRECTS} redirects from ${url}`)
        current = new URL(location, current).href
        continue
      }
      return response
    }
  }

  async function renameWithRetry(from: string, to: string, signal: AbortSignal | undefined): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await rename(from, to)
        return
      } catch (error) {
        const code = errorCode(error)
        if (code === undefined || !LOCKED_CODES.has(code) || attempt >= renameAttempts) {
          throw new FatalItemError(
            `could not move the verified file into place after ${attempt} attempt(s) (${code ?? 'unknown error'}); ` +
              'an antivirus or another program may be holding it',
            { cause: error },
          )
        }
        await sleep(renameRetryDelayMs * attempt, signal)
      }
    }
  }

  /** One attempt on one URL. Resolves with the size of the verified file now at item.path. */
  async function attemptOnce(
    item: DownloadItem,
    url: string,
    outer: AbortSignal | undefined,
    addBytes: (n: number) => void,
  ): Promise<number> {
    const part = `${item.path}.part`
    const scope = openScope(outer, idleTimeoutMs, url)
    let counted = 0
    try {
      const partSize = await fileSize(part)
      let offset = partSize ?? 0
      // Only a partial file that exists can be complete: without one, a zero-byte item is fetched.
      let hasPart = partSize !== null
      if (item.size !== undefined && offset > item.size) {
        await rm(part, { force: true })
        offset = 0
        hasPart = false
      }
      if (hasPart && item.size !== undefined && offset === item.size) {
        // A complete partial file (cut after the last byte): verify it without a request.
        counted += offset
        addBytes(offset)
      } else {
        let append = false
        let response: Response
        for (;;) {
          response = await request(url, offset > 0 ? { Range: `bytes=${offset}-` } : {}, scope)
          if (offset > 0 && response.status === 416) {
            await response.body?.cancel().catch(() => {})
            await rm(part, { force: true })
            offset = 0
            continue
          }
          if (!response.ok) {
            await response.body?.cancel().catch(() => {})
            throw new HttpStatusError(response.status, url)
          }
          if (offset > 0 && response.status === 206) {
            const range = parseContentRange(response.headers.get('content-range'))
            const consistent =
              range !== null &&
              range.start === offset &&
              (range.total === null || item.size === undefined || range.total === item.size)
            if (!consistent) {
              logger.warn('inconsistent Content-Range, restarting from zero', { url, offset })
              await response.body?.cancel().catch(() => {})
              await rm(part, { force: true })
              offset = 0
              continue
            }
            append = true
          } else {
            // A fresh start, or a server that ignored Range and sent the whole file.
            offset = 0
          }
          break
        }
        if (append) {
          counted += offset
          addBytes(offset)
        }
        const handle = await open(part, append ? 'a' : 'w')
        try {
          if (response.body !== null) {
            for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
              scope.touch()
              await handle.write(chunk)
              counted += chunk.byteLength
              addBytes(chunk.byteLength)
            }
          }
        } finally {
          await handle.close()
        }
      }

      const written = (await fileSize(part)) ?? 0
      if (item.size !== undefined && written < item.size) {
        // Kept on purpose: the next attempt resumes from here.
        throw new Error(`incomplete download: ${written} of ${item.size} bytes`)
      }
      if (item.size !== undefined && written > item.size) {
        await rm(part, { force: true })
        throw new Error(`too many bytes: ${written}, expected ${item.size}`)
      }
      const actual = await sha1OfFile(part)
      if (actual !== item.sha1.toLowerCase()) {
        await rm(part, { force: true })
        throw new Error(`SHA-1 mismatch: got ${actual}, expected ${item.sha1.toLowerCase()}`)
      }
      await renameWithRetry(part, item.path, outer)
      return written
    } catch (error) {
      addBytes(-counted)
      if (isAborted(outer)) throw abortReason(outer)
      if (scope.timedOut()) throw new Error(`no data received from ${url} for ${idleTimeoutMs} ms`, { cause: error })
      throw error
    } finally {
      scope.end()
    }
  }

  /** Tries every URL in order, each up to attemptsPerUrl times. Throws DownloadError at the end. */
  async function downloadItem(
    item: DownloadItem,
    signal: AbortSignal | undefined,
    addBytes: (n: number) => void,
  ): Promise<number> {
    await mkdir(dirname(item.path), { recursive: true })
    const attempts: DownloadAttempt[] = []
    urls: for (const url of item.urls) {
      for (let attempt = 1; attempt <= attemptsPerUrl; attempt++) {
        if (attempt > 1) await sleep(retryDelayMs * (attempt - 1), signal)
        if (isAborted(signal)) throw abortReason(signal)
        try {
          return await attemptOnce(item, url, signal, addBytes)
        } catch (error) {
          if (isAborted(signal)) throw abortReason(signal)
          attempts.push({ url, attempt, reason: describe(error) })
          logger.warn('download attempt failed', { path: item.path, url, attempt, error })
          if (error instanceof FatalItemError) break urls
          if (!isTransient(error)) continue urls
        }
      }
    }
    const summary = attempts.map((a) => `${a.url} (attempt ${a.attempt}): ${a.reason}`).join('; ')
    throw new DownloadError(
      `Could not download ${item.path} after ${attempts.length} attempt(s): ${summary || 'no usable URL'}`,
      item.path,
      attempts,
    )
  }

  function validate(items: readonly DownloadItem[]): DownloadItem[] {
    const byPath = new Map<string, DownloadItem>()
    for (const item of items) {
      const refuse = (reason: string) => new DownloadError(`Refused download item: ${reason}`, item.path, [])
      if (!isAbsolute(item.path)) throw refuse(`the path must be absolute: ${item.path}`)
      if (!SHA1_PATTERN.test(item.sha1)) throw refuse(`invalid SHA-1 for ${item.path}`)
      if (item.urls.length === 0) throw refuse(`no URL for ${item.path}`)
      if (item.size !== undefined && (!Number.isSafeInteger(item.size) || item.size < 0)) {
        throw refuse(`invalid size for ${item.path}`)
      }
      const known = byPath.get(item.path)
      if (known === undefined) byPath.set(item.path, item)
      else if (known.sha1.toLowerCase() !== item.sha1.toLowerCase()) {
        throw refuse(`${item.path} is listed twice with different SHA-1`)
      }
    }
    return [...byPath.values()]
  }

  async function checkSpace(missing: readonly DownloadItem[]): Promise<void> {
    const perVolume = new Map<number | bigint, { bytes: number; directory: string }>()
    for (const item of missing) {
      if (item.size === undefined) continue
      const directory = await nearestExisting(dirname(item.path))
      const volume = (await stat(directory)).dev
      const entry = perVolume.get(volume) ?? { bytes: 0, directory }
      entry.bytes += item.size
      perVolume.set(volume, entry)
    }
    for (const { bytes, directory } of perVolume.values()) {
      let available: number
      try {
        const stats = await statfs(directory)
        available = Number(stats.bavail) * Number(stats.bsize)
      } catch (error) {
        logger.warn('free disk space unknown, check skipped', { directory, error })
        continue
      }
      const required = bytes + DISK_SPACE_MARGIN_BYTES
      if (available < required) throw new InsufficientSpaceError(required, available, directory)
    }
  }

  async function ensure(items: readonly DownloadItem[], opts: DownloadOptions = {}): Promise<DownloadReport> {
    const unique = validate(items)
    const outer = opts.signal
    if (isAborted(outer)) throw abortReason(outer)
    const inner = new AbortController()
    const onOuterAbort = () => inner.abort(abortReason(outer))
    outer?.addEventListener('abort', onOuterAbort, { once: true })

    try {
      // 1. What is already there and right?
      const keptSizes = new Map<DownloadItem, number>()
      const missing: DownloadItem[] = []
      const scan = await runPool(
        unique,
        concurrency,
        async (item) => {
          const size = await fileSize(item.path)
          if (size === null) {
            missing.push(item)
            return
          }
          if (
            (item.size === undefined || item.size === size) &&
            (await sha1OfFile(item.path)) === item.sha1.toLowerCase()
          ) {
            keptSizes.set(item, size)
            return
          }
          logger.warn('existing file is damaged, removing it', { path: item.path })
          try {
            await rm(item.path, { force: true })
          } catch (error) {
            throw new DownloadError(
              `Could not remove the damaged file ${item.path}: ${describe(error)}`,
              item.path,
              [],
              {
                cause: error,
              },
            )
          }
          missing.push(item)
        },
        () => inner.abort(),
      )
      if (scan.failed) throw isAborted(outer) ? abortReason(outer) : scan.firstError

      // 2. Room for the rest?
      await checkSpace(missing)

      // 3. Download what is missing.
      let doneFiles = keptSizes.size
      let doneBytes = [...keptSizes.values()].reduce((sum, n) => sum + n, 0)
      let downloadedFiles = 0
      let downloadedBytes = 0
      const sizesKnown = missing.every((item) => item.size !== undefined)
      const totalBytes = sizesKnown ? doneBytes + missing.reduce((sum, item) => sum + (item.size ?? 0), 0) : null
      let lastEmit = Number.NEGATIVE_INFINITY
      const emit = (force: boolean) => {
        if (opts.onProgress === undefined) return
        const time = now()
        if (!force && time - lastEmit < progressIntervalMs) return
        lastEmit = time
        const progress: DownloadProgress = {
          phase: opts.phase ?? 'download',
          doneFiles,
          totalFiles: unique.length,
          doneBytes,
          totalBytes,
        }
        try {
          opts.onProgress(progress)
        } catch (error) {
          logger.warn('progress listener threw', { error })
        }
      }
      emit(false)

      const result = await runPool(
        missing,
        concurrency,
        async (item) => {
          const size = await downloadItem(item, inner.signal, (n) => {
            doneBytes += n
            emit(false)
          })
          downloadedFiles++
          downloadedBytes += size
          doneFiles++
          emit(false)
        },
        () => inner.abort(),
      )
      if (result.failed) throw isAborted(outer) ? abortReason(outer) : result.firstError
      emit(true)
      return { downloadedFiles, downloadedBytes, keptFiles: keptSizes.size }
    } finally {
      outer?.removeEventListener('abort', onOuterAbort)
    }
  }

  async function fetchTextOnce(url: string, outer: AbortSignal | undefined): Promise<string> {
    const scope = openScope(outer, idleTimeoutMs, url)
    try {
      const response = await request(url, {}, scope)
      if (!response.ok) {
        await response.body?.cancel().catch(() => {})
        throw new HttpStatusError(response.status, url)
      }
      const declared = Number(response.headers.get('content-length') ?? Number.NaN)
      if (declared > maxTextBytes) {
        await response.body?.cancel().catch(() => {})
        throw new FatalItemError(`${url} is ${declared} bytes, more than the ${maxTextBytes} bytes allowed`)
      }
      const chunks: Uint8Array[] = []
      let total = 0
      if (response.body !== null) {
        for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
          scope.touch()
          total += chunk.byteLength
          if (total > maxTextBytes) {
            throw new FatalItemError(`${url} is larger than the ${maxTextBytes} bytes allowed`)
          }
          chunks.push(chunk)
        }
      }
      return new TextDecoder('utf-8').decode(Buffer.concat(chunks))
    } catch (error) {
      if (isAborted(outer)) throw abortReason(outer)
      if (scope.timedOut()) throw new Error(`no data received from ${url} for ${idleTimeoutMs} ms`, { cause: error })
      throw error
    } finally {
      scope.end()
    }
  }

  async function fetchText(url: string, opts: { readonly signal?: AbortSignal } = {}): Promise<string> {
    const attempts: DownloadAttempt[] = []
    for (let attempt = 1; attempt <= attemptsPerUrl; attempt++) {
      if (attempt > 1) await sleep(retryDelayMs * (attempt - 1), opts.signal)
      try {
        return await fetchTextOnce(url, opts.signal)
      } catch (error) {
        if (error instanceof DisallowedHostError || isAborted(opts.signal)) throw error
        attempts.push({ url, attempt, reason: describe(error) })
        logger.warn('text fetch failed', { url, attempt, error })
        if (!isTransient(error)) break
      }
    }
    const summary = attempts.map((a) => `attempt ${a.attempt}: ${a.reason}`).join('; ')
    throw new DownloadError(`Could not fetch ${url}: ${summary}`, null, attempts)
  }

  return { ensure, fetchText }
}
