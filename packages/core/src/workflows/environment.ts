// The environment of a collection (wave U6A, D-210, D-216, D-218): what the window's Environment
// screen and `mas environment` show and change. The view (the version's pack format and limit, the
// packs with their compatibility, the packs kept, the locks, what the integrated images were drawn
// with, the conflicts per source), the change of the packs (approved, refused when locked or for a
// pack the version cannot use, one transaction otherwise), the elements a pack touches, and the
// sources of one element with the same element drawn by the game alone. Reads go through the
// library's readers; the one write goes through library/collection.ts (a transaction, I-5, I-6).
// Nothing here renders or changes an image.
//
// Wave U6B (D-219, D-222, D-225, D-226): the view also says whether the version takes Fabric mods, the
// collection's mods with their namespaces and their elements by class, the mods kept, and the checks
// of the saved list; a change may carry the mods (a set), approves the new ones after the warning of
// their first launch and writes collection.json 1.2. A change of the packs alone writes as in U6A.
//
// Wave U6C (D-228, D-231): the mods of a collection run on one loader, `collectionModLoader(profile)`.
// The view describes the version's agent of that loader and lists every loader the version offers; the
// checks are that loader's; a change computes the loader from the records of the new list (all NeoForge:
// `neoforge`, collection.json 1.3; all Fabric: none, 1.2), and refuses a list of both (`wrong-loader`).
import { readFile, stat } from 'node:fs/promises'
import {
  type AgentLoader,
  type AssetIndex,
  type AssetRecord,
  type AssetSource,
  type AssetSourcesView,
  AssetSourcesViewSchema,
  type CollectionKind,
  type CollectionManifest,
  collectionModLoader,
  type CollectionProfile,
  type EnvironmentLock,
  type EnvironmentOverrides,
  EnvironmentOverridesSchema,
  type EnvironmentView,
  EnvironmentViewSchema,
  GAME_SOURCE_ID,
  type KeptModLoader,
  LIBRARY_DIR,
  metadataFilePath,
  type ModChecks,
  ModChecksSchema,
  modIdOf,
  ModListSchema,
  type ModRecord,
  type ModRef,
  type ModSupport,
  type PackCompatibility,
  type PackFormat,
  type ResourceGraph,
  type ResourcePackRecord,
  type ResourcePackRef,
  ResourcePackRefSchema,
  sortModRefs,
} from '@mas/contracts'
import { z } from 'zod'
import { packCompatibility } from '../environments/compatibility.ts'
import { EnvironmentError, resolveEnvironment } from '../environments/environment.ts'
import { agentModIdOf, checkMods, describeModCheck, type ModCheckEntry } from '../environments/modChecks.ts'
import { isTexturePackEra, packLimitFor, versionPackFormat } from '../environments/packFormats.ts'
import type { ModGame, ModStore, PackStore } from '../environments/types.ts'
import { compareImages } from '../imaging/compare.ts'
import { decodePng } from '../imaging/png.ts'
import { openCollection, readCollectionManifest, setCollectionEnvironment } from '../library/collection.ts'
import { readCollectionIndex } from '../library/indexBuilder.ts'
import { collectionFolder, type LibraryHandle, readLibraryManifest } from '../library/library.ts'
import { listStagedVersions } from '../library/staging.ts'
import { assertNotFrozen, type DiskEnvironment, LibraryError } from '../library/transaction.ts'
import type { Logger } from '../platform/logger.ts'
import { safeJoin } from '../platform/safePath.ts'
import { isPendingStaging, readResourceGraphFile } from './context.ts'
import { classifyElements, modNamespaces, originCounts, readLastGeneration } from './modElements.ts'
import { type LibraryRef, WorkflowError } from './types.ts'

/** The instance an environment launches the game in, and its disk use (EnvironmentView `instance`). */
export type EnvironmentInstance = NonNullable<EnvironmentView['instance']>

/** What only the caller (the engine, the command line) knows about a collection's environment. */
export interface EnvironmentAccess {
  /** The packs kept under <data>/environments/packs/. */
  readonly store: PackStore
  /** The client jar of the collection's version when it is installed (its pack format from 1.14); null otherwise. */
  readonly clientJar: string | null
  /** An operation works on the collection now: lock `busy`. */
  readonly busy?: boolean | undefined
  /**
   * The instance of the environment of these packs (top first) and mods (a set; [] for a packs-only
   * environment, whose instance keeps its U6A name) and its disk use, null when never prepared.
   * Absent: null. Workflows may not read minecraft/ (docs/ARCHITECTURE.md, 3.2): the caller names the
   * folder (`instanceFolderName`) and measures it. Wave U6C: `loader`, the collection's mod loader
   * (collectionModLoader): a NeoForge instance is the one of the version's NeoForge agent family.
   */
  readonly instance?:
    | ((
        resourcePacks: readonly ResourcePackRef[],
        mods: readonly ModRef[],
        loader: KeptModLoader,
      ) => Promise<EnvironmentInstance | null>)
    | undefined
  /** Collections that could not be read while looking for a vanilla image are logged here. */
  readonly logger?: Logger | undefined
  /** Wave U6B (D-220): the mods kept under <data>/environments/mods/. */
  readonly modStore: ModStore
  /**
   * Wave U6B (D-222): what the collection's version gives mods (its agent family, the family's Fabric
   * Loader, the Java of its runtime, the agent's mod id); null when the version has no agent: no mod.
   */
  readonly modGame: ModGame | null
  /**
   * Wave U6C (D-228): what the version's NeoForge agent gives NeoForge mods (modGameOf of its entry in
   * agents.json, `agents.agentsOf(version)`); null or absent when the version has no NeoForge agent.
   */
  readonly neoforgeModGame?: ModGame | null | undefined
  /**
   * Wave U6B (D-227), for the diagnostics: the `logs/` folder of the environment's instance, null
   * before its first launch (absent: null). Wave U6C: the instance of the collection's loader.
   */
  readonly logFolder?: string | null | undefined
  /**
   * Wave U6B (D-227): the tail of the instance's `logs/latest.log`, already filtered and bounded by the
   * caller; null when there is no log. Absent: no log. Wave U6C: `loader`, the collection's mod loader,
   * says which filter: minecraft/fabricLog.ts fabricLogTail for `fabric`, minecraft/neoforgeLog.ts
   * neoforgeLogTail for `neoforge`.
   */
  readonly logTail?: ((loader: KeptModLoader) => Promise<string | null>) | undefined
  /** Wave U6B (D-227): the engine data folder, written `<data>` in the diagnostics. */
  readonly dataDir?: string | undefined
  /** Wave U6B (D-227): the user's home folder, written `~` in the diagnostics. */
  readonly homeDir?: string | undefined
}

