// The in-memory world of the simulated engine (the development pages, MAS_DEV_PAGE): a
// computer with synthetic folders, libraries and collections, and the builders that turn it into
// the results of the contract. Synthetic data only: no image, no file, no game is read or written.
// The index of a collection, its plans and its reports are built on first use (simulatedIndex.ts),
// so that a library of 20,000 elements costs nothing until a screen reads it.
import {
  CLI_OUTPUT_SCHEMA_VERSION,
  collectionFormatVersion,
  expectedFailureLookup,
  FILE_FORMATS,
  GAME_MEMORY_MB,
  RENDER_TYPES,
  noLongerExpected,
  TRACKS_LATEST_RELEASE,
  type AssetChangeSummary,
  type CacheStatus,
  type CollectionKind,
  type CollectionListOutput,
  type CollectionManifest,
  type CollectionProfile,
  type CollectionShowOutput,
  type ExpectedFailure,
  type HistoryEntry,
  type KeptOutput,
  type LibraryReport,
  type LibraryVerifyOutput,
  type ModRef,
  type ReportKind,
  type ResourcePackRef,
  type Settings,
  type UpdateDiscardOutput,
  type UpdateIntegrateOutput,
  type UpdatePreviewOutput,
  type UpdateShowOutput,
  type VersionsList,
  type VersionSupport,
  type WatchCheckOutput,
} from '@mas/contracts'
import {
  elementsBehind,
  type CacheDetail,
  type CollectionDetail,
  type CollectionListView,
  type CollectionStatus,
  type EngineStatus,
  type LibraryStatus,
  type OperationSnapshot,
  type SettingsView,
} from '@mas/contracts/ipc'
import { PRODUCT } from '../../shared/product.ts'
import { fakeSha256, type SpecChoice } from './simulatedCatalog.ts'
import { previousVersionsOf } from './simulatedSeries.ts'
import { countsOf, planCountsOf, type SimIndex, type SimIntegration, type SimPlan } from './simulatedIndex.ts'

// ---------------------------------------------------------------------------------------------
// The synthetic computer

export const DEMO_HOME = 'C:\\Users\\Demo'
export const DEFAULT_LIBRARY_DIR = `${DEMO_HOME}\\Documents\\Cubefolio Library`
export const CONFIG_DIR = `${DEMO_HOME}\\AppData\\Roaming\\${PRODUCT.name}`
export const DATA_DIR = `${DEMO_HOME}\\AppData\\Local\\${PRODUCT.name}`
/** What the folder dialog of the simulation answers. */
export const CHOSEN_FOLDER = 'D:\\Demo\\Cubefolio Library'

export const join = (...parts: string[]): string => parts.join('\\')
/** A path with `/` (collection layout) as a Windows path under `base`. */
export const under = (base: string, relative: string): string => join(base, ...relative.split('/'))

// ---------------------------------------------------------------------------------------------
// Values built on first use

export interface Lazy<T> {
  value: T | null
  readonly make: () => T
}

export const lazy = <T>(make: () => T): Lazy<T> => ({ value: null, make })
export const ready = <T>(value: T): Lazy<T> => ({ value, make: () => value })

export function force<T>(item: Lazy<T>): T {
  item.value ??= item.make()
  return item.value
}

// ---------------------------------------------------------------------------------------------
// The model

/** A plan waiting in the staging area (NEW/<version>/, UPDATED/<version>/). */
export interface SimStaged {
  readonly version: string
  readonly plan: Lazy<SimPlan>
  readonly createdAt: string
  updatedAt: string
  /** The report of the preview that staged it. */
  readonly reportId: string
  readonly sessions: { readonly enumeration: string | null; readonly render: string | null }
  /**
   * Wave U7 (D-235): the plan's use of the shared render cache (update-plan.json 1.1 `cache`) and the
   * entries served from it (`cached`); absent when no bucket matched.
   */
  readonly cache?: {
    readonly bucketIds: readonly string[]
    readonly checkKeys: readonly string[]
    readonly mismatches: readonly string[]
    readonly cachedKeys: ReadonlySet<string>
  }
}

/** A file of REPORTS/. */
export interface SimReport {
  readonly id: string
  readonly kind: ReportKind
  readonly startedAt: string
  readonly finishedAt: string
  readonly from: string | null
  readonly to: string
  /** REPORTS/<id>.json cannot be read: why. */
  readonly unreadable: string | null
  readonly htmlExists: boolean
  /** null exactly when unreadable. */
  readonly body: Lazy<LibraryReport> | null
}

