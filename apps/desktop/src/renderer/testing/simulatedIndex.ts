// Synthetic indexes and update plans of the simulated engine: the records of LIBRARY/index.json a
// collection would hold after its integrations, the plan a preview or a regeneration stages, and
// what integrating it changes. Same rules as packages/core (diff/, library/), on fake hashes: no
// image is read or written, the "images" are the SVG shapes of simulatedImages.ts.
import {
  archiveAssetPath,
  assetFileName,
  compareAssets,
  computePlanCounts,
  diffImagePath,
  stagedAssetPath,
  type AssetCategory,
  type AssetRecord,
  type CollectionProfile,
  type PlanCounts,
  type PlanEntry,
  type PlanReason,
  type UpdateIntegrateOutput,
  type UpdateMode,
} from '@mas/contracts'
import {
  eraOf,
  fakeSha256,
  fingerprintEpoch,
  fnv,
  imageEpoch,
  specsAt,
  tabsAt,
  type SimSpec,
  type SpecChoice,
} from './simulatedCatalog.ts'

/** What a collection renders: its profile, and how many optional specs it takes. */
export interface SimSetup {
  readonly profile: CollectionProfile
  readonly choice: SpecChoice
}

export interface SimArchived {
  readonly version: string
  /** ARCHIVE/<version>/<path>, relative to the collection folder. */
  readonly path: string
}

export interface SimIndex {
  /** In the order of the index (compareAssets). */
  readonly records: readonly AssetRecord[]
  readonly byKey: ReadonlyMap<string, AssetRecord>
  readonly byPath: ReadonlyMap<string, AssetRecord>
  readonly bySha: ReadonlyMap<string, AssetRecord>
  readonly specs: ReadonlyMap<string, SimSpec>
  /** Earlier images kept by the integrations, newest first. */
  readonly archived: ReadonlyMap<string, readonly SimArchived[]>
  readonly active: number
}

export interface SimControlSample {
  readonly percent: number
  readonly seed: string
  readonly keys: readonly string[]
  readonly mismatches: readonly string[]
}

export interface SimAlert {
  readonly code: string
  readonly message: string
}

/** A plan of UPDATED/<version>/update-plan.json; decisions change in place (updates.decide). */
export interface SimPlan {
  readonly version: string
  readonly mode: UpdateMode
  readonly fromVersion: string | null
  readonly full: boolean
  readonly scope: { readonly keys: string[] | null; readonly categories: AssetCategory[] | null }
  readonly entries: PlanEntry[]
  readonly specs: ReadonlyMap<string, SimSpec>
  readonly controlSample: SimControlSample
  readonly alerts: readonly SimAlert[]
}

export type IntegrationCounts = UpdateIntegrateOutput['counts']

export interface SimIntegration {
  readonly index: SimIndex
  readonly counts: IntegrationCounts
  /** ARCHIVE/<version>/<path> written. */
  readonly archived: readonly string[]
  /** Keys marked removed. */
  readonly removed: readonly string[]
}

// ---------------------------------------------------------------------------------------------
// Records

const paths = new Map<string, string>()

/** `<category>/<file>`, relative to LIBRARY/ (docs/ASSET_FORMAT.md, A.2). */
export function pathOf(spec: SimSpec): string {
  let path = paths.get(spec.key)
  if (path === undefined) {
    path = `${spec.category}/${assetFileName(spec.id, spec.variant)}`
    paths.set(spec.key, path)
  }
  return path
}

/** Source fingerprint (METADATA/fingerprints.json) of an element at a version; null when drawn by code. */
export function fingerprintOf(spec: SimSpec, version: string): string | null {
  if (spec.codeDriven) return null
  return fakeSha256(`source|${spec.key}|${fingerprintEpoch(spec, eraOf(version))}`)
}

function imageSeed(spec: SimSpec, version: string, size: number, salt: string): string {
  return `${spec.key}|${imageEpoch(spec, eraOf(version))}|${size}${salt}`
}

