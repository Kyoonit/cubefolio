import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { PRODUCT, releaseAssetUrl } from '../../../src/shared/product.ts'
import { feedSource, mirrorSource, parseUpdateTestConfig, signatureUrl } from '../../../src/main/updater/channels.ts'

const KEY = `${'A'.repeat(43)}=`
const updaterDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../src/main/updater')

describe('one source for the repository', () => {
  it('builds the GitHub signature address with releaseAssetUrl from product.ts', () => {
    const feed = feedSource(null)
    expect(feed).toEqual({ kind: 'github', owner: PRODUCT.releases.owner, repo: PRODUCT.releases.repo })
    expect(signatureUrl(feed, 'stable', '1.2.0')).toBe(releaseAssetUrl('1.2.0', 'latest.yml.sig'))
    expect(signatureUrl(feed, 'beta', '1.2.0-beta.1')).toBe(releaseAssetUrl('1.2.0-beta.1', 'beta.yml.sig'))
  })

  it('writes no github.com address in the updater folder', () => {
    // releaseNotes.ts reads addresses written in the notes themselves: it builds none.
    const files = readdirSync(updaterDir).filter((name) => name.endsWith('.ts') && name !== 'releaseNotes.ts')
    expect(files).toContain('channels.ts')
    for (const file of files) {
      expect(readFileSync(path.join(updaterDir, file), 'utf8'), file).not.toMatch(/github\.com\//)
    }
  })

  it("never arms electron-updater's own install at quit (D-147)", () => {
    // With it on while a download ends, electron-updater installs at quit without the second
    // SHA-512 check and without the marker; the manager starts the installer itself instead.
    const port = readFileSync(path.join(updaterDir, 'autoUpdaterPort.ts'), 'utf8')
    expect(port).toMatch(/autoInstallOnAppQuit = false/)
    for (const file of readdirSync(updaterDir).filter((name) => name.endsWith('.ts'))) {
      expect(readFileSync(path.join(updaterDir, file), 'utf8'), file).not.toMatch(
        /autoInstallOnAppQuit\s*=\s*(?!\s|false\b)/,
      )
    }
  })

  it('reads a generic feed signature beside its update file', () => {
    expect(signatureUrl({ kind: 'generic', url: 'http://127.0.0.1:8080/' }, 'stable', '1.2.0')).toBe(
      'http://127.0.0.1:8080/latest.yml.sig',
    )
  })
})

describe('parseUpdateTestConfig', () => {
  it('accepts a local feed and an optional local mirror', () => {
    expect(parseUpdateTestConfig({ publicKeys: [KEY], feedUrl: 'http://127.0.0.1:8080' })).toEqual({
      publicKeys: [KEY],
      feedUrl: 'http://127.0.0.1:8080/',
      mirrorUrl: null,
    })
    expect(
      parseUpdateTestConfig({
        publicKeys: [KEY],
        feedUrl: 'http://127.0.0.1:8080/',
        mirrorUrl: 'http://localhost:9090',
      })?.mirrorUrl,
    ).toBe('http://localhost:9090/')
  })

  it('refuses a mirror that is not local http', () => {
    const logs: string[] = []
    const config = parseUpdateTestConfig(
      { publicKeys: [KEY], feedUrl: 'http://127.0.0.1:8080/', mirrorUrl: 'https://mirror.example/' },
      (message) => logs.push(message),
    )
    expect(config).toBeNull()
    expect(logs[0]).toMatch(/mirror/)
  })
})

describe('mirrorSource', () => {
  it('is none when the product sets none', () => {
    expect(mirrorSource(null, '')).toBeNull()
  })

  it('accepts an https address ending with a slash', () => {
    expect(mirrorSource(null, 'https://updates.example.org/cubefolio/')).toEqual({
      kind: 'generic',
      url: 'https://updates.example.org/cubefolio/',
    })
  })

  it('ignores, with a log line, http, credentials, a query or a missing slash', () => {
    for (const bad of [
      'http://updates.example.org/',
      'https://user:pass@updates.example.org/',
      'https://updates.example.org/x?y=1/',
      'https://updates.example.org/cubefolio',
      'not an address/',
    ]) {
      const logs: string[] = []
      expect(
        mirrorSource(null, bad, (message) => logs.push(message)),
        bad,
      ).toBeNull()
      expect(logs).toHaveLength(1)
    }
  })

  it('uses the test mirror in a test build, never the product one', () => {
    const test = { publicKeys: [KEY], feedUrl: 'http://127.0.0.1:8080/', mirrorUrl: null }
    expect(mirrorSource(test, 'https://updates.example.org/')).toBeNull()
    expect(mirrorSource({ ...test, mirrorUrl: 'http://127.0.0.1:9090/' }, '')).toEqual({
      kind: 'generic',
      url: 'http://127.0.0.1:9090/',
    })
  })
})