export interface SimCollection {
  id: string
  name: string
  kind: CollectionKind
  frozen: boolean
  minecraftVersion: string
  revision: number
  profile: CollectionProfile
  /** How many optional elements the profile takes (simulatedCatalog.ts). */
  choice: SpecChoice
  createdAt: string
  lastGeneration: CollectionManifest['lastGeneration']
  /** A transaction was cut: replayed when the collection is next opened. */
  transactionOpen: boolean
  /** The journal replayed then, and why. */
  journal: { readonly id: string; readonly reason: string } | null
  staged: SimStaged | null
  /** collection.json cannot be read: the listing shows nulls and this message. */
  problem: string | null
  /** LIBRARY/index.json; null before the first integration. Never changed in place (shared by copies). */
  index: Lazy<SimIndex> | null
  /** Keys whose image is missing from LIBRARY/ (a verification finds them). */
  missing: Set<string>
  reports: SimReport[]
  history: HistoryEntry[]
  /** D-248: the failures acknowledged as expected (METADATA/expected-failures.json); none when absent. */
  expectedFailures?: ExpectedFailure[]
  /** The folder under collections/ (D-139); the id when absent (a collection made before the rename followed the name). */
  folder?: string
  /** A scenario where Windows keeps a file of this folder open: every rename is refused (`folder-in-use`). */
  renameRefusal?: 'folder-in-use'
  /** D-243: a scenario where Windows does not take this folder into the Recycle Bin (`not-recycled`). */
  deleteRefusal?: 'not-recycled'
  /**
   * The packs the integrated images were drawn with (wave U6A, D-216); absent: those of the profile.
   * An integration removes it (simulatedEnvironments.ts).
   */
  renderedPacks?: readonly ResourcePackRef[]
  /** Wave U6B: the mods the integrated images were drawn with; absent: those of the profile. */
  renderedMods?: readonly ModRef[]
}

/** The folder name of a collection under collections/. */
export const folderOf = (collection: SimCollection): string => collection.folder ?? collection.id

export interface SimLibrary {
  collections: SimCollection[]
  orphans: string[]
}

export interface SimCacheModel {
  versions: { id: string; bytes: number }[]
  runtimes: { component: string; bytes: number }[]
  instances: { id: string; bytes: number }[]
  sessions: { bytes: number; files: number }
  catalog: { bytes: number; files: number }
}

export type InstallState = VersionsList['versions'][number]['install']

export interface SimWorld {
  settings: Settings
  /** Library folders of the computer: a library, or null for a folder without library.json. A folder absent from the map does not exist. */
  folders: Map<string, SimLibrary | null>
  engine: EngineStatus
  operations: Map<string, OperationSnapshot>
  cache: SimCacheModel
  /** Collections whose last game operation was interrupted (the next one resumes). */
  interrupted: Set<string>
  /** Install states changed since the start (versions.install, a preparation). */
  installs: Map<string, InstallState>
  /** Session folders of `<data>/sessions`. */
  sessions: Set<string>
  /** The asset comparisons the data folder keeps, by version (wave U4). */
  assetChanges: Map<string, AssetChangeSummary>
}

export const indexOf = (collection: SimCollection): SimIndex | null =>
  collection.index === null ? null : force(collection.index)

export const planOf = (staged: SimStaged): SimPlan => force(staged.plan)

/** End of the first integration of each version (history.json): the date of addition of its elements. */
export function addedDatesOf(collection: SimCollection): Map<string, string> {
  const dates = new Map<string, string>()
  for (const entry of collection.history) {
    if (entry.operation === 'integration' && !dates.has(entry.minecraftVersion)) {
      dates.set(entry.minecraftVersion, entry.at)
    }
  }
  return dates
}

// ---------------------------------------------------------------------------------------------
// The version catalog (synthetic: dates and families as docs/VERSION_COMPATIBILITY.md names them)

export const LATEST_RELEASE = '26.3'
export const LATEST_SNAPSHOT = '26.4-pre-3'

/** A catalog entry without what the data folder keeps about it (its asset comparison). */
/** A row of the simulated catalog; `previous` and `changes` are added when the list is read. */
type CatalogEntry = Omit<VersionsList['versions'][number], 'changes' | 'previous'>

const SUPPORTED: VersionSupport = { status: 'supported', reason: null, coverage: [...RENDER_TYPES], detail: null }
const NO_AGENT: VersionSupport = { status: 'not-yet', reason: 'no-agent', coverage: [], detail: null }
const NO_FAMILY: VersionSupport = { status: 'not-yet', reason: 'no-family', coverage: [], detail: null }
const partly = (...coverage: VersionSupport['coverage']): VersionSupport => ({
  status: 'partial',
  reason: 'partial-coverage',
  coverage,
  detail: null,
})

/** A very long explanation of the engine, with a path and two fingerprints (layout checks). */
export const AGENT_ERROR_DETAIL =
  'agent fabric-26: jar C:\\Users\\Demo\\AppData\\Local\\Programs\\Cubefolio\\resources\\agents\\' +
  `mas-agent-fabric-26-1.0.0+26.4-snapshot-5.jar was modified (SHA-256 ${fakeSha256('found')}, manifest says ` +
  `${fakeSha256('listed')}); the agent listed for this version cannot be used until it is built again: run "npm run ` +
  'agents:build", or install the application again from its release page. Nothing was written to the data folder, ' +
  'and no game file was downloaded for this version.'
const BROKEN_AGENT: VersionSupport = {
  status: 'error',
  reason: 'agent-unusable',
  coverage: [],
  detail: AGENT_ERROR_DETAIL,
}

const FABRIC = 'fabric-26'
const EPSILON = 'java-runtime-epsilon'