// ---- Reading ---------------------------------------------------------------------------------------

interface CollectionRead {
  readonly library: LibraryHandle
  readonly dir: string
  readonly manifest: CollectionManifest
}

/**
 * A collection opened for reading: a journal left by a cut is replayed or undone first when nobody
 * holds the collection (openCollection), so the index and the graph read belong together.
 */
async function readCollection(library: LibraryRef, collectionId: string): Promise<CollectionRead> {
  const handle = await openCollection(library, collectionId)
  try {
    return {
      library: { root: handle.libraryRoot, manifest: await readLibraryManifest(handle.libraryRoot) },
      dir: handle.dir,
      manifest: handle.manifest,
    }
  } finally {
    await handle.close()
  }
}

async function readGraph(dir: string): Promise<ResourceGraph | null> {
  return readResourceGraphFile(dir, metadataFilePath('resourceGraph'))
}

/** The sources holding a file of the graph, top first: `providers` (1.1), else the game alone (D-211). */
function providersOf(graph: ResourceGraph | null, file: string): readonly string[] {
  return graph?.providers?.[file] ?? [GAME_SOURCE_ID]
}

/** The game as the one source of a collection drawn without packs (environments/environment.ts names it so). */
function gameSource(version: string): AssetSource {
  return { id: GAME_SOURCE_ID, kind: 'game', name: `Minecraft ${version}`, sha256: null }
}

/** The SHA-256 of the packs the images were drawn from, top first (index.json 1.1 `sources`); [] for the game alone. */
function renderedPacks(index: AssetIndex | null): string[] {
  return (index?.sources ?? []).flatMap((source) =>
    source.kind === 'resource-pack' && source.sha256 !== null ? [source.sha256] : [],
  )
}

/**
 * Why the environment cannot change now: `frozen` (A.5), `staged` when a version waits in the
 * staging area (a plan planned, rendering or staged, a plan that cannot be read, or images without
 * a plan: isPendingStaging; a plan `integrated` or `discarded` is over and locks nothing), `busy`
 * when the caller says an operation works on the collection. In that order.
 */
async function environmentLock(
  manifest: CollectionManifest,
  dir: string,
  busy: boolean,
): Promise<EnvironmentLock | null> {
  if (manifest.frozen) return 'frozen'
  if ((await listStagedVersions(dir)).some(isPendingStaging)) return 'staged'
  return busy ? 'busy' : null
}

/** The compatibility of a pack with the version; null while the version's pack format is not known. */
function compatibilityOf(
  record: ResourcePackRecord,
  version: string,
  versionFormat: PackFormat | null,
): PackCompatibility | null {
  // Before 1.6.1 there is no format and every pack is `incompatible` (texture-packs, D-213).
  if (versionFormat === null && !isTexturePackEra(version)) return null
  return packCompatibility(record.metadata, version, versionFormat)
}

/**
 * Per source of the integrated images (D-218): `wins`, the elements in LIBRARY/ whose record names it
 * as `source`; `files`, the dependency files of the graph it holds; `overrides`, the files it wins
 * while a source below holds them too. null when the images were drawn by the game alone.
 */
function conflictsOf(index: AssetIndex | null, graph: ResourceGraph | null): EnvironmentView['conflicts'] {
  const sources = index?.sources
  if (index === null || sources === undefined) return null
  const counts = new Map(sources.map((source) => [source.id, { wins: 0, files: 0, overrides: 0 }]))
  for (const record of index.assets) {
    if (record.status !== 'active' || record.source === null || record.source === undefined) continue
    const entry = counts.get(record.source)
    if (entry !== undefined) entry.wins += 1
  }
  for (const file of Object.keys(graph?.resources ?? {})) {
    const holders = providersOf(graph, file)
    for (const id of holders) {
      const entry = counts.get(id)
      if (entry !== undefined) entry.files += 1
    }
    const top = holders.length > 1 ? counts.get(holders[0] as string) : undefined
    if (top !== undefined) top.overrides += 1
  }
  return sources.map((source) => ({
    source: source.id,
    ...(counts.get(source.id) ?? { wins: 0, files: 0, overrides: 0 }),
  }))
}

// ---- Mods (wave U6B) ------------------------------------------------------------------------------------

/** What ModGame needs of an agent entry of agents/dist/agents.json. */
export interface ModGameAgent {
  readonly family: string
  readonly loader: { readonly kind: AgentLoader; readonly version: string }
}

