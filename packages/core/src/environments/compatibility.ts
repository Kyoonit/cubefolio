// Compatibility of a resource pack with a version, by each version's own rule (wave U6A, D-212), as
// read in the game code of every era (classes and methods quoted in the U6A notes and D-212):
//
// - 1.6.1 to 1.20.1 read `pack_format` alone. 1.6.x refuses a pack.mcmeta without it or below 1
//   (PackMetadataSerializer getIntOrDefault(…, 1, MAX)), 1.7 on without it; 1.8.9 to 1.12.2 warn when
//   it differs and load the pack once the player confirms (ResourcePackEntry, ResourcePacks `== N ||
//   incompatibleResourcePacks`), 1.13 to 1.20.1 the same through PackCompatibility (`< TOO_OLD`, `>
//   TOO_NEW`). 1.6.1 to 1.8.8 never compare it: they load a pack of any format without a word.
//   Cubefolio still says `partial` for another format there (its files are laid out for another
//   version, so most of them do not apply) and asks for the same acceptance; the instance writes
//   `incompatibleResourcePacks`, which those versions ignore, so the game loads it all the same.
// - 1.20.2 to 1.21.8 (formats 16 to 64) read `supported_formats` too (Pack.getDeclaredPackVersions:
//   the declared range when it holds `pack_format`, else `pack_format` alone) and compare the range
//   (PackCompatibility.forVersion: `max < current` TOO_OLD, `current < min` TOO_NEW). Overlay entries
//   need `formats`; an entry without it fails the whole overlays section, and the game hides the pack.
// - 1.21.9 on (formats 65 and later, `major.minor`) check the declarations first
//   (PackFormat.IntermediaryFormat.validate, ported below) and compare `min_format`/`max_format` with
//   minors. A pack.mcmeta that breaks those rules is not refused by the game: it reads it with the
//   fallback section and shows it as of UNKNOWN compatibility, loadable once confirmed: Cubefolio
//   says `partial` (`unknown-format`) and loads it only when the user accepted it. Overlays that break
//   the rules hide the pack (`incompatible`, `no-format`).
//
// From 1.13 the game skips a compatible pack listed in incompatibleResourcePacks and drops an
// incompatible one that is not: `compatible` here must be exactly the game's isCompatible().
import {
  comparePackFormats,
  FIRST_MINOR_PACK_FORMAT,
  type PackCompatibility,
  type PackCompatibilityReason,
  type PackFormat,
  type PackFormatRange,
  type PackMetadata,
  type PackOverlay,
  verdictOfReason,
} from '@mas/contracts'
import { isTexturePackEra, packLimitFor } from './packFormats.ts'

/** First format that reads `filter` (1.19, format 9; 1.18.2, format 8, has no ResourceFilterSection). */
export const FIRST_FILTER_FORMAT = 9
/**
 * First format that reads `supported_formats` and overlays: 16, snapshot 23w31a, which brought both
 * (1.20.1, format 15, has no OverlayMetadataSection; 1.20.2, format 18, has them).
 */
export const FIRST_RANGE_FORMAT = 16
/** PackFormat.lastPreMinorVersion(CLIENT_RESOURCES): the last format written without a minor. */
export const LAST_PRE_MINOR_FORMAT = FIRST_MINOR_PACK_FORMAT - 1
/** "Multi-version packs cannot support minimum version of less than 15" (validatePackFormatForRange). */
const FIRST_MULTI_VERSION_FORMAT = 15

/** The declarations of a pack or an overlay entry, as PackFormat.IntermediaryFormat holds them. */
interface Declared {
  readonly min: PackFormat | null
  readonly max: PackFormat | null
  readonly format: number | null
  /** `supported_formats` or `formats`: majors. */
  readonly supported: { readonly min: number; readonly max: number } | null
}

type Validated = { readonly range: PackFormatRange } | { readonly error: string }

const majors = (range: PackFormatRange | null) =>
  range === null ? null : { min: range.min.major, max: range.max.major }

const formatOf = (major: number): PackFormat => ({ major, minor: 0 })

/** validatePackFormatForRange: `pack_format` inside the majors, and from 15. */
function packFormatProblem(format: number, min: number, max: number): string | null {
  if (format < min || format > max) return `pack_format ${format} is outside ${min} to ${max}`
  return format < FIRST_MULTI_VERSION_FORMAT ? `pack_format ${format} is below ${FIRST_MULTI_VERSION_FORMAT}` : null
}

