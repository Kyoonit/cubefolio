import type { IncomingMessage } from 'node:http'
import { createHttpError, newError } from 'builder-util-runtime'
import { describe, expect, it } from 'vitest'
import {
  FetchError,
  RATE_LIMIT_MAX_WAIT_MS,
  RATE_LIMIT_MIN_WAIT_MS,
  classifyUpdateError,
  errorHeaders,
  parseRetryAfter,
} from '../../../src/main/updater/updateErrors.ts'

const NOW = new Date('2026-12-04T10:00:00.000Z')

/**
 * The error GitHubProvider (electron-updater 6.8) throws on the stable channel when
 * `/releases/latest` fails: the HttpError wrapped by getLatestTagName, then by getLatestVersion,
 * each time with its stack, then the release feed's XML.
 */
function wrappedByGithubProvider(inner: Error): Error {
  const once = newError(
    `Unable to find latest version on GitHub (https://github.com/x/y/releases/latest), please ensure a production release exists: ${inner.stack ?? inner.message}`,
    'ERR_UPDATER_LATEST_VERSION_NOT_FOUND',
  )
  return newError(
    `Cannot parse releases feed: ${once.stack ?? once.message},
XML:
<feed><entry>{"a": 1}</entry></feed>`,
    'ERR_UPDATER_INVALID_RELEASE_FEED',
  )
}

/** electron-updater's own HttpError, built the way builder-util-runtime builds it. */
function httpError(status: number, headers: Record<string, string | string[]>): Error {
  const response = { statusCode: status, statusMessage: 'Refused', headers } as unknown as IncomingMessage
  return createHttpError(response, { method: 'GET', url: 'https://github.com/x/y/releases/latest' })
}

