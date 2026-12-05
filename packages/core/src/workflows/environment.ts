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
import { readFile, stat } from 'node:fs/promises'
import {
  type AssetIndex,
  type AssetRecord,
  type AssetSource,
  type AssetSourcesView,
  AssetSourcesViewSchema,
  type CollectionKind,
  type CollectionManifest,
  type EnvironmentLock,
  type EnvironmentOverrides,
  EnvironmentOverridesSchema,
  type EnvironmentView,
  EnvironmentViewSchema,
  GAME_SOURCE_ID,
  LIBRARY_DIR,
  metadataFilePath,
  type ModChecks,
  ModChecksSchema,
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
import { checkMods, describeModCheck, type ModCheckEntry } from '../environments/modChecks.ts'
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
   * folder (`instanceFolderName`) and measures it.
   */
  readonly instance?:
    | ((resourcePacks: readonly ResourcePackRef[], mods: readonly ModRef[]) => Promise<EnvironmentInstance | null>)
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
   * Wave U6B (D-227), for the diagnostics: the `logs/` folder of the environment's instance, null
   * before its first launch (absent: null).
   */
  readonly logFolder?: string | null | undefined
  /**
   * Wave U6B (D-227): the tail of the instance's `logs/latest.log`, already filtered and bounded by the
   * caller (minecraft/fabricLog.ts fabricLogTail); null when there is no log. Absent: no log.
   */
  readonly logTail?: (() => Promise<string | null>) | undefined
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

/** What the version gives mods (D-219): supported when its agent family runs Fabric Loader. */
function modSupportOf(game: ModGame | null): ModSupport {
  if (game === null) return { supported: false, family: null, loader: null, java: null }
  return {
    supported: game.loader?.kind === 'fabric',
    family: game.family,
    loader: game.loader === null ? null : { kind: game.loader.kind, version: game.loader.version },
    java: game.javaMajor,
  }
}

/** The game the checks read: the caller's, or a version without agent (every mod `mods-not-supported`). */
function checkedGame(version: string, game: ModGame | null): ModGame {
  return game ?? { version, family: null, loader: null, javaMajor: null, agentModId: null }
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
  const modChecks: ModChecks =
    entries.length === 0 ? { launchable: true, checks: [] } : checkMods(entries, checkedGame(version, access.modGame))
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
        byText(a.record?.fabric.id ?? a.ref.name, b.record?.fabric.id ?? b.ref.name) ||
        byText(a.ref.sha256, b.ref.sha256),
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
    instance: (await access.instance?.(profilePacks, profileMods)) ?? null,
    conflicts: conflictsOf(index, graph),
    modSupport: modSupportOf(access.modGame),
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
  access: Pick<EnvironmentAccess, 'modStore' | 'modGame'>,
): Promise<ModChecks> {
  const parsed = ModListSchema.safeParse(request.mods)
  if (!parsed.success)
    throw new WorkflowError('invalid-input', `the list of mods is not valid: ${parsed.error.message}`)
  const { manifest } = await readCollection(library, request.collectionId)
  if (parsed.data.length === 0) return { launchable: true, checks: [] }
  const entries = await modEntries(access.modStore, parsed.data)
  return ModChecksSchema.parse(checkMods(entries, checkedGame(manifest.minecraftVersion, access.modGame)))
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
  const modRecords = await refuseMods(wantedMods, manifest.minecraftVersion, access)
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
    requestedMods === null ? { resourcePacks: named } : { resourcePacks: named, mods: namedMods },
    {
      now,
      ...(options.disk === undefined ? {} : { disk: options.disk }),
      // Under the collection lock, once recovered: nothing was staged nor integrated meanwhile.
      check: async (collection) => {
        await refuseLocked(collection.manifest, collection.dir, busy)
        if (collection.manifest.minecraftVersion !== manifest.minecraftVersion) {
          await resolveEnvironment(access.store, refs, collection.manifest.minecraftVersion, access.clientJar)
          await refuseMods(wantedMods, collection.manifest.minecraftVersion, access)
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
 * The records of `mods`, once the two checks that refuse a change have passed (D-222): EnvironmentError
 * `mods-not-supported` when the version's agent family does not run Fabric Loader, `mod-missing` for a
 * mod no longer kept, with every check attached. Other errors are left to the generation.
 */
async function refuseMods(
  mods: readonly ModRef[],
  version: string,
  access: Pick<EnvironmentAccess, 'modStore' | 'modGame'>,
): Promise<Map<string, ModRecord>> {
  if (mods.length === 0) return new Map()
  const entries = await modEntries(access.modStore, mods)
  const modChecks = checkMods(entries, checkedGame(version, access.modGame))
  const unsupported = modChecks.checks.find((check) => check.code === 'mods-not-supported')
  if (unsupported !== undefined) {
    throw new EnvironmentError('mods-not-supported', version, describeModCheck(unsupported), null, null, {
      mod: null,
      modChecks,
    })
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
  return new Map(entries.flatMap((entry) => (entry.record === null ? [] : [[entry.ref.sha256, entry.record]])))
}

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
