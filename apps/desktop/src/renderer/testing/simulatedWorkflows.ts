// The workflows of the simulated engine (wave 08): generation, preview, decisions, integration,
// discard, regeneration and verification of a collection; the Explorer; the images, reports and
// sessions the window opens; the studio; the install and check of a version. Same refusals and
// codes as the real engine (src/engine/*Commands.ts), in the same order, on the synthetic world of
// simulatedWorld.ts. Game operations run one at a time and drive the studio (simulatedStudio.ts).
// Synthetic data only: no game runs, no file is read or written.
import {
  CLI_OUTPUT_SCHEMA_VERSION,
  type HistoryEntry,
  type HistorySummaryCode,
  type HistorySummaryParams,
  type PlanEntry,
  type ReportKind,
  type VersionInstall,
  type VersionStatus,
  type VersionsScan,
} from '@mas/contracts'
import {
  type IpcCommandName,
  type IpcPayload,
  type IpcResult,
  type OperationKind,
  type OperationProgress,
  type OperationStage,
} from '@mas/contracts/ipc'
import {
  compareAssets,
  SCAN_BYTES_PER_VERSION,
  versionsDiffOf,
  SCAN_FILES_PER_VERSION,
  scanPairsOf,
  UNCOMPARABLE_MESSAGE,
  UNCOMPARABLE_VERSION,
} from './simulatedAssetChanges.ts'
import { fakeSha256 } from './simulatedCatalog.ts'
import { previewCacheOf } from './simulatedRenderCache.ts'
import { SimError } from './simulatedErrors.ts'
import { type SimImageResolver, type SimImageSeed } from './simulatedImages.ts'
import {
  integratePlan,
  planCountsOf,
  planRegeneration,
  planUpdate,
  type SimIndex,
  type SimPlan,
} from './simulatedIndex.ts'
import { makeReport, reportDetailOf, reportFilesOf, reportsListOf } from './simulatedReports.ts'
import {
  acrossVersionsOf,
  explorerAssetOf,
  explorerRecordByPath,
  explorerRecordBySha,
  explorerSearchOf,
} from './simulatedSearch.ts'
import { type SimStudio, type StudioJob } from './simulatedStudio.ts'
import {
  AGENT_VERSION,
  catalogEntryOf,
  collectionDir,
  DATA_DIR,
  discardOf,
  findingsOf,
  indexOf,
  installOf,
  integrationOf,
  isoSecond,
  isSupported,
  javaOf,
  join,
  LATEST_RELEASE,
  loaderOf,
  planOf,
  previewOf,
  ready,
  RENDER_REVISION,
  reportId,
  stagedImagesOf,
  stampOf,
  under,
  verificationOf,
  type SimCollection,
  type SimLibrary,
  type SimStaged,
  type SimWorld,
} from './simulatedWorld.ts'

// ---------------------------------------------------------------------------------------------
// What the engine gives the workflows

export interface Step {
  readonly stage: OperationStage
  readonly progress: OperationProgress | null
}

/** Steps of a progress from 0 to `total`, in about `parts` steps. */
export function progressSteps(
  stage: OperationStage,
  total: number,
  unit: OperationProgress['unit'],
  parts: number,
): Step[] {
  const size = Math.max(1, Math.ceil(total / parts))
  const steps: Step[] = []
  for (let done = 0; done < total; done += size) steps.push({ stage, progress: { done, total, unit } })
  steps.push({ stage, progress: { done: total, total, unit } })
  return steps
}

/** The game session a game operation drives (the studio shows it). */
export interface GameRun {
  readonly sessionId: string
  readonly version: string
  readonly family: string
  readonly jobs: readonly StudioJob[]
}

export interface OperationSpec {
  readonly kind: OperationKind
  readonly collectionId: string | null
  readonly steps: readonly Step[]
  /** The result once every step ran; a SimError thrown here fails the operation. */
  readonly finish: () => unknown
  /** Collections whose files the operation changes (library.changed at its end). */
  readonly changes: readonly string[]
  /** The Minecraft version the operation prepares or plays: its instance is locked meanwhile. */
  readonly version: string | null
  /** Other versions whose files it reads or downloads (a check of asset changes): claimed, not locked. */
  readonly versions?: readonly string[]
  /** Called as each step starts (its index), for an operation that does its work step by step. */
  readonly onStep?: (index: number) => void
  /** A game session: it waits for the single game slot (stage `queued`) and drives the studio. */
  readonly game: GameRun | null
}

export interface RunningInfo {
  readonly kind: OperationKind
  readonly collectionId: string | null
  readonly version: string | null
  /** The versions it claims besides `version` (a check of asset changes). */
  readonly versions: readonly string[]
}

export interface WorkflowContext {
  readonly world: SimWorld
  readonly studio: SimStudio
  /** Steps of the `rendering` stage of a game operation (8 by default, about 2.5 s at 300 ms a step). */
  readonly renderSteps?: number
  now(): Date
  libraryDir(): string
  library(): SimLibrary
  /** The collection, or not-found. */
  find(id: string): SimCollection
  /** The collection opened (a cut journal replayed), or not-found, invalid-manifest. */
  open(id: string): SimCollection
  running(): readonly RunningInfo[]
  start(spec: OperationSpec): { operationId: string }
  changed(ids: readonly string[]): void
  /** A line of history: its English sentence, and the code and values the window says it with. */
  history(
    collection: SimCollection,
    operation: HistoryEntry['operation'],
    summary: string,
    report: string | null,
    coded?: { readonly code: HistorySummaryCode; readonly params: HistorySummaryParams },
  ): void
}

/** The files a verification read, as its report says them (simulatedReports, makeReport). */
export const checkedFilesOf = (checkedAssets: number, findings: number): number =>
  Math.max(0, checkedAssets - findings) + 4

type Handler<C extends IpcCommandName> = (payload: IpcPayload<C>) => IpcResult<C>

