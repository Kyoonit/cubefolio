// Collections and packs for the environment workflow tests (wave U6A): a temporary library whose
// collections were "integrated" by a transaction written here (synthetic PNG patterns, an index 1.0
// or 1.1 with `sources`, a resource graph 1.0 or 1.1 with `providers`), and a pack store holding
// three packs made by the tests. Nothing from the game; everything under the OS temp directory.
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import {
  ASSET_INDEX_PATH,
  type AssetRecord,
  type AssetSource,
  type CollectionKind,
  computePlanCounts,
  DEFAULT_COLLECTION_PROFILE,
  FILE_FORMATS,
  GAME_SOURCE_ID,
  LIBRARY_DIR,
  metadataFilePath,
  packSourceId,
  type PlanStatus,
  type ResourceGraph,
  ResourceGraphSchema,
  type ResourcePackRecord,
  type ResourcePackRef,
  stringifyAssetIndex,
  type UpdatePlan,
} from '@mas/contracts'
import {
  buildAssetIndex,
  buildAssetRecord,
  createCollection,
  createPackStore,
  encodePng,
  measureImage,
  openCollection,
  type PackStore,
  pixelHash,
  type RgbaImage,
  runTransaction,
  sha256Hex,
  stageImage,
  writeUpdatePlan,
} from '../../src/index.ts'
import { clientJar, image, mcmeta, packZip, tempDir, writeIn } from '../environments/packFixtures.ts'
import { patternImage } from '../export/exportFixture.ts'
import { folderOf, tempLibrary } from '../library/libraryFixture.ts'

export const VERSION = '1.21.4'
export const GENERATOR = { name: 'cubefolio-test', version: '1.0.0' } as const
export const INTEGRATED_AT = '2026-12-04T10:00:00Z'

export interface Element {
  readonly key: string
  readonly path: string
  readonly image: RgbaImage
  /** index.json 1.1 `source`; absent in an index 1.0. */
  readonly source?: string | null
}

export interface IntegratedInput {
  readonly id: string
  readonly name: string
  readonly kind?: CollectionKind
  readonly version?: string
  /** profile.resourcePacks. */
  readonly packs?: readonly ResourcePackRef[]
  readonly elements: readonly Element[]
  /** index.json 1.1 `sources` (with packs); absent: an index 1.0, drawn by the game alone. */
  readonly sources?: readonly AssetSource[]
  /** METADATA/resource-graph.json (1.1 when it has `sources`). */
  readonly graph?: Omit<ResourceGraph, 'format' | 'formatVersion' | 'minecraftVersion' | 'epoch'>
}

function typeOf(key: string): Pick<AssetRecord, 'type' | 'render' | 'category'> {
  if (key.startsWith('blockstate/')) return { type: 'block', render: 'blockstate', category: 'blockstates' }
  return key.includes('stone')
    ? { type: 'block', render: 'inventory', category: 'blocks' }
    : { type: 'item', render: 'inventory', category: 'items' }
}

function recordOf(element: Element, version: string): AssetRecord {
  const id = element.key.slice(element.key.indexOf('/') + 1)
  const kind = typeOf(element.key)
  const png = encodePng(element.image)
  const { contentBox, transparent } = measureImage(element.image)
  if (contentBox === null) throw new Error('the pattern has a visible pixel')
  return buildAssetRecord(
    {
      key: element.key,
      id,
      ...kind,
      variant: null,
      variantProps: null,
      name: id,
      names: { en_us: id },
      path: element.path,
      creative: kind.render === 'inventory' ? { in: true, tabs: ['building_blocks'], order: 1 } : null,
      maxStackSize: kind.render === 'inventory' ? 64 : null,
      legacy: null,
    },
    {
      width: element.image.width,
      height: element.image.height,
      contentBox,
      transparent,
      sha256: sha256Hex(png),
      pixelHash: pixelHash(element.image),
    },
    {
      status: 'active',
      renderedWith: version,
      verifiedWith: version,
      addedIn: version,
      updatedIn: null,
      removedIn: null,
    },
    null,
  )
}

/**
 * A collection after its first integration (revision 1; a historical one frozen): its images in
 * LIBRARY/, its index, its resource graph when given. Returns its folder.
 */
