// `mas library verify [--collection <id>]` (wave 06, section 6.9): verifies one collection or all,
// with library/verifier.ts and imaging's PNG decoder, then writes a JSON report and its HTML page in
// REPORTS/ with one line of METADATA/history.json, by one transaction (allowed on a frozen
// collection: frozenAllowance 'verification-report'). It repairs nothing: no recovery of an open
// journal (it is one of the anomalies it reports), no image touched; it proposes the actions.
import { stat } from 'node:fs/promises'
import {
  ASSET_INDEX_PATH,
  type CollectionManifest,
  type Generator,
  metadataFilePath,
  operationId,
  reportPaths,
  VERIFICATION_CODES,
  type VerificationCode,
  type VerificationFinding,
} from '@mas/contracts'
import { buildReport, type ReportLanguage, renderReportHtml } from '../diff/reportWriter.ts'
import { decodePng, pixelHash } from '../imaging/png.ts'
import { readCollectionManifest } from '../library/collection.ts'
import { appendHistory } from '../library/history.ts'
import { isoSecond, type PngDecoder } from '../library/indexBuilder.ts'
import { collectionFolder, type LibraryHandle, listCollections, openLibrary } from '../library/library.ts'
import {
  acquireCollectionLock,
  type CollectionLock,
  type DiskEnvironment,
  runTransaction,
} from '../library/transaction.ts'
import { regenerateSuggestion, type VerificationResult, verifyCollection } from '../library/verifier.ts'
import { safeJoin } from '../platform/safePath.ts'
import { readHistoryFile } from './mappings.ts'

/** imaging's decoder, as library/ needs it (library may not import imaging/). */
export const PNG_DECODER: PngDecoder = { decode: decodePng, pixelHash }

export interface VerifyWorkflowOptions {
  /** Name and version of the studio, written in the report. */
  readonly generator: Generator
  /** PNG_DECODER by default. */
  readonly decoder?: PngDecoder
  /** Versions in release order, oldest first: the version fields of each record are checked against it. */
  readonly versionOrder?: readonly string[]
  /** Language of the HTML page; English by default. */
  readonly language?: ReportLanguage
  readonly now?: () => Date
  readonly disk?: DiskEnvironment
  readonly onWarning?: (message: string) => void
}

export interface VerificationReportFiles {
  readonly id: string
  /** REPORTS/<id>.json, relative to the collection folder. */
  readonly json: string
  /** REPORTS/<id>.html. */
  readonly html: string
}

export interface CollectionVerification {
  readonly collectionId: string
  /** From collection.json; null when it cannot be read. */
  readonly minecraftVersion: string | null
  readonly frozen: boolean | null
  /** What the verification found; null when it could not run (see error). */
  readonly result: VerificationResult | null
  /** Why the verification could not run (collection locked by another process, folder missing); null otherwise. */
  readonly error: string | null
  /** The report written; null when none could be (see reportError) or the verification did not run. */
  readonly report: VerificationReportFiles | null
  /** Why the report was not written although the verification ran; null otherwise. */
  readonly reportError: string | null
  /**
   * What to do, nothing of which was done: one command that regenerates every key a finding names
   * first, then the other suggestions of the findings, each once.
   */
  readonly actions: readonly string[]
}

export interface LibraryVerification {
  /** In the order of library.json. */
  readonly collections: readonly CollectionVerification[]
  /** Folders of collections/ that library.json does not list: not verified, never deleted. */
  readonly orphans: readonly string[]
  /** Findings of all the collections verified. */
  readonly findings: number
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))
const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** The actions the findings suggest: the keys to regenerate in one command, then the rest, once each. */
export function verificationActions(collectionId: string, findings: readonly VerificationFinding[]): string[] {
  const keys = new Set<string>()
  const others: string[] = []
  for (const finding of findings) {
    if (finding.suggestion === null) continue
    if (finding.key !== null && finding.suggestion === regenerateSuggestion(collectionId, [finding.key])) {
      keys.add(finding.key)
    } else if (!others.includes(finding.suggestion)) {
      others.push(finding.suggestion)
    }
  }
  const regenerate = keys.size === 0 ? [] : [regenerateSuggestion(collectionId, [...keys].sort(compareText))]
  return [...regenerate, ...others]
}

