// The class of each element a modded game drew (wave U6B, D-226): what the window's Environment screen
// and `mas environment elements` show, read from the last integrated generation of a collection (its
// index, its resource graph and the `lists.failed` of its integration report). Classes, first match:
//   not-renderable  the render failed (the report's code and message);
//   environment     a file the image depends on is won by a pack, or by another mod than the element's
//                   own (the graph's `providers`, top first);
//   registered      drawn by code because a file the game looks for is missing (the graph's reason);
//   generated       drawn by code (entity portraits, tints, special renderers);
//   in-files        its own files describe it.
// The element's own mod is the one whose namespace it is (`minecraft`: the game). Nothing is written.
// Wave U6C (D-226 with NeoForge records): a NeoForge jar owns every `[[mods]]` modId of its
// neoforge.mods.toml, then the modIds of its Jar-in-Jar mods, then its asset namespaces.
import {
  type AssetIndex,
  type CollectionManifest,
  type ElementOrigin,
  type ElementOriginCounts,
  type EnvironmentElements,
  EnvironmentElementsSchema,
  ELEMENT_ORIGINS,
  GAME_SOURCE_ID,
  GameNamespaceSchema,
  type LibraryReport,
  LibraryReportSchema,
  metadataFilePath,
  modSourceId,
  type ModRecord,
  parseLibraryFile,
  type ResourceGraph,
} from '@mas/contracts'
import { z } from 'zod'
import type { ModStore } from '../environments/types.ts'
import { openCollection } from '../library/collection.ts'
import { readCollectionIndex } from '../library/indexBuilder.ts'
import type { Logger } from '../platform/logger.ts'
import { readCollectionJson, readResourceGraphFile } from './context.ts'
import { type LibraryRef, WorkflowError } from './types.ts'

/** The namespace of the game itself. */
const GAME_NAMESPACE = 'minecraft'
/** The longest `reason` the contract keeps. */
const MAX_REASON = 4000

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** The namespace of an asset key: `inventory/u6b_gems:ruby` → `u6b_gems`. */
export function keyNamespace(key: string): string {
  const start = key.indexOf('/') + 1
  return key.slice(start, key.indexOf(':', start))
}

/**
 * The parts of a resource graph reason (resources/resourceGraph.ts joins them with "; ") that say a file
 * the game looks for is not in the environment: a model, an item model, a texture, an item definition,
 * a block state file, a sprite (the texture graph of the versions before 1.8).
 */
const MISSING_FILE_PART =
  /^(?:missing (?:item model|model|texture) |no item definition |no block state file |no file for the sprite )/

/**
 * A texture the game draws itself from an atlas `paletted_permutations` source, never a file: the item
 * textures of armour trims, `trims/items/<base>_trim_<material>` (1.21.4 `atlases/blocks.json`, 26.x
 * `atlases/items.json`: `<base>_trim` recoloured with each palette key, joined by `_`). A mod's trim
 * material or trimmable item gives its textures the same way, in its base texture's namespace. The
 * graph does not read atlases, so its reason says `missing texture` for them (U6B R-4: 25 vanilla
 * armour icons were classed `registered` for their trim textures alone).
 */
const PALETTED_TEXTURE = /^missing texture assets\/[^/]+\/textures\/trims\/items\/[^/]+_trim_[^/]+\.png$/

/**
 * True when a code-driven element's reason says a file is missing (D-226 `registered`): a part names a
 * model, an item model, a texture, an item definition, a block state file or a sprite the environment
 * does not hold, other than a texture the game generates (PALETTED_TEXTURE). The graph keeps the first
 * reasons only ("; and N more"): a file missing among those left out is not seen.
 */
export function missingFileReason(reason: string | null): boolean {
  return (
    reason !== null && reason.split('; ').some((part) => MISSING_FILE_PART.test(part) && !PALETTED_TEXTURE.test(part))
  )
}

/**
 * The ids that are a mod's own namespaces: its id (Fabric); every `[[mods]]` modId of its
 * neoforge.mods.toml (NeoForge, wave U6C: each is a mod of that jar, D-226).
 */
