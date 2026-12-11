// Reports of the library (wave 08): the list of every REPORTS/<id>.json of every collection, newest
// first, filtered and by pages; one report; where its files are. Read only: the library is opened
// without recovering its journals. A report that cannot be read (damaged JSON, another format,
// named for another collection) is listed apart, with the reason, and never hides the others. The
// entries are kept by file (path, size, time of change), so a new filter reads only what changed.
import { readdir, readFile, stat } from 'node:fs/promises'
import {
  expectedFailureCount,
  LibraryReportSchema,
  OperationIdSchema,
  REPORTS_DIR,
  reportPaths,
  type LibraryReport,
} from '@mas/contracts'
import type { ReportEntry, ReportResult, ReportsList } from '@mas/contracts/ipc'
import { safeJoin, type CollectionSummary } from '@mas/core'
import type { CommandHandlers, EngineContext } from './context.ts'
import { EngineError } from './errors.ts'
import { collectionDir, openReadyLibrary, summaryOf } from './libraryAccess.ts'

type Unreadable = ReportsList['unreadable'][number]

interface CachedEntry {
  readonly size: number
  readonly mtimeMs: number
  readonly entry: ReportEntry | null
  readonly problem: string | null
}

/** Entries already read, by absolute file; at most CACHE_MAX, the oldest dropped first. */
const CACHE_MAX = 10_000
const caches = new WeakMap<EngineContext, Map<string, CachedEntry>>()

function cacheOf(ctx: EngineContext): Map<string, CachedEntry> {
  let cache = caches.get(ctx)
  if (cache === undefined) {
    cache = new Map()
    caches.set(ctx, cache)
  }
  return cache
}

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error))

function isMissing(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code
  return code === 'ENOENT' || code === 'ENOTDIR'
}

/**
 * `failures` when elements failed, `expected` when every failure was acknowledged as expected when the
 * report was written (D-248), `findings` when a verification found anomalies, `ok` otherwise.
 */
export function reportResult(report: LibraryReport): ReportResult {
  const failed = Math.max(report.lists.failed.length, report.counts?.failed ?? 0)
  if (failed > 0) return failed > expectedFailureCount(report) ? 'failures' : 'expected'
  if ((report.verification?.findings.length ?? 0) > 0) return 'findings'
  return 'ok'
}

export function reportEntry(summary: CollectionSummary, report: LibraryReport): ReportEntry {
  return {
    collectionId: summary.id,
    collectionName: summary.name ?? report.collection.name,
    reportId: report.id,
    kind: report.kind,
    startedAt: report.startedAt,
    finishedAt: report.finishedAt,
    versions: { from: report.versions.from, to: report.versions.to },
    result: reportResult(report),
    counts: report.counts,
    expectedFailures: expectedFailureCount(report),
    findings: report.verification === null ? null : report.verification.findings.length,
  }
}

/** The report REPORTS/<reportId>.json of a collection, checked; why it cannot be used otherwise. */
async function parseReport(file: string, summary: CollectionSummary, reportId: string): Promise<LibraryReport> {
  let json: unknown
  try {
    json = JSON.parse(await readFile(file, 'utf8'))
  } catch (error) {
    if (isMissing(error)) throw error
    throw new EngineError('invalid-manifest', `${REPORTS_DIR}/${reportId}.json cannot be read: ${describe(error)}`)
  }
  const parsed = LibraryReportSchema.safeParse(json)
  if (!parsed.success) {
    throw new EngineError(
      'invalid-manifest',
      `${REPORTS_DIR}/${reportId}.json is not a report of this version: ${parsed.error.issues[0]?.message ?? 'invalid'}`,
    )
  }
  if (parsed.data.id !== reportId || parsed.data.collection.id !== summary.id) {
    throw new EngineError(
      'invalid-manifest',
      `${REPORTS_DIR}/${reportId}.json is the report ${parsed.data.id} of "${parsed.data.collection.id}"`,
    )
  }
  return parsed.data
}