/**
 * What the game of `version` gives mods with this agent (D-222; wave U6C, D-228): its family, its loader
 * (Fabric Loader, Ornithe, or NeoForge), the major of the version's Java runtime (null while the version
 * file is not installed) and the agent's own mod id (it is in mods/ next to the user's mods). Null without
 * agent, or for a family Cubefolio has no capture agent of (agentModIdOf throws): such a version takes no
 * mod. `fmlVersion`, for a NeoForge agent, the FancyModLoader version when the caller read it from the
 * installed profile; absent, the checks take the one of the pinned NeoForge release (neoforgeChecks.ts).
 * Shared by the engine and the command line (each built its own copy in U6B).
 */
export function modGameOf(
  version: string,
  agent: ModGameAgent | null,
  javaMajor: number | null,
  fmlVersion?: string | null,
): ModGame | null {
  if (agent === null) return null
  let agentModId: string
  try {
    agentModId = agentModIdOf(agent.family)
  } catch {
    return null
  }
  return {
    version,
    family: agent.family,
    loader: { kind: agent.loader.kind, version: agent.loader.version },
    javaMajor,
    agentModId,
    ...(agent.loader.kind === 'neoforge' && fmlVersion !== undefined && fmlVersion !== null ? { fmlVersion } : {}),
  }
}

/** The game of a version that takes no mod (no agent): the checks say `mods-not-supported` (D-222). */
export function noModGame(version: string): ModGame {
  return { version, family: null, loader: null, javaMajor: null, agentModId: null }
}

/**
 * The argument of prepareVersion (`{ loader }`) and of `agents.choose(version, loader)` for a
 * collection (wave U6C, D-228): `neoforge` when its mods are NeoForge mods, so the game is prepared
 * with the version's NeoForge agent; undefined otherwise (no mod, Fabric mods: the version's own agent,
 * as before).
 */
export function collectionAgentLoader(profile: Pick<CollectionProfile, 'mods' | 'modLoader'>): 'neoforge' | undefined {
  return (profile.mods?.length ?? 0) > 0 && collectionModLoader(profile) === 'neoforge' ? 'neoforge' : undefined
}

/** The ModGame of the version's agent of `loader`: the NeoForge agent's, or the version's own (Fabric). */
export function modGameFor(
  access: Pick<EnvironmentAccess, 'modGame' | 'neoforgeModGame'>,
  loader: KeptModLoader,
): ModGame | null {
  return loader === 'neoforge' ? (access.neoforgeModGame ?? null) : access.modGame
}

/**
 * The loader of a list of mods from their records (D-231): `fabric` or `neoforge` when every record kept
 * is of that loader, `mixed` when both are there, null when no record is kept (none, or all missing).
 */
export function modLoaderOfRecords(records: readonly (ModRecord | null)[]): KeptModLoader | 'mixed' | null {
  const loaders = new Set(records.flatMap((record) => (record === null ? [] : [record.loader])))
  if (loaders.size > 1) return 'mixed'
  return [...loaders][0] ?? null
}

/**
 * What the version gives the collection's mods (D-219; wave U6C, D-228, D-231): `supported`, `family`,
 * `loader`, `java` describe the version's agent of `loader` (supported when it runs that loader);
 * `loaders`, every loader the version launches mods with: its own agent when it runs Fabric Loader, its
 * NeoForge agent when it has one.
 */
export function environmentModSupport(
  access: Pick<EnvironmentAccess, 'modGame' | 'neoforgeModGame'>,
  loader: KeptModLoader,
): ModSupport {
  const loaders: ModSupport['loaders'] = []
  for (const game of [access.modGame, access.neoforgeModGame ?? null]) {
    const kind = game?.loader?.kind
    if (game === null || game.family === null || game.loader === null || (kind !== 'fabric' && kind !== 'neoforge'))
      continue
    loaders.push({ kind, family: game.family, version: game.loader.version })
  }
  const game = modGameFor(access, loader)
  if (game === null) return { supported: false, family: null, loader: null, java: null, modLoader: loader, loaders }
  return {
    supported: game.loader?.kind === loader,
    family: game.family,
    loader: game.loader === null ? null : { kind: game.loader.kind, version: game.loader.version },
    java: game.javaMajor,
    modLoader: loader,
    loaders,
  }
}

/** The game the checks read: the caller's, or a version without agent (every mod `mods-not-supported`). */
function checkedGame(version: string, game: ModGame | null): ModGame {
  return game ?? noModGame(version)
}

/**
 * The loader the checks of a list run with (D-231): the records' when they agree; for a list of both
 * loaders (or of none kept), the collection's own, so that the mods of the other loader are named
 * `wrong-loader`.
 */
function checkedLoader(entries: readonly ModCheckEntry[], collection: KeptModLoader): KeptModLoader {
  const loader = modLoaderOfRecords(entries.map((entry) => entry.record))
  return loader === null || loader === 'mixed' ? collection : loader
}

/** Each mod of `refs` (sorted by SHA-256) with its record, null when the store no longer keeps it. */
async function modEntries(store: ModStore, refs: readonly ModRef[]): Promise<ModCheckEntry[]> {
  const entries: ModCheckEntry[] = []
  for (const ref of sortModRefs(refs)) entries.push({ ref, record: await store.get(ref.sha256) })
  return entries
}

/** The SHA-256 of the mods the images were drawn with, sorted (index.json 1.1 `sources` of kind `mod`). */
function renderedMods(index: AssetIndex | null): string[] {
  return (index?.sources ?? [])
    .flatMap((source) => (source.kind === 'mod' && source.sha256 !== null ? [source.sha256] : []))
    .sort()
}

