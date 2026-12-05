// UPDATED/<version>/update-plan.json: what an update renders, what it found, and the decisions taken
// on it (wave 06, sections 6.5 to 6.7). Internal to the studio (docs/ASSET_FORMAT.md, A.6).
import { z } from 'zod'
import { CAMERA_PRESETS, ErrorCodeSchema, GameIdSchema, RENDER_TYPES, VariantKeySchema } from './agentProtocol.ts'
import {
  FILE_FORMATS,
  formatVersionSchema,
  IsoDateSchema,
  MinecraftVersionSchema,
  Sha256Schema,
} from './assetFormat.ts'
import { ASSET_CATEGORIES, AssetKeySchema, AssetRecordSchema, isAssetKey } from './assetIndex.ts'
import {
  AssetPathSchema,
  diffImagePath,
  NEW_DIR,
  RelativePathSchema,
  stagedAssetPath,
  UPDATED_DIR,
} from './collectionLayout.ts'
import { COLLECTION_KINDS, CollectionIdSchema } from './library.ts'

const nonEmpty = z.string().min(1)
const count = z.int().min(0)
const percent = z.number().min(0).max(100)

/** `generation`: first one, everything is new; `update`: towards a version; `regeneration`: same version again. */
export const UPDATE_MODES = ['generation', 'update', 'regeneration'] as const
export type UpdateMode = (typeof UPDATE_MODES)[number]

/** planned → rendering → staged → integrated, or discarded. */
export const PLAN_STATUSES = ['planned', 'rendering', 'staged', 'integrated', 'discarded'] as const
export type PlanStatus = (typeof PLAN_STATUSES)[number]

/** `candidate` exists only until its pixels are compared: unchanged, updated or failed afterwards. */
export const PLAN_CLASSES = ['new', 'unchanged', 'candidate', 'updated', 'removed', 'failed'] as const
export type PlanClass = (typeof PLAN_CLASSES)[number]

/** Why an element is in its class or is rendered; an entry lists every reason that applies. */
export const PLAN_REASONS = [
  'absent-from-collection',
  'fingerprint-equal',
  'fingerprint-changed',
  'code-driven',
  'settings-changed',
  'agent-revision-changed',
  'control-sample',
  'full',
  'requested',
  'absent-from-enumeration',
  'reappeared',
  'render-failed',
  'pixels-identical',
  'pixels-equivalent',
  'pixels-different',
  'size-changed',
] as const
export type PlanReason = (typeof PLAN_REASONS)[number]

/** identical: same pixel hash; equivalent: under the profile's thresholds; incomparable: other size. */
export const COMPARISON_RESULTS = ['identical', 'equivalent', 'different', 'incomparable'] as const
export type ComparisonResult = (typeof COMPARISON_RESULTS)[number]

/** Decision on a new or updated element; a rejected one stays in the staging area, out of the index. */
export const PLAN_DECISIONS = ['pending', 'accepted', 'rejected'] as const
export type PlanDecision = (typeof PLAN_DECISIONS)[number]

function unique<T>(values: readonly T[]): boolean {
  return new Set(values).size === values.length
}

/** The agent that renders, by family and render revision (docs/AGENT_PROTOCOL.md, `hello`). */
export const AgentRevisionSchema = z.object({ family: nonEmpty, renderRevision: count })
export type AgentRevision = z.infer<typeof AgentRevisionSchema>

export const PixelComparisonSchema = z
  .object({
    result: z.enum(COMPARISON_RESULTS),
    /** null when incomparable. */
    differentPixels: count.nullable(),
    differentPercent: percent.nullable(),
    /** Largest difference of one channel, 0-255. */
    maxDelta: z.int().min(0).max(255).nullable(),
    /** The difference image, `UPDATED/<version>/DIFF/<path>`, relative to the collection; or null. */
    diffPath: RelativePathSchema.nullable(),
  })
  .superRefine((comparison, ctx) => {
    const measured = [comparison.differentPixels, comparison.differentPercent, comparison.maxDelta]
    if (comparison.result === 'incomparable') {
      if (measured.some((value) => value !== null) || comparison.diffPath !== null) {
        ctx.addIssue({ code: 'custom', message: 'images of different sizes have no measure and no difference image' })
      }
    } else if (measured.some((value) => value === null)) {
      ctx.addIssue({ code: 'custom', message: 'differentPixels, differentPercent and maxDelta are measured' })
    } else if (comparison.result === 'identical' && measured.some((value) => value !== 0)) {
      ctx.addIssue({ code: 'custom', message: 'identical images have no difference' })
    }
  })
