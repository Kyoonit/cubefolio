// Machine outputs shared by the command line (--json) and the window (wave 07, D-79): the window
// cannot import the CLI, so the builders of the outputs both read live here, defined once. Each
// builder only reads (the library, the staging area, the history); none writes anything.
import path from 'node:path'
import {
  CLI_OUTPUT_SCHEMA_VERSION,
  type CollectionListOutput,
  type CollectionManifest,
  type CollectionShowOutput,
  expectedFailureLookup,
  type FailureRef,
  type LibraryVerifyOutput,
  noLongerExpected,
  type UpdateDiscardOutput,
  type UpdateIntegrateOutput,
  type UpdatePlan,
  type UpdatePreviewOutput,
  type UpdateShowOutput,
  type WatchCheckOutput,
} from '@mas/contracts'
import { isPlanStale, planAlerts } from '../diff/updatePlanner.ts'
import { readCollectionManifest } from '../library/collection.ts'
import { historyEnvironmentChanges } from '../library/history.ts'
import { readCollectionIndex } from '../library/indexBuilder.ts'
import {
  collectionFolder,
  type CollectionListing,
  type CollectionSummary,
  type LibraryHandle,
} from '../library/library.ts'
import { listStagedVersions, readUpdatePlan, type StagedVersion } from '../library/staging.ts'
import { safeJoin } from '../platform/safePath.ts'
import { isPendingStaging, selectStagedVersion, stagedImageCount } from './context.ts'
import { expectedFailuresOf } from './expectedFailures.ts'
import { readHistoryFile } from './mappings.ts'
import {
  WorkflowError,
  type DiscardResult,
  type IntegrateResult,
  type PreviewResult,
  type ReportFiles,
} from './types.ts'
import type { CollectionVerification, LibraryVerification } from './verify.ts'
import type { LibraryWatchResult } from './watch.ts'

/** A path inside a collection folder (`REPORTS/<id>.html`…), absolute. */
export function inCollectionFolder(dir: string, relative: string): string {
  return path.join(dir, ...relative.split('/'))
}

/** The report files of an operation, absolute. */
export function reportFilesOutput(dir: string, report: ReportFiles): { id: string; json: string; html: string } {
  return { id: report.id, json: inCollectionFolder(dir, report.json), html: inCollectionFolder(dir, report.html) }
}

// ---------------------------------------------------------------------------------------------
// mas collection list, mas collection show

type CollectionState = CollectionListOutput['collections'][number]

/** One collection of `mas collection list --json`. */
export function collectionStateOutput(summary: CollectionSummary): CollectionState {
  return {
    id: summary.id,
    path: summary.path,
    kind: summary.kind,
    name: summary.name,
    frozen: summary.frozen,
    minecraftVersion: summary.minecraftVersion,
    revision: summary.revision,
    transactionOpen: summary.transactionOpen,
    staged: [...summary.staged],
    problem: summary.problem,
  }
}

/** `mas collection list --json` of a listing of the library `root`. */
export function collectionListOutput(root: string, listing: CollectionListing): CollectionListOutput {
  return {
    schema: CLI_OUTPUT_SCHEMA_VERSION,
    library: root,
    collections: listing.collections.map(collectionStateOutput),
    orphans: [...listing.orphans],
  }
}

/** Operations of the history `mas collection show` gives: the last ones. */
export const RECENT_HISTORY = 10

/**
 * `mas collection show --json`: collection.json, the elements of the index, the staging area and
 * the last operations of the history. `summary` is the collection's line of the listing (staging
 * area, open transaction); absent, nothing is staged and no transaction is open.
 */