/** The mods of a collection's profile (collection.json 1.2); [] without the key (1.0, 1.1). */
const profileModsOf = (manifest: CollectionManifest): ModRef[] => [...(manifest.profile.mods ?? [])]

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/**
 * The environment of a collection (`environment.get`, `mas environment show`). Throws LibraryError
 * (`not-found`…) for the collection, VersionPackFormatError when the client jar given says no pack
 * format. A pack or mod record that cannot be read is shown as not kept (`record` null); the store
 * logs why. Wave U6B: `modSupport` from the caller's ModGame; `mods` sorted by mod id (a mod no longer
 * kept by its name), each with the namespaces it claims and its elements of the last integrated
 * images by class (D-226; null when those images were not drawn with it); `availableMods`, the mods
 * kept that the collection does not use; `modChecks`, the checks a generation would run now.
 */
export async function environmentView(
  library: LibraryRef,
  collectionId: string,
  access: EnvironmentAccess,
): Promise<EnvironmentView> {
  const { dir, manifest } = await readCollection(library, collectionId)
  const version = manifest.minecraftVersion
  const profilePacks = manifest.profile.resourcePacks
  const profileMods = profileModsOf(manifest)
  const versionFormat = await versionPackFormat(version, access.clientJar)
  const kept = (await access.store.list()).packs
  const bySha = new Map(kept.map((record) => [record.sha256, record]))
  const used = new Set(profilePacks.map((ref) => ref.sha256))
  const index = await readCollectionIndex(dir)
  const graph = index?.sources === undefined ? null : await readGraph(dir)
  const drawnWith = renderedPacks(index)
  const drawnMods = renderedMods(index)
  const keptMods = (await access.modStore.list()).mods
  const modBySha = new Map(keptMods.map((record) => [record.sha256, record]))
  const usedMods = new Set(profileMods.map((ref) => ref.sha256))
  const entries = await modEntries(access.modStore, profileMods)
  const loader = collectionModLoader(manifest.profile)
  const modChecks: ModChecks =
    entries.length === 0
      ? { launchable: true, checks: [] }
      : checkMods(entries, checkedGame(version, modGameFor(access, loader)), loader)
  // Elements by class only when the last integrated images were drawn with mods (D-226).
  const classified =
    drawnMods.length === 0
      ? []
      : classifyElements(
          await readLastGeneration(dir, manifest, access.logger),
          [...new Set([...drawnMods, ...usedMods])].flatMap((sha) => {
            const record = modBySha.get(sha) ?? entries.find((entry) => entry.ref.sha256 === sha)?.record
            return record === undefined || record === null ? [] : [record]
          }),
        )
  const mods = entries
    .map(({ ref, record }) => ({
      ref,
      record,
      namespaces: record === null ? [] : modNamespaces(record, drawnMods.includes(ref.sha256) ? classified : null),
      elements:
        record === null || !drawnMods.includes(ref.sha256)
          ? null
          : originCounts(classified.filter((element) => element.mod === ref.sha256)),
    }))
    .sort(
      (a, b) =>
        byText(
          a.record === null ? a.ref.name : modIdOf(a.record),
          b.record === null ? b.ref.name : modIdOf(b.record),
        ) || byText(a.ref.sha256, b.ref.sha256),
    )
  const view: EnvironmentView = {
    collectionId: manifest.id,
    name: manifest.name,
    kind: manifest.kind,
    minecraftVersion: version,
    revision: manifest.revision,
    versionFormat,
    packLimit: packLimitFor(version),
    packs: profilePacks.map((ref) => {
      const record = bySha.get(ref.sha256) ?? null
      return { ref, record, compatibility: record === null ? null : compatibilityOf(record, version, versionFormat) }
    }),
    available: kept
      .filter((record) => !used.has(record.sha256))
      .map((record) => ({ record, compatibility: compatibilityOf(record, version, versionFormat) })),
    locked: await environmentLock(manifest, dir, access.busy === true),
    renderedWith: index?.sources ?? null,
    // Before the first integration nothing was drawn, so nothing changed since (D-216). Mods are a set.
    changedSinceRender:
      manifest.revision > 0 &&
      (drawnWith.join(',') !== profilePacks.map((ref) => ref.sha256).join(',') ||
        drawnMods.join(',') !== [...usedMods].sort().join(',')),
    rendering: { render: manifest.profile.render, sizes: manifest.profile.sizes ?? null },
    instance: (await access.instance?.(profilePacks, profileMods, loader)) ?? null,
    conflicts: conflictsOf(index, graph),
    modSupport: environmentModSupport(access, loader),
    mods,
    availableMods: keptMods.filter((record) => !usedMods.has(record.sha256)),
    modChecks,
  }
  return EnvironmentViewSchema.parse(view)
}

export interface ModChecksRequest {
  readonly collectionId: string
  /** The mods to check (a set), usually the list being edited, not yet saved. */
  readonly mods: readonly ModRef[]
}

/**
 * The checks a generation would run on these mods for the collection's version (`environment.modChecks`,
 * D-222), without writing anything: the list being edited on the Environment screen, before it is
 * saved. WorkflowError `invalid-input` for a list the contract refuses (a mod twice, too many).
 */
