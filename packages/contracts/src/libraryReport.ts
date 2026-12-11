// REPORTS/<id>.json: the report of one operation on a collection (wave 06, section 6.12), written
// next to a self-contained HTML page of the same name. Internal to the studio (docs/ASSET_FORMAT.md, A.6).
import { z } from 'zod'
import { ErrorCodeSchema } from './agentProtocol.ts'
import {
  FILE_FORMATS,
  formatVersionSchema,
  GeneratorSchema,
  IsoDateSchema,
  MinecraftVersionSchema,
} from './assetFormat.ts'
import { ASSET_CATEGORIES, AssetKeySchema } from './assetIndex.ts'
import { OperationIdSchema, RelativePathSchema } from './collectionLayout.ts'
import { COLLECTION_KINDS, CollectionIdSchema } from './library.ts'

const nonEmpty = z.string().min(1)
const count = z.int().min(0)
const keys = z.array(AssetKeySchema)

export const REPORT_KINDS = [
  'generation',
  'preview',
  'integration',
  'verification',
  'regeneration',
  'category-override',
  'discard',
] as const
export type ReportKind = (typeof REPORT_KINDS)[number]

/** What `mas library verify` detects (wave 06, section 6.9). It repairs nothing, it suggests. */
export const VERIFICATION_CODES = [
  'missing-file',
  'unreadable-png',
  'hash-mismatch',
  'dimension-mismatch',
  'orphan-image',
  'duplicate-key',
  'duplicate-path',
  'inconsistent-entry',
  'open-journal',
  'resolution-mismatch',
] as const
export type VerificationCode = (typeof VERIFICATION_CODES)[number]

/** Alerts this version raises; the field accepts any kebab-case code. */
export const REPORT_ALERTS = [
  /** A control-sample element differed: a full verification is suggested. */
  'control-sample-mismatch',
  /** An element fell in the category `other` (A.3). */
  'uncategorized',
  /** A staging area of an older version is waiting: discard or integrate it first. */
  'stale-staging',
  /** A render setting of the profile changed since the last generation: every element is a candidate. */
  'settings-changed',
  /** The agent's family or renderRevision changed: every element it renders is a candidate. */
  'agent-revision-changed',
] as const

const CodeSchema = z.string().regex(/^[a-z][a-z0-9-]*$/)

export const ReportAlertSchema = z.object({ code: CodeSchema, message: nonEmpty })

export const VerificationFindingSchema = z.object({
  code: z.enum(VERIFICATION_CODES),
  key: AssetKeySchema.nullable(),
  /** Relative to the collection folder. */
  path: RelativePathSchema.nullable(),
  message: nonEmpty,
  /** The action to take, for example the command that regenerates the key; null when none. */
  suggestion: nonEmpty.nullable(),
})
export type VerificationFinding = z.infer<typeof VerificationFindingSchema>

/** Counts by class of an update; total is the sum of the classes. */
export const ReportCountsSchema = z.object({
  total: count,
  /** Elements rendered (new, candidates, control sample, failures included). */
  rendered: count,
  new: count,
  updated: count,
  /** Unchanged by fingerprint, not rendered. */
  unchangedByFingerprint: count,
  /** Rendered, then found identical or equivalent. */
  unchangedByComparison: count,
  removed: count,
  failed: count,
  accepted: count,
  rejected: count,
})
export type ReportCounts = z.infer<typeof ReportCountsSchema>

export const CategoryOverrideAppliedSchema = z.object({
  key: AssetKeySchema,
  from: z.enum(ASSET_CATEGORIES),
  to: z.enum(ASSET_CATEGORIES),
  note: nonEmpty.nullable(),
  at: IsoDateSchema,
})

const WITH_COUNTS: ReadonlySet<ReportKind> = new Set(['generation', 'preview', 'integration', 'regeneration'])