export type WorkflowCommand =
  | 'library.verify'
  | 'collections.generate'
  | 'collections.integrate'
  | 'collections.discard'
  | 'collections.verify'
  | 'collections.regenerate'
  | 'shell.openImage'
  | 'shell.openReport'
  | 'paths.image'
  | 'paths.report'
  | 'paths.session'
  | 'explorer.search'
  | 'explorer.asset'
  | 'explorer.across'
  | 'thumbnails.ensure'
  | 'updates.preview'
  | 'updates.decide'
  | 'updates.integrationSummary'
  | 'studio.status'
  | 'studio.log'
  | 'reports.list'
  | 'reports.get'
  | 'versions.install'
  | 'versions.verify'
  | 'versions.scan'
  | 'versions.compare'

export type WorkflowHandlers = { readonly [C in WorkflowCommand]: Handler<C> }

export interface SimWorkflows {
  readonly handlers: WorkflowHandlers
  /** Versions a running operation prepares, plays or installs (their instance is locked). */
  lockedVersions(): Set<string>
  /** Where the synthetic images come from (simulatedImages.ts). */
  readonly images: SimImageResolver
}

// ---------------------------------------------------------------------------------------------
// Sizes of the synthetic downloads

const VERSION_FILES = 4_318
const VERSION_BYTES = 412_331_904
const LIBRARIES = 84

const GAME_KINDS: ReadonlySet<OperationKind> = new Set(['generate', 'preview', 'regenerate'])

/** The operations that write the files of a version: no game is prepared for it meanwhile (as the engine). */
const downloadsVersion = (kind: OperationKind): boolean => kind === 'install' || kind === 'scan' || kind === 'compare'

/** The images of a staging area by their path (relative to the collection) and by their SHA-256. */
interface StagedImages {
  readonly byPath: ReadonlyMap<string, SimImageSeed>
  readonly bySha: ReadonlyMap<string, SimImageSeed>
}

const stagedImages = new WeakMap<SimPlan, StagedImages>()
const archivedImages = new WeakMap<SimIndex, ReadonlyMap<string, SimImageSeed>>()

function stagedImagesIn(plan: SimPlan): StagedImages {
  let found = stagedImages.get(plan)
  if (found === undefined) {
    const byPath = new Map<string, SimImageSeed>()
    const bySha = new Map<string, SimImageSeed>()
    for (const entry of plan.entries) {
      if (entry.staged !== null) {
        const seed = { shape: entry.key, colour: entry.staged.sha256 }
        byPath.set(entry.staged.path, seed)
        bySha.set(entry.staged.sha256, seed)
      }
      const diff = entry.comparison?.diffPath ?? null
      if (diff !== null) byPath.set(diff, { shape: entry.key, colour: `diff|${entry.key}`, diff: true })
    }
    found = { byPath, bySha }
    stagedImages.set(plan, found)
  }
  return found
}

function archivedImagesIn(index: SimIndex): ReadonlyMap<string, SimImageSeed> {
  let found = archivedImages.get(index)
  if (found === undefined) {
    const map = new Map<string, SimImageSeed>()
    for (const [key, items] of index.archived) {
      for (const item of items) map.set(item.path, { shape: key, colour: fakeSha256(`archive|${item.path}`) })
    }
    found = map
    archivedImages.set(index, found)
  }
  return found
}

/** The image an area and a path name in a collection, or null when the simulated disk does not hold it. */
function imageIn(collection: SimCollection, area: string, path: string): SimImageSeed | null {
  if (collection.problem !== null) return null
  const index = indexOf(collection)
  if (area === 'LIBRARY') {
    // The demonstration mods' elements (wave U7) are only in the explorer's view of the index.
    const record = index?.byPath.get(path) ?? explorerRecordByPath(collection, path) ?? undefined
    if (record === undefined || collection.missing.has(record.key)) return null
    return { shape: record.key, colour: record.sha256 }
  }
  if (area === 'ARCHIVE') return index === null ? null : (archivedImagesIn(index).get(`ARCHIVE/${path}`) ?? null)
  if (area === 'NEW' || area === 'UPDATED') {
    const staged = collection.staged
    return staged === null ? null : (stagedImagesIn(planOf(staged)).byPath.get(`${area}/${path}`) ?? null)
  }
  return null
}

/** True when integrating the entry puts its image back in LIBRARY/ (a missing file is restored). */
function restores(entry: PlanEntry): boolean {
  if (entry.failure !== null || entry.class === 'failed' || entry.class === 'removed') return false
  return entry.class === 'unchanged' ? entry.toRender : entry.decision === 'accepted'
}

const compareRelease = (a: string, b: string): number | null => {
  const ra = catalogEntryOf(a)?.releaseTime
  const rb = catalogEntryOf(b)?.releaseTime
  return ra === undefined || rb === undefined ? null : Date.parse(ra) - Date.parse(rb)
}

// ---------------------------------------------------------------------------------------------

