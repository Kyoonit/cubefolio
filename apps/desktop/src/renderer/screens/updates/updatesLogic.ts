// What the Updates screens show (wave 08, section 6.3), computed without React so that the tests read
// it: where each collection stands for its updates, the phase of one collection (frozen, running,
// staged, nothing waiting…), the preview it can run, the classes of its plan and their pages, and
// what an integration adds, replaces, archives, marks removed and leaves alone. Lines are keys of
// the `updates` namespace with their values; the screens translate them.
import {
  REPORT_ALERTS,
  type PlanClass,
  type RenderCacheUse,
  type UpdateIntegrateOutput,
  type UpdateShowOutput,
  type WatchCheckOutput,
} from '@mas/contracts'
import { type CollectionDetail, type OperationSnapshot } from '@mas/contracts/ipc'
import { pageCount, pageSlice } from '../../components/paginationLogic.ts'
import { type StatusKind } from '../../components/StatusBadge.tsx'
import { type CollectionRow } from '../../state/collectionsStore.ts'

/** A key of the `updates` namespace and its values. */
export interface Line {
  readonly key: string
  readonly values: Readonly<Record<string, string | number>>
}

const line = (key: string, values: Record<string, string | number> = {}): Line => ({ key, values })

type WatchCollection = WatchCheckOutput['collections'][number]
type ShowPlan = NonNullable<UpdateShowOutput['plan']>
export type PlanEntry = ShowPlan['entries'][number]

// ---------------------------------------------------------------------------------------------
// Every collection

/** Where a collection stands for its updates, in this order of precedence. */
export const UPDATE_STATES = [
  /** Cannot be read as listed. */
  'problem',
  /** A transaction was cut: the engine finishes or undoes it first. */
  'recovering',
  /** An operation runs on it (a preview, an integration…). */
  'running',
  /** A preview waits, made for an older version than the latest release. */
  'stale',
  /** A preview waits for its review and its integration. */
  'review',
  /** Read and verify only: its version never changes. */
  'frozen',
  /** Never generated: nothing to update yet. */
  'never-generated',
  /** A current collection behind the latest release. */
  'behind',
  /** A current collection at the latest release. */
  'up-to-date',
  /** A collection that keeps its version (custom, snapshot, historical not yet frozen). */
  'keeps-version',
  /** A current collection, the latest release not read (watch.check failed or not answered yet). */
  'unknown',
] as const
export type UpdateStateKind = (typeof UPDATE_STATES)[number]

export interface UpdateState {
  readonly kind: UpdateStateKind
  /** The collection's version; null when it cannot be read. */
  readonly version: string | null
  /** The version of the preview waiting; null when none waits. */
  readonly staged: string | null
  /** The latest release (current collections), when watch.check answered. */
  readonly latest: string | null
  /** Whether the latest release has a capture agent; null when unknown. */
  readonly latestSupported: boolean | null
}

export interface UpdateStateView {
  readonly badge: StatusKind
  /** Key of the `updates` namespace. */
  readonly key: string
}

const STATE_VIEWS: Readonly<Record<UpdateStateKind, UpdateStateView>> = {
  problem: { badge: 'error', key: 'state.problem' },
  recovering: { badge: 'warning', key: 'state.recovering' },
  running: { badge: 'running', key: 'state.running' },
  stale: { badge: 'warning', key: 'state.stale' },
  review: { badge: 'changed', key: 'state.review' },
  frozen: { badge: 'frozen', key: 'state.frozen' },
  'never-generated': { badge: 'idle', key: 'state.never-generated' },
  behind: { badge: 'new', key: 'state.behind' },
  'up-to-date': { badge: 'ok', key: 'state.up-to-date' },
  'keeps-version': { badge: 'info', key: 'state.keeps-version' },
  unknown: { badge: 'idle', key: 'state.unknown' },
}

export function updateStateView(kind: UpdateStateKind): UpdateStateView {
  return STATE_VIEWS[kind]
}

/** The version a waiting preview targets: the latest release when it waits, else the first one listed. */
function waitingVersion(staged: readonly string[], latest: string | null): string | null {
  if (latest !== null && staged.includes(latest)) return latest
  return staged[0] ?? null
}

