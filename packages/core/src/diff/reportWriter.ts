// Reports of the operations on a collection (wave 06, section 6.12): the JSON report
// (LibraryReportSchema) and its self-contained HTML page, in English (D-134). Pure functions:
// the library writes both files, through its transaction, into REPORTS/<id>.json and .html.
// The page follows the owner's two rules (CLAUDE.md, section 7): no focus outline of any kind, and
// no frame that scrolls inside the page (lists and grids wrap, long words break).
import {
  type CollectionKind,
  expectedFailureLookup,
  type FailureRef,
  type Generator,
  type LibraryReport,
  type ReportCounts,
  type ReportKind,
  type UpdatePlan,
  type VerificationCode,
  FILE_FORMATS,
  LibraryReportSchema,
  noLongerExpected,
  reportFormatVersion,
  updatePlanPath,
} from '@mas/contracts'
import { type PlanAlert, planAlerts } from './updatePlanner.ts'

const WITH_COUNTS: ReadonlySet<ReportKind> = new Set(['generation', 'preview', 'integration', 'regeneration'])
/** The mode of the plan each kind of report describes. */
const PLAN_MODE: Partial<Record<ReportKind, UpdatePlan['mode']>> = {
  generation: 'generation',
  preview: 'update',
  regeneration: 'regeneration',
}

export interface BuildReportInput {
  readonly kind: ReportKind
  /** operationId(kind, at, version): also the name of the files. */
  readonly id: string
  readonly collection: {
    readonly id: string
    readonly name: string
    readonly kind: CollectionKind
    readonly revision: number
  }
  readonly generator: Generator
  readonly startedAt: Date
  readonly finishedAt: Date
  readonly durations?:
    | {
        readonly enumerationMs?: number | null | undefined
        readonly renderMs?: number | null | undefined
        readonly compareMs?: number | null | undefined
        readonly integrationMs?: number | null | undefined
      }
    | undefined
  /** The plan the operation worked on: required for generation, preview, integration and regeneration. */
  readonly plan?: UpdatePlan | null | undefined
  /** By default UPDATED/<version>/update-plan.json when a plan is given. */
  readonly planPath?: string | null | undefined
  readonly journal?: string | null | undefined
  /** Required without a plan; from the plan otherwise. */
  readonly versions?: { readonly from: string | null; readonly to: string } | undefined
  /** Alerts of the operation, besides those of the plan (planAlerts). */
  readonly alerts?: readonly PlanAlert[] | undefined
  /** The latest stable version, to flag a stale plan. */
  readonly latestVersion?: string | null | undefined
  /** Required for a verification. */
  readonly verification?: LibraryReport['verification'] | undefined
  readonly categoryOverrides?: LibraryReport['categoryOverrides'] | undefined
  /**
   * D-248: the failures the collection acknowledged as expected when the report is written: the plan's
   * failures they match (same key, same code) are marked `expected`, and those whose element rendered are
   * listed as no longer used (mas.report 1.1).
   */
  readonly expectedFailures?: readonly FailureRef[] | undefined
}

function iso(date: Date): string {
  if (Number.isNaN(date.getTime())) throw new RangeError('invalid date')
  return date.toISOString()
}

function milliseconds(value: number | null | undefined): number | null {
  if (value === null || value === undefined) return null
  if (!(value >= 0)) throw new RangeError(`not a duration: ${value}`)
  return Math.round(value)
}

