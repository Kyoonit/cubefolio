// The named situations of the simulated engine, each one a synthetic world at the start of the
// window. The test and demonstration entry points read the name in `?scenario=`. Indexes, plans and
// reports are built on first use (simulatedIndex.ts), so that even the large libraries start at once.
import {
  collectionFolderName,
  DEFAULT_COLLECTION_PROFILE,
  SETTINGS_SCHEMA_VERSION,
  type CollectionKind,
  type CollectionProfile,
  type HistoryEntry,
  type HistorySummaryCode,
  type HistorySummaryParams,
  type Settings,
  sortModRefs,
} from '@mas/contracts'
import { type OperationSnapshot, type StudioLogLine } from '@mas/contracts/ipc'
import { keptAssetChanges } from './simulatedAssetChanges.ts'
import { specsAt, type SpecChoice } from './simulatedCatalog.ts'
import {
  buildChain,
  planCountsOf,
  planUpdate,
  recordCount,
  type SimChainStep,
  type SimPlan,
  type SimSetup,
} from './simulatedIndex.ts'
import { CRISP, OLD_GLASS, PASTEL, refOf, withPackImages } from './simulatedEnvironments.ts'
import { FABRIC_API, modRefOf, RUBY_TOOLS } from './simulatedMods.ts'
import { lazyStagedPlan, makeReport, unreadableReport } from './simulatedReports.ts'
import { checkedFilesOf } from './simulatedWorkflows.ts'
import {
  CHOSEN_FOLDER,
  DEFAULT_LIBRARY_DIR,
  findingsOf,
  force,
  indexOf,
  isoSecond,
  lazy,
  reportId,
  stampOf,
  type Lazy,
  type SimCacheModel,
  type SimCollection,
  type SimLibrary,
  type SimWorld,
} from './simulatedWorld.ts'

export const SIMULATED_SCENARIOS = [
  /** No settings yet: the first-run wizard, no attestation, the default library folder absent. */
  'first-run',
  /** A library without collections. */
  'empty-library',
  /**
   * Collections of every status: a current collection one version behind (26.2, with a missing
   * image), a frozen historical one, a first generation waiting in the staging area, two never
   * generated, one unreadable; reports of every kind; the journal of a failed session.
   */
  'populated',
  /** The library folder is on a drive that is not connected. */
  'library-missing',
  /** A first generation runs and advances until its images wait for integration. */
  'generating',
  /**
   * Wave U3: a first generation of every element of 26.3 runs from the start, so the Rendering
   * Studio shows its live feed: tiles arrive at a steady rate while the game renders. The render
   * lasts eight operation steps (`?step=` lengthens it; 300 ms each by default).
   */
  'rendering',
  /** A generation runs, the engine crashes, the main process restarts it. */
  'engine-crash',
  /** A journal left open by a cut is replayed shortly after start. */
  'recovery',
  /** Names, paths and messages as long as the contract allows. */
  'long-text',
  /** A current collection of 5,000 elements (26.2) and a preview of 26.3 to review. */
  'large-library',
  /** A current collection of 20,000 elements (26.3): paging, searching, sorting at scale. */
  'huge-library',
  /**
   * D-248: the large library, whose collection acknowledged one of the failures of its waiting preview
   * as expected: the failures are split, new ones first, then the expected one.
   */
  'expected-failures',
] as const
export type SimulatedScenario = (typeof SIMULATED_SCENARIOS)[number]

export const DEFAULT_SCENARIO: SimulatedScenario = 'populated'

export function isSimulatedScenario(value: string): value is SimulatedScenario {
  return (SIMULATED_SCENARIOS as readonly string[]).includes(value)
}

/** The scenario named by `?scenario=` in `search` (location.search), the default one otherwise. */
export function scenarioFromSearch(search: string): SimulatedScenario {
  const name = new URLSearchParams(search).get('scenario')
  return name !== null && isSimulatedScenario(name) ? name : DEFAULT_SCENARIO
}

/** The journal of a session kept from an earlier run (`<data>/sessions/<id>/session.log`). */
export interface SessionSeed {
  readonly sessionId: string
  readonly lines: readonly StudioLogLine[]
}

