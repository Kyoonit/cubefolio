// What every workflow does first and shares (wave 06, sections 6.7 and 8): open the library and the
// collection for writing, the recovery of a journal left by a cut before anything else, the lock,
// the refusal of a frozen collection; then the small readers of METADATA/ and the steps that write a
// report and its history line. Nothing here writes: writes are steps of a transaction
// (library/transaction.ts) or deposits of library/staging.ts.
import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import {
  type CollectionManifest,
  collectionModLoader,
  type Fingerprints,
  FingerprintsSchema,
  type History,
  type HistoryEntry,
  HistorySchema,
  type LibraryReport,
  metadataFilePath,
  operationId,
  parseLibraryFile,
  type ReportKind,
  reportPaths,
  type ResourceGraph,
  ResourceGraphSchema,
  stagingDirPath,
  UPDATED_DIR,
} from '@mas/contracts'
import { renderReportHtml } from '../diff/reportWriter.ts'
import { decodePng, pixelHash } from '../imaging/png.ts'
import { type CollectionHandle, openCollection } from '../library/collection.ts'
import { appendHistory } from '../library/history.ts'
import type { PngDecoder } from '../library/indexBuilder.ts'
import { type LibraryHandle, openLibrary, readLibraryManifest } from '../library/library.ts'
import { listStagedVersions, type StagedVersion } from '../library/staging.ts'
import { assertNotFrozen, type TransactionStep } from '../library/transaction.ts'
import { errorCode } from '../platform/atomicWrite.ts'
import { safeJoin } from '../platform/safePath.ts'
import {
  type GameAccess,
  type LibraryRef,
  type ReportFiles,
  WorkflowError,
  type WorkflowEnv,
  type WorkflowProgress,
  type WorkflowStage,
} from './types.ts'

/** imaging's decoder and pixel hash, as library/ takes them (D-71). */
export const WORKFLOW_IMAGE_DECODER: PngDecoder = { decode: decodePng, pixelHash }

/** The clock of a workflow. */
export function workflowClock(env: Pick<WorkflowEnv, 'now'>): () => Date {
  return env.now ?? (() => new Date())
}

/** Sends one progress event, if the caller listens. */
export function reportProgress(
  env: Pick<WorkflowEnv, 'onProgress'>,
  collection: string,
  stage: WorkflowStage,
  render?: WorkflowProgress['render'],
): void {
  env.onProgress?.(render === undefined ? { collection, stage } : { collection, stage, render })
}

async function asLibrary(library: LibraryRef): Promise<LibraryHandle> {
  return typeof library === 'string'
    ? openLibrary(library)
    : { root: library.root, manifest: await readLibraryManifest(library.root) }
}

/** A collection opened for a change: recovered, locked by this process, not frozen. */
export interface WorkflowContext {
  readonly library: LibraryHandle
  readonly handle: CollectionHandle
  /** Absolute path of the collection folder. */
  readonly dir: string
  /** collection.json once recovered. */
  readonly manifest: CollectionManifest
  readonly now: () => Date
}

/**
 * Opens a collection to change it: the recovery of an open journal runs first (replayed or undone,
 * openCollection with `write: true`), then the lock is held (LibraryError `locked` when another
 * process or window has it), then a frozen collection is refused (FrozenCollectionError, which
 * names the collection and why it is frozen). `attempted` says what was refused, in English.
 */
export async function openForChange(
  library: LibraryRef,
  collectionId: string,
  attempted: string,
  env: Pick<WorkflowEnv, 'now' | 'logger'>,
): Promise<WorkflowContext> {
  const lib = await asLibrary(library)
  const now = workflowClock(env)
  const handle = await openCollection(lib, collectionId, {
    write: true,
    now,
    onWarning: (message) => env.logger?.warn(message, { collection: collectionId }),
  })
  try {
    assertNotFrozen(handle.manifest, attempted)
  } catch (error) {
    await handle.close()
    throw error
  }
  if (handle.recovery.action !== 'none') {
    env.logger?.info('a journal left by a cut was handled first', {
      collection: collectionId,
      action: handle.recovery.action,
      journal: handle.recovery.journalId,
    })
  }
  return { library: lib, handle, dir: handle.dir, manifest: handle.manifest, now }
}

