// The integration of a staged preview (wave 06, section 6.7; D-12). After an explicit confirmation,
// ONE transaction archives every replaced image into ARCHIVE/<renderedWith>/, moves the accepted
// renders into LIBRARY/, marks the removed elements (their image is kept), replaces the index and
// the metadata, advances the revision, writes the report and the history line; a historical
// collection is frozen by that same transaction. Nothing is deleted in LIBRARY/ or ARCHIVE/, an
// unchanged image gets no step at all, and an archive copy already present with other bytes stops
// everything before a single write.
//
// Wave U6A (D-211): the staged resource graph of a collection with packs is 1.1 (`sources`,
// `providers`); the index then lists its sources and names the source of each image. A collection
// rendered by the game alone writes exactly the files of before the wave.
import path from 'node:path'
import {
  archiveAssetPath,
  ASSET_INDEX_PATH,
  type AssetIndex,
  type AssetRecord,
  type AssetSource,
  COLLECTION_MANIFEST_FILE,
  type CollectionManifest,
  CollectionManifestSchema,
  FILE_FORMATS,
  type Fingerprints,
  type FingerprintEntry,
  GAME_SOURCE_ID,
  LIBRARY_DIR,
  metadataFilePath,
  type ResourceGraph,
  resourceGraphFormatVersion,
  stringifyAssetIndex,
  type UpdatePlan,
  updatePlanPath,
  UpdatePlanSchema,
} from '@mas/contracts'
import { type IntegrationPlan, planIntegration } from '../diff/integrationPlan.ts'
import { buildReport } from '../diff/reportWriter.ts'
import { expectedFailuresOf } from './expectedFailures.ts'
import { UpdatePlanError } from '../diff/updatePlanner.ts'
import {
  buildAssetIndex,
  indexSources,
  isoSecond,
  readCollectionIndex,
  recordSource,
  recordsByKey,
} from '../library/indexBuilder.ts'
import { readUpdatePlan } from '../library/staging.ts'
import { runTransaction, sha256OfFile, type TransactionStep } from '../library/transaction.ts'
import { safeJoin } from '../platform/safePath.ts'
import {
  freeReportFiles,
  isPendingStaging,
  jsonText,
  readFingerprintsFile,
  readResourceGraphFile,
  reportAndHistorySteps,
  reportProgress,
  selectStagedVersion,
  stagedMetadataPaths,
  type WorkflowContext,
  withCollectionChange,
} from './context.ts'
import { type IntegrateOptions, type IntegrateResult, WorkflowError, type WorkflowEnv } from './types.ts'

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function sortedRecord<T>(entries: Iterable<[string, T]>): Record<string, T> {
  return Object.fromEntries([...entries].sort(([a], [b]) => compareText(a, b)))
}

/**
 * Whether integrating a preview freezes the collection: a historical collection is frozen by its
 * first integration (D-12), irreversibly. Refuses while elements of that preview still wait for a
 * decision, since nothing could be decided once the collection is frozen.
 */
export function freezesOnIntegration(
  manifest: CollectionManifest,
  counts: { readonly pending: number },
  version: string,
): boolean {
  const freezes = !manifest.frozen && manifest.kind === 'historical'
  if (freezes && counts.pending > 0) {
    throw new WorkflowError(
      'plan-state',
      `${counts.pending} element(s) of the ${version} preview of "${manifest.id}" still wait for a decision, and a ` +
        'historical collection is frozen by its first integration: nothing could be decided afterwards. ' +
        'Accept or reject them first',
      [version],
    )
  }
  return freezes
}

/** Integrates the staged preview of a collection (`version`, or the only one that waits). */
export async function integrateCollection(options: IntegrateOptions, env: WorkflowEnv): Promise<IntegrateResult> {
  if (options.confirm !== true) {
    throw new WorkflowError(
      'not-confirmed',
      'an integration replaces images in LIBRARY/ (the old ones are archived): confirm it explicitly',
    )
  }
  const id = options.collection
  reportProgress(env, id, 'opening')
  return withCollectionChange(options.library, id, 'integrate a preview', env, (context) =>
    integrate(context, options, env),
  )
}

