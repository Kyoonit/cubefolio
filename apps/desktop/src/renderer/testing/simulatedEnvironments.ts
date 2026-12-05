// Collection environments in the simulated engine (wave U6A, development pages only): the packs kept,
// their import (`pack-import`), and the views of `environment.*`. Synthetic data only: the pack
// formats of the 26.x versions are invented (the others follow D-212's table), the files and their
// providers are drawn from the element's key, and no pack is ever read. The rules mirror the engine's
// (D-212 to D-218) closely enough to show every state of the Environment screen without a game.
// Wave U6B: the Fabric mods kept (simulatedMods.ts), their import (`mod-import`), their checks, the
// classes of the elements (D-226) and the text of "Copy diagnostics" (D-227).
// Wave U6C: NeoForge mods too (D-228 to D-234): the collection's loader (`profile.modLoader`, written only
// with NeoForge mods), one loader per collection (a list of both is refused `wrong-loader`), and every
// NeoForge mod a layer of the resources (NeoForge always loads the mods' assets, D-234).
import {
  type AssetSource,
  type AssetSourcesView,
  comparePackFormats,
  type ElementOrigin,
  type ElementOriginCounts,
  type EnvironmentElements,
  type EnvironmentOverrides,
  type EnvironmentView,
  collectionFolderName,
  collectionModLoader,
  GAME_SOURCE_ID,
  MAX_RESOURCE_PACKS,
  MOD_RESOURCE_LOADER_IDS,
  modIdOf,
  type ModImport,
  type ModRecord,
  type ModRef,
  modSourceId,
  modVersionOf,
  type PackCompatibility,
  type PackFormat,
  type PackFormatRange,
  packFormatInRange,
  type PackLimit,
  type PackMetadata,
  packSourceId,
  type ResourcePackRecord,
  type ResourcePackRef,
  sortModRefs,
} from '@mas/contracts'
import { type IpcCommandName, type IpcPayload, type IpcResult } from '@mas/contracts/ipc'
import { PRODUCT } from '../../shared/product.ts'
import { fakeSha256, fnv } from './simulatedCatalog.ts'
import { SimError } from './simulatedErrors.ts'
import { makeIndex } from './simulatedIndex.ts'
import {
  CHOSEN_MODS,
  COPPER_GOLEMS,
  DEMO_MODS,
  GLOW_LIB,
  importOf,
  listLoaderOf,
  MOD_ELEMENTS,
  modChecksOf,
  modRefOf,
  modSupportOf,
  neoforgeFamilyOf,
} from './simulatedMods.ts'
import { progressSteps, type OperationSpec } from './simulatedWorkflows.ts'
import {
  catalogEntryOf,
  DATA_DIR,
  force,
  indexOf,
  installOf,
  isoSecond,
  join,
  lazy,
  libraryDirOf,
  type SimCollection,
  type SimLibrary,
  type SimWorld,
} from './simulatedWorld.ts'

// ---------------------------------------------------------------------------------------------
// The packs of the demonstration

const format = (major: number, minor = 0): PackFormat => ({ major, minor })
const range = (min: PackFormat, max: PackFormat): PackFormatRange => ({ min, max })
/** A Maven range as core's diagnostics show it (neoforgeChecks `shownRange`): `''` matches none, blank any. */
const shownRange = (spec: string) => (spec === '' ? '""' : spec.trim() === '' ? '*' : spec)

const metadata = (patch: Partial<PackMetadata>): PackMetadata => ({
  description: '',
  packFormat: null,
  supportedFormats: null,
  formatRange: null,
  overlays: [],
  filter: [],
  ...patch,
})

function demoPack(
  name: string,
  origin: ResourcePackRecord['origin'],
  importedAt: string,
  bytes: number,
  files: number,
  meta: PackMetadata,
): ResourcePackRecord {
  return {
    format: 'mas.resource-pack',
    formatVersion: '1.0',
    sha256: fakeSha256(`pack|${name}`),
    name,
    origin,
    importedAt,
    bytes,
    files,
    metadata: meta,
  }
}

/** Compatible with 1.21.9 to 26.4 (a range, D-212), with an overlay for 26.x. */
export const CRISP = demoPack(
  'Crisp Edges 32x',
  'zip',
  '2026-11-20T09:30:00Z',
  18_432_120,
  1284,
  metadata({
    description: 'Sharper edges for blocks and items, 32 pixels per side.',
    formatRange: range(format(69), format(87)),
    overlays: [{ directory: 'crisp_26', formats: null, formatRange: range(format(78), format(87)) }],
  }),
)

/** Made for 1.20.5 to 1.21.3 (supported_formats): partial with 26.x, loaded once accepted. */
export const PASTEL = demoPack(
  'Pastel Leaves',
  'zip',
  '2026-11-18T17:12:00Z',
  2_204_811,
  96,
  metadata({
    description: 'Soft pastel colours for every kind of leaves and grass.',
    packFormat: 34,
    supportedFormats: range(format(32), format(42)),
    filter: [{ namespace: 'minecraft', path: 'textures/block/.*_leaves\\.png' }],
  }),
)

/** Declares no pack format: incompatible with every version (an OptiFine pack). */
export const NIGHT_SKY = demoPack(
  'Night Sky Overlay',
  'zip',
  '2026-11-22T21:04:00Z',
  7_810_004,
  312,
  metadata({ description: 'Emissive ores and connected glass. Needs OptiFine.' }),
)

/** Format 1, a folder zipped by Cubefolio: for 1.6.1 to 1.8.9. */
export const OLD_GLASS = demoPack(
  'Old Glass Classic',
  'folder',
  '2026-11-10T08:00:00Z',
  402_113,
  41,
  metadata({ description: 'Clear glass as it was in 1.6.', packFormat: 1 }),
)

/** A long name, for the wrapping of the rows. */
export const LONG_PACK = demoPack(
  'Faithful textures remastered with a rather long name to check that rows wrap 32x 1.4.2',
  'zip',
  '2026-11-24T11:00:00Z',
  31_009_412,
  2210,
  metadata({
    description:
      'Textures drawn again at twice the size of the originals, for every block, item and entity of recent versions, with connected glass for those who use OptiFine.',
    packFormat: 75,
    formatRange: range(format(75), format(87)),
  }),
)