/** Where one collection of the list stands; `running` is the operation running on it, if any. */
export function updateStateOf(
  row: CollectionRow,
  watch: WatchCheckOutput | null,
  running: OperationSnapshot | null,
): UpdateState {
  const listing = row.collection
  const watched: WatchCollection | null = watch?.collections.find((item) => item.id === row.id) ?? null
  const current = listing.kind === 'current'
  const latest = current && watch !== null ? watch.latestRelease : null
  const status = row.facts?.status ?? null
  const waiting = status === 'staged' || (status === null && listing.staged.length > 0)
  const base = {
    version: listing.minecraftVersion,
    staged: waiting ? waitingVersion(listing.staged, latest) : null,
    latest,
    latestSupported: latest === null ? null : (watch?.latestSupported ?? null),
  }
  const state = (kind: UpdateStateKind): UpdateState => ({ kind, ...base })
  if (listing.problem !== null || status === 'problem') return state('problem')
  if (listing.transactionOpen || status === 'recovering') return state('recovering')
  if (running !== null) return state('running')
  if (listing.frozen === true) return state('frozen')
  if (waiting) {
    const stale = current && latest !== null && base.staged !== null && base.staged !== latest
    return state(stale ? 'stale' : 'review')
  }
  if (listing.revision === 0 || status === 'empty') return state('never-generated')
  if (watched?.status === 'behind') return state('behind')
  if (watched?.status === 'up-to-date') return state('up-to-date')
  if (watched?.status === 'not-tracked' || !current) return state('keeps-version')
  return state('unknown')
}

/** What the list's counters add up. */
export interface UpdateCounts {
  /** A preview waits (stale ones included). */
  readonly waiting: number
  readonly behind: number
  readonly upToDate: number
  readonly frozen: number
}

export function updateCounts(states: readonly UpdateState[]): UpdateCounts {
  const count = (...kinds: UpdateStateKind[]) => states.filter((state) => kinds.includes(state.kind)).length
  return {
    waiting: count('review', 'stale'),
    behind: count('behind'),
    upToDate: count('up-to-date'),
    frozen: count('frozen'),
  }
}

/** The sentence under a state in the list, with its values. */
export function stateLine(state: UpdateState): Line {
  switch (state.kind) {
    case 'stale':
      return line('stateLine.stale', { staged: state.staged ?? '', latest: state.latest ?? '' })
    case 'review':
      return line('stateLine.review', { staged: state.staged ?? '' })
    case 'behind':
      return state.latestSupported === false
        ? line('stateLine.behindUnsupported', { version: state.version ?? '', latest: state.latest ?? '' })
        : line('stateLine.behind', { version: state.version ?? '', latest: state.latest ?? '' })
    case 'up-to-date':
      return line('stateLine.up-to-date', { version: state.version ?? '' })
    case 'keeps-version':
      return line('stateLine.keeps-version', { version: state.version ?? '' })
    default:
      return line(`stateLine.${state.kind}`)
  }
}

// ---------------------------------------------------------------------------------------------
// One collection

/** Why a waiting preview cannot be integrated as it is, or `ready`. */
export type StagedCondition =
  /** No readable plan (its problem is said): only a discard is possible. */
  | 'unreadable'
  /** Planned or rendering: the preview was cut; running it again resumes it. */
  | 'interrupted'
  /** Made at another revision of the collection: discard it and make a new one. */
  | 'other-revision'
  /** Made for an older version than the latest release: integrate it, or discard it and preview again. */
  | 'stale'
  | 'ready'

export type CollectionPhase =
  | { readonly kind: 'problem' }
  | { readonly kind: 'recovering' }
  | { readonly kind: 'frozen' }
  | { readonly kind: 'never-generated' }
  | { readonly kind: 'running'; readonly operation: OperationSnapshot }
  | {
      readonly kind: 'staged'
      readonly condition: StagedCondition
      readonly show: UpdateShowOutput
      /** The version waiting. */
      readonly version: string
    }
  | { readonly kind: 'idle'; readonly watch: 'behind' | 'up-to-date' | 'keeps-version' | 'unknown' }

