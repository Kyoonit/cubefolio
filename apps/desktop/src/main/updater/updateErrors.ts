// How a failure of electron-updater or of the network is told to the window (wave 10, wave U2).
// Pure: the HTTP status and the headers that matter are read from the error itself, so that a
// rate limit (HTTP 429, or 403 with Retry-After or an exhausted GitHub rate limit) gives the time
// the server asked to wait.
import type { UpdateErrorCode } from '@mas/contracts/ipc'

/** Bounds of a wait asked by the server: never sooner than 30 s, never later than 24 h. */
export const RATE_LIMIT_MIN_WAIT_MS = 30_000
export const RATE_LIMIT_MAX_WAIT_MS = 24 * 60 * 60 * 1000

/** The response headers a failed request keeps (lower-case names). */
export const KEPT_HEADERS = ['retry-after', 'x-ratelimit-remaining', 'x-ratelimit-reset'] as const

/** A failed fetch: `status` is the HTTP status when the server answered, `headers` its kept headers. */
export class FetchError extends Error {
  readonly status: number | null
  readonly headers: Readonly<Record<string, string>>
  constructor(message: string, status: number | null = null, headers: Readonly<Record<string, string>> = {}) {
    super(message)
    this.name = 'FetchError'
    this.status = status
    this.headers = headers
  }
}

export interface ClassifiedUpdateError {
  readonly code: UpdateErrorCode
  readonly message: string
  /**
   * For `rate-limited`: the time the server gave (Retry-After, or the rate limit's reset), bounded
   * to [30 s, 24 h] from now; null when it gave none (the normal retry schedule applies).
   */
  readonly retryAt: Date | null
}

const NETWORK_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'ENETUNREACH',
  'ENETDOWN',
  'EHOSTUNREACH',
  'EPIPE',
  'ERR_INTERNET_DISCONNECTED',
  'ERR_CONNECTION_RESET',
  'ERR_CONNECTION_REFUSED',
  'ERR_NAME_NOT_RESOLVED',
  'ERR_NETWORK_CHANGED',
  'ERR_TIMED_OUT',
])
const DISK_CODES = new Set(['EPERM', 'EACCES', 'EBUSY', 'ENOSPC', 'EMFILE', 'EROFS'])

const HEADERS_MARK = '\nHeaders: '

/**
 * The JSON object that starts at `from` (its `{`), strings respected; null when it does not close.
 * electron-updater's GitHub provider wraps an HttpError's stack into a longer message (the stack
 * frames, then the release feed's XML follow the headers), so the object is cut out, not the rest.
 */
function jsonObjectAt(text: string, from: number): string | null {
  if (text[from] !== '{') return null
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = from; i < text.length; i++) {
    const c = text[i]
    if (inString) {
      if (escaped) escaped = false
      else if (c === '\\') escaped = true
      else if (c === '"') inString = false
    } else if (c === '"') inString = true
    else if (c === '{') depth++
    else if (c === '}' && --depth === 0) return text.slice(from, i + 1)
  }
  return null
}

/**
 * The HTTP status of an HttpError that electron-updater wrapped into one of its own errors
 * (`ERR_UPDATER_LATEST_VERSION_NOT_FOUND`, then `ERR_UPDATER_INVALID_RELEASE_FEED`: GitHubProvider
 * asks `/releases/latest` on the stable channel and wraps its failure twice, keeping only the text
 * `HttpError: <status> …` and the headers). Null when the message holds none.
 */
function wrappedHttpStatus(message: unknown): number | null {
  if (typeof message !== 'string') return null
  const found = /\bHttpError: (\d{3})\b/.exec(message)
  return found === null ? null : Number(found[1])
}

/**
 * The kept headers of a failed request, lower-cased: from our FetchError (`headers`), or from
 * electron-updater's HttpError, whose message holds `\nHeaders: {json}`
 * (builder-util-runtime, httpExecutor.js, createHttpError), also once wrapped by the GitHub provider.
 */
export function errorHeaders(error: unknown): Record<string, string> {
  const e = (error ?? {}) as { headers?: unknown; message?: unknown }
  const found: Record<string, string> = {}
  const take = (source: unknown) => {
    if (typeof source !== 'object' || source === null) return
    for (const [name, value] of Object.entries(source as Record<string, unknown>)) {
      const key = name.toLowerCase()
      if (!(KEPT_HEADERS as readonly string[]).includes(key) || key in found) continue
      const first: unknown = Array.isArray(value) ? value[0] : value
      if (typeof first === 'string' || typeof first === 'number') found[key] = String(first).trim()
    }
  }
  take(e.headers)
  if (typeof e.message === 'string') {
    const at = e.message.indexOf(HEADERS_MARK)
    if (at >= 0) {
      const start = at + HEADERS_MARK.length
      const json = jsonObjectAt(e.message, start + /^\s*/.exec(e.message.slice(start))![0].length)
      try {
        if (json !== null) take(JSON.parse(json))
      } catch {
        // Not the JSON electron-updater writes: no header read.
      }
    }
  }
  return found
}

