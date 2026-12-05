// What changed in the assets between two Minecraft versions (wave U4, item 4.3, D-159): the output
// of `mas versions diff` and `mas versions scan`, the result the window shows as a badge, and the
// cache of those results in <data>/catalog/. Compared: the SHA-256 of every `assets/` file of the
// client jars and the SHA-1 of every entry of the asset indexes. Code changes are invisible here:
// only compiling the agent tells (scripts/build-agents.mjs --try).
import { z } from 'zod'

const nonEmpty = z.string().min(1)
const count = z.int().min(0)
const isoDate = z.iso.datetime({ offset: true })
const sha1 = z.string().regex(/^[0-9a-f]{40}$/)

/**
 * The verdict, the strongest that applies: `unchanged` (no asset that can change an image),
 * `new` (only additions), `modified` (a file that can change an image was changed or removed),
 * `adaptation` (a signal that the capture agent may need work, see `adaptation`).
 */
export const ASSET_CHANGE_CLASSES = ['unchanged', 'new', 'modified', 'adaptation'] as const
export type AssetChangeClass = (typeof ASSET_CHANGE_CLASSES)[number]

/** Folders of assets/<namespace>/ that can change an image; `other` holds any other visual file. */
export const ASSET_GROUPS = [
  'textures',
  'models',
  'blockstates',
  'items',
  'shaders',
  'atlases',
  'equipment',
  'particles',
  'other',
] as const
export type AssetGroup = (typeof ASSET_GROUPS)[number]

/**
 * Signals that the agent may need work: `item-types` (item definitions use a type, property or tint
 * type the older version did not), `asset-folder` (a kind of asset folder the older version did not
 * have), `java` (the game asks for another Java major version).
 */
export const ASSET_ADAPTATION_REASONS = ['item-types', 'asset-folder', 'java'] as const
export type AssetAdaptationReason = (typeof ASSET_ADAPTATION_REASONS)[number]

export const AssetCountsSchema = z.object({ added: count, modified: count, removed: count })
export type AssetCounts = z.infer<typeof AssetCountsSchema>

export const AssetAdaptationSchema = z.object({
  reason: z.enum(ASSET_ADAPTATION_REASONS),
  /** What was seen: type names, folder names, "25 → 26". */
  values: z.array(nonEmpty).min(1),
})
export type AssetAdaptation = z.infer<typeof AssetAdaptationSchema>

export const AssetChangeSummarySchema = z
  .object({
    /** The newer version, compared. */
    version: nonEmpty,
    /** The version it was compared with. */
    against: nonEmpty,
    comparedAt: isoDate,
    class: z.enum(ASSET_CHANGE_CLASSES),
    /** Files that can change an image. */
    visual: AssetCountsSchema,
    /** The visual changes by group; only groups with a change. */
    groups: z.array(AssetCountsSchema.extend({ group: z.enum(ASSET_GROUPS) })),
    /** Languages, sounds, texts and the like: they change no image. */
    other: AssetCountsSchema,
    /** Empty unless the class is `adaptation`. */
    adaptation: z.array(AssetAdaptationSchema),
  })
  .superRefine((summary, ctx) => {
    const { added, modified, removed } = summary.visual
    const issue = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message })
    const groups = summary.groups.map((item) => item.group)
    if (new Set(groups).size !== groups.length) issue('groups', 'a group is listed twice')
    const sum = (key: keyof AssetCounts) => summary.groups.reduce((total, item) => total + item[key], 0)
    if (sum('added') !== added || sum('modified') !== modified || sum('removed') !== removed) {
      issue('groups', 'the groups add up to the visual counts')
    }
    if (summary.groups.some((item) => item.added + item.modified + item.removed === 0)) {
      issue('groups', 'a group is listed only when it changed')
    }
    const reasons = summary.adaptation.map((item) => item.reason)
    if (new Set(reasons).size !== reasons.length) issue('adaptation', 'a reason is listed twice')
    if (summary.version === summary.against) issue('against', 'a version is compared with another one')
    const expected =
      summary.adaptation.length > 0
        ? 'adaptation'
        : modified + removed > 0
          ? 'modified'
          : added > 0
            ? 'new'
            : 'unchanged'
    if (summary.class !== expected) issue('class', `the class of these counts is ${expected}`)
  })
export type AssetChangeSummary = z.infer<typeof AssetChangeSummarySchema>

