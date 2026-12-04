// The channel of a pre-release (found in the owner's trial of 4 December 2026): with no channel
// chosen, 1.0.0-beta.1 followed the stable channel, where GitHub has no release yet, and the window
// showed "The list of releases could not be read". A pre-release now follows beta by default, and an
// empty channel is "nothing newer", not an error.
import { defaultUpdateChannel } from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import { preferencesFromSettingsView } from '../../../src/main/updater/preferences.ts'
import { isNothingPublished } from '../../../src/main/updater/updateErrors.ts'
import { MIRROR, createHarness } from './harness.ts'

/** The error electron-updater's GitHub provider throws when it finds no release for the channel. */
function nothingPublished(): Error {
  return Object.assign(new Error('No published versions on GitHub'), { code: 'ERR_UPDATER_NO_PUBLISHED_VERSIONS' })
}

describe('defaultUpdateChannel', () => {
  it('is beta for a pre-release, stable otherwise', () => {
    expect(defaultUpdateChannel('1.0.0-beta.1')).toBe('beta')
    expect(defaultUpdateChannel('1.0.0')).toBe('stable')
    expect(defaultUpdateChannel('2.3.4')).toBe('stable')
    expect(defaultUpdateChannel('not a version')).toBe('stable')
  })
})

describe('preferencesFromSettingsView', () => {
  it('follows the installed version while no channel is chosen', () => {
    const view = { settings: { updates: { autoDownload: false } } }
    expect(preferencesFromSettingsView(view, '1.0.0-beta.1')?.channel).toBe('beta')
    expect(preferencesFromSettingsView(view, '1.0.0')?.channel).toBe('stable')
    expect(preferencesFromSettingsView({ settings: {} }, '1.0.0-beta.1')?.channel).toBe('beta')
  })

  it('keeps the channel the user chose', () => {
    expect(preferencesFromSettingsView({ settings: { updates: { channel: 'stable' } } }, '1.0.0-beta.1')?.channel).toBe(
      'stable',
    )
    expect(preferencesFromSettingsView({ settings: { updates: { channel: 'beta' } } }, '1.0.0')?.channel).toBe('beta')
  })
})

describe('UpdateManager and the default channel', () => {
  it('starts a pre-release on the beta channel', () => {
    const h = createHarness({ installed: '1.0.0-beta.1' })
    expect(h.manager.status().channel).toBe('beta')
    expect(h.port.electronChannels).toEqual(['beta'])
  })

  it('starts a stable version on the stable channel', () => {
    const h = createHarness({ installed: '1.0.0' })
    expect(h.manager.status().channel).toBe('stable')
    expect(h.port.electronChannels).toEqual(['latest'])
  })
})

describe('a channel with no release yet', () => {
  it('recognises the error of the GitHub provider, and nothing else', () => {
    expect(isNothingPublished(nothingPublished())).toBe(true)
    expect(isNothingPublished(new Error('No published versions on GitHub'))).toBe(false)
    expect(isNothingPublished({ code: 'ERR_UPDATER_LATEST_VERSION_NOT_FOUND' })).toBe(false)
    expect(isNothingPublished(null)).toBe(false)
  })

  it('is up to date, with no error, no retry and no mirror', async () => {
    const h = createHarness({ installed: '1.0.0-beta.1', mirror: MIRROR })
    h.manager.setPreferences({ autoCheck: false, autoDownload: false, channel: 'stable' })
    h.port.onCheck = () => Promise.reject(nothingPublished())
    const state = await h.manager.check()
    expect(state.phase).toBe('up-to-date')
    expect(state.error).toBeNull()
    expect(state.nextRetryAt).toBeNull()
    expect(state.channel).toBe('stable')
    expect(h.port.checkedFeeds).toHaveLength(1)
    expect(h.logs).toContain('no version is published on the stable channel yet')
  })
})
