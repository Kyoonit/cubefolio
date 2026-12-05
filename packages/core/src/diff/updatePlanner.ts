// The update plan of a collection (wave 06, sections 6.5 to 6.8; decision D-11): which elements of
// the target version are new, unchanged by their source fingerprint, candidates to render and
// compare, or removed; then the classes found once the candidates are rendered, and the decisions
// taken on the new and updated ones. Pure functions: they read and return objects, never the disk.
import {
  type AgentRevision,
  type AssetCategory,
  type AssetIndex,
  type AssetMeta,
  type AssetRecord,
  type AssetVersionFields,
  type CameraPreset,
  type CollectionManifest,
  type Fingerprints,
  type PixelComparison,
  type PlanDecision,
  type PlanEntry,
  type PlanReason,
  type RenderType,
  type UpdateMode,
  type UpdatePlan,
  ASSET_CATEGORIES,
  assetKey,
  computePlanCounts,
  diffImagePath,
  FILE_FORMATS,
  isAssetKey,
  NEW_DIR,
  parseAssetKey,
  PLAN_DECISIONS,
  PLAN_REASONS,
  stagedAssetPath,
  UPDATED_DIR,
  updatePlanFormatVersion,
  UpdatePlanSchema,
} from '@mas/contracts'
import type { ComparisonThresholds, ImageComparison } from '../imaging/index.ts'
import { selectControlSample } from './controlSample.ts'

/** An input the planner refuses: inconsistent, stale or out of the rules of the collection. */
export class UpdatePlanError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UpdatePlanError'
  }
}

/** One element of the enumeration of the target version, as the engine prepared it for the plan. */
export interface PlanTarget {
  readonly key: string
  readonly render: RenderType
  readonly id: string
  readonly variant: string | null
  readonly camera: CameraPreset
  /** The category the element has in the collection: sticky, corrections applied (A.3). */
  readonly category: AssetCategory
  /** Relative to LIBRARY/. */
  readonly path: string
  /** The files do not describe the image (resources/fingerprinter): always rendered and compared. */
  readonly codeDriven: boolean
  /** Why the element is code-driven; null exactly when it is not. */
  readonly reason: string | null
  /** Source fingerprint in the target version (SHA-256). */
  readonly fingerprint: string
  /** What the enumeration says of the element; its key, render, id, variant, category and path are the ones above. */
  readonly meta: AssetMeta
}

export interface PlanScope {
  /** Keys asked for; null meaning all. */
  readonly keys: readonly string[] | null
  /** Categories asked for; null meaning all. An element in either list is in the scope. */
  readonly categories: readonly AssetCategory[] | null
}

export interface PlanUpdateInput {
  readonly collection: CollectionManifest
  /** The index of the collection; null for a first generation. */
  readonly previousIndex: AssetIndex | null
  /** METADATA/fingerprints.json of the last generation; null when there is none. */
  readonly previousFingerprints: Fingerprints | null
  readonly toVersion: string
  readonly mode: UpdateMode
  /** `--full`: every element present is rendered and compared. */
  readonly full: boolean
  /** Only for a regeneration; `{ keys: null, categories: null }` otherwise. */
  readonly scope: PlanScope
  readonly agent: { readonly current: AgentRevision; readonly previous: AgentRevision | null }
  readonly settingsFingerprint: { readonly current: string; readonly previous: string | null }
  /** Every target of the new enumeration, in any order. */
  readonly targets: readonly PlanTarget[]
  /** createdAt and updatedAt of the plan. */
  readonly now: Date
  /** Seed of the control sample; by default `<collection>:<version>:r<revision>`. */
  readonly seed?: string | undefined
  /** The session that enumerated the target version. */
  readonly enumerationSession?: string | null | undefined
}

const REASON_RANK: ReadonlyMap<PlanReason, number> = new Map(PLAN_REASONS.map((reason, rank) => [reason, rank]))
const NO_SCOPE: PlanScope = { keys: null, categories: null }

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/** Reasons without duplicate, in the order of PLAN_REASONS. */
function sortedReasons(reasons: Iterable<PlanReason>): PlanReason[] {
  return [...new Set(reasons)].sort((a, b) => (REASON_RANK.get(a) ?? 0) - (REASON_RANK.get(b) ?? 0))
}

