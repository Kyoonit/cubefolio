// A small collection to export (wave U3): a temporary library whose LIBRARY/ holds a few synthetic
// PNG images (patterns drawn here, never game data) and the index that names them. Under the OS
// temp directory, like the library tests.
import { mkdir, readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import {
  ASSET_INDEX_PATH,
  type AssetIndex,
  type AssetRecord,
  type CollectionProfile,
  DEFAULT_COLLECTION_PROFILE,
  type ExportProfileInput,
  ExportProfileSchema,
  LIBRARY_DIR,
  stringifyAssetIndex,
} from '@mas/contracts'
import {
  buildAssetIndex,
  buildAssetRecord,
  createCollection,
  encodePng,
  type ExportOptions,
  measureImage,
  pixelHash,
  type RgbaImage,
  runTransaction,
  sha256Hex,
} from '../../src/index.ts'
import { folderOf, tempLibrary } from '../library/libraryFixture.ts'

export const GENERATOR = { name: 'cubefolio-test', version: '1.0.0' } as const
export const EXPORTED_AT = new Date('2026-12-04T10:00:00Z')
export const COLLECTION_ID = 'sizes-test'

/** A square or oblong image with a pattern of opaque and half transparent pixels, a transparent border. */
export function patternImage(width: number, height: number, seed: number): RgbaImage {
  const data = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4
      if (x === 0 || y === 0) continue // a transparent edge, as a framed render has
      data[at] = (x * 7 + seed * 31) % 256
      data[at + 1] = (y * 11 + seed * 17) % 256
      data[at + 2] = ((x + y) * 5 + seed) % 256
      data[at + 3] = (x + y) % 3 === 0 ? 128 : 255
    }
  }
  return { width, height, data }
}

interface Element {
  readonly key: string
  readonly id: string
  readonly type: AssetRecord['type']
  readonly render: AssetRecord['render']
  readonly category: AssetRecord['category']
  readonly path: string
  readonly width: number
  readonly height: number
}

/** The elements of the test collection; the block view is oblong, as a wide model can be. */
function elements(side: number): Element[] {
  return [
    {
      key: 'inventory/minecraft:stone',
      id: 'minecraft:stone',
      type: 'block',
      render: 'inventory',
      category: 'blocks',
      path: 'blocks/stone.png',
      width: side,
      height: side,
    },
    {
      key: 'inventory/minecraft:apple',
      id: 'minecraft:apple',
      type: 'item',
      render: 'inventory',
      category: 'items',
      path: 'items/apple.png',
      width: side,
      height: side,
    },
    {
      key: 'blockstate/minecraft:stone_wall',
      id: 'minecraft:stone_wall',
      type: 'block',
      render: 'blockstate',
      category: 'blockstates',
      path: 'blockstates/stone_wall.png',
      width: side,
      height: Math.round((side * 3) / 4),
    },
  ]
}

function recordOf(element: Element, png: Uint8Array, image: RgbaImage): AssetRecord {
  const { contentBox, transparent } = measureImage(image)
  if (contentBox === null) throw new Error('the pattern has a visible pixel')
  const inventory = element.render === 'inventory'
  return buildAssetRecord(
    {
      key: element.key,
      id: element.id,
      type: element.type,
      render: element.render,
      category: element.category,
      variant: null,
      variantProps: null,
      name: element.id,
      names: { en_us: element.id },
      path: element.path,
      creative: inventory ? { in: true, tabs: ['building_blocks'], order: 1 } : null,
      maxStackSize: inventory ? 64 : null,
      legacy: null,
    },
    {
      width: image.width,
      height: image.height,
      contentBox,
      transparent,
      sha256: sha256Hex(png),
      pixelHash: pixelHash(image),
    },
    {
      status: 'active',
      renderedWith: '1.21.4',
      verifiedWith: '1.21.4',
      addedIn: '1.21.4',
      updatedIn: null,
      removedIn: null,
    },
    null,
  )
}

