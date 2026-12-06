// Fabric Loader's versions and version predicates, as Fabric Loader 0.20.1 reads them (wave U6B,
// D-222): the checks before any launch must accept and refuse exactly what the loader the agents run
// accepts and refuses. Each function is a port of the loader's code, named where it is used:
//   VersionParser.parse                  parseFabricVersion
//   SemanticVersionImpl(String, boolean) parseSemantic
//   SemanticVersionImpl.compareTo        compareFabricVersions
//   VersionPredicateParser.parse         parseVersionPredicate
//   VersionComparisonOperator.test       testTerm
//   ModDependencyImpl.matches            matchesPredicate (an array is "any of them")
//   McVersionLookup.getRelease/normalizeVersion  fabricMinecraftVersion
// Proofs: the U6B A1 note (classes and methods quoted), and the tests, whose expected values come from
// the loader's own code run on the same inputs.

/** SemanticVersion.COMPONENT_WILDCARD (Integer.MIN_VALUE): `x`, `X` or `*` in a predicate's version. */
const WILDCARD = -2147483648
const INT_MAX = 2147483647

export const FABRIC_VERSION_ERROR_CODES = ['invalid', 'unsupported'] as const
export type FabricVersionErrorCode = (typeof FABRIC_VERSION_ERROR_CODES)[number]

/**
 * A version or a predicate Fabric Loader refuses (`invalid`: VersionParsingException, or the
 * IllegalArgumentException of a wildcard-only predicate), or one Cubefolio cannot read exactly
 * (`unsupported`: a number written with non-ASCII digits, which Java's Integer.parseInt accepts).
 */
export class FabricVersionError extends Error {
  readonly code: FabricVersionErrorCode

  constructor(code: FabricVersionErrorCode, message: string) {
    super(message)
    this.name = 'FabricVersionError'
    this.code = code
  }
}

/** A version as Fabric Loader holds it: a SemanticVersionImpl, or a StringVersion when it is not one. */
export type FabricVersion =
  | {
      readonly kind: 'semantic'
      /** Version core numbers; WILDCARD only in a predicate's version. */
      readonly components: readonly number[]
      /** After the first `-` (may be empty: `1.0-`); null when there is no `-`. */
      readonly prerelease: string | null
      /** After the first `+`; null when there is none. Never compared. */
      readonly build: string | null
      /** getFriendlyString(): rebuilt from the parts (`1.01` reads `1.1`). */
      readonly text: string
    }
  | { readonly kind: 'string'; readonly text: string }

type Semantic = Extract<FabricVersion, { kind: 'semantic' }>

const DOT_SEPARATED_ID = /^(?:|[-0-9A-Za-z]+(?:\.[-0-9A-Za-z]+)*)$/
const UNSIGNED_INTEGER = /^(?:0|[1-9][0-9]*)$/
const ASCII_DIGITS = /^[0-9]+$/
/** A decimal digit of any script: Java's Character.digit(c, 10) reads them all. */
const ANY_DIGIT = /\p{Nd}/u

function friendly(components: readonly number[], prerelease: string | null, build: string | null): string {
  let text = components.map((component) => (component === WILDCARD ? 'x' : String(component))).join('.')
  if (prerelease !== null) text += `-${prerelease}`
  if (build !== null) text += `+${build}`
  return text
}

function semantic(components: readonly number[], prerelease: string | null, build: string | null): Semantic {
  return { kind: 'semantic', components, prerelease, build, text: friendly(components, prerelease, build) }
}

/** Integer.parseInt of one version component; null where Java throws NumberFormatException. */
function parseComponent(text: string): number | null {
  if (!ASCII_DIGITS.test(text)) {
    if (ANY_DIGIT.test(text) && /^\p{Nd}+$/u.test(text)) {
      throw new FabricVersionError('unsupported', `version component written with non-ASCII digits: ${text}`)
    }
    return null
  }
  const value = Number(text.replace(/^0+(?=.)/, ''))
  return text.replace(/^0+(?=.)/, '').length > 10 || value > INT_MAX ? null : value
}