function sameAgent(a: AgentRevision | null, b: AgentRevision): boolean {
  return a !== null && a.family === b.family && a.renderRevision === b.renderRevision
}

function iso(date: Date): string {
  if (Number.isNaN(date.getTime())) throw new UpdatePlanError('invalid date')
  return date.toISOString()
}

function cameraOf(record: AssetRecord): CameraPreset {
  return parseAssetKey(record.key).camera
}

/** The versions of an element that stays active and whose image in place is verified for `version`. */
function verifiedVersions(old: AssetRecord, version: string): AssetVersionFields {
  return {
    status: 'active',
    renderedWith: old.renderedWith,
    verifiedWith: version,
    addedIn: old.addedIn,
    updatedIn: old.updatedIn,
    removedIn: null,
  }
}

/**
 * The record of an element whose image in place is kept: metadata from the new enumeration, image
 * facts and entity block from the record in place, verifiedWith advanced, active again.
 */
export function refreshedRecord(old: AssetRecord, meta: AssetMeta, version: string): AssetRecord {
  return {
    ...meta,
    width: old.width,
    height: old.height,
    contentBox: old.contentBox,
    transparent: old.transparent,
    sha256: old.sha256,
    pixelHash: old.pixelHash,
    ...verifiedVersions(old, version),
    entity: old.entity,
  }
}

function checkTarget(target: PlanTarget): void {
  const problems: string[] = []
  let expected: string | null = null
  try {
    expected = assetKey(target.render, target.id, target.variant, target.camera)
  } catch {
    problems.push('render, id, variant and camera make no asset key')
  }
  if (expected !== null && expected !== target.key) problems.push(`the key should be ${expected}`)
  const meta = target.meta
  if (meta.key !== target.key || meta.render !== target.render || meta.id !== target.id) {
    problems.push('meta has another key, render or id')
  }
  if (meta.variant !== target.variant || meta.category !== target.category || meta.path !== target.path) {
    problems.push('meta has another variant, category or path')
  }
  if (target.codeDriven !== (target.reason !== null)) problems.push('reason is given exactly for a code-driven target')
  if (!/^[0-9a-f]{64}$/.test(target.fingerprint)) problems.push('the fingerprint is not a SHA-256')
  if (problems.length > 0) throw new UpdatePlanError(`target ${target.key}: ${problems.join('; ')}`)
}

function checkInput(input: PlanUpdateInput): void {
  const { collection, previousIndex, mode, toVersion } = input
  const scoped = input.scope.keys !== null || input.scope.categories !== null
  if (collection.frozen) {
    throw new UpdatePlanError(`collection ${collection.id} is frozen: it is read and verified only`)
  }
  if (collection.kind !== 'current' && toVersion !== collection.minecraftVersion) {
    throw new UpdatePlanError(
      `a ${collection.kind} collection keeps its version ${collection.minecraftVersion}; ${toVersion} needs another collection`,
    )
  }
  if (mode === 'generation') {
    if (previousIndex !== null || collection.revision !== 0) {
      throw new UpdatePlanError(`collection ${collection.id} was integrated already: a first generation is impossible`)
    }
    if (
      input.previousFingerprints !== null ||
      input.agent.previous !== null ||
      input.settingsFingerprint.previous !== null
    ) {
      throw new UpdatePlanError('a first generation has no previous fingerprints, agent or settings')
    }
  } else {
    if (previousIndex === null) {
      throw new UpdatePlanError(`an ${mode} needs the index of collection ${collection.id}`)
    }
    if (previousIndex.collection.id !== collection.id) {
      throw new UpdatePlanError(`the index is the one of ${previousIndex.collection.id}, not of ${collection.id}`)
    }
    if (previousIndex.collection.revision !== collection.revision) {
      throw new UpdatePlanError(
        `the index is at revision ${previousIndex.collection.revision}, the collection at ${collection.revision}`,
      )
    }
    if (mode === 'regeneration' && toVersion !== collection.minecraftVersion) {
      throw new UpdatePlanError(`a regeneration renders ${collection.minecraftVersion} again, not ${toVersion}`)
    }
  }
  if (scoped && mode !== 'regeneration') {
    throw new UpdatePlanError(`keys and categories are chosen for a regeneration only, not for an ${mode}`)
  }
  for (const key of input.scope.keys ?? []) {
    if (!isAssetKey(key)) throw new UpdatePlanError(`not an asset key: ${JSON.stringify(key)}`)
  }
}

