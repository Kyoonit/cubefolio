// What the Reports screens decide without React: the period filter, the value a filter select
// shows, the result of a report, its summary line, the anomalies of a verification grouped by
// code, the library verification to show, and why a new one is not offered.
import {
  expectedFailureCount,
  REPORT_ALERTS,
  type LibraryReport,
  type VerificationCode,
  type VerificationFinding,
} from '@mas/contracts'
import { type OperationSnapshot, type ReportEntry, type ReportResult } from '@mas/contracts/ipc'
import { type StatusKind } from '../../components/StatusBadge.tsx'

export const PERIODS = ['any', 'day', 'week', 'month', 'year'] as const
export type Period = (typeof PERIODS)[number]

const DAY_MS = 24 * 60 * 60 * 1000

export const PERIOD_MS: Readonly<Record<Exclude<Period, 'any'>, number>> = {
  day: DAY_MS,
  week: 7 * DAY_MS,
  month: 30 * DAY_MS,
  year: 365 * DAY_MS,
}

/** The lower bound (`from`) of a period ending now; undefined for any date. */
export function periodFrom(period: Period, now: Date): string | undefined {
  return period === 'any' ? undefined : new Date(now.getTime() - PERIOD_MS[period]).toISOString()
}

/**
 * The period a `from` stands for, read back: the one whose length matches within 5 % (at most six
 * hours), or `since` for any other date (a filter set some time ago, or by another screen).
 */
export function periodOf(from: string | undefined, now: Date): Period | 'since' {
  if (from === undefined) return 'any'
  const at = Date.parse(from)
  if (Number.isNaN(at)) return 'since'
  const length = now.getTime() - at
  for (const period of ['day', 'week', 'month', 'year'] as const) {
    const expected = PERIOD_MS[period]
    if (Math.abs(length - expected) <= Math.min(expected * 0.05, 6 * 60 * 60 * 1000)) return period
  }
  return 'since'
}

/** The value a single-choice select shows for a filter that may hold several values. */
export function choiceOf<V extends string>(values: readonly V[] | undefined): V | '' | 'several' {
  if (values === undefined || values.length === 0) return ''
  if (values.length > 1) return 'several'
  return values[0] ?? ''
}

export function resultBadge(result: ReportResult): StatusKind {
  switch (result) {
    case 'ok':
      return 'ok'
    case 'failures':
      return 'error'
    case 'expected':
      return 'info'
    case 'findings':
      return 'warning'
  }
}

/** The result of a report read in full, as the list gives it for an entry. */
export function reportResult(report: LibraryReport): ReportResult {
  if (report.verification !== null && report.verification.findings.length > 0) return 'findings'
  // D-248: failures all acknowledged as expected when the report was written make their own result.
  const failed = Math.max(report.lists.failed.length, report.counts?.failed ?? 0)
  if (failed > 0) return failed > expectedFailureCount(report) ? 'failures' : 'expected'
  return 'ok'
}

export type EntrySummary =
  | {
      readonly kind: 'counts'
      readonly new: number
      readonly updated: number
      readonly removed: number
      /** The new failures (D-248: those acknowledged as expected are `expected`). */
      readonly failed: number
      readonly expected: number
    }
  | { readonly kind: 'findings'; readonly count: number }
  | { readonly kind: 'none' }

export function entrySummary(entry: ReportEntry): EntrySummary {
  if (entry.counts !== null) {
    const { new: added, updated, removed, failed } = entry.counts
    const expected = Math.min(failed, entry.expectedFailures)
    return { kind: 'counts', new: added, updated, removed, failed: failed - expected, expected }
  }
  if (entry.findings !== null) return { kind: 'findings', count: entry.findings }
  return { kind: 'none' }
}

export interface FindingGroup {
  readonly code: VerificationCode
  readonly count: number
}

/** Anomalies counted by code, largest first (then in the order of the codes found). */
export function findingGroups(findings: readonly Pick<VerificationFinding, 'code'>[]): FindingGroup[] {
  const counts = new Map<VerificationCode, number>()
  for (const finding of findings) counts.set(finding.code, (counts.get(finding.code) ?? 0) + 1)
  return [...counts.entries()].map(([code, count]) => ({ code, count })).sort((left, right) => right.count - left.count)
}

/** Alerts this version of the window translates; any other code shows the engine's message only. */
export function isKnownAlert(code: string): code is (typeof REPORT_ALERTS)[number] {
  return (REPORT_ALERTS as readonly string[]).includes(code)
}

/** The library verification to show: the one running, or else the latest one. */
export function latestVerify(
  active: readonly OperationSnapshot[],
  recent: readonly OperationSnapshot[],
): Extract<OperationSnapshot, { kind: 'verify' }> | null {
  const verifies = [...active, ...recent].filter(
    (operation): operation is Extract<OperationSnapshot, { kind: 'verify' }> =>
      operation.kind === 'verify' && operation.collectionId === null,
  )
  const running = verifies.find((operation) => operation.state === 'running')
  if (running !== undefined) return running
  return verifies.reduce<Extract<OperationSnapshot, { kind: 'verify' }> | null>(
    (latest, operation) => (latest === null || operation.startedAt > latest.startedAt ? operation : latest),
    null,
  )
}

export type VerifyBlock = 'running' | 'busy'

/** The engine verifies the library only when no operation runs on a collection nor another verification. */
export function verifyBlock(active: readonly OperationSnapshot[]): VerifyBlock | null {
  if (active.some((operation) => operation.kind === 'verify' && operation.collectionId === null)) return 'running'
  if (active.some((operation) => operation.collectionId !== null)) return 'busy'
  return null
}

export const DURATION_PARTS = ['enumerationMs', 'renderMs', 'compareMs', 'integrationMs'] as const
export type DurationPart = (typeof DURATION_PARTS)[number]

/** The parts of the duration a report measured, in order. */
export function durationParts(
  durations: LibraryReport['durations'],
): { readonly part: DurationPart; readonly ms: number }[] {
  const parts: { part: DurationPart; ms: number }[] = []
  for (const part of DURATION_PARTS) {
    const ms = durations[part]
    if (ms !== null) parts.push({ part, ms })
  }
  return parts
}

/** The lists of keys a report holds, in the order the page shows them. */
export const KEY_LISTS = ['new', 'updated', 'removed', 'accepted', 'rejected'] as const

/** Keys shown on one page of a list of a report. */
export const KEYS_PAGE_SIZE = 50

/** The counts a report gives, in the order of the tiles. */
export const COUNT_FIELDS = [
  'total',
  'rendered',
  'new',
  'updated',
  'unchangedByFingerprint',
  'unchangedByComparison',
  'removed',
  'failed',
  'accepted',
  'rejected',
] as const satisfies readonly (keyof NonNullable<LibraryReport['counts']>)[]
