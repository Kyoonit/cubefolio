// Maven versions and ranges (wave U6C, D-231). The matrices in maven/ are the output of maven-artifact's
// own classes (VersionRange.createFromVersionSpec, containsVersion, restrict; DefaultArtifactVersion
// .compareTo) run by the M1 harness on the same inputs: 3.8.5 (NeoForge 20.6 to 21.3) and 3.9.9 (21.4 on;
// 3.9.16 and 3.10.0 gave byte-identical output). Every cell must agree.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  compareMavenVersions,
  type MavenDialect,
  mavenDialectOfFml,
  parseMavenVersion,
  parseVersionRange,
  rangeContains,
  rangeHasRestrictions,
  restrictRanges,
  VersionRangeError,
} from '../../src/environments/mavenVersions.ts'

interface Matrix {
  readonly versions: readonly string[]
  readonly compare: readonly string[]
  readonly ranges: readonly (
    | { spec: string; ok: true; recommended: string | null; restrictions: number; contains: string }
    | { spec: string; ok: false; error: string }
  )[]
  readonly restrict: readonly {
    a: string
    b: string
    recommended: string | null
    restrictions: number
    hasRestrictions: boolean
    contains: string
  }[]
}

const matrix = (name: string) =>
  JSON.parse(readFileSync(new URL(`./maven/matrix-${name}.json`, import.meta.url), 'utf8')) as Matrix

const MATRICES: readonly [MavenDialect, Matrix][] = [
  ['3.8', matrix('3.8.5')],
  ['3.9', matrix('3.9.9')],
]

describe.each(MATRICES)('maven-artifact, dialect %s', (dialect, data) => {
  it(`compares ${data.versions.length} × ${data.versions.length} versions as DefaultArtifactVersion.compareTo`, () => {
    const parsed = data.versions.map((text) => parseMavenVersion(text, dialect))
    const wrong: string[] = []
    parsed.forEach((left, i) =>
      parsed.forEach((right, j) => {
        const result = compareMavenVersions(left, right)
        const symbol = result < 0 ? '<' : result > 0 ? '>' : '='
        if (symbol !== data.compare[i]?.[j]) wrong.push(`${left.text} ${symbol} ${right.text}`)
      }),
    )
    expect(wrong).toEqual([])
  })

  it(`parses ${data.ranges.length} specs and tests every version as VersionRange does`, () => {
    const wrong: string[] = []
    for (const expected of data.ranges) {
      let range
      try {
        range = parseVersionRange(expected.spec, dialect)
      } catch (error) {
        if (!(error instanceof VersionRangeError)) throw error
        if (expected.ok) wrong.push(`${expected.spec}: refused (${error.message})`)
        else if (error.message !== expected.error) wrong.push(`${expected.spec}: ${error.message} ≠ ${expected.error}`)
        continue
      }
      if (!expected.ok) {
        wrong.push(`${expected.spec}: accepted, maven-artifact says ${expected.error}`)
        continue
      }
      expect(range.recommended?.text ?? null).toBe(expected.recommended)
      expect(range.restrictions.length).toBe(expected.restrictions)
      const contains = data.versions.map((version) => (rangeContains(range, version) ? 'Y' : 'n')).join('')
      if (contains !== expected.contains) wrong.push(`${expected.spec}: ${contains} ≠ ${expected.contains}`)
    }
    expect(wrong).toEqual([])
  })

  it(`restricts ${data.restrict.length} pairs as VersionRange.restrict`, () => {
    for (const expected of data.restrict) {
      const range = restrictRanges(parseVersionRange(expected.a, dialect), parseVersionRange(expected.b, dialect))
      expect(range.recommended?.text ?? null, `${expected.a} & ${expected.b}`).toBe(expected.recommended)
      expect(range.restrictions.length, `${expected.a} & ${expected.b}`).toBe(expected.restrictions)
      expect(rangeHasRestrictions(range)).toBe(expected.hasRestrictions)
      const contains = data.versions.map((version) => (rangeContains(range, version) ? 'Y' : 'n')).join('')
      expect(contains, `${expected.a} & ${expected.b}`).toBe(expected.contains)
    }
  })
})

describe('parseVersionRange without a dialect', () => {
  it('accepts only what both dialects accept, and reads it as 3.9', () => {
    expect(() => parseVersionRange('(,)')).toThrow(VersionRangeError) // 3.8: identical boundaries
    expect(() => parseVersionRange('(1.0,1)')).toThrow(VersionRangeError) // 3.9: defies ordering
    expect(parseVersionRange('[21.1,)').dialect).toBe('3.9')
    expect(rangeContains(parseVersionRange(''), '1.0')).toBe(false) // no restriction: nothing fits
    expect(rangeContains(parseVersionRange(' '), '0.0NONE')).toBe(true) // FML's UNBOUNDED
  })
})

describe('mavenDialectOfFml', () => {
  it('follows the maven-artifact each NeoForge installer lists', () => {
    expect(['3.0.45', '4.0.23', '4.0.45', '5.0.8'].map(mavenDialectOfFml)).toEqual(['3.8', '3.8', '3.8', '3.8'])
    expect(['6.0.18', '7.0.13', '9.0.18', '10.0', '12.0'].map(mavenDialectOfFml)).toEqual([
      '3.9',
      '3.9',
      '3.9',
      '3.9',
      '3.9',
    ])
  })
})
