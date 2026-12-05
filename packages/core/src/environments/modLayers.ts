// The mods of an environment opened as layers of a layered resource source (wave U6B, D-224), read
// as the game reads them once a mod loads mod resources (MOD_RESOURCE_LOADER_IDS; the caller opens
// them only then, ResolvedEnvironment.modResourcesLoaded):
//
// - the containers: Fabric Loader loads the jar and its nested jars that have a fabric.mod.json (a
//   nested jar without one is skipped: ModDiscoverer.computeJarStream returns no candidate), on the
//   client only those whose `environment` is `*` or `client`, and the nested jars of a jar it does not
//   load are never read (ModDiscoverer.computeJarFile, discoverMods). One id is loaded once: of the
//   containers that give it, Fabric keeps the one of highest priority (ModPrioSorter.compare: a
//   top-level jar first, then the higher version, then the shallower one, then its parent's priority);
//   the others give nothing;
// - their order: Fabric Loader adds the mods by id (ModResolver.resolve sorts them, FabricLoaderImpl
//   adds them in that order) and Fabric API puts one pack per container right after the game's own,
//   in that order (fabric-resource-loader-v1 ModPackResourcesUtil.refreshAutoEnabledPacks): a later
//   pack wins, so the container of the greatest id wins. Layers are highest priority first: the greatest
//   id first. This is the order Cubefolio assumes for a resource loader (D-224); Fabric API's own
//   ordering rules (its `load_order` custom values, ModPackResourcesSorter) are not read. Only
//   `assets/**` of a container is read (its data/ is not a resource);
// - one layer per container, at its own place in that order (U6B P2-3: a jar nested in mod A with a
//   greater id than mod B's sits above B even when A's own jar sits below it), each named by the jar the
//   user imported (modSourceId: the index `source`, the providers, the conflicts and the D-226 owner
//   follow the mod, never a nested jar); layeredSource names a mod with several layers once. The
//   `.mcmeta` of a resource is taken from a layer at or above the one whose resource wins
//   (resources/layeredSource.ts).
//
// A kept jar that can no longer be opened or read is a ModLayerError naming the mod, never a bare
// archive error.
import { type FabricModMetadata, type ModRecord, type NestedMod } from '@mas/contracts'
import { ArchiveError } from '../platform/archive.ts'
import type { LayerSource, ResourceLayer } from '../resources/layeredSource.ts'
import { openResourceReader, type ResourceReader } from '../resources/resourceReader.ts'
import { MOD_IMPORT_LIMITS } from './modStore.ts'
import { compareFabricVersions, parseFabricVersion } from './modVersions.ts'
import type { OpenedLayers, ResolvedMod } from './types.ts'

/** The layers of a mod cannot be opened or read: the mod concerned is named. */
export class ModLayerError extends Error {
  readonly sha256: string
  readonly modName: string
  constructor(mod: ResolvedMod, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'ModLayerError'
    this.sha256 = mod.record.sha256
    this.modName = mod.record.name
  }
}

/** What a render may read of one container, in bytes: twice what an import accepts, as for a pack. */
export const MOD_READ_BUDGET_BYTES = 2 * MOD_IMPORT_LIMITS.maxTotalBytes

const ASSETS = 'assets/'

/** Code-unit order, as Java's String.compareTo (mod ids are ASCII). */
const byCodeUnits = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** True when Fabric Loader loads a mod of this `environment` on the client (ModMetadata.loadsInEnvironment). */
const loadsOnClient = (metadata: FabricModMetadata) => metadata.environment !== 'server'

/** One mod container of an imported jar: the jar itself, or one of its nested jars with a fabric.mod.json. */
export interface ModContainerInfo {
  readonly metadata: FabricModMetadata
  /** null: the imported jar itself. */
  readonly nested: NestedMod | null
  /** 0 for the jar, 1 for a jar nested in it… */
  readonly depth: number
}

/**
 * The containers of a mod that Fabric Loader loads on the client, the jar first, then its nested jars
 * in the record's order: a container whose environment is `server`, and everything nested in it, is
 * not loaded; a nested jar without fabric.mod.json is skipped. The same nested jar listed twice is
 * one container.
 */
export function clientModContainers(record: ModRecord): ModContainerInfo[] {
  if (!loadsOnClient(record.fabric)) return []
  const byPath = new Map(record.nested.map((nested) => [nested.path.join('\n'), nested]))
  const containers: ModContainerInfo[] = [{ metadata: record.fabric, nested: null, depth: 0 }]
  const seen = new Set<string>()
  for (const nested of record.nested) {
    if (nested.fabric === null || seen.has(nested.sha256)) continue
    let loaded = loadsOnClient(nested.fabric)
    for (let length = 1; loaded && length < nested.path.length; length++) {
      const holder = byPath.get(nested.path.slice(0, length).join('\n'))
      loaded = holder?.fabric !== null && holder?.fabric !== undefined && loadsOnClient(holder.fabric)
    }
    if (!loaded) continue
    seen.add(nested.sha256)
    containers.push({ metadata: nested.fabric, nested, depth: nested.path.length })
  }
  return containers
}

/**
 * The mods in the order of their sources (D-224): the greatest Fabric mod id first, as the game's pack
 * list puts the mods by id and a later pack wins; then by SHA-256. (The layers follow each container's
 * own id: openModLayers.)
 */
export function modLayerOrder(mods: readonly ResolvedMod[]): ResolvedMod[] {
  return [...mods].sort(
    (a, b) => byCodeUnits(b.record.fabric.id, a.record.fabric.id) || byCodeUnits(a.ref.sha256, b.ref.sha256),
  )
}

