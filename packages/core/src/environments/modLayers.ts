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
// NeoForge (wave U6C, D-234) always loads the mods' assets/: every mod file FancyModLoader loads (the
// imported jar and the Jar-in-Jar mods it selects) is a hidden child pack of `mod_resources`, in the
// load order, a later pack winning (ResourcePackLoader.findResourcePacks/packFinder over
// ModList.getModFiles()). That load order is reproduced by neoforgeLoadOrder below.
//
// A kept jar that can no longer be opened or read is a ModLayerError naming the mod, never a bare
// archive error.
import {
  type FabricModMetadata,
  type JarJarEntry,
  type KeptModLoader,
  modIdOf,
  type ModRecord,
  type NeoForgeModMetadata,
  type NestedMod,
} from '@mas/contracts'
import { ArchiveError } from '../platform/archive.ts'
import type { LayerSource, ResourceLayer } from '../resources/layeredSource.ts'
import { openResourceReader, type ResourceReader } from '../resources/resourceReader.ts'
import { compareMavenVersions, parseMavenVersion, parseVersionRange, rangeContains } from './mavenVersions.ts'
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
  // Fabric only: a NeoForge record's containers are chosen across the whole set (neoforgeLoadOrder).
  if (record.loader === 'neoforge' || !loadsOnClient(record.fabric)) return []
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
export function modLayerOrder(
  mods: readonly ResolvedMod[],
  loader?: KeptModLoader,
  context: FmlOrderContext = {},
): ResolvedMod[] {
  if (loaderOf(mods, loader) === 'neoforge') {
    // D-234: each imported mod at the place of its highest pack, the latest in the load order first;
    // a mod none of whose files FancyModLoader loads (never the case of an imported jar) last.
    const order: ResolvedMod[] = []
    for (const container of neoforgeLoadOrder(mods, context).reverse()) {
      if (!order.includes(container.mod)) order.push(container.mod)
    }
    return [...order, ...mods.filter((mod) => !order.includes(mod))]
  }
  return [...mods].sort(
    (a, b) => byCodeUnits(modIdOf(b.record), modIdOf(a.record)) || byCodeUnits(a.ref.sha256, b.ref.sha256),
  )
}

