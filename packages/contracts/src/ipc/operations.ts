// Long operations of the engine (wave 07, section 6.3): a command that starts one answers with its
// id at once; its progress, its end and its result come as `operation.updated` events carrying a
// snapshot. A result has the schema of the matching `mas … --json` output, so the window and the
// command line read the same thing.
import { z } from 'zod'
import { IsoDateSchema } from '../assetFormat.ts'
import { VersionsDiffSchema, VersionsScanSchema } from '../assetChanges.ts'
import { CacheCleanSchema, VersionInstallSchema } from '../cliOutput.ts'
import { ExportRunSchema } from '../exportCliOutput.ts'
import { PackImportSchema } from '../environmentViews.ts'
import { CollectionIdSchema } from '../library.ts'
import { ModImportSchema } from '../mods.ts'
import { LibraryVerifySchema } from '../libraryCliOutput.ts'
import { UpdateDiscardSchema, UpdateIntegrateSchema, UpdatePreviewSchema } from '../updateCliOutput.ts'
import { IpcErrorSchema } from './envelope.ts'

export const OPERATION_KINDS = [
  /** Prepares the version (download, agent, Java), then previews everything as new and accepts it. */
  'generate',
  /** Integrates the staged images of a collection, after explicit confirmation. */
  'integrate',
  /** Discards the staged images of a collection, after explicit confirmation. */
  'discard',
  /** Verifies one collection (`collectionId`) or the whole library (`collectionId` null). */
  'verify',
  /** Removes chosen parts of the data folder, after explicit confirmation. */
  'cache-clean',
  /** Wave 08: previews the update of a generated collection to a version (NEW/ and UPDATED/ only). */
  'preview',
  /** Wave 08: renders chosen elements again in the collection's version, staged like a preview. */
  'regenerate',
  /** Wave 08: downloads and checks a version, its loader, its agent and its Java runtime. */
  'install',
  /** Wave 09: exports a collection, or part of it, to a standalone folder or ZIP (C.2). */
  'export',
  /** Wave U4: downloads the game files of versions and compares their assets (mas versions scan). */
  'scan',
  /** Wave U6A: checks a resource pack (ZIP or folder) and keeps it under <data>/environments/ (mas packs import). */
  'pack-import',
  /** Wave U6B: checks Fabric mod jars and keeps each under <data>/environments/mods/ (mas mods import). */
  'mod-import',
  /** Wave U7 (D-236): compares the assets of any two versions, file by file (mas versions diff). */
  'compare',
] as const
export type OperationKind = (typeof OPERATION_KINDS)[number]

export const OPERATION_STATES = [
  'running',
  'succeeded',
  'failed',
  'cancelled',
  /** The engine stopped under it (crash, window closed): a generation can be run again to resume. */
  'interrupted',
] as const
export type OperationState = (typeof OPERATION_STATES)[number]

/** Where an operation stands: the stages of core workflows, plus those of the engine. */
export const OPERATION_STAGES = [
  'queued',
  /** Download and check of the version, its loader, its agent and its Java runtime. */
  'preparing',
  'opening',
  'enumerating',
  'planning',
  'rendering',
  'comparing',
  'staging',
  'reporting',
  'integrating',
  'discarding',
  'verifying',
  'cleaning',
  /** Wave 09: images, index, CSV, sheets and catalogue written to the export's temporary folder. */
  'exporting',
  /**
   * Wave U6A: a resource pack checked and copied (or zipped) into <data>/environments/packs/; wave U6B:
   * mod jars checked and copied into <data>/environments/mods/.
   */
  'importing',
  'stopping',
] as const
export type OperationStage = (typeof OPERATION_STAGES)[number]

export const OPERATION_PROGRESS_UNITS = ['elements', 'bytes', 'files', 'collections', 'versions'] as const

export const OperationProgressSchema = z.object({
  done: z.int().min(0),
  /** null while the total is not known yet. */
  total: z.int().min(0).nullable(),
  unit: z.enum(OPERATION_PROGRESS_UNITS),
})
export type OperationProgress = z.infer<typeof OperationProgressSchema>

export const IpcOperationIdSchema = z.string().regex(/^op-[a-z0-9-]{4,64}$/)

const common = {
  id: IpcOperationIdSchema,
  /** The collection worked on; null for the library or the data folder. */
  collectionId: CollectionIdSchema.nullable(),
  state: z.enum(OPERATION_STATES),
  stage: z.enum(OPERATION_STAGES),
  progress: OperationProgressSchema.nullable(),
  startedAt: IsoDateSchema,
  updatedAt: IsoDateSchema,
  finishedAt: IsoDateSchema.nullable(),
  /** Set when the state is `failed` or `interrupted`. */
  error: IpcErrorSchema.nullable(),
}

/** One operation as the window shows it; `result` is set once the state is `succeeded`. */
export const OperationSnapshotSchema = z
  .discriminatedUnion('kind', [
    z.object({ kind: z.literal('generate'), ...common, result: UpdatePreviewSchema.nullable() }),
    z.object({ kind: z.literal('integrate'), ...common, result: UpdateIntegrateSchema.nullable() }),
    z.object({ kind: z.literal('discard'), ...common, result: UpdateDiscardSchema.nullable() }),
    z.object({ kind: z.literal('verify'), ...common, result: LibraryVerifySchema.nullable() }),
    z.object({ kind: z.literal('cache-clean'), ...common, result: CacheCleanSchema.nullable() }),
    z.object({ kind: z.literal('preview'), ...common, result: UpdatePreviewSchema.nullable() }),
    z.object({ kind: z.literal('regenerate'), ...common, result: UpdatePreviewSchema.nullable() }),
    z.object({ kind: z.literal('install'), ...common, result: VersionInstallSchema.nullable() }),
    z.object({ kind: z.literal('export'), ...common, result: ExportRunSchema.nullable() }),
    z.object({ kind: z.literal('scan'), ...common, result: VersionsScanSchema.nullable() }),
    z.object({ kind: z.literal('pack-import'), ...common, result: PackImportSchema.nullable() }),
    z.object({ kind: z.literal('mod-import'), ...common, result: ModImportSchema.nullable() }),
    z.object({ kind: z.literal('compare'), ...common, result: VersionsDiffSchema.nullable() }),
  ])
  .superRefine((operation, ctx) => {
    if ((operation.state === 'succeeded') !== (operation.result !== null)) {
      ctx.addIssue({ code: 'custom', message: 'result is given exactly when the operation succeeded' })
    }
    if ((operation.state === 'running') !== (operation.finishedAt === null)) {
      ctx.addIssue({ code: 'custom', message: 'finishedAt is null exactly while the operation runs' })
    }
    if ((operation.state === 'failed' || operation.state === 'interrupted') !== (operation.error !== null)) {
      ctx.addIssue({ code: 'custom', message: 'error is given exactly when the operation failed or was interrupted' })
    }
  })
export type OperationSnapshot = z.infer<typeof OperationSnapshotSchema>

/** What a command that starts an operation answers at once. */
export const OperationStartedSchema = z.object({ operationId: IpcOperationIdSchema })
export type OperationStarted = z.infer<typeof OperationStartedSchema>
