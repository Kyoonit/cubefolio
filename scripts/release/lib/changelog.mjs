// The sections of CHANGELOG.md: `## [X.Y.Z] — title`. The section of a version is its release notes.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { RELEASE_VERSION_PATTERN } from '../../../packages/contracts/src/release.ts'
import { ReleaseError } from './common.mjs'

/** The body of the section titled `[version]` (heading removed, trimmed), or null when absent or empty. */
export function exactSection(changelog, version) {
  const headings = [...changelog.matchAll(/^## \[([^\]]+)\][^\n]*$/gm)]
  for (let i = 0; i < headings.length; i++) {
    const heading = headings[i]
    if (heading[1] !== version) continue
    const start = heading.index + heading[0].length
    const end = i + 1 < headings.length ? headings[i + 1].index : changelog.length
    const body = changelog.slice(start, end).trim()
    return body === '' ? null : body
  }
  return null
}

/**
 * The notes of a version: its own section, or for X.Y.Z-beta.N the section of X.Y.Z when it has
 * none of its own. Returns { heading, body }, `heading` being the version the text was found under.
 */
export function releaseNotes(changelog, version) {
  const match = RELEASE_VERSION_PATTERN.exec(version)
  if (match === null) throw new ReleaseError(`"${version}" is not a release version (X.Y.Z or X.Y.Z-beta.N)`)
  const candidates = match[4] === undefined ? [version] : [version, `${match[1]}.${match[2]}.${match[3]}`]
  for (const heading of candidates) {
    const body = exactSection(changelog, heading)
    if (body !== null) return { heading, body }
  }
  throw new ReleaseError(`CHANGELOG.md has no non-empty section ${candidates.map((c) => `"## [${c}]"`).join(' or ')}`)
}

export const readChangelog = (root) => readFileSync(join(root, 'CHANGELOG.md'), 'utf8')