export function createWorkflows(ctx: WorkflowContext): SimWorkflows {
  const { world, studio } = ctx
  let sessionCount = 0

  const licensed = (): boolean => world.settings.licenseOwnership !== undefined
  const runningOn = (id: string): RunningInfo | undefined => ctx.running().find((item) => item.collectionId === id)
  const setupOf = (collection: SimCollection) => ({ profile: collection.profile, choice: collection.choice })

  // ---- refusals, as the real engine words them

  function frozen(collection: SimCollection, attempted: string): SimError {
    return new SimError(
      'frozen',
      `the collection "${collection.id}" is frozen (${collection.kind}, revision ${collection.revision}): ${attempted} is refused; it can only be read, verified and duplicated`,
    )
  }

  function changeable(id: string, attempted: string): SimCollection {
    const collection = ctx.open(id)
    if (collection.frozen) throw frozen(collection, attempted)
    return collection
  }

  function refuseBusyOn(id: string): void {
    const running = runningOn(id)
    if (running !== undefined) {
      throw new SimError(
        'busy',
        `an operation (${running.kind}) already runs on the collection "${id}": wait for it or cancel it`,
      )
    }
    if (ctx.running().some((item) => item.kind === 'verify' && item.collectionId === null)) {
      throw new SimError('busy', 'the library is being verified: wait for the verification to end')
    }
  }

  function assertNotCleaning(attempted: string): void {
    if (ctx.running().some((item) => item.kind === 'cache-clean')) {
      throw new SimError('busy', `the cache is being cleaned: ${attempted} once the cleaning ends`)
    }
  }

  function assertVersionFree(
    version: string,
    attempted: string,
    blocks: (kind: OperationKind) => boolean = () => true,
  ): void {
    const user = ctx
      .running()
      .find((item) => (item.version === version || item.versions.includes(version)) && blocks(item.kind))
    if (user !== undefined) {
      throw new SimError('busy', `an operation (${user.kind}) uses Minecraft ${version}: ${attempted} once it ends`)
    }
  }

  function assertCanPlay(version: string, attempted: string): void {
    if (!isSupported(version)) {
      throw new SimError('unsupported-version', `no capture agent is built for Minecraft ${version} yet`)
    }
    if (!licensed()) {
      throw new SimError(
        'license-required',
        'Minecraft: Java Edition is downloaded and launched only for people who own it: attest it first',
      )
    }
    assertNotCleaning(attempted)
    assertVersionFree(version, attempted, downloadsVersion)
  }

  function neverGenerated(id: string): SimError {
    return new SimError(
      'invalid-input',
      `the collection "${id}" was never generated: make its first generation from the Collections screen`,
    )
  }

  /** A pending preview of another version goes first; the same version is decided or discarded. */
  function assertStagingFree(collection: SimCollection, version: string, mode: 'preview' | 'regeneration'): void {
    const staged = collection.staged
    if (staged === null) return
    const { id } = collection
    if (staged.version !== version) {
      throw new SimError(
        'stale-preview',
        `the collection "${id}" has a preview of ${staged.version} waiting: integrate it or discard it before a ${
          mode === 'regeneration' ? 'regeneration' : `preview of ${version}`
        }`,
        staged.version,
      )
    }
    throw new SimError(
      'preview-exists',
      `a preview of ${version} waits in the staging area of "${id}": decide on it and integrate it, or discard it`,
    )
  }

  function noPreview(id: string, what: string): SimError {
    return new SimError('no-preview', `the collection "${id}" has no ${what}: make a preview first`)
  }

  // ---- ids and the data folder

  function uniqueReportId(collection: SimCollection, base: string): string {
    const taken = new Set(collection.reports.map((report) => report.id))
    if (!taken.has(base)) return base
    let suffix = 2
    while (taken.has(`${base}-${suffix}`)) suffix += 1
    return `${base}-${suffix}`
  }

  function newSession(): string {
    sessionCount += 1
    const id = `render-${stampOf(ctx.now())}-${String(sessionCount).padStart(2, '0')}`
    world.sessions.add(id)
    return id
  }

  /** What preparing or installing a version leaves in the data folder. */
  function cached(version: string, family: string, instance: boolean): void {
    const { cache } = world
    if (!cache.versions.some((item) => item.id === version)) cache.versions.push({ id: version, bytes: 60_877_102 })
    const loader = loaderOf(family)
    const profile = loader.kind === 'fabric' ? `fabric-loader-${loader.version}-${version}` : null
    if (profile !== null && !cache.versions.some((item) => item.id === profile)) {
      cache.versions.push({ id: profile, bytes: 2_310_480 })
    }
    const { component } = javaOf(family)
    if (!cache.runtimes.some((item) => item.component === component)) {
      cache.runtimes.push({ component, bytes: 198_331_904 })
    }
    if (instance && !cache.instances.some((item) => item.id === version)) {
      cache.instances.push({ id: version, bytes: 17_002_118 })
    }
    world.installs.set(version, 'complete')
  }

  // ---- game operations: generation, preview, regeneration

  function gameSteps(version: string, count: number, kind: 'generate' | 'preview' | 'regenerate'): Step[] {
    // A first generation always shows the preparation; a prepared version is only checked.
    const prepared = kind !== 'generate' && installOf(world, version) === 'complete'
    return [
      ...(prepared
        ? [{ stage: 'preparing' as const, progress: null }]
        : progressSteps('preparing', 64_000_000, 'bytes', 3)),
      { stage: 'opening', progress: null },
      ...(kind === 'regenerate'
        ? []
        : [{ stage: 'enumerating' as const, progress: { done: 0, total: null, unit: 'elements' as const } }]),
      { stage: 'planning', progress: { done: count, total: count, unit: 'elements' } },
      ...progressSteps('rendering', count, 'elements', ctx.renderSteps ?? 8),
      ...(kind === 'generate'
        ? []
        : [{ stage: 'comparing' as const, progress: { done: count, total: count, unit: 'elements' as const } }]),
      { stage: 'staging', progress: { done: count, total: count, unit: 'files' } },
      { stage: 'reporting', progress: null },
    ]
  }

  function runGame(
    kind: 'generate' | 'preview' | 'regenerate',
    collection: SimCollection,
    version: string,
    plan: SimPlan,
  ): { operationId: string } {
    const id = collection.id
    const from = collection.revision === 0 ? null : collection.minecraftVersion
    const jobs: StudioJob[] = plan.entries
      .filter((entry) => entry.toRender)
      .map((entry) => ({
        key: entry.key,
        render: entry.render,
        category: entry.category,
        path: entry.path,
        failure: entry.failure === null ? null : { ...entry.failure },
      }))
    const family = catalogEntryOf(version)?.family ?? 'unknown'
    const sessionId = newSession()
    const startedAt = ctx.now()
    return ctx.start({
      kind,
      collectionId: id,
      steps: gameSteps(version, jobs.length, kind),
      changes: [id],
      version,
      game: { sessionId, version, family, jobs },
      finish: () => {
        const at = ctx.now()
        const reportKind: ReportKind =
          kind === 'generate' ? 'generation' : kind === 'preview' ? 'preview' : 'regeneration'
        const report = uniqueReportId(collection, reportId(reportKind, at, version))
        // Wave U7 (D-235): a preview that only renders what changed takes part of it from the shared
        // render cache; a full preview, a regeneration and a first generation render everything. Only
        // an element whose image is staged can be served (new or updated, not failed).
        const eligible = plan.entries
          .filter((entry) => entry.toRender && entry.failure === null)
          .filter((entry) => entry.class === 'new' || entry.class === 'updated')
          .map((entry) => entry.key)
        const cache = kind === 'preview' ? previewCacheOf(world, jobs.length, eligible, plan.full) : undefined
        const staged: SimStaged = {
          version,
          plan: ready(plan),
          createdAt: isoSecond(at),
          updatedAt: isoSecond(at),
          reportId: report,
          sessions: { enumeration: kind === 'regenerate' ? null : sessionId, render: sessionId },
          ...(cache === undefined ? {} : { cache: { ...cache.plan, cachedKeys: cache.cachedKeys } }),
        }
        collection.staged = staged
        cached(version, family, true)
        const resumed = world.interrupted.delete(id)
        collection.reports.push(
          makeReport({
            id: report,
            kind: reportKind,
            collection,
            from,
            to: version,
            startedAt: isoSecond(startedAt),
            finishedAt: isoSecond(at),
            plan,
          }),
        )
        const counts = planCountsOf(plan)
        const summary =
          kind === 'generate'
            ? `First generation of ${version}: ${counts.new} new elements staged.`
            : kind === 'preview'
              ? `Preview of ${version}: ${counts.new} new, ${counts.updated} updated, ${counts.removed} removed, ${counts.failed} failed.`
              : `Regeneration in ${version}: ${counts.updated} different, ${counts.unchanged} unchanged, ${counts.failed} failed.`
        ctx.history(collection, reportKind, summary, `REPORTS/${report}.json`, {
          code: reportKind,
          params: {
            version,
            new: counts.new,
            updated: counts.updated,
            removed: counts.removed,
            failed: counts.failed,
          },
        })
        const output = previewOf(
          ctx.libraryDir(),
          collection,
          staged,
          kind === 'regenerate' ? 'regenerate' : 'preview',
          Math.max(0, at.getTime() - startedAt.getTime()),
          resumed,
        )
        if (cache === undefined) return output
        return {
          ...output,
          collections: output.collections.map((item) =>
            item.result === null ? item : { ...item, result: { ...item.result, cache: cache.use } },
          ),
        }
      },
    })
  }

  function generate(id: string): { operationId: string } {
    const collection = ctx.open(id)
    if (collection.frozen) throw frozen(collection, `generate the collection "${id}"`)
    if (collection.staged !== null) {
      throw new SimError('plan-state', `Images of "${id}" wait in the staging area: integrate or discard them first.`)
    }
    if (collection.revision > 0) {
      throw new SimError(
        'invalid-input',
        `the collection "${id}" is generated already: its updates are previewed from the Updates screen`,
      )
    }
    const version = collection.minecraftVersion
    if (!isSupported(version)) {
      throw new SimError('unsupported-version', `no capture agent is built for Minecraft ${version} yet`)
    }
    if (!licensed()) {
      throw new SimError('license-required', 'Nothing is downloaded nor launched before the licence attestation.')
    }
    refuseBusyOn(id)
    assertNotCleaning(`generate "${id}"`)
    assertVersionFree(version, `generate "${id}"`, downloadsVersion)
    return runGame('generate', collection, version, planUpdate(null, null, setupOf(collection), version))
  }

  function preview({ id, version, full }: IpcPayload<'updates.preview'>): { operationId: string } {
    const collection = changeable(id, `preview an update of "${id}"`)
    const index = indexOf(collection)
    if (collection.revision === 0 || index === null) throw neverGenerated(id)
    const wanted = version ?? (collection.kind === 'current' ? LATEST_RELEASE : collection.minecraftVersion)
    if (collection.kind !== 'current' && wanted !== collection.minecraftVersion) {
      throw new SimError(
        'version-mismatch',
        `the collection "${id}" is ${collection.minecraftVersion} and a ${collection.kind} collection keeps its version; ${wanted} was asked: create another collection for that version`,
        wanted,
      )
    }
    if ((compareRelease(wanted, collection.minecraftVersion) ?? 0) < 0) {
      throw new SimError(
        'invalid-input',
        `the collection "${id}" is ${collection.minecraftVersion}: a current collection does not go back to ${wanted}`,
      )
    }
    assertStagingFree(collection, wanted, 'preview')
    assertCanPlay(wanted, `preview ${wanted} for "${id}"`)
    refuseBusyOn(id)
    const plan = planUpdate(index, collection.minecraftVersion, setupOf(collection), wanted, { full: full === true })
    return runGame('preview', collection, wanted, plan)
  }

  function regenerate({ id, keys, categories, renders }: IpcPayload<'collections.regenerate'>): {
    operationId: string
  } {
    const collection = changeable(id, `regenerate elements of "${id}"`)
    const index = indexOf(collection)
    if (collection.revision === 0 || index === null) throw neverGenerated(id)
    const unknown = (keys ?? []).filter((key) => !index.byKey.has(key))
    if (unknown.length > 0) {
      throw new SimError('invalid-input', `not an element of "${id}": ${unknown.slice(0, 5).join(', ')}`)
    }
    const fromRenders =
      renders === undefined
        ? []
        : index.records
            .filter((record) => record.status === 'active' && renders.includes(record.render))
            .map((record) => record.key)
    const scopeKeys = [...new Set([...(keys ?? []), ...fromRenders])].sort()
    const scopeCategories = categories === undefined ? [] : [...categories]
    if (scopeKeys.length === 0 && scopeCategories.length === 0) {
      throw new SimError(
        'invalid-input',
        `no element of "${id}" is rendered as ${(renders ?? []).join(', ')}: choose other render types, keys or categories`,
      )
    }
    const version = collection.minecraftVersion
    assertStagingFree(collection, version, 'regeneration')
    assertCanPlay(version, `regenerate elements of "${id}"`)
    refuseBusyOn(id)
    const wantedKeys = new Set(scopeKeys)
    const wantedCategories = new Set<string>(scopeCategories)
    const chosen = index.records
      .filter(
        (record) => record.status === 'active' && (wantedKeys.has(record.key) || wantedCategories.has(record.category)),
      )
      .map((record) => record.key)
    if (chosen.length === 0) {
      throw new SimError(
        'invalid-input',
        `no active element of "${id}" matches the selection: removed elements are not rendered again`,
      )
    }
    const plan = planRegeneration(index, version, setupOf(collection), chosen, {
      keys: scopeKeys.length === 0 ? null : scopeKeys,
      categories: scopeCategories.length === 0 ? null : scopeCategories,
    })
    return runGame('regenerate', collection, version, plan)
  }

  // ---- integration, discard, verification

  function integrate(id: string, acceptPending: boolean): { operationId: string } {
    const collection = ctx.open(id)
    if (collection.frozen) throw frozen(collection, `integrate images into the collection "${id}"`)
    const staged = collection.staged
    if (staged === null) throw new SimError('no-preview', `Nothing waits in the staging area of "${id}".`)
    refuseBusyOn(id)
    const plan = planOf(staged)
    // D-245: "Integrate all" accepts the new and updated elements still pending; a rejected one stays out.
    if (acceptPending) {
      plan.entries.forEach((entry, position) => {
        if ((entry.class === 'new' || entry.class === 'updated') && entry.decision === 'pending') {
          plan.entries[position] = { ...entry, decision: 'accepted' }
        }
      })
    }
    const files = plan.entries.filter((entry) => entry.staged !== null && entry.decision === 'accepted').length
    const startedAt = ctx.now()
    return ctx.start({
      kind: 'integrate',
      collectionId: id,
      steps: [...progressSteps('integrating', Math.max(1, files), 'files', 3), { stage: 'reporting', progress: null }],
      changes: [id],
      version: null,
      game: null,
      finish: () => {
        const at = ctx.now()
        const from = collection.revision === 0 ? null : collection.minecraftVersion
        const integration = integratePlan(indexOf(collection), plan)
        const report = uniqueReportId(collection, reportId('integration', at, plan.version))
        collection.index = ready(integration.index)
        collection.revision += 1
        collection.minecraftVersion = plan.version
        if (collection.kind === 'historical') collection.frozen = true
        for (const entry of plan.entries) if (restores(entry)) collection.missing.delete(entry.key)
        collection.lastGeneration = {
          at: isoSecond(at),
          session: staged.sessions.render ?? `render-${stampOf(at)}`,
          report: `REPORTS/${report}.json`,
        }
        collection.staged = null
        collection.reports.push(
          makeReport({
            id: report,
            kind: 'integration',
            collection,
            from,
            to: plan.version,
            startedAt: isoSecond(startedAt),
            finishedAt: isoSecond(at),
            plan,
          }),
        )
        const { counts } = integration
        const summary =
          plan.mode === 'generation'
            ? `First generation of ${plan.version} integrated: ${counts.added} elements.`
            : plan.mode === 'regeneration'
              ? `Regeneration in ${plan.version} integrated: ${counts.replaced} images replaced.`
              : `Update to ${plan.version} integrated: ${counts.added} added, ${counts.replaced} replaced, ${counts.removed} removed.`
        ctx.history(collection, 'integration', summary, `REPORTS/${report}.json`, {
          code: 'integration',
          params: {
            mode: plan.mode,
            version: plan.version,
            added: counts.added,
            replaced: counts.replaced,
            removed: counts.removed,
            failed: counts.failed,
            rejected: counts.rejected,
            pending: counts.pending,
            // Integrating a historical collection freezes it (it could not be integrated if it were).
            frozen: collection.kind === 'historical',
          },
        })
        return integrationOf(ctx.libraryDir(), collection, plan, integration, report)
      },
    })
  }

  function discard(id: string): { operationId: string } {
    const collection = ctx.open(id)
    const staged = collection.staged
    if (staged === null) throw new SimError('no-preview', `Nothing waits in the staging area of "${id}".`)
    refuseBusyOn(id)
    const plan = planOf(staged)
    const images = stagedImagesOf(plan)
    const startedAt = ctx.now()
    return ctx.start({
      kind: 'discard',
      collectionId: id,
      steps: [
        ...progressSteps(
          'discarding',
          Math.max(1, images.newImages + images.updatedImages + images.diffImages),
          'files',
          2,
        ),
        { stage: 'reporting', progress: null },
      ],
      changes: [id],
      version: null,
      game: null,
      finish: () => {
        const at = ctx.now()
        const report = uniqueReportId(collection, reportId('discard', at, plan.version))
        collection.staged = null
        collection.reports.push(
          makeReport({
            id: report,
            kind: 'discard',
            collection,
            from: collection.revision === 0 ? null : collection.minecraftVersion,
            to: plan.version,
            startedAt: isoSecond(startedAt),
            finishedAt: isoSecond(at),
            plan,
          }),
        )
        const discarded = discardOf(ctx.libraryDir(), collection, plan, report)
        // Null only in the summary shown before the confirmation: a discard done counts its files.
        const { files } = discarded
        if (files === null) throw new Error(`the discard of ${plan.version} did not count its files`)
        ctx.history(collection, 'discard', `Staged images of ${plan.version} discarded.`, `REPORTS/${report}.json`, {
          code: 'discard',
          params: { version: plan.version, files },
        })
        return discarded
      },
    })
  }

  function verify(id: string | null): { operationId: string } {
    const lib = ctx.library()
    const targets = id === null ? lib.collections : [ctx.find(id)]
    if (id !== null) refuseBusyOn(id)
    else if (ctx.running().some((item) => item.collectionId !== null || item.kind === 'verify')) {
      throw new SimError('busy', 'operations run on collections: the library is verified once they end')
    }
    const assets = (collection: SimCollection): number =>
      collection.problem === null ? (indexOf(collection)?.records.length ?? 0) : 0
    const files = targets.reduce((total, item) => total + assets(item) + 4, 0)
    const steps =
      id === null
        ? progressSteps('verifying', targets.length, 'collections', targets.length)
        : progressSteps('verifying', files, 'files', 4)
    const startedAt = ctx.now()
    return ctx.start({
      kind: 'verify',
      collectionId: id,
      steps,
      changes: targets.filter((item) => item.problem === null).map((item) => item.id),
      version: null,
      game: null,
      finish: () => {
        const at = ctx.now()
        const ids = new Map<string, string>()
        for (const collection of targets) {
          if (collection.problem !== null) continue
          const report = uniqueReportId(collection, reportId('verification', at))
          const findings = findingsOf(collection)
          const checkedAssets = assets(collection)
          collection.reports.push(
            makeReport({
              id: report,
              kind: 'verification',
              collection,
              from: null,
              to: collection.minecraftVersion,
              startedAt: isoSecond(startedAt),
              finishedAt: isoSecond(at),
              verification: () => ({ checkedAssets, findings }),
            }),
          )
          ctx.history(
            collection,
            'verification',
            findings.length === 0 ? 'Verification: nothing to report.' : `Verification: ${findings.length} findings.`,
            `REPORTS/${report}.json`,
            {
              code: 'verification',
              params: {
                elements: checkedAssets,
                files: checkedFilesOf(checkedAssets, findings.length),
                findings: findings.length,
              },
            },
          )
          ids.set(collection.id, report)
        }
        return verificationOf(ctx.libraryDir(), lib, targets, ids)
      },
    })
  }

  // ---- decisions

  function decide({ id, selection, decision }: IpcPayload<'updates.decide'>): IpcResult<'updates.decide'> {
    const collection = changeable(id, `decide on the preview of "${id}"`)
    const running = runningOn(id)
    if (running !== undefined) {
      throw new SimError('busy', `an operation (${running.kind}) runs on the collection "${id}": decide once it ends`)
    }
    const staged = collection.staged
    if (staged === null) throw noPreview(id, 'preview to decide on')
    const plan = planOf(staged)
    const keys = selection.keys ?? []
    const classes = new Map(plan.entries.map((entry) => [entry.key, entry.class]))
    const refused = keys.filter((key) => {
      const found = classes.get(key)
      return found !== 'new' && found !== 'updated'
    })
    if (refused.length > 0) {
      throw new SimError(
        'invalid-input',
        `not a new or updated element of the plan: ${refused.slice(0, 10).join(', ')}`,
      )
    }
    const wanted = new Set(keys)
    const selected: string[] = []
    plan.entries.forEach((entry, position) => {
      if (entry.class !== 'new' && entry.class !== 'updated') return
      const chosen =
        wanted.has(entry.key) ||
        (selection.allNew === true && entry.class === 'new') ||
        (selection.allUpdated === true && entry.class === 'updated')
      if (!chosen) return
      selected.push(entry.key)
      if (entry.decision !== decision) plan.entries[position] = { ...entry, decision }
    })
    staged.updatedAt = isoSecond(ctx.now())
    ctx.changed([id])
    return {
      collectionId: id,
      version: staged.version,
      decision,
      selected: selected.sort(),
      counts: planCountsOf(plan),
    }
  }

  // ---- versions

  function install({ version }: IpcPayload<'versions.install'>): { operationId: string } {
    if (!licensed()) {
      throw new SimError(
        'license-required',
        'Minecraft: Java Edition is downloaded only for people who own it: attest it first',
      )
    }
    const family = catalogEntryOf(version)?.family ?? null
    if (!isSupported(version) || family === null) {
      throw new SimError('unsupported-version', `no capture agent is built for Minecraft ${version} yet`)
    }
    const attempted = `install Minecraft ${version}`
    assertNotCleaning(attempted)
    assertVersionFree(version, attempted)
    const state = installOf(world, version)
    const share = state === 'complete' ? 0 : state === 'partial' ? 0.5 : 1
    const downloadedFiles = Math.round(VERSION_FILES * share)
    const downloadedBytes = Math.round(VERSION_BYTES * share)
    const startedAt = ctx.now()
    return ctx.start({
      kind: 'install',
      collectionId: null,
      steps:
        downloadedBytes === 0
          ? progressSteps('preparing', VERSION_FILES, 'files', 2)
          : progressSteps('preparing', downloadedBytes, 'bytes', 6),
      changes: [],
      version,
      game: null,
      finish: (): VersionInstall => {
        cached(version, family, false)
        const loader = loaderOf(family)
        return {
          schema: CLI_OUTPUT_SCHEMA_VERSION,
          version,
          agent: { family, agentVersion: AGENT_VERSION, renderRevision: RENDER_REVISION, loader: { ...loader } },
          profileId:
            loader.kind === 'fabric' ? `fabric-loader-${loader.version}-${version}` : `${version}-launchwrapper`,
          java: { ...javaOf(family) },
          durationMs: Math.max(0, ctx.now().getTime() - startedAt.getTime()),
          downloadedFiles,
          downloadedBytes,
          keptFiles: VERSION_FILES - downloadedFiles,
        }
      },
    })
  }

  /**
   * Wave U4 (D-159): compares each version asked with the one before it (the engine's rule, oldest
   * first), one comparison a step, each result kept at once: a cancelled check keeps what it compared.
   * The game files of a version absent from the store are "downloaded" (added to the store, the
   * version then partly installed). The version whose download never matches its fingerprint fails,
   * and so does the version compared with it.
   */
  function scan({ versions, series }: IpcPayload<'versions.scan'>): { operationId: string } {
    if (!licensed()) {
      throw new SimError(
        'license-required',
        'Minecraft: Java Edition is downloaded only for people who own it: attest it first',
      )
    }
    const unknown = versions.find((version) => catalogEntryOf(version) === undefined)
    if (unknown !== undefined) {
      throw new SimError('unknown-version', `Minecraft ${unknown} is not in Mojang's version manifest`)
    }
    const pairs = scanPairsOf(versions)
    const used = [
      ...new Set(pairs.flatMap(({ version, against }) => (against === null ? [version] : [version, against]))),
    ]
    const attempted = series === null ? 'compare these versions' : `compare the series ${series}`
    assertNotCleaning(attempted)
    if (ctx.running().some((item) => item.kind === 'scan')) {
      throw new SimError('busy', 'versions are already being compared: wait for that comparison to end or cancel it')
    }
    for (const version of used) assertVersionFree(version, attempted)

    const results: VersionsScan['results'] = []
    const failed: VersionsScan['failed'] = []
    const downloaded = { files: 0, bytes: 0 }
    /** The game files of a version in the store: downloaded when missing, unless the download fails. */
    const fetch = (version: string): void => {
      if (version === UNCOMPARABLE_VERSION) throw new Error(UNCOMPARABLE_MESSAGE)
      const { cache } = world
      if (cache.versions.some((item) => item.id === version)) return
      cache.versions.push({ id: version, bytes: SCAN_BYTES_PER_VERSION })
      if (installOf(world, version) === 'absent') world.installs.set(version, 'partial')
      downloaded.files += SCAN_FILES_PER_VERSION
      downloaded.bytes += SCAN_BYTES_PER_VERSION
    }
    const compare = ({ version, against }: (typeof pairs)[number]): void => {
      try {
        if (against === null) throw new Error(`there is no earlier version to compare Minecraft ${version} with`)
        fetch(against)
        fetch(version)
        const kept = world.assetChanges.get(version)
        const comparedAt = isoSecond(ctx.now())
        // The same pair gives the same verdict: a comparison made again keeps it, with its new date.
        const summary =
          kept !== undefined && kept.against === against
            ? { ...kept, comparedAt }
            : compareAssets(version, against, comparedAt)
        world.assetChanges.set(version, summary)
        results.push(summary)
      } catch (error) {
        failed.push({ version, message: error instanceof Error ? error.message : String(error) })
      }
    }
    const total = pairs.length
    return ctx.start({
      kind: 'scan',
      collectionId: null,
      // As the engine: one stage for the whole check, counted in versions, one comparison a step.
      steps: Array.from({ length: total + 1 }, (_, done): Step => ({
        stage: 'preparing',
        progress: { done, total, unit: 'versions' },
      })),
      onStep: (index) => {
        const pair = pairs[index - 1]
        if (pair !== undefined) compare(pair)
      },
      changes: [],
      version: null,
      versions: used,
      game: null,
      finish: (): VersionsScan => ({
        schema: CLI_OUTPUT_SCHEMA_VERSION,
        series,
        results: [...results],
        failed: [...failed],
        downloadedFiles: downloaded.files,
        downloadedBytes: downloaded.bytes,
      }),
    })
  }

  /**
   * Wave U7 (D-236): compares the assets of any two versions, file by file, with the dimensions and
   * transparency of each PNG. Gets the game files of each version missing from the store first (one
   * step each), then compares. Keeps nothing: the result lives in the operation only.
   */
  function compareVersions({ older, newer }: IpcPayload<'versions.compare'>): { operationId: string } {
    // In the engine's order (versionCommands.ts): the same version first, then the attestation.
    if (older === newer) {
      throw new SimError('invalid-request', `Minecraft ${newer} cannot be compared with itself: choose two versions`)
    }
    if (!licensed()) {
      throw new SimError(
        'license-required',
        'Minecraft: Java Edition is downloaded only for people who own it: attest it first',
      )
    }
    const unknown = [older, newer].find((version) => catalogEntryOf(version) === undefined)
    if (unknown !== undefined) {
      throw new SimError('unknown-version', `Minecraft ${unknown} is not in Mojang's version manifest`)
    }
    const attempted = `compare ${older} with ${newer}`
    assertNotCleaning(attempted)
    if (ctx.running().some((item) => item.kind === 'compare' || item.kind === 'scan')) {
      throw new SimError('busy', 'versions are already being compared: wait for that comparison to end or cancel it')
    }
    for (const version of [older, newer]) assertVersionFree(version, attempted)
    let failure: string | null = null
    const fetch = (version: string): void => {
      if (failure !== null) return
      if (version === UNCOMPARABLE_VERSION) {
        failure = UNCOMPARABLE_MESSAGE
        return
      }
      const { cache } = world
      if (cache.versions.some((item) => item.id === version)) return
      cache.versions.push({ id: version, bytes: SCAN_BYTES_PER_VERSION })
      if (installOf(world, version) === 'absent') world.installs.set(version, 'partial')
    }
    return ctx.start({
      kind: 'compare',
      collectionId: null,
      steps: [
        { stage: 'preparing', progress: { done: 0, total: 2, unit: 'versions' } },
        { stage: 'preparing', progress: { done: 1, total: 2, unit: 'versions' } },
        { stage: 'comparing', progress: { done: 2, total: 2, unit: 'versions' } },
      ],
      onStep: (index) => {
        if (index === 0) fetch(older)
        if (index === 1) fetch(newer)
      },
      changes: [],
      version: null,
      versions: [older, newer],
      game: null,
      finish: () => {
        if (failure !== null) throw new SimError('download', failure)
        return versionsDiffOf(older, newer, isoSecond(ctx.now()))
      },
    })
  }

  function versionStatus(version: string): VersionStatus {
    const entry = catalogEntryOf(version)
    const family = entry?.family ?? null
    const state = installOf(world, version)
    const complete = state === 'complete'
    const partial = state === 'partial'
    const java = family === null ? null : javaOf(family)
    const component = entry?.javaComponent ?? java?.component ?? null
    const javaInstalled = component !== null && world.cache.runtimes.some((item) => item.component === component)
    const loader = family === null ? null : loaderOf(family)
    return {
      schema: CLI_OUTPUT_SCHEMA_VERSION,
      version,
      type: entry?.type ?? null,
      family,
      agent:
        family === null || loader === null || entry?.supported !== true
          ? null
          : {
              family,
              agentVersion: AGENT_VERSION,
              renderRevision: RENDER_REVISION,
              loader: { ...loader },
              jar: `mas-agent-${family}-${AGENT_VERSION}.jar`,
            },
      install: {
        state,
        versionFile: complete || partial,
        clientJar: complete || partial,
        loaderProfile: complete && loader?.kind === 'fabric',
        libraries: complete
          ? { present: LIBRARIES, total: LIBRARIES }
          : partial
            ? { present: LIBRARIES / 2, total: LIBRARIES }
            : null,
        assets: complete
          ? { present: VERSION_FILES, total: VERSION_FILES }
          : partial
            ? { present: 1_200, total: VERSION_FILES }
            : null,
      },
      java: { component, installed: javaInstalled, version: javaInstalled ? (java?.version ?? null) : null },
      instance:
        entry === undefined
          ? null
          : {
              dir: join(DATA_DIR, 'instances', version),
              exists: world.cache.instances.some((item) => item.id === version),
            },
    }
  }

  // ---- images and files

  function imagePath(collection: SimCollection, area: string, path: string): string {
    return under(join(collectionDir(ctx.libraryDir(), collection.id), area), path)
  }

  function safely<T>(read: () => T | null): T | null {
    try {
      return read()
    } catch {
      return null
    }
  }

  const collectionOf = (id: string): SimCollection | null =>
    ctx.library().collections.find((item) => item.id === id) ?? null

  const images: SimImageResolver = {
    collectionImage: (collectionId, area, path) =>
      safely(() => {
        const collection = collectionOf(collectionId)
        return collection === null ? null : imageIn(collection, area, path)
      }),
    thumbnail: (collectionId, sha256) =>
      safely(() => {
        const collection = collectionOf(collectionId)
        if (collection === null || collection.problem !== null) return null
        const record = indexOf(collection)?.bySha.get(sha256) ?? explorerRecordBySha(collection, sha256) ?? undefined
        if (record !== undefined) {
          return collection.missing.has(record.key) ? null : { shape: record.key, colour: record.sha256 }
        }
        const staged = collection.staged
        return staged === null ? null : (stagedImagesIn(planOf(staged)).bySha.get(sha256) ?? null)
      }),
    sessionImage: (sessionId, file) =>
      world.sessions.has(sessionId) || studio.hasSession(sessionId)
        ? { shape: file, colour: `${sessionId}|${file}` }
        : null,
  }

  function lockedVersions(): Set<string> {
    const locked = new Set<string>()
    for (const item of ctx.running()) {
      if (item.version !== null && (GAME_KINDS.has(item.kind) || item.kind === 'install')) locked.add(item.version)
    }
    return locked
  }

  // ---- the commands

  const handlers: WorkflowHandlers = {
    'library.verify': () => verify(null),
    'collections.generate': ({ id }) => generate(id),
    'collections.integrate': ({ id, acceptPending }) => integrate(id, acceptPending === true),
    'collections.discard': ({ id }) => discard(id),
    'collections.verify': ({ id }) => verify(id),
    'collections.regenerate': regenerate,

    'paths.image': ({ collectionId, area, path }) => {
      const collection = ctx.open(collectionId)
      return { path: imagePath(collection, area, path), exists: imageIn(collection, area, path) !== null }
    },
    'shell.openImage': ({ collectionId, area, path }) => {
      const collection = ctx.open(collectionId)
      if (imageIn(collection, area, path) === null) {
        throw new SimError('not-found', 'the image does not exist', imagePath(collection, area, path))
      }
      return { opened: true }
    },
    'paths.report': ({ collectionId, reportId: id }) => reportFilesOf(ctx.libraryDir(), ctx.open(collectionId), id),
    'shell.openReport': ({ collectionId, reportId: id }) => {
      const files = reportFilesOf(ctx.libraryDir(), ctx.open(collectionId), id)
      if (!files.htmlExists) throw new SimError('not-found', 'the report page does not exist', files.html)
      return { opened: true }
    },
    'paths.session': ({ sessionId }) => ({
      path:
        world.sessions.has(sessionId) || studio.hasSession(sessionId) ? join(DATA_DIR, 'sessions', sessionId) : null,
    }),

    'explorer.search': (request) => explorerSearchOf(ctx.open(request.collectionId), request),
    'explorer.asset': ({ collectionId, key, language }) => {
      const collection = ctx.open(collectionId)
      const asset = explorerAssetOf(ctx.libraryDir(), collection, key, language, {
        supported: isSupported(collection.minecraftVersion),
        licensed: licensed(),
        running: runningOn(collectionId)?.kind ?? null,
      })
      if (asset === null) throw new SimError('not-found', `no element "${key}" in the collection "${collectionId}"`)
      return asset
    },
    'explorer.across': (request) => acrossVersionsOf(ctx.libraryDir(), ctx.library(), request),
    'thumbnails.ensure': ({ collectionId, sha256 }) => {
      const collection = ctx.open(collectionId)
      const path = join(DATA_DIR, 'thumbnails', collectionId, sha256.slice(0, 2), `${sha256}.png`)
      const record = indexOf(collection)?.bySha.get(sha256) ?? explorerRecordBySha(collection, sha256) ?? undefined
      if (record !== undefined) {
        return collection.missing.has(record.key) ? { state: 'missing-source', path: null } : { state: 'ready', path }
      }
      const staged = collection.staged
      if (staged !== null && stagedImagesIn(planOf(staged)).bySha.has(sha256)) return { state: 'ready', path }
      return { state: 'stale', path: null }
    },

    'updates.preview': preview,
    'updates.decide': decide,
    'updates.integrationSummary': ({ id }) => {
      const collection = changeable(id, `integrate a preview into "${id}"`)
      const staged = collection.staged
      if (staged === null) throw noPreview(id, 'preview to integrate')
      const plan = planOf(staged)
      return integrationOf(ctx.libraryDir(), collection, plan, integratePlan(indexOf(collection), plan), null)
    },

    'studio.status': () => studio.snapshot(),
    'studio.log': ({ sessionId, offset, limit }) => studio.log(sessionId, offset, limit),

    'reports.list': (request) => reportsListOf(ctx.library(), request),
    'reports.get': ({ collectionId, reportId: id }) => reportDetailOf(ctx.libraryDir(), ctx.open(collectionId), id),

    'versions.install': install,
    'versions.verify': ({ version }) => versionStatus(version),
    'versions.scan': scan,
    'versions.compare': compareVersions,
  }

  return { handlers, lockedVersions, images }
}