/** Runs `body` on a collection opened for a change, and always releases the lock. */
export async function withCollectionChange<T>(
  library: LibraryRef,
  collectionId: string,
  attempted: string,
  env: Pick<WorkflowEnv, 'now' | 'logger'>,
  body: (context: WorkflowContext) => Promise<T>,
): Promise<T> {
  const context = await openForChange(library, collectionId, attempted, env)
  try {
    return await body(context)
  } finally {
    await context.handle.close()
  }
}

/** Refuses a game whose version this collection may not take, before anything is launched. */
export function assertGameVersion(manifest: CollectionManifest, game: GameAccess, regeneration: boolean): void {
  if (regeneration || manifest.kind !== 'current') {
    if (game.version !== manifest.minecraftVersion) {
      const why = regeneration
        ? 'a regeneration renders the version of the collection again'
        : `a ${manifest.kind} collection keeps its version`
      throw new WorkflowError(
        'version-mismatch',
        `the collection "${manifest.id}" is ${manifest.minecraftVersion} and ${why}; the game prepared is ${game.version}` +
          (regeneration ? '' : ': create another collection for that version'),
        [game.version],
      )
    }
  }
}

/** `none`, or the packs top first, as `<name> (<12 hex>[, accepted])`. */
function packsText(packs: readonly { name: string; sha256: string; allowIncompatible: boolean }[]): string {
  if (packs.length === 0) return 'no resource pack'
  return packs
    .map((pack) => `${pack.name} (${pack.sha256.slice(0, 12)}${pack.allowIncompatible ? ', accepted' : ''})`)
    .join(', ')
}

/**
 * Refuses a game prepared with another environment than the collection's, before anything is
 * launched or written (wave U6A, D-216): the packs of `game.environment` must be the profile's, in
 * the same order, with the same acceptance, resolved for the version prepared; a collection without
 * packs takes the game alone. The window or the command line prepares the game again from
 * `profile.resourcePacks`. Names do not count (a renamed pack is the same pack).
 *
 * Wave U6B (D-219, D-223): the mods of `game.environment` must be exactly `profile.mods`, as a set of
 * SHA-256 (Fabric Loader orders them), besides the packs; a collection without mods takes a game without
 * any. The message names the packs and, when either side has mods, the mods of both.
 *
 * Wave U6C (D-228, D-231): then the loader (assertLoader): a NeoForge collection's game prepared with
 * its NeoForge agent and an environment resolved for NeoForge, any other collection's without either.
 */
export function assertEnvironment(manifest: CollectionManifest, game: GameAccess): void {
  const wanted = manifest.profile.resourcePacks
  const wantedMods = manifest.profile.mods ?? []
  const environment = game.environment ?? null
  const given = environment?.packs.map((pack) => pack.ref) ?? []
  const givenMods = environment?.mods?.map((mod) => mod.ref) ?? []
  const modSet = (refs: readonly { sha256: string }[]) => [...new Set(refs.map((ref) => ref.sha256))].sort().join(',')
  const same =
    environment === null
      ? wanted.length === 0 && wantedMods.length === 0
      : (wanted.length > 0 || wantedMods.length > 0) &&
        environment.version === game.version &&
        given.length === wanted.length &&
        wanted.every(
          (ref, position) =>
            ref.sha256 === given[position]?.sha256 && ref.allowIncompatible === given[position]?.allowIncompatible,
        ) &&
        modSet(givenMods) === modSet(wantedMods)
  if (same) {
    assertLoader(manifest, game)
    return
  }
  const withMods = wantedMods.length > 0 || givenMods.length > 0
  const describe = (packs: Parameters<typeof packsText>[0], mods: readonly { name: string; sha256: string }[]) =>
    withMods ? `${packsText(packs)} and ${modsText(mods)}` : packsText(packs)
  const prepared =
    environment === null
      ? describe([], [])
      : `${describe(given, givenMods)}${environment.version === game.version ? '' : ` for ${environment.version}`}`
  throw new WorkflowError(
    'invalid-input',
    `the collection "${manifest.id}" renders with ${describe(wanted, wantedMods)} and the game ${game.version} was prepared ` +
      `with ${prepared}: its environment changed, prepare the game again`,
    [game.version],
  )
}

/** The agent families of NeoForge (minecraft/families.ts NEOFORGE_FAMILIES: `neoforge-*`, D-228). */
const NEOFORGE_FAMILY_PREFIX = 'neoforge-'

