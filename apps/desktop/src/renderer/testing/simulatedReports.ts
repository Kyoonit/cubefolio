// Reports of the simulated engine (REPORTS/<id>.json of each collection): their bodies, built on
// first read from the plan they describe, and the list and detail of the Reports screen, with the
// rules of the real engine (src/engine/reportCommands.ts): newest first, a result per report,
// unreadable files listed apart. Synthetic data only.
import {
  type ExpectedFailure,
  expectedFailureCount,
  expectedFailureLookup,
  FILE_FORMATS,
  type LibraryReport,
  noLongerExpected,
  type PlanEntry,
  type ReportCounts,
  type ReportKind,
  reportFormatVersion,
} from '@mas/contracts'
import {
  type IpcPayload,
  type ReportDetail,
  type ReportEntry,
  type ReportResult,
  type ReportsList,
} from '@mas/contracts/ipc'
import { SimError } from './simulatedErrors.ts'
import { type SimPlan } from './simulatedIndex.ts'
import {
  collectionDir,
  join,
  lazy,
  force,
  type Lazy,
  type SimCollection,
  type SimLibrary,
  type SimReport,
  type VerificationFindings,
} from './simulatedWorld.ts'

export const GENERATOR = { name: 'minecraft-asset-studio', version: '0.8.0' } as const

/** Counts of a report from the entries of its plan (diff/updateReport.ts). */
export function reportCountsOf(entries: readonly PlanEntry[]): ReportCounts {
  const counts: ReportCounts = {
    total: entries.length,
    rendered: 0,
    new: 0,
    updated: 0,
    unchangedByFingerprint: 0,
    unchangedByComparison: 0,
    removed: 0,
    failed: 0,
    accepted: 0,
    rejected: 0,
  }
  for (const entry of entries) {
    if (entry.toRender) counts.rendered += 1
    if (entry.class === 'unchanged' || entry.class === 'candidate') {
      if (entry.toRender) counts.unchangedByComparison += 1
      else counts.unchangedByFingerprint += 1
    } else counts[entry.class] += 1
    if (entry.decision === 'accepted') counts.accepted += 1
    if (entry.decision === 'rejected') counts.rejected += 1
  }
  return counts
}

/** D-248: `acknowledged`, the collection's expected failures when the report was written, as core writes them. */
function listsOf(entries: readonly PlanEntry[], acknowledged: readonly ExpectedFailure[]): LibraryReport['lists'] {
  const lists: LibraryReport['lists'] = { new: [], updated: [], removed: [], failed: [], accepted: [], rejected: [] }
  const lookup = expectedFailureLookup(acknowledged)
  for (const entry of entries) {
    if (entry.class === 'new') lists.new.push(entry.key)
    if (entry.class === 'updated') lists.updated.push(entry.key)
    if (entry.class === 'removed') lists.removed.push(entry.key)
    if (entry.class === 'failed') {
      const code = entry.failure?.code ?? 'render_failed'
      lists.failed.push({
        key: entry.key,
        code,
        message: entry.failure?.message ?? 'The element could not be rendered.',
        ...(lookup.get(entry.key) === code ? { expected: true as const } : {}),
      })
    }
    if (entry.decision === 'accepted') lists.accepted.push(entry.key)
    if (entry.decision === 'rejected') lists.rejected.push(entry.key)
  }
  const unused = noLongerExpected(acknowledged, entries)
  if (unused.length > 0) lists.noLongerExpected = unused
  return lists
}

export interface ReportInput {
  readonly id: string
  readonly kind: ReportKind
  readonly collection: SimCollection
  readonly from: string | null
  readonly to: string
  readonly startedAt: string
  readonly finishedAt: string
  /**
   * The plan the report describes (generation, preview, regeneration, integration, discard): its
   * entries are read now, or, for a plan still to build, as it was staged (lazyStagedPlan).
   */
  readonly plan?: SimPlan | Lazy<SimPlan>
  /** What a verification checked and found (read when the report is first read). */
  readonly verification?: () => { readonly checkedAssets: number; readonly findings: VerificationFindings }
  readonly htmlExists?: boolean
}