export const CATALOG: CatalogEntry[] = [
  catalogEntry(LATEST_SNAPSHOT, 'snapshot', '2026-11-28T08:00:00Z', FABRIC, NO_AGENT),
  catalogEntry('26.4-pre-2', 'snapshot', '2026-11-27T15:00:00Z', FABRIC, NO_AGENT),
  catalogEntry('26.4-pre-1', 'snapshot', '2026-11-27T09:00:00Z', FABRIC, SUPPORTED, EPSILON),
  catalogEntry('26.4-snapshot-8', 'snapshot', '2026-11-26T14:00:00Z', FABRIC, partly('inventory'), EPSILON),
  catalogEntry('26.4-snapshot-7', 'snapshot', '2026-11-25T14:00:00Z', FABRIC, NO_AGENT),
  catalogEntry('26.4-snapshot-6', 'snapshot', '2026-11-24T14:00:00Z', FABRIC, NO_AGENT),
  catalogEntry('26.4-snapshot-5', 'snapshot', '2026-11-23T14:00:00Z', FABRIC, BROKEN_AGENT),
  catalogEntry('26.4-snapshot-4', 'snapshot', '2026-11-22T14:00:00Z', FABRIC, NO_AGENT),
  catalogEntry('26.4-snapshot-3', 'snapshot', '2026-11-21T14:00:00Z', FABRIC, NO_AGENT),
  catalogEntry('26.4-snapshot-2', 'snapshot', '2026-11-20T14:00:00Z', FABRIC, NO_AGENT),
  catalogEntry('26.4-snapshot-1', 'snapshot', '2026-11-19T14:00:00Z', FABRIC, NO_AGENT),
  catalogEntry('26.3', 'release', '2026-11-17T10:00:00Z', FABRIC, SUPPORTED, EPSILON, 'complete'),
  catalogEntry('26.3-rc-1', 'snapshot', '2026-11-13T14:00:00Z', FABRIC, NO_AGENT),
  catalogEntry('26.3-pre-1', 'snapshot', '2026-11-09T14:00:00Z', FABRIC, NO_AGENT),
  catalogEntry('26.2', 'release', '2026-09-30T10:00:00Z', FABRIC, SUPPORTED, EPSILON, 'complete'),
  catalogEntry('26.2-rc-1', 'snapshot', '2026-09-28T10:00:00Z', FABRIC, NO_AGENT),
  catalogEntry('26.1.1', 'release', '2026-07-10T10:00:00Z', FABRIC, SUPPORTED),
  catalogEntry('26.1', 'release', '2026-06-24T10:00:00Z', FABRIC, SUPPORTED),
  catalogEntry('26.1-rc-1', 'snapshot', '2026-06-20T10:00:00Z', FABRIC, NO_AGENT),
  catalogEntry(
    '1.21.11',
    'release',
    '2025-12-09T10:00:00Z',
    'fabric-1.21.5-1.21.11',
    SUPPORTED,
    'java-runtime-delta',
    'partial',
  ),
  // The agent of the family is built for 1.21.11 only (docs/VERSION_COMPATIBILITY.md).
  catalogEntry('1.21.10', 'release', '2025-10-07T10:00:00Z', 'fabric-1.21.5-1.21.11', NO_AGENT),
  catalogEntry('1.21.9', 'release', '2025-09-30T10:00:00Z', 'fabric-1.21.5-1.21.11', NO_AGENT),
  catalogEntry('1.20.4', 'release', '2023-12-07T10:00:00Z', 'fabric-1.19.3-1.20.4', NO_AGENT),
  catalogEntry('1.19.2', 'release', '2022-08-05T10:00:00Z', 'fabric-1.17-1.19.2', NO_AGENT),
  catalogEntry('1.19', 'release', '2022-06-07T10:00:00Z', 'fabric-1.17-1.19.2', NO_AGENT),
  // A weekly id with no number of its own and no separator (an April Fools snapshot): the engine puts
  // it in the series of the next release; the longest word of the list (layout checks).
  {
    ...catalogEntry('22w13oneblockatatime', 'snapshot', '2022-04-01T10:00:00Z', 'fabric-1.17-1.19.2', NO_AGENT),
    series: '1.19',
  },
  catalogEntry('1.16.5', 'release', '2021-01-15T10:00:00Z', 'fabric-1.15-1.16', SUPPORTED),
  catalogEntry('1.12.2', 'release', '2017-09-18T10:00:00Z', 'legacy-1.9-1.12', partly('inventory', 'blockstate')),
  catalogEntry('1.8.9', 'release', '2015-12-09T10:00:00Z', 'legacy-1.8', SUPPORTED, 'jre-legacy', 'complete'),
  catalogEntry('1.7.10', 'release', '2014-06-26T10:00:00Z', null, NO_FAMILY),
]

/** The series of a version: "26.4" for 26.4-pre-1, "1.21" for 1.21.11. */
function seriesOf(id: string): string {
  return (id.split('-')[0] ?? id).split('.').slice(0, 2).join('.')
}

function catalogEntry(
  id: string,
  type: 'release' | 'snapshot',
  releaseTime: string,
  family: string | null,
  support: VersionSupport,
  javaComponent: string | null = null,
  install: InstallState = 'absent',
): CatalogEntry {
  const supported = support.status === 'supported' || support.status === 'partial'
  return {
    id,
    type,
    releaseTime,
    series: seriesOf(id),
    family,
    supported,
    support,
    javaComponent,
    install,
  }
}

const PREVIOUS = previousVersionsOf(CATALOG)

/** What the simulated engine compares a version with (the engine's rule, simulatedSeries.ts). */
export function previousInCatalog(version: string): string | null {
  return PREVIOUS.get(version) ?? null
}

export const catalogEntryOf = (version: string): CatalogEntry | undefined =>
  CATALOG.find((entry) => entry.id === version)

