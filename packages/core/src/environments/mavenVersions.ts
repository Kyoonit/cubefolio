// Maven versions and version ranges, as FancyModLoader reads them (wave U6C, D-231): FML compares mod
// versions with org.apache.maven.artifact.versioning (MavenVersionAdapter.createFromVersionSpec,
// DefaultArtifactVersion), and the checks before any launch must accept and refuse exactly what the
// maven-artifact of the version's NeoForge accepts and refuses. Two dialects, by the maven-artifact each
// NeoForge release ships (its installer's version.json):
//   '3.8'  maven-artifact 3.8.5: NeoForge 20.6, 21.0, 21.1, 21.3 (FML 3 to 5)
//   '3.9'  maven-artifact 3.9.9, 3.9.16, 3.10.0 (identical sources): NeoForge 21.4 on (FML 6 on)
// They differ in two places: ComparableVersion.parseVersion reads `.X` (a dot then letters) as `-X` from
// 3.9 on, and VersionRange.parseRestriction refuses identical bounds as text in 3.8 (`(,)`, `[1,1]`) but
// equal bounds unless both inclusive in 3.9 (`(1.0,1)`).
// Each function is a port, named where it is used:
//   ComparableVersion.parseVersion / parseItem   parseMavenVersion
//   ComparableVersion.compareTo (Item.compareTo)  compareMavenVersions
//   VersionRange.createFromVersionSpec            parseVersionRange
//   VersionRange.containsVersion                  rangeContains
//   VersionRange.restrict                         restrictRanges (JarJarSelector.restrictRanges)
// Proofs: the U6C M1 note (sources quoted), and the tests, whose expected values come from maven-artifact
// 3.8.5, 3.9.9 and 3.10.0 run on the same inputs (.mas-data/u6c-trial/M1/harness).

export const MAVEN_DIALECTS = ['3.8', '3.9'] as const
export type MavenDialect = (typeof MAVEN_DIALECTS)[number]

/** A range maven-artifact refuses (InvalidVersionSpecificationException). */
export class VersionRangeError extends Error {
  readonly spec: string

  constructor(spec: string, message: string) {
    super(message)
    this.name = 'VersionRangeError'
    this.spec = spec
  }
}

/** ComparableVersion's items: numbers (by the Java type their length gives), qualifiers, sub-lists. */
type Item =
  | { readonly kind: 'int' | 'long' | 'big'; readonly value: bigint }
  | { readonly kind: 'string'; readonly value: string }
  | { readonly kind: 'list'; readonly items: Item[] }

/** A version as maven-artifact holds it: the text as written (DefaultArtifactVersion.toString) and its items. */
export interface MavenVersion {
  readonly text: string
  readonly dialect: MavenDialect
  readonly items: Item & { readonly kind: 'list' }
}

const MAX_INTITEM_LENGTH = 9
const MAX_LONGITEM_LENGTH = 18
const QUALIFIERS = ['alpha', 'beta', 'milestone', 'rc', 'snapshot', '', 'sp']
const ALIASES: Readonly<Record<string, string>> = { ga: '', final: '', release: '', cr: 'rc' }
const RELEASE_VERSION_INDEX = String(QUALIFIERS.indexOf(''))

/** Character.isDigit on one UTF-16 unit: a decimal digit of any script (a lone surrogate is none). */
const DIGIT = /^\p{Nd}$/u

/**
 * The zero of each run of ten decimal digits of the BMP (Character.digit reads any of them), built the
 * first time a non-ASCII digit is met.
 */
let digitZeros: number[] | null = null
function digitValue(unit: number): number {
  if (unit >= 0x30 && unit <= 0x39) return unit - 0x30
  if (digitZeros === null) {
    const zeros: number[] = []
    for (let code = 0x3a; code <= 0xffff; code++) {
      if (DIGIT.test(String.fromCharCode(code)) && !DIGIT.test(String.fromCharCode(code - 1))) {
        for (let start = code; DIGIT.test(String.fromCharCode(start)); start += 10) zeros.push(start)
      }
    }
    digitZeros = zeros
  }
  let zero = 0x30
  for (const candidate of digitZeros) if (candidate <= unit) zero = candidate
  return unit - zero
}