/**
 * Wave U6C (D-228, D-231): the same environment must also run on the collection's loader. The mods of a
 * NeoForge collection (`profile.modLoader`) need an environment resolved for NeoForge and the version's
 * NeoForge agent; any other collection (Fabric mods, packs only, the game alone) an environment without
 * that loader and the version's own agent, so that its images and fingerprints stay those of U6B.
 */
function assertLoader(manifest: CollectionManifest, game: GameAccess): void {
  const hasMods = (manifest.profile.mods?.length ?? 0) > 0
  const wanted = hasMods ? collectionModLoader(manifest.profile) : null
  const environmentLoader = (game.environment?.mods?.length ?? 0) > 0 ? (game.environment?.modLoader ?? 'fabric') : null
  const agentLoader = game.agent.family.startsWith(NEOFORGE_FAMILY_PREFIX) ? 'neoforge' : 'own'
  if (environmentLoader === wanted && agentLoader === (wanted === 'neoforge' ? 'neoforge' : 'own')) return
  const name = (loader: string | null) => (loader === 'neoforge' ? 'NeoForge' : loader === 'fabric' ? 'Fabric' : 'no')
  throw new WorkflowError(
    'invalid-input',
    `the collection "${manifest.id}" renders with ${name(wanted)} mods and the game ${game.version} was prepared ` +
      `with ${name(environmentLoader)} mods and the agent family ${game.agent.family}: prepare the game again` +
      (wanted === 'neoforge' ? " with the version's NeoForge agent" : " with the version's own agent"),
    [game.version],
  )
}

/** `no mod`, or the mods sorted by SHA-256 (a set), as `<name> (<12 hex>)`. */
function modsText(mods: readonly { name: string; sha256: string }[]): string {
  if (mods.length === 0) return 'no mod'
  return [...mods]
    .sort((a, b) => (a.sha256 < b.sha256 ? -1 : a.sha256 > b.sha256 ? 1 : 0))
    .map((mod) => `${mod.name} (${mod.sha256.slice(0, 12)})`)
    .join(', ')
}

// ---- Reading -------------------------------------------------------------------------------------

/** The JSON of a file of the collection, or null when it does not exist. */
export async function readCollectionJson(collectionDir: string, relative: string): Promise<unknown> {
  let text: string
  try {
    text = await readFile(safeJoin(path.resolve(collectionDir), ...relative.split('/')), 'utf8')
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return null
    throw error
  }
  return JSON.parse(text) as unknown
}

/** A mas.fingerprints file of the collection (METADATA/ or a staging folder), or null. */
export async function readFingerprintsFile(collectionDir: string, relative: string): Promise<Fingerprints | null> {
  const value = await readCollectionJson(collectionDir, relative)
  return value === null ? null : parseLibraryFile(FingerprintsSchema, value, 'fingerprints')
}

/** A mas.resource-graph file of the collection, or null. */
export async function readResourceGraphFile(collectionDir: string, relative: string): Promise<ResourceGraph | null> {
  const value = await readCollectionJson(collectionDir, relative)
  return value === null ? null : parseLibraryFile(ResourceGraphSchema, value, 'resourceGraph')
}

/** METADATA/history.json, or null when the collection has none yet. */
export async function loadCollectionHistory(collectionDir: string): Promise<History | null> {
  const value = await readCollectionJson(collectionDir, metadataFilePath('history'))
  return value === null ? null : parseLibraryFile(HistorySchema, value, 'history')
}

/**
 * The target version's fingerprints and resource graph, kept next to the plan between the preview
 * and the integration: UPDATED/<version>/fingerprints.json and UPDATED/<version>/resource-graph.json.
 * The integration copies them into METADATA/ (the plan holds the fingerprints but not their reasons
 * nor the dependencies).
 */
export function stagedMetadataPaths(minecraftVersion: string): { fingerprints: string; resourceGraph: string } {
  const dir = stagingDirPath(UPDATED_DIR, minecraftVersion)
  return { fingerprints: `${dir}/fingerprints.json`, resourceGraph: `${dir}/resource-graph.json` }
}

/** True when `file` (absolute) exists. */
export async function pathExists(file: string): Promise<boolean> {
  try {
    await stat(file)
    return true
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return false
    throw error
  }
}

const exists = pathExists

// ---- Reports and history ---------------------------------------------------------------------------

