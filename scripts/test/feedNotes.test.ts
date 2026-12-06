// The release notes in the channel files (wave U2): what release:build-info writes into latest.yml
// and beta.yml, that electron-updater reads it (its own parseUpdateInfo, with its js-yaml), that our
// own reader still finds version, path and sha512, and what release:verify checks.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseUpdateInfo } from 'electron-updater/out/providers/Provider.js'
import { afterEach, describe, expect, it } from 'vitest'
import { FEED_NOTES_LIMITS } from '../../packages/contracts/src/release.ts'
import { parseUpdateYml } from '../release/lib/common.mjs'
import {
  changelogVersions,
  feedNotes,
  feedNotesLine,
  feedNotesProblems,
  readFeedNotes,
  withFeedNotes,
} from '../release/lib/feedNotes.mjs'
import { writeChannelFiles } from '../release/lib/releaseFiles.mjs'

const CHANGELOG = `# Changelog

## [Unreleased]

- Work in progress: \`code\`, "quotes", back\\slash, emoji 🎉, a line separator \u2028 and DEL \u007f.

## [1.1.0] — Second

### Changed

- Notes of 1.1.0: café, # not a comment, key: value, [link](https://example.org).

## [1.1.0-beta.1]

- A beta of 1.1.0.

## [1.0.0] — First stable

- Notes of 1.0.0.

## [1.0.0-beta.2]

## [1.0.0-beta.1] — First beta

- Notes of 1.0.0-beta.1.

## [0.9.0-rc.1]

- Not a release version.
`

const SHA = `${'A'.repeat(86)}==`
const builderYml = (version: string): string =>
  `version: ${version}\nfiles:\n  - url: Cubefolio-Setup-${version}.exe\n    sha512: ${SHA}\n    size: 1234\npath: Cubefolio-Setup-${version}.exe\nsha512: ${SHA}\nreleaseDate: '2026-12-04T10:00:00.000Z'\n`

const readByUpdater = (text: string): Record<string, unknown> =>
  parseUpdateInfo(text, 'latest.yml', new URL('http://127.0.0.1/latest.yml')) as unknown as Record<string, unknown>