function ownIds(record: ModRecord): Set<string> {
  return new Set(record.loader === 'fabric' ? [record.fabric.id] : record.neoforge.mods.map((entry) => entry.modId))
}

/**
 * The ids a mod claims as namespaces: its own, the ids it provides, those of its Fabric nested jars; for
 * a NeoForge mod (wave U6C), those of its Jar-in-Jar mods (a nested library claims none).
 */
function claimedIds(record: ModRecord): Set<string> {
  const names = ownIds(record)
  if (record.loader === 'neoforge') {
    for (const nested of record.nested) {
      for (const entry of nested.neoforge?.mods ?? []) names.add(entry.modId)
    }
    return names
  }
  for (const id of record.fabric.provides) names.add(id)
  for (const nested of record.nested) {
    if (nested.fabric === null) continue
    names.add(nested.fabric.id)
    for (const id of nested.fabric.provides) names.add(id)
  }
  return names
}

/**
 * The namespaces of a mod (EnvironmentView `mods[].namespaces`), sorted: the namespaces of its
 * `assets/` but `minecraft` (the game's elements), and those of the elements it owns in `elements`, the
 * classified elements of the last generation drawn with it (null: none yet). An id or a `provides` that
 * never holds an element is not one (U6B review; the window's filter lists the same).
 */
export function modNamespaces(
  record: ModRecord,
  elements: readonly Pick<ClassifiedElement, 'namespace' | 'mod'>[] | null,
): string[] {
  const names = [
    ...record.assetNamespaces.filter((namespace) => namespace !== GAME_NAMESPACE),
    ...(elements ?? []).flatMap((element) => (element.mod === record.sha256 ? [element.namespace] : [])),
  ]
  return [...new Set(names)].sort(byText)
}

/**
 * The mod a namespace belongs to, null for the game's (`minecraft`) or a namespace no mod claims. When
 * several mods claim it: the one whose own id it is (a NeoForge jar: any of its `[[mods]]`), then one
 * that provides it or nests a mod of that
 * id, then one with assets in it; then by SHA-256 (deterministic).
 */
export function namespaceOwner(namespace: string, mods: readonly ModRecord[]): ModRecord | null {
  if (namespace === GAME_NAMESPACE) return null
  const rank = (record: ModRecord): number => {
    if (ownIds(record).has(namespace)) return 0
    if (claimedIds(record).has(namespace)) return 1
    return record.assetNamespaces.includes(namespace) ? 2 : 3
  }
  const claims = mods
    .map((record) => ({ record, rank: rank(record) }))
    .filter((claim) => claim.rank < 3)
    .sort((a, b) => a.rank - b.rank || byText(a.record.sha256, b.record.sha256))
  return claims[0]?.record ?? null
}

/** What the last integrated generation left: its index, its resource graph, the failures of its report. */
export interface LastGeneration {
  readonly index: AssetIndex | null
  readonly graph: ResourceGraph | null
  readonly failed: LibraryReport['lists']['failed']
  /**
   * Wave U7 (D-237): true when the report of the last integration was read (readLastGeneration); false
   * when collection.json names none or it is missing or cannot be read. Absent: not said.
   */
  readonly reportRead?: boolean
}

/**
 * METADATA/resource-graph.json of a collection (wave U7: the explorer reads which elements are drawn by
 * code); null when the collection has none. LibraryError when it cannot be read.
 */
export function readLastResourceGraph(dir: string): Promise<ResourceGraph | null> {
  return readResourceGraphFile(dir, metadataFilePath('resourceGraph'))
}

/**
 * The last integrated generation of a collection. The failures come from the report collection.json
 * names (`lastGeneration.report`); a report that is missing or cannot be read gives no failure and is
 * logged (the elements are then classed from the index and the graph alone).
 */