/** The loader of a set of mods: the one given, else the records' (all of one loader, D-231), else Fabric. */
function loaderOf(mods: readonly ResolvedMod[], loader: KeptModLoader | undefined): KeptModLoader {
  return loader ?? mods[0]?.record.loader ?? 'fabric'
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
    byCodeUnits(modIdOf(a.mod.record), modIdOf(b.mod.record)) ||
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

// ---------------------------------------------------------------------------------------------
// NeoForge: the mod files FancyModLoader loads, in its load order (wave U6C, D-234)
//
// Read in FML 4.0.45 (NeoForge 21.1) and compared with FML 3.0.45 to 12.0.17 (u6c-N0.md Q3, Q4, Q6):
//
// 1. Discovery (ModDiscoverer.discoverMods): the game and NeoForge first (ProductionClientProvider,
//    then NeoForge's universal jar, built-in locators of the highest priority), then mods/ in lower-cased
//    file name order (ModsFolderLocator.findCandidates).
// 2. A first UniqueModListBuilder.buildUniqueList: the files grouped by first mod id with
//    Collectors.groupingBy, a java.util.HashMap, so that its iteration order becomes the list's order;
//    of two files with one first id the newest version is kept (selectNewestModInfo).
// 3. Jar-in-Jar (JarInJarDependencyLocator.scanMods, JarSelector.detectAndSelect): every
//    META-INF/jarjar/metadata.json of every file, at every level; per group:artifact one jar (one
//    candidate: it; several: the first whose version is inside every range); the jars keyed by
//    identification (identifyMod: the mod ids joined, a plain library's file name) in a
//    Collectors.toMap HashMap; the keys of root files dropped; the values appended. Libraries are loaded
//    too, they only have no pack.
// 4. A second buildUniqueList over that list, then ModSorter.sort over the mod files: a third
//    buildUniqueList, an index per mod in that order, then TopologicalSort: Kahn's algorithm whose queue
//    is a PriorityQueue on the index, edges from `ordering` BEFORE (self before target) and AFTER (target
//    before self) to mods present. The files in the order of their first sorted mod are
//    ModList.getModFiles(), the order of the packs. buildUniqueList groups libraries in a map of their
//    own, listed after the mods: they never move a mod.
//
// A HashMap's iteration order is reproduced (javaHashMapOrder, checked against Java 25): Java's
// String.hashCode, the spread h ^ h >>> 16, computeIfAbsent and merge putting a new key at the head of its
// bin, resizing before a call once the size passes 0.75 of the table, and treeifyBin doubling a table
// under 64. What is not reproduced (README, Limits): a tree bin (8 keys in one bin of a table of 64 or
// more), the order in which JarSelector's HashSet hands over the selected jars (it decides the order of
// two jars of one bucket: the record order is used), and the choice between several in-range versions of
// one nested jar (the newest is taken).

/** What the launch adds to the imported mods, for FancyModLoader's order (wave U6C). */
export interface FmlOrderContext {
  /** The NeoForge agent's first mod id: its jar is in mods/ too. */
  readonly agentModId?: string | null | undefined
  /** Its file name in mods/, for the lower-cased name order of the mods folder. */
  readonly agentFileName?: string | null | undefined
  /**
   * The identifications (identifyMod) of the jars NeoForge's own jar nests (u6c-N0.md Q3): they share
   * JarSelector's map with the imported mods' nested jars, so they can move them.
   */
  readonly neoforgeJarJarIdentifications?: readonly string[] | undefined
}

/** One mod file of an imported mod that FancyModLoader loads: the jar itself, or a Jar-in-Jar mod. */
export interface NeoForgeContainer {
  readonly mod: ResolvedMod
  readonly metadata: NeoForgeModMetadata
  /** null: the imported jar itself. */
  readonly nested: NestedMod | null
  /** Where its bytes are kept: the jar, or the nested jar extracted at import. */
  readonly file: string
}

/** Java's String.hashCode: s[0]·31^(n-1) + … over UTF-16 code units, in 32 bits. */
export function javaStringHash(text: string): number {
  let hash = 0
  for (let index = 0; index < text.length; index++) hash = (Math.imul(hash, 31) + text.charCodeAt(index)) | 0
  return hash
}

/** HashMap.hash: the high bits spread into the low ones. */
const spread = (hash: number) => (hash ^ (hash >>> 16)) >>> 0

/**
 * The key order of a java.util.HashMap that Collectors.groupingBy or Collectors.toMap fills with one
 * call per element of `keys` (repeats included): HashMap.computeIfAbsent and HashMap.merge (JDK 21/25)
 * resize before a call when the size passes 0.75 of the table (16 at first), even for a key already in;
 * put a new key at the head of its bin; and call treeifyBin, which doubles a table under 64, when the bin
 * held 7 or more. resize() splits each bin keeping its order, so a bin lists its keys newest first.
 * Limit: a bin made a tree (8 keys in a table of 64 or more) is not reproduced.
 */
export function javaHashMapOrder(keys: readonly string[]): string[] {
  const hashes = new Map(keys.map((key) => [key, spread(javaStringHash(key))]))
  let capacity = 16
  const inserted: string[] = []
  const bucketOf = (key: string) => (hashes.get(key) as number) & (capacity - 1)
  for (const key of keys) {
    if (inserted.length > capacity * 0.75) capacity *= 2
    if (inserted.includes(key)) continue
    const bucket = bucketOf(key)
    const binCount = inserted.filter((other) => bucketOf(other) === bucket).length
    inserted.push(key)
    if (binCount >= 7 && capacity < 64) capacity *= 2
  }
  // Bins in index order; in one bin, the latest inserted first.
  return inserted
    .map((key, index) => ({ key, index, bucket: bucketOf(key) }))
    .sort((a, b) => a.bucket - b.bucket || b.index - a.index)
    .map((entry) => entry.key)
}

/** One file of the simulated discovery: a mod file (with its mod ids) or a library (no id). */
interface FmlFile {
  /** The first mod id (the grouping key); null for a library. */
  readonly firstId: string | null
  readonly ids: readonly string[]
  readonly version: string
  readonly container: NeoForgeContainer | null
  /** For the dependencies of the sort. */
  readonly metadata: NeoForgeModMetadata | null
}

/** True when `a` is a newer version than `b` (ComparableVersion); a version that cannot be read is older. */
function newer(a: string, b: string): boolean {
  try {
    return compareMavenVersions(parseMavenVersion(a), parseMavenVersion(b)) > 0
  } catch {
    return false
  }
}

/**
 * UniqueModListBuilder.buildUniqueList on the mod files `files` (in list order): groupingBy first id,
 * the newest kept (a stable sort: the first listed among equals), in the HashMap's order. Libraries are
 * grouped in a map of their own and listed after the mods, so they change nothing here.
 */
function uniquePass(files: readonly FmlFile[]): FmlFile[] {
  const groups = new Map<string, FmlFile[]>()
  for (const file of files) {
    const key = file.firstId as string
    groups.set(key, [...(groups.get(key) ?? []), file])
  }
  return javaHashMapOrder(files.map((file) => file.firstId as string)).map((key) =>
    (groups.get(key) as FmlFile[]).reduce((kept, file) => (newer(file.version, kept.version) ? file : kept)),
  )
}

/** The candidates of one group:artifact JarSelector chooses from: one nested jar listed somewhere. */
interface JarJarCandidate {
  readonly mod: ResolvedMod
  readonly nested: NestedMod
  readonly jarJar: JarJarEntry
}

/** Whether every range of `candidates` contains `version` (VersionRange.restrict then containsVersion). */
function insideEveryRange(candidates: readonly JarJarCandidate[], version: string): boolean {
  try {
    const parsed = parseMavenVersion(version)
    return candidates.every((candidate) => rangeContains(parseVersionRange(candidate.jarJar.range), parsed))
  } catch {
    return false
  }
}

/**
 * The nested jars JarSelector.select keeps: per group:artifact, the one candidate, or among several the
 * newest whose version is inside every range (FancyModLoader takes the first in a HashSet's order: the
 * same jar when only one version is inside). None inside: FancyModLoader refuses to load any of them
 * (`dependencyloading.mismatchedcontaineddependencies`), a ModLayerError here.
 * Limit (U6C review M-6): unlike the checks (neoforgeChecks.ts selectNested), NeoForge's own nested jars
 * do not compete here and ranges are read in the 3.9 dialect, since the order is computed without the
 * NeoForge version. NeoForge nests only libraries (MixinExtras, its coremods), which have no pack: the
 * layers can differ only through the HashMap order of the selected jars' keys, and a set whose selection
 * fails is refused by the checks before any launch.
 */
function selectJarJar(mods: readonly ResolvedMod[]): JarJarCandidate[] {
  const byArtifact = new Map<string, JarJarCandidate[]>()
  for (const mod of mods) {
    if (mod.record.loader !== 'neoforge') continue
    for (const nested of mod.record.nested) {
      if (nested.jarJar === undefined) continue
      const key = `${nested.jarJar.group}:${nested.jarJar.artifact}`
      byArtifact.set(key, [...(byArtifact.get(key) ?? []), { mod, nested, jarJar: nested.jarJar }])
    }
  }
  const selected: JarJarCandidate[] = []
  for (const [key, candidates] of byArtifact) {
    const versions = new Set(candidates.map((candidate) => candidate.jarJar.version))
    if (versions.size === 1) {
      selected.push(candidates[0] as JarJarCandidate)
      continue
    }
    const inside = candidates.filter((candidate) => insideEveryRange(candidates, candidate.jarJar.version))
    const chosen = inside.reduce<JarJarCandidate | null>(
      (best, candidate) => (best === null || newer(candidate.jarJar.version, best.jarJar.version) ? candidate : best),
      null,
    )
    if (chosen === null) {
      const first = candidates[0] as JarJarCandidate
      throw new ModLayerError(
        first.mod,
        `NeoForge cannot choose one version of the nested jar ${key}: ${candidates
          .map(
            (candidate) =>
              `${candidate.mod.record.name} nests ${candidate.jarJar.version} and asks ${candidate.jarJar.range}`,
          )
          .join('; ')}`,
      )
    }
    selected.push(chosen)
  }
  return selected
}

/**
 * The imported mods' mod files in FancyModLoader's load order (ModList.getModFiles()): the imported
 * jars and the Jar-in-Jar mods selected, the game, NeoForge and the agent left out. A ModLayerError when
 * FancyModLoader would refuse the set (a nested jar no version satisfies, an ordering cycle): the checks
 * refuse such a set before any launch (D-231), so this only names the problem.
 */
export function neoforgeLoadOrder(mods: readonly ResolvedMod[], context: FmlOrderContext = {}): NeoForgeContainer[] {
  const neoforgeMods = mods.filter((mod) => mod.record.loader === 'neoforge')
  const modFile = (metadata: NeoForgeModMetadata, container: NeoForgeContainer | null): FmlFile => ({
    firstId: (metadata.mods[0] as NeoForgeModMetadata['mods'][number]).modId,
    ids: metadata.mods.map((entry) => entry.modId),
    version: (metadata.mods[0] as NeoForgeModMetadata['mods'][number]).version,
    container,
    metadata,
  })
  const builtin = (id: string): FmlFile => ({ firstId: id, ids: [id], version: '0', container: null, metadata: null })

  // 1. Discovery: the game, NeoForge, then mods/ by lower-cased name (the instance names a mod's copy
  // cubefolio-mod-<first 16 hex of its SHA-256>.jar, minecraft/instanceManager instanceModFileName).
  const folder: { name: string; file: FmlFile }[] = neoforgeMods.map((mod) => {
    const record = mod.record as Extract<ModRecord, { loader: 'neoforge' }>
    return {
      name: `cubefolio-mod-${mod.ref.sha256.slice(0, 16)}.jar`,
      file: modFile(record.neoforge, { mod, metadata: record.neoforge, nested: null, file: mod.jarPath }),
    }
  })
  if (context.agentModId !== undefined && context.agentModId !== null) {
    folder.push({
      name: (context.agentFileName ?? `${context.agentModId}.jar`).toLowerCase(),
      file: builtin(context.agentModId),
    })
  }
  folder.sort((a, b) => byCodeUnits(a.name.toLowerCase(), b.name.toLowerCase()))
  const roots = [builtin('minecraft'), builtin('neoforge'), ...folder.map((entry) => entry.file)]

  // 2. The first unique pass.
  const first = uniquePass(roots)

  // 3. Jar-in-Jar, then the second unique pass (mods and libraries).
  // JarSelector.detectAndSelect keys the selected jars by JarInJarDependencyLocator.identifyMod (the mod
  // ids joined, a library's file name) in a Collectors.toMap HashMap, drops the keys of root files, and
  // returns the map's values: libraries count in that map's order.
  const rootIdentifications = new Set(first.map((file) => file.ids.join('')))
  const jarJar: FmlFile[] = []
  const jarJarKeys: string[] = [...(context.neoforgeJarJarIdentifications ?? [])]
  const jarJarFiles = new Map<string, FmlFile>()
  for (const candidate of selectJarJar(neoforgeMods)) {
    const metadata = candidate.nested.neoforge ?? null
    if (metadata === null) {
      jarJarKeys.push(candidate.nested.path.at(-1)?.split('/').at(-1) ?? '')
      continue
    }
    const file = candidate.mod.nestedJarPaths[candidate.nested.sha256]
    if (file === undefined) {
      throw new ModLayerError(
        candidate.mod,
        `the mod ${candidate.mod.record.name} (${candidate.mod.record.sha256}) cannot be read: its nested jar ${candidate.nested.path.join(' › ')} is not kept; import it again`,
      )
    }
    const fml = modFile(metadata, { mod: candidate.mod, metadata, nested: candidate.nested, file })
    const identification = fml.ids.join('')
    jarJarKeys.push(identification)
    // toMap's merge keeps the first jar of an identification.
    if (!jarJarFiles.has(identification)) jarJarFiles.set(identification, fml)
  }
  for (const key of javaHashMapOrder(jarJarKeys)) {
    // A selected jar identified as a root file is dropped: the root file is used.
    const file = jarJarFiles.get(key)
    if (file !== undefined && !rootIdentifications.has(key)) jarJar.push(file)
  }
  const second = uniquePass([...first, ...jarJar])

  // 4. ModSorter.sort: a third unique pass over the mod files, the index, the topological sort.
  const sorted = uniquePass(second)
  const infos: { id: string; file: FmlFile; index: number }[] = []
  for (const file of sorted) for (const id of file.ids) infos.push({ id, file, index: infos.length })
  const byId = new Map(infos.map((info) => [info.id, info]))
  const successors = new Map<number, Set<number>>(infos.map((info) => [info.index, new Set<number>()]))
  for (const info of infos) {
    const entry = info.file.metadata?.mods.find((mod) => mod.modId === info.id)
    for (const dependency of entry?.dependencies ?? []) {
      const target = byId.get(dependency.modId)
      if (target === undefined || target === info) continue
      if (dependency.ordering === 'BEFORE') successors.get(info.index)?.add(target.index)
      if (dependency.ordering === 'AFTER') successors.get(target.index)?.add(info.index)
    }
  }
  const inDegree = new Map<number, number>(infos.map((info) => [info.index, 0]))
  for (const targets of successors.values())
    for (const target of targets) inDegree.set(target, (inDegree.get(target) ?? 0) + 1)
  const ready = infos.filter((info) => inDegree.get(info.index) === 0).map((info) => info.index)
  const order: number[] = []
  while (ready.length > 0) {
    ready.sort((a, b) => a - b)
    const current = ready.shift() as number
    order.push(current)
    for (const target of successors.get(current) ?? []) {
      const left = (inDegree.get(target) as number) - 1
      inDegree.set(target, left)
      if (left === 0) ready.push(target)
    }
  }
  if (order.length < infos.length) {
    const stuck = infos.filter((info) => !order.includes(info.index))
    const mod = stuck.map((info) => info.file.container?.mod).find((found) => found !== undefined) ?? neoforgeMods[0]
    throw new ModLayerError(
      mod as ResolvedMod,
      `NeoForge cannot order the mods: their ordering forms a cycle (${stuck
        .map((info) => info.id)
        .sort()
        .join(', ')})`,
    )
  }
  const files: NeoForgeContainer[] = []
  const seen = new Set<FmlFile>()
  for (const index of order) {
    const file = (infos[index] as (typeof infos)[number]).file
    if (seen.has(file)) continue
    seen.add(file)
    if (file.container !== null) files.push(file.container)
  }
  return files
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
 * NeoForge (`loader` neoforge, or the records', D-234): every mod file FancyModLoader loads, the latest
 * in neoforgeLoadOrder first; `context` adds the agent and NeoForge's own nested jars to that order.
 * On a failure, what was opened is closed again. Close the result when done.
 */
export async function openModLayers(
  mods: readonly ResolvedMod[],
  loader?: KeptModLoader,
  context: FmlOrderContext = {},
): Promise<OpenedLayers> {
  // NeoForge (D-234): every mod file FancyModLoader loads, the latest in its load order first (a later
  // child pack of mod_resources wins).
  const containers: readonly { readonly mod: ResolvedMod; readonly file: string }[] =
    loaderOf(mods, loader) === 'neoforge' ? neoforgeLoadOrder(mods, context).reverse() : selectedContainers(mods)
  const opened: ResourceReader[] = []
  const layers: ResourceLayer[] = []
  try {
    for (const container of containers) {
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