/** What a scenario does once the engine is up, besides its world. */
export interface ScenarioScript {
  readonly world: SimWorld
  /** A generation started with the engine, on this collection. */
  readonly startGeneration: string | null
  /** The engine crashes after this many operation steps. */
  readonly crashAfterSteps: number | null
  /** Collections whose journal is replayed shortly after the first listing. */
  readonly recoverAfterListing: boolean
  /** Journals of earlier sessions the studio shows. */
  readonly sessions: readonly SessionSeed[]
  /**
   * How long the render of a game operation lasts, in ms, whatever the step (the engine turns it
   * into steps, 8 at least); absent: 8 steps, about 2.5 s at the default 300 ms a step.
   */
  readonly renderMs?: number
}

// ---------------------------------------------------------------------------------------------

const ATTESTED = '2026-11-02T09:14:00Z'

function settingsFor(options: { readonly firstRun?: boolean; readonly libraryDir?: string } = {}): Settings {
  if (options.firstRun === true) return { schema: SETTINGS_SCHEMA_VERSION }
  return {
    schema: SETTINGS_SCHEMA_VERSION,
    ...(options.libraryDir === undefined ? {} : { libraryDir: options.libraryDir }),
    licenseOwnership: { acceptedAt: ATTESTED, via: 'desktop' },
    desktop: { theme: 'system', language: 'system', firstRunCompletedAt: ATTESTED },
    game: { memoryMb: 3072 },
  }
}

function cache(): SimCacheModel {
  return {
    versions: [
      { id: '26.3', bytes: 61_204_331 },
      { id: 'fabric-loader-0.17.3-26.3', bytes: 2_310_480 },
      { id: '26.2', bytes: 60_877_102 },
      { id: '1.8.9', bytes: 9_118_220 },
    ],
    runtimes: [
      { component: 'java-runtime-epsilon', bytes: 198_331_904 },
      { component: 'jre-legacy', bytes: 112_904_118 },
    ],
    instances: [
      { id: '26.3', bytes: 18_430_220 },
      { id: '26.2', bytes: 17_002_118 },
      { id: '1.8.9', bytes: 4_300_870 },
      // The longest id the real engine writes: an environment instance (D-215), for the layout checks.
      { id: '1.21.11__fabric-1.21.5-1.21.11__env-0123456789ab', bytes: 38_235_378 },
    ],
    sessions: { bytes: 734_220_118, files: 9_412 },
    catalog: { bytes: 412_330, files: 3 },
  }
}

function plantsProfile(): CollectionProfile {
  return { ...DEFAULT_COLLECTION_PROFILE, include: { ...DEFAULT_COLLECTION_PROFILE.include, categories: ['plants'] } }
}

/** Every element, names in English and French. */
const FULL: CollectionProfile = { ...DEFAULT_COLLECTION_PROFILE, languages: ['en_us', 'fr_fr'] }
/** FULL with the babies and every tropical fish: the large libraries. */
const EVERYTHING: CollectionProfile = {
  ...FULL,
  include: { ...FULL.include, includeBabies: true, tropicalFish: 'all' },
}

const minutesBefore = (at: string, minutes: number): string => isoSecond(new Date(Date.parse(at) - minutes * 60_000))

interface CollectionSeed {
  readonly id: string
  readonly name: string
  readonly kind: CollectionKind
  /** The version of a collection never generated. */
  readonly version: string
  readonly createdAt: string
  /** Versions integrated in turn, oldest first, and when each integration ended. */
  readonly chain?: readonly { readonly version: string; readonly at: string }[]
  readonly profile?: CollectionProfile
  readonly choice?: SpecChoice
  readonly frozen?: boolean
}

/**
 * A line of history with the code and values the window says it with (mas.history 1.1). Its values
 * come from a plan or a chain built on first use, so they are read with the line, once: building the
 * world stays as quick as before.
 */
function coded(entry: HistoryEntry, code: HistorySummaryCode, params: () => HistorySummaryParams): HistoryEntry {
  const line: HistoryEntry = { ...entry, summaryCode: code }
  let value: HistorySummaryParams | null = null
  Object.defineProperty(line, 'summaryParams', { enumerable: true, get: () => (value ??= params()) })
  return line
}