export async function readLastGeneration(
  dir: string,
  manifest: CollectionManifest,
  logger?: Logger,
  /** Wave U7: what the caller already read (index.json, resource-graph.json), not read again. */
  known: { readonly index?: AssetIndex | null; readonly graph?: ResourceGraph | null } = {},
): Promise<LastGeneration> {
  const index = known.index !== undefined ? known.index : await readCollectionIndex(dir)
  const graph =
    known.graph !== undefined ? known.graph : await readResourceGraphFile(dir, metadataFilePath('resourceGraph'))
  let failed: LibraryReport['lists']['failed'] = []
  let reportRead = false
  const reportPath = manifest.lastGeneration?.report ?? null
  if (reportPath !== null) {
    try {
      const value = await readCollectionJson(dir, reportPath)
      if (value === null) {
        logger?.warn('the report of the last integration is missing: its failures are not shown', {
          collection: manifest.id,
          report: reportPath,
        })
      } else {
        failed = parseLibraryFile(LibraryReportSchema, value, 'report').lists.failed
        reportRead = true
      }
    } catch (error) {
      logger?.warn('the report of the last integration cannot be read: its failures are not shown', {
        collection: manifest.id,
        report: reportPath,
        problem: error instanceof Error ? error.message : String(error),
      })
    }
  }
  return { index, graph, failed, reportRead }
}

/** One element of the last generation with its class (EnvironmentElements `items`). */
export type ClassifiedElement = EnvironmentElements['items'][number]

const clip = (text: string) => (text.length <= MAX_REASON ? text : `${text.slice(0, MAX_REASON - 1)}…`)

/**
 * The class of every element of the last generation (D-226), sorted by key: the records active in
 * LIBRARY/, and the elements its report lists as failed. `mods`: the records of the mods the
 * collection renders with (or was drawn with), to find each namespace's mod.
 */
export function classifyElements(generation: LastGeneration, mods: readonly ModRecord[]): ClassifiedElement[] {
  const { keys, classify } = classifierOf(generation, mods)
  return keys().map((key) => classify(key))
}

/**
 * The class of one element at a time (wave U7, D-237: the provenance of the explorer's sheet), exactly
 * as classifyElements gives it: build once for a generation, then ask each key. Null for a key that is
 * neither an active record of the index nor a failure of the report (a removed element, an unknown key).
 */
export function elementClassifier(
  generation: LastGeneration,
  mods: readonly ModRecord[],
): (key: string) => ClassifiedElement | null {
  const { known, classify } = classifierOf(generation, mods)
  return (key) => (known(key) ? classify(key) : null)
}

function classifierOf(
  generation: LastGeneration,
  mods: readonly ModRecord[],
): { keys: () => string[]; known: (key: string) => boolean; classify: (key: string) => ClassifiedElement } {
  const { index, graph, failed } = generation
  const sources = new Map((index?.sources ?? []).map((source) => [source.id, source]))
  const failures = new Map(failed.map((failure) => [failure.key, failure]))
  const active = new Map(
    (index?.assets ?? []).filter((record) => record.status === 'active').map((record) => [record.key, record]),
  )
  const owners = new Map<string, ModRecord | null>()
  const ownerOf = (namespace: string) => {
    if (!owners.has(namespace)) owners.set(namespace, namespaceOwner(namespace, mods))
    return owners.get(namespace) ?? null
  }
  let sorted: string[] | null = null
  const keysOf = () => (sorted ??= [...new Set([...active.keys(), ...failures.keys()])].sort(byText))
  const known = (key: string) => active.has(key) || failures.has(key)
  const classify = (key: string): ClassifiedElement => {
    const namespace = keyNamespace(key)
    const owner = ownerOf(namespace)
    const record = active.get(key)
    const path = record?.path ?? null
    const entry = graph?.entries[key]
    const deps = entry?.deps ?? []
    const known = record?.source !== undefined ? record.source : deps.length > 0 ? GAME_SOURCE_ID : null
    const base = { key, namespace, mod: owner?.sha256 ?? null, path }
    const failure = failures.get(key)
    if (failure !== undefined) {
      return {
        ...base,
        origin: 'not-renderable',
        failureCode: failure.code,
        reason: clip(failure.message),
        winner: known,
      }
    }
    // The element's own source: its mod's, or the game's; a file another source wins makes it
    // dependent on the environment (a pack, another mod).
    const own = owner === null ? GAME_SOURCE_ID : modSourceId(owner.sha256)
    for (const file of deps) {
      const winner = graph?.providers?.[file]?.[0] ?? GAME_SOURCE_ID
      const source = sources.get(winner)
      const foreign =
        source !== undefined && (source.kind === 'resource-pack' || (source.kind === 'mod' && winner !== own))
      if (foreign) {
        return {
          ...base,
          origin: 'environment',
          failureCode: null,
          reason: clip(`${file} comes from ${source.name}`),
          winner,
        }
      }
    }
    if (entry?.codeDriven === true) {
      return {
        ...base,
        origin: missingFileReason(entry.reason) ? 'registered' : 'generated',
        failureCode: null,
        reason: entry.reason === null ? null : clip(entry.reason),
        winner: known,
      }
    }
    return { ...base, origin: 'in-files', failureCode: null, reason: null, winner: known }
  }
  return { keys: keysOf, known, classify }
}