async function integrate(
  context: WorkflowContext,
  options: IntegrateOptions,
  env: WorkflowEnv,
): Promise<IntegrateResult> {
  const { dir, manifest } = context
  const id = manifest.id
  const startedAt = context.now()
  const staged = await selectStagedVersion(dir, id, options.version, isPendingStaging, 'preview to integrate')
  const version = staged.minecraftVersion
  const plan = await readUpdatePlan(dir, version)
  if (plan === null || plan.status !== 'staged') {
    throw new WorkflowError(
      'plan-state',
      `the ${version} preview of "${id}" is ${plan === null ? 'without a plan' : plan.status}: only a rendered preview is integrated (run the preview again to finish it)`,
      [version],
    )
  }
  if (plan.collection.revision !== manifest.revision) {
    throw new WorkflowError(
      'plan-state',
      `the ${version} preview was made at revision ${plan.collection.revision} and "${id}" is at ${manifest.revision}: discard it and make a new one`,
      [version],
    )
  }
  reportProgress(env, id, 'integrating')
  const index = plan.mode === 'generation' ? null : await readCollectionIndex(dir)
  let integration: IntegrationPlan
  try {
    integration = planIntegration(plan, index)
  } catch (error) {
    if (error instanceof UpdatePlanError)
      throw new WorkflowError('plan-state', error.message, [version], { cause: error })
    throw error
  }
  freezesOnIntegration(manifest, integration.counts, version)
  await assertArchiveFree(context, plan, index, integration)

  const metadata = stagedMetadataPaths(version)
  const stagedPrints = await readFingerprintsFile(dir, metadata.fingerprints)
  const stagedGraph = await readResourceGraphFile(dir, metadata.resourceGraph)
  if (stagedPrints === null || stagedGraph === null) {
    throw new WorkflowError(
      'plan-state',
      `the fingerprints or the resource graph of the ${version} preview are missing next to its plan: discard it and make a new one`,
      [version],
    )
  }
  const previousPrints = await readFingerprintsFile(dir, metadataFilePath('fingerprints'))
  const previousGraph = await readResourceGraphFile(dir, metadataFilePath('resourceGraph'))

  const at = context.now()
  const revision = manifest.revision + 1
  const frozen = manifest.frozen || manifest.kind === 'historical'
  const files = await freeReportFiles(dir, 'integration', at, version)
  const integrated = UpdatePlanSchema.parse({
    ...plan,
    status: 'integrated',
    updatedAt: at.toISOString(),
  } satisfies UpdatePlan)
  const next: CollectionManifest = CollectionManifestSchema.parse({
    ...manifest,
    frozen,
    minecraftVersion: plan.toVersion,
    revision,
    lastGeneration: { at: isoSecond(at), session: plan.sessions.render, report: files.json },
  } satisfies CollectionManifest)
  const sourced = sourcedAssets(integration, stagedGraph, previousGraph, index, plan.toVersion)
  const assetIndex = buildAssetIndex({
    collection: { id, name: manifest.name, kind: manifest.kind, minecraftVersion: plan.toVersion, revision },
    generator: env.generator,
    generatedAt: at,
    render: {
      size: manifest.profile.render.size,
      supersample: manifest.profile.render.supersample,
      glint: manifest.profile.render.glint,
    },
    ...(sourced.sources === undefined ? {} : { sources: sourced.sources }),
    assets: sourced.assets,
  })
  const report = buildReport({
    kind: 'integration',
    id: files.id,
    collection: { id, name: manifest.name, kind: manifest.kind, revision },
    generator: env.generator,
    startedAt,
    finishedAt: at,
    plan: integrated,
    journal: null,
    // D-248: the failures acknowledged as expected are marked in the report, still failures.
    expectedFailures: await expectedFailuresOf(dir),
  })
  const counts = integration.counts
  const steps: TransactionStep[] = [
    ...integration.archive.map((copy): TransactionStep => ({ op: 'copy', from: copy.from, to: copy.to })),
    ...libraryTransfers(integration),
    { op: 'write', to: ASSET_INDEX_PATH, data: stringifyAssetIndex(assetIndex) },
    {
      op: 'write',
      to: metadataFilePath('fingerprints'),
      data: jsonText(nextFingerprints(stagedPrints, previousPrints, integration)),
    },
    {
      op: 'write',
      to: metadataFilePath('resourceGraph'),
      data: jsonText(nextResourceGraph(stagedGraph, previousGraph, integration)),
    },
    { op: 'write', to: updatePlanPath(version), data: jsonText(integrated) },
    ...(await reportAndHistorySteps(
      dir,
      files,
      report,
      {
        at: at.toISOString(),
        operation: 'integration',
        revision,
        minecraftVersion: plan.toVersion,
        summary:
          `integration of the ${plan.mode} ${plan.toVersion}: ${counts.added} added, ${counts.replaced} replaced, ` +
          `${counts.removed} removed, ${counts.failed} failed, ${counts.rejected} rejected, ${counts.pending} pending` +
          (frozen && !manifest.frozen ? '; the collection is frozen' : ''),
        summaryCode: 'integration',
        summaryParams: {
          mode: plan.mode,
          version: plan.toVersion,
          added: counts.added,
          replaced: counts.replaced,
          removed: counts.removed,
          failed: counts.failed,
          rejected: counts.rejected,
          pending: counts.pending,
          frozen: frozen && !manifest.frozen,
        },
      },
      env,
    )),
    { op: 'write', to: COLLECTION_MANIFEST_FILE, data: jsonText(next) },
  ]
  const result = await runTransaction(
    context.handle,
    { operation: 'integration', steps, toRevision: revision, minecraftVersion: plan.toVersion },
    { now: context.now },
  )
  return {
    collection: id,
    version,
    mode: plan.mode,
    revision,
    frozen,
    counts,
    archived: integration.archive.map((copy) => copy.to),
    removed: integration.removed,
    report: files,
    journal: result.closedJournal,
    plan: integrated,
  }
}

