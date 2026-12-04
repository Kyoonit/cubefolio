// The rules of Settings › Updates added in wave U2 (src/renderer/screens/settings/updates/updatesLogic.ts):
// heading levels of the release notes, which failures point to the release page, the retry note, the
// server's wait, the resumed download and the indicator of the title bar.
import { type UpdateErrorCode, type UpdateState } from '@mas/contracts/ipc'
import { describe, expect, it } from 'vitest'
import {
  canCheck,
  downloadResumes,
  hasNotes,
  noteHeadingTag,
  offersReleasePage,
  retryNoteOf,
  updateIndicatorOf,
  waitsForServer,
} from '../../src/renderer/screens/settings/updates/updatesLogic.ts'

const NOW = Date.parse('2026-12-04T10:00:00.000Z')
const LATER = '2026-12-04T10:20:00.000Z'
const EARLIER = '2026-12-04T09:40:00.000Z'

function state(patch: Partial<UpdateState> = {}): UpdateState {
  return {
    phase: 'idle',
    installedVersion: '0.9.0',
    channel: 'stable',
    unavailableReason: null,
    available: null,
    progress: null,
    error: null,
    lastCheckedAt: null,
    nextRetryAt: null,
    installFailure: null,
    installOnQuit: false,
    waitingForOperations: false,
    proposeInstall: false,
    ...patch,
  }
}

const failed = (code: UpdateErrorCode, nextRetryAt: string | null = null): UpdateState =>
  state({ phase: 'error', error: { code, message: '' }, nextRetryAt })

const failure = {
  version: '0.10.0',
  installedVersion: '0.9.0',
  startedAt: EARLIER,
  via: 'now' as const,
  installerLog: true,
  installerLines: [],
}

describe('noteHeadingTag', () => {
  it('starts under the "Release notes" h3, one level lower under a version heading, never past h6', () => {
    expect([1, 2, 3].map((level) => noteHeadingTag(level as 1 | 2 | 3, false))).toEqual(['h4', 'h5', 'h6'])
    expect([1, 2, 3].map((level) => noteHeadingTag(level as 1 | 2 | 3, true))).toEqual(['h5', 'h6', 'h6'])
  })
})

describe('hasNotes', () => {
  it('needs one version with at least one block', () => {
    expect(hasNotes({ entries: [], complete: true, truncated: false })).toBe(false)
    expect(hasNotes({ entries: [{ version: '0.10.0', blocks: [] }], complete: false, truncated: false })).toBe(false)
    expect(
      hasNotes({
        entries: [{ version: '0.10.0', blocks: [{ kind: 'code', text: 'x' }] }],
        complete: true,
        truncated: false,
      }),
    ).toBe(true)
  })
})

describe('offersReleasePage', () => {
  it('points to the release page after a network, rate-limited, stalled or feed failure only', () => {
    const offered = (
      ['network', 'rate-limited', 'stalled', 'signature', 'hash', 'feed', 'install', 'unknown'] as const
    ).filter((code) => offersReleasePage(failed(code)))
    expect(offered).toEqual(['network', 'rate-limited', 'stalled', 'feed'])
    expect(offersReleasePage(state({ phase: 'available' }))).toBe(false)
  })
})

describe('retryNoteOf', () => {
  it('says when the next attempt comes after network and stalled failures, and the server wait when rate-limited', () => {
    expect(retryNoteOf(failed('network', LATER))).toEqual({ kind: 'retry', at: LATER })
    expect(retryNoteOf(failed('stalled', LATER))).toEqual({ kind: 'retry', at: LATER })
    expect(retryNoteOf(failed('rate-limited', LATER))).toEqual({ kind: 'rate-limited', at: LATER })
  })

  it('says nothing without a planned attempt or for the other failures', () => {
    expect(retryNoteOf(failed('network'))).toBeNull()
    expect(retryNoteOf(failed('signature', LATER))).toBeNull()
    expect(retryNoteOf(state({ phase: 'available', nextRetryAt: LATER }))).toBeNull()
  })
})

describe('waitsForServer and canCheck', () => {
  it('refuses a check while the server asked to wait, and allows it once the wait is over', () => {
    expect(waitsForServer(failed('rate-limited', LATER), NOW)).toBe(true)
    expect(canCheck(failed('rate-limited', LATER), false, NOW)).toBe(false)
    expect(waitsForServer(failed('rate-limited', EARLIER), NOW)).toBe(false)
    expect(canCheck(failed('rate-limited', EARLIER), false, NOW)).toBe(true)
  })

  it('does not wait after the other failures', () => {
    expect(canCheck(failed('network', LATER), false, NOW)).toBe(true)
    expect(canCheck(failed('stalled', LATER), true, NOW)).toBe(false)
  })
})

describe('downloadResumes', () => {
  it('counts the restarts of the download that runs only', () => {
    const progress = { transferred: 10, total: 100, bytesPerSecond: 0, resumes: 2 }
    expect(downloadResumes(state({ phase: 'downloading', progress }))).toBe(2)
    expect(downloadResumes(state({ phase: 'downloaded', progress }))).toBe(0)
    expect(downloadResumes(state({ phase: 'downloading' }))).toBe(0)
  })
})

describe('updateIndicatorOf', () => {
  it('shows a failed installation first, then a downloaded version, then an available one', () => {
    expect(updateIndicatorOf(null)).toBeNull()
    expect(updateIndicatorOf(state())).toBeNull()
    expect(updateIndicatorOf(state({ phase: 'downloading' }))).toBeNull()
    expect(updateIndicatorOf(failed('rate-limited', LATER))).toBeNull()
    expect(updateIndicatorOf(state({ phase: 'available' }))).toBe('available')
    expect(updateIndicatorOf(state({ phase: 'downloaded' }))).toBe('ready')
    expect(updateIndicatorOf(state({ phase: 'downloaded', installFailure: failure }))).toBe('failed')
    expect(updateIndicatorOf(state({ phase: 'up-to-date', installFailure: failure }))).toBe('failed')
  })
})
