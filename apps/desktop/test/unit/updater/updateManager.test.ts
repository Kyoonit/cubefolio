import type { IncomingMessage } from 'node:http'
import { createHttpError } from 'builder-util-runtime'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FetchError } from '../../../src/main/updater/updateErrors.ts'
import { DOWNLOAD_STALL_MS, MAX_DOWNLOAD_RESUMES, RETRY_DELAYS_MS } from '../../../src/main/updater/updateManager.ts'
import {
  MIRROR,
  PRIMARY,
  createHarness,
  githubSignatureUrl,
  memoryRecord,
  serveSignature,
  updateInfo,
  type Harness,
} from './harness.ts'

const NOW = new Date('2026-12-04T10:00:00.000Z')
const FILE = 'C:\\cache\\pending\\Cubefolio-Setup-1.1.0.exe'

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})
afterEach(() => {
  vi.useRealTimers()
})

const flush = () => vi.advanceTimersByTimeAsync(0)

/** The primary feed offers `version`, signed. */
async function offer(h: Harness, version = '1.1.0') {
  const outcome = updateInfo(version)
  h.port.onCheck = () => Promise.resolve(outcome)
  serveSignature(h, githubSignatureUrl(version), outcome)
  await h.manager.check()
  return outcome
}

/** Offered, then downloaded with the right SHA-512. */
async function downloaded(h: Harness) {
  const outcome = await offer(h)
  const running = h.manager.download()
  await flush()
  h.hashes.set(FILE, outcome.updateInfo.sha512!)
  h.port.downloads[0]!.resolve(FILE)
  await running
  expect(h.manager.status().phase).toBe('downloaded')
  return outcome
}

function rateLimited(status: number, headers: Record<string, string>): Error {
  return createHttpError({ statusCode: status, statusMessage: 'Too Many', headers } as unknown as IncomingMessage)
}

describe('checking (existing behaviour)', () => {
  it('offers a signed newer version from the primary feed, signature read from the release asset', async () => {
    const parseNotes = vi.fn(() => ({
      notes: { entries: [{ version: '1.1.0', blocks: [] }], complete: true, truncated: false },
      links: new Map([['1.1.0', ['https://example.org/a']]]),
    }))
    const h = createHarness({ deps: { parseNotes } })
    await offer(h)
    const state = h.manager.status()
    expect(state.phase).toBe('available')
    expect(state.available).toMatchObject({ version: '1.1.0', source: 'primary', prerelease: false })
    expect(state.available?.notes.entries).toHaveLength(1)
    expect(state.installFailure).toBeNull()
    expect(parseNotes).toHaveBeenCalledWith(undefined, '1.0.0', '1.1.0')
    expect(h.fetched).toEqual(['https://github.com/Kyoonit/cubefolio/releases/download/v1.1.0/latest.yml.sig'])
    expect(h.manager.noteLink('1.1.0', 0)).toBe('https://example.org/a')
    expect(h.manager.noteLink('1.1.0', 1)).toBeNull()
    expect(h.manager.noteLink('1.0.5', 0)).toBeNull()
  })

  it('never offers a version that is not newer (D-108)', async () => {
    const h = createHarness({ installed: '1.1.0' })
    await offer(h, '1.1.0')
    expect(h.manager.status().phase).toBe('up-to-date')
    expect(h.fetched).toEqual([])
    expect(h.manager.noteLink('1.1.0', 0)).toBeNull()
  })

  it('refuses an update whose signature is missing', async () => {
    const h = createHarness()
    h.port.onCheck = () => Promise.resolve(updateInfo('1.1.0'))
    await h.manager.check()
    expect(h.manager.status().error?.code).toBe('signature')
    expect(h.manager.status().nextRetryAt).toBeNull()
  })

  it('retries a network failure on the schedule', async () => {
    const h = createHarness()
    h.port.onCheck = () => Promise.reject(Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }))
    await h.manager.check()
    expect(h.manager.status().error?.code).toBe('network')
    expect(h.manager.status().nextRetryAt).toBe(new Date(NOW.getTime() + RETRY_DELAYS_MS[0]).toISOString())
  })
})