/**
 * SemanticVersionImpl(version, storeX): the first `+` starts the build, then the first `-` the
 * pre-release (`[-0-9A-Za-z]` dot-separated, or empty), then `.`-separated whole numbers; with
 * `storeX`, `x`/`X`/`*` as trailing components (none after a wildcard, none with a pre-release, not
 * alone), extra trailing wildcards dropped (`1.x.x` is `1.x`). Throws FabricVersionError where the
 * loader throws VersionParsingException.
 */
function parseSemantic(input: string, storeX: boolean): Semantic {
  let version = input
  let build: string | null = null
  const plus = version.indexOf('+')
  if (plus >= 0) {
    build = version.slice(plus + 1)
    version = version.slice(0, plus)
  }
  let prerelease: string | null = null
  const dash = version.indexOf('-')
  if (dash >= 0) {
    prerelease = version.slice(dash + 1)
    version = version.slice(0, dash)
  }
  const invalid = (why: string) => new FabricVersionError('invalid', `${why}: ${input}`)
  if (prerelease !== null && !DOT_SEPARATED_ID.test(prerelease)) throw invalid('invalid pre-release')
  if (version.endsWith('.')) throw invalid('version ends with a dot')
  if (version.startsWith('.')) throw invalid('version starts with a dot')
  const strings = version.split('.')
  let components: number[] = []
  let firstWildcard = -1
  for (const [index, text] of strings.entries()) {
    if (storeX) {
      if (text === 'x' || text === 'X' || text === '*') {
        if (prerelease !== null) throw invalid('a pre-release cannot use a wildcard')
        components.push(WILDCARD)
        if (firstWildcard < 0) firstWildcard = index
        continue
      } else if (index > 0 && components[index - 1] === WILDCARD) {
        throw invalid('a number after a wildcard')
      }
    }
    const value = parseComponent(text)
    if (value === null) throw invalid(`component "${text}" is not a whole number`)
    components.push(value)
  }
  if (storeX && components.length === 1 && components[0] === WILDCARD) throw invalid('a wildcard alone')
  if (firstWildcard > 0 && components.length > firstWildcard + 1) components = components.slice(0, firstWildcard + 1)
  return semantic(components, prerelease, build)
}

/** VersionParser.parse(text, storeX): a semantic version when it is one, else a StringVersion. */
function parseVersion(text: string, storeX: boolean): FabricVersion {
  if (text.length === 0) throw new FabricVersionError('invalid', 'a version must be a non-empty string')
  try {
    return parseSemantic(text, storeX)
  } catch (error) {
    if (error instanceof FabricVersionError && error.code === 'invalid') return { kind: 'string', text }
    throw error
  }
}

/**
 * A mod's version as Fabric Loader reads `version` in fabric.mod.json (VersionParser.parse(s, false)):
 * a semantic version when it is one, else a StringVersion compared as a plain string. Empty: refused.
 */
export function parseFabricVersion(text: string): FabricVersion {
  return parseVersion(text, false)
}

/** getVersionComponent: past the end, `x` again after a wildcard, else 0. */
function componentAt(version: Semantic, index: number): number {
  const { components } = version
  if (index < components.length) return components[index] as number
  return components[components.length - 1] === WILDCARD ? WILDCARD : 0
}

const hasWildcard = (version: Semantic) => version.components.some((component) => component < 0)

/** Java's String.compareTo, by UTF-16 code units: only its sign is used. */
const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** SemanticVersionImpl.compareTo for two semantic versions. */
function compareSemantic(a: Semantic, b: Semantic): number {
  const count = Math.max(a.components.length, b.components.length)
  for (let index = 0; index < count; index++) {
    const first = componentAt(a, index)
    const second = componentAt(b, index)
    if (first === WILDCARD || second === WILDCARD) continue
    if (first !== second) return first < second ? -1 : 1
  }
  if (a.prerelease === null && b.prerelease === null) return 0
  if (a.prerelease !== null && b.prerelease !== null) {
    // StringTokenizer(".") skips empty tokens.
    const partsA = a.prerelease.split('.').filter((part) => part.length > 0)
    const partsB = b.prerelease.split('.').filter((part) => part.length > 0)
    for (const [index, partA] of partsA.entries()) {
      const partB = partsB[index]
      if (partB === undefined) return 1
      const numericA = UNSIGNED_INTEGER.test(partA)
      const numericB = UNSIGNED_INTEGER.test(partB)
      if (numericA && numericB) {
        if (partA.length !== partB.length) return partA.length < partB.length ? -1 : 1
      } else if (numericA) {
        return -1
      } else if (numericB) {
        return 1
      }
      const compare = compareText(partA, partB)
      if (compare !== 0) return compare
    }
    return partsB.length > partsA.length ? -1 : 0
  }
  if (a.prerelease !== null) return hasWildcard(b) ? 0 : -1
  return hasWildcard(a) ? 0 : 1
}