/** The values of a render staged from this plan, as core/workflows/preview.ts writes them. */
const renderParams = (version: string, plan: SimPlan): HistorySummaryParams => {
  const counts = planCountsOf(plan)
  return { version, new: counts.new, updated: counts.updated, removed: counts.removed, failed: counts.failed }
}

/** When the preview (or first generation) of a chain step ended: ten minutes before its integration. */
const previewEndOf = (at: string): string => minutesBefore(at, 10)

/**
 * A collection whose index is the chain of its integrations, built on first use, with the reports
 * and the history lines each step wrote: a generation (or preview), then its integration.
 */
function collection(seed: CollectionSeed): SimCollection {
  const steps = seed.chain ?? []
  const setup: SimSetup = { profile: seed.profile ?? DEFAULT_COLLECTION_PROFILE, choice: seed.choice ?? {} }
  const chain: Lazy<SimChainStep[]> = lazy(() => buildChain(steps, setup))
  const last = steps.at(-1)
  const revision = steps.length
  const item: SimCollection = {
    id: seed.id,
    name: seed.name,
    kind: seed.kind,
    frozen: seed.frozen ?? (seed.kind === 'historical' && revision > 0),
    minecraftVersion: last?.version ?? seed.version,
    revision,
    profile: setup.profile,
    choice: setup.choice,
    createdAt: seed.createdAt,
    lastGeneration:
      last === undefined
        ? null
        : {
            at: last.at,
            session: `render-${stampOf(new Date(minutesBefore(last.at, 12)))}`,
            report: `REPORTS/${reportId('integration', new Date(last.at), last.version)}.json`,
          },
    transactionOpen: false,
    journal: null,
    staged: null,
    problem: null,
    index:
      revision === 0
        ? null
        : lazy(() => {
            const step = force(chain).at(-1)
            if (step === undefined) throw new Error(`no integration in the chain of ${seed.id}`)
            return step.integration.index
          }),
    missing: new Set(),
    reports: [],
    history: [
      {
        at: seed.createdAt,
        operation: 'create',
        revision: 0,
        minecraftVersion: steps[0]?.version ?? seed.version,
        report: null,
        summary: `Created the ${seed.kind} collection "${seed.id}".`,
      },
    ],
  }
  steps.forEach(({ version, at }, position) => {
    const from = steps[position - 1]?.version ?? null
    const kind = position === 0 ? 'generation' : 'preview'
    const previewEnd = previewEndOf(at)
    const previewId = reportId(kind, new Date(previewEnd), version)
    const integrationId = reportId('integration', new Date(at), version)
    const plan = lazy(() => {
      const step = force(chain)[position]
      if (step === undefined) throw new Error(`no step ${position} in the chain of ${seed.id}`)
      return step.plan
    })
    item.reports.push(
      makeReport({
        id: previewId,
        kind,
        collection: { ...item, revision: position },
        from,
        to: version,
        startedAt: minutesBefore(at, 12),
        finishedAt: previewEnd,
        plan,
      }),
      makeReport({
        id: integrationId,
        kind: 'integration',
        collection: { ...item, revision: position + 1 },
        from,
        to: version,
        startedAt: minutesBefore(at, 1),
        finishedAt: at,
        plan,
      }),
    )
    const stepOf = (): SimChainStep => {
      const step = force(chain)[position]
      if (step === undefined) throw new Error(`no step ${position} in the chain of ${seed.id}`)
      return step
    }
    const lines: HistoryEntry[] = [
      coded(
        {
          at: previewEnd,
          operation: kind,
          revision: position,
          minecraftVersion: version,
          report: `REPORTS/${previewId}.json`,
          summary: position === 0 ? `First generation of ${version} staged.` : `Preview of ${version} staged.`,
        },
        kind,
        () => renderParams(version, stepOf().plan),
      ),
      coded(
        {
          at,
          operation: 'integration',
          revision: position + 1,
          minecraftVersion: version,
          report: `REPORTS/${integrationId}.json`,
          summary: position === 0 ? `First generation of ${version} integrated.` : `Update to ${version} integrated.`,
        },
        'integration',
        () => {
          const { plan, integration } = stepOf()
          const { counts } = integration
          return {
            mode: plan.mode,
            version,
            added: counts.added,
            replaced: counts.replaced,
            removed: counts.removed,
            failed: counts.failed,
            rejected: counts.rejected,
            pending: counts.pending,
            // The last integration of a frozen collection froze it.
            frozen: item.frozen && position === steps.length - 1,
          }
        },
      ),
    ]
    item.history.push(...lines)
  })
  return item
}