export async function environmentModChecks(
  library: LibraryRef,
  request: ModChecksRequest,
  access: Pick<EnvironmentAccess, 'modStore' | 'modGame' | 'neoforgeModGame'>,
): Promise<ModChecks> {
  const parsed = ModListSchema.safeParse(request.mods)
  if (!parsed.success)
    throw new WorkflowError('invalid-input', `the list of mods is not valid: ${parsed.error.message}`)
  const { manifest } = await readCollection(library, request.collectionId)
  if (parsed.data.length === 0) return { launchable: true, checks: [] }
  const entries = await modEntries(access.modStore, parsed.data)
  // D-231: the loader the list would be saved with (a list of both: the collection's, wrong-loader).
  const loader = checkedLoader(entries, collectionModLoader(manifest.profile))
  return ModChecksSchema.parse(
    checkMods(entries, checkedGame(manifest.minecraftVersion, modGameFor(access, loader)), loader),
  )
}

// ---- Changing ----------------------------------------------------------------------------------------

export interface SetEnvironmentRequest {
  /** The packs, top first (the first wins). */
  readonly resourcePacks: readonly ResourcePackRef[]
  /**
   * Wave U6B (D-219): the mods, a set; absent: the collection's mods are kept as they are. Sent only
   * after the confirmation that gives the warning before a mod's first launch (D-225).
   */
  readonly mods?: readonly ModRef[] | undefined
  /** I-6: sent only after a confirmation that says the next generation or update renders every element again. */
  readonly confirm: boolean
}

export interface SetEnvironmentOptions {
  readonly now?: (() => Date) | undefined
  readonly disk?: DiskEnvironment | undefined
}

/** Throws the error of a lock: FrozenCollectionError, WorkflowError `staging-not-empty`, LibraryError `locked`. */
async function refuseLocked(manifest: CollectionManifest, dir: string, busy: boolean): Promise<void> {
  const attempted = `change the ${manifest.profile.mods === undefined ? 'resource packs' : 'environment'} of the collection "${manifest.id}"`
  const lock = await environmentLock(manifest, dir, busy)
  if (lock === 'frozen') assertNotFrozen(manifest, attempted)
  if (lock === 'staged') {
    const waiting = (await listStagedVersions(dir)).filter(isPendingStaging).map((staged) => staged.minecraftVersion)
    throw new WorkflowError(
      'staging-not-empty',
      `cannot ${attempted}: images of ${waiting.join(', ')} wait in its staging area, rendered with the packs it has now; integrate or discard them first`,
      waiting,
    )
  }
  if (lock === 'busy') {
    throw new LibraryError('locked', `cannot ${attempted}: an operation works on it; wait until it has ended`)
  }
}

const RefListSchema = z.array(ResourcePackRefSchema)

/**
 * Sets the resource packs of a collection, top first (`environment.set`, D-216, I-6). Refused, with
 * nothing written: without `confirm` (WorkflowError `not-confirmed`); a list that is not valid or
 * names a pack twice (`invalid-input`); when locked (FrozenCollectionError, WorkflowError
 * `staging-not-empty`, LibraryError `locked` when busy); for a pack the version cannot take
 * (EnvironmentError of resolveEnvironment, its rules and their order: `texture-packs`,
 * `too-many-packs` beyond the version's limit or MAX_RESOURCE_PACKS, `version-format-unknown`
 * while the version is not installed, then per pack `pack-missing`, `pack-incompatible`,
 * `pack-not-accepted`). An empty list (the game alone) is always allowed when unlocked.
 *
 * Names: a pack the collection already had keeps the name it was chosen under; a new one takes the
 * name of its record (the contract: "copied from the pack's record when it was chosen"), whatever
 * name the request carries. The same packs with the same acceptances then write nothing.
 * Otherwise one transaction writes collection.json and one `environment` history line; no image
 * changes. When the packs or their order change, the next generation or update renders every element
 * again (its settings fingerprint covers the packs' SHA-256 in order); an acceptance alone renders
 * nothing again. An acceptance is a standing permission, kept on any pack, a compatible one included:
 * a later version (an update) that calls the pack made for another version then loads it (D-216).
 * Returns the new view.
 *
 * Wave U6B: `mods` (a set) replaces the collection's mods; absent, they are kept. A list the contract
 * refuses (a mod twice, more than MAX_MODS) is `invalid-input`. The same locks as the packs. Of the
 * checks (D-222), only `mods-not-supported` (the version's agent family does not run Fabric Loader)
 * and `mod-missing` (a mod no longer kept) refuse the change, as EnvironmentError of those problems
 * with every check attached: any other error (a dependency still to import, a mod never approved…)
 * is saved, the view shows it and a generation refuses it. A mod keeps the name it was chosen under,
 * a new one takes its record's. Once the locks and the checks pass, under the collection lock, the
 * mods of the request are approved (D-225: the confirmation gave the warning; a mod approved before
 * keeps its date), then the transaction writes collection.json 1.2 (mods in SHA-256 order) and the
 * history line with its mod counts. A change of the packs alone on a collection without mods writes
 * exactly what U6A wrote: no `mods` key, 1.1 or 1.0.
 *
 * Wave U6C (D-228, D-231): the loader of a new list is its records': NeoForge mods write
 * `profile.modLoader` `neoforge` and collection.json 1.3, Fabric mods no key and 1.2 as before; a list of
 * both is refused (`mod-checks`, with the `wrong-loader` checks), and NeoForge mods on a version without
 * NeoForge agent `mods-not-supported`, writing nothing. A change of the packs alone keeps the loader.
 */