/**
 * Version.compareTo, sign only: two semantic versions by SemanticVersionImpl.compareTo (build
 * ignored), anything else by the friendly strings (StringVersion.compareTo).
 */
export function compareFabricVersions(a: FabricVersion, b: FabricVersion): number {
  if (a.kind === 'semantic' && b.kind === 'semantic') return compareSemantic(a, b)
  return compareText(a.text, b.text)
}

// ---------------------------------------------------------------------------------------------
// Predicates

/** VersionComparisonOperator, in the order the loader tries them (`>=` before `>`). */
const OPERATORS = [
  { text: '>=', minInclusive: true, maxInclusive: false },
  { text: '<=', minInclusive: false, maxInclusive: true },
  { text: '>', minInclusive: false, maxInclusive: false },
  { text: '<', minInclusive: false, maxInclusive: false },
  { text: '=', minInclusive: true, maxInclusive: true },
  { text: '~', minInclusive: true, maxInclusive: false },
  { text: '^', minInclusive: true, maxInclusive: false },
] as const
type Operator = (typeof OPERATORS)[number]['text']
const EQUAL = OPERATORS[4]

/** One term: an operator and the version it compares with. */
export interface FabricPredicateTerm {
  readonly operator: Operator
  readonly version: FabricVersion
}

/** A predicate: every term must hold (an empty list is "any version"). */
export interface FabricVersionPredicate {
  readonly terms: readonly FabricPredicateTerm[]
}

/** Java's String.trim(): every character up to U+0020 at both ends. */
function javaTrim(text: string): string {
  let start = 0
  let end = text.length
  while (start < end && text.charCodeAt(start) <= 0x20) start++
  while (end > start && text.charCodeAt(end - 1) <= 0x20) end--
  return text.slice(start, end)
}

/**
 * VersionPredicateParser.parse: `""` or `*` is any version; else space-separated terms, all required,
 * each an optional operator and a version (`x` wildcards turned into `^`, `~` or a pair of bounds; a
 * non-semantic version only with an inclusive operator, then read as `=`). Throws FabricVersionError
 * where the loader refuses the predicate, which refuses the whole fabric.mod.json.
 */
export function parseVersionPredicate(predicate: string): FabricVersionPredicate {
  if (predicate === '' || predicate === '*') return { terms: [] }
  const terms: FabricPredicateTerm[] = []
  for (const raw of predicate.split(' ')) {
    let text = javaTrim(raw)
    if (text === '' || text === '*') continue
    let operator: (typeof OPERATORS)[number] = EQUAL
    for (const candidate of OPERATORS) {
      if (text.startsWith(candidate.text)) {
        operator = candidate
        text = text.slice(candidate.text.length)
        break
      }
    }
    let version = parseVersion(text, true)
    if (version.kind === 'semantic') {
      if (hasWildcard(version)) {
        if (operator !== EQUAL) {
          throw new FabricVersionError('invalid', `a wildcard needs "=" or no operator: ${predicate}`)
        }
        const count = version.components.length
        const kept = Array.from({ length: count - 1 }, (_, index) => componentAt(version as Semantic, index))
        // new SemanticVersionImpl(int[], "", build) refuses a leading wildcard (IllegalArgumentException).
        if (kept.length === 0 || kept[0] === WILDCARD) {
          throw new FabricVersionError('invalid', `a wildcard-only version: ${predicate}`)
        }
        const bound = semantic(kept, '', version.build)
        if (count <= 3) {
          terms.push({ operator: count === 2 ? '^' : '~', version: bound })
        } else {
          terms.push({ operator: '>=', version: bound })
          const next = [...kept]
          next[next.length - 1] = (next[next.length - 1] as number) + 1
          terms.push({ operator: '<', version: semantic(next, '', null) })
        }
        continue
      }
    } else if (!operator.minInclusive && !operator.maxInclusive) {
      throw new FabricVersionError('invalid', `"<" and ">" need a semantic version: ${predicate}`)
    } else {
      operator = EQUAL
      version = { kind: 'string', text: version.text }
    }
    terms.push({ operator: operator.text, version })
  }
  return { terms }
}