describe('download watchdog', () => {
  it('cancels a download that stalls and starts it again at once, counting the resumption', async () => {
    const h = createHarness()
    const outcome = await offer(h)
    const running = h.manager.download()
    await flush()
    expect(h.port.downloads).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(DOWNLOAD_STALL_MS)
    expect(h.port.cancels).toBe(1)
    expect(h.port.downloads).toHaveLength(2)
    expect(h.manager.status().progress?.resumes).toBe(1)
    h.port.progress(500)
    expect(h.manager.status().progress).toMatchObject({ transferred: 500, resumes: 1 })
    h.hashes.set(FILE, outcome.updateInfo.sha512!)
    h.port.downloads[1]!.resolve(FILE)
    await running
    expect(h.manager.status().phase).toBe('downloaded')
    expect(h.logs.some((line) => line.includes('stalled: started again (1 of 3)'))).toBe(true)
  })

  it('a progress event starts the 60 s again', async () => {
    const h = createHarness()
    await offer(h)
    void h.manager.download()
    await flush()
    await vi.advanceTimersByTimeAsync(DOWNLOAD_STALL_MS - 1000)
    h.port.progress(100)
    await vi.advanceTimersByTimeAsync(DOWNLOAD_STALL_MS - 1000)
    expect(h.port.cancels).toBe(0)
    await vi.advanceTimersByTimeAsync(1000)
    expect(h.port.cancels).toBe(1)
  })

  it('ends with `stalled` after three resumptions, retried on the network schedule', async () => {
    const h = createHarness()
    await offer(h)
    const running = h.manager.download()
    await flush()
    for (let i = 0; i <= MAX_DOWNLOAD_RESUMES; i += 1) await vi.advanceTimersByTimeAsync(DOWNLOAD_STALL_MS)
    await running
    expect(h.port.cancels).toBe(MAX_DOWNLOAD_RESUMES + 1)
    expect(h.port.downloads).toHaveLength(MAX_DOWNLOAD_RESUMES + 1)
    const state = h.manager.status()
    expect(state.phase).toBe('error')
    expect(state.error?.code).toBe('stalled')
    expect(state.progress).toBeNull()
    expect(state.nextRetryAt).toBe(new Date(Date.now() + RETRY_DELAYS_MS[0]).toISOString())
  })

  it('stops waiting for a cancelled download that never ends', async () => {
    const h = createHarness()
    await offer(h)
    h.port.cancelRejects = false
    const running = h.manager.download()
    await flush()
    await vi.advanceTimersByTimeAsync(DOWNLOAD_STALL_MS * 2)
    await running
    expect(h.port.downloads).toHaveLength(1)
    expect(h.manager.status().error?.code).toBe('stalled')
  })

  it('dispose clears the watchdog', async () => {
    const h = createHarness()
    await offer(h)
    void h.manager.download()
    await flush()
    h.manager.dispose()
    await vi.advanceTimersByTimeAsync(DOWNLOAD_STALL_MS * 3)
    expect(h.port.cancels).toBe(0)
  })
})