/** How many elements of each class (every class present, zeros included). */
export function originCounts(elements: readonly Pick<ClassifiedElement, 'origin'>[]): ElementOriginCounts {
  const counts = Object.fromEntries(ELEMENT_ORIGINS.map((origin) => [origin, 0])) as Record<ElementOrigin, number>
  for (const element of elements) counts[element.origin] += 1
  return counts
}

export interface ElementsRequest {
  readonly collectionId: string
  /** Only the elements of this namespace (`minecraft`, a mod id); null: every one. */
  readonly namespace: string | null
  /** Only the elements of this class; null: every one. */
  readonly origin: ElementOrigin | null
  readonly offset: number
  /** 1 to 500. */
  readonly limit: number
}

/** What environmentElements needs from the caller: the mods kept (to know each namespace's mod). */
export interface ElementsAccess {
  readonly modStore?: ModStore | undefined
  readonly logger?: Logger | undefined
}

const RequestSchema = z.object({
  collectionId: z.string().min(1),
  namespace: GameNamespaceSchema.nullable(),
  origin: z.enum(ELEMENT_ORIGINS).nullable(),
  offset: z.int().min(0),
  limit: z.int().min(1).max(500),
})

/**
 * The elements of the last integrated generation of a collection with their class (D-226,
 * `environment.elements`, `mas environment elements`), sorted by key, one page: `counts` covers every
 * element of the namespace asked, `total` those of the class asked too. A namespace's mod is found
 * among the collection's mods and those its images were drawn with (index `sources`), read from
 * `access.modStore`; without it, no namespace has a mod (every mod's file is then `environment`).
 * Nothing before the first integration. WorkflowError `invalid-input` for a request out of bounds;
 * LibraryError for the collection.
 */
export async function environmentElements(
  library: LibraryRef,
  request: ElementsRequest,
  access?: ElementsAccess,
): Promise<EnvironmentElements> {
  const wanted = RequestSchema.safeParse(request)
  if (!wanted.success) throw new WorkflowError('invalid-input', `not a page of elements: ${wanted.error.message}`)
  const { collectionId, namespace, origin, offset, limit } = wanted.data
  const handle = await openCollection(library, collectionId)
  const { dir, manifest } = handle
  await handle.close()
  const generation = await readLastGeneration(dir, manifest, access?.logger)
  const shas = new Set([
    ...(manifest.profile.mods ?? []).map((ref) => ref.sha256),
    ...(generation.index?.sources ?? []).flatMap((source) =>
      source.kind === 'mod' && source.sha256 !== null ? [source.sha256] : [],
    ),
  ])
  const mods: ModRecord[] = []
  if (access?.modStore !== undefined) {
    for (const sha of [...shas].sort(byText)) {
      const record = await access.modStore.get(sha)
      if (record !== null) mods.push(record)
    }
  }
  const all = classifyElements(generation, mods).filter(
    (element) => namespace === null || element.namespace === namespace,
  )
  const kept = origin === null ? all : all.filter((element) => element.origin === origin)
  return EnvironmentElementsSchema.parse({
    collectionId: manifest.id,
    namespace,
    total: kept.length,
    counts: originCounts(all),
    items: kept.slice(offset, offset + limit),
  } satisfies EnvironmentElements)
}