export function isSupported(version: string): boolean {
  return catalogEntryOf(version)?.supported === true
}

export function installOf(world: SimWorld, version: string): InstallState {
  return world.installs.get(version) ?? catalogEntryOf(version)?.install ?? 'absent'
}

/** The Java runtime a family plays with (synthetic versions). */
export function javaOf(family: string): { readonly component: string; readonly version: string } {
  if (family === 'fabric-26') return { component: 'java-runtime-epsilon', version: '25.0.1' }
  if (family === 'fabric-1.21.5-1.21.11') return { component: 'java-runtime-delta', version: '21.0.7' }
  if (family === 'fabric-1.19.3-1.20.4') return { component: 'java-runtime-gamma', version: '17.0.8' }
  return { component: 'jre-legacy', version: '1.8.0_202' }
}

export function loaderOf(family: string): { readonly kind: string; readonly version: string } {
  return family.startsWith('fabric-')
    ? { kind: 'fabric', version: '0.17.3' }
    : { kind: 'launchwrapper', version: '1.12' }
}

export const AGENT_VERSION = '1.0.0'
export const RENDER_REVISION = 3

// ---------------------------------------------------------------------------------------------
// Ids and dates

/** `2026-11-28T10:42:07Z`: library files keep the second. */
export const isoSecond = (at: Date): string => at.toISOString().replace(/\.\d{3}Z$/, 'Z')

/** `<yyyymmdd>-<hhmmss>`. */
export function stampOf(at: Date): string {
  const iso = at.toISOString()
  return `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}-${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}`
}

/** `<yyyymmdd>-<hhmmss>-<kind>[-<version>]`, as collectionLayout.ts operationId writes it. */
export function reportId(kind: string, at: Date, version: string | null = null): string {
  return version === null ? `${stampOf(at)}-${kind}` : `${stampOf(at)}-${kind}-${version}`
}

/** The id a name gives (lower case, digits, dashes), with a suffix when taken. */
export function idFromName(name: string, taken: readonly string[]): string {
  const base =
    name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 56)
      .replace(/-+$/, '') || 'collection'
  if (!taken.includes(base)) return base
  for (let n = 2; ; n += 1) if (!taken.includes(`${base}-${n}`)) return `${base}-${n}`
}

// ---------------------------------------------------------------------------------------------
// Builders of the contract's results

export function collectionDir(libraryDir: string, id: string): string {
  return join(libraryDir, 'collections', id)
}

export function reportFiles(libraryDir: string, collectionId: string, id: string) {
  const dir = collectionDir(libraryDir, collectionId)
  return { id, json: join(dir, 'REPORTS', `${id}.json`), html: join(dir, 'REPORTS', `${id}.html`) }
}

export function statusOf(collection: SimCollection): CollectionStatus {
  if (collection.problem !== null) return 'problem'
  if (collection.transactionOpen) return 'recovering'
  if (collection.staged !== null) return 'staged'
  if (collection.revision === 0) return 'empty'
  if (collection.frozen) return 'frozen'
  return 'ready'
}

export function manifestOf(collection: SimCollection): CollectionManifest {
  return {
    format: FILE_FORMATS.collection.format,
    // 1.1 only for a collection of several sizes; one size stays exactly 1.0 (D-153).
    formatVersion: collectionFormatVersion(collection.profile),
    id: collection.id,
    name: collection.name,
    kind: collection.kind,
    frozen: collection.frozen,
    minecraftVersion: collection.minecraftVersion,
    tracks: collection.kind === 'current' ? TRACKS_LATEST_RELEASE : collection.minecraftVersion,
    revision: collection.revision,
    profile: collection.profile,
    createdAt: collection.createdAt,
    lastGeneration: collection.lastGeneration,
  }
}

const stagedVersions = (collection: SimCollection): string[] =>
  collection.staged === null ? [] : [collection.staged.version]

function listingOf(collection: SimCollection): CollectionListOutput['collections'][number] {
  const readable = collection.problem === null
  return {
    id: collection.id,
    path: `collections/${folderOf(collection)}`,
    kind: collection.kind,
    name: readable ? collection.name : null,
    frozen: readable ? collection.frozen : null,
    minecraftVersion: readable ? collection.minecraftVersion : null,
    revision: readable ? collection.revision : null,
    transactionOpen: collection.transactionOpen,
    staged: stagedVersions(collection),
    problem: collection.problem,
  }
}

function factsOf(collection: SimCollection): CollectionListView['facts'][number] {
  const readable = collection.problem === null
  return {
    id: collection.id,
    status: statusOf(collection),
    elements: readable ? (indexOf(collection)?.active ?? null) : null,
    createdAt: readable ? collection.createdAt : null,
    lastGeneratedAt: readable ? (collection.lastGeneration?.at ?? null) : null,
  }
}

export function listViewOf(libraryDir: string, library: SimLibrary): CollectionListView {
  return {
    listing: {
      schema: CLI_OUTPUT_SCHEMA_VERSION,
      library: libraryDir,
      collections: library.collections.map(listingOf),
      orphans: library.orphans,
    },
    facts: library.collections.map(factsOf),
  }
}