describe('rate limits', () => {
  it('waits for Retry-After without any request, a manual check included', async () => {
    const h = createHarness()
    h.port.onCheck = () => Promise.reject(rateLimited(429, { 'retry-after': '600' }))
    await h.manager.check()
    const until = new Date(NOW.getTime() + 600_000).toISOString()
    expect(h.manager.status()).toMatchObject({ phase: 'error', nextRetryAt: until })
    expect(h.manager.status().error).toMatchObject({ code: 'rate-limited' })
    expect(h.manager.status().error?.message).toContain(until)

    await vi.advanceTimersByTimeAsync(60_000)
    const again = await h.manager.check()
    expect(h.port.checkedFeeds).toHaveLength(1)
    expect(again).toMatchObject({ phase: 'error', nextRetryAt: until, error: { code: 'rate-limited' } })

    const outcome = updateInfo('1.1.0')
    h.port.onCheck = () => Promise.resolve(outcome)
    serveSignature(h, githubSignatureUrl('1.1.0'), outcome)
    await vi.advanceTimersByTimeAsync(540_000)
    expect(h.port.checkedFeeds).toHaveLength(2)
    expect(h.manager.status().phase).toBe('available')
  })

  it('uses the normal schedule for a 429 without a time', async () => {
    const h = createHarness()
    h.port.onCheck = () => Promise.reject(rateLimited(429, {}))
    await h.manager.check()
    expect(h.manager.status().nextRetryAt).toBe(new Date(NOW.getTime() + RETRY_DELAYS_MS[0]).toISOString())
    expect(h.manager.status().error?.code).toBe('rate-limited')
  })

  it('treats a plain 403 as a feed error and a signature behind a rate limit as rate-limited', async () => {
    const h = createHarness()
    h.port.onCheck = () => Promise.reject(rateLimited(403, {}))
    await h.manager.check()
    expect(h.manager.status().error?.code).toBe('feed')
    expect(h.manager.status().nextRetryAt).toBeNull()

    h.port.onCheck = () => Promise.resolve(updateInfo('1.1.0'))
    h.served.set(githubSignatureUrl('1.1.0'), new FetchError('HTTP 403', 403, { 'x-ratelimit-remaining': '0' }))
    await h.manager.check()
    expect(h.manager.status().error?.code).toBe('rate-limited')
  })
})

describe('mirror', () => {
  it('is tried after a network failure of the primary; the download then comes from it', async () => {
    const h = createHarness({ mirror: MIRROR })
    const outcome = updateInfo('1.1.0')
    h.port.onCheck = (feed) =>
      feed === PRIMARY
        ? Promise.reject(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }))
        : Promise.resolve(outcome)
    serveSignature(h, `${(MIRROR as { url: string }).url}latest.yml.sig`, outcome)
    await h.manager.check()
    expect(h.port.checkedFeeds).toEqual([PRIMARY, MIRROR])
    expect(h.fetched).toEqual(['https://mirror.example/updates/latest.yml.sig'])
    expect(h.manager.status().available?.source).toBe('mirror')
    void h.manager.download()
    await flush()
    expect(h.port.feed).toBe(MIRROR)
  })

  it('starts each check from the primary again', async () => {
    const h = createHarness({ mirror: MIRROR })
    h.port.onCheck = (feed) =>
      feed === PRIMARY ? Promise.reject(Object.assign(new Error('x'), { code: 'ETIMEDOUT' })) : Promise.resolve(null)
    await h.manager.check()
    expect(h.manager.status().error?.code).toBe('network')
    h.port.onCheck = () => Promise.resolve({ ...updateInfo('1.0.0') })
    await h.manager.check()
    expect(h.port.checkedFeeds).toEqual([PRIMARY, MIRROR, PRIMARY])
    expect(h.manager.status().phase).toBe('up-to-date')
  })

  it('is not tried after a feed or signature failure', async () => {
    const h = createHarness({ mirror: MIRROR })
    h.port.onCheck = () => Promise.reject(rateLimited(404, {}))
    await h.manager.check()
    h.port.onCheck = () => Promise.resolve(updateInfo('1.1.0'))
    h.served.set(githubSignatureUrl('1.1.0'), 'not a signature')
    await h.manager.check()
    expect(h.manager.status().error?.code).toBe('signature')
    expect(h.port.checkedFeeds).toEqual([PRIMARY, PRIMARY])
  })

  it('answers while the primary is rate-limited, which gets no request until its time', async () => {
    const h = createHarness({ mirror: MIRROR })
    const outcome = updateInfo('1.1.0')
    h.port.onCheck = (feed) =>
      feed === PRIMARY ? Promise.reject(rateLimited(429, { 'retry-after': '3600' })) : Promise.resolve(outcome)
    serveSignature(h, 'https://mirror.example/updates/latest.yml.sig', outcome)
    await h.manager.check()
    expect(h.manager.status().available?.source).toBe('mirror')
    // A new check before the server's time goes to the mirror only.
    h.port.onCheck = (feed) =>
      feed === PRIMARY ? Promise.reject(new Error('must not be asked')) : Promise.resolve(null)
    await h.manager.check()
    expect(h.port.checkedFeeds).toEqual([PRIMARY, MIRROR, MIRROR])
    // The mirror failing too shows the primary's rate limit.
    h.port.onCheck = () => Promise.reject(Object.assign(new Error('x'), { code: 'ECONNRESET' }))
    await h.manager.check()
    expect(h.manager.status().error?.code).toBe('rate-limited')
    expect(h.manager.status().nextRetryAt).toBe(new Date(NOW.getTime() + 3_600_000).toISOString())
  })

  it('takes one step of the schedule for a 429 without a time when the mirror fails too', async () => {
    const h = createHarness({ mirror: MIRROR })
    h.port.onCheck = (feed) =>
      feed === PRIMARY
        ? Promise.reject(rateLimited(429, {}))
        : Promise.reject(Object.assign(new Error('x'), { code: 'ECONNRESET' }))
    await h.manager.check()
    expect(h.manager.status().error?.code).toBe('rate-limited')
    expect(h.manager.status().nextRetryAt).toBe(new Date(NOW.getTime() + RETRY_DELAYS_MS[0]).toISOString())
  })
})