function inScope(scope: PlanScope, key: string, category: AssetCategory): boolean {
  if (scope.keys === null && scope.categories === null) return true
  return (scope.keys?.includes(key) ?? false) || (scope.categories?.includes(category) ?? false)
}

type EntryBase = Pick<
  PlanEntry,
  'key' | 'render' | 'id' | 'variant' | 'camera' | 'category' | 'path' | 'comparison' | 'staged' | 'failure'
>

function blankEntry(target: PlanTarget): EntryBase {
  return {
    key: target.key,
    render: target.render,
    id: target.id,
    variant: target.variant,
    camera: target.camera,
    category: target.category,
    path: target.path,
    comparison: null,
    staged: null,
    failure: null,
  }
}

/**
 * The plan of an update, a first generation or a regeneration (status `planned`), by the table of
 * wave 06, section 6.5:
 * - a key absent from the collection is `new`, rendered;
 * - a key present with the same source fingerprint is `unchanged`, not rendered;
 * - a key present is a `candidate`, rendered then compared, when its fingerprint changed (or is
 *   unknown), when it is code-driven, when the render settings or the agent (family or
 *   renderRevision) changed, in `--full`, when a regeneration asks for it (`requested`), or when it
 *   reappears after being removed (`reappeared`);
 * - an active key of the collection absent from the enumeration is `removed`: nothing is deleted;
 * - the control sample is drawn among the unchanged by fingerprint (profile share, reproducible
 *   seed): those become candidates with the reason `control-sample`.
 * In a regeneration, only the elements in the scope are planned. Entries are sorted by key. The
 * result is checked against UpdatePlanSchema; an inconsistent input throws an UpdatePlanError.
 */