interface RecordVersions {
  readonly renderedWith: string
  readonly verifiedWith: string
  readonly addedIn: string | null
  readonly updatedIn: string | null
  readonly removedIn: string | null
  /** Changes the image without a change of epoch (a control-sample mismatch). */
  readonly salt?: string
}

/** The record of an element rendered with `renderedWith`, as an integration writes it. */
export function recordOf(spec: SimSpec, profile: CollectionProfile, versions: RecordVersions): AssetRecord {
  const size = profile.render.size
  const seed = imageSeed(spec, versions.renderedWith, size, versions.salt ?? '')
  const hash = fnv(spec.key)
  const margin = Math.max(1, Math.round(size * (0.04 + (hash % 9) / 100)))
  const lift = (hash >>> 4) % Math.max(1, Math.round(size / 16))
  const names: AssetRecord['names'] = { en_us: spec.en }
  if (profile.languages.includes('fr_fr')) names.fr_fr = spec.fr
  const inventory = spec.render === 'inventory'
  const tabs = tabsAt(spec, eraOf(versions.verifiedWith))
  return {
    key: spec.key,
    id: spec.id,
    type: spec.type,
    render: spec.render,
    category: spec.category,
    variant: spec.variant,
    variantProps: spec.variantProps === null ? null : { ...spec.variantProps },
    name: spec.en,
    names,
    path: pathOf(spec),
    width: size,
    height: size,
    contentBox: { x: margin, y: Math.max(0, margin - lift), w: size - 2 * margin, h: size - 2 * margin },
    transparent: true,
    sha256: fakeSha256(`image|${seed}`),
    pixelHash: `sha256:${fakeSha256(`pixels|${seed}`)}`,
    creative: inventory ? { in: tabs.length > 0, tabs, order: tabs.length > 0 ? spec.order : null } : null,
    maxStackSize: inventory ? spec.maxStack : null,
    status: versions.removedIn === null ? 'active' : 'removed',
    renderedWith: versions.renderedWith,
    verifiedWith: versions.verifiedWith,
    addedIn: versions.addedIn,
    updatedIn: versions.updatedIn,
    removedIn: versions.removedIn,
    legacy: spec.legacy === null ? null : { ...spec.legacy },
    entity:
      spec.render === 'entity'
        ? { group: spec.entityGroup ?? 'other', spawnable: spec.spawnable, camera: 'default', pixelsPerBlock: 32 }
        : null,
  }
}

export function makeIndex(
  records: Iterable<AssetRecord>,
  specs: ReadonlyMap<string, SimSpec>,
  archived: ReadonlyMap<string, readonly SimArchived[]>,
): SimIndex {
  const sorted = [...records].sort(compareAssets)
  const byKey = new Map<string, AssetRecord>()
  const byPath = new Map<string, AssetRecord>()
  const bySha = new Map<string, AssetRecord>()
  let active = 0
  for (const record of sorted) {
    byKey.set(record.key, record)
    byPath.set(record.path, record)
    if (!bySha.has(record.sha256)) bySha.set(record.sha256, record)
    if (record.status === 'active') active += 1
  }
  return { records: sorted, byKey, byPath, bySha, specs, archived, active }
}

/** Counts by type and by category of the active elements. */
export function countsOf(index: SimIndex): { byType: Record<string, number>; byCategory: Record<string, number> } {
  const byType: Record<string, number> = {}
  const byCategory: Record<string, number> = {}
  for (const record of index.records) {
    if (record.status !== 'active') continue
    byType[record.type] = (byType[record.type] ?? 0) + 1
    byCategory[record.category] = (byCategory[record.category] ?? 0) + 1
  }
  return { byType, byCategory }
}

// ---------------------------------------------------------------------------------------------
// Plans

const IDENTICAL = { result: 'identical', differentPixels: 0, differentPercent: 0, maxDelta: 0, diffPath: null } as const