function showOf(libraryDir: string, collection: SimCollection): CollectionShowOutput {
  const index = indexOf(collection)
  return {
    schema: CLI_OUTPUT_SCHEMA_VERSION,
    library: libraryDir,
    dir: collectionDir(libraryDir, folderOf(collection)),
    collection: manifestOf(collection),
    transactionOpen: collection.transactionOpen,
    staged: stagedVersions(collection),
    elements: index === null ? null : { active: index.active, removed: index.records.length - index.active },
    history: {
      total: collection.history.length,
      recent: collection.history.slice(-RECENT_HISTORY),
      environmentChanges: environmentChangesOf(collection.history, RECENT_HISTORY),
    },
  }
}

/** Lines of history `collections.show` gives (the last ones). */
const RECENT_HISTORY = 10

const RENDERING_CODES: ReadonlySet<string> = new Set(['generation', 'preview', 'regeneration'])

/**
 * Wave U7 (D-239): for each rendering line among the last `recent` lines of the history (summary code
 * `generation`, `preview` or `regeneration`), the `environment` lines written since the previous
 * rendering line of the whole history, oldest first; a rendering line with no change is left out.
 */
export function environmentChangesOf(
  history: readonly HistoryEntry[],
  recent: number,
): CollectionShowOutput['history']['environmentChanges'] {
  const firstRecent = Math.max(0, history.length - recent)
  const result: CollectionShowOutput['history']['environmentChanges'] = []
  let since: HistoryEntry[] = []
  history.forEach((entry, position) => {
    if (entry.operation === 'environment') {
      since.push(entry)
      return
    }
    if (!RENDERING_CODES.has(entry.summaryCode ?? entry.operation)) return
    if (position >= firstRecent && since.length > 0) {
      result.push({ at: entry.at, revision: entry.revision, changes: since.map((line) => ({ ...line })) })
    }
    since = []
  })
  return result
}

/**
 * Wave U7 (D-239): the collection with packs and mods (Crisp 26.2) had its environment set between its
 * creation and its first generation, so that its history shows the environment changes under that
 * generation.
 */
export const ENVIRONMENT_CHANGES_DEMO_COLLECTION = 'crisp-26.2'

export function addEnvironmentChangesDemo(world: SimWorld): void {
  const collection = world.folders
    .get(libraryDirOf(world))
    ?.collections.find((item) => item.id === ENVIRONMENT_CHANGES_DEMO_COLLECTION)
  if (
    collection === undefined ||
    collection.history.some((entry) => entry.operation === 'environment' && entry.revision === 0)
  )
    return
  const created = collection.history.findIndex((entry) => entry.operation === 'create')
  if (created < 0) return
  const at = (minutes: number): string =>
    new Date(Date.parse(collection.createdAt) + minutes * 60_000).toISOString().replace('.000Z', 'Z')
  collection.history.splice(
    created + 1,
    0,
    {
      at: at(5),
      operation: 'environment',
      revision: 0,
      minecraftVersion: collection.minecraftVersion,
      report: null,
      summary: 'Resource packs changed: Crisp Edges 32x, Pastel Leaves (top first).',
      summaryCode: 'environment',
      summaryParams: { packs: 2, added: 2, removed: 0, moved: 0 },
    },
    {
      at: at(6),
      operation: 'environment',
      revision: 0,
      minecraftVersion: collection.minecraftVersion,
      report: null,
      summary: 'Mods changed: Fabric API, Ruby Tools.',
      summaryCode: 'environment',
      summaryParams: { packs: 2, added: 0, removed: 0, moved: 0, mods: 2, modsAdded: 2, modsRemoved: 0 },
    },
  )
}

/** Images of a staging area: new and updated ones, and the difference images. */
export function stagedImagesOf(plan: SimPlan): { newImages: number; updatedImages: number; diffImages: number } {
  let newImages = 0
  let updatedImages = 0
  let diffImages = 0
  for (const entry of plan.entries) {
    if (entry.staged !== null) {
      if (entry.class === 'new') newImages += 1
      else updatedImages += 1
    }
    if ((entry.comparison?.diffPath ?? null) !== null) diffImages += 1
  }
  return { newImages, updatedImages, diffImages }
}

export function planFileOf(libraryDir: string, collection: SimCollection, version: string): string {
  return join(collectionDir(libraryDir, folderOf(collection)), 'UPDATED', version, 'update-plan.json')
}

