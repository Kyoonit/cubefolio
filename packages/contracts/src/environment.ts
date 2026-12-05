// Collection environments (wave U6A, docs/MAJOR_UPDATE_PLAN.md section 6 "U6"; D-210 to D-218):
// the resource packs a collection renders with, kept by fingerprint under <data>/environments/, what
// their pack.mcmeta says, their compatibility with a Minecraft version, and the views of the window
// and of `mas packs` / `mas environment`. Mods (wave U6B) will join the environment as another list:
// pack priority and mod order stay two mechanisms (plan, section 4).
import { z } from 'zod'
import { FILE_FORMATS, formatVersionSchema, IsoDateSchema, Sha256Schema } from './assetFormat.ts'
import { SourceNameSchema } from './assetSources.ts'
import { JarPathSchema } from './libraryMetadata.ts'

const count = z.int().min(0)

// ---------------------------------------------------------------------------------------------
// Pack formats

/**
 * A resource pack format as a version reads it: `major` alone before 1.21.9 (`minor` 0), `major.minor`
 * from 1.21.9 (`69.0`). Read from the client jar's version.json from 1.14, from a table before.
 */
/**
 * Bound of a format number (D-212). The game reads any int: a range end above it (`[34, 2147483647]`,
 * "every later format") and the minor of a `max_format` written without one (any minor of that major)
 * are kept as this value, which no real format comes near, so every comparison gives the same answer.
 */
export const PACK_FORMAT_CEILING = 1_000_000

export const PackFormatSchema = z.object({
  major: z.int().min(0).max(PACK_FORMAT_CEILING),
  minor: z.int().min(0).max(PACK_FORMAT_CEILING),
})
export type PackFormat = z.infer<typeof PackFormatSchema>

/** The first major written `major.minor` by the game (1.21.9, D-212). */
export const FIRST_MINOR_PACK_FORMAT = 65

/** Negative, zero or positive, as `a` is older, the same or newer than `b`. */
export function comparePackFormats(a: PackFormat, b: PackFormat): number {
  return a.major !== b.major ? a.major - b.major : a.minor - b.minor
}

/**
 * `22` before 1.21.9, `69.0` from it (and any format with a minor); `70.*` for any minor of 70 and `*`
 * for "every later format" (PACK_FORMAT_CEILING).
 */
export function packFormatText(format: PackFormat): string {
  if (format.major >= PACK_FORMAT_CEILING) return '*'
  if (format.minor >= PACK_FORMAT_CEILING) return `${format.major}.*`
  return format.minor === 0 && format.major < FIRST_MINOR_PACK_FORMAT
    ? String(format.major)
    : `${format.major}.${format.minor}`
}

/** An inclusive range of formats. */
export const PackFormatRangeSchema = z
  .object({ min: PackFormatSchema, max: PackFormatSchema })
  .refine((range) => comparePackFormats(range.min, range.max) <= 0, { message: 'min is after max' })
export type PackFormatRange = z.infer<typeof PackFormatRangeSchema>

/** True when `format` is inside `range`, both ends included. */
export function packFormatInRange(format: PackFormat, range: PackFormatRange): boolean {
  return comparePackFormats(range.min, format) <= 0 && comparePackFormats(format, range.max) <= 0
}

// ---------------------------------------------------------------------------------------------
// pack.mcmeta, as Cubefolio reads it

/** A path inside a pack: same rules as a path in a jar (`/`, no `..`, no backslash). */
export const PackPathSchema = JarPathSchema

/** One entry of `overlays.entries` (1.20.2 on): a folder of the pack applied on top of its root. */
export const PackOverlaySchema = z.object({
  /** The folder, at the root of the pack (OverlayMetadataSection.DIR_PATTERN `[-_a-zA-Z0-9.]+`). */
  directory: z.string().regex(/^[-_a-zA-Z0-9.]{1,128}$/),
  /** `formats` as declared (1.20.2 to 1.21.8): an int, a pair or `{min_inclusive, max_inclusive}`; minor 0. */
  formats: PackFormatRangeSchema.nullable(),
  /** `min_format` and `max_format` (1.21.9 on). */
  formatRange: PackFormatRangeSchema.nullable(),
})
export type PackOverlay = z.infer<typeof PackOverlaySchema>

/** One pattern of `filter.block` (1.19 on): hides the matching files of the packs below. Java regexes. */
export const PackFilterSchema = z.object({
  /** null: every namespace. */
  namespace: z.string().max(1000).nullable(),
  /** null: every path. */
  path: z.string().max(1000).nullable(),
})
export type PackFilter = z.infer<typeof PackFilterSchema>

/**
 * What pack.mcmeta declares, read once at import (D-212). Every field the game of some version reads
 * is kept as declared, so that each version's own rule can be applied (packCompatibility in core).
 */
export const PackMetadataSchema = z.object({
  /** `pack.description` as plain text (a text component's text joined), at most 1000 characters. */
  description: z.string().max(1000),
  /** `pack.pack_format`; null when absent (allowed from 1.21.9 with min_format and max_format). */
  packFormat: z.int().min(0).nullable(),
  /** `pack.supported_formats` (1.20.2 to 1.21.8), minor 0; null when absent. */
  supportedFormats: PackFormatRangeSchema.nullable(),
  /** `pack.min_format` and `pack.max_format` (1.21.9 on); null when absent. */
  formatRange: PackFormatRangeSchema.nullable(),
  overlays: z.array(PackOverlaySchema).max(256),
  filter: z.array(PackFilterSchema).max(256),
})
export type PackMetadata = z.infer<typeof PackMetadataSchema>

