// The preview of a collection (wave 06, sections 6.5 to 6.8), and the path a regeneration shares
// with it. A first generation is a preview where every element is new: one complete session renders
// everything. An update enumerates the target version (a session with `targets: []`), reads the
// resource graph and the source fingerprints from its jar, plans, then renders only the elements to
// render in a targeted session; the renders are compared with the images in place, and the new and
// changed ones are staged in NEW/ and UPDATED/ with their difference images, next to the plan, a
// report and a history line. LIBRARY/ is never touched; an interrupted preview resumes where it
// stopped; a failed render keeps the image in place and is `failed` in the plan.
//
// Wave U6A (D-211, D-216, D-217): a collection with resource packs is previewed only with a game
// prepared with exactly those packs (GameAccess.environment); its resource graph and fingerprints
// read the packs above the jar, its settings fingerprint covers the packs (any change renders every
// element again) and its graph is 1.1 with `sources` and `providers`. A collection without packs
// reads the jar alone and writes exactly the files of before the wave.
//
// Wave U6B (D-219, D-224): a collection with Fabric mods is previewed only with a game prepared with
// exactly those mods, as a set (assertEnvironment); the mods' layers lie between the packs and the jar
// when a mod loads mod resources; the settings fingerprint covers the mods; the files are 1.1 and name
// mod sources. A collection without mods writes exactly the files of wave U6A.
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import {
  type AgentRevision,
  type AssetCategory,
  type AssetIndex,
  type AssetRecord,
  assetKey,
  type CameraPreset,
  assetKeyFromTargetKey,
  type CollectionManifest,
  FILE_FORMATS,
  type Fingerprints,
  GAME_SOURCE_ID,
  type HistoryOperation,
  type InventoryEntry,
  type JobRecord,
  libraryAssetPath,
  type ModRef,
  metadataFilePath,
  NEW_DIR,
  operationId,
  type PlanEntry,
  type RenderCacheBucket,
  type RenderCacheEntry,
  type RenderCacheKey,
  type RenderRequest,
  type RenderSettings,
  type RenderType,
  type ReportKind,
  type ResourceGraph as ResourceGraphFile,
  type ResourcePackRef,
  resourceGraphFormatVersion,
  type SessionManifest,
  targetKeyFromAssetKey,
  UPDATED_DIR,
  type UpdateMode,
  type UpdatePlan,
  updatePlanFormatVersion,
  updatePlanPath,
  UpdatePlanSchema,
} from '@mas/contracts'
import { buildReport } from '../diff/reportWriter.ts'
import { expectedFailuresOf } from './expectedFailures.ts'
import { environmentSources } from '../environments/environment.ts'
import { openModLayers } from '../environments/modLayers.ts'
import { openEnvironmentLayers } from '../environments/packLayers.ts'
import type { OpenedLayers } from '../environments/types.ts'
import {
  applyRenderResults,
  type PlanAlert,
  planAlerts,
  type PlanRenderOutcome,
  type PlanTarget,
  planUpdate,
  stagingOperations,
  UpdatePlanError,
} from '../diff/updatePlanner.ts'
import { compareImageBuffers } from '../imaging/imageComparer.ts'
import { decideCategory, readCategoryOverridesFile } from '../library/categories.ts'
import {
  assetEntityFor,
  assetMetaFor,
  buildAssetRecord,
  ImageFactsError,
  imageFacts,
  readCollectionIndex,
} from '../library/indexBuilder.ts'
import { assertPathsAssigned, assignPaths, PathCollisionError } from '../library/naming.ts'
import { profileKeepsCategory, renderRequestFor } from '../library/profiles.ts'
import { listStagedVersions, readUpdatePlan, stageDiffImage, stageImage } from '../library/staging.ts'
import { runTransaction, type TransactionStep } from '../library/transaction.ts'
import { errorCode } from '../platform/atomicWrite.ts'
import { safeJoin } from '../platform/safePath.ts'
import { canonicalJson, fingerprintTargets, renderSettingsDigest } from '../resources/fingerprinter.ts'
import { type LayeredResources, type LayerSource, layerResources } from '../resources/layeredSource.ts'
import { buildResourceGraph, openVersionResources, type ResourceTarget } from '../resources/resourceGraph.ts'
import { jobKey, planRender } from '../session/renderPlan.ts'
import { RenderRunError, type RenderRunFailure, runRender } from '../session/renderRun.ts'
import { readSessionManifest, sessionManifestPath } from '../session/sessionStore.ts'
import {
  assertEnvironment,
  assertGameVersion,
  freeReportFiles,
  isPendingStaging,
  jsonText,
  loadCollectionHistory,
  pathExists,
  readFingerprintsFile,
  reportAndHistorySteps,
  reportProgress,
  sessionPrefix,
  shortDigest,
  stagedImageCount,
  stagedMetadataPaths,
  WORKFLOW_IMAGE_DECODER,
  type WorkflowContext,
  withCollectionChange,
} from './context.ts'
import {
  cacheableEntry,
  cacheCheckSample,
  type OpenedRenderCache,
  openRenderCache,
  type RenderCacheItem,
  renderCacheKey,
  renderCacheUseOf,
} from './renderCache.ts'
import {
  type GameAccess,
  type PreviewOptions,
  type PreviewResult,
  type RegenerateOptions,
  WorkflowError,
  type WorkflowEnv,
  type WorkflowStage,
} from './types.ts'

/** What a preview or a regeneration asks for, once the options are read. */
interface PreviewRequest {
  readonly library: PreviewOptions['library']
  readonly collection: string
  readonly game: GameAccess
  readonly full: boolean
  readonly latestVersion: string | null
  /** Null for a preview; the keys and categories for a regeneration (at least one non-null). */
  readonly scope: { readonly keys: string[] | null; readonly categories: AssetCategory[] | null } | null
}

/** One element of the enumeration, as the plan sees it. */
interface EnumeratedTarget {
  readonly key: string
  readonly render: ResourceTarget['render']
  readonly entry: InventoryEntry
  readonly camera: CameraPreset
}