/** -1 when `a` is a higher version than `b` for Fabric Loader (Version.compareTo), 1 when lower, else 0. */
function compareVersionsDescending(a: string, b: string): number {
  try {
    return Math.sign(compareFabricVersions(parseFabricVersion(b), parseFabricVersion(a)))
  } catch {
    // A version Fabric Loader refuses never reaches a kept record; one Cubefolio cannot read exactly
    // (FabricVersionError `unsupported`) leaves the order to the next rule.
    return 0
  }
}

interface Container extends ModContainerInfo {
  readonly mod: ResolvedMod
  readonly file: string
}

/** Of the containers that give one id, the one Fabric Loader keeps first (ModPrioSorter.compare). */
function comparePriority(a: Container, b: Container): number {
  const root = Number(b.depth === 0) - Number(a.depth === 0)
  if (root !== 0) return root
  const version = compareVersionsDescending(a.metadata.version, b.metadata.version)
  if (version !== 0) return version
  if (a.depth !== b.depth) return a.depth - b.depth
  // The parent's priority: for the jars nested in an imported jar, the lower id of the jar that holds them.
  return (
    byCodeUnits(a.mod.record.fabric.id, b.mod.record.fabric.id) ||
    byCodeUnits(a.nested?.sha256 ?? a.mod.ref.sha256, b.nested?.sha256 ?? b.mod.ref.sha256) ||
    byCodeUnits(a.mod.ref.sha256, b.mod.ref.sha256)
  )
}

/**
 * The containers whose files the game reads, one per id, in the game's pack order: the greatest
 * container id first (U6B P2-3: a nested container takes its own place, not its jar's).
 */
function selectedContainers(mods: readonly ResolvedMod[]): Container[] {
  const byId = new Map<string, Container[]>()
  for (const mod of mods) {
    for (const info of clientModContainers(mod.record)) {
      const file = info.nested === null ? mod.jarPath : mod.nestedJarPaths[info.nested.sha256]
      if (file === undefined) {
        throw new ModLayerError(
          mod,
          `the mod ${mod.record.name} (${mod.record.sha256}) cannot be read: its nested jar ${info.nested?.path.join(' › ') ?? ''} is not kept; import it again`,
        )
      }
      const list = byId.get(info.metadata.id) ?? []
      list.push({ ...info, mod, file })
      byId.set(info.metadata.id, list)
    }
  }
  const selected = [...byId.values()].map((candidates) => [...candidates].sort(comparePriority)[0] as Container)
  return selected.sort((a, b) => byCodeUnits(b.metadata.id, a.metadata.id))
}

/**
 * The error of a kept jar that cannot be opened or read, naming the mod. A reader whose budget ran out
 * says so; anything else means the copy was damaged or changed after its import (its SHA-256 is its
 * identity, D-220), and importing the mod again repairs it.
 */
export function modReadError(mod: ResolvedMod, error: unknown): ModLayerError {
  const why = error instanceof Error ? error.message : String(error)
  const named = `the mod ${mod.record.name} (${mod.record.sha256})`
  if (error instanceof ArchiveError && error.problem === 'archive-too-large') {
    return new ModLayerError(
      mod,
      `${named} cannot be read for this render: it would read more than ${String(MOD_READ_BUDGET_BYTES / 1024 ** 3)} GiB (${why})`,
      { cause: error },
    )
  }
  return new ModLayerError(
    mod,
    `${named} cannot be read: its kept copy was damaged or changed after its import (${why}); import it again`,
    { cause: error },
  )
}

/** The assets of one container as a layer source; a failed read names the mod. */
function containerSource(mod: ResolvedMod, reader: ResourceReader): LayerSource {
  const fromJar = async <T>(read: () => Promise<T>): Promise<T> => {
    try {
      return await read()
    } catch (error) {
      throw modReadError(mod, error)
    }
  }
  return {
    has: (path) => reader.has(path),
    list: (prefix) => reader.list(prefix),
    read: async (path) => fromJar(() => reader.read(path)),
    sha256: async (path) => fromJar(() => reader.sha256(path)),
  }
}

/**
 * Opens the mods' containers as layers, highest priority first (the caller puts the packs above them
 * and the game's jar last): one layer per container holding `assets/`, the greatest container id
 * first, each named by the mod the user imported (`mod.sourceId`), so one mod may have several layers,
 * named once by layeredSource (U6B P2-3). A mod without any container holding `assets/` has no layer.
 * On a failure, what was opened is closed again. Close the result when done.
 */
export async function openModLayers(mods: readonly ResolvedMod[]): Promise<OpenedLayers> {
  const opened: ResourceReader[] = []
  const layers: ResourceLayer[] = []
  try {
    for (const container of selectedContainers(mods)) {
      let reader: ResourceReader
      try {
        reader = await openResourceReader(container.file, {
          prefixes: [ASSETS],
          maxEntries: MOD_IMPORT_LIMITS.maxEntries,
          maxEntryBytes: MOD_IMPORT_LIMITS.maxEntryBytes,
          maxTotalBytes: MOD_READ_BUDGET_BYTES,
        })
      } catch (error) {
        throw modReadError(container.mod, error)
      }
      if (reader.files.length === 0) {
        await reader.close()
        continue
      }
      opened.push(reader)
      layers.push({ id: container.mod.sourceId, source: containerSource(container.mod, reader) })
    }
  } catch (error) {
    await Promise.all(opened.map((reader) => reader.close()))
    throw error
  }
  let closed = false
  return {
    layers,
    async close() {
      if (closed) return
      closed = true
      await Promise.all(opened.map((reader) => reader.close()))
    },
  }
}