/**
 * PackFormat.IntermediaryFormat.validate (1.21.9 on), the declarations the record can hold (min and
 * max both or neither, min not after max: parsePackMetadata refuses the rest).
 */
function validate(declared: Declared, hasPackFormatField: boolean, requireOldField: boolean): Validated {
  const { min, max, format, supported } = declared
  if (requireOldField && supported === null) return { error: 'formats is required in every overlay' }
  if (min !== null && max !== null) {
    if (comparePackFormats(min, max) > 0) return { error: 'min_format is after max_format' }
    if (min.major > LAST_PRE_MINOR_FORMAT && !requireOldField) {
      if (supported !== null) return { error: 'supported_formats is deprecated from format 65' }
      if (hasPackFormatField && format !== null) {
        const problem = packFormatProblem(format, min.major, max.major)
        if (problem !== null) return { error: problem }
      }
    } else {
      if (supported === null) return { error: `format ${min.major} needs supported_formats as well` }
      if (supported.min !== min.major) return { error: 'supported_formats and min_format do not start together' }
      if (supported.max !== max.major && supported.max !== LAST_PRE_MINOR_FORMAT) {
        return { error: 'supported_formats and max_format do not end together' }
      }
      if (hasPackFormatField) {
        if (format === null) return { error: 'pack_format is required with formats up to 64' }
        const problem = packFormatProblem(format, min.major, max.major)
        if (problem !== null) return { error: problem }
      }
    }
    return { range: { min, max } }
  }
  if (supported !== null) {
    if (supported.max > LAST_PRE_MINOR_FORMAT) return { error: 'formats above 64 need min_format and max_format' }
    if (hasPackFormatField) {
      if (format === null) return { error: 'pack_format is required with supported_formats' }
      const problem = packFormatProblem(format, supported.min, supported.max)
      if (problem !== null) return { error: problem }
    }
    return { range: { min: formatOf(supported.min), max: formatOf(supported.max) } }
  }
  if (hasPackFormatField && format !== null) {
    if (format > LAST_PRE_MINOR_FORMAT) return { error: 'formats above 64 need min_format and max_format' }
    return { range: { min: formatOf(format), max: formatOf(format) } }
  }
  return { error: 'no format declared' }
}

/** PackFormat.validateHolderList for overlays: the range of each entry, or the error that hides the pack. */
function modernOverlayRanges(
  overlays: readonly PackOverlay[],
): { readonly entries: { directory: string; range: PackFormatRange }[] } | { readonly error: string } {
  const declared = overlays.map((overlay) => ({
    directory: overlay.directory,
    declared: {
      min: overlay.formatRange?.min ?? null,
      max: overlay.formatRange?.max ?? null,
      format: overlay.formatRange?.min.major ?? null,
      supported: majors(overlay.formats),
    } satisfies Declared,
  }))
  // effectiveMinMajorVersion: when any entry reaches a format up to 64, every entry needs `formats`.
  const effectiveMin = (d: Declared) =>
    d.min !== null ? Math.min(d.min.major, d.supported?.min ?? Infinity) : (d.supported?.min ?? Infinity)
  const minVersion = Math.min(...declared.map((entry) => effectiveMin(entry.declared)))
  const entries: { directory: string; range: PackFormatRange }[] = []
  for (const { directory, declared: d } of declared) {
    // An entry that declares nothing is skipped by the game ("Unknown or broken overlay entry").
    if (d.min === null && d.max === null && d.supported === null) continue
    const result = validate(d, false, minVersion <= LAST_PRE_MINOR_FORMAT)
    if ('error' in result) return { error: `overlay ${directory}: ${result.error}` }
    entries.push({ directory, range: result.range })
  }
  return { entries }
}

const inRange = (format: PackFormat, range: PackFormatRange) =>
  comparePackFormats(range.min, format) <= 0 && comparePackFormats(format, range.max) <= 0

/**
 * The overlay folders the game of a version applies, in the order of `overlays.entries` (the last one
 * wins over the earlier ones, all of them over the root: CompositePackResources /
 * OverlayedPackResources stack them reversed, the first hit wins). None before format 16. Throws when
 * the version cannot read the overlays (the game hides such a pack: packCompatibility says
 * `incompatible`).
 */