const WITH_COUNTS: ReadonlySet<ReportKind> = new Set(['generation', 'preview', 'integration', 'regeneration'])

/** Entries of plans as they were staged, before any decision (updates.decide changes them in place). */
const STAGED_ENTRIES = new WeakMap<SimPlan, readonly PlanEntry[]>()

/** A plan built on first use, whose report keeps the entries it had when it was made. */
export function lazyStagedPlan(make: () => SimPlan): Lazy<SimPlan> {
  return lazy(() => {
    const plan = make()
    STAGED_ENTRIES.set(plan, [...plan.entries])
    return plan
  })
}

const isLazy = (plan: SimPlan | Lazy<SimPlan>): plan is Lazy<SimPlan> => 'make' in plan

/** A report written now; its body is made when first read, from what the operation saw. */
export function makeReport(input: ReportInput): SimReport {
  const collection = {
    id: input.collection.id,
    name: input.collection.name,
    kind: input.collection.kind,
    revision: input.collection.revision,
  }
  // Decisions change in place afterwards (updates.decide): the report keeps those of its time.
  const given = input.plan
  const eager = given === undefined || isLazy(given) ? null : [...given.entries]
  const acknowledged = [...(input.collection.expectedFailures ?? [])]
  const { kind } = input
  return {
    id: input.id,
    kind,
    startedAt: input.startedAt,
    finishedAt: input.finishedAt,
    from: input.from,
    to: input.to,
    unreadable: null,
    htmlExists: input.htmlExists ?? true,
    body: lazy((): LibraryReport => {
      const plan = given === undefined ? undefined : isLazy(given) ? force(given) : given
      const entries = plan === undefined ? null : (eager ?? STAGED_ENTRIES.get(plan) ?? [...plan.entries])
      const verification = input.verification?.()
      const totalMs = Math.max(0, Date.parse(input.finishedAt) - Date.parse(input.startedAt))
      const rendering = kind === 'generation' || kind === 'preview' || kind === 'regeneration'
      const counts = entries !== null && WITH_COUNTS.has(kind) ? reportCountsOf(entries) : null
      const empty = { new: [], updated: [], removed: [], failed: [], accepted: [], rejected: [] }
      const lists = counts === null || entries === null ? empty : listsOf(entries, acknowledged)
      return {
        format: FILE_FORMATS.report.format,
        formatVersion: reportFormatVersion({ lists }),
        id: input.id,
        kind,
        collection,
        versions: { from: input.from, to: input.to },
        generator: { ...GENERATOR },
        startedAt: input.startedAt,
        finishedAt: input.finishedAt,
        durations: {
          totalMs,
          enumerationMs: rendering && kind !== 'regeneration' ? Math.round(totalMs * 0.12) : null,
          renderMs: rendering ? Math.round(totalMs * 0.7) : null,
          compareMs: rendering && kind !== 'generation' ? Math.round(totalMs * 0.1) : null,
          integrationMs: kind === 'integration' ? totalMs : null,
        },
        plan: plan === undefined ? null : `UPDATED/${plan.version}/update-plan.json`,
        journal: kind === 'integration' ? input.id : null,
        counts,
        lists,
        controlSample:
          plan === undefined || plan.mode === 'generation' || !WITH_COUNTS.has(kind)
            ? null
            : {
                percent: plan.controlSample.percent,
                seed: plan.controlSample.seed,
                sampled: plan.controlSample.keys.length,
                mismatches: [...plan.controlSample.mismatches],
              },
        alerts: plan === undefined || !WITH_COUNTS.has(kind) ? [] : plan.alerts.map((alert) => ({ ...alert })),
        verification:
          kind === 'verification'
            ? {
                checkedAssets: verification?.checkedAssets ?? 0,
                checkedFiles:
                  Math.max(0, (verification?.checkedAssets ?? 0) - (verification?.findings.length ?? 0)) + 4,
                findings: (verification?.findings ?? []).map((finding) => ({ ...finding })),
              }
            : null,
        categoryOverrides: [],
      }
    }),
  }
}