/** Every report of one collection, from the cache when its file did not change. */
async function collectionEntries(
  ctx: EngineContext,
  root: string,
  summary: CollectionSummary,
): Promise<{ entries: ReportEntry[]; unreadable: Unreadable[] }> {
  const entries: ReportEntry[] = []
  const unreadable: Unreadable[] = []
  let folder: string
  let names: string[]
  try {
    folder = safeJoin(collectionDir(root, summary), REPORTS_DIR)
    names = await readdir(folder)
  } catch (error) {
    if (!isMissing(error)) unreadable.push({ collectionId: summary.id, reportId: null, message: describe(error) })
    return { entries, unreadable }
  }
  const cache = cacheOf(ctx)
  for (const name of names.filter((item) => item.endsWith('.json')).sort()) {
    const reportId = name.slice(0, -'.json'.length)
    if (!OperationIdSchema.safeParse(reportId).success) {
      unreadable.push({
        collectionId: summary.id,
        reportId: null,
        message: `${REPORTS_DIR}/${name}: not a report name`,
      })
      continue
    }
    const file = safeJoin(folder, name)
    let info
    try {
      info = await stat(file)
    } catch (error) {
      if (!isMissing(error)) unreadable.push({ collectionId: summary.id, reportId, message: describe(error) })
      continue
    }
    if (!info.isFile()) continue
    let cached = cache.get(file)
    if (cached === undefined || cached.size !== info.size || cached.mtimeMs !== info.mtimeMs) {
      try {
        const report = await parseReport(file, summary, reportId)
        cached = { size: info.size, mtimeMs: info.mtimeMs, entry: reportEntry(summary, report), problem: null }
      } catch (error) {
        if (isMissing(error)) continue
        cached = { size: info.size, mtimeMs: info.mtimeMs, entry: null, problem: describe(error) }
      }
      cache.delete(file)
      cache.set(file, cached)
      if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value ?? file)
    }
    if (cached.entry !== null) {
      // The name of the collection may have changed since the report was read.
      entries.push({ ...cached.entry, collectionName: summary.name ?? cached.entry.collectionName })
    } else {
      unreadable.push({ collectionId: summary.id, reportId, message: cached.problem ?? 'unreadable' })
    }
  }
  return { entries, unreadable }
}

/** Newest finish first; the report id breaks ties, newest first too. */
function newestFirst(a: ReportEntry, b: ReportEntry): number {
  const byTime = Date.parse(b.finishedAt) - Date.parse(a.finishedAt)
  if (byTime !== 0) return byTime
  if (a.reportId !== b.reportId) return a.reportId < b.reportId ? 1 : -1
  return a.collectionId < b.collectionId ? -1 : a.collectionId > b.collectionId ? 1 : 0
}

function reportFiles(dir: string, reportId: string): { json: string; html: string } {
  const relative = reportPaths(reportId)
  return { json: safeJoin(dir, ...relative.json.split('/')), html: safeJoin(dir, ...relative.html.split('/')) }
}

async function isFile(file: string): Promise<boolean> {
  return stat(file).then(
    (info) => info.isFile(),
    () => false,
  )
}

export const reportCommands = {
  'reports.list': async (ctx, request) => {
    const { root, listing } = await openReadyLibrary(ctx, { recover: false })
    const summaries =
      request.collectionId === undefined ? listing.collections : [summaryOf(listing, request.collectionId)]
    const kinds = request.kinds === undefined ? null : new Set<string>(request.kinds)
    const results = request.results === undefined ? null : new Set<string>(request.results)
    const from = request.from === undefined ? null : Date.parse(request.from)
    const to = request.to === undefined ? null : Date.parse(request.to)
    const entries: ReportEntry[] = []
    const unreadable: Unreadable[] = []
    for (const summary of summaries) {
      const found = await collectionEntries(ctx, root, summary)
      entries.push(...found.entries)
      unreadable.push(...found.unreadable)
    }
    const kept = entries
      .filter((entry) => {
        const finished = Date.parse(entry.finishedAt)
        return (
          (kinds === null || kinds.has(entry.kind)) &&
          (results === null || results.has(entry.result)) &&
          (from === null || finished >= from) &&
          (to === null || finished <= to)
        )
      })
      .sort(newestFirst)
    return {
      entries: kept.slice(request.offset, request.offset + request.limit),
      total: kept.length,
      offset: request.offset,
      unreadable,
    }
  },

  'reports.get': async (ctx, { collectionId, reportId }) => {
    const { root, listing } = await openReadyLibrary(ctx, { recover: false })
    const summary = summaryOf(listing, collectionId)
    const dir = collectionDir(root, summary)
    const files = reportFiles(dir, reportId)
    let report: LibraryReport
    try {
      report = await parseReport(files.json, summary, reportId)
    } catch (error) {
      if (isMissing(error)) {
        throw new EngineError('not-found', `no report ${reportId} in the collection "${collectionId}"`)
      }
      throw error
    }
    return { collectionId, report, files: { ...files, htmlExists: await isFile(files.html) } }
  },

  'paths.report': async (ctx, { collectionId, reportId }) => {
    const { root, listing } = await openReadyLibrary(ctx, { recover: false })
    const files = reportFiles(collectionDir(root, summaryOf(listing, collectionId)), reportId)
    return { ...files, htmlExists: await isFile(files.html) }
  },
} satisfies Pick<CommandHandlers, 'reports.list' | 'reports.get' | 'paths.report'>