/** The phase of one collection, from its detail, its watch line and the operation running on it. */
export function collectionPhase(
  detail: CollectionDetail,
  watch: WatchCheckOutput | null,
  running: OperationSnapshot | null,
): CollectionPhase {
  const manifest = detail.show.collection
  const status = detail.facts.status
  if (status === 'problem') return { kind: 'problem' }
  if (status === 'recovering' || detail.show.transactionOpen) return { kind: 'recovering' }
  if (running !== null) return { kind: 'running', operation: running }
  if (manifest.frozen) return { kind: 'frozen' }
  const show = detail.staged
  // An integrated plan is over (leftoverOf says what it left in the staging area).
  if (show !== null && show.staged.length > 0 && show.plan?.status !== 'integrated') {
    const plan = show.plan
    const version = plan?.version ?? show.staged[0]?.minecraftVersion ?? manifest.minecraftVersion
    const condition: StagedCondition =
      plan === null
        ? 'unreadable'
        : plan.status !== 'staged'
          ? 'interrupted'
          : detail.unavailable.integrate !== undefined
            ? 'other-revision'
            : show.stale
              ? 'stale'
              : 'ready'
    return { kind: 'staged', condition, show, version }
  }
  if (manifest.revision === 0) return { kind: 'never-generated' }
  const watched = watch?.collections.find((item) => item.id === manifest.id) ?? null
  if (watched?.status === 'behind') return { kind: 'idle', watch: 'behind' }
  if (watched?.status === 'up-to-date') return { kind: 'idle', watch: 'up-to-date' }
  if (watched?.status === 'not-tracked' || manifest.kind !== 'current') return { kind: 'idle', watch: 'keeps-version' }
  return { kind: 'idle', watch: 'unknown' }
}

/** What an integration left in the staging area: the images of the elements rejected or undecided. */
export interface Leftover {
  readonly version: string
  readonly images: number
}

/** The images an integrated plan left in the staging area; null when there are none. */
export function leftoverOf(detail: CollectionDetail): Leftover | null {
  const show = detail.staged
  if (show === null || show.plan === null || show.plan.status !== 'integrated') return null
  const version = show.plan.version
  const staged = show.staged.find((item) => item.minecraftVersion === version)
  const images = staged === undefined ? 0 : staged.newImages + staged.updatedImages
  return images === 0 ? null : { version, images }
}

/** What a preview would be: towards which version, a new version or the same one again. */
export interface PreviewTarget {
  /** The version asked; null lets the engine take the latest release (it was not read here). */
  readonly version: string | null
  /** `update`: another version; `again`: the collection's own version rendered again. */
  readonly mode: 'update' | 'again'
}

export function previewTarget(detail: CollectionDetail, watch: WatchCheckOutput | null): PreviewTarget {
  const manifest = detail.show.collection
  if (manifest.kind !== 'current') return { version: manifest.minecraftVersion, mode: 'again' }
  const latest = watch?.latestRelease ?? null
  if (latest === null) return { version: null, mode: 'update' }
  return { version: latest, mode: latest === manifest.minecraftVersion ? 'again' : 'update' }
}

/** Why a preview cannot start, or null. Others (an operation running, a preview waiting) are phases. */
export type PreviewBlock = 'unsupported' | 'license' | null

/**
 * `supported`: whether the target version has a capture agent (null when unknown: the engine says).
 * `licensed`: the attestation of Settings (D-06), needed to run the game.
 */
export function previewBlock(supported: boolean | null, licensed: boolean): PreviewBlock {
  if (supported === false) return 'unsupported'
  if (!licensed) return 'license'
  return null
}

/** Whether the target of a preview has a capture agent, from what the screen read. */
export function targetSupported(
  target: PreviewTarget,
  watch: WatchCheckOutput | null,
  catalogSupported: (version: string) => boolean | null,
): boolean | null {
  if (target.version === null) return null
  if (watch !== null && target.version === watch.latestRelease) return watch.latestSupported
  return catalogSupported(target.version)
}

// ---------------------------------------------------------------------------------------------
// The plan

/** The classes the plan lists one by one; unchanged elements are only counted. */
export const LISTED_CLASSES = ['new', 'updated', 'removed', 'failed', 'candidate'] as const
export type ListedClass = (typeof LISTED_CLASSES)[number]