describe('classifyUpdateError', () => {
  it('reads Retry-After in seconds from the headers inside an electron-updater HttpError', () => {
    const error = httpError(429, { 'retry-after': '120', 'content-type': 'text/html' })
    expect(error.message).toContain('\nHeaders: ')
    const result = classifyUpdateError(error, NOW)
    expect(result.code).toBe('rate-limited')
    expect(result.retryAt?.toISOString()).toBe('2026-12-04T10:02:00.000Z')
    // Only the first line is shown: neither the request nor the headers.
    expect(result.message).toBe('429 Refused')
  })

  it('reads Retry-After as an HTTP date', () => {
    const error = new FetchError('HTTP 429', 429, { 'retry-after': 'Fri, 04 Dec 2026 11:00:00 GMT' })
    expect(classifyUpdateError(error, NOW).retryAt?.toISOString()).toBe('2026-12-04T11:00:00.000Z')
  })

  it('bounds the wait to [30 s, 24 h]', () => {
    const soon = classifyUpdateError(new FetchError('HTTP 429', 429, { 'retry-after': '1' }), NOW)
    expect(soon.retryAt!.getTime() - NOW.getTime()).toBe(RATE_LIMIT_MIN_WAIT_MS)
    const late = classifyUpdateError(new FetchError('HTTP 429', 429, { 'retry-after': '999999' }), NOW)
    expect(late.retryAt!.getTime() - NOW.getTime()).toBe(RATE_LIMIT_MAX_WAIT_MS)
    const past = classifyUpdateError(
      new FetchError('HTTP 429', 429, { 'retry-after': 'Thu, 03 Dec 2026 10:00:00 GMT' }),
      NOW,
    )
    expect(past.retryAt!.getTime() - NOW.getTime()).toBe(RATE_LIMIT_MIN_WAIT_MS)
  })

  it('reads the status and Retry-After of an HttpError that the GitHub provider wrapped twice', () => {
    const rateLimited = classifyUpdateError(wrappedByGithubProvider(httpError(429, { 'retry-after': '120' })), NOW)
    expect(rateLimited.code).toBe('rate-limited')
    expect(rateLimited.retryAt?.toISOString()).toBe('2026-12-04T10:02:00.000Z')
    const exhausted = wrappedByGithubProvider(
      httpError(403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(NOW.getTime() / 1000 + 600) }),
    )
    expect(classifyUpdateError(exhausted, NOW)).toMatchObject({ code: 'rate-limited' })
    expect(classifyUpdateError(exhausted, NOW).retryAt?.toISOString()).toBe('2026-12-04T10:10:00.000Z')
    expect(classifyUpdateError(wrappedByGithubProvider(httpError(503, {})), NOW).code).toBe('network')
    expect(classifyUpdateError(wrappedByGithubProvider(httpError(404, {})), NOW).code).toBe('feed')
    // A wrapped error without an HttpError inside stays a feed error.
    expect(
      classifyUpdateError(newError('Cannot parse releases feed: bad XML', 'ERR_UPDATER_INVALID_RELEASE_FEED'), NOW)
        .code,
    ).toBe('feed')
  })

  it('never gives an invalid time, whatever the server sends', () => {
    for (const headers of [{ 'retry-after': '9000000000000' }, { 'retry-after': '9'.repeat(400) }]) {
      const result = classifyUpdateError(new FetchError('HTTP 429', 429, headers), NOW)
      expect(result.retryAt!.getTime() - NOW.getTime()).toBe(RATE_LIMIT_MAX_WAIT_MS)
    }
    const reset = classifyUpdateError(
      new FetchError('HTTP 403', 403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '99999999999999999' }),
      NOW,
    )
    expect(reset.retryAt!.getTime() - NOW.getTime()).toBe(RATE_LIMIT_MAX_WAIT_MS)
  })

  it('gives no time for a 429 without one: the normal schedule applies', () => {
    const result = classifyUpdateError(httpError(429, {}), NOW)
    expect(result).toMatchObject({ code: 'rate-limited', retryAt: null })
  })

  it('treats a 403 as a rate limit only with Retry-After or an exhausted limit', () => {
    const reset = String(Math.floor(NOW.getTime() / 1000) + 600)
    const exhausted = classifyUpdateError(
      httpError(403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset }),
      NOW,
    )
    expect(exhausted.code).toBe('rate-limited')
    expect(exhausted.retryAt?.toISOString()).toBe('2026-12-04T10:10:00.000Z')
    expect(classifyUpdateError(new FetchError('HTTP 403', 403, { 'retry-after': '60' }), NOW).code).toBe('rate-limited')
    expect(classifyUpdateError(httpError(403, { 'x-ratelimit-remaining': '12' }), NOW)).toMatchObject({
      code: 'feed',
      retryAt: null,
    })
    expect(classifyUpdateError(new FetchError('HTTP 403', 403), NOW).code).toBe('feed')
  })

  it('keeps the other classes', () => {
    expect(classifyUpdateError(httpError(503, {}), NOW).code).toBe('network')
    expect(classifyUpdateError(httpError(404, {}), NOW).code).toBe('feed')
    expect(classifyUpdateError(Object.assign(new Error('x'), { code: 'ECONNRESET' }), NOW).code).toBe('network')
    expect(classifyUpdateError(Object.assign(new Error('x'), { code: 'ENOSPC' }), NOW).code).toBe('install')
    expect(classifyUpdateError(new Error('sha512 checksum mismatch'), NOW).code).toBe('hash')
    expect(classifyUpdateError(new Error('strange'), NOW).code).toBe('unknown')
    expect(classifyUpdateError(null, NOW)).toEqual({ code: 'unknown', message: 'unknown error', retryAt: null })
  })
})

describe('errorHeaders and parseRetryAfter', () => {
  it('keeps only the rate limit headers, lower-cased, first value of a list', () => {
    expect(errorHeaders(httpError(429, { 'Retry-After': ['30', '40'], 'set-cookie': 'a' }))).toEqual({
      'retry-after': '30',
    })
    expect(errorHeaders(new Error('no headers here'))).toEqual({})
    expect(errorHeaders(new Error('429\nHeaders: {not json'))).toEqual({})
  })

  it('refuses what is neither seconds nor a date', () => {
    expect(parseRetryAfter('soon', NOW)).toBeNull()
    expect(parseRetryAfter('-5', NOW)).toBeNull()
    expect(parseRetryAfter(undefined, NOW)).toBeNull()
  })
})