export async function collectionShowOutput(
  root: string,
  dir: string,
  summary: CollectionSummary | undefined,
): Promise<CollectionShowOutput> {
  const manifest = await readCollectionManifest(dir)
  const index = await readCollectionIndex(dir)
  const history = (await readHistoryFile(dir))?.operations ?? []
  const elements =
    index === null
      ? null
      : {
          active: index.assets.filter((asset) => asset.status === 'active').length,
          removed: index.assets.filter((asset) => asset.status === 'removed').length,
        }
  return {
    schema: CLI_OUTPUT_SCHEMA_VERSION,
    library: root,
    dir,
    collection: manifest,
    transactionOpen: summary?.transactionOpen ?? false,
    staged: [...(summary?.staged ?? [])],
    elements,
    history: {
      total: history.length,
      recent: history.slice(-RECENT_HISTORY),
      // Wave U7 (D-239): the environment lines since the previous rendering line, for each recent one.
      environmentChanges: historyEnvironmentChanges(history, RECENT_HISTORY),
    },
  }
}

// ---------------------------------------------------------------------------------------------
// mas library verify

type VerifiedCollection = LibraryVerifyOutput['collections'][number]

/** One collection of `mas library verify --json`; `dir` is its folder. */
export function verifiedCollectionOutput(dir: string, collection: CollectionVerification): VerifiedCollection {
  const report = collection.report
  return {
    collectionId: collection.collectionId,
    minecraftVersion: collection.minecraftVersion,
    frozen: collection.frozen,
    checkedAssets: collection.result?.checkedAssets ?? null,
    checkedFiles: collection.result?.checkedFiles ?? null,
    findings: [...(collection.result?.findings ?? [])],
    error: collection.error,
    report:
      report === null
        ? null
        : {
            id: report.id,
            json: safeJoin(dir, ...report.json.split('/')),
            html: safeJoin(dir, ...report.html.split('/')),
          },
    reportError: collection.reportError,
    actions: [...collection.actions],
  }
}

/** `mas library verify --json` of a verification of `library`. */
export function libraryVerifyOutput(library: LibraryHandle, verification: LibraryVerification): LibraryVerifyOutput {
  const collections = verification.collections.map((collection) =>
    verifiedCollectionOutput(collectionFolder(library, collection.collectionId), collection),
  )
  const ok =
    verification.findings === 0 &&
    verification.orphans.length === 0 &&
    collections.every((collection) => collection.error === null && collection.reportError === null)
  return {
    schema: CLI_OUTPUT_SCHEMA_VERSION,
    library: library.root,
    ok,
    findings: verification.findings,
    collections,
    orphans: [...verification.orphans],
  }
}

// ---------------------------------------------------------------------------------------------
// mas update preview

type PreviewOutcome = NonNullable<UpdatePreviewOutput['collections'][number]['result']>

/** The result of one collection of `mas update preview --json`; `dir` is its folder. */
export function previewOutcomeOutput(dir: string, result: PreviewResult): PreviewOutcome {
  return {
    mode: result.mode,
    fromVersion: result.fromVersion,
    toVersion: result.toVersion,
    status: result.plan.status,
    counts: result.counts,
    plan: inCollectionFolder(dir, result.planPath),
    report: reportFilesOutput(dir, result.report),
    alerts: result.alerts.map((alert) => ({ code: alert.code, message: alert.message })),
    resumed: result.resumed,
    sessions: { enumeration: result.sessions.enumeration, render: result.sessions.render },
    ...(result.cache === undefined ? {} : { cache: { ...result.cache } }),
  }
}

// ---------------------------------------------------------------------------------------------
// mas update show

const REPORTED_OPERATIONS: ReadonlySet<string> = new Set(['generation', 'preview', 'regeneration'])

const toSecond = (iso: string): number => Math.floor(Date.parse(iso) / 1000)

/** The report of the plan shown: the last preview of its version in the history, made since the plan. */
async function planReport(dir: string, plan: UpdatePlan): Promise<{ json: string; html: string } | null> {
  if (plan.status !== 'staged') return null
  const operations = (await readHistoryFile(dir))?.operations ?? []
  const entry = [...operations]
    .reverse()
    .find(
      (item) =>
        item.report !== null &&
        item.minecraftVersion === plan.toVersion &&
        REPORTED_OPERATIONS.has(item.operation) &&
        toSecond(item.at) >= toSecond(plan.createdAt),
    )
  if (entry?.report === undefined || entry.report === null) return null
  const json = inCollectionFolder(dir, entry.report)
  return { json, html: json.replace(/\.json$/, '.html') }
}