export type PixelComparison = z.infer<typeof PixelComparisonSchema>

export const PlanEntrySchema = z.object({
  key: AssetKeySchema,
  render: z.enum(RENDER_TYPES),
  id: GameIdSchema,
  variant: VariantKeySchema.nullable(),
  camera: z.enum(CAMERA_PRESETS),
  category: z.enum(ASSET_CATEGORIES),
  /** Relative to LIBRARY/: where the image is, or will be. */
  path: AssetPathSchema,
  class: z.enum(PLAN_CLASSES),
  reasons: z.array(z.enum(PLAN_REASONS)).refine(unique, { message: 'a reason is listed twice' }),
  /** Source fingerprints: of the collection (old) and of the target version (new); null when absent. */
  fingerprint: z.object({ old: Sha256Schema.nullable(), new: Sha256Schema.nullable() }),
  codeDriven: z.boolean(),
  toRender: z.boolean(),
  comparison: PixelComparisonSchema.nullable(),
  /** The staged image, `NEW|UPDATED/<version>/<path>` relative to the collection. */
  staged: z.object({ path: RelativePathSchema, sha256: Sha256Schema }).nullable(),
  failure: z.object({ code: ErrorCodeSchema, message: nonEmpty }).nullable(),
  /** For new and updated elements only; null otherwise. */
  decision: z.enum(PLAN_DECISIONS).nullable(),
  /** The index record this entry will write at integration, or null when it writes none. */
  record: AssetRecordSchema.nullable(),
  /**
   * mas.update-plan 1.1 (wave U7, D-235): the staged image was taken from the render cache shared
   * across collections instead of being rendered (its bucket is in the plan's `cache`). Absent: rendered
   * by the game in this preview, as in 1.0.
   */
  cached: z.literal(true).optional(),
})
export type PlanEntry = z.infer<typeof PlanEntrySchema>

const STAGED_OR_LATER: ReadonlySet<PlanStatus> = new Set(['staged', 'integrated'])

/** Rules between the fields of one entry, given the plan's target version and status. */
export function planEntryProblems(entry: PlanEntry, toVersion: string, status: PlanStatus): string[] {
  const problems: string[] = []
  const decided = entry.class === 'new' || entry.class === 'updated'
  const camera = entry.camera === 'default' ? '' : `@${entry.camera}`
  const expected = `${entry.render}/${entry.id}${entry.variant === null ? '' : `#${entry.variant}`}${camera}`
  if (entry.key !== expected || !isAssetKey(expected))
    problems.push(`key does not match render, id, variant and camera (${expected})`)
  if (decided !== (entry.decision !== null)) problems.push('a decision is set for new and updated elements only')
  if (!STAGED_OR_LATER.has(status) && (entry.decision === 'accepted' || entry.decision === 'rejected')) {
    problems.push('nothing is accepted or rejected before the images are staged')
  }
  if ((entry.class === 'failed') !== (entry.failure !== null))
    problems.push('failure is set exactly for failed elements')
  const result = entry.comparison?.result
  if (entry.class === 'updated' && result !== 'different' && result !== 'incomparable') {
    problems.push('an updated element has a comparison that is different or incomparable')
  }
  if (entry.class === 'unchanged' && result !== undefined && result !== 'identical' && result !== 'equivalent') {
    problems.push('an unchanged element compared identical or equivalent')
  }
  if (entry.class === 'removed' && (entry.toRender || entry.comparison !== null || entry.staged !== null)) {
    problems.push('a removed element is neither rendered, compared nor staged')
  }
  const rendered =
    entry.class === 'new' || entry.class === 'candidate' || entry.class === 'updated' || entry.class === 'failed'
  if (rendered && !entry.toRender) problems.push(`every ${entry.class} element is rendered (toRender)`)
  if (entry.comparison !== null && !entry.toRender) problems.push('a compared element was rendered (toRender)')
  if (entry.staged !== null) {
    if (!decided) problems.push('only new and updated elements are staged')
    else {
      const area = entry.class === 'new' ? NEW_DIR : UPDATED_DIR
      const where = stagedPathOrNull(area, toVersion, entry.path)
      if (entry.staged.path !== where) problems.push(`staged.path is ${where ?? 'invalid'}`)
    }
  }
  if (STAGED_OR_LATER.has(status)) {
    if (entry.class === 'candidate') problems.push('no candidate remains once the images are staged')
    if (decided && entry.staged === null)
      problems.push(`every ${entry.class} element is staged once the plan is staged`)
  }
  const diffPath = entry.comparison?.diffPath ?? null
  if (diffPath !== null && diffPath !== diffPathOrNull(toVersion, entry.path)) {
    problems.push(`diffPath is ${diffPathOrNull(toVersion, entry.path) ?? 'invalid'}`)
  }
  if (entry.record !== null && (entry.record.key !== entry.key || entry.record.path !== entry.path)) {
    problems.push('record has the key and the path of its entry')
  }
  return problems
}

