// Wave U7 (D-237, D-240): where the image of each element of a simulated collection comes from, for the
// explorer of the simulated engine: the sources of the collection (its packs, its mods, the game), the
// winning source of each element, the mod that owns its namespace, the class of D-226 and its reason.
// Same rules as simulatedEnvironments.ts (the files an element depends on, which pack holds which file),
// written again here so that the explorer reads them without the environment's closure. The elements
// the demonstration mods register (MOD_ELEMENTS) are added to the explorer's view of the index (never to
// the index itself, which the environment's view reads as the game's).
import {
  GAME_SOURCE_ID,
  MOD_RESOURCE_LOADER_IDS,
  modIdOf,
  modSourceId,
  packSourceId,
  sortModRefs,
  type AssetRecord,
  type AssetSource,
  type ElementOrigin,
  type ModRecord,
  type ModRef,
  type ResourcePackRef,
} from '@mas/contracts'
import { type ExplorerProvenance, type ExplorerSourceKind } from '@mas/contracts/ipc'
import { fnv, type SimSpec } from './simulatedCatalog.ts'
import { makeIndex, recordOf, type SimIndex } from './simulatedIndex.ts'
import { DEMO_MODS, MOD_ELEMENTS, type ModElement } from './simulatedMods.ts'
import { type SimCollection } from './simulatedWorld.ts'

/** The provenance of one element, without its date (the explorer reads it from the history). */
export type SimProvenance = Omit<ExplorerProvenance, 'imageDate'> & {
  /** The id of the winning source, null when drawn by code or in an index without sources. */
  readonly sourceId: string | null
  /** The mod whose files win, by SHA-256 (the Mod filter: owner OR winning source). */
  readonly winnerMod: string | null
}

/** The explorer's view of a collection: its index with the mods' elements, and where each image comes from. */
export interface ExplorerView {
  readonly index: SimIndex
  /** By key. */
  readonly provenance: ReadonlyMap<string, SimProvenance>
  /** The index's sources, top first, the game last; empty for the game alone (an index 1.0). */
  readonly sources: readonly AssetSource[]
  /** The mods the Mod filter names: the profile's and those the images were drawn with. */
  readonly mods: readonly { readonly sha256: string; readonly name: string }[]
}

const KNOWN_MODS = new Map<string, ModRecord>(DEMO_MODS.map((record) => [record.sha256, record]))

const renderedPacksOf = (collection: SimCollection): readonly ResourcePackRef[] =>
  collection.renderedPacks ?? collection.profile.resourcePacks

const renderedModsOf = (collection: SimCollection): readonly ModRef[] =>
  collection.renderedMods ?? collection.profile.mods ?? []

/** The ids a mod gives the game: its own, those it provides, its nested mods'. */
const idsOf = (record: ModRecord): string[] =>
  record.loader === 'fabric'
    ? [
        record.fabric.id,
        ...record.fabric.provides,
        ...record.nested.flatMap((nested) => (nested.fabric === null ? [] : [nested.fabric.id])),
      ]
    : [
        ...record.neoforge.mods.map((item) => item.modId),
        ...record.nested.flatMap((nested) => (nested.neoforge?.mods ?? []).map((item) => item.modId)),
      ]

/** The sources of the images: packs, then the mods once a resource loader is among them (D-224), the game. */
export function sourcesOfCollection(collection: SimCollection): AssetSource[] {
  const packs = renderedPacksOf(collection)
  const refs = renderedModsOf(collection)
  const records = refs.flatMap((ref) => {
    const record = KNOWN_MODS.get(ref.sha256)
    return record === undefined ? [] : [record]
  })
  const loads = records.some(
    (record) =>
      record.loader === 'neoforge' ||
      idsOf(record).some((id) => (MOD_RESOURCE_LOADER_IDS as readonly string[]).includes(id)),
  )
  const mods: AssetSource[] = loads
    ? sortModRefs(refs).map((ref) => ({ id: modSourceId(ref.sha256), kind: 'mod', name: ref.name, sha256: ref.sha256 }))
    : []
  if (packs.length === 0 && mods.length === 0) return []
  return [
    ...packs.map((ref) => ({
      id: packSourceId(ref.sha256),
      kind: 'resource-pack',
      name: ref.name,
      sha256: ref.sha256,
    })),
    ...mods,
    { id: GAME_SOURCE_ID, kind: 'game', name: `Minecraft ${collection.minecraftVersion}`, sha256: null },
  ]
}