export function planUpdate(input: PlanUpdateInput): UpdatePlan {
  checkInput(input)
  const { collection, previousIndex, mode, toVersion } = input
  const generation = mode === 'generation'
  const scope = mode === 'regeneration' ? input.scope : NO_SCOPE
  const previous = new Map<string, AssetRecord>((previousIndex?.assets ?? []).map((asset) => [asset.key, asset]))
  const oldPrints = input.previousFingerprints?.entries ?? {}
  const settingsChanged = !generation && input.settingsFingerprint.previous !== input.settingsFingerprint.current
  const agentChanged = !generation && !sameAgent(input.agent.previous, input.agent.current)

  const entries: PlanEntry[] = []
  const targetKeys = new Set<string>()
  for (const target of input.targets) {
    checkTarget(target)
    if (targetKeys.has(target.key)) throw new UpdatePlanError(`target listed twice: ${target.key}`)
    targetKeys.add(target.key)
    if (!inScope(scope, target.key, target.category)) continue
    const old = previous.get(target.key)
    const base = blankEntry(target)
    if (old === undefined) {
      entries.push({
        ...base,
        class: 'new',
        reasons: ['absent-from-collection'],
        fingerprint: { old: null, new: target.fingerprint },
        codeDriven: target.codeDriven,
        toRender: true,
        decision: 'pending',
        record: null,
      })
      continue
    }
    const oldFingerprint =
      (Object.hasOwn(oldPrints, target.key) ? oldPrints[target.key] : undefined)?.fingerprint ?? null
    const reasons: PlanReason[] = [oldFingerprint === target.fingerprint ? 'fingerprint-equal' : 'fingerprint-changed']
    if (old.status === 'removed') reasons.push('reappeared')
    if (target.codeDriven) reasons.push('code-driven')
    if (settingsChanged) reasons.push('settings-changed')
    if (agentChanged) reasons.push('agent-revision-changed')
    if (input.full) reasons.push('full')
    if (mode === 'regeneration') reasons.push('requested')
    const candidate = reasons.some((reason) => reason !== 'fingerprint-equal')
    entries.push({
      ...base,
      class: candidate ? 'candidate' : 'unchanged',
      reasons: sortedReasons(reasons),
      fingerprint: { old: oldFingerprint, new: target.fingerprint },
      codeDriven: target.codeDriven,
      toRender: candidate,
      decision: null,
      record: refreshedRecord(old, target.meta, toVersion),
    })
  }

  for (const old of previousIndex?.assets ?? []) {
    if (old.status !== 'active' || targetKeys.has(old.key) || !inScope(scope, old.key, old.category)) continue
    const print = Object.hasOwn(oldPrints, old.key) ? oldPrints[old.key] : undefined
    entries.push({
      key: old.key,
      render: old.render,
      id: old.id,
      variant: old.variant,
      camera: cameraOf(old),
      category: old.category,
      path: old.path,
      class: 'removed',
      reasons: ['absent-from-enumeration'],
      fingerprint: { old: print?.fingerprint ?? null, new: null },
      codeDriven: print?.codeDriven ?? false,
      toRender: false,
      comparison: null,
      staged: null,
      failure: null,
      decision: null,
      record: { ...old, status: 'removed', removedIn: toVersion },
    })
  }

  const unknown = (scope.keys ?? []).filter((key) => !targetKeys.has(key) && !previous.has(key))
  if (unknown.length > 0) {
    throw new UpdatePlanError(`keys neither in the enumeration nor in the collection: ${unknown.join(', ')}`)
  }

  const percent = collection.profile.compare.controlSamplePercent
  const seed = input.seed ?? `${collection.id}:${toVersion}:r${collection.revision}`
  const unchanged = entries.filter((entry) => entry.class === 'unchanged').map((entry) => entry.key)
  const sample = new Set(selectControlSample(unchanged, percent, seed))
  const planned = entries
    .map((entry): PlanEntry =>
      sample.has(entry.key)
        ? { ...entry, class: 'candidate', toRender: true, reasons: sortedReasons([...entry.reasons, 'control-sample']) }
        : entry,
    )
    .sort((a, b) => compareText(a.key, b.key))

  const at = iso(input.now)
  return UpdatePlanSchema.parse({
    format: FILE_FORMATS.updatePlan.format,
    // 1.0: a plan is 1.1 only once a preview adds the render cache's `cache` to it (D-235).
    formatVersion: updatePlanFormatVersion({}),
    collection: { id: collection.id, kind: collection.kind, revision: collection.revision },
    fromVersion: generation ? null : collection.minecraftVersion,
    toVersion,
    createdAt: at,
    updatedAt: at,
    mode,
    full: input.full,
    scope: {
      keys: scope.keys === null ? null : [...new Set(scope.keys)].sort(compareText),
      categories:
        scope.categories === null ? null : ASSET_CATEGORIES.filter((category) => scope.categories?.includes(category)),
    },
    agent: { current: input.agent.current, previous: input.agent.previous },
    settingsFingerprint: { current: input.settingsFingerprint.current, previous: input.settingsFingerprint.previous },
    sessions: { enumeration: input.enumerationSession ?? null, render: null },
    status: 'planned',
    controlSample: { percent, seed, keys: [...sample].sort(compareText), mismatches: [] },
    counts: computePlanCounts(planned),
    entries: planned,
  } satisfies UpdatePlan)
}

// ---- After the render -------------------------------------------------------------------------

/** What the render of one element gave. */
export type PlanRenderOutcome =
  | {
      readonly status: 'rendered'
      /**
       * The rendered file as the session wrote it (`path`, the workflow's business) and its SHA-256:
       * stagingOperations tells where it goes in NEW/ or UPDATED/.
       */
      readonly staged: { readonly path: string; readonly sha256: string }
      /** compareImageBuffers(image in place, new render, profile thresholds); null for a new element. */
      readonly comparison: ImageComparison | null
      /** The record of the new render (its image facts); the planner sets its version fields. */
      readonly record: AssetRecord
    }
  | { readonly status: 'failed'; readonly failure: { readonly code: string; readonly message: string } }

export type RenderOutcomes = ReadonlyMap<string, PlanRenderOutcome> | Readonly<Record<string, PlanRenderOutcome>>

export interface PlanUpdateOptions {
  /** updatedAt of the plan; now by default. */
  readonly now?: Date | undefined
}