/** A verification of the collection as it is now: its findings come from the simulated disk. */
function addVerification(item: SimCollection, at: string): void {
  const id = reportId('verification', new Date(at))
  const findings = (): ReturnType<typeof findingsOf> => findingsOf(item)
  item.reports.push(
    makeReport({
      id,
      kind: 'verification',
      collection: item,
      from: null,
      to: item.minecraftVersion,
      startedAt: minutesBefore(at, 1),
      finishedAt: at,
      verification: () => ({ checkedAssets: indexOf(item)?.records.length ?? 0, findings: findings() }),
    }),
  )
  item.history.push(
    coded(
      {
        at,
        operation: 'verification',
        revision: item.revision,
        minecraftVersion: item.minecraftVersion,
        report: `REPORTS/${id}.json`,
        summary:
          item.missing.size === 0 ? 'Verification: nothing to report.' : `Verification: ${item.missing.size} findings.`,
      },
      'verification',
      () => {
        const elements = indexOf(item)?.records.length ?? 0
        const found = findings().length
        return { elements, files: checkedFilesOf(elements, found), findings: found }
      },
    ),
  )
}

/** A first generation waiting in the staging area, built on first use. */
function stageGeneration(item: SimCollection, at: string, sessionId: string): void {
  const setup: SimSetup = { profile: item.profile, choice: item.choice }
  const version = item.minecraftVersion
  const id = reportId('generation', new Date(at), version)
  const plan = lazyStagedPlan(() => planUpdate(null, null, setup, version))
  item.staged = {
    version,
    plan,
    createdAt: at,
    updatedAt: at,
    reportId: id,
    sessions: { enumeration: sessionId, render: sessionId },
  }
  item.reports.push(
    makeReport({
      id,
      kind: 'generation',
      collection: item,
      from: null,
      to: version,
      startedAt: minutesBefore(at, 4),
      finishedAt: at,
      plan,
    }),
  )
  item.history.push(
    coded(
      {
        at,
        operation: 'generation',
        revision: 0,
        minecraftVersion: version,
        report: `REPORTS/${id}.json`,
        summary: `First generation of ${version} staged.`,
      },
      'generation',
      () => renderParams(version, force(plan)),
    ),
  )
}

/** A preview of `version` waiting in the staging area of a generated collection, built on first use. */
function stagePreview(item: SimCollection, version: string, at: string, sessionId: string): void {
  const setup: SimSetup = { profile: item.profile, choice: item.choice }
  const from = item.minecraftVersion
  const id = reportId('preview', new Date(at), version)
  const plan = lazyStagedPlan(() => planUpdate(indexOf(item), from, setup, version))
  item.staged = {
    version,
    plan,
    createdAt: at,
    updatedAt: at,
    reportId: id,
    sessions: { enumeration: sessionId, render: sessionId },
  }
  item.reports.push(
    makeReport({
      id,
      kind: 'preview',
      collection: item,
      from,
      to: version,
      startedAt: minutesBefore(at, 6),
      finishedAt: at,
      plan,
    }),
  )
  item.history.push(
    coded(
      {
        at,
        operation: 'preview',
        revision: item.revision,
        minecraftVersion: from,
        report: `REPORTS/${id}.json`,
        summary: `Preview of ${version} staged.`,
      },
      'preview',
      () => renderParams(version, force(plan)),
    ),
  )
}

const LEGACY_SETUP: SimSetup = { profile: DEFAULT_COLLECTION_PROFILE, choice: {} }
const FAILED_SESSION = 'render-20261128-074602'
const PLANTS_SESSION = 'render-20261127-201203'

