// export.json 1.1 (wave U3, D-154): the SDK reads `sizes` and `contents.sizes`, still ignores unknown
// fields, opens each `<N>px` folder of an export of several sizes like an export of one size, and
// refuses the root of such an export with a message that names the folders. Synthetic JSON written
// by the @mas/contracts functions; the PNG files are not read by these tests.
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { type ExportManifest as ContractManifest, stringifyAssetIndex, stringifyExportManifest } from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import { openLibrary, readExportManifest, SdkError, SdkValidationError } from '../src/index.ts'

const HASH = 'a'.repeat(64)
const collection = { id: 'vanilla', name: 'Vanilla', kind: 'current', minecraftVersion: '1.21.4', revision: 3 } as const

function indexOf(side: number): string {
  return stringifyAssetIndex({
    format: 'mas.asset-index',
    formatVersion: '1.0',
    generator: { name: 'cubefolio-test', version: '1.0.0' },
    generatedAt: '2026-12-04T10:00:00Z',
    collection,
    render: { size: 256, supersample: 4, background: 'transparent', glint: 'off' },
    counts: { total: 1, byType: { block: 1 }, byCategory: { blocks: 1 } },
    assets: [
      {
        key: 'inventory/minecraft:stone',
        id: 'minecraft:stone',
        type: 'block',
        render: 'inventory',
        category: 'blocks',
        variant: null,
        variantProps: null,
        name: 'Stone',
        names: { en_us: 'Stone' },
        path: 'blocks/stone.png',
        width: side,
        height: side,
        contentBox: { x: 0, y: 0, w: side, h: side },
        transparent: false,
        sha256: HASH,
        pixelHash: `sha256:${HASH}`,
        creative: { in: true, tabs: ['building_blocks'], order: 1 },
        maxStackSize: 64,
        status: 'active',
        renderedWith: '1.21.4',
        verifiedWith: '1.21.4',
        addedIn: '1.21.4',
        updatedIn: null,
        removedIn: null,
        legacy: null,
        entity: null,
      },
    ],
  })
}

function manifestOf(sizes: number[]): ContractManifest {
  const largest = sizes.at(-1) ?? 256
  return {
    format: 'mas.export',
    formatVersion: '1.1',
    generator: { name: 'cubefolio-test', version: '1.0.0' },
    exportedAt: '2026-12-04T10:00:00Z',
    collection,
    sourceIndexSha256: HASH,
    profile: {
      name: 'several',
      label: null,
      size: 'source',
      sizes: [16, 'source'],
      layout: 'category',
      include: { types: null, renders: null, categories: null, statuses: ['active'], variants: true },
      formats: ['png', 'json'],
      zip: false,
      sprites: null,
      languages: null,
    },
    scope: { kind: 'collection', categories: null, keys: null },
    size: largest,
    sizes,
    counts: { assets: 1, files: 6, bytes: 1000 },
    contents: {
      index: null,
      csv: null,
      sprites: null,
      catalogue: null,
      schemas: ['schema/asset-index-v1.schema.json', 'schema/export-manifest-v1.schema.json'],
      sizes: sizes.map((size) => ({
        size,
        folder: `${String(size)}px`,
        index: `${String(size)}px/index.json`,
        csv: null,
        catalogue: null,
      })),
    },
  }
}

/** An export of several sizes on the disk: export.json at the root, index.json in each folder. */
async function severalSizesExport(sizes: number[]): Promise<string> {
  const root = path.join(await mkdtemp(path.join(tmpdir(), 'cubefolio-sdk-test-')), 'export')
  for (const size of sizes) {
    await mkdir(path.join(root, `${String(size)}px`, 'blocks'), { recursive: true })
    await writeFile(path.join(root, `${String(size)}px`, 'index.json'), indexOf(size))
  }
  await writeFile(path.join(root, 'export.json'), stringifyExportManifest(manifestOf(sizes)))
  return root
}