/** Whether a pack holds a file (simulatedEnvironments.ts): leaves and grass for a pack named after them, a share of the others. */
function holds(source: AssetSource, path: string): boolean {
  if (source.kind === 'mod') return false
  const textures = path.includes('/textures/')
  const hash = fnv(`${source.id}|${path}`)
  if (/leaves/i.test(source.name)) return textures && /(leaves|grass)/.test(path)
  return textures ? hash % 3 === 0 : hash % 11 === 0
}

/** The winning source of a game element (simulatedEnvironments.ts filesOf); null when drawn by code. */
function gameWinner(key: string, codeDriven: boolean, sources: readonly AssetSource[]): string | null {
  const id = key.slice(key.indexOf(':') + 1).replace(/[@#].*$/, '')
  if (codeDriven || key.startsWith('entity/') || id.length === 0) return null
  const folder = key.startsWith('inventory/') ? 'item' : 'block'
  const paths = [`assets/minecraft/models/${folder}/${id}.json`, `assets/minecraft/textures/${folder}/${id}.png`]
  const rank = (sourceId: string): number => sources.findIndex((source) => source.id === sourceId)
  return paths
    .map((path) => sources.find((source) => source.id === GAME_SOURCE_ID || holds(source, path))?.id ?? GAME_SOURCE_ID)
    .reduce((best, sourceId) => (rank(sourceId) < rank(best) ? sourceId : best), GAME_SOURCE_ID)
}

const namespaceOf = (id: string): string => {
  const colon = id.indexOf(':')
  return colon < 0 ? 'minecraft' : id.slice(0, colon)
}

const titleOf = (path: string): string =>
  path
    .split(/[_/]+/)
    .filter((word) => word.length > 0)
    .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
    .join(' ')

/** The spec of an element a demonstration mod registers, so that it gets a record like the game's. */
function modSpecOf(element: ModElement): SimSpec {
  const slash = element.key.indexOf('/')
  const render = element.key.slice(0, slash) as SimSpec['render']
  const id = element.key.slice(slash + 1)
  const name = titleOf(id.slice(id.indexOf(':') + 1))
  return {
    key: element.key,
    render,
    id,
    variant: null,
    variantProps: null,
    type: render === 'inventory' ? 'item' : render === 'blockstate' ? 'block' : 'entity',
    category: render === 'inventory' ? 'items' : render === 'blockstate' ? 'blockstates' : 'entities',
    en: name,
    fr: name,
    tabs: [],
    since: 0,
    until: null,
    back: null,
    entityGroup: render === 'entity' ? 'golem' : null,
    spawnable: true,
    maxStack: 64,
    codeDriven: element.origin === 'generated' || element.origin === 'registered',
    legacy: null,
    flattensTo: null,
    baby: false,
    fish: null,
    order: null,
  }
}

const REASONS: Partial<Record<ElementOrigin, string>> = {
  generated: 'Drawn by the game code: the resource graph names no file for this image.',
  environment: 'Its image uses a file a resource pack of the environment holds.',
}

const views = new WeakMap<SimIndex, Map<string, ExplorerView>>()

/** The explorer's view of a collection's index (built once per index and environment). */
export function explorerViewOf(collection: SimCollection, index: SimIndex): ExplorerView {
  const packs = renderedPacksOf(collection)
  const rendered = renderedModsOf(collection)
  const cacheKey = [
    collection.minecraftVersion,
    packs.map((ref) => ref.sha256).join(','),
    rendered.map((ref) => ref.sha256).join(','),
    (collection.profile.mods ?? []).map((ref) => ref.sha256).join(','),
  ].join('|')
  let byKey = views.get(index)
  if (byKey === undefined) {
    byKey = new Map()
    views.set(index, byKey)
  }
  let view = byKey.get(cacheKey)
  if (view === undefined) {
    view = buildView(collection, index)
    byKey.set(cacheKey, view)
  }
  return view
}

function buildView(collection: SimCollection, index: SimIndex): ExplorerView {
  const version = collection.minecraftVersion
  const sources = sourcesOfCollection(collection)
  const ranked = sources.length === 0 ? [{ id: GAME_SOURCE_ID, kind: 'game', name: version, sha256: null }] : sources
  const sourceById = new Map(sources.map((source) => [source.id, source]))
  const firstPack = sources.find((source) => source.kind === 'resource-pack')?.id ?? null
  const renderedRecords = renderedModsOf(collection).flatMap((ref) => {
    const record = KNOWN_MODS.get(ref.sha256)
    return record === undefined ? [] : [record]
  })
  const allRefs = new Map<string, string>()
  for (const ref of [...(collection.profile.mods ?? []), ...renderedModsOf(collection)])
    allRefs.set(ref.sha256, ref.name)

  /** The owner of a namespace (D-226): by the mods' ids, then their asset namespaces, then by SHA-256. */
  const owners = new Map<string, ModRecord | null>()
  const ownerOf = (namespace: string): ModRecord | null => {
    if (namespace === 'minecraft') return null
    let owner = owners.get(namespace)
    if (owner === undefined) {
      const candidates = [...allRefs.keys()].sort().flatMap((sha256) => {
        const record = KNOWN_MODS.get(sha256)
        return record === undefined ? [] : [record]
      })
      owner =
        candidates.find((record) => idsOf(record).includes(namespace)) ??
        candidates.find((record) => record.assetNamespaces.includes(namespace)) ??
        null
      owners.set(namespace, owner)
    }
    return owner
  }

  const provenance = new Map<string, SimProvenance>()
  const describe = (
    record: AssetRecord,
    winner: string | null,
    origin: ElementOrigin,
    reason: string | null,
  ): SimProvenance => {
    const namespace = namespaceOf(record.id)
    const owner = ownerOf(namespace)
    const source = winner === null ? null : (sourceById.get(winner) ?? null)
    const kind: ExplorerSourceKind =
      winner === null
        ? 'code'
        : winner === GAME_SOURCE_ID
          ? 'game'
          : ((ranked.find((item) => item.id === winner)?.kind as ExplorerSourceKind | undefined) ?? 'game')
    return {
      namespace,
      sourceKind: kind,
      source,
      sourceId: source?.id ?? null,
      winnerMod: source !== null && source.kind === 'mod' ? source.sha256 : null,
      mod: owner === null ? null : { sha256: owner.sha256, name: owner.name, modId: modIdOf(owner) },
      pack:
        source !== null && source.kind === 'resource-pack' && source.sha256 !== null
          ? { sha256: source.sha256, name: source.name }
          : null,
      origin,
      originReason: reason,
    }
  }

  for (const record of index.records) {
    const codeDriven = index.specs.get(record.key)?.codeDriven ?? false
    const winner = gameWinner(record.key, codeDriven, ranked)
    const origin: ElementOrigin = winner === null ? 'generated' : winner === GAME_SOURCE_ID ? 'in-files' : 'environment'
    provenance.set(record.key, describe(record, winner, origin, REASONS[origin] ?? null))
  }

  const specs = new Map(index.specs)
  const added: AssetRecord[] = []
  for (const mod of renderedRecords) {
    const elements = MOD_ELEMENTS[modIdOf(mod)] ?? []
    const modSource = modSourceId(mod.sha256)
    for (const element of elements) {
      if (element.origin === 'not-renderable' || index.byKey.has(element.key)) continue
      const spec = modSpecOf(element)
      const record = recordOf(spec, collection.profile, {
        renderedWith: version,
        verifiedWith: version,
        addedIn: version,
        updatedIn: null,
        removedIn: null,
      })
      specs.set(spec.key, spec)
      added.push(record)
      const winner =
        element.origin === 'environment'
          ? (firstPack ?? modSource)
          : element.origin === 'in-files'
            ? sourceById.has(modSource)
              ? modSource
              : GAME_SOURCE_ID
            : null
      provenance.set(
        record.key,
        describe(record, winner, element.origin, element.reason ?? REASONS[element.origin] ?? null),
      )
    }
  }
  const merged = added.length === 0 ? index : makeIndex([...index.records, ...added], specs, index.archived)
  const mods = [...allRefs]
    .map(([sha256, name]) => ({ sha256, name }))
    .sort((a, b) => a.name.localeCompare(b.name) || (a.sha256 < b.sha256 ? -1 : 1))
  return { index: merged, provenance, sources, mods }
}
