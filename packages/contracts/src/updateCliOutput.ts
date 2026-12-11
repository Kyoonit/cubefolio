// Machine output of the update commands of wave 06 (`--json`): `mas update preview|show|accept|reject|
// integrate|discard` and `mas collection regenerate`. Same conventions as cliOutput.ts: one schema per
// command, `schema` is CLI_OUTPUT_SCHEMA_VERSION, published in packages/contracts/schemas/. Paths of
// the library, the collection folder, the plan and the reports are absolute; paths inside the
// collection (staged images, difference images, archive copies) are relative to its folder.
import { z } from 'zod'
import { IsoDateSchema, MinecraftVersionSchema, Sha256Schema } from './assetFormat.ts'
import { ASSET_CATEGORIES, AssetKeySchema } from './assetIndex.ts'
import { CLI_OUTPUT_SCHEMA_VERSION } from './cliOutput.ts'
import { RenderCacheUseSchema } from './renderCache.ts'
import { AssetPathSchema, OperationIdSchema, STAGING_AREAS } from './collectionLayout.ts'
import { COLLECTION_KINDS, CollectionIdSchema } from './library.ts'
import {
  COMPARISON_RESULTS,
  PLAN_CLASSES,
  PLAN_DECISIONS,
  PLAN_REASONS,
  PLAN_STATUSES,
  PlanCountsSchema,
  UPDATE_MODES,
} from './updatePlan.ts'

const nonEmpty = z.string().min(1)
const count = z.int().min(0)
const schemaVersion = z.literal(CLI_OUTPUT_SCHEMA_VERSION)
/** The library folder the command worked on. */
const libraryPath = nonEmpty

/** What became of one collection of a queue (workflows/queue.ts). */
export const QUEUE_STATUSES = ['done', 'failed', 'skipped'] as const

/** The operations of `UpdatePreviewSchema`: `mas update preview` and `mas collection regenerate`. */
export const PREVIEW_OPERATIONS = ['preview', 'regenerate'] as const

/** The decisions `mas update accept|reject` take. */
export const CLI_DECISIONS = ['accepted', 'rejected'] as const

/** REPORTS/<id>.json and REPORTS/<id>.html of an operation, absolute. */
const ReportFilesSchema = z.object({ id: OperationIdSchema, json: nonEmpty, html: nonEmpty })

/** An alert of a plan (diff/updatePlanner.ts, planAlerts): a kebab-case code and one English line. */
const PlanAlertSchema = z.object({ code: nonEmpty, message: nonEmpty })

/** A refusal or a failure: the error's name, its code when it has one (WorkflowError, LibraryError…), its message. */
const OperationErrorSchema = z.object({ name: nonEmpty, code: nonEmpty.nullable(), message: z.string() })

const PreviewOutcomeSchema = z.object({
  mode: z.enum(UPDATE_MODES),
  fromVersion: MinecraftVersionSchema.nullable(),
  toVersion: MinecraftVersionSchema,
  status: z.enum(PLAN_STATUSES),
  counts: PlanCountsSchema,
  /** UPDATED/<version>/update-plan.json, absolute. */
  plan: nonEmpty,
  report: ReportFilesSchema,
  alerts: z.array(PlanAlertSchema),
  /** An interrupted preview (or its session) was continued. */
  resumed: z.boolean(),
  /** Render sessions used, also the names of their folders under `<data>/sessions`. */
  sessions: z.object({ enumeration: nonEmpty.nullable(), render: nonEmpty.nullable() }),
  /**
   * Wave U7 (D-235): what the preview took from the render cache shared across collections; absent when
   * no bucket matched the collection's rendering context.
   */
  cache: RenderCacheUseSchema.optional(),
})

// ---------------------------------------------------------------------------------------------
// mas update preview, mas collection regenerate

export const UpdatePreviewSchema = z
  .object({
    schema: schemaVersion,
    library: libraryPath,
    operation: z.enum(PREVIEW_OPERATIONS),
    /** Every collection is done. */
    ok: z.boolean(),
    /** Ctrl+C stopped the queue: running the same command again resumes it. */
    interrupted: z.boolean(),
    /** In the order of the --collection options. */
    collections: z.array(
      z
        .object({
          collectionId: CollectionIdSchema,
          /** The version prepared for it; null when it was refused before any preparation. */
          version: MinecraftVersionSchema.nullable(),
          status: z.enum(QUEUE_STATUSES),
          result: PreviewOutcomeSchema.nullable(),
          error: OperationErrorSchema.nullable(),
          durationMs: count,
        })
        .superRefine((item, ctx) => {
          if ((item.status === 'done') !== (item.result !== null)) {
            ctx.addIssue({ code: 'custom', message: 'a result is given exactly for a collection done' })
          }
          if ((item.status === 'failed') !== (item.error !== null)) {
            ctx.addIssue({ code: 'custom', message: 'an error is given exactly for a collection failed' })
          }
        }),
    ),
  })
  .meta({
    title: 'mas update preview',
    description: 'Output of `mas update preview --json` and `mas collection regenerate --json`.',
  })