function populatedLibrary(): SimLibrary {
  const current = collection({
    id: 'vanilla-current',
    name: 'Vanilla (current)',
    kind: 'current',
    version: '26.1',
    createdAt: '2026-09-02T08:30:00Z',
    profile: FULL,
    chain: [
      { version: '26.1', at: '2026-09-02T09:12:41Z' },
      { version: '26.2', at: '2026-10-01T18:04:10Z' },
    ],
  })
  current.missing.add('inventory/minecraft:bookshelf')
  current.reports.push(
    unreadableReport(
      '20261015-120000-verification',
      'verification',
      '2026-10-15T12:00:00Z',
      '26.2',
      'REPORTS/20261015-120000-verification.json cannot be read: Unexpected token } in JSON at position 1830.',
    ),
  )
  addVerification(current, '2026-11-28T08:15:00Z')
  const legacy = collection({
    id: 'vanilla-1.8.9',
    name: 'Vanilla 1.8.9',
    kind: 'historical',
    version: '1.8.9',
    createdAt: '2026-10-11T15:02:00Z',
    profile: LEGACY_SETUP.profile,
    chain: [{ version: '1.8.9', at: '2026-10-11T15:40:22Z' }],
  })
  addVerification(legacy, '2026-11-27T21:02:19Z')
  const plants = collection({
    id: 'plants-1.21.11',
    name: 'Plants 1.21.11',
    kind: 'custom',
    version: '1.21.11',
    createdAt: '2026-11-27T20:11:00Z',
    profile: plantsProfile(),
  })
  stageGeneration(plants, '2026-11-27T20:16:31Z', PLANTS_SESSION)
  const empty = collection({
    id: 'icons-26.3',
    name: 'Icons 26.3',
    kind: 'custom',
    version: '26.3',
    createdAt: '2026-11-28T07:45:00Z',
    profile: { ...DEFAULT_COLLECTION_PROFILE, include: { ...DEFAULT_COLLECTION_PROFILE.include, entity: false } },
  })
  const snapshot = collection({
    id: 'snapshot-preview',
    name: 'Snapshot preview',
    kind: 'snapshot',
    version: '26.4-snapshot-1',
    createdAt: '2026-11-26T12:00:00Z',
  })
  const broken = collection({
    id: 'old-tests',
    name: 'Old tests',
    kind: 'custom',
    version: '1.16.5',
    createdAt: '2026-10-20T10:00:00Z',
  })
  broken.problem = 'collection.json cannot be read: Unexpected end of JSON input (position 214).'
  const collections = [current, legacy, plants, empty, snapshot, ...environmentDemos(), broken]
  // The folder follows the name (D-139): typing the name of another collection shows a taken folder.
  for (const item of collections) item.folder = collectionFolderName(item.name)
  // Windows keeps a file of this one open (an Explorer window): its rename is always refused.
  snapshot.renameRefusal = 'folder-in-use'
  // ...and does not take it into the Recycle Bin either (D-243): its deletion is refused, nothing changed.
  snapshot.deleteRefusal = 'not-recycled'
  return { collections, orphans: [] }
}

/**
 * Wave U6A: collections with resource packs. Crisp 26.2 renders with two packs, one made for older
 * versions and accepted, and its list changed since its images were drawn; 1.6.4 takes one pack at a
 * time (D-214); 1.5.2 uses texture packs (D-213). The other states come from the collections above:
 * frozen (1.8.9), images staged (plants), the format of a version not installed (the snapshot).
 */