/** Counts by class of a rendered plan (no candidate left). */
export function reportCounts(plan: UpdatePlan): ReportCounts {
  const counts: ReportCounts = {
    total: 0,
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
  for (const entry of plan.entries) {
    if (entry.class === 'candidate') {
      throw new RangeError(`${entry.key} is still a candidate: a report describes a rendered plan`)
    }
    if (entry.toRender) counts.rendered += 1
    if (entry.class === 'unchanged') {
      if (entry.toRender) counts.unchangedByComparison += 1
      else counts.unchangedByFingerprint += 1
    } else {
      counts[entry.class] += 1
    }
    if (entry.decision === 'accepted') counts.accepted += 1
    if (entry.decision === 'rejected') counts.rejected += 1
    counts.total += 1
  }
  return counts
}

function planLists(plan: UpdatePlan | null, expected: readonly FailureRef[]): LibraryReport['lists'] {
  const lists: LibraryReport['lists'] = { new: [], updated: [], removed: [], failed: [], accepted: [], rejected: [] }
  const lookup = expectedFailureLookup(expected)
  for (const entry of plan?.entries ?? []) {
    if (entry.class === 'new' || entry.class === 'updated' || entry.class === 'removed')
      lists[entry.class].push(entry.key)
    if (entry.class === 'failed' && entry.failure !== null) {
      const acknowledged = lookup.get(entry.key) === entry.failure.code
      lists.failed.push({ key: entry.key, ...entry.failure, ...(acknowledged ? { expected: true as const } : {}) })
    }
    if (entry.decision === 'accepted') lists.accepted.push(entry.key)
    if (entry.decision === 'rejected') lists.rejected.push(entry.key)
  }
  const unused = plan === null ? [] : noLongerExpected(expected, plan.entries)
  if (unused.length > 0) lists.noLongerExpected = unused
  return lists
}

/**
 * The report of one operation, checked against LibraryReportSchema. Generation, preview,
 * integration and regeneration describe a rendered plan (counts, lists, control sample, and the
 * alerts of planAlerts); a discard lists what its plan had staged; a verification gives its
 * findings; a category correction lists the corrections. A plan of the wrong mode, a missing plan,
 * verification or versions throw a RangeError.
 */
export function buildReport(input: BuildReportInput): LibraryReport {
  const plan = input.plan ?? null
  const kind = input.kind
  if (WITH_COUNTS.has(kind) && plan === null) throw new RangeError(`a ${kind} report describes a plan`)
  const mode = PLAN_MODE[kind]
  if (plan !== null && mode !== undefined && plan.mode !== mode) {
    throw new RangeError(`a ${kind} report describes a plan of mode ${mode}, not ${plan.mode}`)
  }
  if (plan !== null && plan.collection.id !== input.collection.id) {
    throw new RangeError(`the plan is the one of ${plan.collection.id}, not of ${input.collection.id}`)
  }
  if ((kind === 'verification') !== (input.verification !== undefined && input.verification !== null)) {
    throw new RangeError('the findings are given for a verification report only')
  }
  const versions = plan !== null ? { from: plan.fromVersion, to: plan.toVersion } : input.versions
  if (versions === undefined) throw new RangeError(`a ${kind} report without a plan needs its versions`)
  const withCounts = WITH_COUNTS.has(kind) && plan !== null
  const alerts: PlanAlert[] = []
  const seen = new Set<string>()
  for (const alert of [
    ...(input.alerts ?? []),
    ...(plan === null ? [] : planAlerts(plan, { latestVersion: input.latestVersion })),
  ]) {
    const id = `${alert.code}\n${alert.message}`
    if (seen.has(id)) continue
    seen.add(id)
    alerts.push({ code: alert.code, message: alert.message })
  }
  const durations = input.durations ?? {}
  const lists = planLists(plan, input.expectedFailures ?? [])
  const report: LibraryReport = {
    format: FILE_FORMATS.report.format,
    formatVersion: reportFormatVersion({ lists }),
    id: input.id,
    kind,
    collection: {
      id: input.collection.id,
      name: input.collection.name,
      kind: input.collection.kind,
      revision: input.collection.revision,
    },
    versions: { from: versions.from, to: versions.to },
    generator: { name: input.generator.name, version: input.generator.version },
    startedAt: iso(input.startedAt),
    finishedAt: iso(input.finishedAt),
    durations: {
      totalMs: Math.max(0, Math.round(input.finishedAt.getTime() - input.startedAt.getTime())),
      enumerationMs: milliseconds(durations.enumerationMs),
      renderMs: milliseconds(durations.renderMs),
      compareMs: milliseconds(durations.compareMs),
      integrationMs: milliseconds(durations.integrationMs),
    },
    plan: input.planPath !== undefined ? input.planPath : plan === null ? null : updatePlanPath(plan.toVersion),
    journal: input.journal ?? null,
    counts: withCounts ? reportCounts(plan) : null,
    lists,
    controlSample: withCounts
      ? {
          percent: plan.controlSample.percent,
          seed: plan.controlSample.seed,
          sampled: plan.controlSample.keys.length,
          mismatches: [...plan.controlSample.mismatches],
        }
      : null,
    alerts,
    verification: input.verification ?? null,
    categoryOverrides: [...(input.categoryOverrides ?? [])],
  }
  return LibraryReportSchema.parse(report)
}

// ---- The HTML page -----------------------------------------------------------------------------

/** English only (D-134): the option stays so that callers can keep passing a language. */
export const REPORT_LANGUAGES = ['en'] as const
export type ReportLanguage = (typeof REPORT_LANGUAGES)[number]

type ListName = 'new' | 'updated' | 'removed' | 'accepted' | 'rejected'
type DurationName = keyof LibraryReport['durations']

/** Every text of the page: nothing is written anywhere else. */
export interface ReportTexts {
  readonly htmlLang: string
  readonly locale: string
  readonly kinds: Readonly<Record<ReportKind, string>>
  readonly collectionKinds: Readonly<Record<CollectionKind, string>>
  readonly facts: {
    readonly collection: string
    readonly collectionKind: string
    readonly revision: string
    readonly versions: string
    readonly started: string
    readonly finished: string
    readonly report: string
    readonly plan: string
    readonly journal: string
    readonly generator: string
  }
  readonly sections: {
    readonly alerts: string
    readonly counts: string
    readonly durations: string
    readonly controlSample: string
    readonly failed: string
    /** D-248: the failures acknowledged as expected, after the new ones. */
    readonly expected: string
    readonly noLongerExpected: string
    readonly verification: string
    readonly overrides: string
  } & Readonly<Record<ListName, string>>
  /** D-248: the tile of the expected failures, and what the two lists of expected failures mean. */
  readonly expected: { readonly tile: string; readonly note: string; readonly noLongerNote: string }
  readonly counts: Readonly<Record<keyof ReportCounts, string>>
  readonly durations: Readonly<Record<DurationName, string>>
  readonly controlSample: {
    readonly share: string
    readonly seed: string
    readonly sampled: string
    readonly mismatches: string
    readonly noMismatch: string
  }
  readonly verification: {
    readonly checkedAssets: string
    readonly checkedFiles: string
    readonly noFinding: string
    readonly suggestion: string
  }
  readonly verificationCodes: Readonly<Record<VerificationCode, string>>
  /** Titles of the known alert codes; another code is shown as it is. */
  readonly alertTitles: Readonly<Record<string, string>>
  readonly noPrevious: string
  readonly none: string
  readonly keys: (count: number, n: (value: number) => string) => string
  readonly summary: (report: LibraryReport, n: (value: number) => string) => string
  readonly footer: (id: string, generator: string) => string
}

const plural = (count: number, one: string, other: string) => (count === 1 ? one : other)
const NBSP = ' '

function quantities(report: LibraryReport) {
  const counts = report.counts
  return {
    new: counts?.new ?? report.lists.new.length,
    updated: counts?.updated ?? report.lists.updated.length,
    unchanged: (counts?.unchangedByFingerprint ?? 0) + (counts?.unchangedByComparison ?? 0),
    removed: counts?.removed ?? report.lists.removed.length,
    failed: counts?.failed ?? report.lists.failed.length,
    expected: report.lists.failed.filter((failure) => failure.expected === true).length,
    accepted: counts?.accepted ?? report.lists.accepted.length,
    rejected: counts?.rejected ?? report.lists.rejected.length,
    findings: report.verification?.findings.length ?? 0,
    checkedAssets: report.verification?.checkedAssets ?? 0,
    checkedFiles: report.verification?.checkedFiles ?? 0,
    overrides: report.categoryOverrides.length,
  }
}

/** D-248: the new failures, then the expected ones when there are any. */
function failedText(q: { readonly failed: number; readonly expected: number }, n: (value: number) => string): string {
  const fresh = `${n(q.failed - q.expected)} failed`
  return q.expected === 0
    ? fresh
    : `${fresh}, ${n(q.expected)} expected ${plural(q.expected, 'failure', 'failures')} (acknowledged)`
}

const ENGLISH: ReportTexts = {
  htmlLang: 'en',
  locale: 'en-GB',
  kinds: {
    generation: 'First generation',
    preview: 'Update preview',
    integration: 'Integration',
    verification: 'Verification',
    regeneration: 'Regeneration',
    'category-override': 'Category corrections',
    discard: 'Staging area discarded',
  },
  collectionKinds: { current: 'current', historical: 'historical', snapshot: 'snapshot', custom: 'custom' },
  facts: {
    collection: 'Collection',
    collectionKind: 'Kind',
    revision: 'Revision',
    versions: 'Versions',
    started: 'Started',
    finished: 'Finished',
    report: 'Report',
    plan: 'Plan',
    journal: 'Journal',
    generator: 'Generator',
  },
  sections: {
    alerts: 'Alerts',
    counts: 'Counts',
    durations: 'Durations',
    controlSample: 'Control sample',
    new: 'New',
    updated: 'Updated',
    removed: 'Removed',
    accepted: 'Accepted',
    rejected: 'Rejected',
    failed: 'Failed renders',
    expected: 'Expected failures, acknowledged',
    noLongerExpected: 'No longer expected',
    verification: 'Verification',
    overrides: 'Category corrections',
  },
  counts: {
    total: 'Total',
    rendered: 'Rendered',
    new: 'New',
    updated: 'Updated',
    unchangedByFingerprint: 'Unchanged (fingerprint)',
    unchangedByComparison: 'Unchanged (pixels)',
    removed: 'Removed',
    failed: 'Failed',
    accepted: 'Accepted',
    rejected: 'Rejected',
  },
  durations: {
    totalMs: 'Total',
    enumerationMs: 'Enumeration',
    renderMs: 'Render',
    compareMs: 'Comparison',
    integrationMs: 'Integration',
  },
  controlSample: {
    share: 'Share',
    seed: 'Seed',
    sampled: 'Drawn',
    mismatches: 'Mismatches',
    noMismatch: 'Every drawn element matched its image in place.',
  },
  verification: {
    checkedAssets: 'Elements checked',
    checkedFiles: 'Files checked',
    noFinding: 'No anomaly found.',
    suggestion: 'Suggestion',
  },
  verificationCodes: {
    'missing-file': 'File of the index missing',
    'unreadable-png': 'Unreadable PNG',
    'hash-mismatch': 'Different fingerprint',
    'dimension-mismatch': 'Dimensions differ from the index',
    'orphan-image': 'Image without an index entry',
    'duplicate-key': 'Key listed twice',
    'duplicate-path': 'Path listed twice',
    'inconsistent-entry': 'Inconsistent entry',
    'open-journal': 'Journal not closed',
    'resolution-mismatch': 'Resolution differs from the profile',
  },
  alertTitles: {
    'control-sample-mismatch': 'Control sample mismatch',
    uncategorized: 'Uncategorized elements',
    'stale-staging': 'Stale staging area',
    'settings-changed': 'Render settings changed',
    'agent-revision-changed': 'Agent changed',
  },
  expected: {
    tile: 'Expected failures',
    note:
      'This collection acknowledged these failures as expected, each for its code: they failed again with the same ' +
      'code. They are still failures: no image was made for them.',
    noLongerNote:
      'These elements rendered: their acknowledgement as an expected failure is no longer used. It stays until it ' +
      'is taken back.',
  },
  noPrevious: 'none (first generation)',
  none: 'none',
  keys: (count, n) => `${n(count)} ${plural(count, 'key', 'keys')}`,
  summary: (report, n) => {
    const q = quantities(report)
    const name = `“${report.collection.name}”`
    const { from, to } = report.versions
    switch (report.kind) {
      case 'generation':
        return `First generation of ${name} in ${to}: ${n(q.new)} new, ${failedText(q, n)}.`
      case 'preview':
        return (
          `Update preview of ${name} from ${from ?? '—'} to ${to}: ${n(q.new)} new, ${n(q.updated)} updated, ` +
          `${n(q.unchanged)} unchanged, ${n(q.removed)} removed, ${failedText(q, n)}.`
        )
      case 'integration':
        return (
          `Integration into ${name}, ${from === null ? to : `${from} → ${to}`}: ${n(q.accepted)} accepted, ` +
          `${n(q.rejected)} rejected, ${n(q.removed)} marked removed.`
        )
      case 'regeneration':
        return `Regeneration of ${name} in ${to}: ${n(q.updated)} updated, ${n(q.unchanged)} unchanged, ${failedText(q, n)}.`
      case 'verification':
        return (
          `Verification of ${name} (${to}): ${n(q.findings)} ${plural(q.findings, 'finding', 'findings')} on ` +
          `${n(q.checkedAssets)} ${plural(q.checkedAssets, 'element', 'elements')} and ${n(q.checkedFiles)} ` +
          `${plural(q.checkedFiles, 'file', 'files')}.`
        )
      case 'category-override':
        return `${n(q.overrides)} category ${plural(q.overrides, 'correction', 'corrections')} applied to ${name}.`
      case 'discard':
        return `Staging area of ${to} discarded for ${name}: LIBRARY/ was not touched.`
    }
  },
  footer: (id, generator) => `Report ${id}, written by ${generator}.`,
}

/** The texts of the page, by language. */
export const REPORT_TEXTS: Readonly<Record<ReportLanguage, ReportTexts>> = { en: ENGLISH }

/** Lists of more keys than this start folded (a native disclosure, no script). */
export const OPEN_LIST_LIMIT = 100

/**
 * Styles of the page, inline. No outline at focus, no indicator in its place, nothing that scrolls
 * but the page itself: grids and lists wrap, long keys and messages break anywhere.
 */
export const REPORT_STYLE = `
:root {
  color-scheme: light dark;
  --bg: #f4f4f1; --fg: #1c1c1a; --muted: #5b5b56; --card: #ffffff; --line: #d6d6d0;
  --bad: #a3201a; --warn: #845400; --good: #1f6b35;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #151514; --fg: #ebebe8; --muted: #a6a6a0; --card: #222220; --line: #3b3b38;
    --bad: #ff8b80; --warn: #ffc966; --good: #8fd6a0;
  }
}
html { -webkit-tap-highlight-color: transparent; -webkit-text-size-adjust: 100%; text-size-adjust: 100%; }
:focus, :focus-visible { outline: none; }
*, *::before, *::after { box-sizing: border-box; }
body {
  margin: 0; padding: 1rem; background: var(--bg); color: var(--fg);
  font: 0.875rem/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; overflow-wrap: anywhere;
}
main { max-width: 72rem; margin: 0 auto; min-width: 0; }
h1 { font-size: 1.3rem; line-height: 1.25; margin: 0 0 0.5rem; }
h2 { font-size: 1.05rem; margin: 1.5rem 0 0.5rem; }
p { margin: 0 0 0.5rem; }
code { font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; font-size: 0.95em; overflow-wrap: anywhere; word-break: break-word; }
.eyebrow { margin: 0 0 0.25rem; color: var(--muted); font-size: 0.8em; }
.muted { color: var(--muted); }
.facts { display: grid; gap: 0.375rem 1rem; margin: 0.75rem 0 0; grid-template-columns: repeat(auto-fill, minmax(min(13rem, 100%), 1fr)); }
.facts div { min-width: 0; }
.facts dt { color: var(--muted); font-size: 0.8em; }
.facts dd { margin: 0; min-width: 0; }
.tiles { display: grid; gap: 0.5rem; list-style: none; margin: 0; padding: 0; grid-template-columns: repeat(auto-fill, minmax(min(8rem, 100%), 1fr)); }
.tile, .card { min-width: 0; background: var(--card); border: 1px solid var(--line); border-radius: 6px; padding: 0.5rem; }
.tile .number { display: block; font-size: 1.25rem; font-weight: 600; line-height: 1.2; }
.tile .label { display: block; color: var(--muted); font-size: 0.8em; }
.tile.bad .number { color: var(--bad); }
.tile.good .number { color: var(--good); }
.cards { display: grid; gap: 0.5rem; list-style: none; margin: 0; padding: 0; }
.card.bad { border-color: var(--bad); }
.card.warn { border-color: var(--warn); }
.card .title { margin: 0 0 0.25rem; font-weight: 600; }
.card.bad .title { color: var(--bad); }
.card.warn .title { color: var(--warn); }
.card p:last-child { margin-bottom: 0; }
.keys { display: flex; flex-wrap: wrap; gap: 0.25rem 0.875rem; list-style: none; margin: 0.5rem 0 0; padding: 0; }
.keys li { min-width: 0; max-width: 100%; }
summary { cursor: pointer; font-weight: 600; }
footer { margin: 2rem 0 0; color: var(--muted); font-size: 0.8em; }
`

const ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

/** Text made safe for HTML content and attribute values. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ESCAPES[char] ?? char)
}

function formatters(texts: ReportTexts) {
  const integer = new Intl.NumberFormat(texts.locale, { maximumFractionDigits: 0 })
  const decimal = new Intl.NumberFormat(texts.locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
  const share = new Intl.NumberFormat(texts.locale, { maximumFractionDigits: 3 })
  const date = new Intl.DateTimeFormat(texts.locale, { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'UTC' })
  return {
    n: (value: number) => integer.format(value),
    percent: (value: number) => `${share.format(value)}%`,
    date: (text: string) => `${date.format(new Date(text))} UTC`,
    duration: (ms: number) => {
      if (ms < 1000) return `${integer.format(ms)}${NBSP}ms`
      if (ms < 60_000) return `${decimal.format(ms / 1000)}${NBSP}s`
      const seconds = Math.round(ms / 1000)
      if (seconds < 3600)
        return `${Math.floor(seconds / 60)}${NBSP}min ${String(seconds % 60).padStart(2, '0')}${NBSP}s`
      const minutes = Math.round(seconds / 60)
      return `${Math.floor(minutes / 60)}${NBSP}h ${String(minutes % 60).padStart(2, '0')}${NBSP}min`
    },
  }
}

function fact(label: string, valueHtml: string): string {
  return `<div><dt>${escapeHtml(label)}</dt><dd>${valueHtml}</dd></div>`
}

function keyList(keys: readonly string[], texts: ReportTexts, n: (value: number) => string): string {
  const items = keys.map((key) => `<li><code>${escapeHtml(key)}</code></li>`).join('')
  const open = keys.length <= OPEN_LIST_LIMIT ? ' open' : ''
  return `<details${open}><summary>${escapeHtml(texts.keys(keys.length, n))}</summary><ul class="keys">${items}</ul></details>`
}

/**
 * The self-contained page of a report: inline styles, no script, no external resource, in English
 * (D-134). Summary, facts and versions, alerts, counts by class, durations, control
 * sample, lists of keys, failures with their causes, verification findings, category corrections.
 * The report is checked against LibraryReportSchema first.
 */
export function renderReportHtml(
  report: LibraryReport,
  options: { readonly language?: ReportLanguage | undefined } = {},
): string {
  const checked = LibraryReportSchema.parse(report)
  const language = options.language ?? 'en'
  const texts = REPORT_TEXTS[language]
  if (texts === undefined) throw new RangeError(`no texts for the language ${String(language)}`)
  const f = formatters(texts)
  const t = (text: string) => escapeHtml(text)
  const kind = texts.kinds[checked.kind]
  const generator = `${checked.generator.name} ${checked.generator.version}`
  const parts: string[] = []

  parts.push(
    '<header>',
    `<p class="eyebrow">${t(`${checked.generator.name} · ${kind}`)}</p>`,
    `<h1>${t(checked.collection.name)}</h1>`,
    `<p class="summary">${t(texts.summary(checked, f.n))}</p>`,
  )
  const versions = `${checked.versions.from ?? texts.noPrevious} → ${checked.versions.to}`
  const facts = [
    fact(texts.facts.collection, `<code>${t(checked.collection.id)}</code>`),
    fact(texts.facts.collectionKind, t(texts.collectionKinds[checked.collection.kind])),
    fact(texts.facts.revision, t(f.n(checked.collection.revision))),
    fact(texts.facts.versions, t(versions)),
    fact(texts.facts.started, `<time datetime="${t(checked.startedAt)}">${t(f.date(checked.startedAt))}</time>`),
    fact(texts.facts.finished, `<time datetime="${t(checked.finishedAt)}">${t(f.date(checked.finishedAt))}</time>`),
    fact(texts.facts.report, `<code>${t(checked.id)}</code>`),
  ]
  if (checked.plan !== null) facts.push(fact(texts.facts.plan, `<code>${t(checked.plan)}</code>`))
  if (checked.journal !== null) facts.push(fact(texts.facts.journal, `<code>${t(checked.journal)}</code>`))
  facts.push(fact(texts.facts.generator, t(generator)))
  parts.push(`<dl class="facts">${facts.join('')}</dl>`, '</header>')

  if (checked.alerts.length > 0) {
    const cards = checked.alerts.map(
      (alert) =>
        `<li class="card warn"><p class="title">${t(texts.alertTitles[alert.code] ?? alert.code)}</p>` +
        `<p>${t(alert.message)}</p></li>`,
    )
    parts.push(
      `<section id="alerts"><h2>${t(texts.sections.alerts)}</h2><ul class="cards">${cards.join('')}</ul></section>`,
    )
  }

  const counts = checked.counts
  if (counts !== null) {
    const names = Object.keys(texts.counts) as (keyof ReportCounts)[]
    // D-248: the Failed tile counts the new failures; the expected ones have their own tile next to it.
    const expected = quantities(checked).expected
    const tiles = names.flatMap((name) => {
      const value = name === 'failed' ? counts.failed - expected : counts[name]
      const tone = name === 'failed' && value > 0 ? ' bad' : ''
      const tile =
        `<li class="tile${tone}"><span class="number">${t(f.n(value))}</span>` +
        `<span class="label">${t(texts.counts[name])}</span></li>`
      if (name !== 'failed' || expected === 0) return [tile]
      return [
        tile,
        `<li class="tile"><span class="number">${t(f.n(expected))}</span>` +
          `<span class="label">${t(texts.expected.tile)}</span></li>`,
      ]
    })
    parts.push(
      `<section id="counts"><h2>${t(texts.sections.counts)}</h2><ul class="tiles">${tiles.join('')}</ul></section>`,
    )
  }

  const durations = (Object.keys(texts.durations) as DurationName[])
    .filter((name) => checked.durations[name] !== null)
    .map((name) => fact(texts.durations[name], t(f.duration(checked.durations[name] ?? 0))))
  parts.push(
    `<section id="durations"><h2>${t(texts.sections.durations)}</h2><dl class="facts">${durations.join('')}</dl></section>`,
  )

  const sample = checked.controlSample
  if (sample !== null) {
    const sampleFacts = [
      fact(texts.controlSample.share, t(f.percent(sample.percent))),
      fact(texts.controlSample.seed, `<code>${t(sample.seed)}</code>`),
      fact(texts.controlSample.sampled, t(f.n(sample.sampled))),
      fact(texts.controlSample.mismatches, t(f.n(sample.mismatches.length))),
    ]
    const detail =
      sample.mismatches.length > 0
        ? keyList(sample.mismatches, texts, f.n)
        : sample.sampled > 0
          ? `<p class="muted">${t(texts.controlSample.noMismatch)}</p>`
          : ''
    parts.push(
      `<section id="control-sample"><h2>${t(texts.sections.controlSample)}</h2>` +
        `<dl class="facts">${sampleFacts.join('')}</dl>${detail}</section>`,
    )
  }

  for (const name of ['new', 'updated', 'removed', 'accepted', 'rejected'] as const) {
    const keys = checked.lists[name]
    if (keys.length === 0) continue
    parts.push(
      `<section id="list-${name}"><h2>${t(`${texts.sections[name]} (${f.n(keys.length)})`)}</h2>` +
        `${keyList(keys, texts, f.n)}</section>`,
    )
  }

  // D-248: the new failures first, as before; then the expected ones, quieter, never left out (I-8).
  const fresh = checked.lists.failed.filter((failure) => failure.expected !== true)
  const acknowledged = checked.lists.failed.filter((failure) => failure.expected === true)
  const failureCards = (failures: typeof fresh, tone: string) =>
    failures.map(
      (failure) =>
        `<li class="card${tone}"><p class="title"><code>${t(failure.key)}</code></p>` +
        `<p><code>${t(failure.code)}</code> ${t(failure.message)}</p></li>`,
    )
  if (fresh.length > 0) {
    parts.push(
      `<section id="failed"><h2>${t(`${texts.sections.failed} (${f.n(fresh.length)})`)}</h2>` +
        `<ul class="cards">${failureCards(fresh, ' bad').join('')}</ul></section>`,
    )
  }
  if (acknowledged.length > 0) {
    parts.push(
      `<section id="expected-failures"><h2>${t(`${texts.sections.expected} (${f.n(acknowledged.length)})`)}</h2>` +
        `<p class="muted">${t(texts.expected.note)}</p>` +
        `<ul class="cards">${failureCards(acknowledged, '').join('')}</ul></section>`,
    )
  }
  const unused = checked.lists.noLongerExpected ?? []
  if (unused.length > 0) {
    parts.push(
      `<section id="no-longer-expected"><h2>${t(`${texts.sections.noLongerExpected} (${f.n(unused.length)})`)}</h2>` +
        `<p class="muted">${t(texts.expected.noLongerNote)}</p>${keyList(unused, texts, f.n)}</section>`,
    )
  }

  const verification = checked.verification
  if (verification !== null) {
    const verificationFacts = [
      fact(texts.verification.checkedAssets, t(f.n(verification.checkedAssets))),
      fact(texts.verification.checkedFiles, t(f.n(verification.checkedFiles))),
    ]
    const cards = verification.findings.map((finding) => {
      const where = [finding.key, finding.path].filter((value): value is string => value !== null)
      const located = where.length > 0 ? `<p>${where.map((value) => `<code>${t(value)}</code>`).join(' · ')}</p>` : ''
      const suggestion =
        finding.suggestion === null
          ? ''
          : `<p><span class="muted">${t(texts.verification.suggestion)}</span> ${t(finding.suggestion)}</p>`
      return (
        `<li class="card bad"><p class="title">${t(texts.verificationCodes[finding.code])}</p>` +
        `${located}<p>${t(finding.message)}</p>${suggestion}</li>`
      )
    })
    const findings =
      cards.length > 0 ? `<ul class="cards">${cards.join('')}</ul>` : `<p>${t(texts.verification.noFinding)}</p>`
    parts.push(
      `<section id="verification"><h2>${t(texts.sections.verification)}</h2>` +
        `<dl class="facts">${verificationFacts.join('')}</dl>${findings}</section>`,
    )
  }

  if (checked.categoryOverrides.length > 0) {
    const cards = checked.categoryOverrides.map(
      (override) =>
        `<li class="card"><p class="title"><code>${t(override.key)}</code></p>` +
        `<p>${t(`${override.from} → ${override.to}`)} · <time datetime="${t(override.at)}">${t(f.date(override.at))}</time></p>` +
        (override.note === null ? '' : `<p class="muted">${t(override.note)}</p>`) +
        '</li>',
    )
    parts.push(
      `<section id="overrides"><h2>${t(`${texts.sections.overrides} (${f.n(cards.length)})`)}</h2>` +
        `<ul class="cards">${cards.join('')}</ul></section>`,
    )
  }

  parts.push(`<footer>${t(texts.footer(checked.id, generator))}</footer>`)
  return (
    `<!doctype html>\n<html lang="${t(texts.htmlLang)}">\n<head>\n<meta charset="utf-8">\n` +
    '<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
    '<meta name="color-scheme" content="light dark">\n' +
    `<meta name="generator" content="${t(generator)}">\n` +
    `<title>${t(`${kind} — ${checked.collection.name}`)}</title>\n<style>${REPORT_STYLE}</style>\n</head>\n` +
    `<body>\n<main>\n${parts.join('\n')}\n</main>\n</body>\n</html>\n`
  )
}
