// Machine output of `mas export` (`--json`, wave 09), also the results of the window's export
// commands. Same conventions as cliOutput.ts: `schema` is CLI_OUTPUT_SCHEMA_VERSION, paths absolute.
import { z } from 'zod'
import { AssetKeySchema } from './assetIndex.ts'
import { CLI_OUTPUT_SCHEMA_VERSION } from './cliOutput.ts'
import { ExportManifestSchema } from './exportManifest.ts'
import { ExportProfileSchema, ExportProfileNameSchema } from './exportProfile.ts'
import { CollectionIdSchema } from './library.ts'
import { HistorySummaryParamsSchema } from './libraryMetadata.ts'

const nonEmpty = z.string().min(1)
const count = z.int().min(0)
const schemaVersion = z.literal(CLI_OUTPUT_SCHEMA_VERSION)

/**
 * Why an export cannot run, or why it stopped. The first ones are found before anything is
 * written (planExport); `source-changed`, `write-failed` and `cancelled` happen while it runs.
 */
export const EXPORT_PROBLEM_CODES = [
  /** No profile of that name, built-in or personal. */
  'unknown-profile',
  /** The profile breaks a rule (exportProfileProblems), or takes a built-in name. */
  'invalid-profile',
  /** The collection has no LIBRARY/index.json yet. */
  'not-generated',
  /** The scope names keys the index does not hold. */
  'unknown-keys',
  /** Profile filters and scope leave no element. */
  'nothing-selected',
  /** The size asked (or the sprite tile) is larger than the source images: never upscaled. */
  'upscale',
  /** Images named by the index are missing or do not match their SHA-256: run a verification. */
  'missing-images',
  /** Two exported elements would share a path, regardless of case. */
  'path-collision',
  /** The destination holds something that is not a previous export, or a previous export without `replace`. */
  'destination-not-empty',
  /** The destination cannot be written (read-only, not a folder, parent missing). */
  'destination-unwritable',
  /**
   * The destination is the user's Minecraft folder, lies inside it or holds it, by name or by real
   * path (link, junction, short name): the studio never writes to the user's installation (I-3).
   */
  'destination-in-minecraft',
  /** The free space of the destination's disk is below the estimate. */
  'not-enough-space',
  /** The collection's index or an image changed while exporting: run the export again. */
  'source-changed',
  /** Writing failed while exporting (disk full, file locked): nothing that looks valid is left. */
  'write-failed',
  /** The export was cancelled: nothing that looks valid is left. */
  'cancelled',
  /**
   * Wave U7 (D-238): the resource packs or mods changed after the last integration (a history
   * `environment` line follows it): export.json would name an environment no image was rendered with.
   * Render the collection again (update or regeneration) before exporting.
   */
  'environment-changed',
] as const
export type ExportProblemCode = (typeof EXPORT_PROBLEM_CODES)[number]

export const ExportProblemSchema = z.object({
  code: z.enum(EXPORT_PROBLEM_CODES),
  message: nonEmpty,
  /** Elements concerned, at most 50 of them (missing images, collisions, unknown keys, upscale). */
  keys: z.array(AssetKeySchema).max(50),
  /** How many elements are concerned in all; 0 when the problem is not about elements. */
  count,
})
export type ExportProblem = z.infer<typeof ExportProblemSchema>

/**
 * Codes of the warnings of an export this version writes (`warningDetails`): what each warning of
 * `warnings` says, as a code and values the window puts into the user's language (audit UI-02).
 * - `left-out`: elements of the chosen keys left out by the filters of the profile (`count`, `profile`).
 */
export const EXPORT_WARNING_CODES = ['left-out'] as const
export type ExportWarningCode = (typeof EXPORT_WARNING_CODES)[number]

/**
 * A warning as a code and values. The code is a word, open to the codes of a later version (a reader
 * that does not know it says the English warning); the values follow the rule of a history line's.
 */
export const ExportWarningSchema = z.object({
  code: z.string().regex(/^[a-z][a-z0-9-]*$/),
  params: HistorySummaryParamsSchema,
})
export type ExportWarning = z.infer<typeof ExportWarningSchema>

/** What the destination holds before an export: only `missing`, `empty` and `previous-export` can be written. */
export const EXPORT_DESTINATION_STATES = ['missing', 'empty', 'previous-export', 'not-empty', 'unwritable'] as const
export type ExportDestinationState = (typeof EXPORT_DESTINATION_STATES)[number]

/** What an export would do, computed without writing anything (the window's summary, `--dry-run`). */
export const ExportPlanSchema = z
  .object({
    schema: schemaVersion,
    library: nonEmpty,
    collectionId: CollectionIdSchema,
    /** Revision of the index read. */
    revision: count,
    profile: ExportProfileSchema,
    /** Side of the exported images (the largest for several sizes); null when the plan cannot tell (no index). */
    size: z.int().min(1).nullable(),
    /**
     * Wave U3 (D-154): the sides of an export of several sizes, ascending, as they will be written
     * (`source` resolved); null for an export of one size, or when the plan cannot tell.
     */
    sizes: z.array(z.int().min(1)).min(2).nullable(),
    assets: count,
    /** Files the export would write, export.json included. */
    files: count,
    /** Estimate of their total size in bytes. */
    estimatedBytes: count,
    /** The folder, or the .zip file for a ZIP export. */
    destination: z.object({ path: nonEmpty, state: z.enum(EXPORT_DESTINATION_STATES) }),
    /** Blocking problems; the export can run exactly when this is empty. */
    problems: z.array(ExportProblemSchema),
  })
  .meta({ title: 'mas export run --dry-run', description: 'Output of `mas export run --dry-run --json`.' })