function environmentDemos(): SimCollection[] {
  const crisp = collection({
    id: 'crisp-26.2',
    name: 'Crisp 26.2',
    kind: 'custom',
    version: '26.2',
    createdAt: '2026-11-21T10:00:00Z',
    // Wave U6B: Fabric API (its resource loader among its nested jars) and Ruby Tools, both accepted.
    profile: {
      ...FULL,
      resourcePacks: [refOf(PASTEL, true), refOf(CRISP)],
      mods: sortModRefs([modRefOf(FABRIC_API), modRefOf(RUBY_TOOLS)]),
    },
    chain: [{ version: '26.2', at: '2026-11-21T10:40:00Z' }],
  })
  crisp.renderedPacks = [refOf(CRISP), refOf(PASTEL, true)]
  withPackImages(crisp)
  crisp.history.push({
    at: '2026-11-23T08:00:00Z',
    operation: 'environment',
    revision: 1,
    minecraftVersion: '26.2',
    report: null,
    summary: 'Resource packs changed: Pastel Leaves, Crisp Edges 32x (top first).',
    summaryCode: 'environment',
    summaryParams: { packs: 2, added: 0, removed: 0, moved: 1 },
  })
  const classic = collection({
    id: 'classic-1.6.4',
    name: 'Classic 1.6.4',
    kind: 'historical',
    version: '1.6.4',
    createdAt: '2026-11-25T09:00:00Z',
    profile: { ...DEFAULT_COLLECTION_PROFILE, resourcePacks: [refOf(OLD_GLASS)] },
  })
  const beta = collection({
    id: 'beta-1.5.2',
    name: 'Beta 1.5.2',
    kind: 'historical',
    version: '1.5.2',
    createdAt: '2026-11-25T09:30:00Z',
  })
  return [crisp, classic, beta]
}

/** The journal of the generation of icons-26.3 that failed this morning. */
function failedSession(): SessionSeed {
  const line = (at: string, level: StudioLogLine['level'], source: StudioLogLine['source'], message: string) => ({
    at,
    level,
    source,
    message,
  })
  return {
    sessionId: FAILED_SESSION,
    lines: [
      line(
        '2026-11-28T07:46:02Z',
        'info',
        'engine',
        `generate of icons-26.3 in Minecraft 26.3: session ${FAILED_SESSION}.`,
      ),
      line('2026-11-28T07:46:02Z', 'info', 'engine', 'Preparing Minecraft 26.3: version, loader, agent and Java.'),
      line('2026-11-28T07:46:09Z', 'info', 'engine', 'Starting Minecraft 26.3 in a hidden window.'),
      line('2026-11-28T07:46:31Z', 'info', 'agent', 'hello: agent fabric-26 1.0.0, render revision 3, OpenGL.'),
      line('2026-11-28T07:46:33Z', 'info', 'engine', '19 elements to render.'),
      line('2026-11-28T07:46:34Z', 'info', 'agent', 'Rendering 19 elements.'),
      line('2026-11-28T07:49:12Z', 'debug', 'agent', 'Rendered 7 of 19.'),
      line('2026-11-28T07:49:40Z', 'error', 'game', 'The game closed during the render (exit code 1).'),
      line(
        '2026-11-28T07:49:40Z',
        'error',
        'engine',
        'The game closed during the render (exit code 1); nothing was written to the collection.',
      ),
    ],
  }
}

function finishedOperations(): OperationSnapshot[] {
  const checkedAssets = recordCount(['1.8.9'], LEGACY_SETUP)
  return [
    {
      kind: 'verify',
      id: 'op-20261127-verify-1889',
      collectionId: 'vanilla-1.8.9',
      state: 'succeeded',
      stage: 'reporting',
      progress: { done: checkedAssets + 4, total: checkedAssets + 4, unit: 'files' },
      startedAt: '2026-11-27T21:02:10Z',
      updatedAt: '2026-11-27T21:02:19Z',
      finishedAt: '2026-11-27T21:02:19Z',
      error: null,
      result: {
        schema: 1,
        library: DEFAULT_LIBRARY_DIR,
        ok: true,
        findings: 0,
        collections: [
          {
            collectionId: 'vanilla-1.8.9',
            minecraftVersion: '1.8.9',
            frozen: true,
            checkedAssets,
            checkedFiles: checkedAssets + 4,
            findings: [],
            error: null,
            report: {
              id: '20261127-210219-verification',
              json: `${DEFAULT_LIBRARY_DIR}\\collections\\vanilla-1.8.9\\REPORTS\\20261127-210219-verification.json`,
              html: `${DEFAULT_LIBRARY_DIR}\\collections\\vanilla-1.8.9\\REPORTS\\20261127-210219-verification.html`,
            },
            reportError: null,
            actions: [],
          },
        ],
        orphans: [],
      },
    },
    {
      kind: 'generate',
      id: 'op-20261128-generate-icons',
      collectionId: 'icons-26.3',
      state: 'failed',
      stage: 'rendering',
      progress: { done: 7, total: 19, unit: 'elements' },
      startedAt: '2026-11-28T07:46:02Z',
      updatedAt: '2026-11-28T07:49:40Z',
      finishedAt: '2026-11-28T07:49:40Z',
      error: {
        code: 'render-failed',
        message: 'The game closed during the render (exit code 1); nothing was written to the collection.',
        detail: `Session ${FAILED_SESSION} — see logs\\session.log`,
      },
      result: null,
    },
  ]
}