export async function integrated(root: string, input: IntegratedInput): Promise<string> {
  const kind = input.kind ?? 'custom'
  const version = input.version ?? VERSION
  const manifest = await createCollection(root, {
    id: input.id,
    name: input.name,
    kind,
    minecraftVersion: version,
    profile: { ...structuredClone(DEFAULT_COLLECTION_PROFILE), resourcePacks: [...(input.packs ?? [])] },
  })
  const dir = await folderOf(root, input.id)
  const steps: { op: 'write'; to: string; data: string | Uint8Array }[] = []
  for (const element of input.elements) {
    steps.push({ op: 'write', to: `${LIBRARY_DIR}/${element.path}`, data: encodePng(element.image) })
  }
  const built = buildAssetIndex({
    collection: { ...manifest, revision: 1 },
    generator: GENERATOR,
    generatedAt: INTEGRATED_AT,
    render: manifest.profile.render,
    assets: input.elements.map((element) => recordOf(element, version)),
  })
  const sourceOf = new Map(input.elements.map((element) => [element.key, element.source ?? null]))
  const index =
    input.sources === undefined
      ? built
      : {
          ...built,
          formatVersion: '1.1',
          sources: input.sources,
          assets: built.assets.map((asset) => ({ ...asset, source: sourceOf.get(asset.key) ?? null })),
        }
  steps.push({ op: 'write', to: ASSET_INDEX_PATH, data: stringifyAssetIndex(index) })
  if (input.graph !== undefined) {
    const graph = ResourceGraphSchema.parse({
      format: FILE_FORMATS.resourceGraph.format,
      formatVersion: input.graph.sources === undefined ? '1.0' : '1.1',
      minecraftVersion: version,
      epoch: 'item-definitions',
      ...input.graph,
    })
    steps.push({ op: 'write', to: metadataFilePath('resourceGraph'), data: `${JSON.stringify(graph, null, 2)}\n` })
  }
  const next = {
    ...manifest,
    revision: 1,
    frozen: kind === 'historical',
    lastGeneration: { at: INTEGRATED_AT, session: null, report: 'REPORTS/20261204-100000-generation.json' },
  }
  steps.push({ op: 'write', to: 'collection.json', data: `${JSON.stringify(next, null, 2)}\n` })
  await runTransaction(dir, { operation: 'integration', toRevision: 1, minecraftVersion: version, steps })
  return dir
}

/** A copy of `image` with the RGBA of the given pixels changed (each to an opaque other colour). */
export function withPixelsChanged(image: RgbaImage, pixels: readonly (readonly [number, number])[]): RgbaImage {
  const data = new Uint8Array(image.data)
  for (const [x, y] of pixels) {
    const at = (y * image.width + x) * 4
    data[at] = 255 - (data[at] ?? 0)
    data[at + 3] = 255
  }
  return { width: image.width, height: image.height, data }
}

/** A copy of `image` where a pixel transparent in it keeps alpha 0 but gets another colour. */
export function withHiddenColour(image: RgbaImage, x: number, y: number): RgbaImage {
  const data = new Uint8Array(image.data)
  const at = (y * image.width + x) * 4
  if (data[at + 3] !== 0) throw new Error('the pixel is not transparent')
  data[at] = 200
  data[at + 1] = 10
  return { width: image.width, height: image.height, data }
}

export interface PackSet {
  readonly dataDir: string
  readonly store: PackStore
  /** Client jar of 1.21.4: pack format 46. */
  readonly jar: string
  /** pack_format 46: compatible with 1.21.4. */
  readonly soft: ResourcePackRecord
  /** pack_format 34: partial with 1.21.4 (made for an older version). */
  readonly old: ResourcePackRecord
  /** min_format 70, max_format 75: incompatible with 1.21.4 (no format it reads). */
  readonly future: ResourcePackRecord
}

/** A pack store with three packs, imported a second apart: soft, then old, then future. */
export async function packSet(): Promise<PackSet> {
  const dataDir = await tempDir('environment-data')
  let tick = 0
  const store = createPackStore({ dataDir, now: () => new Date(Date.UTC(2026, 11, 5, 10, 0, tick++)) })
  const keep = async (name: string, pack: Record<string, unknown>) =>
    (
      await store.import(
        await writeIn(
          dataDir,
          `${name}.zip`,
          packZip({ 'pack.mcmeta': mcmeta(pack), 'assets/minecraft/textures/block/stone.png': image(name) }),
        ),
        'zip',
      )
    ).pack
  const soft = await keep('Soft Light', { pack_format: 46 })
  const old = await keep('Old Times', { pack_format: 34 })
  const future = await keep('Future', { min_format: 70, max_format: 75 })
  return { dataDir, store, jar: await clientJar(dataDir, { resource: 46, data: 61 }), soft, old, future }
}

