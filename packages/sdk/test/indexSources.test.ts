// index.json 1.1 (wave U6A, D-211): the SDK reads `sources` and each element's `source` when the
// index lists them, leaves both out for an index of the game alone (1.0), ignores a `source` that an
// index without `sources` carries (an unknown field, B.3), and refuses a `source` that names no listed
// source. Synthetic JSON written by the @mas/contracts functions; no image is read. Also: the schemas
// shipped in packages/sdk/schemas/ are the published ones, byte for byte (D-95), and the contracts'
// index type is readable through the SDK's.
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { type AssetIndex as ContractIndex, type AssetRecord, packSourceId, stringifyAssetIndex } from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import {
  type AssetIndex,
  GAME_SOURCE_ID,
  openLibrary,
  readAssetIndex,
  SCHEMA_FILES,
  SDK_VERSION,
  SdkValidationError,
} from '../src/index.ts'

const HASH = 'a'.repeat(64)
const PACK_SHA = '0123456789abcdef'.repeat(4)
const PACK = { id: packSourceId(PACK_SHA), kind: 'resource-pack', name: 'Magenta', sha256: PACK_SHA }
const GAME = { id: GAME_SOURCE_ID, kind: 'game', name: 'Minecraft 1.21.4', sha256: null }

function record(name: string, render: 'inventory' | 'entity'): AssetRecord {
  const entity = render === 'entity'
  return {
    key: `${render}/minecraft:${name}`,
    id: `minecraft:${name}`,
    type: entity ? 'entity' : 'block',
    render,
    category: entity ? 'entities' : 'blocks',
    variant: null,
    variantProps: null,
    name,
    names: { en_us: name },
    path: `${entity ? 'entities' : 'blocks'}/${name}.png`,
    width: 64,
    height: 64,
    contentBox: { x: 0, y: 0, w: 64, h: 64 },
    transparent: false,
    sha256: HASH,
    pixelHash: `sha256:${HASH}`,
    creative: entity ? null : { in: true, tabs: ['building_blocks'], order: 1 },
    maxStackSize: entity ? null : 64,
    status: 'active',
    renderedWith: '1.21.4',
    verifiedWith: '1.21.4',
    addedIn: '1.21.4',
    updatedIn: null,
    removedIn: null,
    legacy: null,
    entity: entity ? { group: 'monster', spawnable: true, camera: 'default', pixelsPerBlock: 20 } : null,
  }
}

/** The text of index.json as Cubefolio writes it: 1.1 with sources, 1.0 without. */
function indexText(withSources: boolean): string {
  const stone = record('stone', 'inventory')
  const dirt = record('dirt', 'inventory')
  const zombie = record('zombie', 'entity')
  return stringifyAssetIndex({
    format: 'mas.asset-index',
    formatVersion: withSources ? '1.1' : '1.0',
    generator: { name: 'cubefolio-test', version: '1.0.0' },
    generatedAt: '2026-12-05T10:00:00Z',
    collection: { id: 'magenta', name: 'Magenta', kind: 'snapshot', minecraftVersion: '1.21.4', revision: 1 },
    render: { size: 64, supersample: 1, background: 'transparent', glint: 'off' },
    ...(withSources ? { sources: [PACK, GAME] } : {}),
    counts: { total: 3, byType: { block: 2, entity: 1 }, byCategory: { blocks: 2, entities: 1 } },
    assets: withSources
      ? [
          { ...stone, source: PACK.id },
          { ...dirt, source: GAME_SOURCE_ID },
          { ...zombie, source: null },
        ]
      : [stone, dirt, zombie],
  })
}

function json(text: string): Record<string, unknown> {
  return JSON.parse(text) as Record<string, unknown>
}

async function libraryFolder(text: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'cubefolio-sdk-sources-'))
  await writeFile(path.join(dir, 'index.json'), text)
  return dir
}

