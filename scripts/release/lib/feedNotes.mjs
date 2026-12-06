// The release notes written into the channel files (wave U2, D-104, D-136). Only the two newest
// GitHub releases stay, so the installed application cannot read the notes of the versions in
// between from GitHub: latest.yml and beta.yml carry them instead, as one top-level line
//   releaseNotes: [{"version":"1.0.1","note":"<Markdown>"}, …]
// JSON flow, which is valid YAML: electron-updater reads it with js-yaml (Provider.parseUpdateInfo)
// and keeps it as UpdateInfo.releaseNotes (its github provider asks GitHub only when the yml has
// none). The notes are the CHANGELOG.md sections of the release versions, newest first, the version
// being built first, bounded by FEED_NOTES_LIMITS (older versions are left out beyond them).
import {
  compareReleaseVersions,
  FEED_NOTES_LIMITS,
  RELEASE_VERSION_PATTERN,
} from '../../../packages/contracts/src/release.ts'
import { exactSection, releaseNotes } from './changelog.mjs'
import { ReleaseError } from './common.mjs'

export const FEED_NOTES_KEY = 'releaseNotes'
const UNRELEASED = 'Unreleased'

const utf8Bytes = (text) => Buffer.byteLength(text, 'utf8')

/** The release versions that have a non-empty section in CHANGELOG.md, in file order, without repeats. */
export function changelogVersions(changelog) {
  const versions = []
  for (const heading of changelog.matchAll(/^## \[([^\]]+)\][^\n]*$/gm)) {
    const version = heading[1]
    if (!RELEASE_VERSION_PATTERN.test(version) || versions.includes(version)) continue
    if (exactSection(changelog, version) !== null) versions.push(version)
  }
  return versions
}

/**
 * The note of the version being built: its own section, or for X.Y.Z-beta.N that of X.Y.Z
 * (lib/changelog.mjs, releaseNotes). A TEST build (D-103) of a version that has no section takes
 * the [Unreleased] section, so that a local trial of two made-up versions still shows notes; a
 * production build without its section stops.
 */
function builtNote(changelog, version, test) {
  try {
    return releaseNotes(changelog, version).body
  } catch (error) {
    if (!test || !(error instanceof ReleaseError)) throw error
    const unreleased = exactSection(changelog, UNRELEASED)
    if (unreleased === null) throw new ReleaseError(`${error.message}, and no non-empty "## [${UNRELEASED}]" either`)
    return unreleased
  }
}

/**
 * The entries written for `version`: [{ version, note }], newest first, the built version first,
 * then every older release version of CHANGELOG.md while FEED_NOTES_LIMITS allow (a version that
 * does not fit ends the list: no gap is ever left between two versions shown). Versions newer than
 * the one built are never written. `dropped` counts the older versions left out.
 * @param {string} changelog
 * @param {string} version
 * @param {{ test?: boolean, limits?: { versions: number, bytes: number } }} [options]
 * @returns {{ entries: { version: string, note: string }[], bytes: number, dropped: number }}
 */
export function feedNotes(changelog, version, { test = false, limits = FEED_NOTES_LIMITS } = {}) {
  if (!RELEASE_VERSION_PATTERN.test(version)) {
    throw new ReleaseError(`"${version}" is not a release version (X.Y.Z or X.Y.Z-beta.N)`)
  }
  const first = { version, note: builtNote(changelog, version, test) }
  let bytes = utf8Bytes(first.note)
  if (bytes > limits.bytes) {
    throw new ReleaseError(
      `the notes of ${version} take ${bytes} bytes, more than the ${limits.bytes} a channel file may hold: shorten its CHANGELOG.md section`,
    )
  }
  const older = changelogVersions(changelog)
    .filter((other) => (compareReleaseVersions(other, version) ?? 0) < 0)
    .sort((a, b) => compareReleaseVersions(b, a) ?? 0)
  const entries = [first]
  for (const other of older) {
    if (entries.length >= limits.versions) break
    const note = exactSection(changelog, other) ?? ''
    if (bytes + utf8Bytes(note) > limits.bytes) break
    bytes += utf8Bytes(note)
    entries.push({ version: other, note })
  }
  return { entries, bytes, dropped: older.length - (entries.length - 1) }
}

/**
 * The line written into the channel files. Pure ASCII: every character outside printable ASCII is
 * written as a \uXXXX escape, which JSON and YAML double-quoted strings both read the same way
 * (YAML refuses some characters JSON allows raw, such as U+007F or U+2028).
 */
export function feedNotesLine(entries) {
  const json = JSON.stringify(entries.map((entry) => ({ version: entry.version, note: entry.note })))
  const ascii = json.replace(/[\u007f-￿]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`)
  return `${FEED_NOTES_KEY}: ${ascii}`
}

const isTopLevelNotes = (line) => new RegExp(`^${FEED_NOTES_KEY}:([ \\t]|$)`).test(line)

/**
 * The update file `yml` with `line` as its only top-level releaseNotes entry, at the end: an existing
 * one is replaced (with its indented continuation lines, should a block form ever be written), so
 * that running the step again gives the same bytes. The file's line ending is kept.
 */
export function withFeedNotes(yml, line) {
  const eol = yml.includes('\r\n') ? '\r\n' : '\n'
  const lines = yml.split(/\r?\n/)
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  const kept = []
  for (let i = 0; i < lines.length; i++) {
    if (!isTopLevelNotes(lines[i])) {
      kept.push(lines[i])
      continue
    }
    while (i + 1 < lines.length && /^[ \t]/.test(lines[i + 1])) i++
  }
  return `${[...kept, line].join(eol)}${eol}`
}

/**
 * The entries of the releaseNotes line of an update file, or null when it has none. Our own line is
 * JSON (feedNotesLine), so JSON.parse reads it exactly as js-yaml does (a test compares the two).
 * A line written in any other form is refused.
 * @param {string} yml
 * @param {string} label
 * @returns {unknown}
 */
export function readFeedNotes(yml, label) {
  const lines = yml.split(/\r?\n/).filter(isTopLevelNotes)
  if (lines.length === 0) return null
  if (lines.length > 1) throw new ReleaseError(`${label} has ${lines.length} top-level "${FEED_NOTES_KEY}" lines`)
  const value = lines[0].slice(FEED_NOTES_KEY.length + 1).trim()
  try {
    return JSON.parse(value)
  } catch {
    throw new ReleaseError(`${label}: the "${FEED_NOTES_KEY}" line is not the JSON list release:build-info writes`)
  }
}

/**
 * What is wrong with the notes of an update file built for `version`; empty when they are right.
 * @param {unknown} entries what readFeedNotes gave
 * @param {string} version
 * @param {{ versions: number, bytes: number }} [limits]
 * @returns {string[]}
 */
export function feedNotesProblems(entries, version, limits = FEED_NOTES_LIMITS) {
  if (entries === null) return [`has no "${FEED_NOTES_KEY}" line (run release:build-info again)`]
  if (!Array.isArray(entries) || entries.length === 0) return [`"${FEED_NOTES_KEY}" is not a non-empty list`]
  const problems = []
  let bytes = 0
  entries.forEach((entry, index) => {
    const keys = entry !== null && typeof entry === 'object' ? Object.keys(entry).sort().join(',') : ''
    if (keys !== 'note,version' || typeof entry.version !== 'string' || typeof entry.note !== 'string') {
      problems.push(`"${FEED_NOTES_KEY}" entry ${index + 1} is not { version, note }`)
      return
    }
    bytes += utf8Bytes(entry.note)
    if (!RELEASE_VERSION_PATTERN.test(entry.version)) {
      problems.push(`"${FEED_NOTES_KEY}" entry ${index + 1} has the version "${entry.version}"`)
    } else if (index > 0 && typeof entries[index - 1]?.version === 'string') {
      const order = compareReleaseVersions(entries[index - 1].version, entry.version)
      if (order !== null && order <= 0) problems.push(`"${FEED_NOTES_KEY}" is not newest first at ${entry.version}`)
    }
  })
  if (entries[0]?.version !== version) {
    problems.push(
      `"${FEED_NOTES_KEY}" starts with ${String(entries[0]?.version)}, not with the version built (${version})`,
    )
  }
  if (entries.length > limits.versions) problems.push(`"${FEED_NOTES_KEY}" holds ${entries.length} versions`)
  if (bytes > limits.bytes) problems.push(`"${FEED_NOTES_KEY}" holds ${bytes} bytes of notes`)
  return problems
}