export function stagedShowOf(libraryDir: string, collection: SimCollection): UpdateShowOutput | null {
  const staged = collection.staged
  if (staged === null) return null
  const plan = planOf(staged)
  const images = stagedImagesOf(plan)
  const report = reportFiles(libraryDir, collection.id, staged.reportId)
  // D-248: as core's updateShowOutput, the acknowledgements read now mark the failures they match.
  const acknowledged = collection.expectedFailures ?? []
  const lookup = expectedFailureLookup(acknowledged)
  const unused = noLongerExpected(acknowledged, plan.entries)
  const areas: ('NEW' | 'UPDATED')[] = []
  if (images.newImages > 0) areas.push('NEW')
  if (images.updatedImages > 0 || images.diffImages > 0) areas.push('UPDATED')
  return {
    schema: CLI_OUTPUT_SCHEMA_VERSION,
    library: libraryDir,
    collectionId: collection.id,
    dir: collectionDir(libraryDir, folderOf(collection)),
    kind: collection.kind,
    minecraftVersion: collection.minecraftVersion,
    revision: collection.revision,
    frozen: collection.frozen,
    staged: [{ minecraftVersion: staged.version, areas, ...images, planStatus: 'staged', planProblem: null }],
    plan: {
      version: staged.version,
      path: planFileOf(libraryDir, collection, staged.version),
      mode: plan.mode,
      status: 'staged',
      fromVersion: plan.fromVersion,
      full: plan.full,
      scope: {
        keys: plan.scope.keys === null ? null : [...plan.scope.keys],
        categories: plan.scope.categories === null ? null : [...plan.scope.categories],
      },
      createdAt: staged.createdAt,
      updatedAt: staged.updatedAt,
      counts: planCountsOf(plan),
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
          failure: entry.failure === null ? null : { ...entry.failure },
          ...(staged.cache?.cachedKeys.has(entry.key) === true ? { cached: true as const } : {}),
          ...(entry.class === 'failed' && entry.failure !== null && lookup.get(entry.key) === entry.failure.code
            ? { expected: true as const }
            : {}),
        })),
      ...(unused.length === 0 ? {} : { noLongerExpected: unused }),
      ...(staged.cache === undefined
        ? {}
        : {
            cache: {
              bucketIds: [...staged.cache.bucketIds],
              checkKeys: [...staged.cache.checkKeys],
              mismatches: [...staged.cache.mismatches],
            },
          }),
    },
    report: { json: report.json, html: report.html },
    alerts: plan.alerts.map((alert) => ({ ...alert })),
    latestRelease: collection.kind === 'current' ? LATEST_RELEASE : null,
    stale: collection.kind === 'current' && staged.version !== LATEST_RELEASE,
  }
}

export type UnavailableAction = 'generate' | 'rename' | 'duplicate' | 'verify' | 'integrate' | 'discard' | 'delete'
/** An action absent from the map is offered. */
export type Unavailable = Partial<Record<UnavailableAction, string>>

/** Why each action is not offered, in the precedence the engine uses. */
export function unavailableOf(
  collection: SimCollection,
  context: { readonly busy: boolean; readonly licensed: boolean },
): Unavailable {
  const unavailable: Unavailable = {}
  const status = statusOf(collection)
  const nothingStaged = 'Nothing waits in the staging area.'
  if (status === 'problem' || status === 'recovering') {
    const reason =
      collection.problem ?? 'A transaction was cut: it is replayed or undone when the collection is next opened.'
    for (const action of ['generate', 'rename', 'duplicate', 'integrate', 'discard'] as const)
      unavailable[action] = reason
    // D-243: a collection that cannot be read can be deleted; a cut transaction is settled first.
    if (status === 'recovering') unavailable.delete = reason
    if (context.busy) unavailable.delete ??= 'An operation runs on this collection.'
    return unavailable
  }
  if (collection.frozen) {
    unavailable.generate = 'The collection is frozen: read and verify only.'
    unavailable.rename = 'The collection is frozen: read and verify only.'
  } else if (collection.staged !== null) {
    unavailable.generate = 'Images wait in the staging area: integrate or discard them first.'
  } else if (collection.revision > 0) {
    unavailable.generate = 'The collection is generated already: its updates are previewed from the Updates screen.'
  } else if (!isSupported(collection.minecraftVersion)) {
    unavailable.generate = `No capture agent is built for ${collection.minecraftVersion} yet.`
  } else if (!context.licensed) {
    unavailable.generate = 'Nothing is downloaded nor launched before the licence attestation.'
  }
  if (collection.staged === null) {
    unavailable.integrate = nothingStaged
    unavailable.discard = nothingStaged
  }
  if (context.busy) {
    const reason = 'An operation runs on this collection.'
    for (const action of ['generate', 'rename', 'duplicate', 'verify', 'integrate', 'discard', 'delete'] as const) {
      unavailable[action] ??= reason
    }
  }
  return unavailable
}

export function detailOf(
  libraryDir: string,
  collection: SimCollection,
  context: { readonly busy: boolean; readonly licensed: boolean },
): CollectionDetail {
  const index = indexOf(collection)
  const counts = index === null ? null : countsOf(index)
  return {
    show: showOf(libraryDir, collection),
    facts: factsOf(collection),
    counts:
      index === null || counts === null
        ? null
        : {
            total: index.active,
            ...counts,
            behind: elementsBehind(index.records, collection.minecraftVersion),
          },
    staged: stagedShowOf(libraryDir, collection),
    expectedFailures: (collection.expectedFailures ?? []).map((failure) => ({ ...failure })),
    unavailable: unavailableOf(collection, context),
  }
}

export function libraryStatusOf(world: SimWorld): LibraryStatus {
  const path = libraryDirOf(world)
  const folder = world.folders.get(path)
  if (folder === undefined) {
    return {
      state: 'missing',
      path,
      problem: `The folder ${path} does not exist (removed, or a drive that is not connected).`,
      collections: null,
    }
  }
  if (folder === null) return { state: 'not-initialized', path, problem: null, collections: null }
  return { state: 'ready', path, problem: null, collections: folder.collections.length }
}

/** The collection of the sizes demonstration (wave U3) and its sizes: Minecraft renders 512 px. */
export const SIZES_DEMO_COLLECTION = 'vanilla-current'
export const SIZES_DEMO_SIZES = [64, 128, 512] as const

/**
 * Wave U3 (D-153, D-155): in a library that holds it, the current collection is wanted at several
 * sizes (collection.json 1.1) and two exports are kept in step with it, one whose last run succeeded
 * and one that failed, so that the development pages show every new state.
 */