export interface ExportFixture {
  readonly root: string
  readonly collectionDir: string
  readonly index: AssetIndex
  /** The master PNG of each element, by key. */
  readonly sources: ReadonlyMap<string, Uint8Array>
  /** A folder of the OS temp directory for the exports (each test names its own destination). */
  readonly outDir: string
}

/**
 * A library with one collection rendered at `side` px (its masters) and integrated: LIBRARY/ holds
 * the images and index.json. `sizes`, when given, is the collection profile's list of sizes.
 */
export async function exportFixture(side: number, sizes?: readonly number[]): Promise<ExportFixture> {
  const root = await tempLibrary()
  const profile: CollectionProfile = {
    ...structuredClone(DEFAULT_COLLECTION_PROFILE),
    render: { ...DEFAULT_COLLECTION_PROFILE.render, size: side },
    ...(sizes === undefined ? {} : { sizes: [...sizes] }),
  }
  const manifest = await createCollection(root, {
    id: COLLECTION_ID,
    name: 'Sizes test',
    kind: 'custom',
    minecraftVersion: '1.21.4',
    profile,
  })
  const collectionDir = await folderOf(root, COLLECTION_ID)
  const sources = new Map<string, Uint8Array>()
  const records: AssetRecord[] = []
  const steps: { op: 'write'; to: string; data: Uint8Array | string }[] = []
  elements(side).forEach((element, seed) => {
    const image = patternImage(element.width, element.height, seed + 1)
    const png = encodePng(image)
    sources.set(element.key, png)
    records.push(recordOf(element, png, image))
    steps.push({ op: 'write', to: `${LIBRARY_DIR}/${element.path}`, data: png })
  })
  const index = buildAssetIndex({
    collection: manifest,
    generator: GENERATOR,
    generatedAt: new Date('2026-12-01T10:00:00Z'),
    render: manifest.profile.render,
    assets: records,
  })
  steps.push({ op: 'write', to: ASSET_INDEX_PATH, data: stringifyAssetIndex(index) })
  await runTransaction(collectionDir, { operation: 'metadata', steps })
  const outDir = path.join(path.dirname(root), 'out')
  await mkdir(outDir)
  return { root, collectionDir, index, sources, outDir }
}

/** A profile as a request gives it, parsed (defaults filled). */
export function profileOf(input: ExportProfileInput) {
  return ExportProfileSchema.parse(input)
}

/** The options of an export of the fixture to `outDir/<name>`. */
export function exportOptions(
  fixture: ExportFixture,
  profile: ExportOptions['profile'],
  name: string,
  zip = false,
): ExportOptions {
  return {
    libraryDir: fixture.root,
    collectionId: COLLECTION_ID,
    profile,
    scope: { kind: 'collection' },
    destination: path.join(fixture.outDir, zip ? `${name}.zip` : name),
    zip,
    generator: GENERATOR,
    // A context whose Minecraft folder is nowhere near the temp directory.
    pathContext: { platform: 'win32', env: { APPDATA: 'Z:\\nowhere' }, homeDir: 'Z:\\nowhere' },
    now: () => EXPORTED_AT,
  }
}

/** Every file of a folder, relative with `/`, sorted. */
export async function filesOf(dir: string): Promise<string[]> {
  const files: string[] = []
  const walk = async (relative: string): Promise<void> => {
    for (const name of await readdir(path.join(dir, ...relative.split('/').filter(Boolean)))) {
      const child = relative === '' ? name : `${relative}/${name}`
      const info = await stat(path.join(dir, ...child.split('/')))
      if (info.isDirectory()) await walk(child)
      else files.push(child)
    }
  }
  await walk('')
  return files.sort()
}

export async function readText(dir: string, relative: string): Promise<string> {
  return readFile(path.join(dir, ...relative.split('/')), 'utf8')
}

export async function readBytes(dir: string, relative: string): Promise<Uint8Array> {
  return readFile(path.join(dir, ...relative.split('/')))
}