/**
 * The moves of the integration plan as steps. Nothing ever leaves LIBRARY/ (D-12): an image whose
 * path changed (a corrected category) is copied to its new path and the old file is kept; when an
 * accepted render lands on that new path anyway, the copy is left out.
 */
function libraryTransfers(integration: IntegrationPlan): TransactionStep[] {
  const library = `${LIBRARY_DIR}/`
  const staged = integration.moves.filter((move) => !move.from.startsWith(library))
  const landing = new Set(staged.map((move) => move.to.toLowerCase()))
  const relocations = integration.moves
    .filter((move) => move.from.startsWith(library) && !landing.has(move.to.toLowerCase()))
    .map((move): TransactionStep => ({ op: 'copy', from: move.from, to: move.to }))
  return [...relocations, ...staged.map((move): TransactionStep => ({ op: 'move', from: move.from, to: move.to }))]
}

/**
 * Refuses, before any write, an archive copy that would land on a file of ARCHIVE/ holding other
 * bytes (the same image rendered twice in one version, then replaced twice): the archived file is
 * never overwritten and nothing is deleted. The keys are given: reject them, or discard the preview.
 */
async function assertArchiveFree(
  context: WorkflowContext,
  plan: UpdatePlan,
  index: AssetIndex | null,
  integration: IntegrationPlan,
): Promise<void> {
  const dir = path.resolve(context.dir)
  const records = new Map((index?.assets ?? []).map((asset) => [asset.key, asset]))
  const keyOf = new Map<string, string>()
  for (const entry of plan.entries) {
    const old = records.get(entry.key)
    if (entry.class === 'updated' && old !== undefined)
      keyOf.set(archiveAssetPath(old.renderedWith, old.path), entry.key)
  }
  const conflicts: { key: string; to: string }[] = []
  for (const copy of integration.archive) {
    const present = await sha256OfFile(safeJoin(dir, ...copy.to.split('/')))
    if (present === null) continue
    const source = await sha256OfFile(safeJoin(dir, ...copy.from.split('/')))
    if (present !== source) conflicts.push({ key: keyOf.get(copy.to) ?? copy.to, to: copy.to })
  }
  if (conflicts.length === 0) return
  conflicts.sort((a, b) => compareText(a.key, b.key))
  throw new WorkflowError(
    'archive-conflict',
    `ARCHIVE/ already holds another image where the integration would archive ${conflicts.length} image(s) ` +
      `(${conflicts.map((conflict) => conflict.to).join(', ')}): an archived image is never overwritten. ` +
      'Reject these elements (or discard the preview) and integrate again; nothing was written.',
    conflicts.map((conflict) => conflict.key),
  )
}

/**
 * METADATA/fingerprints.json after the integration: the target version's fingerprint for every
 * element whose image is now verified for it, the last one for the others (failed, rejected,
 * pending, removed, out of a regeneration), so that a change not integrated is found again.
 */