export interface RenderResultsOptions extends PlanUpdateOptions {
  /** The session that rendered the elements. */
  readonly renderSession?: string | null | undefined
}

function outcomesMap(results: RenderOutcomes): ReadonlyMap<string, PlanRenderOutcome> {
  return results instanceof Map
    ? (results as ReadonlyMap<string, PlanRenderOutcome>)
    : new Map(Object.entries(results as Readonly<Record<string, PlanRenderOutcome>>))
}

/** Same pixels: up to this gap between the share of different pixels and the threshold, the comparer is trusted. */
const PERCENT_EPSILON = 1e-9

function checkThresholds(thresholds: ComparisonThresholds): void {
  const { maxChannelDelta, maxDifferentPixelsPercent } = thresholds
  if (
    !(maxChannelDelta >= 0 && maxChannelDelta <= 255) ||
    !(maxDifferentPixelsPercent >= 0 && maxDifferentPixelsPercent <= 100)
  ) {
    throw new RangeError(`invalid comparison thresholds: ${JSON.stringify(thresholds)}`)
  }
}

/** A comparison that does not follow the thresholds of the profile was made with others: refused. */
function checkComparison(key: string, comparison: ImageComparison, thresholds: ComparisonThresholds): void {
  if (comparison.result === 'identical' || comparison.result === 'incomparable') return
  const { differentPixels, differentPercent, maxDelta } = comparison
  if (differentPixels === null || differentPercent === null || maxDelta === null) {
    throw new UpdatePlanError(`${key}: a ${comparison.result} comparison has its measures`)
  }
  const withinChannel = maxDelta <= thresholds.maxChannelDelta
  const tooMany = differentPercent > thresholds.maxDifferentPixelsPercent + PERCENT_EPSILON
  const fewEnough = differentPercent < thresholds.maxDifferentPixelsPercent - PERCENT_EPSILON
  const equivalent = comparison.result === 'equivalent'
  if (withinChannel !== (differentPixels === 0) || (equivalent && tooMany) || (!equivalent && fewEnough)) {
    throw new UpdatePlanError(
      `${key}: the comparison was not made with the thresholds of the profile (${JSON.stringify(thresholds)})`,
    )
  }
}

function pixelComparison(comparison: ImageComparison | null, diffPath: string | null): PixelComparison {
  if (comparison === null || comparison.result === 'incomparable') {
    return { result: 'incomparable', differentPixels: null, differentPercent: null, maxDelta: null, diffPath: null }
  }
  if (comparison.result === 'identical') {
    return { result: 'identical', differentPixels: 0, differentPercent: 0, maxDelta: 0, diffPath: null }
  }
  return {
    result: comparison.result,
    differentPixels: comparison.differentPixels ?? 0,
    differentPercent: Math.min(100, comparison.differentPercent ?? 0),
    maxDelta: comparison.maxDelta ?? 0,
    diffPath: comparison.result === 'different' ? diffPath : null,
  }
}

function newVersions(version: string): AssetVersionFields {
  return {
    status: 'active',
    renderedWith: version,
    verifiedWith: version,
    addedIn: version,
    updatedIn: null,
    removedIn: null,
  }
}

function updatedVersions(old: AssetRecord, version: string): AssetVersionFields {
  return {
    status: 'active',
    renderedWith: version,
    verifiedWith: version,
    addedIn: old.addedIn,
    updatedIn: version,
    removedIn: null,
  }
}

function checkRendered(entry: PlanEntry, outcome: Extract<PlanRenderOutcome, { status: 'rendered' }>): void {
  const { record, staged, comparison } = outcome
  if (record.key !== entry.key || record.path !== entry.path) {
    throw new UpdatePlanError(`${entry.key}: the rendered record has the key ${record.key} and the path ${record.path}`)
  }
  if (record.sha256 !== staged.sha256) throw new UpdatePlanError(`${entry.key}: the record and the staged file differ`)
  const rendered = comparison?.newImage ?? null
  if (rendered !== null && rendered.pixelHash !== record.pixelHash) {
    throw new UpdatePlanError(`${entry.key}: the comparison was made on another render`)
  }
}