const isDigitUnit = (unit: string) => DIGIT.test(unit)

/** StringItem(value, followedByDigit): `a1` is alpha-1, `b1` beta-1, `m1` milestone-1; then the aliases. */
function stringItem(value: string, followedByDigit: boolean): Item {
  let text = value
  if (followedByDigit && text.length === 1) {
    if (text === 'a') text = 'alpha'
    else if (text === 'b') text = 'beta'
    else if (text === 'm') text = 'milestone'
  }
  return { kind: 'string', value: Object.hasOwn(ALIASES, text) ? (ALIASES[text] as string) : text }
}

/** ComparableVersion.stripLeadingZeroes: only ASCII '0' is stripped; all zeros stay as written. */
function stripLeadingZeroes(text: string): string {
  if (text.length === 0) return '0'
  for (let index = 0; index < text.length; index++) if (text[index] !== '0') return text.slice(index)
  return text
}

function parseItem(isDigit: boolean, text: string): Item {
  if (!isDigit) return stringItem(text, false)
  const digits = stripLeadingZeroes(text)
  let value = 0n
  for (let index = 0; index < digits.length; index++) value = value * 10n + BigInt(digitValue(digits.charCodeAt(index)))
  const kind = digits.length <= MAX_INTITEM_LENGTH ? 'int' : digits.length <= MAX_LONGITEM_LENGTH ? 'long' : 'big'
  return { kind, value }
}

function isNull(item: Item): boolean {
  if (item.kind === 'list') return item.items.length === 0
  if (item.kind === 'string') return comparableQualifier(item.value) === RELEASE_VERSION_INDEX
  return item.value === 0n
}

/** ListItem.normalize: trailing null items (0, "", empty list) go, up to the last item that is not a list. */
function normalize(list: Item & { kind: 'list' }): void {
  for (let index = list.items.length - 1; index >= 0; index--) {
    const last = list.items[index] as Item
    if (isNull(last)) list.items.splice(index, 1)
    else if (last.kind !== 'list') break
  }
}

/** ComparableVersion.parseVersion for the dialect (see the header). Never throws: every text is a version. */
export function parseMavenVersion(text: string, dialect: MavenDialect = '3.9'): MavenVersion {
  const items: Item & { kind: 'list' } = { kind: 'list', items: [] }
  const version = text.toLowerCase()
  let list = items
  const stack: (Item & { kind: 'list' })[] = [list]
  const push = () => {
    const next: Item & { kind: 'list' } = { kind: 'list', items: [] }
    list.items.push(next)
    list = next
    stack.push(next)
  }
  let isDigit = false
  let startIndex = 0
  for (let index = 0; index < version.length; index++) {
    const unit = version[index] as string
    if (unit === '.') {
      list.items.push(
        index === startIndex ? { kind: 'int', value: 0n } : parseItem(isDigit, version.slice(startIndex, index)),
      )
      startIndex = index + 1
    } else if (unit === '-') {
      list.items.push(
        index === startIndex ? { kind: 'int', value: 0n } : parseItem(isDigit, version.slice(startIndex, index)),
      )
      startIndex = index + 1
      push()
    } else if (isDigitUnit(unit)) {
      if (!isDigit && index > startIndex) {
        // 3.9: 1.0.0.X1 < 1.0.0-X2, `.X` read as `-X` for any qualifier X.
        if (dialect === '3.9' && list.items.length > 0) push()
        list.items.push(stringItem(version.slice(startIndex, index), true))
        startIndex = index
        push()
      }
      isDigit = true
    } else {
      if (isDigit && index > startIndex) {
        list.items.push(parseItem(true, version.slice(startIndex, index)))
        startIndex = index
        push()
      }
      isDigit = false
    }
  }
  if (version.length > startIndex) {
    if (dialect === '3.9' && !isDigit && list.items.length > 0) push()
    list.items.push(parseItem(isDigit, version.slice(startIndex)))
  }
  while (stack.length > 0) normalize(stack.pop() as Item & { kind: 'list' })
  return { text, dialect, items }
}