export const refOf = (record: ResourcePackRecord, allowIncompatible = false): ResourcePackRef => ({
  sha256: record.sha256,
  name: record.name,
  allowIncompatible,
})

export const sourceOf = (record: ResourcePackRecord): AssetSource => ({
  id: packSourceId(record.sha256),
  kind: 'resource-pack',
  name: record.name,
  sha256: record.sha256,
})

export const gameSource = (version = VERSION): AssetSource => ({
  id: GAME_SOURCE_ID,
  kind: 'game',
  name: `Minecraft ${version}`,
  sha256: null,
})

/** Dependency files of the pack collection. */
export const FILES = {
  stoneItem: 'assets/minecraft/items/stone.json',
  stoneModel: 'assets/minecraft/models/block/stone.json',
  stoneTexture: 'assets/minecraft/textures/block/stone.png',
  appleItem: 'assets/minecraft/items/apple.json',
  appleModel: 'assets/minecraft/models/item/apple.json',
  appleTexture: 'assets/minecraft/textures/item/apple.png',
  wallState: 'assets/minecraft/blockstates/stone_wall.json',
  glowTexture: 'assets/minecraft/textures/block/glow.png',
} as const

export const IMAGES = {
  stone: patternImage(8, 8, 1),
  apple: patternImage(8, 8, 2),
  wall: patternImage(8, 8, 3),
  compass: patternImage(8, 8, 4),
} as const

/** Five opaque pixels of the stone image that the vanilla collection draws otherwise. */
export const CHANGED_STONE_PIXELS = [
  [1, 1],
  [2, 3],
  [4, 4],
  [7, 7],
  [5, 2],
] as const

/**
 * The library of the read tests: `packed` (Soft Light over Old Times, accepted), its vanilla
 * counterparts (`vanilla`, `a-big` at another size, `z-current`), and collections that must never
 * serve as the vanilla image (`packed-other` drawn with a pack, `other-version`).
 */