export const DEMO_PACKS: readonly ResourcePackRecord[] = [CRISP, PASTEL, NIGHT_SKY, OLD_GLASS, LONG_PACK]

export const refOf = (record: ResourcePackRecord, allowIncompatible = false): ResourcePackRef => ({
  sha256: record.sha256,
  name: record.name,
  allowIncompatible,
})

/** The system picker of the simulation: a ZIP that imports, a folder refused (no pack.mcmeta). */
export const CHOSEN_PACK = {
  zip: 'D:\\Demo\\Resource packs\\Soft Light 1.4.zip',
  folder: 'D:\\Demo\\Resource packs\\Work in progress',
} as const

const SOFT_LIGHT = demoPack(
  'Soft Light 1.4',
  'zip',
  '2026-12-05T10:00:00Z',
  5_120_330,
  204,
  metadata({ description: 'Softer light on every block.', formatRange: range(format(69), format(84)) }),
)

// ---------------------------------------------------------------------------------------------
// Pack formats of a version (D-212): the table before 1.14, the client jar from 1.14

const parts = (version: string): number[] | null => {
  const match = /^1\.(\d+)(?:\.(\d+))?$/.exec(version)
  return match === null ? null : [Number(match[1]), Number(match[2] ?? 0)]
}

/** Majors of 1.14 to 1.21.11 (from the client jars); 26.x invented for the simulation. */
function jarFormat(version: string): PackFormat | null {
  const year = /^26\.(\d+)/.exec(version)
  if (year !== null) return format(75 + 3 * Number(year[1]))
  const known = parts(version)
  if (known === null) return null
  const [minor = 0, patch = 0] = known
  if (minor <= 15) return format(minor <= 14 ? 4 : 5)
  if (minor === 16) return format(patch <= 1 ? 5 : 6)
  if (minor === 17) return format(7)
  if (minor === 18) return format(8)
  if (minor === 19) return format(patch <= 2 ? 9 : patch === 3 ? 12 : 13)
  if (minor === 20) return format(patch <= 1 ? 15 : patch === 2 ? 18 : patch <= 4 ? 22 : 32)
  if (minor === 21) {
    const majors = [34, 34, 42, 42, 46, 55, 63, 64, 64, 69, 69, 75]
    return format(majors[patch] ?? 75)
  }
  return null
}

interface VersionPacks {
  readonly format: PackFormat | null
  readonly limit: PackLimit | null
}

export function versionPacks(world: SimWorld, version: string): VersionPacks {
  const known = parts(version)
  if (known !== null) {
    const [minor = 0] = known
    if (minor < 6) return { format: null, limit: 'texture-packs' }
    if (minor === 6) return { format: format(1), limit: 'one-pack' }
    if (minor <= 8) return { format: format(1), limit: null }
    if (minor <= 10) return { format: format(2), limit: null }
    if (minor <= 12) return { format: format(3), limit: null }
    if (minor === 13) return { format: format(4), limit: null }
  }
  // From 1.14 the format is read from the client jar: unknown while the version is not installed.
  return { format: installOf(world, version) === 'absent' ? null : jarFormat(version), limit: null }
}

/** What the pack declares that a version of this format reads (D-212): min/max from 69.0, then supported_formats, then pack_format. */
function declared(meta: PackMetadata, versionFormat: PackFormat): PackFormatRange | null {
  const single = meta.packFormat === null ? null : range(format(meta.packFormat), format(meta.packFormat))
  if (versionFormat.major >= 65) return meta.formatRange ?? meta.supportedFormats ?? single
  if (versionFormat.major >= 18) return meta.supportedFormats ?? single
  return single
}

export function compatibilityOf(meta: PackMetadata, packs: VersionPacks): PackCompatibility | null {
  if (packs.limit === 'texture-packs') {
    return { verdict: 'incompatible', reason: 'texture-packs', versionFormat: null, packFormats: null }
  }
  const versionFormat = packs.format
  if (versionFormat === null) return null
  const packFormats = declared(meta, versionFormat)
  if (packFormats === null) return { verdict: 'incompatible', reason: 'no-format', versionFormat, packFormats }
  const single = comparePackFormats(packFormats.min, packFormats.max) === 0
  if (packFormatInRange(versionFormat, packFormats)) {
    return { verdict: 'compatible', reason: single ? 'same-format' : 'declared-range', versionFormat, packFormats }
  }
  const older = comparePackFormats(packFormats.max, versionFormat) < 0
  return { verdict: 'partial', reason: older ? 'older-format' : 'newer-format', versionFormat, packFormats }
}

// ---------------------------------------------------------------------------------------------
// Sources and files of the integrated images

const GAME = (version: string): AssetSource => ({
  id: GAME_SOURCE_ID,
  kind: 'game',
  name: `Minecraft ${version}`,
  sha256: null,
})

/** Highest priority first: the packs, then the mods, then the game (docs/ASSET_FORMAT.md, B.1). */
function sourcesOf(
  refs: readonly ResourcePackRef[],
  version: string,
  mods: readonly AssetSource[] = [],
): AssetSource[] {
  return [
    ...refs.map((ref) => ({ id: packSourceId(ref.sha256), kind: 'resource-pack', name: ref.name, sha256: ref.sha256 })),
    ...mods,
    GAME(version),
  ]
}

/** The packs the integrated images were drawn with: the profile's, unless the scenario says otherwise. */
const renderedPacksOf = (collection: SimCollection): readonly ResourcePackRef[] =>
  collection.renderedPacks ?? collection.profile.resourcePacks

/** The mods the integrated images were drawn with (wave U6B): the profile's, unless a change came since. */
const renderedModsOf = (collection: SimCollection): readonly ModRef[] =>
  collection.renderedMods ?? collection.profile.mods ?? []

const sameModSet = (a: readonly ModRef[], b: readonly ModRef[]): boolean =>
  a.length === b.length && sortModRefs(a).every((ref, index) => ref.sha256 === sortModRefs(b)[index]?.sha256)