async function sdkError(promise: Promise<unknown>): Promise<SdkError> {
  try {
    await promise
  } catch (error) {
    if (error instanceof SdkError) return error
    throw error
  }
  throw new Error('expected an SdkError')
}

describe('export.json 1.1', () => {
  it('is read with its sizes, the folders of contents.sizes and the profile sizes', () => {
    const manifest = readExportManifest(JSON.parse(stringifyExportManifest(manifestOf([16, 64, 256]))), 'export.json')
    expect(manifest.formatVersion).toBe('1.1')
    expect(manifest.size).toBe(256)
    expect(manifest.sizes).toEqual([16, 64, 256])
    expect(manifest.profile.sizes).toEqual([16, 'source'])
    expect(manifest.contents.index).toBeNull()
    expect(manifest.contents.sizes).toEqual([
      { size: 16, folder: '16px', index: '16px/index.json', csv: null, catalogue: null },
      { size: 64, folder: '64px', index: '64px/index.json', csv: null, catalogue: null },
      { size: 256, folder: '256px', index: '256px/index.json', csv: null, catalogue: null },
    ])
    expect(Object.isFrozen(manifest.contents.sizes)).toBe(true)
  })

  it('still ignores unknown fields, and a manifest of one size has no sizes', () => {
    const value = JSON.parse(stringifyExportManifest(manifestOf([16, 256]))) as Record<string, unknown>
    const read = readExportManifest({ ...value, formatVersion: '1.7', later: { anything: true } }, 'export.json')
    expect('later' in read).toBe(false)
    expect(read.sizes).toEqual([16, 256])

    const { sizes: _sizes, ...one } = value
    const contents = { ...(value['contents'] as Record<string, unknown>) }
    delete contents['sizes']
    const profile = { ...(value['profile'] as Record<string, unknown>) }
    delete profile['sizes']
    const single = readExportManifest(
      { ...one, formatVersion: '1.0', profile, contents: { ...contents, index: 'index.json' } },
      'export.json',
    )
    expect('sizes' in single).toBe(false)
    expect('sizes' in single.contents).toBe(false)
    expect('sizes' in single.profile).toBe(false)
  })

  it('refuses sizes that are not ascending, a size that is not the largest, and folders without sizes', () => {
    const value = JSON.parse(stringifyExportManifest(manifestOf([16, 256]))) as Record<string, unknown>
    expect(() => readExportManifest({ ...value, sizes: [256, 16] }, 'export.json')).toThrow(SdkValidationError)
    expect(() => readExportManifest({ ...value, size: 16 }, 'export.json')).toThrow(/largest of sizes/)
    const { sizes: _sizes, ...withoutSizes } = value
    expect(() => readExportManifest(withoutSizes, 'export.json')).toThrow(/contents\.sizes/)
  })
})

describe('openLibrary on an export of several sizes', () => {
  it('refuses the root with a message that names the folders to open', async () => {
    const root = await severalSizesExport([16, 32, 64])
    const error = await sdkError(openLibrary(root))
    expect(error.file).toBe('index.json')
    expect(error.message).toContain('is an export of several sizes')
    expect(error.message).toContain('16px, 32px, 64px')
    expect(error.message).toContain(path.join(root, '16px'))
  })

  it('opens each size folder like an export of one size', async () => {
    const root = await severalSizesExport([16, 64])
    const small = await openLibrary(path.join(root, '16px'))
    expect(small.export).toBeNull()
    expect(small.get('inventory/minecraft:stone')?.width).toBe(16)
    expect(small.resolve({ path: 'blocks/stone.png' })).toBe(path.join(root, '16px', 'blocks', 'stone.png'))
    const large = await openLibrary(path.join(root, '64px'))
    expect(large.icon('minecraft:stone')?.width).toBe(64)
  })

  it('keeps the usual message for a folder that is no export at all', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'cubefolio-sdk-test-'))
    const error = await sdkError(openLibrary(root))
    expect(error.message).toContain('openLibrary takes the LIBRARY folder of a collection')
    expect(error.message).not.toContain('several sizes')
  })
})