describe('install on exit', () => {
  it('starts the installer at quit only after the SHA-512 was checked again, the marker written first', async () => {
    const record = memoryRecord()
    const h = createHarness({ deps: { installRecord: record.store } })
    await downloaded(h)
    await h.manager.install('on-quit')
    expect(h.manager.status().installOnQuit).toBe(true)
    h.manager.quitting(0)
    expect(h.port.installAtQuitCalls).toBe(0)
    await h.manager.beforeQuit()
    let markerWhenStarted: string | null = null
    h.port.installAtQuit = () => {
      markerWhenStarted = record.marker
      return true
    }
    h.manager.quitting(0)
    expect(JSON.parse(markerWhenStarted!)).toMatchObject({ from: '1.0.0', to: '1.1.0', via: 'on-quit' })
    expect(JSON.parse(record.marker!)).toMatchObject({ to: '1.1.0' })
  })

  it('installs nothing when the application quits as a download ends, without "on exit" chosen', async () => {
    const record = memoryRecord()
    const h = createHarness({ deps: { installRecord: record.store } })
    const outcome = await offer(h)
    const running = h.manager.download()
    await flush()
    h.hashes.set(FILE, outcome.updateInfo.sha512!)
    h.port.downloads[0]!.resolve(FILE)
    // The quit arrives while the downloaded file is being hashed (electron-updater's download done).
    await h.manager.beforeQuit()
    h.manager.quitting(0)
    await running
    await h.manager.beforeQuit()
    h.manager.quitting(0)
    expect(h.port.installAtQuitCalls).toBe(0)
    expect(record.marker).toBeNull()
  })

  it('removes the marker when the installer cannot start at quit', async () => {
    const record = memoryRecord()
    const h = createHarness({ deps: { installRecord: record.store } })
    await downloaded(h)
    await h.manager.install('on-quit')
    await h.manager.beforeQuit()
    h.port.installAtQuitResult = false
    h.manager.quitting(0)
    expect(h.port.installAtQuitCalls).toBe(1)
    expect(record.marker).toBeNull()
  })

  it('writes no marker when the application quits with an error code', async () => {
    const record = memoryRecord()
    const h = createHarness({ deps: { installRecord: record.store } })
    await downloaded(h)
    await h.manager.install('on-quit')
    await h.manager.beforeQuit()
    h.manager.quitting(1)
    expect(record.marker).toBeNull()
    expect(h.port.installAtQuitCalls).toBe(0)
  })

  it('deletes an installer that changed on disk and installs nothing', async () => {
    const record = memoryRecord()
    const h = createHarness({ deps: { installRecord: record.store } })
    await downloaded(h)
    await h.manager.install('on-quit')
    h.hashes.set(FILE, 'tampered')
    await h.manager.beforeQuit()
    expect(h.removed).toEqual([FILE])
    expect(h.manager.status()).toMatchObject({ phase: 'error', installOnQuit: false, error: { code: 'hash' } })
    h.manager.quitting(0)
    expect(record.marker).toBeNull()
    expect(h.port.installAtQuitCalls).toBe(0)
  })

  it('does nothing at quit when no installation on exit is planned', async () => {
    const h = createHarness()
    await downloaded(h)
    await h.manager.beforeQuit()
    h.manager.quitting(0)
    expect(h.port.installAtQuitCalls).toBe(0)
  })
})