export async function setEnvironment(
  library: LibraryRef,
  collectionId: string,
  request: SetEnvironmentRequest,
  access: EnvironmentAccess,
  options: SetEnvironmentOptions = {},
): Promise<EnvironmentView> {
  if (request.confirm !== true) {
    throw new WorkflowError(
      'not-confirmed',
      request.mods === undefined
        ? `changing the resource packs of "${collectionId}" is confirmed first: the next generation or update renders every element again`
        : `changing the environment of "${collectionId}" is confirmed first: the next generation or update renders every element again, and a mod runs its own code on this computer`,
    )
  }
  const parsed = RefListSchema.safeParse(request.resourcePacks)
  if (!parsed.success) {
    throw new WorkflowError('invalid-input', `the list of resource packs is not valid: ${parsed.error.message}`)
  }
  const refs = parsed.data
  const twice = refs.filter((ref, index) => refs.findIndex((other) => other.sha256 === ref.sha256) !== index)
  if (twice.length > 0) {
    throw new WorkflowError(
      'invalid-input',
      `a resource pack is listed twice: ${twice.map((ref) => ref.name).join(', ')}`,
      twice.map((ref) => ref.sha256),
    )
  }
  let requestedMods: ModRef[] | null = null
  if (request.mods !== undefined) {
    const mods = ModListSchema.safeParse(request.mods)
    if (!mods.success) {
      throw new WorkflowError('invalid-input', `the list of mods is not valid: ${mods.error.message}`)
    }
    requestedMods = mods.data
  }
  const busy = access.busy === true
  const { manifest, dir } = await readCollection(library, collectionId)
  await refuseLocked(manifest, dir, busy)
  // Every rule of the version, from the store: kept, compatible or accepted, within the limit.
  const environment = await resolveEnvironment(access.store, refs, manifest.minecraftVersion, access.clientJar)
  const records = new Map((environment?.packs ?? []).map((pack) => [pack.ref.sha256, pack.record]))
  const chosenAs = new Map(manifest.profile.resourcePacks.map((ref) => [ref.sha256, ref.name]))
  const named = refs.map((ref) => ({
    sha256: ref.sha256,
    name: chosenAs.get(ref.sha256) ?? records.get(ref.sha256)?.name ?? ref.name,
    allowIncompatible: ref.allowIncompatible,
  }))
  const wantedMods = requestedMods ?? profileModsOf(manifest)
  const modsChosenAs = new Map(profileModsOf(manifest).map((ref) => [ref.sha256, ref.name]))
  const collectionLoader = collectionModLoader(manifest.profile)
  const { records: modRecords, loader: modLoader } = await refuseMods(
    wantedMods,
    manifest.minecraftVersion,
    collectionLoader,
    access,
  )
  const namedMods = sortModRefs(
    wantedMods.map((ref) => ({
      sha256: ref.sha256,
      name: modsChosenAs.get(ref.sha256) ?? modRecords.get(ref.sha256)?.name ?? ref.name,
    })),
  )
  const now = options.now ?? (() => new Date())
  await setCollectionEnvironment(
    library,
    collectionId,
    // Absent `mods`: the collection's own, untouched (a packs-only collection stays without the key).
    // D-231: the loader the new list's records give (`neoforge` writes 1.3); absent `mods`, the
    // collection's own loader is kept with its mods.
    requestedMods === null
      ? { resourcePacks: named }
      : { resourcePacks: named, mods: namedMods, ...(modLoader === 'neoforge' ? { modLoader } : {}) },
    {
      now,
      ...(options.disk === undefined ? {} : { disk: options.disk }),
      // Under the collection lock, once recovered: nothing was staged nor integrated meanwhile.
      check: async (collection) => {
        await refuseLocked(collection.manifest, collection.dir, busy)
        if (collection.manifest.minecraftVersion !== manifest.minecraftVersion) {
          await resolveEnvironment(access.store, refs, collection.manifest.minecraftVersion, access.clientJar)
          await refuseMods(wantedMods, collection.manifest.minecraftVersion, collectionLoader, access)
        }
        // D-225: the confirmation gave the warning; approve() keeps the date of a mod approved before.
        if (requestedMods !== null && requestedMods.length > 0) {
          await access.modStore.approve(
            requestedMods.map((ref) => ref.sha256),
            now(),
          )
        }
      },
    },
  )
  return environmentView(library, collectionId, access)
}

/**
 * The records of `mods` and their loader, once the checks that refuse a change have passed (D-222,
 * D-231): EnvironmentError `mod-checks` with the `wrong-loader` checks for a list of Fabric and NeoForge
 * mods (the checks run with the collection's loader, `collectionLoader`, so the mods of the other one
 * are named); `mods-not-supported` when the version has no agent of the mods' loader (no Fabric family,
 * no NeoForge agent); `mod-missing` for a mod no longer kept; every check attached. Other errors are
 * left to the generation. The loader is the records' (`collectionLoader` when no record is kept).
 */