export function addSizesDemo(world: SimWorld): void {
  const libraryDir = libraryDirOf(world)
  const collection = world.folders.get(libraryDir)?.collections.find((item) => item.id === SIZES_DEMO_COLLECTION)
  if (collection === undefined || collection.profile.render.size !== 512) return
  collection.profile = { ...collection.profile, sizes: [...SIZES_DEMO_SIZES] }
  const keptOutputs: KeptOutput[] = [
    {
      library: libraryDir,
      collectionId: collection.id,
      profile: 'web',
      sizes: [64, 128],
      destination: 'D:\\Demo\\Exports\\Site of the server\\vanilla-current-web',
      zip: false,
      since: '2026-11-20T10:00:00Z',
      lastRun: { at: '2026-11-28T09:40:00Z', ok: true, message: null },
    },
    {
      library: libraryDir,
      collectionId: collection.id,
      profile: 'launcher',
      destination: 'E:\\Launcher assets\\vanilla-current-launcher.zip',
      zip: true,
      since: '2026-11-21T15:30:00Z',
      lastRun: {
        at: '2026-11-28T09:41:00Z',
        ok: false,
        message:
          'E:\\Launcher assets\\vanilla-current-launcher.zip cannot be written: the drive E: is not connected. Nothing was changed there.',
      },
    },
  ]
  world.settings = { ...world.settings, exports: { ...world.settings.exports, keptOutputs } }
}

export function libraryDirOf(world: SimWorld): string {
  return world.settings.libraryDir ?? DEFAULT_LIBRARY_DIR
}

export function settingsViewOf(world: SimWorld): SettingsView {
  return {
    settings: world.settings,
    paths: {
      configDir: CONFIG_DIR,
      dataDir: DATA_DIR,
      libraryDir: libraryDirOf(world),
      logsDir: join(DATA_DIR, 'logs'),
      settingsFile: join(CONFIG_DIR, 'settings.json'),
    },
    overridden: { configDir: false, dataDir: false, libraryDir: false },
    defaults: { libraryDir: DEFAULT_LIBRARY_DIR, gameMemoryMb: GAME_MEMORY_MB.default },
  }
}

export function versionsListOf(world: SimWorld, fetchedAt: string): VersionsList {
  return {
    schema: CLI_OUTPUT_SCHEMA_VERSION,
    catalog: {
      source: 'network',
      fetchedAt,
      warning: null,
      latest: { release: LATEST_RELEASE, snapshot: LATEST_SNAPSHOT },
    },
    versions: CATALOG.map((entry) => {
      const install = installOf(world, entry.id)
      const javaComponent =
        entry.javaComponent ?? (install !== 'absent' && entry.family !== null ? javaOf(entry.family).component : null)
      return {
        ...entry,
        install,
        javaComponent,
        previous: previousInCatalog(entry.id),
        changes: world.assetChanges.get(entry.id) ?? null,
      }
    }),
  }
}

export function watchCheckOf(libraryDir: string, library: SimLibrary, checkedAt: string): WatchCheckOutput {
  const readable = library.collections.filter((collection) => collection.problem === null)
  const collections = readable.map((collection) => {
    const tracked = collection.kind === 'current'
    const behind = tracked && collection.minecraftVersion !== LATEST_RELEASE
    const staged = stagedVersions(collection)
    return {
      id: collection.id,
      kind: collection.kind,
      minecraftVersion: collection.minecraftVersion,
      revision: collection.revision,
      status: tracked ? (behind ? 'behind' : 'up-to-date') : 'not-tracked',
      supported: isSupported(collection.minecraftVersion),
      staged,
      previewPending: staged.includes(LATEST_RELEASE),
      action: behind ? `mas update preview --collection ${collection.id}` : null,
    } as const
  })
  return {
    schema: CLI_OUTPUT_SCHEMA_VERSION,
    library: libraryDir,
    latestRelease: LATEST_RELEASE,
    checkedAt,
    source: 'network',
    manifestFetchedAt: checkedAt,
    warning: null,
    latestSupported: isSupported(LATEST_RELEASE),
    collections,
    behind: collections.filter((item) => item.status === 'behind').map((item) => item.id),
    unreadable: library.collections
      .filter((collection) => collection.problem !== null)
      .map((collection) => ({ id: collection.id, kind: collection.kind, problem: collection.problem ?? '' })),
  }
}

/** The cache, with the instances a running game operation uses locked. */
export function cacheDetailOf(world: SimWorld, lockedVersions: ReadonlySet<string>): Omit<CacheDetail, 'renders'> {
  const { cache } = world
  const sum = (items: readonly { bytes: number }[]): number => items.reduce((total, item) => total + item.bytes, 0)
  const parts: CacheStatus['parts'] = [
    { part: 'store', path: join(DATA_DIR, 'store'), bytes: sum(cache.versions), files: cache.versions.length * 412 },
    {
      part: 'runtimes',
      path: join(DATA_DIR, 'runtimes'),
      bytes: sum(cache.runtimes),
      files: cache.runtimes.length * 260,
    },
    {
      part: 'instances',
      path: join(DATA_DIR, 'instances'),
      bytes: sum(cache.instances),
      files: cache.instances.length * 38,
    },
    { part: 'sessions', path: join(DATA_DIR, 'sessions'), ...cache.sessions },
    { part: 'catalog', path: join(DATA_DIR, 'catalog'), ...cache.catalog },
  ]
  return {
    status: {
      schema: CLI_OUTPUT_SCHEMA_VERSION,
      dataDir: DATA_DIR,
      parts,
      totalBytes: parts.reduce((total, part) => total + part.bytes, 0),
    },
    versions: cache.versions.map((item) => ({ ...item })),
    runtimes: cache.runtimes.map((item) => ({ ...item })),
    instances: cache.instances.map((item) => ({ ...item, locked: lockedVersions.has(item.id) })),
  }
}