function world(
  settings: Settings,
  folders: [string, SimLibrary | null][],
  operations: OperationSnapshot[] = [],
  sessions: readonly SessionSeed[] = [],
): SimWorld {
  // Every session a collection or a journal names has its folder in <data>/sessions.
  const ids = new Set(sessions.map((session) => session.sessionId))
  for (const [, library] of folders) {
    for (const item of library?.collections ?? []) {
      const sessions = [item.lastGeneration?.session ?? null, item.staged?.sessions.render ?? null]
      for (const session of sessions) if (session !== null) ids.add(session)
    }
  }
  return {
    settings,
    folders: new Map(folders),
    engine: { state: 'ready', restarts: 0, since: '2026-11-28T08:00:00Z', lastError: null },
    operations: new Map(operations.map((operation) => [operation.id, operation])),
    cache: cache(),
    interrupted: new Set(),
    installs: new Map(),
    sessions: ids,
    assetChanges: keptAssetChanges(),
  }
}

function freshCurrent(): SimCollection {
  return collection({
    id: 'vanilla-current',
    name: 'Vanilla (current)',
    kind: 'current',
    version: '26.3',
    createdAt: '2026-11-28T07:58:00Z',
    profile: plantsProfile(),
  })
}

/** Every element of 26.3, never generated: the live render of the `rendering` scenario. */
function renderingLibrary(): SimLibrary {
  const item = collection({
    id: 'vanilla-current',
    name: 'Vanilla (current)',
    kind: 'current',
    version: '26.3',
    createdAt: '2026-12-04T08:00:00Z',
    profile: FULL,
  })
  item.folder = collectionFolderName(item.name)
  return { collections: [item], orphans: [] }
}

/** 5,000 elements at 26.2 (tropical fish trimmed to the count), and a preview of 26.3 waiting. */
function largeLibrary(): SimLibrary {
  const base = specsAt('26.2', EVERYTHING, { otherFish: 0 }).length
  const item = collection({
    id: 'large-current',
    name: 'Everything (current)',
    kind: 'current',
    version: '26.2',
    createdAt: '2026-11-20T09:00:00Z',
    profile: EVERYTHING,
    choice: { otherFish: Math.max(0, 5_000 - base) },
    chain: [{ version: '26.2', at: '2026-11-20T10:00:00Z' }],
  })
  stagePreview(item, '26.3', '2026-11-28T07:30:00Z', 'render-20261128-072400')
  return { collections: [item], orphans: [] }
}

/** D-248: the large library; its collection acknowledged the last failure of its preview as expected. */
function expectedFailuresLibrary(): SimLibrary {
  const library = largeLibrary()
  const item = library.collections[0]
  if (item !== undefined && item.staged !== null) {
    const plan = force(item.staged.plan)
    const failed = plan.entries.filter((entry) => entry.class === 'failed' && entry.failure !== null)
    item.expectedFailures = failed.slice(-1).map((entry) => ({
      key: entry.key,
      code: entry.failure?.code ?? '',
      minecraftVersion: plan.version,
      at: '2026-11-28T07:45:00Z',
    }))
  }
  return library
}

/** 20,000 elements at 26.3 (views of building blocks pad the count), integrated, nothing staged. */
function hugeLibrary(): SimLibrary {
  const base = specsAt('26.3', EVERYTHING).length
  const item = collection({
    id: 'huge-current',
    name: 'Everything, every state (current)',
    kind: 'current',
    version: '26.3',
    createdAt: '2026-11-25T08:00:00Z',
    profile: EVERYTHING,
    choice: { filler: Math.max(0, 20_000 - base) },
    chain: [{ version: '26.3', at: '2026-11-25T09:00:00Z' }],
  })
  return { collections: [item], orphans: [] }
}