/**
 * The plan once its elements are rendered (status `staged`). Each element to render needs an
 * outcome, and only those:
 * - a failed render is `failed` (`render-failed`); an element present keeps its image in place;
 * - a new element is staged in NEW/<version>/, its decision pending;
 * - a candidate whose new image is identical or equivalent (thresholds of the profile) is
 *   `unchanged`: the image in place is not touched, its verifiedWith advances;
 * - a candidate whose image differs, or cannot be compared (no image in place, other size), is
 *   `updated`, staged in UPDATED/<version>/ with its difference image, its decision pending;
 * - an element of the control sample found `updated` is listed in controlSample.mismatches
 *   (planAlerts then raises `control-sample-mismatch`).
 */
export function applyRenderResults(
  plan: UpdatePlan,
  results: RenderOutcomes,
  thresholds: ComparisonThresholds,
  options: RenderResultsOptions = {},
): UpdatePlan {
  if (plan.status !== 'planned' && plan.status !== 'rendering') {
    throw new UpdatePlanError(`the plan is ${plan.status}: its renders were applied already`)
  }
  checkThresholds(thresholds)
  const outcomes = outcomesMap(results)
  const toRender = new Set(plan.entries.filter((entry) => entry.toRender).map((entry) => entry.key))
  const missing = [...toRender].filter((key) => !outcomes.has(key))
  const extra = [...outcomes.keys()].filter((key) => !toRender.has(key)).sort(compareText)
  if (missing.length > 0) throw new UpdatePlanError(`renders missing for: ${missing.join(', ')}`)
  if (extra.length > 0) throw new UpdatePlanError(`renders of elements the plan does not render: ${extra.join(', ')}`)

  const sampled = new Set(plan.controlSample.keys)
  const mismatches: string[] = []
  const version = plan.toVersion
  const entries = plan.entries.map((entry): PlanEntry => {
    const outcome = outcomes.get(entry.key)
    if (outcome === undefined) return entry
    if (outcome.status === 'failed') {
      return {
        ...entry,
        class: 'failed',
        reasons: sortedReasons([...entry.reasons, 'render-failed']),
        comparison: null,
        staged: null,
        failure: { code: outcome.failure.code, message: outcome.failure.message },
        decision: null,
        record: null,
      }
    }
    checkRendered(entry, outcome)
    if (entry.class === 'new') {
      return {
        ...entry,
        comparison: null,
        staged: { path: stagedAssetPath(NEW_DIR, version, entry.path), sha256: outcome.staged.sha256 },
        failure: null,
        decision: 'pending',
        record: { ...outcome.record, ...newVersions(version) },
      }
    }
    if (entry.class !== 'candidate' || entry.record === null) {
      throw new UpdatePlanError(`${entry.key} is ${entry.class}: only new elements and candidates are rendered`)
    }
    const comparison = outcome.comparison
    if (comparison !== null) checkComparison(entry.key, comparison, thresholds)
    if (comparison !== null && (comparison.result === 'identical' || comparison.result === 'equivalent')) {
      return {
        ...entry,
        class: 'unchanged',
        reasons: sortedReasons([
          ...entry.reasons,
          comparison.result === 'identical' ? 'pixels-identical' : 'pixels-equivalent',
        ]),
        comparison: pixelComparison(comparison, null),
        staged: null,
        failure: null,
        decision: null,
      }
    }
    const sizeChanged =
      comparison !== null &&
      comparison.result === 'incomparable' &&
      comparison.oldImage !== null &&
      comparison.newImage !== null &&
      (comparison.oldImage.width !== comparison.newImage.width ||
        comparison.oldImage.height !== comparison.newImage.height)
    if (sampled.has(entry.key)) mismatches.push(entry.key)
    const diffPng = comparison?.diffPng ?? null
    const diffPath = diffPng === null ? null : diffImagePath(version, entry.path)
    return {
      ...entry,
      class: 'updated',
      reasons: sortedReasons([...entry.reasons, sizeChanged ? 'size-changed' : 'pixels-different']),
      comparison: pixelComparison(comparison, diffPath),
      staged: { path: stagedAssetPath(UPDATED_DIR, version, entry.path), sha256: outcome.staged.sha256 },
      failure: null,
      decision: 'pending',
      record: { ...outcome.record, ...updatedVersions(entry.record, version) },
    }
  })
  return UpdatePlanSchema.parse({
    ...plan,
    updatedAt: iso(options.now ?? new Date()),
    sessions: { ...plan.sessions, render: options.renderSession ?? plan.sessions.render },
    status: 'staged',
    controlSample: { ...plan.controlSample, mismatches: mismatches.sort(compareText) },
    counts: computePlanCounts(entries),
    entries,
  } satisfies UpdatePlan)
}