async function refuseMods(
  mods: readonly ModRef[],
  version: string,
  collectionLoader: KeptModLoader,
  access: Pick<EnvironmentAccess, 'modStore' | 'modGame' | 'neoforgeModGame'>,
): Promise<{ records: Map<string, ModRecord>; loader: KeptModLoader }> {
  if (mods.length === 0) return { records: new Map(), loader: collectionLoader }
  const entries = await modEntries(access.modStore, mods)
  const mixed = modLoaderOfRecords(entries.map((entry) => entry.record)) === 'mixed'
  const loader = checkedLoader(entries, collectionLoader)
  const game = checkedGame(version, modGameFor(access, loader))
  const modChecks = checkMods(entries, game, loader)
  if (mixed) {
    const wrong = modChecks.checks.find((check) => check.code === 'wrong-loader')
    // U6C R-4: the list mixes the two loaders; the checks run with one of them, so the message names
    // each side rather than a check's sentence, which would blame the mods of the other loader.
    const named = (kind: KeptModLoader) =>
      entries.flatMap((entry) => (entry.record?.loader === kind ? [entry.ref.name] : [])).join(', ')
    throw new EnvironmentError(
      'mod-checks',
      version,
      `the list mixes Fabric mods (${named('fabric')}) and NeoForge mods (${named('neoforge')}): ` +
        'the mods of one collection are all Fabric mods or all NeoForge mods; keep the mods of one loader',
      null,
      null,
      { mod: wrong?.mod === null || wrong?.mod === undefined ? null : refOf(mods, wrong.mod.sha256), modChecks },
    )
  }
  const unsupported = modChecks.checks.find((check) => check.code === 'mods-not-supported')
  if (unsupported !== undefined) {
    throw new EnvironmentError('mods-not-supported', version, describeModCheck(unsupported, loader), null, null, {
      mod: null,
      modChecks,
    })
  }
  // D-228: NeoForge mods only with the version's NeoForge agent, Fabric mods never with it, whatever the
  // checks said (resolveEnvironment refuses the same at launch).
  if ((game.loader?.kind === 'neoforge') !== (loader === 'neoforge')) {
    throw new EnvironmentError(
      'mods-not-supported',
      version,
      loader === 'neoforge'
        ? `Minecraft ${version} has no NeoForge agent: NeoForge mods cannot be used with it`
        : `Minecraft ${version} has no agent that runs Fabric Loader: Fabric mods cannot be used with it`,
      null,
      null,
      { mod: null, modChecks },
    )
  }
  const missing = entries.find((entry) => entry.record === null)
  if (missing !== undefined) {
    throw new EnvironmentError(
      'mod-missing',
      version,
      `the mod ${missing.ref.name} (${missing.ref.sha256}) is no longer kept`,
      null,
      null,
      { mod: missing.ref, modChecks },
    )
  }
  return {
    records: new Map(entries.flatMap((entry) => (entry.record === null ? [] : [[entry.ref.sha256, entry.record]]))),
    loader,
  }
}

/** The ref of `mods` with this SHA-256, or null. */
const refOf = (mods: readonly ModRef[], sha256: string): ModRef | null =>
  mods.find((ref) => ref.sha256 === sha256) ?? null

// ---- The elements a pack touches ----------------------------------------------------------------------

export interface OverridesPage {
  /** A source id (`pack-<12 hex>`, `minecraft`); null: every pack. */
  readonly source: string | null
  readonly offset: number
  /** 1 to 500. */
  readonly limit: number
}

const PageSchema = z.object({
  source: z.string().nullable(),
  offset: z.int().min(0),
  limit: z.int().min(1).max(500),
})

const byKey = (a: { key: string }, b: { key: string }) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)

/**
 * The elements of the last generation (records active in LIBRARY/) whose dependency files a pack
 * holds, or `source` when given (`environment.overrides`, D-218), sorted by key, one page. Each with
 * its winning source (index `source`) and every source holding one of its files, top first. Nothing
 * for images drawn by the game alone. WorkflowError `invalid-input` for a page out of bounds.
 */
export async function environmentOverrides(
  library: LibraryRef,
  collectionId: string,
  page: OverridesPage,
): Promise<EnvironmentOverrides> {
  const wanted = PageSchema.safeParse(page)
  if (!wanted.success) throw new WorkflowError('invalid-input', `not a page: ${wanted.error.message}`)
  const { source, offset, limit } = wanted.data
  const { dir, manifest } = await readCollection(library, collectionId)
  const index = await readCollectionIndex(dir)
  const sources = index?.sources
  if (index === null || sources === undefined) return { collectionId: manifest.id, total: 0, items: [] }
  const graph = await readGraph(dir)
  const packIds = new Set(sources.filter((item) => item.kind === 'resource-pack').map((item) => item.id))
  const items = index.assets
    .filter((record) => record.status === 'active')
    .flatMap((record) => {
      const held = new Set((graph?.entries[record.key]?.deps ?? []).flatMap((file) => providersOf(graph, file)))
      const holders = sources.filter((item) => held.has(item.id)).map((item) => item.id)
      const touched = source === null ? holders.some((id) => packIds.has(id)) : holders.includes(source)
      return touched ? [{ key: record.key, path: record.path, winner: record.source ?? null, sources: holders }] : []
    })
    .sort(byKey)
  return EnvironmentOverridesSchema.parse({
    collectionId: manifest.id,
    total: items.length,
    items: items.slice(offset, offset + limit),
  })
}

// ---- One element ----------------------------------------------------------------------------------------

/** The kinds a vanilla image is taken from first: a current, then a snapshot collection (they follow the game). */
const VANILLA_KIND_ORDER: readonly CollectionKind[] = ['current', 'snapshot', 'historical', 'custom']
const kindRank = (kind: CollectionKind) => VANILLA_KIND_ORDER.indexOf(kind)

interface VanillaCandidate {
  readonly manifest: CollectionManifest
  readonly dir: string
  readonly record: AssetRecord
}

/**
 * The same element in another collection of the same version whose images were drawn by the game
 * alone (its index has no `sources`), with an image in LIBRARY/ (record active). Chosen
 * deterministically: an image of the same width and height first (it can be compared pixel by
 * pixel), then a current, snapshot, historical, custom collection in that order, then by id. A
 * collection that cannot be read is passed over and logged.
 */