export type UpdatePreviewOutput = z.infer<typeof UpdatePreviewSchema>

// ---------------------------------------------------------------------------------------------
// mas update show

const StagedVersionSchema = z.object({
  minecraftVersion: MinecraftVersionSchema,
  areas: z.array(z.enum(STAGING_AREAS)),
  newImages: count,
  updatedImages: count,
  diffImages: count,
  /** null when the version has no plan (or an unreadable one: see planProblem). */
  planStatus: z.enum(PLAN_STATUSES).nullable(),
  planProblem: nonEmpty.nullable(),
})

const ShowEntrySchema = z.object({
  key: AssetKeySchema,
  class: z.enum(PLAN_CLASSES),
  /** For new and updated elements; null otherwise. */
  decision: z.enum(PLAN_DECISIONS).nullable(),
  category: z.enum(ASSET_CATEGORIES),
  /** Relative to LIBRARY/. */
  path: AssetPathSchema,
  reasons: z.array(z.enum(PLAN_REASONS)),
  /** The staged image, `NEW|UPDATED/<version>/<path>`, relative to the collection folder. */
  staged: nonEmpty.nullable(),
  comparison: z
    .object({
      result: z.enum(COMPARISON_RESULTS),
      differentPercent: z.number().min(0).max(100).nullable(),
      /** `UPDATED/<version>/DIFF/<path>`, relative to the collection folder. */
      diffPath: nonEmpty.nullable(),
    })
    .nullable(),
  failure: z.object({ code: nonEmpty, message: nonEmpty }).nullable(),
  /** Wave U7 (D-235): the staged image was taken from the shared render cache (plan entry `cached`). */
  cached: z.literal(true).optional(),
  /**
   * D-248: a failure the collection acknowledged as expected (METADATA/expected-failures.json, same key and
   * same code). Still a failure, counted in `counts.failed`.
   */
  expected: z.literal(true).optional(),
})

export const UpdateShowSchema = z
  .object({
    schema: schemaVersion,
    library: libraryPath,
    collectionId: CollectionIdSchema,
    dir: nonEmpty,
    kind: z.enum(COLLECTION_KINDS),
    minecraftVersion: MinecraftVersionSchema,
    revision: count,
    frozen: z.boolean(),
    /** Every version of the staging area, waiting or not. */
    staged: z.array(StagedVersionSchema),
    /** The plan waiting; null when nothing waits. */
    plan: z
      .object({
        version: MinecraftVersionSchema,
        /** UPDATED/<version>/update-plan.json, absolute. */
        path: nonEmpty,
        mode: z.enum(UPDATE_MODES),
        status: z.enum(PLAN_STATUSES),
        fromVersion: MinecraftVersionSchema.nullable(),
        full: z.boolean(),
        scope: z.object({
          keys: z.array(AssetKeySchema).nullable(),
          categories: z.array(z.enum(ASSET_CATEGORIES)).nullable(),
        }),
        createdAt: IsoDateSchema,
        updatedAt: IsoDateSchema,
        counts: PlanCountsSchema,
        controlSample: z.object({
          percent: z.number().min(0).max(100),
          drawn: count,
          mismatches: z.array(AssetKeySchema),
        }),
        /** Every entry except the unchanged ones, whose number is in counts. */
        entries: z.array(ShowEntrySchema),
        /**
         * D-248: the acknowledgements of expected failures whose element rendered in this preview (unchanged
         * ones included): no longer used, kept until the owner takes them back. Absent when none.
         */
        noLongerExpected: z.array(AssetKeySchema).optional(),
        /**
         * Wave U7 (D-235): the plan's use of the shared render cache (update-plan.json 1.1 `cache`); absent
         * when no bucket matched.
         */
        cache: z
          .object({
            bucketIds: z.array(Sha256Schema).min(1),
            checkKeys: z.array(AssetKeySchema),
            mismatches: z.array(AssetKeySchema),
          })
          .optional(),
      })
      .nullable(),
    /** The latest report of that preview (history), absolute; null when none is recorded. */
    report: z.object({ json: nonEmpty, html: nonEmpty }).nullable(),
    alerts: z.array(PlanAlertSchema),
    /** The latest release of Mojang's manifest, read for a current collection only; null otherwise or unreadable. */
    latestRelease: MinecraftVersionSchema.nullable(),
    /** The plan targets an older version than the latest release: discard or integrate it before a new preview. */
    stale: z.boolean(),
  })
  .meta({ title: 'mas update show', description: 'Output of `mas update show --json`.' })