/** StringItem.comparableQualifier: known qualifiers by rank, unknown ones after them, by text. */
function comparableQualifier(qualifier: string): string {
  const index = QUALIFIERS.indexOf(qualifier)
  return index === -1 ? `${QUALIFIERS.length}-${qualifier}` : String(index)
}

/** Java's String.compareTo sign: UTF-16 units, then length. */
const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const sign = (value: bigint) => (value < 0n ? -1 : value > 0n ? 1 : 0)

/** Item.compareTo(other), `null` being "no item there". Only the sign is meaningful, as in Java. */
function compareItem(item: Item, other: Item | null): number {
  if (item.kind === 'list') {
    if (other === null) {
      for (const inner of item.items) {
        const result = compareItem(inner, null)
        if (result !== 0) return result
      }
      return 0
    }
    if (other.kind === 'string') return 1
    if (other.kind !== 'list') return -1 // a number
    const length = Math.max(item.items.length, other.items.length)
    for (let index = 0; index < length; index++) {
      const left = item.items[index] ?? null
      const right = other.items[index] ?? null
      const result = left === null ? (right === null ? 0 : -1 * compareItem(right, left)) : compareItem(left, right)
      if (result !== 0) return result
    }
    return 0
  }
  if (item.kind === 'string') {
    if (other === null) return compareText(comparableQualifier(item.value), RELEASE_VERSION_INDEX)
    if (other.kind === 'string') return compareText(comparableQualifier(item.value), comparableQualifier(other.value))
    return -1
  }
  // IntItem, LongItem, BigIntegerItem: a number of a longer type is larger, whatever its value.
  if (other === null) return item.value === 0n ? 0 : 1
  if (other.kind === 'string' || other.kind === 'list') return 1
  if (item.kind === other.kind) return sign(item.value - other.value)
  const rank = { int: 0, long: 1, big: 2 }
  return rank[item.kind] < rank[other.kind] ? -1 : 1
}

/** DefaultArtifactVersion.compareTo: ComparableVersion order (`1.21` = `1.21.0`, `1.0-beta` < `1.0`). */
export function compareMavenVersions(a: MavenVersion, b: MavenVersion): number {
  return Math.sign(compareItem(a.items, b.items))
}

// ---------------------------------------------------------------------------------------------
// Ranges

/** One `[lower,upper)` of a range; a null bound is open. */
export interface Restriction {
  readonly lower: MavenVersion | null
  readonly lowerInclusive: boolean
  readonly upper: MavenVersion | null
  readonly upperInclusive: boolean
}

/**
 * A range as VersionRange holds it: the spec as written, a recommended version (a soft requirement
 * such as `1.0`, `*` or ` `, which accepts every version), and the restrictions (none: nothing fits).
 */
export interface VersionRange {
  readonly spec: string
  readonly dialect: MavenDialect
  readonly recommended: MavenVersion | null
  readonly restrictions: readonly Restriction[]
}

const EVERYTHING: Restriction = { lower: null, lowerInclusive: false, upper: null, upperInclusive: false }

/** Java's String.trim: every character up to U+0020 at both ends. */
function javaTrim(text: string): string {
  let start = 0
  let end = text.length
  while (start < end && text.charCodeAt(start) <= 0x20) start++
  while (end > start && text.charCodeAt(end - 1) <= 0x20) end--
  return text.slice(start, end)
}