function measured(spec: SimSpec, size: number, kind: 'equivalent' | 'different', diffPath: string | null) {
  const hash = fnv(`${spec.key}|compare`)
  const area = size * size
  const differentPixels = kind === 'equivalent' ? 1 + (hash % 40) : Math.round(area * (0.02 + (hash % 300) / 1000))
  return {
    result: kind,
    differentPixels,
    differentPercent: Math.round((differentPixels / area) * 10_000) / 100,
    maxDelta: kind === 'equivalent' ? 1 + (hash % 3) : 40 + (hash % 216),
    diffPath,
  } as const
}

const FAILURES = [
  { code: 'render_timeout', message: 'The agent did not answer within 30 s for this element.' },
  { code: 'missing_model', message: 'The game has no model for this element: nothing was drawn.' },
] as const

interface Draft {
  readonly spec: SimSpec
  cls: PlanEntry['class']
  reasons: PlanReason[]
  readonly fingerprint: { readonly old: string | null; readonly new: string | null }
  toRender: boolean
  comparison: PlanEntry['comparison']
  record: AssetRecord | null
  /** The record the element had (updated, removed, unchanged). */
  readonly old: AssetRecord | null
  failure: PlanEntry['failure']
}

function rank(text: string): number {
  return fnv(text, 0x9747b28c)
}

/** The drafts in a deterministic pseudo-random order (each rank computed once). */
function byRank(drafts: readonly Draft[], seedOf: (draft: Draft) => string): Draft[] {
  return drafts
    .map((draft) => ({ draft, rank: rank(seedOf(draft)) }))
    .sort((a, b) => a.rank - b.rank || (a.draft.spec.key < b.draft.spec.key ? -1 : 1))
    .map(({ draft }) => draft)
}

/** The plan entry of a draft, staged into `version`. */
function entryOf(draft: Draft, version: string, decision: PlanEntry['decision']): PlanEntry {
  const { spec } = draft
  const path = pathOf(spec)
  const decided = draft.cls === 'new' || draft.cls === 'updated'
  return {
    key: spec.key,
    render: spec.render,
    id: spec.id,
    variant: spec.variant,
    camera: 'default',
    category: spec.category,
    path,
    class: draft.cls,
    reasons: draft.reasons,
    fingerprint: draft.fingerprint,
    codeDriven: spec.codeDriven,
    toRender: draft.toRender,
    comparison: draft.comparison,
    staged:
      decided && draft.record !== null
        ? { path: stagedAssetPath(draft.cls === 'new' ? 'NEW' : 'UPDATED', version, path), sha256: draft.record.sha256 }
        : null,
    failure: draft.failure,
    decision: decided ? decision : null,
    record: draft.cls === 'failed' ? null : draft.record,
  }
}

function sortKeyOf(draft: Draft): AssetRecord | null {
  return draft.record ?? draft.old
}

function finish(
  drafts: Draft[],
  version: string,
  decision: PlanEntry['decision'],
  failures: number,
): { entries: PlanEntry[]; specs: Map<string, SimSpec> } {
  // A few elements fail to render, always the same ones.
  if (failures > 0) {
    const rendered = byRank(
      drafts.filter((draft) => draft.toRender && draft.cls !== 'removed'),
      (draft) => `${draft.spec.key}|${version}|fail`,
    )
    rendered.slice(0, failures).forEach((draft, index) => {
      draft.cls = 'failed'
      draft.reasons = [...draft.reasons.filter((reason) => !reason.startsWith('pixels-')), 'render-failed']
      draft.comparison = null
      draft.failure = { ...(FAILURES[index % FAILURES.length] ?? FAILURES[0]) }
    })
  }
  drafts.sort((a, b) => {
    const left = sortKeyOf(a)
    const right = sortKeyOf(b)
    return left !== null && right !== null ? compareAssets(left, right) : a.spec.key < b.spec.key ? -1 : 1
  })
  const specs = new Map<string, SimSpec>()
  const entries = drafts.map((draft) => {
    specs.set(draft.spec.key, draft.spec)
    return entryOf(draft, version, decision)
  })
  return { entries, specs }
}