export interface PlanCounters {
  readonly new: number
  readonly updated: number
  readonly removed: number
  readonly failed: number
  readonly unchanged: number
  readonly candidate: number
  readonly pending: number
  readonly accepted: number
  readonly rejected: number
  /** D-248: of `failed`, those the collection acknowledged as expected (counted apart). */
  readonly expectedFailed: number
}

export function planCounters(plan: ShowPlan): PlanCounters {
  const { counts } = plan
  return {
    new: counts.new,
    updated: counts.updated,
    removed: counts.removed,
    failed: counts.failed,
    unchanged: counts.unchanged,
    candidate: counts.candidate,
    pending: counts.pending,
    accepted: counts.accepted,
    rejected: counts.rejected,
    expectedFailed: Math.min(
      counts.failed,
      plan.entries.filter((entry) => entry.class === 'failed' && entry.expected === true).length,
    ),
  }
}

/** The classes that hold an entry, in their order (candidate only while a preview was cut). */
export function listedClasses(entries: readonly PlanEntry[]): ListedClass[] {
  const present = new Set<PlanClass>(entries.map((entry) => entry.class))
  return LISTED_CLASSES.filter((name) => present.has(name))
}

export function entriesOfClass(entries: readonly PlanEntry[], planClass: ListedClass): PlanEntry[] {
  return entries.filter((entry) => entry.class === planClass)
}

/** Lines per page of the plan's lists. */
export const PLAN_PAGE_SIZE = 25

export interface Page<T> {
  readonly items: readonly T[]
  /** From 1, within the pages. */
  readonly page: number
  readonly pageCount: number
  readonly total: number
}

export function pageOf<T>(items: readonly T[], page: number, size = PLAN_PAGE_SIZE): Page<T> {
  const count = pageCount(items.length, size)
  const { start, end } = pageSlice(page, size, items.length)
  return { items: items.slice(start, end), page: Math.floor(start / size) + 1, pageCount: count, total: items.length }
}

/** New and updated entries still to decide; the review covers new and updated entries only. */
export function reviewable(entries: readonly PlanEntry[]): PlanEntry[] {
  return entries.filter((entry) => (entry.class === 'new' || entry.class === 'updated') && entry.decision !== null)
}

/** An alert of the plan: a known code in the user's words, else the engine's own sentence. */
export type AlertText =
  { readonly kind: 'key'; readonly key: string } | { readonly kind: 'engine'; readonly message: string }

const KNOWN_ALERTS: ReadonlySet<string> = new Set(REPORT_ALERTS)

export function alertText(alert: { readonly code: string; readonly message: string }): AlertText {
  return KNOWN_ALERTS.has(alert.code)
    ? { kind: 'key', key: `alerts.${alert.code}` }
    : { kind: 'engine', message: alert.message }
}

/** The control sample, when some of its elements changed although their sources did not. */
export function controlSampleAlert(plan: ShowPlan): Line | null {
  const { controlSample } = plan
  if (controlSample.mismatches.length === 0) return null
  return line('controlSample.body', {
    count: controlSample.mismatches.length,
    drawn: controlSample.drawn,
    percent: controlSample.percent,
  })
}

/** How the plan describes itself: an update from a version, the same version again, a first generation. */
export function planHeading(plan: ShowPlan): Line {
  if (plan.mode === 'generation') return line('plan.heading.generation', { version: plan.version })
  if (plan.mode === 'regeneration') return line('plan.heading.regeneration', { version: plan.version })
  if (plan.fromVersion === null || plan.fromVersion === plan.version) {
    return line('plan.heading.again', { version: plan.version })
  }
  return line('plan.heading.update', { from: plan.fromVersion, version: plan.version })
}

// ---------------------------------------------------------------------------------------------
// Integration

export interface Impact {
  readonly affects: readonly Line[]
  readonly untouched: readonly Line[]
}

/**
 * What integrating the waiting preview does (`updates.integrationSummary`, nothing written yet):
 * what is added, replaced, archived and marked removed, and what is not touched.
 */