export type UpdateShowOutput = z.infer<typeof UpdateShowSchema>

// ---------------------------------------------------------------------------------------------
// mas update accept|reject

export const UpdateDecideSchema = z
  .object({
    schema: schemaVersion,
    library: libraryPath,
    collectionId: CollectionIdSchema,
    version: MinecraftVersionSchema,
    decision: z.enum(CLI_DECISIONS),
    /** Keys the decision was applied to, sorted. */
    selected: z.array(AssetKeySchema),
    counts: PlanCountsSchema,
    /** The plan written, absolute. */
    plan: nonEmpty,
  })
  .meta({ title: 'mas update accept|reject', description: 'Output of `mas update accept|reject --json`.' })
export type UpdateDecideOutput = z.infer<typeof UpdateDecideSchema>

// ---------------------------------------------------------------------------------------------
// mas update integrate

/** diff/integrationPlan.ts, IntegrationCounts. */
const IntegrationCountsSchema = z.object({
  /** Records of the new index, removed ones included. */
  assets: count,
  added: count,
  replaced: count,
  verified: count,
  removed: count,
  reappeared: count,
  relocated: count,
  failed: count,
  rejected: count,
  pending: count,
})

export const UpdateIntegrateSchema = z
  .object({
    schema: schemaVersion,
    library: libraryPath,
    collectionId: CollectionIdSchema,
    version: MinecraftVersionSchema,
    mode: z.enum(UPDATE_MODES),
    /** false: --yes was not given, nothing was changed; the other fields say what would be done. */
    confirmed: z.boolean(),
    counts: IntegrationCountsSchema,
    /** ARCHIVE/<version>/<path> written (or to be written), relative to the collection folder. */
    archived: z.array(nonEmpty),
    /** Keys marked removed (or to be marked); their image is kept. */
    removed: z.array(AssetKeySchema),
    /** After the integration; null when not confirmed. */
    revision: count.nullable(),
    frozen: z.boolean().nullable(),
    report: ReportFilesSchema.nullable(),
    /** METADATA/journals/<id>.json of the transaction, relative to the collection folder. */
    journal: nonEmpty.nullable(),
  })
  .superRefine((output, ctx) => {
    const done = [output.revision, output.frozen, output.report, output.journal].map((value) => value !== null)
    if (done.some((value) => value !== output.confirmed)) {
      ctx.addIssue({ code: 'custom', message: 'revision, frozen, report and journal are given exactly when confirmed' })
    }
  })
  .meta({ title: 'mas update integrate', description: 'Output of `mas update integrate --json`.' })
export type UpdateIntegrateOutput = z.infer<typeof UpdateIntegrateSchema>

// ---------------------------------------------------------------------------------------------
// mas update discard

export const UpdateDiscardSchema = z
  .object({
    schema: schemaVersion,
    library: libraryPath,
    collectionId: CollectionIdSchema,
    version: MinecraftVersionSchema,
    /** false: --yes was not given, nothing was changed. */
    confirmed: z.boolean(),
    /** What the staging area of that version held before the command. */
    staged: z.object({ newImages: count, updatedImages: count, diffImages: count }),
    /** Files removed from NEW/<version>/ and UPDATED/<version>/; null when not confirmed. */
    files: count.nullable(),
    report: ReportFilesSchema.nullable(),
  })
  .superRefine((output, ctx) => {
    if ((output.files !== null) !== output.confirmed || (output.report !== null) !== output.confirmed) {
      ctx.addIssue({ code: 'custom', message: 'files and report are given exactly when confirmed' })
    }
  })
  .meta({ title: 'mas update discard', description: 'Output of `mas update discard --json`.' })
export type UpdateDiscardOutput = z.infer<typeof UpdateDiscardSchema>