describe('feedNotes', () => {
  it('lists the release versions with a section, newest first, the built one first', () => {
    expect(changelogVersions(CHANGELOG)).toEqual(['1.1.0', '1.1.0-beta.1', '1.0.0', '1.0.0-beta.1'])
    const notes = feedNotes(CHANGELOG, '1.1.0')
    expect(notes.entries.map((entry) => entry.version)).toEqual(['1.1.0', '1.1.0-beta.1', '1.0.0', '1.0.0-beta.1'])
    expect(notes.entries[0]?.note).toMatch(/^### Changed\n\n- Notes of 1\.1\.0/)
    expect(notes.dropped).toBe(0)
  })

  it('never writes a version newer than the one built; a beta without a section takes X.Y.Z', () => {
    expect(feedNotes(CHANGELOG, '1.0.0').entries.map((entry) => entry.version)).toEqual(['1.0.0', '1.0.0-beta.1'])
    const beta = feedNotes(CHANGELOG, '1.1.0-beta.2').entries
    expect(beta.map((entry) => entry.version)).toEqual(['1.1.0-beta.2', '1.1.0-beta.1', '1.0.0', '1.0.0-beta.1'])
    expect(beta[0]?.note).toContain('Notes of 1.1.0')
  })

  it('takes [Unreleased] for a version without a section in a TEST build only', () => {
    expect(() => feedNotes(CHANGELOG, '1.2.0')).toThrow('CHANGELOG.md has no non-empty section "## [1.2.0]"')
    const test = feedNotes(CHANGELOG, '1.2.0', { test: true }).entries
    expect(test[0]?.version).toBe('1.2.0')
    expect(test[0]?.note).toContain('Work in progress')
    expect(test.map((entry) => entry.version)).toEqual(['1.2.0', '1.1.0', '1.1.0-beta.1', '1.0.0', '1.0.0-beta.1'])
    expect(() => feedNotes('## [1.0.0]\n\n- x\n', '1.2.0', { test: true })).toThrow(
      'and no non-empty "## [Unreleased]"',
    )
    expect(() => feedNotes(CHANGELOG, 'v1.2.0', { test: true })).toThrow('is not a release version')
  })

  it('leaves out the older versions beyond the limits, never leaving a gap', () => {
    expect(feedNotes(CHANGELOG, '1.1.0', { limits: { versions: 2, bytes: 100_000 } }).entries).toHaveLength(2)
    const first = feedNotes(CHANGELOG, '1.1.0').entries[0]?.note ?? ''
    const tight = feedNotes(CHANGELOG, '1.1.0', { limits: { versions: 40, bytes: Buffer.byteLength(first) + 25 } })
    expect(tight.entries.map((entry) => entry.version)).toEqual(['1.1.0', '1.1.0-beta.1'])
    expect(tight.dropped).toBe(2)
    expect(() => feedNotes(CHANGELOG, '1.1.0', { limits: { versions: 40, bytes: 10 } })).toThrow(
      'more than the 10 a channel file may hold',
    )
    expect(FEED_NOTES_LIMITS).toEqual({ versions: 40, bytes: 96 * 1024 })
  })
})

describe('the releaseNotes line', () => {
  it('is pure ASCII and read by electron-updater exactly as written', () => {
    const entries = feedNotes(CHANGELOG, '1.2.0', { test: true }).entries
    const line = feedNotesLine(entries)
    expect(line.startsWith('releaseNotes: [{"version":"1.2.0","note":')).toBe(true)
    expect(/^[\x20-\x7e]*$/.test(line)).toBe(true)
    const yml = withFeedNotes(builderYml('1.2.0'), line)
    const info = readByUpdater(yml)
    expect(info.releaseNotes).toEqual(entries)
    expect(info.version).toBe('1.2.0')
    expect(info.path).toBe('Cubefolio-Setup-1.2.0.exe')
    expect(readFeedNotes(yml, 'latest.yml')).toEqual(entries)
    expect(parseUpdateYml(yml, 'latest.yml')).toEqual({
      version: '1.2.0',
      path: 'Cubefolio-Setup-1.2.0.exe',
      sha512: SHA,
    })
  })

  it('replaces an existing line, keeps the line endings, and gives the same bytes when run again', () => {
    const line = feedNotesLine([{ version: '1.0.0', note: 'one' }])
    const once = withFeedNotes(builderYml('1.0.0'), line)
    expect(withFeedNotes(once, line)).toBe(once)
    const other = withFeedNotes(once, feedNotesLine([{ version: '1.0.0', note: 'two' }]))
    expect(other.match(/^releaseNotes:/gm)).toHaveLength(1)
    expect(readFeedNotes(other, 'x')).toEqual([{ version: '1.0.0', note: 'two' }])
    const block = `${builderYml('1.0.0')}releaseNotes: |-\n  old text\n  more\n`
    expect(withFeedNotes(block, line)).toBe(once)
    const crlf = withFeedNotes(builderYml('1.0.0').replaceAll('\n', '\r\n'), line)
    expect(crlf).toBe(once.replaceAll('\n', '\r\n'))
  })
})

describe('feedNotesProblems (release:verify)', () => {
  const good = [
    { version: '1.1.0', note: 'a' },
    { version: '1.0.0', note: 'b' },
  ]
  it('accepts notes that start with the version built, newest first', () => {
    expect(feedNotesProblems(good, '1.1.0')).toEqual([])
  })
  it('refuses missing, misshapen, misordered or foreign notes', () => {
    expect(feedNotesProblems(null, '1.1.0')).toEqual(['has no "releaseNotes" line (run release:build-info again)'])
    expect(feedNotesProblems([], '1.1.0')).toEqual(['"releaseNotes" is not a non-empty list'])
    expect(feedNotesProblems(good, '1.2.0')).toEqual([
      '"releaseNotes" starts with 1.1.0, not with the version built (1.2.0)',
    ])
    expect(feedNotesProblems([...good].reverse(), '1.0.0')).toEqual(['"releaseNotes" is not newest first at 1.1.0'])
    expect(feedNotesProblems([{ version: '1.1.0', note: 'a', extra: 1 }], '1.1.0')).toEqual([
      '"releaseNotes" entry 1 is not { version, note }',
    ])
    expect(feedNotesProblems([{ version: 'v1.1.0', note: 'a' }], 'v1.1.0')).toEqual([
      '"releaseNotes" entry 1 has the version "v1.1.0"',
    ])
    expect(feedNotesProblems(good, '1.1.0', { versions: 1, bytes: 1 })).toEqual([
      '"releaseNotes" holds 2 versions',
      '"releaseNotes" holds 2 bytes of notes',
    ])
  })
  it('refuses a line that is not our JSON', () => {
    expect(() => readFeedNotes('version: 1.0.0\nreleaseNotes: text\n', 'latest.yml')).toThrow(
      'latest.yml: the "releaseNotes" line is not the JSON list release:build-info writes',
    )
  })
})

describe('writeChannelFiles', () => {
  let dir: string | null = null
  afterEach(() => {
    if (dir !== null) rmSync(dir, { recursive: true, force: true })
    dir = null
  })

  it('writes the same notes into latest.yml and beta.yml for a stable release', () => {
    dir = mkdtempSync(join(tmpdir(), 'mas-feed-notes-'))
    writeFileSync(join(dir, 'latest.yml'), builderYml('1.1.0'))
    const result = writeChannelFiles(dir, '1.1.0', { changelog: CHANGELOG })
    expect(result).toEqual({
      written: ['beta.yml'],
      notes: ['1.1.0', '1.1.0-beta.1', '1.0.0', '1.0.0-beta.1'],
      dropped: 0,
    })
    const latest = readFileSync(join(dir, 'latest.yml'), 'utf8')
    expect(readFileSync(join(dir, 'beta.yml'), 'utf8')).toBe(latest)
    expect(readByUpdater(latest).releaseNotes).toEqual(feedNotes(CHANGELOG, '1.1.0').entries)
    expect(feedNotesProblems(readFeedNotes(latest, 'latest.yml'), '1.1.0')).toEqual([])
    // Again: the same bytes.
    writeChannelFiles(dir, '1.1.0', { changelog: CHANGELOG })
    expect(readFileSync(join(dir, 'latest.yml'), 'utf8')).toBe(latest)
  })

  it('writes nothing when the notes cannot be made', () => {
    dir = mkdtempSync(join(tmpdir(), 'mas-feed-notes-'))
    writeFileSync(join(dir, 'latest.yml'), builderYml('1.2.0'))
    expect(() => writeChannelFiles(dir as string, '1.2.0', { changelog: CHANGELOG })).toThrow('no non-empty section')
    expect(readFileSync(join(dir, 'latest.yml'), 'utf8')).toBe(builderYml('1.2.0'))
    writeChannelFiles(dir, '1.2.0', { changelog: CHANGELOG, test: true })
    expect(readFeedNotes(readFileSync(join(dir, 'beta.yml'), 'utf8'), 'beta.yml')).toEqual(
      feedNotes(CHANGELOG, '1.2.0', { test: true }).entries,
    )
  })
})