const REPORT_KIND: { readonly [M in UpdateMode]: ReportKind & HistoryOperation } = {
  generation: 'generation',
  update: 'preview',
  regeneration: 'regeneration',
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/** A preview of the version `game` prepares; the first one of a collection is its generation. */
export async function previewCollection(options: PreviewOptions, env: WorkflowEnv): Promise<PreviewResult> {
  return runPreview(
    {
      library: options.library,
      collection: options.collection,
      game: options.game,
      full: options.full === true,
      latestVersion: options.latestVersion ?? null,
      scope: null,
    },
    env,
  )
}

/** The scope of a regeneration, checked: at least one key or one category. */
export function regenerationScope(scope: RegenerateOptions['scope']): NonNullable<PreviewRequest['scope']> {
  const keys = scope.keys === null || scope.keys === undefined || scope.keys.length === 0 ? null : [...scope.keys]
  const categories =
    scope.categories === null || scope.categories === undefined || scope.categories.length === 0
      ? null
      : [...scope.categories]
  if (keys === null && categories === null) {
    throw new WorkflowError('invalid-input', 'a regeneration names the elements to render: give keys or categories')
  }
  return { keys, categories }
}

/** The path shared by a preview and a regeneration (regenerate.ts). */
export async function runPreview(request: PreviewRequest, env: WorkflowEnv): Promise<PreviewResult> {
  const id = request.collection
  reportProgress(env, id, 'opening')
  const attempted = request.scope === null ? `preview ${request.game.version}` : 'regenerate elements'
  return withCollectionChange(request.library, id, attempted, env, async (context) => {
    const startedAt = context.now()
    const manifest = context.manifest
    const regeneration = request.scope !== null
    if (regeneration && manifest.revision === 0) {
      throw new WorkflowError(
        'invalid-input',
        `the collection "${id}" was never integrated: make its first generation with a preview`,
      )
    }
    assertGameVersion(manifest, request.game, regeneration)
    assertEnvironment(manifest, request.game)
    const mode: UpdateMode = regeneration ? 'regeneration' : manifest.revision === 0 ? 'generation' : 'update'
    const waiting = await waitingPlan(context, request, mode)
    const run = new PreviewRun(context, request, env, mode)
    const staged = await run.execute(waiting)
    return run.finish(staged, startedAt, waiting !== null || run.resumedSession, context.handle.recovery)
  })
}

/**
 * What waits in the staging area: refuses a preview of another version (stale), a preview of this
 * version already rendered, leftover images; returns the plan of an interrupted preview to resume.
 */
async function waitingPlan(
  context: WorkflowContext,
  request: PreviewRequest,
  mode: UpdateMode,
): Promise<UpdatePlan | null> {
  const version = request.game.version
  const staged = await listStagedVersions(context.dir)
  const others = staged.filter((item) => item.minecraftVersion !== version && isPendingStaging(item))
  if (others.length > 0) {
    const versions = others.map((item) => item.minecraftVersion).sort(compareText)
    throw new WorkflowError(
      'stale-preview',
      `the collection "${context.manifest.id}" has a preview of ${versions.join(', ')} waiting: integrate it or discard it before a ${mode === 'regeneration' ? 'regeneration' : `preview of ${version}`}`,
      versions,
    )
  }
  const same = staged.find((item) => item.minecraftVersion === version)
  if (same === undefined) return null
  if (same.planProblem !== null) {
    throw new WorkflowError(
      'plan-state',
      `the plan of ${version} in "${context.manifest.id}" cannot be read (${same.planProblem}): discard the staging area of ${version}`,
      [version],
    )
  }
  const status = same.plan?.status ?? null
  if (status === 'planned' || status === 'rendering') {
    const plan = await readUpdatePlan(context.dir, version)
    if (plan === null) throw new WorkflowError('plan-state', `the plan of ${version} disappeared`, [version])
    const scope = request.scope ?? { keys: null, categories: null }
    const sameScope =
      canonicalJson(plan.scope) ===
      canonicalJson({
        keys: scope.keys === null ? null : [...new Set(scope.keys)].sort(compareText),
        categories: scope.categories,
      })
    const sameAgent =
      plan.agent.current.family === request.game.agent.family &&
      plan.agent.current.renderRevision === request.game.agent.renderRevision
    if (
      plan.mode !== mode ||
      plan.full !== request.full ||
      (mode === 'regeneration' && !sameScope) ||
      !sameAgent ||
      plan.collection.revision !== context.manifest.revision
    ) {
      throw new WorkflowError(
        'resume-mismatch',
        `an interrupted ${plan.mode} of ${version} waits in "${context.manifest.id}" with other options: run it again as it was, or discard it`,
        [version],
      )
    }
    return plan
  }
  if (status === 'staged') {
    throw new WorkflowError(
      'preview-exists',
      `the ${version} preview of "${context.manifest.id}" is rendered already: decide and integrate it, or discard it`,
      [version],
    )
  }
  if (stagedImageCount(same) > 0) {
    throw new WorkflowError(
      'staging-not-empty',
      `images of an earlier preview of ${version} are still staged in "${context.manifest.id}" (${stagedImageCount(same)}): discard them first`,
      [version],
    )
  }
  return null
}

/** A render session run to its end, or the refusal that says why not. */
interface SessionOutcome {
  readonly id: string
  readonly dir: string
  readonly manifest: SessionManifest
}

class PreviewRun {
  private readonly id: string
  private readonly game: GameAccess
  private readonly profile: CollectionManifest['profile']
  private readonly request: RenderRequest
  private readonly prefix: string
  private enumerationMs: number | null = null
  private renderMs: number | null = null
  private compareMs: number | null = null
  /** True once a session left by an interruption was continued (an interrupted generation has no plan yet). */
  resumedSession = false
  /** The render cache, open during execute (D-235); null without one, or while it is cleaned. */
  private cache: OpenedRenderCache | null = null
  private readonly context: WorkflowContext
  private readonly ask: PreviewRequest
  private readonly env: WorkflowEnv
  private readonly mode: UpdateMode

  constructor(context: WorkflowContext, ask: PreviewRequest, env: WorkflowEnv, mode: UpdateMode) {
    this.context = context
    this.ask = ask
    this.env = env
    this.mode = mode
    this.id = context.manifest.id
    this.game = ask.game
    this.profile = context.manifest.profile
    this.request = renderRequestFor(context.manifest.profile, ask.game.version)
    this.prefix = sessionPrefix(context.dir, context.manifest.id)
  }

  /**
   * Plans (or takes the plan waiting), renders, compares and stages: the plan, staged. Wave U7
   * (D-235): with a render cache (GameAccess.renderCache) the cache is held open for the whole time
   * (a cleaning is refused meanwhile), images of a matching bucket are served, and the images rendered
   * and staged are added to it. A full preview or a regeneration (every element asked for a fresh
   * render: nothing can be served nor stored) does not open the cache at all: the flow of before the
   * wave, plan 1.0.
   */
  async execute(waiting: UpdatePlan | null): Promise<UpdatePlan> {
    const access = this.ask.full || this.mode === 'regeneration' ? undefined : this.game.renderCache
    this.cache = access === undefined ? null : await openRenderCache(access, { onWarning: (text) => this.warn(text) })
    try {
      return await this.executeWithCache(waiting)
    } finally {
      await this.cache?.release()
      this.cache = null
    }
  }

  private async executeWithCache(waiting: UpdatePlan | null): Promise<UpdatePlan> {
    const previousIndex = this.mode === 'generation' ? null : await this.previousIndex()
    let plan = waiting
    let session: SessionOutcome | null = null
    if (this.mode === 'generation' && !(await this.generationFromCache(plan))) {
      // One session enumerates and renders everything.
      const generationId = plan?.sessions.render ?? (await this.generationSessionId())
      session = await this.runSession(generationId, undefined, 'rendering')
      plan ??= await this.plan(session, previousIndex, session.id, session.id)
    } else if (plan === null) {
      // An update, or a first generation with a bucket of the render cache (D-235): the enumeration
      // first, then a targeted render of what the cache does not serve and of its check sample.
      const enumeration = await this.runSession(await this.freeSessionId('enumeration'), [], 'enumerating')
      const created = this.context.now()
      const toRender = await this.provisionalRenderSession(created)
      plan = await this.plan(enumeration, previousIndex, enumeration.id, toRender)
    }
    const renderSession = plan.sessions.render
    const served = new Set(plan.entries.filter((entry) => entry.cached === true).map((entry) => entry.key))
    const checked = new Set(plan.cache?.checkKeys ?? [])
    let keys = plan.entries
      .filter((entry) => entry.toRender && (!served.has(entry.key) || checked.has(entry.key)))
      .map((entry) => entry.key)
    // Resumed after a cache mismatch (D-235, recorded by serve): the targeted session renders what it
    // was asked, the elements the cache was to serve go to the session of what is no longer served.
    const mismatchResumed = (plan.cache?.mismatches.length ?? 0) > 0 && renderSession !== null
    let uncached: string[] = []
    if (mismatchResumed) {
      const asked = await this.sessionTargets(renderSession)
      if (asked !== null) {
        uncached = keys.filter((key) => !asked.has(key))
        keys = keys.filter((key) => asked.has(key))
      }
      this.warn(
        `render cache: this preview resumes after ${plan.cache?.mismatches.length ?? 0} checked image(s) differed from the game's render: nothing is served, every element is rendered`,
      )
    }
    if (session === null && keys.length > 0 && renderSession !== null) {
      session = await this.runSession(renderSession, keys.map(targetKeyFromAssetKey), 'rendering')
    }
    reportProgress(this.env, this.id, 'comparing')
    const started = performance.now()
    let outcomes =
      session === null
        ? new Map<string, PlanRenderOutcome>()
        : await this.outcomes(plan, session, previousIndex, new Set(keys))
    for (const [key, outcome] of await this.renderUncached(plan, uncached, previousIndex)) outcomes.set(key, outcome)
    if (served.size > 0) ({ plan, outcomes } = await this.serve(plan, outcomes, session, previousIndex))
    this.compareMs = performance.now() - started
    let staged: UpdatePlan
    try {
      staged = applyRenderResults(plan, outcomes, this.thresholds(), {
        now: this.context.now(),
        renderSession: renderSession,
      })
    } catch (error) {
      if (error instanceof UpdatePlanError) throw new WorkflowError('plan-state', error.message, [], { cause: error })
      throw error
    }
    await this.stage(staged, outcomes)
    await this.fillCache(plan, staged, outcomes)
    return staged
  }

  /** Writes the staged plan, the report and the history line in one transaction. */
  async finish(
    plan: UpdatePlan,
    startedAt: Date,
    resumed: boolean,
    recovery: PreviewResult['recovery'],
  ): Promise<PreviewResult> {
    reportProgress(this.env, this.id, 'reporting')
    const manifest = this.context.manifest
    const kind = REPORT_KIND[this.mode]
    const at = this.context.now()
    const files = await freeReportFiles(this.context.dir, kind, at, plan.toVersion)
    const report = buildReport({
      kind,
      id: files.id,
      collection: { id: manifest.id, name: manifest.name, kind: manifest.kind, revision: manifest.revision },
      generator: this.env.generator,
      startedAt,
      finishedAt: at,
      durations: { enumerationMs: this.enumerationMs, renderMs: this.renderMs, compareMs: this.compareMs },
      plan,
      latestVersion: this.ask.latestVersion,
      // D-248: the failures acknowledged as expected are marked in the report, still failures.
      expectedFailures: await expectedFailuresOf(this.context.dir),
    })
    const counts = plan.counts
    const steps: TransactionStep[] = [
      { op: 'write', to: updatePlanPath(plan.toVersion), data: jsonText(UpdatePlanSchema.parse(plan)) },
      ...(await reportAndHistorySteps(
        this.context.dir,
        files,
        report,
        {
          at: at.toISOString(),
          operation: kind,
          revision: manifest.revision,
          minecraftVersion: plan.toVersion,
          summary: `${kind} of ${plan.toVersion}: ${counts.new} new, ${counts.updated} updated, ${counts.removed} removed, ${counts.failed} failed`,
          summaryCode: kind,
          summaryParams: {
            version: plan.toVersion,
            new: counts.new,
            updated: counts.updated,
            removed: counts.removed,
            failed: counts.failed,
          },
        },
        this.env,
      )),
    ]
    await runTransaction(
      this.context.handle,
      { operation: 'report', steps, minecraftVersion: plan.toVersion },
      { now: this.context.now },
    )
    const alerts: PlanAlert[] = planAlerts(plan, { latestVersion: this.ask.latestVersion })
    const cache = renderCacheUseOf(plan)
    return {
      collection: manifest.id,
      mode: this.mode,
      fromVersion: plan.fromVersion,
      toVersion: plan.toVersion,
      plan,
      planPath: updatePlanPath(plan.toVersion),
      counts,
      report: files,
      alerts,
      resumed,
      sessions: { enumeration: plan.sessions.enumeration, render: plan.sessions.render },
      ...(cache === undefined ? {} : { cache }),
      recovery,
    }
  }

  private thresholds() {
    const { maxChannelDelta, maxDifferentPixelsPercent } = this.profile.compare
    return { maxChannelDelta, maxDifferentPixelsPercent }
  }

  private warn(message: string): void {
    ;(this.env.logger ?? this.game.logger)?.warn(message)
  }

  // ---- The render cache shared across collections (wave U7, D-235) ------------------------------------

  /** The bucket key of one render type of this preview: the game, its agent, the settings asked, the environment. */
  private cacheKey(render: RenderType): RenderCacheKey | null {
    const access = this.game.renderCache
    if (access === undefined) return null
    const environment = this.game.environment ?? null
    return renderCacheKey(
      access,
      {
        minecraftVersion: this.game.version,
        settings: this.request.settings,
        resourcePacks: environment?.packs.map((pack) => pack.ref.sha256) ?? [],
        mods: environment?.mods?.map((mod) => mod.ref.sha256) ?? [],
      },
      render,
    )
  }

  /** The buckets of this preview's context that exist and are not refused, by render type. */
  private async cacheBuckets(): Promise<Map<RenderType, RenderCacheBucket>> {
    const found = new Map<RenderType, RenderCacheBucket>()
    if (this.cache === null) return found
    for (const render of this.request.kinds) {
      const key = this.cacheKey(render)
      const bucket = key === null ? null : await this.cache.bucket(key)
      if (bucket !== null) found.set(render, bucket)
    }
    return found
  }

  /**
   * Whether a first generation takes the path of an update (enumeration, then a targeted render): a
   * plan waiting from such a path (its enumeration is not its render session), or, before any plan,
   * a bucket of the cache matching this context and no generation session left by an interruption to
   * resume. Otherwise the one-session generation of before the wave, unchanged.
   */
  private async generationFromCache(waiting: UpdatePlan | null): Promise<boolean> {
    if (waiting !== null) return waiting.sessions.enumeration !== waiting.sessions.render
    if (this.cache === null) return false
    if (await pathExists(path.join(this.game.sessionsDir, await this.generationSessionId()))) return false
    return (await this.cacheBuckets()).size > 0
  }

  /**
   * The plan with the elements the cache serves (`cached`) and its check sample, when a bucket of this
   * context serves at least one element; the plan unchanged (format 1.0, no `cache`) otherwise.
   */
  private async withCache(plan: UpdatePlan): Promise<UpdatePlan> {
    const buckets = await this.cacheBuckets()
    if (buckets.size === 0) return plan
    const served = plan.entries
      .filter((entry) => {
        const fingerprint = entry.fingerprint.new
        const bucket = buckets.get(entry.render)
        return (
          cacheableEntry(entry) &&
          fingerprint !== null &&
          bucket !== undefined &&
          Object.hasOwn(bucket.entries, fingerprint)
        )
      })
      .map((entry) => entry.key)
    // Nothing served means nothing checked (R-1): the plan stays as without a cache.
    if (served.length === 0) return plan
    const servedKeys = new Set(served)
    const servedByBucket = new Map<string, string[]>()
    for (const entry of plan.entries) {
      const bucketId = buckets.get(entry.render)?.bucketId
      if (!servedKeys.has(entry.key) || bucketId === undefined) continue
      const keys = servedByBucket.get(bucketId) ?? []
      keys.push(entry.key)
      servedByBucket.set(bucketId, keys)
    }
    const cache = {
      bucketIds: [...new Set([...buckets.values()].map((bucket) => bucket.bucketId))].sort(compareText),
      checkKeys: cacheCheckSample(
        servedByBucket,
        this.profile.compare.controlSamplePercent,
        `${plan.controlSample.seed}:render-cache`,
      ),
      mismatches: [],
    }
    const entries = plan.entries.map((entry): PlanEntry =>
      servedKeys.has(entry.key) ? { ...entry, cached: true } : entry,
    )
    return UpdatePlanSchema.parse({
      ...plan,
      formatVersion: updatePlanFormatVersion({ cache }),
      cache,
      entries,
    } satisfies UpdatePlan)
  }

  /**
   * The outcomes of the elements served by the cache. Each checked element was rendered by the game:
   * its bytes must be the cached ones (SHA-256). Any mismatch: the buckets that served are refused and
   * nothing is served (every served element is rendered in a session of its own); a check that could
   * not be made (its render failed, its bucket or image is gone) serves nothing either, without refusing.
   * Otherwise each element not checked gets its cached image, measured and compared like a render; an
   * image gone meanwhile is rendered. Returns the plan with `cached` and `cache.mismatches` as they ended.
   */
  private async serve(
    plan: UpdatePlan,
    rendered: Map<string, PlanRenderOutcome>,
    session: SessionOutcome | null,
    previousIndex: AssetIndex | null,
  ): Promise<{ plan: UpdatePlan; outcomes: Map<string, PlanRenderOutcome> }> {
    const outcomes = new Map(rendered)
    const checked = new Set(plan.cache?.checkKeys ?? [])
    const buckets = await this.cacheBuckets()
    const cachedEntry = (entry: PlanEntry): RenderCacheEntry | null => {
      const bucket = buckets.get(entry.render)
      const fingerprint = entry.fingerprint.new
      if (bucket === undefined || fingerprint === null || !Object.hasOwn(bucket.entries, fingerprint)) return null
      return bucket.entries[fingerprint] ?? null
    }
    const servedEntries = plan.entries.filter((entry) => entry.cached === true)
    const mismatches: string[] = []
    let unverified = false
    for (const entry of servedEntries) {
      if (!checked.has(entry.key)) continue
      const expected = cachedEntry(entry)
      const outcome = outcomes.get(entry.key)
      if (expected === null || outcome === undefined || outcome.status !== 'rendered') unverified = true
      else if (outcome.staged.sha256 !== expected.sha256) mismatches.push(entry.key)
    }
    // Recorded before the render of what is no longer served: a cut there is resumed knowing it.
    if (mismatches.length > 0) await this.recordMismatches(plan, mismatches)
    const usedBuckets = new Set<string>()
    for (const entry of servedEntries) {
      const id = buckets.get(entry.render)?.bucketId
      if (id !== undefined) usedBuckets.add(id)
    }
    if (mismatches.length > 0) {
      // A refusal that cannot be written (write lock busy, damaged bucket, file not replaceable) is
      // told, never fatal: nothing is served in this preview either way.
      try {
        await this.cache?.refuse(
          [...usedBuckets],
          {
            key: mismatches[0] ?? '',
            reason: `the game rendered other bytes than the cached image for ${mismatches.length} checked element(s)`,
          },
          this.context.now(),
        )
      } catch (error) {
        this.warn(
          `render cache: the bucket(s) ${[...usedBuckets].sort(compareText).join(', ')} could not be refused (${(error as Error).message}): they may be served again, and checked again`,
        )
      }
      this.warn(
        `render cache: ${mismatches.length} checked image(s) differed from the game's render (${mismatches.join(', ')}): nothing is served, every element is rendered and the bucket is refused`,
      )
    } else if (unverified) {
      this.warn('render cache: the check sample could not be rendered or found: nothing is served in this preview')
    }
    const serveNothing = mismatches.length > 0 || unverified
    const enumerated = session === null ? new Map<string, InventoryEntry>() : this.enumeratedEntries(session)
    const previous = previousRecords(previousIndex)
    const fallback: PlanEntry[] = []
    const kept = new Set<string>()
    for (const entry of servedEntries) {
      if (checked.has(entry.key)) {
        if (!serveNothing) kept.add(entry.key)
        continue
      }
      const expected = serveNothing || this.cache === null ? null : cachedEntry(entry)
      const image = expected === null || this.cache === null ? null : await this.cache.image(expected)
      const element = enumerated.get(entry.key)
      if (image === null || element === undefined) {
        fallback.push(entry)
        continue
      }
      outcomes.set(
        entry.key,
        await this.imageOutcome(entry, image.file, image.data, element, previous.get(entry.key), null),
      )
      kept.add(entry.key)
    }
    const uncached = fallback.map((entry) => entry.key)
    for (const [key, outcome] of await this.renderUncached(plan, uncached, previousIndex)) outcomes.set(key, outcome)
    const entries = plan.entries.map((entry): PlanEntry => (kept.has(entry.key) ? entry : withoutCached(entry)))
    const next = UpdatePlanSchema.parse({
      ...plan,
      ...(plan.cache === undefined ? {} : { cache: { ...plan.cache, mismatches: [...mismatches].sort(compareText) } }),
      entries,
    } satisfies UpdatePlan)
    return { plan: next, outcomes }
  }

  /**
   * Renders in a session of its own (`<render session>-uncached`) the elements the cache was to serve
   * and no longer serves; nothing to do without keys.
   */
  private async renderUncached(
    plan: UpdatePlan,
    keys: readonly string[],
    previousIndex: AssetIndex | null,
  ): Promise<Map<string, PlanRenderOutcome>> {
    if (keys.length === 0) return new Map()
    const id = `${plan.sessions.render ?? (await this.freeSessionId('render'))}-uncached`
    const again = await this.runSession(id, keys.map(targetKeyFromAssetKey), 'rendering')
    return this.outcomes(plan, again, previousIndex, new Set(keys))
  }

  /**
   * The elements a render session was asked (its manifest's targets), or null when it never started.
   * A preview resumed after a cache mismatch renders again exactly what its targeted session was asked.
   */
  private async sessionTargets(sessionId: string): Promise<Set<string> | null> {
    const dir = path.join(this.game.sessionsDir, sessionId)
    if (!(await pathExists(sessionManifestPath(dir)))) return null
    const targets = (await readSessionManifest(dir)).request.targets
    return targets === undefined ? null : new Set(targets.map(assetKeyFromTargetKey))
  }

  /**
   * Writes the plan waiting (status `rendering`) with the check's mismatches, before the render of
   * what the cache no longer serves: a preview cut during that render and resumed still knows that
   * the cache gave other bytes, and reports it.
   */
  private async recordMismatches(plan: UpdatePlan, mismatches: readonly string[]): Promise<void> {
    if (plan.cache === undefined) return
    const recorded = UpdatePlanSchema.parse({
      ...plan,
      cache: { ...plan.cache, mismatches: [...mismatches].sort(compareText) },
      entries: plan.entries.map(withoutCached),
    } satisfies UpdatePlan)
    await runTransaction(
      this.context.handle,
      {
        operation: 'metadata',
        steps: [{ op: 'write', to: updatePlanPath(plan.toVersion), data: jsonText(recorded) }],
        minecraftVersion: plan.toVersion,
      },
      { now: this.context.now },
    )
  }

  /**
   * Adds to the cache the images the game rendered in this preview and that were staged, for the
   * elements the cache may hold (cacheableEntry, judged on the plan before the render); never those
   * served by the cache. A failure to write the cache is told, never fatal: the collection does not
   * depend on it.
   */
  private async fillCache(
    planned: UpdatePlan,
    staged: UpdatePlan,
    outcomes: ReadonlyMap<string, PlanRenderOutcome>,
  ): Promise<void> {
    if (this.cache === null) return
    const eligible = new Set(
      planned.entries.filter((entry) => cacheableEntry(entry) && entry.cached !== true).map((entry) => entry.key),
    )
    const byRender = new Map<RenderType, RenderCacheItem[]>()
    for (const entry of staged.entries) {
      const outcome = outcomes.get(entry.key)
      const fingerprint = entry.fingerprint.new
      if (!eligible.has(entry.key) || entry.staged === null || fingerprint === null) continue
      if (outcome === undefined || outcome.status !== 'rendered') continue
      const items = byRender.get(entry.render) ?? []
      items.push({
        fingerprint,
        key: entry.key,
        data: await readFile(outcome.staged.path),
        width: outcome.record.width,
        height: outcome.record.height,
      })
      byRender.set(entry.render, items)
    }
    for (const [render, items] of byRender) {
      const key = this.cacheKey(render)
      if (key === null) continue
      try {
        const result = await this.cache.store(key, items, this.context.now())
        if (result.refused) {
          this.warn(
            `render cache: the bucket ${result.bucketId} held other bytes for an element rendered again: it is refused`,
          )
        }
      } catch (error) {
        this.warn(`render cache: the images of this preview could not be added (${(error as Error).message})`)
      }
    }
  }

  private async previousIndex(): Promise<AssetIndex> {
    const index = await readCollectionIndex(this.context.dir)
    if (index === null) {
      throw new WorkflowError(
        'plan-state',
        `the collection "${this.id}" is at revision ${this.context.manifest.revision} but has no LIBRARY/index.json`,
      )
    }
    return index
  }

  // ---- Sessions ------------------------------------------------------------------------------------

  /**
   * The session of a first generation: named after the request, the agent and the history of the
   * collection, so that an interrupted generation resumes its session while a generation made again
   * after a discard renders afresh. With packs or mods, also after the environment (D-216; its id
   * covers the mods, D-223): an interrupted
   * generation has no plan yet, so nothing stops its packs from changing, and its images must not
   * mix two environments. Without packs the name is the one of before the wave.
   */
  private async generationSessionId(): Promise<string> {
    const history = await loadCollectionHistory(this.context.dir)
    const environment = this.game.environment ?? null
    const digest = shortDigest(
      canonicalJson({
        request: this.request,
        agent: this.game.agent,
        operations: history?.operations.length ?? 0,
        ...(environment === null ? {} : { environment: environment.id }),
      }),
    )
    return `${this.prefix}-generation-${this.game.version}-${digest}`
  }

  /** A session name not used yet under GameAccess.sessionsDir. */
  private async freeSessionId(kind: string, at: Date = this.context.now()): Promise<string> {
    for (let attempt = 1; attempt <= 1000; attempt++) {
      const id = `${this.prefix}-${operationId(kind, at, this.game.version, attempt)}`
      if (!(await pathExists(path.join(this.game.sessionsDir, id)))) return id
    }
    throw new WorkflowError('invalid-input', `no free session name for a ${kind} of ${this.id}`)
  }

  /** The name the targeted render session will take (written into the plan before it starts). */
  private async provisionalRenderSession(at: Date): Promise<string> {
    return this.freeSessionId('render', at)
  }

  /**
   * Runs (or resumes) a session: `targets` undefined renders everything the request keeps, `[]`
   * only enumerates. Refuses a failed or stopped session and an agent other than the one announced.
   */
  private async runSession(
    sessionId: string,
    targets: string[] | undefined,
    stage: WorkflowStage,
  ): Promise<SessionOutcome> {
    const dir = path.join(this.game.sessionsDir, sessionId)
    const resume = await pathExists(sessionManifestPath(dir))
    if (resume) this.resumedSession = true
    const request: RenderRequest = targets === undefined ? this.request : { ...this.request, targets }
    const run = this.game.run ?? {}
    const started = performance.now()
    let result: Awaited<ReturnType<typeof runRender>>
    try {
      result = await runRender(
        {
          openSession: (attempt) => this.game.openSession(attempt, dir, sessionId),
          ...(this.game.logger === undefined ? {} : { logger: this.game.logger }),
          ...(run.manifestIntervalMs === undefined ? {} : { manifestIntervalMs: run.manifestIntervalMs }),
          ...(run.abortDrainMs === undefined ? {} : { abortDrainMs: run.abortDrainMs }),
        },
        {
          sessionDir: dir,
          sessionId,
          request,
          resume,
          ...(run.maxAttempts === undefined ? {} : { maxAttempts: run.maxAttempts }),
          ...(this.env.signal === undefined ? {} : { signal: this.env.signal }),
          onProgress: (progress) => reportProgress(this.env, this.id, stage, progress),
        },
      )
    } catch (error) {
      if (error instanceof RenderRunError) {
        throw new WorkflowError(
          error.code === 'resume_mismatch' ? 'resume-mismatch' : 'render-failed',
          `the session ${sessionId} of "${this.id}" cannot run: ${error.message}`,
          [sessionId],
          { cause: error },
        )
      }
      throw error
    }
    const elapsed = performance.now() - started
    if (stage === 'enumerating') this.enumerationMs = elapsed
    else this.renderMs = elapsed
    if (result.failure !== null) {
      throw new WorkflowError('render-failed', renderFailureMessage(sessionId, this.id, result.failure, dir), [
        ...(result.failure.keys ?? []),
      ])
    }
    if (result.manifest.status === 'interrupted') {
      throw new WorkflowError(
        'interrupted',
        `the session ${sessionId} of "${this.id}" was stopped: run the same command again to resume it`,
        [sessionId],
      )
    }
    const announced = result.manifest.agent?.agent ?? null
    if (
      announced === null ||
      announced.family !== this.game.agent.family ||
      announced.renderRevision !== this.game.agent.renderRevision
    ) {
      const seen = announced === null ? 'no agent' : `${announced.family} r${announced.renderRevision}`
      throw new WorkflowError(
        'agent-mismatch',
        `the session ${sessionId} ran ${seen}, not ${this.game.agent.family} r${this.game.agent.renderRevision} as announced`,
        [sessionId],
      )
    }
    if (result.manifest.enumeration === null) {
      throw new WorkflowError('render-failed', `the session ${sessionId} gave no enumeration`, [sessionId])
    }
    return { id: sessionId, dir, manifest: result.manifest }
  }

  // ---- Planning ------------------------------------------------------------------------------------

  /** The elements of an enumeration the profile keeps, with their category and path. */
  private targetsOf(
    manifest: SessionManifest,
    previousIndex: AssetIndex | null,
    overrides: Awaited<ReturnType<typeof readCategoryOverridesFile>>,
  ): { kept: (EnumeratedTarget & { category: AssetCategory; path: string })[] } {
    const entries = manifest.enumeration?.entries ?? []
    const planned = planRender({ ...this.request, targets: undefined }, entries)
    if (planned.collisions.length > 0) {
      throw new WorkflowError(
        'invalid-input',
        `two elements of ${this.game.version} would share a file: ${planned.collisions.map((collision) => JSON.stringify(collision)).join('; ')}`,
      )
    }
    const previous = new Map<string, AssetRecord>((previousIndex?.assets ?? []).map((asset) => [asset.key, asset]))
    const chosen: (EnumeratedTarget & { category: AssetCategory })[] = []
    const relocated = new Set<string>()
    for (const job of planned.jobs) {
      const key = assetKey(job.render, job.entry.id, job.entry.variant, job.camera)
      const old = previous.get(key) ?? null
      const decision = decideCategory(job.entry, job.render, { key, previous: old?.category ?? null, overrides })
      if (!profileKeepsCategory(this.profile, decision.category)) continue
      if (old !== null && decision.category !== old.category) relocated.add(key)
      chosen.push({ key, render: job.render, entry: job.entry, camera: job.camera, category: decision.category })
    }
    const existing = new Map<string, string>()
    for (const [key, record] of previous) if (!relocated.has(key)) existing.set(key, record.path)
    let paths: ReadonlyMap<string, string>
    try {
      paths = assertPathsAssigned(
        assignPaths(
          chosen.map((item) => ({
            render: item.render,
            id: item.entry.id,
            variant: item.entry.variant,
            camera: item.camera,
            category: item.category,
          })),
          existing,
        ),
      )
    } catch (error) {
      if (error instanceof PathCollisionError)
        throw new WorkflowError('invalid-input', error.message, [], { cause: error })
      throw error
    }
    return { kept: chosen.map((item) => ({ ...item, path: paths.get(item.key) ?? '' })) }
  }

  /**
   * Plans from an enumeration session: graph and fingerprints read from the jar (and the packs above
   * it, D-217) with the settings the session used, planUpdate, then one transaction writes the plan
   * (status `rendering`, with the name of its render session) and the target version's fingerprints
   * and graph next to it.
   */
  private async plan(
    enumeration: SessionOutcome,
    previousIndex: AssetIndex | null,
    enumerationSession: string,
    renderSession: string | null,
  ): Promise<UpdatePlan> {
    reportProgress(this.env, this.id, 'planning')
    const dir = this.context.dir
    const generation = this.mode === 'generation'
    const previousFingerprints = generation ? null : await readFingerprintsFile(dir, metadataFilePath('fingerprints'))
    const overrides = await readCategoryOverridesFile(dir)
    const { kept } = this.targetsOf(enumeration.manifest, previousIndex, overrides)
    const settings: RenderSettings = enumeration.manifest.settings
    const resourceTargets: ResourceTarget[] = kept.map((item) => ({
      key: item.key,
      render: item.render,
      entry: item.entry,
      camera: item.camera,
    }))
    const environment = this.game.environment ?? null
    const resources = await openPlanResources(this.game)
    let graph: Awaited<ReturnType<typeof buildResourceGraph>>
    let prints: Awaited<ReturnType<typeof fingerprintTargets>>
    let providers: Record<string, string[]> | null = null
    try {
      graph = await buildResourceGraph(resources.source, this.game.version, resourceTargets)
      prints = await fingerprintTargets(resources.source, graph, resourceTargets, settings, this.game.agent)
      if (resources.layered !== null) providers = packProviders(resources.layered, Object.keys(prints.resources))
    } finally {
      await resources.close()
    }
    const settingsFingerprint = previewSettingsFingerprint(
      this.request.kinds,
      settings,
      environment?.packs.map((pack) => pack.ref) ?? [],
      environment?.mods?.map((mod) => mod.ref) ?? [],
    )
    const targets: PlanTarget[] = kept.map((item) => {
      const print = prints.fingerprints.get(item.key)
      if (print === undefined) throw new WorkflowError('invalid-input', `no fingerprint for ${item.key}`)
      return {
        key: item.key,
        render: item.render,
        id: item.entry.id,
        variant: item.entry.variant,
        camera: item.camera,
        category: item.category,
        path: item.path,
        codeDriven: print.codeDriven,
        reason: print.reason,
        fingerprint: print.fingerprint,
        meta: assetMetaFor(
          item.entry,
          { render: item.render, id: item.entry.id, variant: item.entry.variant, camera: item.camera },
          item.category,
          item.path,
          this.profile.languages,
        ),
      }
    })
    const previousAgent: AgentRevision | null = previousFingerprints?.agent ?? null
    let plan: UpdatePlan
    try {
      plan = planUpdate({
        collection: this.context.manifest,
        previousIndex,
        previousFingerprints,
        toVersion: this.game.version,
        mode: this.mode,
        full: this.ask.full,
        scope: this.ask.scope ?? { keys: null, categories: null },
        agent: {
          current: { family: this.game.agent.family, renderRevision: this.game.agent.renderRevision },
          previous: generation ? null : previousAgent,
        },
        settingsFingerprint: {
          current: settingsFingerprint,
          previous: generation ? null : (previousFingerprints?.settingsFingerprint ?? null),
        },
        targets,
        now: this.context.now(),
        enumerationSession,
      })
    } catch (error) {
      if (error instanceof UpdatePlanError)
        throw new WorkflowError('invalid-input', error.message, [], { cause: error })
      throw error
    }
    // D-235: only a plan rendered by a session of its own may be served from the render cache; the
    // one-session generation has rendered everything already.
    if (enumerationSession !== renderSession) plan = await this.withCache(plan)
    const toRender = plan.entries.some((entry) => entry.toRender)
    const rendering = UpdatePlanSchema.parse({
      ...plan,
      status: 'rendering',
      sessions: { enumeration: enumerationSession, render: toRender ? renderSession : null },
    } satisfies UpdatePlan)

    const keys = kept.map((item) => item.key).sort(compareText)
    const fingerprints: Fingerprints = {
      format: FILE_FORMATS.fingerprints.format,
      formatVersion: FILE_FORMATS.fingerprints.version,
      minecraftVersion: this.game.version,
      agent: { family: this.game.agent.family, renderRevision: this.game.agent.renderRevision },
      settingsFingerprint,
      entries: Object.fromEntries(
        keys.map((key) => {
          const print = prints.fingerprints.get(key)
          return [
            key,
            {
              fingerprint: print?.fingerprint ?? '',
              codeDriven: print?.codeDriven ?? false,
              reason: print?.reason ?? null,
            },
          ]
        }),
      ),
    }
    const hashes: Record<string, string> = {}
    const entries: ResourceGraphFile['entries'] = {}
    for (const key of keys) {
      const node = graph.nodes.get(key)
      if (node === undefined) continue
      entries[key] = { deps: [...node.deps], codeDriven: node.codeDriven, reason: node.reason }
      for (const dep of node.deps) {
        const sha = prints.resources[dep]
        if (sha !== undefined) hashes[dep] = sha
      }
    }
    // 1.1 only with an environment (D-211; mods, D-224): the sources, and the providers of the paths
    // written that a pack or a mod layer holds. Without one the object has the keys, in the order, of
    // format 1.0.
    const sources = environment === null ? undefined : environmentSources(environment)
    const resourceGraph: ResourceGraphFile = {
      format: FILE_FORMATS.resourceGraph.format,
      formatVersion: resourceGraphFormatVersion({ sources }),
      minecraftVersion: this.game.version,
      epoch: graph.epoch,
      resources: Object.fromEntries(Object.entries(hashes).sort(([a], [b]) => compareText(a, b))),
      entries,
      ...(sources === undefined
        ? {}
        : {
            sources,
            providers: Object.fromEntries(
              Object.entries(providers ?? {})
                .filter(([path]) => Object.hasOwn(hashes, path))
                .sort(([a], [b]) => compareText(a, b)),
            ),
          }),
    }
    const staged = stagedMetadataPaths(this.game.version)
    await runTransaction(
      this.context.handle,
      {
        operation: 'metadata',
        steps: [
          { op: 'write', to: staged.fingerprints, data: jsonText(fingerprints) },
          { op: 'write', to: staged.resourceGraph, data: jsonText(resourceGraph) },
          { op: 'write', to: updatePlanPath(this.game.version), data: jsonText(rendering) },
        ],
        minecraftVersion: this.game.version,
      },
      { now: this.context.now },
    )
    return rendering
  }

  // ---- After the render ----------------------------------------------------------------------------

  /** One outcome per element to render, from the session's jobs and files. */
  private async outcomes(
    plan: UpdatePlan,
    session: SessionOutcome,
    previousIndex: AssetIndex | null,
    only?: ReadonlySet<string>,
  ): Promise<Map<string, PlanRenderOutcome>> {
    const jobs = new Map<string, JobRecord>()
    for (const job of session.manifest.jobs) {
      jobs.set(assetKeyFromTargetKey(jobKeyOf(job)), job)
    }
    const entries = this.enumeratedEntries(session)
    const previous = previousRecords(previousIndex)
    const outcomes = new Map<string, PlanRenderOutcome>()
    for (const entry of plan.entries) {
      if (!entry.toRender || (only !== undefined && !only.has(entry.key))) continue
      outcomes.set(
        entry.key,
        await this.outcome(entry, jobs.get(entry.key), entries.get(entry.key), previous.get(entry.key), session),
      )
    }
    return outcomes
  }

  /** The enumeration entry of every element the request keeps, by asset key. */
  private enumeratedEntries(session: SessionOutcome): Map<string, InventoryEntry> {
    const entries = new Map<string, InventoryEntry>()
    const enumerated = planRender({ ...this.request, targets: undefined }, session.manifest.enumeration?.entries ?? [])
    for (const job of enumerated.jobs) {
      entries.set(assetKey(job.render, job.entry.id, job.entry.variant, job.camera), job.entry)
    }
    return entries
  }

  private async outcome(
    entry: PlanEntry,
    job: JobRecord | undefined,
    enumerated: InventoryEntry | undefined,
    old: AssetRecord | undefined,
    session: SessionOutcome,
  ): Promise<PlanRenderOutcome> {
    const failed = (code: string, message: string): PlanRenderOutcome => ({
      status: 'failed',
      failure: { code, message },
    })
    if (job === undefined || job.status === 'pending') {
      return failed('not_rendered', `the session ${session.id} did not render ${entry.key}`)
    }
    if (job.status !== 'rendered' || job.result === null) {
      return failed(job.failure?.code ?? 'render_failed', job.failure?.message ?? `${entry.key} was not rendered`)
    }
    if (enumerated === undefined) {
      return failed('not_enumerated', `${entry.key} is not in the enumeration of the session ${session.id}`)
    }
    const file = safeJoin(path.resolve(session.dir), ...job.file.split('/'))
    const bytes = await readFile(file)
    return this.imageOutcome(entry, file, bytes, enumerated, old, job.result.scale.pixelsPerBlock)
  }

  /**
   * The outcome of an image of `entry`: rendered by a session, or served from the render cache (D-235)
   * and then measured and compared exactly like a render. `pixelsPerBlock` is the session's scale (entity
   * portraits only; never served from the cache).
   */
  private async imageOutcome(
    entry: PlanEntry,
    file: string,
    bytes: Uint8Array,
    enumerated: InventoryEntry,
    old: AssetRecord | undefined,
    pixelsPerBlock: number | null,
  ): Promise<PlanRenderOutcome> {
    const failed = (code: string, message: string): PlanRenderOutcome => ({
      status: 'failed',
      failure: { code, message },
    })
    let facts: ReturnType<typeof imageFacts>
    try {
      facts = imageFacts(bytes, WORKFLOW_IMAGE_DECODER)
    } catch (error) {
      if (error instanceof ImageFactsError) return failed('no_visual', `${entry.key}: ${error.message}`)
      throw error
    }
    const meta = assetMetaFor(
      enumerated,
      { render: entry.render, id: entry.id, variant: entry.variant, camera: entry.camera },
      entry.category,
      entry.path,
      this.profile.languages,
    )
    const version = this.game.version
    if (entry.render === 'entity' && pixelsPerBlock === null) {
      return failed('not_rendered', `${entry.key}: an entity portrait needs the scale of its session`)
    }
    const record = buildAssetRecord(
      meta,
      facts,
      {
        status: 'active',
        renderedWith: version,
        verifiedWith: version,
        addedIn: version,
        updatedIn: null,
        removedIn: null,
      },
      entry.render === 'entity' && pixelsPerBlock !== null
        ? assetEntityFor(enumerated, entry.camera, pixelsPerBlock)
        : null,
    )
    let comparison: ReturnType<typeof compareImageBuffers> | null = null
    if (entry.class === 'candidate') {
      const inPlace = old === undefined ? null : await this.readLibraryImage(old.path)
      comparison = compareImageBuffers(inPlace ?? new Uint8Array(0), bytes, this.thresholds())
    }
    return { status: 'rendered', staged: { path: file, sha256: facts.sha256 }, comparison, record }
  }

  private async readLibraryImage(relative: string): Promise<Uint8Array | null> {
    try {
      return await readFile(safeJoin(path.resolve(this.context.dir), ...libraryAssetPath(relative).split('/')))
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return null
      throw error
    }
  }

  /** Deposits the new and changed renders and their difference images (library/staging.ts). */
  private async stage(plan: UpdatePlan, outcomes: ReadonlyMap<string, PlanRenderOutcome>): Promise<void> {
    reportProgress(this.env, this.id, 'staging')
    const byKey = new Map(plan.entries.map((entry) => [entry.key, entry]))
    const operations = stagingOperations(plan, outcomes)
    for (const copy of operations.copies) {
      const entry = byKey.get(copy.key)
      if (entry === undefined) continue
      const data = await readFile(copy.from)
      const placed = await stageImage(this.context.handle, {
        area: entry.class === 'new' ? NEW_DIR : UPDATED_DIR,
        minecraftVersion: plan.toVersion,
        path: entry.path,
        data,
      })
      if (placed.file !== copy.to || placed.sha256 !== copy.sha256) {
        throw new WorkflowError(
          'plan-state',
          `${copy.key}: the staged file ${placed.file} is not the one the plan names`,
        )
      }
    }
    for (const diff of operations.diffs) {
      const entry = byKey.get(diff.key)
      if (entry === undefined) continue
      await stageDiffImage(this.context.handle, { minecraftVersion: plan.toVersion, path: entry.path, data: diff.png })
    }
  }
}

// ---- Resources and settings of a plan ----------------------------------------------------------------

/**
 * The `settingsFingerprint` of fingerprints.json: the digest of the settings of each render asked
 * for and, with resource packs, of the ordered packs (their SHA-256, as environmentId; neither a name
 * nor an acceptance changes what the game draws). Any change of the packs or of their order thus
 * renders every element again, then compares it (planUpdate, `settings-changed`; D-216, D-217).
 * Without packs it is the formula of before the wave, byte for byte, so that no collection is
 * rendered again by the update of the application.
 *
 * Wave U6B (D-224): with mods, `{ renders, resourcePacks: [the packs' SHA-256, top first], mods: [their
 * SHA-256, sorted] }`. The mods are a set (Fabric Loader orders them; environmentId too): a change of
 * the set renders every element again, a name or an order does not. Without mods, the formulas above.
 */
export function previewSettingsFingerprint(
  kinds: readonly RenderType[],
  settings: RenderSettings,
  resourcePacks: readonly Pick<ResourcePackRef, 'sha256'>[],
  mods: readonly Pick<ModRef, 'sha256'>[] = [],
): string {
  const renders = kinds.map((render) => [render, renderSettingsDigest(render, settings)])
  const packs = resourcePacks.map((pack) => pack.sha256)
  if (mods.length > 0) {
    return sha256Text(canonicalJson({ renders, resourcePacks: packs, mods: mods.map((mod) => mod.sha256).sort() }))
  }
  if (resourcePacks.length === 0) return sha256Text(canonicalJson(renders))
  return sha256Text(canonicalJson({ renders, resourcePacks: packs }))
}

/** What the resource graph and the fingerprints of a plan read; close it when done. */
export interface PlanResources {
  readonly source: LayerSource
  /** The environment's layers above the jar, or null when the jar is read alone (no environment). */
  readonly layered: LayeredResources | null
  close(): Promise<void>
}

/**
 * The jar of the version prepared, opened as before the wave; with an environment, its layers opened
 * above it, top first, the jar last as GAME_SOURCE_ID: the packs (lot A's layers, D-217), then, only
 * when a mod of the environment loads mod resources (`modResourcesLoaded`, D-224), the mods' layers
 * (openModLayers: the greatest mod id first). Without such a mod the game never reads a mod's assets/,
 * so neither does the plan: a mod's element then has no file and is code-driven, and the render shows
 * what the game draws (its missing-texture checkerboard, refused by the quality checks). NeoForge mods
 * (wave U6C, D-234) always load their resources: every mod file is a layer, the last in FancyModLoader's
 * load order first; the packs stay above them, as for Fabric. That is what the game does only when the
 * instance's options.txt lists `mod_resources` below the user's packs (minecraft/instanceManager.ts):
 * without that entry NeoForge puts the mods above the packs (u6c-N0 Q6). A pack or a mod that cannot be opened (PackLayerError, ModLayerError) stops the plan: nothing is written yet, and what
 * was opened is closed again.
 */
export async function openPlanResources(game: GameAccess): Promise<PlanResources> {
  const jar = await openVersionResources(game.clientJar, game.version)
  const environment = game.environment ?? null
  if (environment === null) return { source: jar, layered: null, close: () => jar.close() }
  const opened: OpenedLayers[] = []
  const closeOpened = async () => {
    const results = await Promise.allSettled(opened.map((layers) => layers.close()))
    await jar.close()
    const failed = results.find((result) => result.status === 'rejected')
    if (failed !== undefined) throw failed.reason
  }
  try {
    opened.push(await openEnvironmentLayers(environment))
    const mods = environment.mods ?? []
    if (environment.modResourcesLoaded === true && mods.length > 0) {
      // D-234: NeoForge's mods in FancyModLoader's order, which the agent's jar in mods/ takes part in
      // (game.modOrder); Fabric mods exactly as in U6B (no loader, no context).
      opened.push(
        environment.modLoader === 'neoforge'
          ? await openModLayers(mods, 'neoforge', game.modOrder ?? {})
          : await openModLayers(mods),
      )
    }
  } catch (error) {
    await closeOpened().catch(() => undefined)
    throw error
  }
  const layered = layerResources([...opened.flatMap((layers) => layers.layers), { id: GAME_SOURCE_ID, source: jar }])
  return { source: layered, layered, close: closeOpened }
}

/**
 * resource-graph.json 1.1 `providers` (D-211): for each of `paths` that a pack or a mod layer (D-224)
 * holds, every source holding it and not hidden from above, highest priority first (the game too when
 * its jar holds it); the first is the one whose bytes `resources` hashes. A path only the game holds is
 * left out.
 */
function packProviders(layered: LayeredResources, paths: readonly string[]): Record<string, string[]> {
  const providers: Record<string, string[]> = {}
  for (const path of [...paths].sort(compareText)) {
    const held = layered.providers(path)
    if (held.some((id) => id !== GAME_SOURCE_ID)) providers[path] = [...held]
  }
  return providers
}

// ---- Small helpers -----------------------------------------------------------------------------------

const CRASHED = 'the Minecraft client crashed: '

/**
 * The message of a session that failed. Running the same command again resumes it, except after a
 * refusal of Fabric Loader (D-227, U6B R-1): the same mods are refused again, so the message gives the
 * loader's sentence and what to do (change the mods it names; the whole report in the diagnostics).
 */
export function renderFailureMessage(
  sessionId: string,
  collectionId: string,
  failure: RenderRunFailure,
  dir: string,
): string {
  // Wave U6C (D-233): NeoForge's FancyModLoader refusing the launch is the same case.
  const refusedBy =
    failure.crash === 'fabric-loader' ? 'Fabric Loader' : failure.crash === 'neoforge-loader' ? 'NeoForge' : null
  if (failure.code === 'game_crashed' && refusedBy !== null) {
    const said = failure.message.startsWith(CRASHED) ? failure.message.slice(CRASHED.length) : failure.message
    return (
      `the session ${sessionId} of "${collectionId}" failed: ${refusedBy} refused to start the game: ${said}. ` +
      'Running it again changes nothing: fix the mods of the environment (remove or replace the mod the loader names, ' +
      `or import what it needs yourself), then run it again. The whole report: mas environment diagnostics --collection ${collectionId} ` +
      `(Copy diagnostics in the window); the session's files are kept in ${dir}`
    )
  }
  return `the session ${sessionId} of "${collectionId}" failed (${failure.code}): ${failure.message}; its files are kept in ${dir}, run the same command again`
}

/** The entry without its `cached` mark (rendered by the game rather than served). */
function withoutCached(entry: PlanEntry): PlanEntry {
  if (entry.cached === undefined) return entry
  const { cached: _served, ...rest } = entry
  return rest
}

function previousRecords(previousIndex: AssetIndex | null): Map<string, AssetRecord> {
  return new Map<string, AssetRecord>((previousIndex?.assets ?? []).map((asset) => [asset.key, asset]))
}

function jobKeyOf(job: JobRecord): string {
  return jobKey(job.render, job.id, job.variant, job.camera)
}

function sha256Text(text: string): string {
  return shortDigest(text, 64)
}