/** A file to write into a staging area once the plan is staged. */
export interface StagingCopy {
  readonly key: string
  /** The rendered file (PlanRenderOutcome.staged.path). */
  readonly from: string
  /** NEW|UPDATED/<version>/<path>, relative to the collection. */
  readonly to: string
  readonly sha256: string
}

/** A difference image to write: UPDATED/<version>/DIFF/<path>. */
export interface DiffImage {
  readonly key: string
  readonly path: string
  readonly png: Buffer
}

/**
 * What the workflow writes into the staging area of a staged plan, from the same outcomes: the
 * rendered files of the new and updated elements, and their difference images. Nothing else is staged.
 */
export function stagingOperations(
  plan: UpdatePlan,
  results: RenderOutcomes,
): { readonly copies: StagingCopy[]; readonly diffs: DiffImage[] } {
  const outcomes = outcomesMap(results)
  const copies: StagingCopy[] = []
  const diffs: DiffImage[] = []
  for (const entry of plan.entries) {
    const outcome = outcomes.get(entry.key)
    if (entry.staged === null || outcome === undefined || outcome.status !== 'rendered') continue
    copies.push({ key: entry.key, from: outcome.staged.path, to: entry.staged.path, sha256: entry.staged.sha256 })
    const diffPath = entry.comparison?.diffPath ?? null
    const png = outcome.comparison?.diffPng ?? null
    if (diffPath !== null && png !== null) diffs.push({ key: entry.key, path: diffPath, png })
  }
  return { copies, diffs }
}

// ---- Decisions ---------------------------------------------------------------------------------

/** Which new and updated elements a decision applies to: the union of what is given. */
export interface DecisionSelection {
  /** Exact keys; each must be a new or updated element of the plan. */
  readonly keys?: readonly string[] | undefined
  /** Patterns on the key or the path: `*` any characters, `?` one character, the rest literal. */
  readonly pattern?: string | readonly string[] | undefined
  /** `--all-new`. */
  readonly allNew?: boolean | undefined
  /** `--all-updated`. */
  readonly allUpdated?: boolean | undefined
}

/** A glob pattern as a regular expression, anchored at both ends. */
export function patternToRegExp(pattern: string): RegExp {
  if (pattern.length === 0) throw new RangeError('an empty pattern selects nothing')
  const source = [...pattern]
    .map((char) => (char === '*' ? '.*' : char === '?' ? '.' : char.replace(/[.+^${}()|[\]\\]/g, '\\$&')))
    .join('')
  return new RegExp(`^${source}$`)
}

/**
 * Applies `decision` (accepted, rejected or pending again) to the new and updated elements that
 * `selection` names, in a staged plan. A key that is not a new or updated element of the plan
 * throws an UpdatePlanError; patterns and `all…` only ever select new and updated elements.
 * Returns the plan and the keys it changed or confirmed, sorted.
 */