/** One line of history: how many findings of each code, in the order of VERIFICATION_CODES. */
function historySummary(result: VerificationResult): string {
  if (result.findings.length === 0) {
    return `verification: no anomaly (${result.checkedAssets} elements, ${result.checkedFiles} files)`
  }
  const counts = new Map<VerificationCode, number>()
  for (const finding of result.findings) counts.set(finding.code, (counts.get(finding.code) ?? 0) + 1)
  const parts = VERIFICATION_CODES.filter((code) => counts.has(code)).map((code) => `${code} ${counts.get(code)}`)
  const noun = result.findings.length === 1 ? 'finding' : 'findings'
  return `verification: ${result.findings.length} ${noun} (${parts.join(', ')})`
}

async function exists(file: string): Promise<boolean> {
  try {
    await stat(file)
    return true
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') return false
    throw error
  }
}

/** A report id whose JSON and HTML files do not exist yet: a report is never overwritten. */
async function freeReportId(dir: string, at: Date, minecraftVersion: string): Promise<VerificationReportFiles> {
  for (let attempt = 1; attempt <= 1000; attempt++) {
    const id = operationId('verification', at, minecraftVersion, attempt)
    const paths = reportPaths(id)
    const taken =
      (await exists(safeJoin(dir, ...paths.json.split('/')))) || (await exists(safeJoin(dir, ...paths.html.split('/'))))
    if (!taken) return { id, json: paths.json, html: paths.html }
  }
  throw new Error('no free report name: too many verifications in the same second')
}

/**
 * A collection that nothing was integrated into yet (revision 0) has no index (A.5): its absence
 * is not an anomaly. Every other finding is kept as the verifier gives it.
 */
function withoutExpectedAbsence(result: VerificationResult, manifest: CollectionManifest | null): VerificationResult {
  if (manifest?.revision !== 0) return result
  const findings = result.findings.filter(
    (finding) => !(finding.code === 'missing-file' && finding.key === null && finding.path === ASSET_INDEX_PATH),
  )
  return { ...result, findings }
}

/** Writes the report and its line of history, by one transaction; returns its files. */
async function writeReport(
  dir: string,
  lock: CollectionLock,
  manifest: CollectionManifest,
  result: VerificationResult,
  times: { readonly startedAt: Date; readonly finishedAt: Date },
  options: VerifyWorkflowOptions,
): Promise<VerificationReportFiles> {
  const files = await freeReportId(dir, times.startedAt, manifest.minecraftVersion)
  const report = buildReport({
    kind: 'verification',
    id: files.id,
    collection: { id: manifest.id, name: manifest.name, kind: manifest.kind, revision: manifest.revision },
    generator: options.generator,
    startedAt: times.startedAt,
    finishedAt: times.finishedAt,
    versions: { from: null, to: manifest.minecraftVersion },
    verification: {
      checkedAssets: result.checkedAssets,
      checkedFiles: result.checkedFiles,
      findings: result.findings,
    },
  })
  const html = renderReportHtml(report, options.language === undefined ? {} : { language: options.language })
  const history = appendHistory(await readHistoryFile(dir), {
    at: isoSecond(times.finishedAt),
    operation: 'verification',
    revision: manifest.revision,
    minecraftVersion: manifest.minecraftVersion,
    report: files.json,
    summary: historySummary(result),
    summaryCode: 'verification',
    summaryParams: { elements: result.checkedAssets, files: result.checkedFiles, findings: result.findings.length },
  })
  await runTransaction(
    { dir, lock },
    {
      operation: 'report',
      minecraftVersion: manifest.minecraftVersion,
      steps: [
        { op: 'write', to: files.json, data: `${JSON.stringify(report, null, 2)}\n` },
        { op: 'write', to: files.html, data: html },
        { op: 'write', to: metadataFilePath('history'), data: `${JSON.stringify(history, null, 2)}\n` },
      ],
    },
    {
      frozenAllowance: 'verification-report',
      ...(options.now === undefined ? {} : { now: options.now }),
      ...(options.disk === undefined ? {} : { disk: options.disk }),
    },
  )
  return files
}