/** A REPORTS/<id>.json that cannot be read any more. */
export function unreadableReport(id: string, kind: ReportKind, at: string, to: string, message: string): SimReport {
  return { id, kind, startedAt: at, finishedAt: at, from: null, to, unreadable: message, htmlExists: false, body: null }
}

// ---------------------------------------------------------------------------------------------
// The Reports screen

function resultOf(report: LibraryReport): ReportResult {
  const failed = Math.max(report.lists.failed.length, report.counts?.failed ?? 0)
  if (failed > 0) return failed > expectedFailureCount(report) ? 'failures' : 'expected'
  if ((report.verification?.findings.length ?? 0) > 0) return 'findings'
  return 'ok'
}

function entryOf(collection: SimCollection, report: SimReport, body: LibraryReport): ReportEntry {
  return {
    collectionId: collection.id,
    collectionName: collection.name,
    reportId: report.id,
    kind: report.kind,
    startedAt: report.startedAt,
    finishedAt: report.finishedAt,
    versions: { from: report.from, to: report.to },
    result: resultOf(body),
    counts: body.counts === null ? null : { ...body.counts },
    expectedFailures: expectedFailureCount(body),
    findings: body.verification === null ? null : body.verification.findings.length,
  }
}

export function reportsListOf(library: SimLibrary, request: IpcPayload<'reports.list'>): ReportsList {
  const collections =
    request.collectionId === undefined
      ? library.collections
      : library.collections.filter((collection) => collection.id === request.collectionId)
  if (request.collectionId !== undefined && collections.length === 0) {
    throw new SimError('not-found', `No collection "${request.collectionId}" in the library.`)
  }
  const entries: ReportEntry[] = []
  const unreadable: ReportsList['unreadable'] = []
  for (const collection of collections) {
    if (collection.problem !== null) {
      unreadable.push({ collectionId: collection.id, reportId: null, message: collection.problem })
      continue
    }
    for (const report of collection.reports) {
      if (report.body === null) {
        unreadable.push({
          collectionId: collection.id,
          reportId: report.id,
          message: report.unreadable ?? 'unreadable',
        })
        continue
      }
      if (request.kinds !== undefined && !request.kinds.includes(report.kind)) continue
      if (request.from !== undefined && Date.parse(report.finishedAt) < Date.parse(request.from)) continue
      if (request.to !== undefined && Date.parse(report.finishedAt) > Date.parse(request.to)) continue
      const entry = entryOf(collection, report, force(report.body))
      if (request.results !== undefined && !request.results.includes(entry.result)) continue
      entries.push(entry)
    }
  }
  entries.sort(
    (a, b) =>
      Date.parse(b.finishedAt) - Date.parse(a.finishedAt) ||
      (a.reportId < b.reportId ? 1 : a.reportId > b.reportId ? -1 : 0),
  )
  return {
    entries: entries.slice(request.offset, request.offset + request.limit),
    total: entries.length,
    offset: request.offset,
    unreadable,
  }
}

function reportIn(collection: SimCollection, reportId: string): SimReport {
  const report = collection.reports.find((item) => item.id === reportId)
  if (report === undefined) {
    throw new SimError('not-found', `No report ${reportId} in the collection "${collection.id}".`)
  }
  return report
}

export function reportFilesOf(libraryDir: string, collection: SimCollection, reportId: string): ReportDetail['files'] {
  const report = reportIn(collection, reportId)
  const dir = join(collectionDir(libraryDir, collection.id), 'REPORTS')
  return {
    json: join(dir, `${report.id}.json`),
    html: join(dir, `${report.id}.html`),
    htmlExists: report.htmlExists,
  }
}

export function reportDetailOf(libraryDir: string, collection: SimCollection, reportId: string): ReportDetail {
  const report = reportIn(collection, reportId)
  if (report.body === null) {
    throw new SimError('invalid-manifest', report.unreadable ?? `REPORTS/${reportId}.json cannot be read.`)
  }
  return {
    collectionId: collection.id,
    report: force(report.body),
    files: reportFilesOf(libraryDir, collection, reportId),
  }
}