/** VersionComparisonOperator.test(a, b). */
function testTerm(version: FabricVersion, term: FabricPredicateTerm): boolean {
  const reference = term.version
  if (version.kind === 'semantic' && reference.kind === 'semantic') {
    const compare = compareSemantic(version, reference)
    switch (term.operator) {
      case '>=':
        return compare >= 0
      case '<=':
        return compare <= 0
      case '>':
        return compare > 0
      case '<':
        return compare < 0
      case '=':
        return compare === 0
      case '~':
        return (
          compare >= 0 &&
          componentAt(version, 0) === componentAt(reference, 0) &&
          componentAt(version, 1) === componentAt(reference, 1)
        )
      case '^':
        return compare >= 0 && componentAt(version, 0) === componentAt(reference, 0)
    }
  }
  const operator = OPERATORS.find((candidate) => candidate.text === term.operator) as (typeof OPERATORS)[number]
  return (operator.minInclusive || operator.maxInclusive) && version.text === reference.text
}

/** Whether a parsed version satisfies one parsed predicate (all its terms). */
export function predicateMatches(version: FabricVersion, predicate: FabricVersionPredicate): boolean {
  return predicate.terms.every((term) => testTerm(version, term))
}

/**
 * ModDependencyImpl.matches: whether `version` (read as a mod's version) satisfies any of the
 * predicates (fabric.mod.json's array; a single string is a list of one; an empty list matches
 * nothing). Throws FabricVersionError for a version or a predicate the loader refuses.
 */
export function matchesPredicate(version: string, predicates: readonly string[]): boolean {
  const parsed = parseFabricVersion(version)
  return predicates.some((predicate) => predicateMatches(parsed, parseVersionPredicate(predicate)))
}

/**
 * The version of the `java` built-in mod: ModDiscoverer.createJavaMod reads
 * `java.specification.version` without its `1.` prefix (`1.8` is `8`, `21` stays `21`).
 */
export function fabricJavaVersion(javaMajor: number): string {
  return String(javaMajor)
}

// ---------------------------------------------------------------------------------------------
// The Minecraft version Fabric Loader sees (McVersionLookup)

const DATE_BASED_PATTERN = /^(\d{2}\.\d+(?:\.\d+)?)(?:-(snapshot|pre|rc)-(\d+))?$/
const RELEASE_PATTERN = /^(1\.(\d+)(?:\.(\d+))?)(?:-(\d+))?(?:[ _]([Uu]nobfuscated))?$/
const PRE_RELEASE_PATTERN = /^.+(?:-pre| Pre-?[Rr]elease ?)(?:(\d+)(?: ;\))?)?(?:-(\d+))?(?:[ _]([Uu]nobfuscated))?$/
const RELEASE_CANDIDATE_PATTERN = /^.+(?:-rc| RC| [Rr]elease Candidate )(\d+)(?:-(\d+))?(?:[ _]([Uu]nobfuscated))?$/
const SNAPSHOT_PATTERN = /^(?:Snapshot )?(\d+)w0?(0|[1-9]\d*)([a-z])(?:-(\d+)|[ _]([Uu]nobfuscated))?$/