async function vanillaCandidate(
  read: CollectionRead,
  own: AssetRecord,
  logger: Logger | undefined,
): Promise<VanillaCandidate | null> {
  const candidates: VanillaCandidate[] = []
  for (const entry of read.library.manifest.collections) {
    if (entry.id === read.manifest.id) continue
    try {
      const dir = collectionFolder(read.library, entry.id)
      const manifest = await readCollectionManifest(dir)
      if (manifest.minecraftVersion !== read.manifest.minecraftVersion) continue
      const index = await readCollectionIndex(dir)
      if (index === null || index.sources !== undefined) continue
      const record = index.assets.find((asset) => asset.key === own.key && asset.status === 'active')
      if (record !== undefined) candidates.push({ manifest, dir, record })
    } catch (error) {
      logger?.warn('a collection was passed over while looking for a vanilla image', {
        collection: entry.id,
        problem: error instanceof Error ? error.message : String(error),
      })
    }
  }
  const sameSize = (candidate: VanillaCandidate) =>
    candidate.record.width === own.width && candidate.record.height === own.height ? 0 : 1
  candidates.sort(
    (a, b) =>
      sameSize(a) - sameSize(b) ||
      kindRank(a.manifest.kind) - kindRank(b.manifest.kind) ||
      (a.manifest.id < b.manifest.id ? -1 : a.manifest.id > b.manifest.id ? 1 : 0),
  )
  return candidates[0] ?? null
}

async function libraryImage(dir: string, relative: string) {
  return decodePng(await readFile(safeJoin(dir, LIBRARY_DIR, ...relative.split('/'))))
}

/** The weight in bytes of an image in LIBRARY/, for the comparator's details; null (logged) when it cannot be read. */
async function imageBytes(dir: string, relative: string, logger: Logger | undefined): Promise<number | null> {
  try {
    return (await stat(safeJoin(dir, LIBRARY_DIR, ...relative.split('/')))).size
  } catch (error) {
    logger?.warn('an image of LIBRARY/ could not be read', {
      path: relative,
      problem: error instanceof Error ? error.message : String(error),
    })
    return null
  }
}

/**
 * Pixels of the two images that differ (any of R, G, B, A, compareImages with threshold 0; a pixel
 * transparent in both never differs, its colour being invisible), out of all pixels. Not compared
 * (null) when either image is not in LIBRARY/, cannot be read, or the sizes differ.
 */
async function comparePixels(
  ownDir: string,
  own: AssetRecord,
  ownPath: string | null,
  other: VanillaCandidate,
  logger: Logger | undefined,
): Promise<{ differentPixels: number | null; pixels: number | null }> {
  const none = { differentPixels: null, pixels: null }
  if (ownPath === null || own.width !== other.record.width || own.height !== other.record.height) return none
  // The same file bytes: the same pixels.
  if (own.sha256 === other.record.sha256) return { differentPixels: 0, pixels: own.width * own.height }
  try {
    const [a, b] = await Promise.all([libraryImage(ownDir, ownPath), libraryImage(other.dir, other.record.path)])
    const difference = compareImages(a, b, 0)
    return difference.comparable ? { differentPixels: difference.differingPixels, pixels: a.width * a.height } : none
  } catch (error) {
    logger?.warn('the image and its vanilla counterpart could not be compared', {
      key: own.key,
      vanilla: other.manifest.id,
      problem: error instanceof Error ? error.message : String(error),
    })
    return none
  }
}

/**
 * The conflict view of one element (`environment.asset`, D-218): the sources of the last generation
 * (index `sources`, or the game alone), each file the image depends on with the sources holding it
 * (graph `providers`, else the game), the winner (record `source`; for images drawn by the game
 * alone, the game when the graph names a file), codeDriven and its reason (graph entry), the final
 * image, and, for images drawn with packs, the same element drawn by the game alone in another
 * collection of the same version, compared pixel by pixel (vanillaCandidate says which). LibraryError
 * `not-found` for an element the index does not have.
 */
export async function environmentAsset(
  library: LibraryRef,
  collectionId: string,
  key: string,
  options: { readonly logger?: Logger | undefined } = {},
): Promise<AssetSourcesView> {
  const read = await readCollection(library, collectionId)
  const index = await readCollectionIndex(read.dir)
  const record = index?.assets.find((asset) => asset.key === key)
  if (index === null || record === undefined) {
    throw new LibraryError('not-found', `no element "${key}" in the index of the collection "${collectionId}"`)
  }
  const graph = await readGraph(read.dir)
  const entry = graph?.entries[key]
  const deps = entry?.deps ?? []
  const path = record.status === 'active' ? record.path : null
  const winner = record.source !== undefined ? record.source : deps.length > 0 ? GAME_SOURCE_ID : null // index 1.0: the game alone
  let vanilla: AssetSourcesView['vanilla'] = null
  if (index.sources !== undefined) {
    const other = await vanillaCandidate(read, record, options.logger)
    if (other !== null) {
      vanilla = {
        collectionId: other.manifest.id,
        name: other.manifest.name,
        path: other.record.path,
        sha256: other.record.sha256,
        bytes: await imageBytes(other.dir, other.record.path, options.logger),
        ...(await comparePixels(read.dir, record, path, other, options.logger)),
      }
    }
  }
  return AssetSourcesViewSchema.parse({
    collectionId: read.manifest.id,
    key,
    path,
    sha256: path === null ? null : record.sha256,
    bytes: path === null ? null : await imageBytes(read.dir, path, options.logger),
    sources: index.sources ?? [gameSource(index.collection.minecraftVersion)],
    winner,
    codeDriven: entry?.codeDriven ?? false,
    reason: entry?.reason ?? null,
    files: deps.map((file) => ({ path: file, providers: [...providersOf(graph, file)] })),
    vanilla,
  } satisfies AssetSourcesView)
}