/**
 * Verifies one collection of a library and writes its report (wave 06, 6.9). The collection lock
 * is held from the first read to the report, so that no other process changes it meanwhile; an
 * open journal is reported, never replayed or undone (no report can then be written: the
 * transaction refuses to run while a journal is open). Throws a LibraryError `not-found` for an
 * unknown collection, and the error that prevents the verification (locked, folder missing).
 */
export async function verifyLibraryCollection(
  library: LibraryHandle | string,
  collectionId: string,
  options: VerifyWorkflowOptions,
): Promise<CollectionVerification> {
  const lib = await openLibrary(typeof library === 'string' ? library : library.root, { recover: false })
  const dir = collectionFolder(lib, collectionId)
  const now = options.now ?? (() => new Date())
  const lock = await acquireCollectionLock(dir, options.onWarning === undefined ? {} : { onWarning: options.onWarning })
  try {
    const startedAt = now()
    const raw = await verifyCollection(dir, {
      decoder: options.decoder ?? PNG_DECODER,
      ...(options.versionOrder === undefined ? {} : { versionOrder: options.versionOrder }),
    })
    const finishedAt = now()
    let manifest: CollectionManifest | null = null
    let reportError: string | null = null
    try {
      manifest = await readCollectionManifest(dir)
    } catch (error) {
      reportError = `the report cannot be written: collection.json cannot be read (${message(error)})`
    }
    const result = withoutExpectedAbsence(raw, manifest)
    let report: VerificationReportFiles | null = null
    if (manifest !== null && result.findings.some((finding) => finding.code === 'open-journal')) {
      reportError =
        'the report cannot be written while a transaction is still open: a verification never replays nor undoes it. ' +
        'Run a mas command that modifies the collection (it deals with the journal first), then verify again.'
    } else if (manifest !== null) {
      try {
        report = await writeReport(dir, lock, manifest, result, { startedAt, finishedAt }, options)
      } catch (error) {
        reportError = `the report could not be written: ${message(error)}`
      }
    }
    return {
      collectionId,
      minecraftVersion: manifest?.minecraftVersion ?? null,
      frozen: manifest?.frozen ?? null,
      result,
      error: null,
      report,
      reportError,
      actions: verificationActions(result.collectionId, result.findings),
    }
  } finally {
    await lock.release()
  }
}

/**
 * Verifies the collection `collectionId`, or every collection of library.json in its order. A
 * collection that cannot be verified (locked by another process, folder missing) is reported with
 * its error and the next ones are still verified. Throws a LibraryError for an unknown collection
 * or a library that cannot be read.
 */
export async function verifyLibrary(
  library: LibraryHandle | string,
  options: VerifyWorkflowOptions & { readonly collectionId?: string | undefined },
): Promise<LibraryVerification> {
  const root = typeof library === 'string' ? library : library.root
  const listing = await listCollections(root)
  let ids = listing.collections.map((collection) => collection.id)
  if (options.collectionId !== undefined) {
    collectionFolder(await openLibrary(root, { recover: false }), options.collectionId) // not-found, with the known ids
    ids = [options.collectionId]
  }
  const collections: CollectionVerification[] = []
  for (const id of ids) {
    try {
      collections.push(await verifyLibraryCollection(root, id, options))
    } catch (error) {
      const summary = listing.collections.find((collection) => collection.id === id)
      collections.push({
        collectionId: id,
        minecraftVersion: summary?.minecraftVersion ?? null,
        frozen: summary?.frozen ?? null,
        result: null,
        error: message(error),
        report: null,
        reportError: null,
        actions: [],
      })
    }
  }
  return {
    collections,
    orphans: listing.orphans,
    findings: collections.reduce((total, collection) => total + (collection.result?.findings.length ?? 0), 0),
  }
}