/**
 * The ids a mod gives the game: its own, those it provides, its nested mods'; for a NeoForge mod (wave
 * U6C), its `[[mods]]` entries and those of its Jar-in-Jar mods.
 */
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

/**
 * The namespaces whose elements are a mod's (EnvironmentView.mods[].namespaces): its asset folders and
 * the namespaces of the elements it registers, never an id or a `provides` that holds none (U6B review R).
 */
const namespacesOf = (record: ModRecord): string[] =>
  [
    ...new Set([
      ...record.assetNamespaces,
      ...(MOD_ELEMENTS[modIdOf(record)] ?? []).map((element) => namespaceOfKey(element.key)),
    ]),
  ].sort()

interface ElementFiles {
  readonly files: { readonly path: string; readonly providers: readonly string[] }[]
  readonly winner: string | null
}

/** A simulated PNG weight in bytes, stable per collection and element (the simulator keeps no files). */
const imageWeight = (collectionId: string, key: string): number => 180 + (fnv(`${collectionId}|${key}|bytes`) % 9000)

/**
 * The files an element's image depends on and who holds each, top first. Entity portraits and
 * elements drawn by code name no file (no known winner, D-218).
 */
function filesOf(key: string, codeDriven: boolean, sources: readonly AssetSource[]): ElementFiles {
  const id = key.slice(key.indexOf(':') + 1).replace(/[@#].*$/, '')
  if (codeDriven || key.startsWith('entity/') || id.length === 0) return { files: [], winner: null }
  const folder = key.startsWith('inventory/') ? 'item' : 'block'
  const paths = [`assets/minecraft/models/${folder}/${id}.json`, `assets/minecraft/textures/${folder}/${id}.png`]
  const files = paths.map((path) => ({
    path,
    providers: sources
      .filter((source) => source.id === GAME_SOURCE_ID || holds(source, path))
      .map((source) => source.id),
  }))
  const rank = (id: string): number => sources.findIndex((source) => source.id === id)
  const winners = files.map((file) => file.providers[0] ?? GAME_SOURCE_ID)
  const winner = winners.reduce((best, id) => (rank(id) < rank(best) ? id : best), GAME_SOURCE_ID)
  return { files, winner }
}

/** Whether a pack holds a file: leaves and grass for a pack named after them, a share of the textures for the others. */
function holds(source: AssetSource, path: string): boolean {
  // The demonstration's mods hold files of their own namespaces only, never the game's.
  if (source.kind === 'mod') return false
  const textures = path.includes('/textures/')
  const hash = fnv(`${source.id}|${path}`)
  if (/leaves/i.test(source.name)) return textures && /(leaves|grass)/.test(path)
  return textures ? hash % 3 === 0 : hash % 11 === 0
}

/** The image of an element a pack wins is not the vanilla one: its colour comes from the pack. */
function packSalt(record: { readonly sha256: string }, winner: string): string {
  return fakeSha256(`${record.sha256}|${winner}`)
}

/**
 * A collection drawn with packs: the index of the same chain, the images the packs win salted so
 * that they differ from a vanilla collection of the same version.
 */
export function withPackImages(collection: SimCollection): void {
  const base = collection.index
  if (base === null) return
  collection.index = lazy(() => {
    const index = force(base)
    const sources = sourcesOf(renderedPacksOf(collection), collection.minecraftVersion)
    const records = index.records.map((record) => {
      const { winner } = filesOf(record.key, index.specs.get(record.key)?.codeDriven ?? false, sources)
      if (winner === null || winner === GAME_SOURCE_ID) return record
      const sha256 = packSalt(record, winner)
      return { ...record, sha256, pixelHash: `sha256:${fakeSha256(`pixels|${sha256}`)}` }
    })
    return makeIndex(records, index.specs, index.archived)
  })
}

/** Wave U6C: the id of the NeoForge collection of the populated world. */
export const NEOFORGE_DEMO_COLLECTION = 'golems-1.21.11'

/**
 * Wave U6C (D-231): in a library that holds the empty collection `icons-26.3`, a NeoForge collection of
 * 1.21.11 (a version that offers both loaders, D-228) with two accepted NeoForge mods and no image yet:
 * collection.json 1.3, `modLoader` neoforge. Built from that collection (same profile, no generation), so
 * the scenario files stay as they are.
 */
export function addNeoForgeDemo(world: SimWorld): void {
  const library = world.folders.get(libraryDirOf(world))
  const template = library?.collections.find((item) => item.id === 'icons-26.3')
  if (library === undefined || library === null || template === undefined || template.revision !== 0) return
  if (library.collections.some((item) => item.id === NEOFORGE_DEMO_COLLECTION)) return
  const createdAt = '2026-12-04T10:00:00Z'
  const name = 'Golems 1.21.11'
  library.collections.splice(library.collections.indexOf(template) + 1, 0, {
    ...template,
    id: NEOFORGE_DEMO_COLLECTION,
    name,
    minecraftVersion: '1.21.11',
    createdAt,
    profile: {
      ...template.profile,
      resourcePacks: [],
      mods: sortModRefs([modRefOf(GLOW_LIB), modRefOf(COPPER_GOLEMS)]),
      modLoader: 'neoforge',
    },
    missing: new Set(),
    reports: [],
    history: [
      {
        at: createdAt,
        operation: 'create',
        revision: 0,
        minecraftVersion: '1.21.11',
        report: null,
        summary: `Created the custom collection "${NEOFORGE_DEMO_COLLECTION}".`,
      },
    ],
    folder: collectionFolderName(name),
  })
}

// ---------------------------------------------------------------------------------------------
// The commands

export interface EnvironmentsContext {
  readonly world: SimWorld
  now(): Date
  library(): SimLibrary
  find(id: string): SimCollection
  /** The collection opened, or not-found, invalid-manifest. */
  open(id: string): SimCollection
  busyOn(id: string): boolean
  history(
    collection: SimCollection,
    operation: 'environment',
    summary: string,
    report: null,
    coded: { readonly code: 'environment'; readonly params: Record<string, number> },
  ): void
  changed(ids: string[]): void
  start(spec: OperationSpec): { operationId: string }
}

export type EnvironmentCommand =
  | Extract<IpcCommandName, `environment.${string}` | `packs.${string}` | `mods.${string}`>
  | 'dialog.choosePack'
  | 'dialog.chooseMods'
type Handler<C extends IpcCommandName> = (payload: IpcPayload<C>) => IpcResult<C>
export type EnvironmentHandlers = { readonly [C in EnvironmentCommand]: Handler<C> }

/** Packs kept in both lists whose order against the others changed: those outside a longest common order. */
function movedCount(before: readonly ResourcePackRef[], after: readonly ResourcePackRef[]): number {
  const position = new Map(before.map((ref, index) => [ref.sha256, index]))
  const sequence = after.flatMap((ref) => {
    const index = position.get(ref.sha256)
    return index === undefined ? [] : [index]
  })
  const tails: number[] = []
  for (const value of sequence) {
    const at = tails.findIndex((tail) => tail >= value)
    if (at === -1) tails.push(value)
    else tails[at] = value
  }
  return sequence.length - tails.length
}

/** One element of the last generation with its class (D-226), before the filters. */
type ElementItem = EnvironmentElements['items'][number]

const namespaceOfKey = (key: string): string => key.slice(key.indexOf('/') + 1, key.indexOf(':'))

function countOrigins(items: readonly ElementItem[]): ElementOriginCounts {
  const counts: Partial<Record<ElementOrigin, number>> = {}
  for (const item of items) counts[item.origin] = (counts[item.origin] ?? 0) + 1
  return counts
}

export function createSimulatedEnvironments(context: EnvironmentsContext): {
  readonly handlers: EnvironmentHandlers
  /** An integration ended: its images are drawn with the packs and mods of the profile. */
  integrated(collectionId: string): void
  /** The game's logs folder of a collection's instance (`environment-logs`); null before its first launch. */
  logFolder(collectionId: string): string | null
} {
  const { world } = context
  /** <data>/environments/packs/, newest import first. */
  const packs = new Map<string, ResourcePackRecord>(DEMO_PACKS.map((record) => [record.sha256, record]))
  const kept = (): ResourcePackRecord[] => [...packs.values()].sort((a, b) => b.importedAt.localeCompare(a.importedAt))
  /** <data>/environments/mods/ (wave U6B), newest import first. */
  const mods = new Map<string, ModRecord>(DEMO_MODS.map((record) => [record.sha256, record]))
  const keptMods = (): ModRecord[] => [...mods.values()].sort((a, b) => b.importedAt.localeCompare(a.importedAt))

  /**
   * The mod sources of the integrated images: every mod, once a resource loader is among them (D-224);
   * NeoForge mods always (NeoForge loads the mods' assets itself, D-234).
   */
  function modSourcesOf(refs: readonly ModRef[]): AssetSource[] {
    const records = refs.flatMap((ref) => {
      const record = mods.get(ref.sha256)
      return record === undefined ? [] : [record]
    })
    const loads = records.some(
      (record) =>
        record.loader === 'neoforge' ||
        idsOf(record).some((id) => (MOD_RESOURCE_LOADER_IDS as readonly string[]).includes(id)),
    )
    if (!loads) return []
    return sortModRefs(refs).map((ref) => ({
      id: modSourceId(ref.sha256),
      kind: 'mod',
      name: ref.name,
      sha256: ref.sha256,
    }))
  }

  /** The instance of an environment: its id follows the packs and the mods (D-215). */
  function instanceIdOf(collection: SimCollection): string {
    const version = collection.minecraftVersion
    // A NeoForge collection launches the version's NeoForge agent (D-228, D-233).
    const family =
      collection.profile.modLoader === 'neoforge'
        ? neoforgeFamilyOf(version)
        : (catalogEntryOf(version)?.family ?? 'unknown')
    const parts = [
      ...collection.profile.resourcePacks.map((ref) => ref.sha256),
      ...sortModRefs(collection.profile.mods ?? []).map((ref) => `mod:${ref.sha256}`),
    ]
    const environment = parts.length === 0 ? '' : `__env-${fakeSha256(parts.join('|')).slice(0, 12)}`
    return `${version}__${family}${environment}`
  }

  const logFolderOf = (collection: SimCollection): string | null =>
    collection.revision === 0 ? null : join(DATA_DIR, 'instances', instanceIdOf(collection), 'logs')

  function lockOf(collection: SimCollection): EnvironmentView['locked'] {
    if (collection.frozen) return 'frozen'
    if (collection.staged !== null) return 'staged'
    return context.busyOn(collection.id) ? 'busy' : null
  }

  function conflictsOf(collection: SimCollection, sources: readonly AssetSource[]): EnvironmentView['conflicts'] {
    const index = indexOf(collection)
    if (index === null) return null
    const counts = new Map(sources.map((source) => [source.id, { wins: 0, files: new Set<string>(), overrides: 0 }]))
    for (const record of index.records) {
      const { files, winner } = filesOf(record.key, index.specs.get(record.key)?.codeDriven ?? false, sources)
      if (winner !== null) {
        const entry = counts.get(winner)
        if (entry !== undefined) entry.wins += 1
      }
      const holders = new Set(files.flatMap((file) => file.providers))
      for (const file of files) for (const id of file.providers) counts.get(id)?.files.add(file.path)
      for (const id of holders) {
        const entry = counts.get(id)
        if (entry !== undefined && id !== GAME_SOURCE_ID) entry.overrides += 1
      }
    }
    return sources.map((source) => {
      const entry = counts.get(source.id)
      return {
        source: source.id,
        wins: entry?.wins ?? 0,
        files: entry?.files.size ?? 0,
        overrides: entry?.overrides ?? 0,
      }
    })
  }

  /** The sources of the integrated images; null before the first integration or for the game alone. */
  function renderedWithOf(collection: SimCollection): AssetSource[] | null {
    if (collection.revision === 0) return null
    const rendered = renderedPacksOf(collection)
    const modSources = modSourcesOf(renderedModsOf(collection))
    return rendered.length === 0 && modSources.length === 0
      ? null
      : sourcesOf(rendered, collection.minecraftVersion, modSources)
  }

  /** A mod's elements in the last integrated images, by class; null before they include it. */
  function modElementCounts(collection: SimCollection, record: ModRecord | null): ElementOriginCounts | null {
    if (record === null || collection.revision === 0 || indexOf(collection) === null) return null
    if (!renderedModsOf(collection).some((ref) => ref.sha256 === record.sha256)) return null
    return countOrigins(elementsOf(collection).filter((item) => item.mod === record.sha256))
  }

  function modsViewOf(
    collection: SimCollection,
  ): Pick<EnvironmentView, 'modSupport' | 'mods' | 'availableMods' | 'modChecks'> {
    const version = collection.minecraftVersion
    // Wave U6C: what `supported`, `family` and `loader` describe is the collection's loader (D-231).
    const modSupport = modSupportOf(world, version, collectionModLoader(collection.profile))
    const refs = collection.profile.mods ?? []
    const used = new Set(refs.map((ref) => ref.sha256))
    const idOf = (item: { ref: ModRef; record: ModRecord | null }): string =>
      item.record === null ? item.ref.name : modIdOf(item.record)
    return {
      modSupport,
      mods: refs
        .map((ref) => {
          const record = mods.get(ref.sha256) ?? null
          return {
            ref,
            record,
            namespaces: record === null ? [] : namespacesOf(record),
            elements: modElementCounts(collection, record),
          }
        })
        .sort((a, b) => idOf(a).localeCompare(idOf(b))),
      availableMods: keptMods().filter((record) => !used.has(record.sha256)),
      modChecks: modChecksOf(modSupport, version, refs, mods),
    }
  }

  function viewOf(collection: SimCollection): EnvironmentView {
    const version = collection.minecraftVersion
    const support = versionPacks(world, version)
    const used = new Set(collection.profile.resourcePacks.map((ref) => ref.sha256))
    const rendered = collection.revision === 0 ? [] : renderedPacksOf(collection)
    const renderedWith = renderedWithOf(collection)
    const current = collection.profile.resourcePacks
    const modsChanged =
      collection.revision > 0 && !sameModSet(renderedModsOf(collection), collection.profile.mods ?? [])
    const modBytes = (collection.profile.mods ?? []).reduce(
      (total, ref) => total + (mods.get(ref.sha256)?.bytes ?? 0),
      0,
    )
    return {
      collectionId: collection.id,
      name: collection.name,
      kind: collection.kind,
      minecraftVersion: version,
      revision: collection.revision,
      versionFormat: support.format,
      packLimit: support.limit,
      packs: current.map((ref) => {
        const record = packs.get(ref.sha256) ?? null
        return { ref, record, compatibility: record === null ? null : compatibilityOf(record.metadata, support) }
      }),
      available: kept()
        .filter((record) => !used.has(record.sha256))
        .map((record) => ({ record, compatibility: compatibilityOf(record.metadata, support) })),
      locked: lockOf(collection),
      renderedWith,
      changedSinceRender:
        modsChanged ||
        (collection.revision > 0 &&
          rendered.map((ref) => ref.sha256).join('|') !== current.map((ref) => ref.sha256).join('|')),
      rendering: { render: collection.profile.render, sizes: collection.profile.sizes ?? null },
      instance:
        collection.revision === 0
          ? null
          : {
              id: instanceIdOf(collection),
              bytes:
                418_204_330 + modBytes + current.reduce((total, ref) => total + (packs.get(ref.sha256)?.bytes ?? 0), 0),
            },
      conflicts: renderedWith === null ? null : conflictsOf(collection, renderedWith),
      ...modsViewOf(collection),
    }
  }

  /**
   * The elements of the last generation with their class (D-226), sorted by key: the game's from the
   * index (drawn by code: generated; a pack wins a file: environment; else in the files), then the
   * demonstration mods' (MOD_ELEMENTS) for each mod the images were drawn with.
   */
  function elementsOf(collection: SimCollection): ElementItem[] {
    const index = indexOf(collection)
    if (index === null || collection.revision === 0) return []
    const sources = renderedWithOf(collection) ?? sourcesOf([], collection.minecraftVersion)
    const game: ElementItem[] = index.records.flatMap((record) => {
      if (record.status !== 'active') return []
      const codeDriven = index.specs.get(record.key)?.codeDriven ?? false
      const { winner } = filesOf(record.key, codeDriven, sources)
      const origin: ElementOrigin =
        winner === null ? 'generated' : winner === GAME_SOURCE_ID ? 'in-files' : 'environment'
      return [
        {
          key: record.key,
          namespace: namespaceOfKey(record.key),
          mod: null,
          origin,
          failureCode: null,
          reason:
            origin === 'generated'
              ? 'Drawn by the game code: the resource graph names no file for this image.'
              : origin === 'environment'
                ? 'Its image uses a file a resource pack of the environment holds.'
                : null,
          winner,
          path: record.path,
        },
      ]
    })
    const firstPack = sources.find((source) => source.kind === 'resource-pack')?.id ?? null
    const own: ElementItem[] = renderedModsOf(collection).flatMap((ref) => {
      const record = mods.get(ref.sha256)
      const elements = record === undefined ? undefined : MOD_ELEMENTS[modIdOf(record)]
      if (record === undefined || elements === undefined) return []
      const modSource = modSourceId(record.sha256)
      return elements.map((element) => {
        const id = element.key.slice(element.key.indexOf(':') + 1)
        const winner =
          element.origin === 'environment' ? (firstPack ?? modSource) : element.origin === 'in-files' ? modSource : null
        return {
          key: element.key,
          namespace: namespaceOfKey(element.key),
          mod: record.sha256,
          origin: element.origin,
          failureCode: element.failureCode ?? null,
          reason:
            element.reason ??
            (element.origin === 'environment'
              ? 'Its image uses a file a resource pack of the environment holds.'
              : null),
          winner,
          path: element.origin === 'not-renderable' ? null : `mods/${namespaceOfKey(element.key)}/${id}.png`,
        }
      })
    })
    return [...game, ...own].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  }

  /** The plain text of "Copy diagnostics" (D-227): no user name, paths under `<data>` only. */
  function diagnosticsOf(collection: SimCollection): string {
    const view = viewOf(collection)
    const support = view.modSupport
    const lines = [
      `${PRODUCT.name} environment diagnostics`,
      `Collection: ${collection.name} (${collection.id}), revision ${String(collection.revision)}`,
      `Minecraft: ${collection.minecraftVersion} (agent family ${support.family ?? 'none'})`,
      `Loader: ${support.loader === null ? 'none' : `${support.loader.kind} ${support.loader.version}`}`,
      `Java: ${support.java === null ? 'not installed yet' : String(support.java)}`,
      `Instance: ${view.instance === null ? 'never launched' : `<data>\\instances\\${view.instance.id}`}`,
      '',
      `Resource packs (${String(view.packs.length)}, top first):`,
      ...view.packs.map((pack) => `  - ${pack.ref.name}  sha256 ${pack.ref.sha256}`),
      '',
      `Mods (${String(view.mods.length)}):`,
      ...view.mods.flatMap((mod) => {
        const record = mod.record
        if (record === null) return [`  - ${mod.ref.name}  sha256 ${mod.ref.sha256}  NO LONGER KEPT`]
        const depends =
          record.loader === 'fabric'
            ? Object.entries(record.fabric.depends).map(([id, predicates]) => `${id} ${predicates.join(' || ')}`)
            : record.neoforge.mods.flatMap((item) =>
                item.dependencies.map(
                  (dependency) =>
                    `${dependency.modId} ${shownRange(dependency.versionRange)} ${dependency.type} ${dependency.side}`,
                ),
              )
        return [
          `  - ${record.name} ${modVersionOf(record)} (${modIdOf(record)}, ${record.loader})  file ${record.fileName}`,
          `      sha256 ${record.sha256}, ${String(record.nested.length)} nested jars, accepted ${record.approvedAt ?? 'never'}`,
          `      depends: ${depends.length === 0 ? 'nothing' : depends.join('; ')}`,
        ]
      }),
      '',
      `Checks (${String(view.modChecks.checks.length)}):`,
      ...view.modChecks.checks.map(
        (check) =>
          `  ${check.level.toUpperCase()} ${check.code}${check.mod === null ? '' : ` ${check.mod.id}`}` +
          `${check.subject === null ? '' : ` -> ${check.subject}`}` +
          `${check.expected === null ? '' : ` expected ${check.expected}`}${check.found === null ? '' : ` found ${check.found}`}`,
      ),
      '',
      'Last lines of the game log:',
      ...(view.instance === null
        ? ['  (none: the game was never launched in this environment)']
        : [
            `  [10:40:02] [main/INFO]: Loading Minecraft ${collection.minecraftVersion} with ${support.modLoader === 'neoforge' ? 'NeoForge' : 'Fabric Loader'} ${support.loader?.version ?? '?'}`,
            `  [10:40:02] [main/INFO]: Loading ${String(view.mods.length + 3)} mods`,
            '  [10:40:09] [Render thread/INFO]: Reloading ResourceManager: vanilla, fabric',
            '  [10:40:31] [Render thread/INFO]: [mas-agent] hello sent, render revision 3',
          ]),
    ]
    return lines.join('\n')
  }

  /** Elements of the last generation whose files a pack holds. */
  function overridesOf(collection: SimCollection, source: string | null): EnvironmentOverrides['items'] {
    const index = indexOf(collection)
    const rendered = collection.revision === 0 ? [] : renderedPacksOf(collection)
    if (index === null || rendered.length === 0) return []
    const sources = sourcesOf(rendered, collection.minecraftVersion)
    return index.records.flatMap((record) => {
      if (record.status !== 'active') return []
      const { files, winner } = filesOf(record.key, index.specs.get(record.key)?.codeDriven ?? false, sources)
      const holders = sources
        .filter((item) => files.some((file) => file.providers.includes(item.id)))
        .map((item) => item.id)
      if (!holders.some((id) => id !== GAME_SOURCE_ID)) return []
      if (source !== null && !holders.includes(source)) return []
      return [{ key: record.key, path: record.path, winner, sources: holders }]
    })
  }

  function vanillaOf(collection: SimCollection, key: string, path: string | null): AssetSourcesView['vanilla'] {
    const other = context
      .library()
      .collections.find(
        (item) =>
          item.id !== collection.id &&
          item.problem === null &&
          item.revision > 0 &&
          item.minecraftVersion === collection.minecraftVersion &&
          item.profile.resourcePacks.length === 0,
      )
    const record = other === undefined ? undefined : indexOf(other)?.byKey.get(key)
    if (other === undefined || record === undefined) return null
    const own = indexOf(collection)?.byKey.get(key)
    // Not compared when either image is missing from LIBRARY/.
    const compared = path !== null && own !== undefined && !other.missing.has(key) && !collection.missing.has(key)
    const pixels = record.width * record.height
    const differentPixels = own?.sha256 === record.sha256 ? 0 : 1 + (fnv(`${key}|diff`) % Math.max(1, pixels / 3))
    return {
      collectionId: other.id,
      name: other.name,
      path: record.path,
      sha256: record.sha256,
      bytes: other.missing.has(key) ? null : imageWeight(other.id, key),
      differentPixels: compared ? Math.floor(differentPixels) : null,
      pixels: compared ? pixels : null,
    }
  }

  function refuse(collection: SimCollection, refs: readonly ResourcePackRef[]): void {
    const lock = lockOf(collection)
    if (lock === 'frozen')
      throw new SimError('frozen', `"${collection.name}" is frozen: its environment cannot change.`)
    if (lock === 'staged') {
      throw new SimError(
        'staging-not-empty',
        `Images of "${collection.name}" wait in the staging area: integrate or discard them first.`,
      )
    }
    // The engine refuses with core's LibraryError `locked` (workflows/environment.ts), not `busy`.
    if (lock === 'busy') {
      throw new SimError(
        'locked',
        `an operation works on the collection "${collection.id}": its packs can change once it ends`,
      )
    }
    if (refs.length === 0) return
    const version = collection.minecraftVersion
    const support = versionPacks(world, version)
    if (support.limit === 'texture-packs') {
      throw new SimError('texture-packs', `Minecraft ${version} uses texture packs, which Cubefolio does not load.`)
    }
    if (support.limit === 'one-pack' && refs.length > 1) {
      throw new SimError('too-many-packs', `Minecraft ${version} applies one resource pack at a time.`)
    }
    if (refs.length > MAX_RESOURCE_PACKS) throw new SimError('too-many-packs', `At most ${MAX_RESOURCE_PACKS} packs.`)
    if (support.format === null) {
      throw new SimError(
        'version-format-unknown',
        `The pack format of Minecraft ${version} is not known: install it first.`,
      )
    }
    for (const ref of refs) {
      const record = packs.get(ref.sha256)
      if (record === undefined) throw new SimError('pack-missing', `The pack "${ref.name}" is not kept.`, ref.sha256)
      const compatibility = compatibilityOf(record.metadata, support)
      if (compatibility?.verdict === 'incompatible') {
        throw new SimError('pack-incompatible', `"${ref.name}" cannot be used with Minecraft ${version}.`)
      }
      if (compatibility?.verdict === 'partial' && !ref.allowIncompatible) {
        throw new SimError('pack-not-accepted', `"${ref.name}" was made for another version: accept it first.`)
      }
    }
  }

  /**
   * What `environment.set` refuses in a list of mods (D-222): a version without the mods' loader, a mod no
   * longer kept, and (wave U6C, D-231) mods of both loaders: collection.json names one loader. The other
   * checks are errors at the launch only: the list is saved with them. Gives the list's loader.
   */
  function refuseMods(collection: SimCollection, refs: readonly ModRef[]): 'fabric' | 'neoforge' {
    const saved = collectionModLoader(collection.profile)
    if (refs.length === 0) return saved
    const version = collection.minecraftVersion
    const loaders = new Set(refs.flatMap((ref) => mods.get(ref.sha256)?.loader ?? []))
    if (loaders.size > 1) {
      throw new SimError('wrong-loader', 'The list holds Fabric mods and NeoForge mods: a collection takes one loader.')
    }
    const loader = listLoaderOf(refs, mods, saved)
    if (!modSupportOf(world, version, loader).supported) {
      const name = loader === 'neoforge' ? 'NeoForge' : 'Fabric Loader'
      throw new SimError(
        'mods-not-supported',
        `Minecraft ${version} has no agent that runs ${name}: it takes no such mod.`,
      )
    }
    for (const ref of refs) {
      if (!mods.has(ref.sha256)) throw new SimError('mod-missing', `The mod "${ref.name}" is not kept.`, ref.sha256)
    }
    return loader
  }

  function importMods(paths: readonly string[]): { operationId: string } {
    return context.start({
      kind: 'mod-import',
      collectionId: null,
      steps: progressSteps('importing', paths.length, 'files', Math.min(paths.length, 3)),
      changes: [],
      version: null,
      game: null,
      finish: (): ModImport => {
        const imported: ModImport['imported'] = []
        const refused: ModImport['refused'] = []
        for (const path of paths) {
          const outcome = importOf(path, isoSecond(context.now()))
          if (!('sha256' in outcome)) {
            refused.push(outcome)
            continue
          }
          const alreadyPresent = mods.has(outcome.sha256)
          if (!alreadyPresent) mods.set(outcome.sha256, outcome)
          imported.push({ mod: mods.get(outcome.sha256) ?? outcome, alreadyPresent })
        }
        return { imported, refused }
      },
    })
  }

  function importPack(path: string, origin: ResourcePackRecord['origin']): { operationId: string } {
    const name =
      path
        .replace(/[\\/]+$/, '')
        .split(/[\\/]/)
        .pop()
        ?.replace(/\.zip$/i, '') ?? path
    const bytes = origin === 'zip' && path === CHOSEN_PACK.zip ? SOFT_LIGHT.bytes : 1_048_576 + (fnv(path) % 4_000_000)
    return context.start({
      kind: 'pack-import',
      collectionId: null,
      steps: progressSteps('importing', bytes, 'bytes', 3),
      changes: [],
      version: null,
      game: null,
      finish: () => {
        // The refusals of the real pack store (core PackImportError codes, translated in errors.json),
        // the input named in the detail as the engine names it.
        if (name.length === 0) throw new SimError('not-found', `${path} does not exist`, `input: ${path}`)
        if (path === CHOSEN_PACK.folder) {
          throw new SimError(
            'no-pack-mcmeta',
            `${path} has no pack.mcmeta at its root: it is not a resource pack`,
            `input: ${path}`,
          )
        }
        const record =
          path === CHOSEN_PACK.zip
            ? SOFT_LIGHT
            : demoPack(name, origin, isoSecond(context.now()), bytes, 64, metadata({ packFormat: 34 }))
        const alreadyPresent = packs.has(record.sha256)
        if (!alreadyPresent) packs.set(record.sha256, record)
        return { pack: packs.get(record.sha256) ?? record, alreadyPresent }
      },
    })
  }

  const handlers: EnvironmentHandlers = {
    'dialog.choosePack': ({ origin }) => ({ path: CHOSEN_PACK[origin] }),
    'packs.list': () => ({ packs: kept() }),
    'packs.import': ({ path, origin }) => importPack(path, origin),
    'environment.get': ({ collectionId }) => viewOf(context.open(collectionId)),
    'environment.set': ({ collectionId, resourcePacks, mods: nextMods }) => {
      const collection = context.open(collectionId)
      refuse(collection, resourcePacks)
      const loader = nextMods === undefined ? collectionModLoader(collection.profile) : refuseMods(collection, nextMods)
      // The mods of the new list never accepted are accepted by this command (D-225): the window sends
      // it after a confirmation that gave the warning.
      let approved = 0
      for (const ref of nextMods ?? []) {
        const record = mods.get(ref.sha256)
        if (record === undefined || record.approvedAt !== null) continue
        mods.set(ref.sha256, { ...record, approvedAt: isoSecond(context.now()) })
        approved += 1
      }
      const before = collection.profile.resourcePacks
      const beforeMods = collection.profile.mods ?? []
      const samePacks =
        before.length === resourcePacks.length &&
        before.every(
          (ref, index) =>
            ref.sha256 === resourcePacks[index]?.sha256 &&
            ref.allowIncompatible === resourcePacks[index]?.allowIncompatible,
        )
      const sameMods = nextMods === undefined || sameModSet(beforeMods, nextMods)
      if (samePacks && sameMods) {
        if (approved > 0) context.changed([collection.id])
        return viewOf(collection)
      }
      // The integrated images keep the sources they were drawn with until the next integration.
      if (collection.revision > 0) {
        collection.renderedPacks ??= before
        collection.renderedMods ??= beforeMods
      }
      const was = new Set(before.map((ref) => ref.sha256))
      const now = new Set(resourcePacks.map((ref) => ref.sha256))
      const params: Record<string, number> = {
        packs: resourcePacks.length,
        added: resourcePacks.filter((ref) => !was.has(ref.sha256)).length,
        removed: before.filter((ref) => !now.has(ref.sha256)).length,
        moved: movedCount(before, resourcePacks),
      }
      // collection.json keeps no `mods` without a mod (it stays 1.1, D-219), and lists them by SHA-256.
      const finalMods = sortModRefs(nextMods ?? beforeMods).map((ref) => ({ ...ref }))
      const profile = { ...collection.profile, resourcePacks: resourcePacks.map((ref) => ({ ...ref })) }
      if (finalMods.length === 0) delete profile.mods
      else profile.mods = finalMods
      // collection.json 1.3 names NeoForge mods; never without mods, and never for Fabric ones (D-231).
      if (finalMods.length > 0 && loader === 'neoforge') profile.modLoader = 'neoforge'
      else delete profile.modLoader
      collection.profile = profile
      const summaries: string[] = []
      if (!samePacks) {
        const names = resourcePacks.map((ref) => ref.name).join(', ')
        summaries.push(
          resourcePacks.length === 0
            ? 'Resource packs changed: the game alone.'
            : `Resource packs changed: ${names} (top first).`,
        )
      }
      if (!sameMods) {
        const wasMod = new Set(beforeMods.map((ref) => ref.sha256))
        const nowMod = new Set(finalMods.map((ref) => ref.sha256))
        params.mods = finalMods.length
        params.modsAdded = finalMods.filter((ref) => !wasMod.has(ref.sha256)).length
        params.modsRemoved = beforeMods.filter((ref) => !nowMod.has(ref.sha256)).length
        summaries.push(
          finalMods.length === 0
            ? 'Mods changed: no mod.'
            : `Mods changed: ${finalMods.map((ref) => ref.name).join(', ')}.`,
        )
      }
      context.history(collection, 'environment', summaries.join(' '), null, { code: 'environment', params })
      context.changed([collection.id])
      return viewOf(collection)
    },
    'mods.list': () => ({ mods: keptMods() }),
    'mods.import': ({ paths }) => importMods(paths),
    'dialog.chooseMods': () => ({ paths: [...CHOSEN_MODS] }),
    'environment.modChecks': ({ collectionId, mods: refs }) => {
      const collection = context.open(collectionId)
      const version = collection.minecraftVersion
      const loader = listLoaderOf(refs, mods, collectionModLoader(collection.profile))
      return modChecksOf(modSupportOf(world, version, loader), version, refs, mods)
    },
    'environment.elements': ({ collectionId, namespace, origin, offset, limit }) => {
      const all = elementsOf(context.open(collectionId))
      const kept = namespace === null ? all : all.filter((item) => item.namespace === namespace)
      const items = origin === null ? kept : kept.filter((item) => item.origin === origin)
      return {
        collectionId,
        namespace,
        total: items.length,
        counts: countOrigins(kept),
        items: items.slice(offset, offset + limit),
      }
    },
    'environment.diagnostics': ({ collectionId }) => {
      const collection = context.open(collectionId)
      return { collectionId, text: diagnosticsOf(collection), logFolder: logFolderOf(collection) }
    },
    'environment.overrides': ({ collectionId, source, offset, limit }) => {
      const items = overridesOf(context.open(collectionId), source)
      return { collectionId, total: items.length, items: items.slice(offset, offset + limit) }
    },
    'environment.asset': ({ collectionId, key }) => {
      const collection = context.open(collectionId)
      const index = indexOf(collection)
      const record = index?.byKey.get(key)
      if (index === null || record === undefined) {
        throw new SimError('not-found', `No element "${key}" in the collection "${collectionId}".`)
      }
      const rendered = collection.revision === 0 ? [] : renderedPacksOf(collection)
      const sources = sourcesOf(rendered, collection.minecraftVersion)
      const codeDriven = index.specs.get(key)?.codeDriven ?? false
      const { files, winner } = filesOf(key, codeDriven, sources)
      const path = record.status === 'active' ? record.path : null
      return {
        collectionId,
        key,
        path,
        sha256: path === null ? null : record.sha256,
        bytes: path === null || collection.missing.has(key) ? null : imageWeight(collectionId, key),
        sources,
        winner,
        codeDriven,
        reason:
          winner === null
            ? 'The resource graph names no file for this image: it is drawn by the game code (an entity portrait).'
            : null,
        files: files.map((file) => ({ path: file.path, providers: [...file.providers] })),
        vanilla: rendered.length === 0 ? null : vanillaOf(collection, key, path),
      }
    },
  }

  return {
    handlers,
    integrated(collectionId) {
      const collection = context.library().collections.find((item) => item.id === collectionId)
      if (collection === undefined) return
      delete collection.renderedPacks
      delete collection.renderedMods
    },
    logFolder(collectionId) {
      const collection = context.library().collections.find((item) => item.id === collectionId)
      return collection === undefined ? null : logFolderOf(collection)
    },
  }
}