function stagedPathOrNull(area: typeof NEW_DIR | typeof UPDATED_DIR, version: string, path: string): string | null {
  try {
    return stagedAssetPath(area, version, path)
  } catch {
    return null
  }
}

function diffPathOrNull(version: string, path: string): string | null {
  try {
    return diffImagePath(version, path)
  } catch {
    return null
  }
}

export const PlanCountsSchema = z.object({
  total: count,
  toRender: count,
  new: count,
  unchanged: count,
  candidate: count,
  updated: count,
  removed: count,
  failed: count,
  pending: count,
  accepted: count,
  rejected: count,
})
export type PlanCounts = z.infer<typeof PlanCountsSchema>

/** Counts of a plan, from its entries: by class, to render, and by decision. */
export function computePlanCounts(entries: readonly Pick<PlanEntry, 'class' | 'toRender' | 'decision'>[]): PlanCounts {
  const counts: PlanCounts = {
    total: entries.length,
    toRender: 0,
    new: 0,
    unchanged: 0,
    candidate: 0,
    updated: 0,
    removed: 0,
    failed: 0,
    pending: 0,
    accepted: 0,
    rejected: 0,
  }
  for (const entry of entries) {
    counts[entry.class] += 1
    if (entry.toRender) counts.toRender += 1
    if (entry.decision !== null) counts[entry.decision] += 1
  }
  return counts
}

export const ControlSampleSchema = z.object({
  /** Share of the elements unchanged by fingerprint that were drawn, in percent (profile). */
  percent,
  /** Seed of the reproducible draw. */
  seed: nonEmpty,
  /** Elements drawn, each one an entry with the reason `control-sample`. */
  keys: z.array(AssetKeySchema).refine(unique, { message: 'a key is drawn twice' }),
  /** Drawn elements whose pixels differed: they are `updated`, and the report raises an alert. */
  mismatches: z.array(AssetKeySchema).refine(unique, { message: 'a key is listed twice' }),
})
export type ControlSample = z.infer<typeof ControlSampleSchema>