/** Retry-After as delta-seconds or HTTP-date; null when absent or unreadable. */
export function parseRetryAfter(value: string | undefined, now: Date): Date | null {
  if (value === undefined || value === '') return null
  if (/^\d+$/.test(value)) {
    // Beyond the longest wait kept, the exact number does not matter (and could overflow a Date).
    const seconds = Math.min(Number(value), RATE_LIMIT_MAX_WAIT_MS / 1000 + 1)
    return new Date(now.getTime() + seconds * 1000)
  }
  if (!/[A-Za-z]/.test(value)) return null
  const time = Date.parse(value)
  return Number.isNaN(time) ? null : new Date(time)
}

/** x-ratelimit-reset: epoch seconds; null when absent or unreadable. */
export function parseRateLimitReset(value: string | undefined): Date | null {
  if (value === undefined || !/^\d+$/.test(value)) return null
  const time = new Date(Number(value) * 1000)
  // A time past what a Date holds is still "later than 24 h": the longest wait, never an error.
  return Number.isNaN(time.getTime()) ? new Date(8.64e15) : time
}

/** A time asked by the server, kept within [30 s, 24 h] from now; always a valid date. */
export function boundRetryAt(at: Date, now: Date): Date {
  const asked = at.getTime()
  const wait = Number.isFinite(asked)
    ? Math.min(Math.max(asked - now.getTime(), RATE_LIMIT_MIN_WAIT_MS), RATE_LIMIT_MAX_WAIT_MS)
    : RATE_LIMIT_MAX_WAIT_MS
  return new Date(now.getTime() + wait)
}

/**
 * electron-updater found no release at all for the channel: on GitHub, the stable channel while only
 * pre-releases are published (`/releases/latest` names none). Nothing to offer, not a failure.
 */
export function isNothingPublished(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'ERR_UPDATER_NO_PUBLISHED_VERSIONS'
  )
}

/** Sorts a failure of electron-updater or of the network into the codes the window explains. */
export function classifyUpdateError(error: unknown, now: Date = new Date()): ClassifiedUpdateError {
  const e = (error ?? {}) as { code?: unknown; statusCode?: unknown; status?: unknown; message?: unknown }
  // The first line only: electron-updater's HttpError carries the request and the headers after it.
  const message =
    typeof e.message === 'string' && e.message !== '' ? e.message.split('\n')[0]!.slice(0, 400) : 'unknown error'
  const code = typeof e.code === 'string' ? e.code : ''
  const status =
    typeof e.statusCode === 'number'
      ? e.statusCode
      : typeof e.status === 'number'
        ? e.status
        : code.startsWith('ERR_UPDATER_')
          ? wrappedHttpStatus(e.message)
          : null
  const plain = (kind: UpdateErrorCode): ClassifiedUpdateError => ({ code: kind, message, retryAt: null })
  if (/sha512|checksum/i.test(message) || code === 'ERR_UPDATER_INVALID_SHA512') return plain('hash')
  if (status !== null && status > 0) {
    if (status === 429 || status === 403) {
      const headers = errorHeaders(error)
      const exhausted = headers['x-ratelimit-remaining'] === '0'
      if (status === 429 || 'retry-after' in headers || exhausted) {
        const asked = parseRetryAfter(headers['retry-after'], now) ?? parseRateLimitReset(headers['x-ratelimit-reset'])
        return { code: 'rate-limited', message, retryAt: asked === null ? null : boundRetryAt(asked, now) }
      }
      return plain('feed')
    }
    if (status === 404) return plain('feed')
    if (status >= 500 || status === 408) return plain('network')
    return plain('feed')
  }
  if (
    NETWORK_CODES.has(code) ||
    /net::|ENOTFOUND|ECONN|ETIMEDOUT|EAI_AGAIN|socket hang up|network|timed out/i.test(message)
  ) {
    return plain('network')
  }
  if (DISK_CODES.has(code)) return plain('install')
  if (code.startsWith('ERR_UPDATER_')) return plain('feed')
  return plain('unknown')
}