export interface PlanOptions {
  readonly full?: boolean
  /** Elements that fail to render. */
  readonly failures?: number
}

/**
 * The plan of a preview: a first generation when `index` is null, else the update from the
 * collection's version to `target` (fingerprints, control sample, comparison of the rendered images).
 */
export function planUpdate(
  index: SimIndex | null,
  fromVersion: string | null,
  setup: SimSetup,
  target: string,
  options: PlanOptions = {},
): SimPlan {
  const { profile } = setup
  const size = profile.render.size
  const full = options.full === true
  const generation = index === null
  const specs = specsAt(target, profile, setup.choice)
  const seen = new Set<string>()
  const drafts: Draft[] = []
  const unchanged: Draft[] = []
  const versions = (spec: SimSpec, old: AssetRecord | null, changed: boolean): RecordVersions => ({
    renderedWith: changed || old === null ? target : old.renderedWith,
    verifiedWith: target,
    addedIn: old?.addedIn ?? target,
    updatedIn: changed ? target : (old?.updatedIn ?? null),
    removedIn: null,
  })
  for (const spec of specs) {
    if (seen.has(spec.key)) continue
    seen.add(spec.key)
    const old = index?.byKey.get(spec.key) ?? null
    const fingerprint = {
      old: old === null ? null : fingerprintOf(spec, old.verifiedWith),
      new: fingerprintOf(spec, target),
    }
    if (old === null) {
      drafts.push({
        spec,
        cls: 'new',
        reasons: ['absent-from-collection'],
        fingerprint,
        toRender: true,
        comparison: null,
        record: recordOf(spec, profile, versions(spec, null, true)),
        old: null,
        failure: null,
      })
      continue
    }
    if (old.status === 'removed') {
      drafts.push({
        spec,
        cls: 'unchanged',
        reasons: ['reappeared', 'fingerprint-equal'],
        fingerprint,
        toRender: false,
        comparison: null,
        record: recordOf(spec, profile, { ...versions(spec, old, false), addedIn: old.addedIn }),
        old,
        failure: null,
      })
      continue
    }
    const imageChanged = imageEpoch(spec, eraOf(old.renderedWith)) !== imageEpoch(spec, eraOf(target))
    const sourceChanged = fingerprint.old !== fingerprint.new
    const reasons: PlanReason[] = full
      ? ['full']
      : spec.codeDriven
        ? ['code-driven']
        : sourceChanged
          ? ['fingerprint-changed']
          : ['fingerprint-equal']
    const draft: Draft = {
      spec,
      cls: 'unchanged',
      reasons,
      fingerprint,
      toRender: full || spec.codeDriven || sourceChanged,
      comparison: null,
      record: null,
      old,
      failure: null,
    }
    if (draft.toRender) compare(draft, imageChanged, target, size, profile, versions)
    else {
      draft.record = recordOf(spec, profile, versions(spec, old, false))
      unchanged.push(draft)
    }
    drafts.push(draft)
  }
  // Active elements the game no longer lists.
  for (const record of index?.records ?? []) {
    if (seen.has(record.key) || record.status !== 'active') continue
    const spec = index?.specs.get(record.key)
    if (spec === undefined) continue
    drafts.push({
      spec,
      cls: 'removed',
      reasons: ['absent-from-enumeration'],
      fingerprint: { old: fingerprintOf(spec, record.verifiedWith), new: null },
      toRender: false,
      comparison: null,
      record: { ...record, status: 'removed', removedIn: target },
      old: record,
      failure: null,
    })
  }
  // Control sample: a share of the elements unchanged by fingerprint is rendered and compared anyway.
  const percent = profile.compare.controlSamplePercent
  const seed = `${target}-${fnv(`${fromVersion ?? ''}|${target}`).toString(16)}`
  const drawn = generation ? [] : drawSample(unchanged, percent, seed)
  const mismatches: string[] = []
  drawn.forEach((draft, position) => {
    draft.reasons = [...draft.reasons, 'control-sample']
    draft.toRender = true
    const mismatch = position === 0 && drawn.length >= 10
    if (mismatch) mismatches.push(draft.spec.key)
    compare(draft, mismatch, target, size, profile, versions, mismatch ? '|control-sample' : '')
  })
  const failures = generation
    ? 0
    : (options.failures ?? (drafts.filter((draft) => draft.toRender).length >= 200 ? 3 : 0))
  const { entries, specs: planSpecs } = finish(drafts, target, generation ? 'accepted' : 'pending', failures)
  const alerts: SimAlert[] =
    mismatches.length === 0
      ? []
      : [
          {
            code: 'control-sample-mismatch',
            message: `${mismatches.length} element unchanged by its source fingerprint renders differently (control sample): ${mismatches.join(', ')}. A full preview is advised.`,
          },
        ]
  return {
    version: target,
    mode: generation ? 'generation' : 'update',
    fromVersion,
    full,
    scope: { keys: null, categories: null },
    entries,
    specs: planSpecs,
    controlSample: { percent, seed, keys: drawn.map((draft) => draft.spec.key), mismatches },
    alerts,
  }
}