function nextFingerprints(
  staged: Fingerprints,
  previous: Fingerprints | null,
  integration: IntegrationPlan,
): Fingerprints {
  const entries: [string, FingerprintEntry][] = []
  const pick = (source: Fingerprints | null, key: string) => {
    if (source !== null && Object.hasOwn(source.entries, key))
      entries.push([key, source.entries[key] as FingerprintEntry])
  }
  for (const key of integration.fingerprints.current) pick(staged, key)
  for (const key of integration.fingerprints.previous) pick(previous, key)
  return {
    format: FILE_FORMATS.fingerprints.format,
    formatVersion: FILE_FORMATS.fingerprints.version,
    minecraftVersion: staged.minecraftVersion,
    agent: staged.agent,
    settingsFingerprint: staged.settingsFingerprint,
    entries: sortedRecord(entries),
  }
}

/**
 * The records of the new index with their `source`, and its `sources` (D-211):
 * - an element verified for the target version (rendered and accepted, or unchanged) takes the
 *   source the staged graph gives for its files: the environment it is verified with;
 * - an element whose image is kept as it was (failed, rejected, pending, removed, out of a
 *   regeneration) keeps its `source`; one from an index 1.0 was drawn by the game alone: the game
 *   when the last graph names files for it, null otherwise;
 * - the sources are the staged graph's, then those that kept elements still name (indexSources).
 * When no source but the game is left, the index is 1.0 and no record keeps a `source`: a collection
 * whose packs were removed goes back to 1.0 once no image still comes from a pack.
 */
function sourcedAssets(
  integration: IntegrationPlan,
  staged: ResourceGraph,
  previousGraph: ResourceGraph | null,
  previousIndex: AssetIndex | null,
  version: string,
): { readonly sources: AssetSource[] | undefined; readonly assets: AssetRecord[] } {
  const verified = new Set(integration.fingerprints.current)
  const previous = recordsByKey(previousIndex)
  const depsIn = (graph: ResourceGraph | null, key: string) =>
    graph !== null && Object.hasOwn(graph.entries, key) ? (graph.entries[key]?.deps ?? null) : null
  const sourceOf = (record: AssetRecord): string | null => {
    const deps = verified.has(record.key) ? depsIn(staged, record.key) : null
    if (deps !== null) return recordSource(deps, staged.providers ?? {}, staged.sources ?? [])
    const kept = previous.get(record.key)?.source
    if (kept !== undefined) return kept
    return (depsIn(previousGraph, record.key)?.length ?? 0) > 0 ? GAME_SOURCE_ID : null
  }
  const named = new Map(integration.assets.map((record) => [record.key, sourceOf(record)]))
  const sources = indexSources({
    environment: staged.sources,
    previous: previousIndex?.sources,
    named: named.values(),
    version,
  })
  const assets = integration.assets.map((record): AssetRecord => {
    const { source: _dropped, ...rest } = record
    return sources === undefined ? rest : { ...rest, source: named.get(record.key) ?? null }
  })
  return { sources, assets }
}

/**
 * METADATA/resource-graph.json after the integration: the dependencies the target version's jar
 * gives for every element it lists, the last known ones for the elements it no longer lists. With
 * packs (1.1, D-211) the staged graph's `sources` and its `providers` of the paths kept; never the
 * providers of an earlier graph: a staged graph of the game alone gives a graph 1.0.
 */
function nextResourceGraph(
  staged: ResourceGraph,
  previous: ResourceGraph | null,
  integration: IntegrationPlan,
): ResourceGraph {
  const entries: [string, ResourceGraph['entries'][string]][] = []
  const resources = new Map<string, string>()
  for (const asset of integration.assets) {
    const fromStaged = Object.hasOwn(staged.entries, asset.key)
    const source = fromStaged ? staged : previous
    if (source === null || !Object.hasOwn(source.entries, asset.key)) continue
    const entry = source.entries[asset.key] as ResourceGraph['entries'][string]
    const shas = entry.deps.map((dep) => staged.resources[dep] ?? source.resources[dep])
    if (shas.some((sha) => sha === undefined)) continue
    entries.push([asset.key, entry])
    entry.deps.forEach((dep, position) => {
      if (!resources.has(dep)) resources.set(dep, shas[position] as string)
    })
  }
  const sources = staged.sources
  return {
    format: FILE_FORMATS.resourceGraph.format,
    formatVersion: resourceGraphFormatVersion({ sources }),
    minecraftVersion: staged.minecraftVersion,
    epoch: staged.epoch,
    resources: sortedRecord(resources),
    entries: sortedRecord(entries),
    ...(sources === undefined
      ? {}
      : {
          sources,
          // A provided path is a path of the staged graph's resources, whose hash a kept path takes.
          providers: sortedRecord(Object.entries(staged.providers ?? {}).filter(([dep]) => resources.has(dep))),
        }),
  }
}