/** VersionRange.parseRestriction, for the dialect. */
function parseRestriction(spec: string, whole: string, dialect: MavenDialect): Restriction {
  const lowerInclusive = spec.startsWith('[')
  const upperInclusive = spec.endsWith(']')
  const process = javaTrim(spec.slice(1, spec.length - 1))
  const index = process.indexOf(',')
  if (index < 0) {
    if (!lowerInclusive || !upperInclusive)
      throw new VersionRangeError(whole, `Single version must be surrounded by []: ${spec}`)
    const version = parseMavenVersion(process, dialect)
    return { lower: version, lowerInclusive, upper: version, upperInclusive }
  }
  const lowerText = javaTrim(process.slice(0, index))
  const upperText = javaTrim(process.slice(index + 1))
  if (dialect === '3.8' && lowerText === upperText)
    throw new VersionRangeError(whole, `Range cannot have identical boundaries: ${spec}`)
  const lower = lowerText.length > 0 ? parseMavenVersion(lowerText, dialect) : null
  const upper = upperText.length > 0 ? parseMavenVersion(upperText, dialect) : null
  if (upper !== null && lower !== null) {
    const result = compareMavenVersions(upper, lower)
    if (dialect === '3.8' ? result < 0 : result < 0 || (result === 0 && (!lowerInclusive || !upperInclusive)))
      throw new VersionRangeError(whole, `Range defies version ordering: ${spec}`)
  }
  return { lower, lowerInclusive, upper, upperInclusive }
}

function parseIn(spec: string, dialect: MavenDialect): VersionRange {
  const restrictions: Restriction[] = []
  let process = spec
  let recommended: MavenVersion | null = null
  let upperBound: MavenVersion | null = null
  while (process.startsWith('[') || process.startsWith('(')) {
    const index1 = process.indexOf(')')
    const index2 = process.indexOf(']')
    let index = index2
    if ((index2 < 0 || index1 < index2) && index1 >= 0) index = index1
    if (index < 0) throw new VersionRangeError(spec, `Unbounded range: ${spec}`)
    const restriction = parseRestriction(process.slice(0, index + 1), spec, dialect)
    if (upperBound !== null) {
      if (restriction.lower === null || compareMavenVersions(restriction.lower, upperBound) < 0)
        throw new VersionRangeError(spec, `Ranges overlap: ${spec}`)
    }
    restrictions.push(restriction)
    upperBound = restriction.upper
    process = javaTrim(process.slice(index + 1))
    if (process.length > 0 && process.startsWith(',')) process = javaTrim(process.slice(1))
  }
  if (process.length > 0) {
    if (restrictions.length > 0)
      throw new VersionRangeError(spec, `Only fully-qualified sets allowed in multiple set scenario: ${spec}`)
    recommended = parseMavenVersion(process, dialect)
    restrictions.push(EVERYTHING)
  }
  return { spec, dialect, recommended, restrictions }
}

/**
 * VersionRange.createFromVersionSpec. With a dialect: that maven-artifact's reading. Without: the spec
 * must be read by both (a jar is imported before any version is chosen, and FML refuses the whole file
 * on a range its maven-artifact refuses), and the 3.9 reading is returned.
 */
export function parseVersionRange(spec: string, dialect?: MavenDialect): VersionRange {
  if (dialect !== undefined) return parseIn(spec, dialect)
  parseIn(spec, '3.8')
  return parseIn(spec, '3.9')
}

/** Restriction.containsVersion. */
function restrictionContains(restriction: Restriction, version: MavenVersion): boolean {
  if (restriction.lower !== null) {
    const comparison = compareMavenVersions(restriction.lower, version)
    if (comparison === 0 && !restriction.lowerInclusive) return false
    if (comparison > 0) return false
  }
  if (restriction.upper !== null) {
    const comparison = compareMavenVersions(restriction.upper, version)
    if (comparison === 0 && !restriction.upperInclusive) return false
    if (comparison < 0) return false
  }
  return true
}

/** VersionRange.containsVersion: any restriction contains it (a range of none contains nothing). */
export function rangeContains(range: VersionRange, version: MavenVersion | string): boolean {
  const read =
    typeof version === 'string' || version.dialect !== range.dialect
      ? parseMavenVersion(typeof version === 'string' ? version : version.text, range.dialect)
      : version
  return range.restrictions.some((restriction) => restrictionContains(restriction, read))
}