const LONG_NAME =
  'Demonstration collection with a really very long name to check that the layout holds without internal scrolling, even at one hundred and fifty percent of text size, all the way to the end'

function longTextLibrary(): SimLibrary {
  const library = populatedLibrary()
  const ids = [
    'a-very-long-collection-identifier-that-uses-all-sixty-four-chars',
    'another-long-identifier-for-a-frozen-historical-collection-1.8.9',
  ]
  library.collections.forEach((item, index) => {
    item.name = `${LONG_NAME.slice(0, 200 - 4)} ${String(index + 1).padStart(3, '0')}`.slice(0, 200)
    if (index < ids.length) item.id = ids[index] ?? item.id
  })
  const broken = library.collections.find((item) => item.problem !== null)
  if (broken !== undefined) {
    broken.problem = `collection.json cannot be read: ${'the file ends in the middle of a value, which usually means that a write was cut; '.repeat(6)}restore it from a backup.`
  }
  library.orphans = ['collections/an-orphan-folder-that-library-json-does-not-list-with-a-long-name']
  return library
}

const LONG_LIBRARY_DIR =
  'C:\\Users\\Demo\\Documents\\A folder with a rather long name\\Another level of folders for the tests\\Yet another level so that the path is long\\Cubefolio Library'

/** The world and the script of a scenario. */
export function buildScenario(scenario: SimulatedScenario): ScenarioScript {
  const none = { startGeneration: null, crashAfterSteps: null, recoverAfterListing: false, sessions: [] }
  switch (scenario) {
    case 'first-run':
      return { ...none, world: world(settingsFor({ firstRun: true }), []) }
    case 'empty-library':
      return { ...none, world: world(settingsFor(), [[DEFAULT_LIBRARY_DIR, { collections: [], orphans: [] }]]) }
    case 'populated': {
      const sessions = [failedSession()]
      return {
        ...none,
        sessions,
        world: world(settingsFor(), [[DEFAULT_LIBRARY_DIR, populatedLibrary()]], finishedOperations(), sessions),
      }
    }
    case 'library-missing':
      return {
        ...none,
        world: world(settingsFor({ libraryDir: 'E:\\Cubefolio Library' }), [[CHOSEN_FOLDER, null]]),
      }
    case 'generating':
    case 'engine-crash': {
      const library: SimLibrary = { collections: [freshCurrent()], orphans: [] }
      return {
        ...none,
        world: world(settingsFor(), [[DEFAULT_LIBRARY_DIR, library]]),
        startGeneration: 'vanilla-current',
        crashAfterSteps: scenario === 'engine-crash' ? 9 : null,
      }
    }
    case 'rendering':
      return {
        ...none,
        world: world(settingsFor(), [[DEFAULT_LIBRARY_DIR, renderingLibrary()]]),
        startGeneration: 'vanilla-current',
        // About four minutes of render: time to watch the live feed.
        renderMs: 240_000,
      }
    case 'recovery': {
      const library = populatedLibrary()
      const current = library.collections[0]
      if (current !== undefined) {
        current.transactionOpen = true
        current.journal = {
          id: '20261128-071502-integration-26.2',
          reason: 'the integration was cut after its copy step; its steps were replayed',
        }
      }
      return { ...none, world: world(settingsFor(), [[DEFAULT_LIBRARY_DIR, library]]), recoverAfterListing: true }
    }
    case 'long-text':
      return {
        ...none,
        world: world(settingsFor({ libraryDir: LONG_LIBRARY_DIR }), [[LONG_LIBRARY_DIR, longTextLibrary()]]),
      }
    case 'large-library':
      return { ...none, world: world(settingsFor(), [[DEFAULT_LIBRARY_DIR, largeLibrary()]]) }
    case 'huge-library':
      return { ...none, world: world(settingsFor(), [[DEFAULT_LIBRARY_DIR, hugeLibrary()]]) }
    case 'expected-failures':
      return { ...none, world: world(settingsFor(), [[DEFAULT_LIBRARY_DIR, expectedFailuresLibrary()]]) }
  }
}