export function integrationImpact(summary: UpdateIntegrateOutput, detail: CollectionDetail): Impact {
  const { counts } = summary
  const manifest = detail.show.collection
  const affects: Line[] = []
  if (counts.added > 0) affects.push(line('impact.added', { count: counts.added }))
  if (counts.reappeared > 0) affects.push(line('impact.reappeared', { count: counts.reappeared }))
  if (counts.replaced > 0) affects.push(line('impact.replaced', { count: counts.replaced }))
  if (summary.archived.length > 0) affects.push(line('impact.archived', { count: summary.archived.length }))
  if (counts.removed > 0) affects.push(line('impact.removed', { count: counts.removed }))
  if (counts.relocated > 0) affects.push(line('impact.relocated', { count: counts.relocated }))
  if (counts.verified > 0) affects.push(line('impact.verified', { count: counts.verified, version: summary.version }))
  affects.push(line('impact.revision', { from: manifest.revision, to: manifest.revision + 1 }))
  affects.push(line('impact.report'))
  if (manifest.kind === 'historical') affects.push(line('impact.freezes', { version: summary.version }))
  const untouched: Line[] = []
  // D-248: the new failures and those the collection acknowledged as expected, counted apart.
  const expected = Math.min(counts.failed, expectedFailedOf(detail, summary.version))
  if (counts.failed - expected > 0) untouched.push(line('impact.failed', { count: counts.failed - expected }))
  if (expected > 0) untouched.push(line('impact.expectedFailed', { count: expected }))
  if (counts.rejected > 0) untouched.push(line('impact.rejected', { count: counts.rejected }))
  if (counts.pending > 0) untouched.push(line('impact.pending', { count: counts.pending }))
  untouched.push(line('impact.otherCollections'), line('impact.minecraft'))
  return { affects, untouched }
}

/** Elements the integration copies into the collection (added, reappeared, replaced). */
export function integratedCount(summary: UpdateIntegrateOutput): number {
  return summary.counts.added + summary.counts.replaced + summary.counts.reappeared
}

/** D-248: the failures of the waiting plan of `version` the collection acknowledged as expected. */
export function expectedFailedOf(detail: CollectionDetail, version: string): number {
  const plan = detail.staged?.plan
  if (plan === null || plan === undefined || plan.version !== version) return 0
  return plan.entries.filter((entry) => entry.class === 'failed' && entry.expected === true).length
}

/** What a confirmed integration did, for its result; `expected`: its failures acknowledged as expected (D-248). */
export function integrationResult(result: UpdateIntegrateOutput, expected = 0): Line[] {
  const { counts } = result
  const lines: Line[] = [line('result.added', { count: counts.added + counts.reappeared })]
  lines.push(line('result.replaced', { count: counts.replaced }))
  if (result.archived.length > 0) lines.push(line('result.archived', { count: result.archived.length }))
  if (counts.removed > 0) lines.push(line('result.removed', { count: counts.removed }))
  if (counts.failed + counts.rejected + counts.pending > 0) {
    lines.push(line('result.notIntegrated', { count: counts.failed + counts.rejected + counts.pending }))
  }
  if (expected > 0) lines.push(line('result.expectedFailed', { count: Math.min(expected, counts.failed) }))
  return lines
}

/** The report of the latest integration recorded in the history of a collection, if any. */
export function latestIntegrationReport(
  detail: CollectionDetail,
): { readonly reportId: string; readonly at: string; readonly version: string } | null {
  const recent = detail.show.history.recent
  for (let index = recent.length - 1; index >= 0; index -= 1) {
    const entry = recent[index]
    if (entry === undefined || entry.operation !== 'integration' || entry.report === null) continue
    const reportId = reportIdOf(entry.report)
    if (reportId !== null) return { reportId, at: entry.at, version: entry.minecraftVersion }
  }
  return null
}

/** `REPORTS/<id>.json` → `<id>`; null for another path. */
export function reportIdOf(path: string): string | null {
  const match = /^REPORTS\/([^/]+)\.json$/.exec(path.replaceAll('\\', '/'))
  return match?.[1] ?? null
}

/** The latest finished operation of a collection, when it is one of `kinds` (latest first). */
export function latestFinished(
  operations: readonly OperationSnapshot[],
  kinds: readonly OperationSnapshot['kind'][],
): OperationSnapshot | null {
  const latest = operations.find((operation) => operation.state !== 'running') ?? null
  return latest !== null && kinds.includes(latest.kind) ? latest : null
}

/** Operations that run the game: the studio shows them live. */
export function runsTheGame(operation: OperationSnapshot): boolean {
  return operation.kind === 'preview' || operation.kind === 'regenerate' || operation.kind === 'generate'
}