export function applicableOverlays(metadata: PackMetadata, versionFormat: PackFormat): string[] {
  if (versionFormat.major < FIRST_RANGE_FORMAT || metadata.overlays.length === 0) return []
  if (versionFormat.major < FIRST_MINOR_PACK_FORMAT) {
    // OverlayMetadataSection.OverlayEntry (1.20.2 to 1.21.8): `formats` required, compared to the major.
    const missing = metadata.overlays.find((overlay) => overlay.formats === null)
    if (missing !== undefined) throw new RangeError(`overlay ${missing.directory} has no formats`)
    return metadata.overlays
      .filter((overlay) => overlay.formats !== null && inRange(formatOf(versionFormat.major), overlay.formats))
      .map((overlay) => overlay.directory)
  }
  const ranges = modernOverlayRanges(metadata.overlays)
  if ('error' in ranges) throw new RangeError(ranges.error)
  return ranges.entries.filter((entry) => inRange(versionFormat, entry.range)).map((entry) => entry.directory)
}

function verdict(
  reason: PackCompatibilityReason,
  versionFormat: PackFormat | null,
  packFormats: PackFormatRange | null,
): PackCompatibility {
  return { verdict: verdictOfReason(reason), reason, versionFormat, packFormats }
}

/** PackCompatibility.forVersion on a declared range, with the reason Cubefolio shows. */
function compare(range: PackFormatRange, current: PackFormat): PackCompatibility {
  if (comparePackFormats(range.max, current) < 0) return verdict('older-format', current, range)
  if (comparePackFormats(current, range.min) < 0) return verdict('newer-format', current, range)
  const same = range.min.major === current.major && range.max.major === current.major
  return verdict(same ? 'same-format' : 'declared-range', current, range)
}

/** Overlays the version cannot read hide the pack: `incompatible`. */
function overlaysProblem(metadata: PackMetadata, versionFormat: PackFormat): boolean {
  try {
    applicableOverlays(metadata, versionFormat)
    return false
  } catch {
    return true
  }
}

/**
 * The compatibility of a pack with `version`, whose pack format is `versionFormat` (versionPackFormat).
 * Before 1.6.1, `incompatible` (`texture-packs`). Throws a RangeError when `versionFormat` is null for
 * a version that has resource packs (its format must be known first).
 */
export function packCompatibility(
  metadata: PackMetadata,
  version: string,
  versionFormat: PackFormat | null,
): PackCompatibility {
  if (isTexturePackEra(version)) return verdict('texture-packs', null, null)
  if (versionFormat === null) throw new RangeError(`the pack format of ${version} is not known`)
  const current = versionFormat
  const packFormat = metadata.packFormat

  if (current.major < FIRST_RANGE_FORMAT) {
    // pack_format alone; 1.6.x refuses a value below 1.
    const minimum = packLimitFor(version) === 'one-pack' ? 1 : 0
    if (packFormat === null || packFormat < minimum) return verdict('no-format', current, null)
    return compare({ min: formatOf(packFormat), max: formatOf(packFormat) }, formatOf(current.major))
  }

  if (current.major < FIRST_MINOR_PACK_FORMAT) {
    // PackMetadataSection: pack_format required; Pack.getDeclaredPackVersions.
    if (packFormat === null) return verdict('no-format', current, null)
    if (overlaysProblem(metadata, current)) return verdict('no-format', current, null)
    const supported = metadata.supportedFormats
    const declared =
      supported !== null && supported.min.major <= packFormat && packFormat <= supported.max.major
        ? supported
        : { min: formatOf(packFormat), max: formatOf(packFormat) }
    return compare(declared, current)
  }

  // 1.21.9 on: PackFormat.packCodec validates first; a failure reads as UNKNOWN (see above).
  const validated = validate(
    {
      min: metadata.formatRange?.min ?? null,
      max: metadata.formatRange?.max ?? null,
      format: packFormat,
      supported: majors(metadata.supportedFormats),
    },
    true,
    false,
  )
  if ('error' in validated) return verdict('unknown-format', current, null)
  if (overlaysProblem(metadata, current)) return verdict('no-format', current, null)
  return compare(validated.range, current)
}
