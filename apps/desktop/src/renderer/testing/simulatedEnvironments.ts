// Collection environments in the simulated engine (wave U6A, development pages only): the packs kept,
// their import (`pack-import`), and the views of `environment.*`. Synthetic data only: the pack
// formats of the 26.x versions are invented (the others follow D-212's table), the files and their
// providers are drawn from the element's key, and no pack is ever read. The rules mirror the engine's
// (D-212 to D-218) closely enough to show every state of the Environment screen without a game.
import {
  type AssetSource,
  type AssetSourcesView,
  comparePackFormats,
  type EnvironmentOverrides,
  type EnvironmentView,
  GAME_SOURCE_ID,
  MAX_RESOURCE_PACKS,
  type PackCompatibility,
  type PackFormat,
  type PackFormatRange,
  packFormatInRange,
  type PackLimit,
  type PackMetadata,
  packSourceId,
  type ResourcePackRecord,
  type ResourcePackRef,
} from '@mas/contracts'
import { type IpcCommandName, type IpcPayload, type IpcResult } from '@mas/contracts/ipc'
import { fakeSha256, fnv } from './simulatedCatalog.ts'
import { SimError } from './simulatedErrors.ts'
import { makeIndex } from './simulatedIndex.ts'
import { progressSteps, type OperationSpec } from './simulatedWorkflows.ts'
import {
  catalogEntryOf,
  force,
  indexOf,
  installOf,
  isoSecond,
  lazy,
  type SimCollection,
  type SimLibrary,
  type SimWorld,
} from './simulatedWorld.ts'

// ---------------------------------------------------------------------------------------------
// The packs of the demonstration

const format = (major: number, minor = 0): PackFormat => ({ major, minor })
const range = (min: PackFormat, max: PackFormat): PackFormatRange => ({ min, max })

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

function sourcesOf(refs: readonly ResourcePackRef[], version: string): AssetSource[] {
  return [
    ...refs.map((ref) => ({ id: packSourceId(ref.sha256), kind: 'resource-pack', name: ref.name, sha256: ref.sha256 })),
    GAME(version),
  ]
}

/** The packs the integrated images were drawn with: the profile's, unless the scenario says otherwise. */
const renderedPacksOf = (collection: SimCollection): readonly ResourcePackRef[] =>
  collection.renderedPacks ?? collection.profile.resourcePacks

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
  Extract<IpcCommandName, `environment.${string}` | `packs.${string}`> | 'dialog.choosePack'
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

export function createSimulatedEnvironments(context: EnvironmentsContext): {
  readonly handlers: EnvironmentHandlers
  /** An integration ended: its images are drawn with the packs of the profile. */
  integrated(collectionId: string): void
} {
  const { world } = context
  /** <data>/environments/packs/, newest import first. */
  const packs = new Map<string, ResourcePackRecord>(DEMO_PACKS.map((record) => [record.sha256, record]))
  const kept = (): ResourcePackRecord[] => [...packs.values()].sort((a, b) => b.importedAt.localeCompare(a.importedAt))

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

  function viewOf(collection: SimCollection): EnvironmentView {
    const version = collection.minecraftVersion
    const support = versionPacks(world, version)
    const used = new Set(collection.profile.resourcePacks.map((ref) => ref.sha256))
    const rendered = collection.revision === 0 ? [] : renderedPacksOf(collection)
    const renderedWith = rendered.length === 0 ? null : sourcesOf(rendered, version)
    const current = collection.profile.resourcePacks
    const family = catalogEntryOf(version)?.family ?? 'unknown'
    const environment =
      current.length === 0 ? '' : `__env-${fakeSha256(current.map((ref) => ref.sha256).join('|')).slice(0, 12)}`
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
        collection.revision > 0 &&
        rendered.map((ref) => ref.sha256).join('|') !== current.map((ref) => ref.sha256).join('|'),
      rendering: { render: collection.profile.render, sizes: collection.profile.sizes ?? null },
      instance:
        collection.revision === 0
          ? null
          : {
              id: `${version}__${family}${environment}`,
              bytes: 418_204_330 + current.reduce((total, ref) => total + (packs.get(ref.sha256)?.bytes ?? 0), 0),
            },
      conflicts: renderedWith === null ? null : conflictsOf(collection, renderedWith),
    }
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
    'environment.set': ({ collectionId, resourcePacks }) => {
      const collection = context.open(collectionId)
      refuse(collection, resourcePacks)
      const before = collection.profile.resourcePacks
      const same =
        before.length === resourcePacks.length &&
        before.every(
          (ref, index) =>
            ref.sha256 === resourcePacks[index]?.sha256 &&
            ref.allowIncompatible === resourcePacks[index]?.allowIncompatible,
        )
      if (same) return viewOf(collection)
      const was = new Set(before.map((ref) => ref.sha256))
      const now = new Set(resourcePacks.map((ref) => ref.sha256))
      const params = {
        packs: resourcePacks.length,
        added: resourcePacks.filter((ref) => !was.has(ref.sha256)).length,
        removed: before.filter((ref) => !now.has(ref.sha256)).length,
        moved: movedCount(before, resourcePacks),
      }
      collection.profile = { ...collection.profile, resourcePacks: resourcePacks.map((ref) => ({ ...ref })) }
      const names = resourcePacks.map((ref) => ref.name).join(', ')
      context.history(
        collection,
        'environment',
        resourcePacks.length === 0
          ? 'Resource packs changed: the game alone.'
          : `Resource packs changed: ${names} (top first).`,
        null,
        { code: 'environment', params },
      )
      context.changed([collection.id])
      return viewOf(collection)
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
      if (collection !== undefined) delete collection.renderedPacks
    },
  }
}