export const LibraryReportSchema = z
  .object({
    format: z.literal(FILE_FORMATS.report.format),
    formatVersion: formatVersionSchema(1),
    /** Also the name of the files: REPORTS/<id>.json and .html. */
    id: OperationIdSchema,
    kind: z.enum(REPORT_KINDS),
    collection: z.object({ id: CollectionIdSchema, name: nonEmpty, kind: z.enum(COLLECTION_KINDS), revision: count }),
    /** from: the collection's version before (null for a first generation or a verification). */
    versions: z.object({ from: MinecraftVersionSchema.nullable(), to: MinecraftVersionSchema }),
    generator: GeneratorSchema,
    startedAt: IsoDateSchema,
    finishedAt: IsoDateSchema,
    durations: z.object({
      totalMs: count,
      enumerationMs: count.nullable(),
      renderMs: count.nullable(),
      compareMs: count.nullable(),
      integrationMs: count.nullable(),
    }),
    /** UPDATED/<version>/update-plan.json, and the journal of the transaction; null when none. */
    plan: RelativePathSchema.nullable(),
    journal: OperationIdSchema.nullable(),
    /** For generation, preview, integration and regeneration; null otherwise. */
    counts: ReportCountsSchema.nullable(),
    lists: z.object({
      new: keys,
      updated: keys,
      removed: keys,
      failed: z.array(
        z.object({
          key: AssetKeySchema,
          code: ErrorCodeSchema,
          message: nonEmpty,
          /**
           * mas.report 1.1 (D-248): the collection acknowledged this failure as expected (same key, same
           * code) when the report was written. Still a failure, counted in `counts.failed`.
           */
          expected: z.literal(true).optional(),
        }),
      ),
      accepted: keys,
      rejected: keys,
      /**
       * mas.report 1.1 (D-248): the acknowledgements of expected failures whose element rendered in this
       * operation: no longer used, kept until the owner takes them back.
       */
      noLongerExpected: keys.optional(),
    }),
    controlSample: z
      .object({
        percent: z.number().min(0).max(100),
        seed: nonEmpty,
        sampled: count,
        mismatches: keys,
      })
      .nullable(),
    alerts: z.array(ReportAlertSchema),
    /** For a verification only; null otherwise. */
    verification: z
      .object({ checkedAssets: count, checkedFiles: count, findings: z.array(VerificationFindingSchema) })
      .nullable(),
    categoryOverrides: z.array(CategoryOverrideAppliedSchema),
  })
  .superRefine((report, ctx) => {
    const issue = (message: string, path: (string | number)[]) => ctx.addIssue({ code: 'custom', message, path })
    if (WITH_COUNTS.has(report.kind) !== (report.counts !== null)) {
      issue('counts are given for generation, preview, integration and regeneration only', ['counts'])
    }
    if ((report.kind === 'verification') !== (report.verification !== null)) {
      issue('verification is given for a verification report only', ['verification'])
    }
    const counts = report.counts
    if (counts !== null) {
      const classes =
        counts.new +
        counts.updated +
        counts.unchangedByFingerprint +
        counts.unchangedByComparison +
        counts.removed +
        counts.failed
      if (classes !== counts.total) issue(`total is the sum of the classes (${classes})`, ['counts', 'total'])
      for (const name of ['new', 'updated', 'removed', 'failed', 'accepted', 'rejected'] as const) {
        if (report.lists[name].length !== counts[name]) issue(`lists.${name} has counts.${name} keys`, ['lists', name])
      }
    }
    if (report.controlSample !== null && report.controlSample.mismatches.length > report.controlSample.sampled) {
      issue('more mismatches than sampled elements', ['controlSample', 'mismatches'])
    }
  })
  .meta({ title: 'MAS report', description: 'REPORTS/<id>.json of a collection (mas.report 1.x).' })
export type LibraryReport = z.infer<typeof LibraryReportSchema>

/**
 * The `formatVersion` a report is written with (D-248): 1.1 when a failure is marked expected or an
 * acknowledgement is no longer used, 1.0 otherwise (the same bytes as before).
 */
export function reportFormatVersion(report: Pick<LibraryReport, 'lists'>): '1.0' | '1.1' {
  const told =
    report.lists.failed.some((failure) => failure.expected === true) || (report.lists.noLongerExpected ?? []).length > 0
  return told ? '1.1' : '1.0'
}

/** The failures of a report the collection had acknowledged as expected when it was written (D-248). */
export function expectedFailureCount(report: Pick<LibraryReport, 'lists'>): number {
  return report.lists.failed.filter((failure) => failure.expected === true).length
}