/**
 * How an image uses transparency (wave U7, D-236), read from its decoded pixels: `opaque`, every pixel
 * has alpha 255; `cutout`, every alpha is 0 or 255 and some are 0; `translucent`, some alpha lies
 * strictly between 0 and 255.
 */
export const IMAGE_ALPHA_KINDS = ['opaque', 'cutout', 'translucent'] as const
export type ImageAlphaKind = (typeof IMAGE_ALPHA_KINDS)[number]

export const ImageFactsSchema = z.object({
  width: z.int().min(1),
  height: z.int().min(1),
  alpha: z.enum(IMAGE_ALPHA_KINDS),
})
export type ImageFacts = z.infer<typeof ImageFactsSchema>

/**
 * The comparator's columns for one PNG (wave U7, D-236), from the two versions' own files: `before` and
 * `after` are null on the side where the file is absent, or when it could not be decoded (`problem`
 * says why). `dimensions` and `transparency` compare the two sides; null unless both are known.
 */
export const FileImageChangeSchema = z
  .object({
    before: ImageFactsSchema.nullable(),
    after: ImageFactsSchema.nullable(),
    dimensions: z.enum(['same', 'changed']).nullable(),
    transparency: z.enum(['same', 'changed']).nullable(),
    /** Why a side present in its version has no facts (not a PNG the decoder reads, too large…). */
    problem: nonEmpty.nullable(),
  })
  .superRefine((image, ctx) => {
    const both = image.before !== null && image.after !== null
    if ((image.dimensions !== null) !== both || (image.transparency !== null) !== both) {
      ctx.addIssue({
        code: 'custom',
        message: 'dimensions and transparency are given exactly when both sides are known',
      })
    }
  })
export type FileImageChange = z.infer<typeof FileImageChangeSchema>

export const VersionsDiffFileSchema = z.object({
  path: nonEmpty,
  change: z.enum(['added', 'modified', 'removed']),
  /** Wave U7 (D-236): for a `.png` file only; absent for any other file. */
  image: FileImageChangeSchema.optional(),
})
export type VersionsDiffFile = z.infer<typeof VersionsDiffFileSchema>

/**
 * `mas versions diff <a> <b> --json`, and the result of the window's `versions.compare` operation (wave
 * U7, D-236): the summary and every visual file that differs, with image facts for PNG files.
 */
export const VersionsDiffSchema = z
  .object({
    schema: z.literal(1),
    summary: AssetChangeSummarySchema,
    /** Visual files, sorted by path; `index/…` paths come from the asset index. */
    files: z.array(VersionsDiffFileSchema),
  })
  .meta({ title: 'mas versions diff', description: 'Output of `mas versions diff <a> <b> --json`.' })
export type VersionsDiff = z.infer<typeof VersionsDiffSchema>

/** `mas versions scan --json`, and the result of the window's `versions.scan` operation. */
export const VersionsScanSchema = z
  .object({
    schema: z.literal(1),
    /** The series scanned, or null when versions were named one by one. */
    series: nonEmpty.nullable(),
    results: z.array(AssetChangeSummarySchema),
    /** Versions that could not be compared, and why: never silently left out. */
    failed: z.array(z.object({ version: nonEmpty, message: nonEmpty })),
    downloadedFiles: count,
    downloadedBytes: count,
  })
  .meta({ title: 'mas versions scan', description: 'Output of `mas versions scan --json`.' })
export type VersionsScan = z.infer<typeof VersionsScanSchema>

/** <data>/catalog/asset-changes.json: the results kept, one per compared version. */
export const ASSET_CHANGES_FILE_NAME = 'asset-changes.json'

export const AssetChangesFileSchema = z
  .object({
    format: z.literal('mas.asset-changes'),
    formatVersion: z.literal('1.0'),
    entries: z.array(
      z.object({
        summary: AssetChangeSummarySchema,
        /** Revision of the comparison rules; an entry of another revision is ignored. */
        rules: count,
        /** SHA-1 of the two version files compared, from Mojang's catalog. */
        versionSha1: sha1,
        againstSha1: sha1,
      }),
    ),
  })
  .refine(
    (file) => new Set(file.entries.map((entry) => entry.summary.version)).size === file.entries.length,
    'one entry per version',
  )
  .meta({ title: 'MAS asset changes', description: '<data>/catalog/asset-changes.json.' })
export type AssetChangesFile = z.infer<typeof AssetChangesFileSchema>