/** `REPORTS/<id>.json|html` free in the collection: a report is never overwritten (A.1). */
export async function freeReportFiles(
  collectionDir: string,
  kind: ReportKind,
  at: Date,
  minecraftVersion: string,
): Promise<ReportFiles> {
  const dir = path.resolve(collectionDir)
  for (let attempt = 1; attempt <= 1000; attempt++) {
    const id = operationId(kind, at, minecraftVersion, attempt)
    const files = reportPaths(id)
    const taken =
      (await exists(safeJoin(dir, ...files.json.split('/')))) || (await exists(safeJoin(dir, ...files.html.split('/'))))
    if (!taken) return { id, json: files.json, html: files.html }
  }
  throw new WorkflowError('invalid-input', `no free report name for a ${kind} in the same second`)
}

/** Text of a JSON file as the library writes it: two spaces, final line feed. */
export function jsonText(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`
}

/** The steps that write a report, its page and the history line that points to it. */
export async function reportAndHistorySteps(
  collectionDir: string,
  files: ReportFiles,
  report: LibraryReport,
  entry: Omit<HistoryEntry, 'report'>,
  env: Pick<WorkflowEnv, 'reportLanguage'>,
): Promise<TransactionStep[]> {
  const history = appendHistory(await loadCollectionHistory(collectionDir), { ...entry, report: files.json })
  return [
    { op: 'write', to: files.json, data: jsonText(report) },
    { op: 'write', to: files.html, data: renderReportHtml(report, { language: env.reportLanguage ?? 'en' }) },
    { op: 'write', to: metadataFilePath('history'), data: jsonText(history) },
  ]
}

// ---- The staging area ----------------------------------------------------------------------------

const PENDING_STATUSES = new Set(['planned', 'rendering', 'staged'])

/** A version whose preview is not over: a plan planned, rendering or staged, or images without a readable plan. */
export function isPendingStaging(staged: StagedVersion): boolean {
  if (staged.planProblem !== null) return true
  if (staged.plan === null) return staged.newImages + staged.updatedImages > 0
  return PENDING_STATUSES.has(staged.plan.status)
}

/** Images still staged for a version (new or updated; difference images apart). */
export function stagedImageCount(staged: StagedVersion): number {
  return staged.newImages + staged.updatedImages
}

function describeStaged(staged: StagedVersion): string {
  const state =
    staged.planProblem !== null
      ? 'an unreadable plan'
      : staged.plan === null
        ? 'images without a plan'
        : `a ${staged.plan.mode} plan ${staged.plan.status}`
  return `${staged.minecraftVersion} (${state}, ${stagedImageCount(staged)} image(s))`
}

/**
 * The staged version an operation works on: `version` when given (it must be staged and accepted
 * by `wanted`), otherwise the only one `wanted` accepts. Refuses with `no-preview` or
 * `ambiguous-preview`, naming what waits.
 */
export async function selectStagedVersion(
  collectionDir: string,
  collectionId: string,
  version: string | null | undefined,
  wanted: (staged: StagedVersion) => boolean,
  what: string,
): Promise<StagedVersion> {
  const staged = await listStagedVersions(collectionDir)
  if (version !== null && version !== undefined) {
    const found = staged.find((item) => item.minecraftVersion === version)
    if (found === undefined || !wanted(found)) {
      throw new WorkflowError(
        'no-preview',
        `the collection "${collectionId}" has no ${what} for ${version}` +
          (found === undefined ? '' : `: ${describeStaged(found)}`),
        [version],
      )
    }
    return found
  }
  const candidates = staged.filter(wanted)
  if (candidates.length === 0) {
    throw new WorkflowError('no-preview', `the collection "${collectionId}" has no ${what}: make a preview first`)
  }
  if (candidates.length > 1) {
    throw new WorkflowError(
      'ambiguous-preview',
      `several versions wait in the staging area of "${collectionId}" (${candidates.map(describeStaged).join('; ')}): name the version`,
      candidates.map((item) => item.minecraftVersion),
    )
  }
  return candidates[0] as StagedVersion
}

/** A short, stable digest (hex) of a text. */
export function shortDigest(text: string, length = 8): string {
  return createHash('sha256').update(text, 'utf8').digest('hex').slice(0, length)
}

/**
 * The prefix of the session folders of a collection: its id and a digest of its folder, so that two
 * libraries with a collection of the same id never share a session.
 */
export function sessionPrefix(collectionDir: string, collectionId: string): string {
  return `${collectionId}-${shortDigest(path.resolve(collectionDir).toLowerCase(), 6)}`
}