export async function readLibrary(packs: PackSet) {
  const root = await tempLibrary()
  const soft = sourceOf(packs.soft)
  const old = sourceOf(packs.old)
  const sha = (letter: string) => letter.repeat(64)
  await integrated(root, {
    id: 'packed',
    name: 'Packed',
    packs: [refOf(packs.soft), refOf(packs.old, true)],
    sources: [soft, old, gameSource()],
    elements: [
      { key: 'inventory/minecraft:stone', path: 'blocks/stone.png', image: IMAGES.stone, source: soft.id },
      { key: 'inventory/minecraft:apple', path: 'items/apple.png', image: IMAGES.apple, source: old.id },
      {
        key: 'blockstate/minecraft:stone_wall',
        path: 'blockstates/stone_wall.png',
        image: IMAGES.wall,
        source: soft.id,
      },
      { key: 'inventory/minecraft:compass', path: 'items/compass.png', image: IMAGES.compass, source: null },
    ],
    graph: {
      resources: {
        [FILES.stoneItem]: sha('1'),
        [FILES.stoneModel]: sha('2'),
        [FILES.stoneTexture]: sha('3'),
        [FILES.appleItem]: sha('4'),
        [FILES.appleModel]: sha('5'),
        [FILES.appleTexture]: sha('6'),
        [FILES.wallState]: sha('7'),
        [FILES.glowTexture]: sha('8'),
      },
      entries: {
        'inventory/minecraft:stone': {
          deps: [FILES.stoneItem, FILES.stoneModel, FILES.stoneTexture],
          codeDriven: false,
          reason: null,
        },
        'inventory/minecraft:apple': {
          deps: [FILES.appleItem, FILES.appleModel, FILES.appleTexture],
          codeDriven: false,
          reason: null,
        },
        'blockstate/minecraft:stone_wall': {
          deps: [FILES.wallState, FILES.glowTexture],
          codeDriven: false,
          reason: null,
        },
        'inventory/minecraft:compass': { deps: [], codeDriven: true, reason: 'the needle is drawn by code' },
      },
      sources: [soft, old, gameSource()],
      providers: {
        [FILES.stoneTexture]: [soft.id, old.id, GAME_SOURCE_ID],
        [FILES.appleTexture]: [old.id, GAME_SOURCE_ID],
        [FILES.glowTexture]: [soft.id],
      },
    },
  })
  const vanillaStone = withHiddenColour(withPixelsChanged(IMAGES.stone, CHANGED_STONE_PIXELS), 0, 0)
  await integrated(root, {
    id: 'vanilla',
    name: 'Vanilla',
    elements: [
      { key: 'inventory/minecraft:stone', path: 'blocks/stone.png', image: vanillaStone },
      { key: 'blockstate/minecraft:stone_wall', path: 'blockstates/stone_wall.png', image: IMAGES.wall },
    ],
    graph: {
      resources: { [FILES.stoneItem]: sha('1'), [FILES.stoneModel]: sha('2'), [FILES.stoneTexture]: sha('9') },
      entries: {
        'inventory/minecraft:stone': {
          deps: [FILES.stoneItem, FILES.stoneModel, FILES.stoneTexture],
          codeDriven: false,
          reason: null,
        },
      },
    },
  })
  await integrated(root, {
    id: 'a-big',
    name: 'A big one',
    elements: [
      { key: 'inventory/minecraft:stone', path: 'blocks/stone.png', image: patternImage(16, 16, 1) },
      { key: 'inventory/minecraft:apple', path: 'items/apple.png', image: patternImage(16, 16, 2) },
    ],
  })
  await integrated(root, {
    id: 'z-current',
    name: 'Current',
    kind: 'current',
    elements: [{ key: 'blockstate/minecraft:stone_wall', path: 'blockstates/stone_wall.png', image: IMAGES.wall }],
  })
  await integrated(root, {
    id: 'packed-other',
    name: 'Packed other',
    packs: [refOf(packs.soft)],
    sources: [soft, gameSource()],
    elements: [{ key: 'inventory/minecraft:stone', path: 'blocks/stone.png', image: IMAGES.stone, source: soft.id }],
  })
  await integrated(root, {
    id: 'other-version',
    name: 'Other version',
    version: '1.21.1',
    elements: [{ key: 'inventory/minecraft:stone', path: 'blocks/stone.png', image: IMAGES.stone }],
  })
  return root
}

/** A plan of `status` for the collection's own version, with no element (enough for a lock). */
export function planOf(collectionId: string, status: PlanStatus): UpdatePlan {
  return {
    format: FILE_FORMATS.updatePlan.format,
    formatVersion: FILE_FORMATS.updatePlan.version,
    collection: { id: collectionId, kind: 'custom', revision: 1 },
    fromVersion: VERSION,
    toVersion: VERSION,
    createdAt: '2026-12-05T09:00:00Z',
    updatedAt: '2026-12-05T09:00:00Z',
    mode: 'regeneration',
    full: false,
    scope: { keys: null, categories: null },
    agent: { current: { family: 'test', renderRevision: 1 }, previous: { family: 'test', renderRevision: 1 } },
    settingsFingerprint: { current: 'a'.repeat(64), previous: 'a'.repeat(64) },
    sessions: { enumeration: null, render: null },
    status,
    controlSample: { percent: 0, seed: 'seed', keys: [], mismatches: [] },
    counts: computePlanCounts([]),
    entries: [],
  }
}

/** Writes UPDATED/<version>/update-plan.json of `status` into a collection. */
export async function stagePlan(root: string, collectionId: string, status: PlanStatus): Promise<void> {
  const handle = await openCollection(root, collectionId, { write: true })
  try {
    await writeUpdatePlan(handle, planOf(collectionId, status))
  } finally {
    await handle.close()
  }
}

/** Puts one image in NEW/<version>/ without a plan. */
export async function stageLooseImage(root: string, collectionId: string): Promise<void> {
  const handle = await openCollection(root, collectionId, { write: true })
  try {
    await stageImage(handle, {
      area: 'NEW',
      minecraftVersion: VERSION,
      path: 'blocks/loose.png',
      data: encodePng(patternImage(4, 4, 9)),
    })
  } finally {
    await handle.close()
  }
}

/** collection.json of a collection, as bytes on the disk. */
export async function manifestText(root: string, collectionId: string): Promise<string> {
  return readFile(path.join(await folderOf(root, collectionId), 'collection.json'), 'utf8')
}