// ---- results of the operations

export function previewOf(
  libraryDir: string,
  collection: SimCollection,
  staged: SimStaged,
  operation: 'preview' | 'regenerate',
  durationMs: number,
  resumed: boolean,
): UpdatePreviewOutput {
  const plan = planOf(staged)
  return {
    schema: CLI_OUTPUT_SCHEMA_VERSION,
    library: libraryDir,
    operation,
    ok: true,
    interrupted: false,
    collections: [
      {
        collectionId: collection.id,
        version: staged.version,
        status: 'done',
        result: {
          mode: plan.mode,
          fromVersion: plan.fromVersion,
          toVersion: staged.version,
          status: 'staged',
          counts: planCountsOf(plan),
          plan: planFileOf(libraryDir, collection, staged.version),
          report: reportFiles(libraryDir, collection.id, staged.reportId),
          alerts: plan.alerts.map((alert) => ({ ...alert })),
          resumed,
          sessions: { ...staged.sessions },
        },
        error: null,
        durationMs,
      },
    ],
  }
}

/** What integrating the staged plan does (confirmed, with its report) or would do (reportId null). */
export function integrationOf(
  libraryDir: string,
  collection: SimCollection,
  plan: SimPlan,
  integration: SimIntegration,
  reportIdOrNull: string | null,
): UpdateIntegrateOutput {
  const confirmed = reportIdOrNull !== null
  return {
    schema: CLI_OUTPUT_SCHEMA_VERSION,
    library: libraryDir,
    collectionId: collection.id,
    version: plan.version,
    mode: plan.mode,
    confirmed,
    counts: { ...integration.counts },
    archived: [...integration.archived],
    removed: [...integration.removed],
    revision: confirmed ? collection.revision : null,
    frozen: confirmed ? collection.frozen : null,
    report: reportIdOrNull === null ? null : reportFiles(libraryDir, collection.id, reportIdOrNull),
    journal: reportIdOrNull === null ? null : `METADATA/journals/${reportIdOrNull}.json`,
  }
}

export function discardOf(
  libraryDir: string,
  collection: SimCollection,
  plan: SimPlan,
  id: string,
): UpdateDiscardOutput {
  const images = stagedImagesOf(plan)
  return {
    schema: CLI_OUTPUT_SCHEMA_VERSION,
    library: libraryDir,
    collectionId: collection.id,
    version: plan.version,
    confirmed: true,
    staged: images,
    files: images.newImages + images.updatedImages + images.diffImages + 1,
    report: reportFiles(libraryDir, collection.id, id),
  }
}

export type VerificationFindings = NonNullable<LibraryReport['verification']>['findings']

/** What a verification of the collection finds: the images missing from LIBRARY/. */
export function findingsOf(collection: SimCollection): VerificationFindings {
  const index = indexOf(collection)
  if (index === null) return []
  return [...collection.missing].flatMap((key) => {
    const record = index.byKey.get(key)
    if (record === undefined) return []
    return [
      {
        code: 'missing-file' as const,
        key,
        path: `LIBRARY/${record.path}`,
        message: `LIBRARY/${record.path} is listed by index.json but missing from the disk.`,
        suggestion: `mas collection regenerate --collection ${collection.id} --key ${key}`,
      },
    ]
  })
}

export function verificationOf(
  libraryDir: string,
  library: SimLibrary,
  collections: readonly SimCollection[],
  reportIds: ReadonlyMap<string, string>,
): LibraryVerifyOutput {
  const items = collections.map((collection) => {
    const problem = collection.problem
    const index = problem === null ? indexOf(collection) : null
    const findings = problem === null ? findingsOf(collection) : []
    const id = reportIds.get(collection.id)
    const checkedAssets = index?.records.length ?? 0
    return {
      collectionId: collection.id,
      minecraftVersion: problem === null ? collection.minecraftVersion : null,
      frozen: problem === null ? collection.frozen : null,
      checkedAssets: problem === null ? checkedAssets : null,
      checkedFiles: problem === null ? checkedAssets - findings.length + 4 : null,
      findings: findings.map((finding) => ({ ...finding })),
      error: problem,
      report: problem === null && id !== undefined ? reportFiles(libraryDir, collection.id, id) : null,
      reportError: null,
      actions:
        problem === null
          ? findings.flatMap((finding) => (finding.suggestion === null ? [] : [finding.suggestion]))
          : [`Restore collections/${collection.id}/collection.json from a backup.`],
    }
  })
  const findings = items.reduce((total, item) => total + item.findings.length, 0)
  return {
    schema: CLI_OUTPUT_SCHEMA_VERSION,
    library: libraryDir,
    ok: items.every((item) => item.error === null) && findings === 0 && library.orphans.length === 0,
    findings,
    collections: items,
    orphans: library.orphans,
  }
}