/** VersionRange.intersection (the restrictions of both lists, which are sorted and disjoint). */
function intersection(r1: readonly Restriction[], r2: readonly Restriction[]): Restriction[] {
  const out: Restriction[] = []
  let i1 = 0
  let i2 = 0
  let res1 = r1[i1++] as Restriction
  let res2 = r2[i2++] as Restriction
  const cmp = compareMavenVersions
  for (;;) {
    if (res1.lower === null || res2.upper === null || cmp(res1.lower, res2.upper) <= 0) {
      if (res1.upper === null || res2.lower === null || cmp(res1.upper, res2.lower) >= 0) {
        let lower: MavenVersion | null
        let lowerInclusive: boolean
        if (res1.lower === null) {
          lower = res2.lower
          lowerInclusive = res2.lowerInclusive
        } else if (res2.lower === null) {
          lower = res1.lower
          lowerInclusive = res1.lowerInclusive
        } else {
          const comparison = cmp(res1.lower, res2.lower)
          if (comparison < 0) {
            lower = res2.lower
            lowerInclusive = res2.lowerInclusive
          } else if (comparison === 0) {
            lower = res1.lower
            lowerInclusive = res1.lowerInclusive && res2.lowerInclusive
          } else {
            lower = res1.lower
            lowerInclusive = res1.lowerInclusive
          }
        }
        let upper: MavenVersion | null
        let upperInclusive: boolean
        if (res1.upper === null) {
          upper = res2.upper
          upperInclusive = res2.upperInclusive
        } else if (res2.upper === null) {
          upper = res1.upper
          upperInclusive = res1.upperInclusive
        } else {
          const comparison = cmp(res1.upper, res2.upper)
          if (comparison < 0) {
            upper = res1.upper
            upperInclusive = res1.upperInclusive
          } else if (comparison === 0) {
            upper = res1.upper
            upperInclusive = res1.upperInclusive && res2.upperInclusive
          } else {
            upper = res2.upper
            upperInclusive = res2.upperInclusive
          }
        }
        // Equal bounds are kept only when both are inclusive.
        if (lower === null || upper === null || cmp(lower, upper) !== 0) {
          out.push({ lower, lowerInclusive, upper, upperInclusive })
        } else if (lowerInclusive && upperInclusive) {
          out.push({ lower, lowerInclusive, upper, upperInclusive })
        }
        // `upper == res2.getUpperBound()`: object identity, as in Java (null == null too).
        if (upper === res2.upper) {
          if (i2 < r2.length) res2 = r2[i2++] as Restriction
          else break
        } else if (i1 < r1.length) res1 = r1[i1++] as Restriction
        else break
      } else if (i1 < r1.length) res1 = r1[i1++] as Restriction
      else break
    } else if (i2 < r2.length) res2 = r2[i2++] as Restriction
    else break
  }
  return out
}

/**
 * VersionRange.restrict: the intersection of two ranges, with the recommended version of the first, else
 * of the second, when the intersection holds it (JarJarSelector intersects the ranges of one artifact).
 */
export function restrictRanges(a: VersionRange, b: VersionRange): VersionRange {
  const restrictions =
    a.restrictions.length === 0 || b.restrictions.length === 0 ? [] : intersection(a.restrictions, b.restrictions)
  let recommended: MavenVersion | null = null
  if (restrictions.length > 0) {
    for (const restriction of restrictions) {
      if (a.recommended !== null && restrictionContains(restriction, a.recommended)) {
        recommended = a.recommended
        break
      } else if (recommended === null && b.recommended !== null && restrictionContains(restriction, b.recommended)) {
        recommended = b.recommended
      }
    }
  } else if (a.recommended !== null) recommended = a.recommended
  else if (b.recommended !== null) recommended = b.recommended
  return { spec: `${a.spec} ∩ ${b.spec}`, dialect: a.dialect, recommended, restrictions }
}

/** VersionRange.hasRestrictions: some restriction and no recommended version. */
export function rangeHasRestrictions(range: VersionRange): boolean {
  return range.restrictions.length > 0 && range.recommended === null
}

/** The dialect of a FancyModLoader version (its NeoForge's maven-artifact, see the header). */
export function mavenDialectOfFml(fmlVersion: string): MavenDialect {
  const major = Number.parseInt(fmlVersion, 10)
  return Number.isFinite(major) && major <= 5 ? '3.8' : '3.9'
}