function stagedOutput(item: StagedVersion): UpdateShowOutput['staged'][number] {
  return {
    minecraftVersion: item.minecraftVersion,
    areas: [...item.areas],
    newImages: item.newImages,
    updatedImages: item.updatedImages,
    diffImages: item.diffImages,
    planStatus: item.plan?.status ?? null,
    planProblem: item.planProblem,
  }
}

/** D-248: `expected` acknowledgements mark the failures they match, and those no longer used are listed. */
function planOutput(
  dir: string,
  plan: UpdatePlan,
  expected: readonly FailureRef[] = [],
): NonNullable<UpdateShowOutput['plan']> {
  const lookup = expectedFailureLookup(expected)
  const unused = noLongerExpected(expected, plan.entries)
  return {
    version: plan.toVersion,
    path: inCollectionFolder(dir, `UPDATED/${plan.toVersion}/update-plan.json`),
    mode: plan.mode,
    status: plan.status,
    fromVersion: plan.fromVersion,
    full: plan.full,
    scope: { keys: plan.scope.keys, categories: plan.scope.categories },
    createdAt: plan.createdAt,
    updatedAt: plan.updatedAt,
    counts: plan.counts,
    controlSample: {
      percent: plan.controlSample.percent,
      drawn: plan.controlSample.keys.length,
      mismatches: [...plan.controlSample.mismatches],
    },
    entries: plan.entries
      .filter((entry) => entry.class !== 'unchanged')
      .map((entry) => ({
        key: entry.key,
        class: entry.class,
        decision: entry.decision,
        category: entry.category,
        path: entry.path,
        reasons: [...entry.reasons],
        staged: entry.staged?.path ?? null,
        comparison:
          entry.comparison === null
            ? null
            : {
                result: entry.comparison.result,
                differentPercent: entry.comparison.differentPercent,
                diffPath: entry.comparison.diffPath,
              },
        failure: entry.failure,
        ...(entry.cached === true ? { cached: true as const } : {}),
        ...(entry.class === 'failed' && entry.failure !== null && lookup.get(entry.key) === entry.failure.code
          ? { expected: true as const }
          : {}),
      })),
    ...(unused.length === 0 ? {} : { noLongerExpected: unused }),
    ...(plan.cache === undefined
      ? {}
      : {
          cache: {
            bucketIds: [...plan.cache.bucketIds],
            checkKeys: [...plan.cache.checkKeys],
            mismatches: [...plan.cache.mismatches],
          },
        }),
  }
}

/** What `mas update show` looks at: the staging area, the version it shows and its plan. */
export interface ShownPreview {
  readonly manifest: CollectionManifest
  /** Every version of the staging area. */
  readonly staged: readonly StagedVersion[]
  /** The version shown: `version` when given, otherwise the only one that waits; null when none waits. */
  readonly selected: StagedVersion | null
  /** Its plan; null when nothing waits or its plan cannot be read. */
  readonly plan: UpdatePlan | null
}

/**
 * Reads the preview `mas update show` shows: `version` when given (refused with `no-preview` when
 * it is not staged), otherwise the only one that waits (`ambiguous-preview` when several do).
 */
export async function readShownPreview(dir: string, id: string, version: string | null): Promise<ShownPreview> {
  const manifest = await readCollectionManifest(dir)
  const staged = await listStagedVersions(dir)
  let selected: StagedVersion | null
  try {
    selected = await selectStagedVersion(dir, id, version, version === null ? isPendingStaging : () => true, 'preview')
  } catch (error) {
    if (!(error instanceof WorkflowError && error.code === 'no-preview' && version === null)) throw error
    selected = null
  }
  const plan =
    selected === null || selected.planProblem !== null ? null : await readUpdatePlan(dir, selected.minecraftVersion)
  return { manifest, staged, selected, plan }
}