export type ExportPlan = z.infer<typeof ExportPlanSchema>

/**
 * Why a replaced export stays next to the new one, under its `.replaced-<date>` name, instead of
 * going to the Recycle Bin (D-93). It is never deleted for good: when the Recycle Bin cannot take
 * it surely, it stays where it was moved.
 */
export const RECYCLE_REFUSAL_REASONS = [
  /** Not Windows: no Recycle Bin the studio can use. */
  'unsupported-platform',
  /** A network share, a UNC path, a removable, optical or unknown drive: Windows could delete it for good. */
  'not-local-drive',
  /** Windows would have deleted it for good (Recycle Bin turned off, or too small for it): refused. */
  'not-recyclable',
  /** Sending it failed (PowerShell missing or refused, an error), or it was still there afterwards. */
  'recycle-failed',
] as const
export type RecycleRefusalReason = (typeof RECYCLE_REFUSAL_REASONS)[number]

/**
 * Where a replaced export went: to the Recycle Bin, or aside, next to the new one; `unconfirmed` when
 * it is no longer aside but Windows did not confirm that it reached the Recycle Bin (look there).
 */
export const PREVIOUS_EXPORT_PLACES = ['recycle-bin', 'aside', 'unconfirmed'] as const

export const PreviousExportSchema = z
  .object({
    place: z.enum(PREVIOUS_EXPORT_PLACES),
    /**
     * The `<name>.replaced-<date>` path it was renamed to first: where it stays (`aside`), or the
     * name under which it is found in the Recycle Bin (`recycle-bin`).
     */
    path: nonEmpty,
    /** Why it stays aside, or why the Recycle Bin is not confirmed; null in the Recycle Bin. */
    reason: z.enum(RECYCLE_REFUSAL_REASONS).nullable(),
    /** What the system said, in English (logs, the CLI); null in the Recycle Bin. */
    detail: nonEmpty.nullable(),
  })
  .superRefine((previous, ctx) => {
    if ((previous.place === 'recycle-bin') !== (previous.reason === null)) {
      ctx.addIssue({ code: 'custom', path: ['reason'], message: 'a reason exactly when the export stays aside' })
    }
  })
export type PreviousExport = z.infer<typeof PreviousExportSchema>

export const ExportRunSchema = z
  .object({
    schema: schemaVersion,
    library: nonEmpty,
    collectionId: CollectionIdSchema,
    /** The folder written, or the .zip file. */
    destination: nonEmpty,
    zip: z.boolean(),
    /**
     * The `<name>.replaced-<date>` path a replaced previous export was renamed to (never deleted);
     * null when nothing was replaced. `previousExport` says whether it stays there or went to the
     * Recycle Bin.
     */
    previous: nonEmpty.nullable(),
    /** Where the replaced export is now (D-93); null when nothing was replaced. Absent before 29/11/2026. */
    previousExport: PreviousExportSchema.nullable().optional(),
    /** export.json as written. */
    manifest: ExportManifestSchema,
    durationMs: count,
    /** In English, for a person reading the CLI output. */
    warnings: z.array(nonEmpty),
    /** Each warning of `warnings` as a code and values, in the same order. Absent before 29/11/2026. */
    warningDetails: z.array(ExportWarningSchema).optional(),
  })
  .superRefine((run, ctx) => {
    if (run.warningDetails !== undefined && run.warningDetails.length !== run.warnings.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['warningDetails'],
        message: 'warningDetails gives one code per warning, in the order of warnings',
      })
    }
    if (run.previousExport === undefined) return
    if (
      (run.previousExport === null) !== (run.previous === null) ||
      (run.previousExport !== null && run.previousExport.path !== run.previous)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['previousExport'],
        message: 'previousExport describes the replaced export named by previous',
      })
    }
  })
  .meta({ title: 'mas export run', description: 'Output of `mas export run --json`.' })
export type ExportRunOutput = z.infer<typeof ExportRunSchema>

const ListedProfileSchema = z.object({ builtIn: z.boolean(), profile: ExportProfileSchema })

export const ExportProfilesListSchema = z
  .object({
    schema: schemaVersion,
    /** The built-in profiles first, in the order of C.1, then the personal ones by name. */
    profiles: z.array(ListedProfileSchema),
  })
  .meta({ title: 'mas export profiles list', description: 'Output of `mas export profiles list --json`.' })
export type ExportProfilesListOutput = z.infer<typeof ExportProfilesListSchema>

export const ExportProfileShowSchema = z
  .object({ schema: schemaVersion, name: ExportProfileNameSchema, ...ListedProfileSchema.shape })
  .meta({ title: 'mas export profiles show', description: 'Output of `mas export profiles show --json`.' })
export type ExportProfileShowOutput = z.infer<typeof ExportProfileShowSchema>