describe('install now', () => {
  it('writes the marker after the checks, right before the installer starts', async () => {
    const record = memoryRecord()
    const h = createHarness({ deps: { installRecord: record.store } })
    await downloaded(h)
    await h.manager.install('now')
    expect(h.port.quitAndInstallCalls).toBe(1)
    expect(JSON.parse(record.marker!)).toMatchObject({ to: '1.1.0', via: 'now', startedAt: NOW.toISOString() })
  })

  it('removes the marker when the installer could not start', async () => {
    const record = memoryRecord()
    const h = createHarness({ deps: { installRecord: record.store } })
    await downloaded(h)
    h.port.quitAndInstallError = new Error('spawn EPERM')
    await h.manager.install('now')
    expect(record.marker).toBeNull()
    expect(h.manager.status()).toMatchObject({ phase: 'downloaded', error: { code: 'install' } })
  })

  it('writes nothing when the installer changed on disk', async () => {
    const record = memoryRecord()
    const h = createHarness({ deps: { installRecord: record.store } })
    await downloaded(h)
    h.hashes.set(FILE, 'tampered')
    await h.manager.install('now')
    expect(record.writes).toBe(0)
    expect(h.port.quitAndInstallCalls).toBe(0)
    expect(h.manager.status().error?.code).toBe('hash')
  })
})

describe('installation marker at startup', () => {
  const marker = (from: string, to: string) =>
    JSON.stringify({
      format: 'mas.install-attempt',
      version: '1.0',
      from,
      to,
      startedAt: '2026-12-04T09:00:00.000Z',
      via: 'now',
    })

  it('removes the marker of a finished update', async () => {
    const record = memoryRecord()
    record.marker = marker('1.0.0', '1.1.0')
    const h = createHarness({ installed: '1.1.0', deps: { installRecord: record.store } })
    await h.manager.loadInstallRecord()
    expect(record.marker).toBeNull()
    expect(h.manager.status().installFailure).toBeNull()
  })

  it('shows a failed installation until it is dismissed', async () => {
    const record = memoryRecord()
    record.marker = marker('1.0.0', '1.1.0')
    const h = createHarness({ deps: { installRecord: record.store } })
    await h.manager.loadInstallRecord()
    expect(h.manager.status().installFailure).toEqual({
      version: '1.1.0',
      installedVersion: '1.0.0',
      startedAt: '2026-12-04T09:00:00.000Z',
      via: 'now',
      installerLog: true,
      installerLines: ['2026-12-04 10:00:00 start version=1.1.0'],
    })
    expect(record.marker).not.toBeNull()
    expect(h.manager.installerLogFile()).toBe(record.store.installerLogFile)
    const state = await h.manager.dismissFailure()
    expect(state.installFailure).toBeNull()
    expect(record.marker).toBeNull()
  })

  it('removes a stale marker and leaves an unreadable one', async () => {
    const record = memoryRecord()
    record.marker = marker('0.9.0', '1.0.0-beta.1')
    const h = createHarness({ installed: '1.2.0', deps: { installRecord: record.store } })
    await h.manager.loadInstallRecord()
    expect(record.marker).toBeNull()

    const unreadable = createHarness({
      deps: {
        installRecord: { ...record.store, read: () => Promise.resolve({ kind: 'unreadable', reason: 'not JSON' }) },
      },
    })
    record.marker = 'kept'
    await unreadable.manager.loadInstallRecord()
    expect(record.marker).toBe('kept')
    expect(record.removes).toBe(1)
    expect(unreadable.logs.some((line) => line.includes('left in place'))).toBe(true)
  })
})