export const UpdatePlanSchema = z
  .object({
    format: z.literal(FILE_FORMATS.updatePlan.format),
    formatVersion: formatVersionSchema(1),
    collection: z.object({ id: CollectionIdSchema, kind: z.enum(COLLECTION_KINDS), revision: count }),
    /** Version of the collection before the update; null for a first generation. */
    fromVersion: MinecraftVersionSchema.nullable(),
    toVersion: MinecraftVersionSchema,
    createdAt: IsoDateSchema,
    updatedAt: IsoDateSchema,
    mode: z.enum(UPDATE_MODES),
    /** `--full`: everything rendered and compared. */
    full: z.boolean(),
    /** What was asked: keys and categories, null meaning all. */
    scope: z.object({
      keys: z.array(AssetKeySchema).refine(unique, { message: 'a key is listed twice' }).nullable(),
      categories: z
        .array(z.enum(ASSET_CATEGORIES))
        .refine(unique, { message: 'a category is listed twice' })
        .nullable(),
    }),
    agent: z.object({ current: AgentRevisionSchema, previous: AgentRevisionSchema.nullable() }),
    /** Fingerprint of the render settings that change the image, now and at the last generation. */
    settingsFingerprint: z.object({ current: Sha256Schema, previous: Sha256Schema.nullable() }),
    /** Render sessions used: the enumeration of the target version, then the render of the elements. */
    sessions: z.object({ enumeration: nonEmpty.nullable(), render: nonEmpty.nullable() }),
    status: z.enum(PLAN_STATUSES),
    controlSample: ControlSampleSchema,
    /**
     * mas.update-plan 1.1 (wave U7, D-235): written only when a bucket of the shared render cache matched
     * the collection's rendering context. `checkKeys`: images served from the cache that the game also
     * rendered, to check them; `mismatches`: those whose bytes differed. After a mismatch nothing is
     * served: every element is rendered by the game, and the buckets are refused.
     */
    cache: z
      .object({
        bucketIds: z.array(Sha256Schema).min(1).refine(unique, { message: 'a bucket is listed twice' }),
        checkKeys: z.array(AssetKeySchema).refine(unique, { message: 'a key is listed twice' }),
        mismatches: z.array(AssetKeySchema).refine(unique, { message: 'a key is listed twice' }),
      })
      .optional(),
    /** Always computePlanCounts(entries). */
    counts: PlanCountsSchema,
    entries: z.array(PlanEntrySchema),
  })
  .superRefine((plan, ctx) => {
    const issue = (message: string, path: (string | number)[] = []) => ctx.addIssue({ code: 'custom', message, path })
    if ((plan.mode === 'generation') !== (plan.fromVersion === null)) {
      issue('fromVersion is null exactly for a generation', ['fromVersion'])
    }
    if (plan.mode === 'regeneration' && plan.fromVersion !== plan.toVersion) {
      issue('a regeneration renders the version of the collection again', ['toVersion'])
    }
    if (plan.mode === 'generation') {
      if (plan.agent.previous !== null || plan.settingsFingerprint.previous !== null) {
        issue('a first generation has no previous agent or settings')
      }
      if (plan.entries.some((entry) => entry.class !== 'new' && entry.class !== 'failed')) {
        issue('in a first generation every element is new (or failed)', ['entries'])
      }
    }
    const keys = new Set<string>()
    plan.entries.forEach((entry, index) => {
      if (keys.has(entry.key)) issue(`key listed twice: ${entry.key}`, ['entries', index, 'key'])
      keys.add(entry.key)
      for (const message of planEntryProblems(entry, plan.toVersion, plan.status)) issue(message, ['entries', index])
    })
    const sampled = new Set(plan.controlSample.keys)
    const reasonsByKey = new Map(plan.entries.map((entry) => [entry.key, entry.reasons]))
    for (const key of plan.controlSample.keys) {
      if (!(reasonsByKey.get(key) ?? []).includes('control-sample')) {
        issue(`control sample ${key} is an entry with the reason control-sample`, ['controlSample', 'keys'])
      }
    }
    for (const key of plan.controlSample.mismatches) {
      if (!sampled.has(key)) issue(`mismatch ${key} is not in the control sample`, ['controlSample', 'mismatches'])
    }
    const cachedKeys = new Set(plan.entries.filter((entry) => entry.cached === true).map((entry) => entry.key))
    if (plan.cache === undefined && cachedKeys.size > 0)
      issue('an entry is cached only when the plan has a cache', ['cache'])
    if (plan.cache !== undefined) {
      const checked = new Set(plan.cache.checkKeys)
      for (const key of plan.cache.mismatches) {
        if (!checked.has(key)) issue(`cache mismatch ${key} is not a checked key`, ['cache', 'mismatches'])
      }
      if (plan.cache.mismatches.length > 0 && cachedKeys.size > 0) {
        issue('after a cache mismatch nothing is served from the cache', ['cache', 'mismatches'])
      }
      for (const key of plan.cache.checkKeys) {
        if (!keys.has(key)) issue(`checked key ${key} is not an entry`, ['cache', 'checkKeys'])
      }
    }
    const expected = computePlanCounts(plan.entries)
    for (const [name, value] of Object.entries(expected)) {
      if (plan.counts[name as keyof PlanCounts] !== value) issue(`counts.${name} is ${value}`, ['counts', name])
    }
  })
  .meta({
    title: 'MAS update plan',
    description: 'UPDATED/<version>/update-plan.json of a collection (mas.update-plan 1.x).',
  })
export type UpdatePlan = z.infer<typeof UpdatePlanSchema>

/**
 * The `formatVersion` an update plan is written with (wave U7, D-235): `1.1` when it used the shared
 * render cache (`cache`), `1.0` otherwise, so that a plan that did not use it keeps the bytes of 1.0.
 */
export function updatePlanFormatVersion(plan: { readonly cache?: unknown }): '1.0' | '1.1' {
  return plan.cache === undefined ? '1.0' : '1.1'
}