// ---------------------------------------------------------------------------------------------
// Compatibility of a pack with a version

/**
 * - `compatible`: the game of the version takes the pack as made for it (no warning);
 * - `partial`: the game says it was made for an older or a newer version but can load it once the
 *   player accepts; Cubefolio loads it only when the user accepted the same (`allowIncompatible`),
 *   and some of its files may not apply;
 * - `incompatible`: the game cannot use it with this version; never loaded.
 */
export const PACK_COMPATIBILITIES = ['compatible', 'partial', 'incompatible'] as const
export type PackCompatibilityVerdict = (typeof PACK_COMPATIBILITIES)[number]

export const PACK_COMPATIBILITY_REASONS = [
  /** compatible: the pack's format is the version's. */
  'same-format',
  /** compatible: the version's format is inside the range the pack declares, and the version reads ranges. */
  'declared-range',
  /** partial: made for an older format than the version's. */
  'older-format',
  /** partial: made for a newer format than the version's. */
  'newer-format',
  /**
   * partial (1.21.9 on): pack.mcmeta breaks the version's rules on formats; the game shows the pack
   * as of unknown compatibility and loads it once the player confirms.
   */
  'unknown-format',
  /** incompatible: pack.mcmeta declares no format this version reads. */
  'no-format',
  /** incompatible: the version is before 1.6.1: texture packs, not resource packs (D-213). */
  'texture-packs',
] as const
export type PackCompatibilityReason = (typeof PACK_COMPATIBILITY_REASONS)[number]

const VERDICT_OF_REASON: { readonly [R in PackCompatibilityReason]: PackCompatibilityVerdict } = {
  'same-format': 'compatible',
  'declared-range': 'compatible',
  'older-format': 'partial',
  'newer-format': 'partial',
  'unknown-format': 'partial',
  'no-format': 'incompatible',
  'texture-packs': 'incompatible',
}

/** The verdict a reason gives. */
export function verdictOfReason(reason: PackCompatibilityReason): PackCompatibilityVerdict {
  return VERDICT_OF_REASON[reason]
}

export const PackCompatibilitySchema = z
  .object({
    verdict: z.enum(PACK_COMPATIBILITIES),
    reason: z.enum(PACK_COMPATIBILITY_REASONS),
    /** The version's pack format; null before 1.6.1. */
    versionFormat: PackFormatSchema.nullable(),
    /** What the pack declares that this version reads: one format (min = max) or a range; null if nothing. */
    packFormats: PackFormatRangeSchema.nullable(),
  })
  .refine((value) => VERDICT_OF_REASON[value.reason] === value.verdict, {
    message: 'the verdict follows the reason',
  })
export type PackCompatibility = z.infer<typeof PackCompatibilitySchema>

// ---------------------------------------------------------------------------------------------
// The packs kept by Cubefolio: <data>/environments/packs/<sha256>.zip and <sha256>.json

/** Where an imported pack came from: a ZIP kept byte for byte, or a folder Cubefolio zipped. */
export const PACK_ORIGINS = ['zip', 'folder'] as const
export type PackOrigin = (typeof PACK_ORIGINS)[number]

/** Name of a pack: the file name without `.zip`, or the folder name, at import. */
export const PackNameSchema = SourceNameSchema

/** <data>/environments/packs/<sha256>.json (mas.resource-pack 1.0): one imported pack. */
export const ResourcePackRecordSchema = z
  .object({
    format: z.literal(FILE_FORMATS.resourcePack.format),
    formatVersion: formatVersionSchema(1),
    /** SHA-256 of `<sha256>.zip`, the pack as Cubefolio keeps it: its identity. */
    sha256: Sha256Schema,
    name: PackNameSchema,
    origin: z.enum(PACK_ORIGINS),
    importedAt: IsoDateSchema,
    /** Size of `<sha256>.zip`. */
    bytes: count,
    /** File entries of the pack (folders not counted). */
    files: count,
    metadata: PackMetadataSchema,
  })
  .meta({
    title: 'Cubefolio resource pack',
    description: '<data>/environments/packs/<sha256>.json (mas.resource-pack 1.x).',
  })
export type ResourcePackRecord = z.infer<typeof ResourcePackRecordSchema>

/** The most resource packs one collection renders with. */
export const MAX_RESOURCE_PACKS = 32

/** A pack of a collection's environment (collection.json 1.1, `profile.resourcePacks`). */
export const ResourcePackRefSchema = z.object({
  sha256: Sha256Schema,
  /** The name shown, copied from the pack's record when it was chosen. */
  name: PackNameSchema,
  /**
   * The user accepted to load it when the version's game says it was made for another version
   * (`partial`): Minecraft's `incompatibleResourcePacks`. Never loads an `incompatible` pack.
   */
  allowIncompatible: z.boolean(),
})
export type ResourcePackRef = z.infer<typeof ResourcePackRefSchema>

/** Packs of a collection, top first: the first wins (Minecraft's rule). No pack listed twice. */
export const ResourcePackListSchema = z
  .array(ResourcePackRefSchema)
  .max(MAX_RESOURCE_PACKS)
  .refine((packs) => new Set(packs.map((pack) => pack.sha256)).size === packs.length, {
    message: 'a resource pack is listed twice',
  })