describe('index.json 1.1: sources', () => {
  it('reads the sources, top first, and the source of each element', async () => {
    const lib = await openLibrary(await libraryFolder(indexText(true)))
    expect(SDK_VERSION).toBe('1.4.0')
    expect(lib.formatVersion).toBe('1.1')
    expect(lib.sources).toEqual([PACK, GAME])
    expect(lib.index.sources).toBe(lib.sources)
    expect(Object.isFrozen(lib.sources)).toBe(true)
    expect(Object.isFrozen(lib.sources?.[0])).toBe(true)
    const stone = lib.icon('minecraft:stone')
    expect(stone?.source).toBe(PACK.id)
    expect(lib.sourceOf(stone ?? {})).toEqual(PACK)
    expect(lib.sourceOf(lib.icon('minecraft:dirt') ?? {})?.kind).toBe('game')
    const zombie = lib.entity('minecraft:zombie')
    expect(zombie !== undefined && 'source' in zombie).toBe(true)
    expect(zombie?.source).toBeNull()
    expect(lib.sourceOf(zombie ?? {})).toBeNull()
  })

  it('gives neither field for an index of the game alone, and ignores a stray source there', async () => {
    const lib = await openLibrary(await libraryFolder(indexText(false)))
    expect(lib.formatVersion).toBe('1.0')
    expect(lib.sources).toBeNull()
    expect('sources' in lib.index).toBe(false)
    for (const asset of lib.assets) expect('source' in asset).toBe(false)
    expect(lib.sourceOf(lib.assets[0] ?? {})).toBeNull()

    const value = json(indexText(false))
    const assets = (value['assets'] as Record<string, unknown>[]).map((asset) => ({ ...asset, source: 'anything' }))
    const read = readAssetIndex({ ...value, assets }, 'index.json')
    for (const asset of read.assets) expect('source' in asset).toBe(false)
  })

  it('reads a newer minor with a kind it does not know, and still ignores unknown fields', () => {
    // `mod` is a known kind since SDK 1.3.0 (wave U6B, test/modSources.test.ts): an invented kind here.
    const value = json(indexText(true))
    const later = { id: 'shader-example', kind: 'shader-pack', name: 'Example shaders', sha256: HASH, loader: 'x' }
    const sources = [later, ...(value['sources'] as unknown[])]
    const read = readAssetIndex({ ...value, formatVersion: '1.4', sources, later: true }, 'index.json')
    expect(read.sources?.map((source) => source.kind)).toEqual(['shader-pack', 'resource-pack', 'game'])
    expect(read.sources?.[0]).toEqual({
      id: 'shader-example',
      kind: 'shader-pack',
      name: 'Example shaders',
      sha256: HASH,
    })
    expect('later' in read).toBe(false)
  })

  it('refuses a source that names no listed source, a missing source, an id listed twice, an empty list', () => {
    const value = json(indexText(true))
    const assets = value['assets'] as Record<string, unknown>[]
    const withAsset = (change: (asset: Record<string, unknown>) => Record<string, unknown>) => ({
      ...value,
      assets: assets.map((asset, i) => (i === 0 ? change(asset) : asset)),
    })
    expect(() =>
      readAssetIndex(
        withAsset((asset) => ({ ...asset, source: 'pack-ffffffffffff' })),
        'index.json',
      ),
    ).toThrow(/assets\[0\]\.source must be null or the id of a source listed in sources/)
    expect(() =>
      readAssetIndex(
        withAsset(({ source: _source, ...asset }) => asset),
        'index.json',
      ),
    ).toThrow(SdkValidationError)
    expect(() => readAssetIndex({ ...value, sources: [GAME, GAME] }, 'index.json')).toThrow(/sources\[1\]\.id/)
    expect(() => readAssetIndex({ ...value, sources: [] }, 'index.json')).toThrow(/at least one source/)
    expect(() => readAssetIndex({ ...value, sources: [{ ...PACK, name: '' }, GAME] }, 'index.json')).toThrow(
      /sources\[0\]\.name/,
    )
  })
})

describe('what the SDK ships', () => {
  it('holds the published schemas, byte for byte', async () => {
    const sdk = path.join(import.meta.dirname, '..', 'schemas')
    const published = path.join(import.meta.dirname, '..', '..', 'contracts', 'schemas')
    for (const file of Object.values(SCHEMA_FILES)) {
      expect(await readFile(path.join(sdk, file), 'utf8'), file).toBe(
        await readFile(path.join(published, file), 'utf8'),
      )
    }
  })

  it('reads the contracts index type through its own (checked by the compiler)', () => {
    const written: ContractIndex = JSON.parse(indexText(true)) as ContractIndex
    const read: AssetIndex = written
    expect(read.sources?.length).toBe(2)
  })
})