/** McVersionLookup.getRelease, on the forms fabricMinecraftVersion accepts. */
function minecraftRelease(version: string): string | null {
  let match = DATE_BASED_PATTERN.exec(version)
  if (match) return match[1] as string
  match = RELEASE_PATTERN.exec(version)
  if (match) return match[1] as string
  for (const marker of ['-pre', '-rc', ' Pre-Release', ' Pre-release', ' Prerelease', ' RC', ' Release Candidate']) {
    const at = version.indexOf(marker)
    if (at >= 0) return version.slice(0, at)
  }
  match = SNAPSHOT_PATTERN.exec(version)
  if (!match) return null
  const year = Number(match[1])
  const week = Number(match[2])
  // The loader's table of weekly snapshots, kept in its order (1.14 and later only: older ids are not
  // read by fabricMinecraftVersion).
  if (year === 26 && week === 14) return '26.1.1'
  if ((year === 25 && week >= 41) || year > 25) return '1.21.11'
  if (year === 25 && week >= 31 && week <= 37) return '1.21.9'
  if (year === 25 && week >= 15 && week <= 21) return '1.21.6'
  if (year === 25 && week >= 2 && week <= 10) return '1.21.5'
  if (year === 24 && week >= 44) return '1.21.4'
  if (year === 24 && week >= 33 && week <= 40) return '1.21.2'
  if (year === 24 && week >= 18 && week <= 21) return '1.21'
  if ((year === 23 && week >= 51) || (year === 24 && week <= 14)) return '1.20.5'
  if (year === 23 && week >= 40 && week <= 46) return '1.20.3'
  if (year === 23 && week >= 31 && week <= 35) return '1.20.2'
  if (year === 23 && week >= 12 && week <= 18) return '1.20'
  if (year === 23 && week <= 7) return '1.19.4'
  if (year === 22 && week >= 42) return '1.19.3'
  if (year === 22 && week === 24) return '1.19.1'
  if (year === 22 && week >= 11 && week <= 19) return '1.19'
  if (year === 22 && week >= 3 && week <= 7) return '1.18.2'
  if (year === 21 && week >= 37 && week <= 44) return '1.18'
  if ((year === 20 && week >= 45) || (year === 21 && week <= 20)) return '1.17'
  if (year === 20 && week >= 27 && week <= 30) return '1.16.2'
  if (year === 20 && week >= 6 && week <= 22) return '1.16'
  if (year === 19 && week >= 34) return '1.15'
  if ((year === 18 && week >= 43) || (year === 19 && week <= 14)) return '1.14'
  return null
}

/** McVersionLookup.normalizeVersion(String): separators between numbers and letters, no leading zero. */
function normalizePlain(version: string): string {
  let out = ''
  let lastIsDigit = false
  let lastIsLeadingZero = false
  let lastIsSeparator = false
  for (let index = 0; index < version.length; index++) {
    let character = version[index] as string
    if (character >= '0' && character <= '9') {
      if (index > 0 && !lastIsDigit && !lastIsSeparator) out += '.'
      else if (lastIsDigit && lastIsLeadingZero) out = out.slice(0, -1)
      lastIsLeadingZero = character === '0' && (!lastIsDigit || lastIsLeadingZero)
      lastIsSeparator = false
      lastIsDigit = true
    } else if (character === '.' || character === '-') {
      if (lastIsSeparator) continue
      lastIsSeparator = true
      lastIsDigit = false
    } else if (!/[A-Za-z]/.test(character)) {
      if (lastIsSeparator) continue
      character = '.'
      lastIsSeparator = true
      lastIsDigit = false
    } else {
      if (lastIsDigit) out += '.'
      lastIsSeparator = false
      lastIsDigit = false
    }
    out += character
  }
  return out.replace(/^\.+/, '').replace(/\.+$/, '')
}

/** VersionPredicateParser.parse("<=1.16").test(release): pre-releases up to 1.16 are `rc`, later `beta`. */
const isLegacyRelease = (release: string) => {
  const parsed = parseVersion(release, false)
  return parsed.kind === 'semantic' && compareSemantic(parsed, semantic([1, 16], null, null)) <= 0
}