function drawSample(unchanged: readonly Draft[], percent: number, seed: string): Draft[] {
  const count = Math.round((unchanged.length * percent) / 100)
  if (count === 0) return []
  return byRank(unchanged, (draft) => `${seed}|${draft.spec.key}`)
    .slice(0, count)
    .sort((a, b) => (a.spec.key < b.spec.key ? -1 : 1))
}

/** The rendered image compared with the one of the collection. */
function compare(
  draft: Draft,
  different: boolean,
  target: string,
  size: number,
  profile: CollectionProfile,
  versions: (spec: SimSpec, old: AssetRecord | null, changed: boolean) => RecordVersions,
  salt = '',
): void {
  const { spec, old } = draft
  if (different) {
    draft.cls = 'updated'
    draft.reasons = [...draft.reasons, 'pixels-different']
    draft.comparison = measured(spec, size, 'different', diffImagePath(target, pathOf(spec)))
    draft.record = recordOf(spec, profile, { ...versions(spec, old, true), salt })
    return
  }
  const equivalent = rank(`${spec.key}|${target}|equivalent`) % 3 === 0
  draft.cls = 'unchanged'
  draft.reasons = [...draft.reasons, equivalent ? 'pixels-equivalent' : 'pixels-identical']
  draft.comparison = equivalent ? measured(spec, size, 'equivalent', null) : { ...IDENTICAL }
  draft.record = recordOf(spec, profile, versions(spec, old, false))
}

/**
 * The plan of a regeneration: chosen elements rendered again in the collection's own version and
 * compared with their image; a few come out different (a renderer that changed since).
 */
export function planRegeneration(
  index: SimIndex,
  version: string,
  setup: SimSetup,
  keys: readonly string[],
  scope: SimPlan['scope'],
): SimPlan {
  const { profile } = setup
  const size = profile.render.size
  const drafts: Draft[] = []
  for (const key of keys) {
    const old = index.byKey.get(key)
    const spec = index.specs.get(key)
    if (old === undefined || spec === undefined || old.status !== 'active') continue
    const fingerprint = fingerprintOf(spec, old.verifiedWith)
    const draft: Draft = {
      spec,
      cls: 'unchanged',
      reasons: ['requested'],
      fingerprint: { old: fingerprint, new: fingerprint },
      toRender: true,
      comparison: null,
      record: null,
      old,
      failure: null,
    }
    const different = rank(`${key}|${version}|regenerate`) % 20 === 0
    compare(
      draft,
      different,
      version,
      size,
      profile,
      (_spec, previous, changed) => ({
        renderedWith: version,
        verifiedWith: version,
        addedIn: previous?.addedIn ?? version,
        updatedIn: changed ? version : (previous?.updatedIn ?? null),
        removedIn: null,
      }),
      different ? '|regenerated' : '',
    )
    drafts.push(draft)
  }
  const failures = drafts.length >= 200 ? 1 : 0
  const { entries, specs } = finish(drafts, version, 'pending', failures)
  return {
    version,
    mode: 'regeneration',
    fromVersion: version,
    full: false,
    scope,
    entries,
    specs,
    controlSample: {
      percent: profile.compare.controlSamplePercent,
      seed: `${version}-regenerate`,
      keys: [],
      mismatches: [],
    },
    alerts: [],
  }
}

