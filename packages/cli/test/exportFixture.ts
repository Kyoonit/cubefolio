// A small rendered collection for the export commands (wave U3): a temporary library whose LIBRARY/
// holds two synthetic PNG images (patterns drawn here, never game data) and the index naming them.
import { mkdir, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { ASSET_INDEX_PATH, type AssetRecord, DEFAULT_COLLECTION_PROFILE, stringifyAssetIndex } from '@mas/contracts'
import {
  buildAssetIndex,
  buildAssetRecord,
  collectionFolder,
  createCollection,
  encodePng,
  initLibrary,
  measureImage,
  openLibrary,
  pixelHash,
  type RgbaImage,
  runTransaction,
  sha256Hex,
} from '@mas/core'

export const COLLECTION_ID = 'sizes-test'
export const EXPORTED_AT = new Date('2026-12-04T10:00:00Z')

function pattern(side: number, seed: number): RgbaImage {
  const data = new Uint8Array(side * side * 4)
  for (let y = 1; y < side; y++) {
    for (let x = 1; x < side; x++) {
      const at = (y * side + x) * 4
      data.set([(x * 7 + seed) % 256, (y * 11 + seed) % 256, (x + y) % 256, 255], at)
    }
  }
  return { width: side, height: side, data }
}

export interface ExportFixture {
  /** Root of the library. */
  readonly root: string
  /** An empty folder for the exports. */
  readonly outDir: string
}

/** A library with one collection whose two inventory icons were rendered at `side` px. */
export async function exportFixture(side: number): Promise<ExportFixture> {
  const parent = await mkdtemp(path.join(tmpdir(), 'cubefolio-cli-export-'))
  const root = path.join(parent, 'library')
  await initLibrary(root)
  const manifest = await createCollection(root, {
    id: COLLECTION_ID,
    name: 'Sizes test',
    kind: 'custom',
    minecraftVersion: '1.21.4',
    profile: {
      ...structuredClone(DEFAULT_COLLECTION_PROFILE),
      render: { ...DEFAULT_COLLECTION_PROFILE.render, size: side },
    },
  })
  const records: AssetRecord[] = []
  const steps: { op: 'write'; to: string; data: Uint8Array | string }[] = []
  for (const [seed, name] of ['stone', 'dirt'].entries()) {
    const image = pattern(side, seed)
    const png = encodePng(image)
    const { contentBox, transparent } = measureImage(image)
    if (contentBox === null) throw new Error('the pattern has visible pixels')
    const id = `minecraft:${name}`
    records.push(
      buildAssetRecord(
        {
          key: `inventory/${id}`,
          id,
          type: 'block',
          render: 'inventory',
          category: 'blocks',
          variant: null,
          variantProps: null,
          name,
          names: { en_us: name },
          path: `blocks/${name}.png`,
          creative: { in: true, tabs: ['building_blocks'], order: seed },
          maxStackSize: 64,
          legacy: null,
        },
        { width: side, height: side, contentBox, transparent, sha256: sha256Hex(png), pixelHash: pixelHash(image) },
        {
          status: 'active',
          renderedWith: '1.21.4',
          verifiedWith: '1.21.4',
          addedIn: '1.21.4',
          updatedIn: null,
          removedIn: null,
        },
        null,
      ),
    )
    steps.push({ op: 'write', to: `LIBRARY/blocks/${name}.png`, data: png })
  }
  const index = buildAssetIndex({
    collection: manifest,
    generator: { name: 'cubefolio-test', version: '1.0.0' },
    generatedAt: EXPORTED_AT,
    render: manifest.profile.render,
    assets: records,
  })
  steps.push({ op: 'write', to: ASSET_INDEX_PATH, data: stringifyAssetIndex(index) })
  await runTransaction(collectionFolder(await openLibrary(root), COLLECTION_ID), { operation: 'metadata', steps })
  const outDir = path.join(parent, 'out')
  await mkdir(outDir)
  return { root, outDir }
}