/** McVersionLookup.normalizeVersion(name, release), on the forms fabricMinecraftVersion accepts. */
function normalizeMinecraft(name: string, release: string): string | null {
  if (name === release) return normalizePlain(name)
  let out = `${normalizePlain(release)}-`
  let timestamp: string | null = null
  let match = DATE_BASED_PATTERN.exec(name)
  if (match) {
    if (match[2] !== undefined) out += `${match[2] === 'snapshot' ? 'alpha' : match[2]}.${match[3] as string}`
  } else if ((match = RELEASE_PATTERN.exec(name))) {
    if (match[4] !== undefined) timestamp = match[4]
    else if (match[5] !== undefined) timestamp = 'unobfuscated'
    out = out.slice(0, -1)
  } else if (name.startsWith(release)) {
    if ((match = RELEASE_CANDIDATE_PATTERN.exec(name))) {
      let build = match[1] as string
      if (match[2] !== undefined) timestamp = match[2]
      else if (match[3] !== undefined) timestamp = 'unobfuscated'
      // "a hack to fake 1.16's new release candidates to follow on from the 8 pre releases"
      if (release === '1.16') build = String(8 + Number(build))
      out += `rc.${build}`
    } else if ((match = PRE_RELEASE_PATTERN.exec(name))) {
      const build = match[1]
      if (match[2] !== undefined) timestamp = match[2]
      else if (match[3] !== undefined) timestamp = 'unobfuscated'
      // An unnumbered pre-release of 1.14 or later is `rc` (showAsRelease only covers 1.2 to 1.7).
      if (build === undefined) out += 'rc'
      else out += `${isLegacyRelease(release) ? 'rc.' : 'beta.'}${build}`
    } else {
      return null
    }
  } else if ((match = SNAPSHOT_PATTERN.exec(name))) {
    if (match[4] !== undefined) timestamp = match[4]
    else if (match[5] !== undefined) timestamp = 'unobfuscated'
    out += `alpha.${match[1] as string}.${match[2] as string}.${match[3] as string}`
  } else {
    return null
  }
  return timestamp === null ? out : `${out}+${timestamp}`
}

/**
 * Ids whose `version.json` Fabric Loader reads (18w47b and later, D-222), in the forms Mojang's version
 * manifest uses: 26.x (`26.4`, `26.4-snapshot-1`, `26.4-pre-3`, `26.4-rc-1`), releases from 1.14,
 * their pre-releases and release candidates (`1.14 Pre-Release 1`, `1.14.4-pre1`, `1.16-rc1`), and
 * weekly snapshots from 18w47b (`24w14a`).
 */
const SUPPORTED_ID_FORMS = [
  /^\d{2}\.\d+(?:\.\d+)?(?:-(?:snapshot|pre|rc)-\d+)?$/,
  /^1\.(\d+)(?:\.\d+)?(?:-(?:pre|rc)\d+| Pre-Release \d+)?$/,
  /^(\d{2})w(\d{2})([a-z])$/,
]

/** April fools versions: their version.json is not known to match their id (none has an agent). */
const UNCHECKED_IDS = new Set(['26w14a'])

/**
 * The version string Fabric Loader 0.20.1 gives the `minecraft` built-in mod for a Mojang version id,
 * the one `depends.minecraft` is tested against (MinecraftGameProvider.getBuiltinMods,
 * McVersionLookup.normalizeVersion(name, getRelease(name))): `1.21.4`, `1.20.5-beta.1` (1.20.5-pre1),
 * `1.16-rc.9` (1.16-rc1), `1.14-rc.1` (1.14 Pre-Release 1), `1.20.5-alpha.24.14.a` (24w14a),
 * `26.4-alpha.1` (26.4-snapshot-1).
 *
 * The loader takes the name from the game jar's `version.json` (id or name, the shorter; its
 * `release_target` when present). For every id accepted here that string is the id itself and the
 * release target the one getRelease computes (checked on the real jars of 1.14 to 26.4). Null for
 * any other id: before 18w47b (no version.json: the loader reads class constants, `1.0` gives
 * `1.0.0`), April fools versions, experimental snapshots, combat tests, unknown forms. A null gives
 * the `version-not-checked` note: the game checks the dependency itself at launch.
 */
export function fabricMinecraftVersion(id: string): string | null {
  if (UNCHECKED_IDS.has(id)) return null
  const [dateBased, release, snapshot] = SUPPORTED_ID_FORMS as [RegExp, RegExp, RegExp]
  if (!dateBased.test(id)) {
    const releaseMatch = release.exec(id)
    if (releaseMatch) {
      if (Number(releaseMatch[1]) < 14) return null
    } else {
      const snapshotMatch = snapshot.exec(id)
      if (!snapshotMatch) return null
      const year = Number(snapshotMatch[1])
      const week = Number(snapshotMatch[2])
      const letter = snapshotMatch[3] as string
      // version.json exists from 18w47b ("version.json - contains version and target release for 18w47b+").
      if (year < 18 || (year === 18 && (week < 47 || (week === 47 && letter < 'b')))) return null
    }
  }
  const releaseOf = minecraftRelease(id)
  return releaseOf === null ? null : normalizeMinecraft(id, releaseOf)
}