// ---------------------------------------------------------------------------------------------
// The shared render cache (wave U7, D-235)

/**
 * What the preview that staged this plan took from the render cache shared across collections: the
 * `cache` of the latest game operation of the collection, finished in this window, that staged this
 * version. Null when that preview used no cache (no bucket matched), or when this window did not see it.
 */
export function previewCacheUse(
  operations: readonly OperationSnapshot[],
  collectionId: string,
  version: string,
): RenderCacheUse | null {
  return latestStaging(operations, collectionId, version)?.cache ?? null
}

/** The latest game operation of the collection finished in this window, when it staged this version. */
function latestStaging(
  operations: readonly OperationSnapshot[],
  collectionId: string,
  version: string,
): { readonly operation: OperationSnapshot; readonly cache: RenderCacheUse | null } | null {
  for (const operation of operations) {
    if (operation.collectionId !== collectionId || operation.state !== 'succeeded') continue
    if (operation.kind !== 'preview' && operation.kind !== 'regenerate' && operation.kind !== 'generate') continue
    const item = operation.result?.collections.find((entry) => entry.collectionId === collectionId)
    if (item?.version !== version) return null
    return { operation, cache: item.result?.cache ?? null }
  }
  return null
}

/** The use of the cache as the review says it; `atLeast`: the elements served and unchanged are not listed. */
export interface PlanCacheUse extends RenderCacheUse {
  readonly atLeast: boolean
}

/** A date to the second, as the plan writes its own (an operation keeps milliseconds). */
const toSecond = (iso: string): number => Math.floor(Date.parse(iso) / 1000)

/**
 * The use of the shared render cache by the plan shown (D-235). The plan on disk is the source of truth
 * (`plan.cache` of mas.update-plan 1.1 and the entries' `cached`), whoever ran the preview (this window
 * before a restart, `mas update preview`): images checked and mismatches from its `checkKeys` and
 * `mismatches`; images served from its `cached` entries, "at least" when it holds unchanged elements
 * (they are not listed), exact when the operation of this window that staged this very plan says it.
 * The window's own operation is used alone only before the plan it staged arrives (it ended after the
 * plan shown was last written). Null: no bucket matched, nothing to say.
 */
export function planCacheUse(
  plan: ShowPlan,
  operations: readonly OperationSnapshot[],
  collectionId: string,
): PlanCacheUse | null {
  const staging = latestStaging(operations, collectionId, plan.version)
  const finished = staging?.operation.finishedAt ?? null
  if (plan.cache === undefined) {
    if (staging === null || staging.cache === null || finished === null) return null
    return toSecond(finished) > toSecond(plan.updatedAt) ? { ...staging.cache, atLeast: false } : null
  }
  const checked = plan.cache.checkKeys.length
  const mismatches = plan.cache.mismatches.length
  const created = toSecond(plan.createdAt)
  const stagedIt =
    staging !== null &&
    staging.cache !== null &&
    finished !== null &&
    toSecond(staging.operation.startedAt) <= created &&
    created <= toSecond(finished)
  if (stagedIt) return { served: staging.cache?.served ?? 0, checked, mismatches, atLeast: false }
  const listed = plan.entries.filter((entry) => isCachedEntry(entry)).length
  return { served: listed, checked, mismatches, atLeast: mismatches === 0 && plan.counts.unchanged > 0 }
}

/**
 * The staged image of an entry was taken from the shared render cache (`cached` of mas.update-plan
 * 1.1). Read only when the entry carries it: a plan without the cache never has it.
 */
export function isCachedEntry(entry: object): boolean {
  return 'cached' in entry && entry.cached === true
}

/** The line that says the use of the cache; a check that found other bytes is said as a warning. */
export function cacheUseLine(
  use: RenderCacheUse & { readonly atLeast?: boolean },
): Line & { readonly warning: boolean } {
  // The plural follows the images checked; the number that differs stands apart (any number reads).
  if (use.mismatches > 0) {
    return { ...line('cache.mismatch', { count: use.checked, different: use.mismatches }), warning: true }
  }
  const key = use.atLeast === true ? 'cache.usedAtLeast' : 'cache.used'
  return { ...line(key, { count: use.served, checked: use.checked }), warning: false }
}