export function applyDecisions(
  plan: UpdatePlan,
  selection: DecisionSelection,
  decision: PlanDecision,
  options: PlanUpdateOptions = {},
): { readonly plan: UpdatePlan; readonly selected: string[] } {
  if (!PLAN_DECISIONS.includes(decision)) throw new RangeError(`not a decision: ${String(decision)}`)
  if (plan.status !== 'staged') {
    throw new UpdatePlanError(`decisions are taken on a staged plan; this one is ${plan.status}`)
  }
  const patterns =
    selection.pattern === undefined
      ? []
      : typeof selection.pattern === 'string'
        ? [selection.pattern]
        : selection.pattern
  const keys = selection.keys ?? []
  if (keys.length === 0 && patterns.length === 0 && selection.allNew !== true && selection.allUpdated !== true) {
    throw new RangeError('nothing is selected: give keys, a pattern, allNew or allUpdated')
  }
  const byKey = new Map(plan.entries.map((entry) => [entry.key, entry]))
  const refused = keys.filter((key) => {
    const entry = byKey.get(key)
    return entry === undefined || (entry.class !== 'new' && entry.class !== 'updated')
  })
  if (refused.length > 0) {
    throw new UpdatePlanError(`not a new or updated element of the plan: ${refused.join(', ')}`)
  }
  const wanted = new Set(keys)
  const expressions = patterns.map(patternToRegExp)
  const selected: string[] = []
  const entries = plan.entries.map((entry): PlanEntry => {
    if (entry.class !== 'new' && entry.class !== 'updated') return entry
    const chosen =
      wanted.has(entry.key) ||
      (selection.allNew === true && entry.class === 'new') ||
      (selection.allUpdated === true && entry.class === 'updated') ||
      expressions.some((expression) => expression.test(entry.key) || expression.test(entry.path))
    if (!chosen) return entry
    selected.push(entry.key)
    return { ...entry, decision }
  })
  const next = UpdatePlanSchema.parse({
    ...plan,
    updatedAt: iso(options.now ?? new Date()),
    counts: computePlanCounts(entries),
    entries,
  } satisfies UpdatePlan)
  return { plan: next, selected: selected.sort(compareText) }
}

// ---- Staleness and alerts ----------------------------------------------------------------------

/**
 * True when a pending plan (planned, rendering or staged) of a current collection targets another
 * version than the latest stable one: it must be discarded or integrated before a new preview.
 */
export function isPlanStale(plan: UpdatePlan, latestVersion: string): boolean {
  if (plan.status === 'integrated' || plan.status === 'discarded') return false
  return plan.collection.kind === 'current' && plan.toVersion !== latestVersion
}

/** An alert of a report: a kebab-case code (REPORT_ALERTS and more) and one line in English. */
export interface PlanAlert {
  readonly code: string
  readonly message: string
}

function listed(keys: readonly string[], limit = 20): string {
  const shown = keys.slice(0, limit).join(', ')
  return keys.length > limit ? `${shown} and ${keys.length - limit} more` : shown
}

/**
 * What the report of a plan must point out: a control sample that differed (a full verification is
 * suggested), elements in the category `other` (A.3), a stale plan (with `latestVersion`), and why
 * every element was a candidate (render settings or agent changed).
 */
export function planAlerts(
  plan: UpdatePlan,
  options: { readonly latestVersion?: string | null | undefined } = {},
): PlanAlert[] {
  const alerts: PlanAlert[] = []
  const mismatches = plan.controlSample.mismatches
  if (mismatches.length > 0) {
    alerts.push({
      code: 'control-sample-mismatch',
      message:
        `${mismatches.length} element(s) of the control sample differed although their source fingerprint had not ` +
        `changed (${listed(mismatches)}). The fingerprints may miss changes: run a full verification (--full), ` +
        'which renders and compares every element.',
    })
  }
  const other = plan.entries
    .filter((entry) => entry.category === 'other' && entry.class !== 'removed')
    .map((entry) => entry.key)
  if (other.length > 0) {
    alerts.push({
      code: 'uncategorized',
      message: `${other.length} element(s) fell in the category other, which no rule assigns: ${listed(other)}.`,
    })
  }
  const latest = options.latestVersion ?? null
  if (latest !== null && isPlanStale(plan, latest)) {
    alerts.push({
      code: 'stale-staging',
      message: `This preview targets ${plan.toVersion} while ${latest} is out: discard or integrate it before a new preview.`,
    })
  }
  if (plan.mode !== 'generation' && plan.settingsFingerprint.previous !== plan.settingsFingerprint.current) {
    alerts.push({
      code: 'settings-changed',
      message: 'The render settings changed since the last generation: every element was a candidate.',
    })
  }
  const previousAgent = plan.agent.previous
  if (plan.mode !== 'generation' && !sameAgent(previousAgent, plan.agent.current)) {
    const before = previousAgent === null ? 'unknown' : `${previousAgent.family} r${previousAgent.renderRevision}`
    alerts.push({
      code: 'agent-revision-changed',
      message: `The agent changed (${before} → ${plan.agent.current.family} r${plan.agent.current.renderRevision}): every element was a candidate.`,
    })
  }
  return alerts
}