/**
 * `mas update show --json` of what readShownPreview read. `latestRelease` is the latest release of
 * the catalog, for the staleness of a current collection's plan; null when it is not known.
 */
export async function updateShowOutput(
  root: string,
  id: string,
  dir: string,
  shown: ShownPreview,
  latestRelease: string | null,
): Promise<UpdateShowOutput> {
  const { manifest, staged, plan } = shown
  return {
    schema: CLI_OUTPUT_SCHEMA_VERSION,
    library: root,
    collectionId: id,
    dir,
    kind: manifest.kind,
    minecraftVersion: manifest.minecraftVersion,
    revision: manifest.revision,
    frozen: manifest.frozen,
    staged: staged.map(stagedOutput),
    plan: plan === null ? null : planOutput(dir, plan, await expectedFailuresOf(dir)),
    report: plan === null ? null : await planReport(dir, plan),
    alerts:
      plan === null
        ? []
        : planAlerts(plan, { latestVersion: latestRelease }).map(({ code, message }) => ({ code, message })),
    latestRelease,
    stale: plan !== null && latestRelease !== null && isPlanStale(plan, latestRelease),
  }
}

// ---------------------------------------------------------------------------------------------
// mas update integrate, mas update discard

/** `mas update integrate --yes --json` of an integration of the collection in `dir`. */
export function integrateOutput(root: string, dir: string, result: IntegrateResult): UpdateIntegrateOutput {
  return {
    schema: CLI_OUTPUT_SCHEMA_VERSION,
    library: root,
    collectionId: result.collection,
    version: result.version,
    mode: result.mode,
    confirmed: true,
    counts: result.counts,
    archived: [...result.archived],
    removed: [...result.removed],
    revision: result.revision,
    frozen: result.frozen,
    report: reportFilesOutput(dir, result.report),
    journal: result.journal,
  }
}

/** The staging area a discard works on, and the images it holds. */
export interface DiscardTarget {
  readonly staged: StagedVersion
  readonly held: { readonly newImages: number; readonly updatedImages: number; readonly diffImages: number }
}

/**
 * The engine's choice of the staging area to discard (workflows/discard.ts), read only: `version`
 * when given, otherwise the only one that waits or still holds images.
 */
export async function selectDiscardTarget(dir: string, id: string, version: string | null): Promise<DiscardTarget> {
  const explicit = version !== null
  const staged = await selectStagedVersion(
    dir,
    id,
    version,
    (item) => item.areas.length > 0 && (explicit || isPendingStaging(item) || stagedImageCount(item) > 0),
    'staging area to discard',
  )
  return {
    staged,
    held: { newImages: staged.newImages, updatedImages: staged.updatedImages, diffImages: staged.diffImages },
  }
}

/** `mas update discard --yes --json` of a discard of the collection in `dir`. */
export function discardOutput(
  root: string,
  dir: string,
  target: DiscardTarget,
  result: DiscardResult,
): UpdateDiscardOutput {
  return {
    schema: CLI_OUTPUT_SCHEMA_VERSION,
    library: root,
    collectionId: result.collection,
    version: result.version,
    confirmed: true,
    staged: { ...target.held },
    files: result.files,
    report: reportFilesOutput(dir, result.report),
  }
}

// ---------------------------------------------------------------------------------------------
// mas watch check

/** `mas watch check --json` of a check of the library `root`. */
export function watchCheckOutput(root: string, result: LibraryWatchResult): WatchCheckOutput {
  return {
    schema: CLI_OUTPUT_SCHEMA_VERSION,
    library: root,
    latestRelease: result.latestRelease,
    checkedAt: result.checkedAt,
    source: result.source,
    manifestFetchedAt: result.manifestFetchedAt,
    warning: result.warning,
    latestSupported: result.latestSupported,
    collections: result.collections.map((collection) => ({ ...collection, staged: [...collection.staged] })),
    behind: [...result.behind],
    unreadable: result.unreadable.map((entry) => ({ ...entry })),
  }
}