export const planCountsOf = (plan: SimPlan): PlanCounts => computePlanCounts(plan.entries)

/** Every pending decision accepted (the seeded history integrated everything). */
export function acceptAll(plan: SimPlan): SimPlan {
  return {
    ...plan,
    entries: plan.entries.map((entry) => (entry.decision === 'pending' ? { ...entry, decision: 'accepted' } : entry)),
  }
}

// ---------------------------------------------------------------------------------------------
// Integration

/** What integrating a staged plan writes (diff/integrationPlan.ts): accepted images, archives, removals. */
export function integratePlan(index: SimIndex | null, plan: SimPlan): SimIntegration {
  const records = new Map(index?.byKey ?? [])
  const specs = new Map(index?.specs ?? [])
  const archivedMap = new Map(index?.archived ?? [])
  const counts: IntegrationCounts = {
    assets: 0,
    added: 0,
    replaced: 0,
    verified: 0,
    removed: 0,
    reappeared: 0,
    relocated: 0,
    failed: 0,
    rejected: 0,
    pending: 0,
  }
  const archived: string[] = []
  const removed: string[] = []
  for (const entry of plan.entries) {
    const spec = plan.specs.get(entry.key)
    if (spec !== undefined) specs.set(entry.key, spec)
    const old = records.get(entry.key) ?? null
    switch (entry.class) {
      case 'new':
      case 'updated': {
        if (entry.decision !== 'accepted' || entry.record === null) {
          if (entry.decision === 'rejected') counts.rejected += 1
          else counts.pending += 1
          break
        }
        if (entry.class === 'updated' && old !== null) {
          const path = archiveAssetPath(old.renderedWith, old.path)
          archived.push(path)
          archivedMap.set(entry.key, [{ version: old.renderedWith, path }, ...(archivedMap.get(entry.key) ?? [])])
          counts.replaced += 1
        } else counts.added += 1
        records.set(entry.key, entry.record)
        break
      }
      case 'unchanged':
        if (entry.record === null) break
        if (old?.status === 'removed') counts.reappeared += 1
        else counts.verified += 1
        records.set(entry.key, entry.record)
        break
      case 'removed':
        if (entry.record !== null) records.set(entry.key, entry.record)
        removed.push(entry.key)
        counts.removed += 1
        break
      case 'failed':
        counts.failed += 1
        break
      case 'candidate':
        break
    }
  }
  const next = makeIndex(records.values(), specs, archivedMap)
  counts.assets = next.records.length
  return { index: next, counts, archived, removed }
}

/** The index after the integration of each version in turn, every decision accepted. */
export interface SimChainStep {
  readonly version: string
  readonly at: string
  readonly plan: SimPlan
  readonly integration: SimIntegration
}

export function buildChain(
  steps: readonly { readonly version: string; readonly at: string }[],
  setup: SimSetup,
): SimChainStep[] {
  const chain: SimChainStep[] = []
  let index: SimIndex | null = null
  let from: string | null = null
  for (const { version, at } of steps) {
    const plan = acceptAll(planUpdate(index, from, setup, version))
    const integration = integratePlan(index, plan)
    chain.push({ version, at, plan, integration })
    index = integration.index
    from = version
  }
  return chain
}

/** Elements a collection integrating these versions holds, removed ones included, without building it. */
export function recordCount(versions: readonly string[], setup: SimSetup): number {
  const keys = new Set<string>()
  for (const version of versions) for (const spec of specsAt(version, setup.profile, setup.choice)) keys.add(spec.key)
  return keys.size
}
