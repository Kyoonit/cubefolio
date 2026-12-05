// The sources of an index (wave U6A, D-211): an index of the game alone stays 1.0 without any
// `sources` or `source`; with sources it is 1.1 and every element names the source whose file wins
// among the files it depends on (null without files); a pack that a kept image still comes from stays
// listed, before the game, after the collection dropped it.
import { type AssetRecord, type AssetSource, GAME_SOURCE_ID, packSourceId, stringifyAssetIndex } from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import { buildAssetIndex, buildAssetRecord, indexSources, recordSource } from '../../src/library/indexBuilder.ts'

const A = 'a'.repeat(64)
const B = 'b'.repeat(64)
const PACK_A = packSourceId(A)
const PACK_B = packSourceId(B)
const source = (sha256: string, name: string): AssetSource => ({
  id: packSourceId(sha256),
  kind: 'resource-pack',
  name,
  sha256,
})
const GAME: AssetSource = { id: GAME_SOURCE_ID, kind: 'game', name: 'Minecraft 1.21.4', sha256: null }

function record(id: string, extra: Partial<Pick<AssetRecord, 'source'>> = {}): AssetRecord {
  return {
    ...buildAssetRecord(
      {
        key: `inventory/minecraft:${id}`,
        id: `minecraft:${id}`,
        type: 'item',
        render: 'inventory',
        category: 'items',
        variant: null,
        variantProps: null,
        name: id,
        names: { en_us: id },
        path: `items/${id}.png`,
        creative: { in: true, tabs: ['minecraft:test'], order: 1 },
        maxStackSize: 64,
        legacy: null,
      },
      {
        width: 16,
        height: 16,
        contentBox: { x: 0, y: 0, w: 16, h: 16 },
        transparent: false,
        sha256: 'c'.repeat(64),
        pixelHash: `sha256:${'d'.repeat(64)}`,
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
    ),
    ...extra,
  }
}

const header = {
  collection: { id: 'packed', name: 'Packed', kind: 'custom', minecraftVersion: '1.21.4', revision: 1 },
  generator: { name: 'cubefolio-test', version: '1.0.0' },
  generatedAt: new Date('2026-12-05T10:00:00Z'),
  render: { size: 32, supersample: 1, glint: 'off' },
} as const

describe('the index of a collection', () => {
  it('is 1.0 without sources, with no sources or source field', () => {
    const index = buildAssetIndex({ ...header, assets: [record('apple')] })
    expect(index.formatVersion).toBe('1.0')
    expect(stringifyAssetIndex(index)).not.toMatch(/"sources?":/)
  })

  it('is 1.1 with sources, listed after render, and each element names its source', () => {
    const index = buildAssetIndex({
      ...header,
      sources: [source(A, 'Shiny'), GAME],
      assets: [record('apple', { source: PACK_A }), record('stick', { source: null })],
    })
    expect(index.formatVersion).toBe('1.1')
    expect(Object.keys(index)).toEqual([
      'format',
      'formatVersion',
      'generator',
      'generatedAt',
      'collection',
      'render',
      'sources',
      'counts',
      'assets',
    ])
    expect(index.assets.map((asset) => asset.source)).toEqual([PACK_A, null])
    expect(Object.keys(index.assets[0] as object).at(-1)).toBe('source')
  })

  it('refuses an element without a source next to sources, and a source not listed', () => {
    expect(() =>
      buildAssetIndex({ ...header, sources: [source(A, 'Shiny'), GAME], assets: [record('apple')] }),
    ).toThrow(/has no source/)
    expect(() =>
      buildAssetIndex({
        ...header,
        sources: [source(A, 'Shiny'), GAME],
        assets: [record('apple', { source: PACK_B })],
      }),
    ).toThrow(/not listed/)
    expect(() => buildAssetIndex({ ...header, assets: [record('apple', { source: GAME_SOURCE_ID })] })).toThrow(
      /lists no sources/,
    )
  })
})

describe('the source of an image', () => {
  const sources = [source(A, 'Top'), source(B, 'Below'), GAME]
  const providers = {
    'assets/minecraft/textures/item/apple.png': [PACK_B, GAME_SOURCE_ID],
    'assets/minecraft/textures/item/apple.png.mcmeta': [PACK_A, PACK_B],
    'assets/minecraft/models/item/apple.json': [PACK_B],
  }

  it('is null without files and the game when no pack holds them', () => {
    expect(recordSource([], providers, sources)).toBeNull()
    expect(recordSource(['assets/minecraft/items/apple.json'], providers, sources)).toBe(GAME_SOURCE_ID)
    expect(recordSource(['assets/minecraft/items/apple.json'], {}, [])).toBe(GAME_SOURCE_ID)
  })

  it('is the winner of highest priority among the files', () => {
    expect(recordSource(['assets/minecraft/textures/item/apple.png'], providers, sources)).toBe(PACK_B)
    expect(
      recordSource(
        [
          'assets/minecraft/items/apple.json',
          'assets/minecraft/textures/item/apple.png',
          'assets/minecraft/textures/item/apple.png.mcmeta',
        ],
        providers,
        sources,
      ),
    ).toBe(PACK_A)
  })
})

describe('the sources of an index', () => {
  const environment = [source(A, 'Top'), GAME]

  it('are those of the environment, the game last', () => {
    expect(
      indexSources({ environment, previous: undefined, named: [GAME_SOURCE_ID, null], version: '1.21.4' }),
    ).toEqual(environment)
  })

  it('keep a pack that a kept image still names, before the game; drop one nothing names', () => {
    const previous = [source(B, 'Old'), source(A, 'Top'), { ...GAME, name: 'Minecraft 1.21.3' }]
    expect(indexSources({ environment, previous, named: [PACK_B, PACK_A], version: '1.21.4' })).toEqual([
      source(A, 'Top'),
      source(B, 'Old'),
      GAME,
    ])
    expect(indexSources({ environment, previous, named: [PACK_A], version: '1.21.4' })).toEqual(environment)
  })

  it('name the game of the version when the environment is the game alone, and are absent with no pack left', () => {
    const previous = [source(B, 'Old'), GAME]
    expect(indexSources({ environment: undefined, previous, named: [PACK_B, null], version: '1.21.5' })).toEqual([
      source(B, 'Old'),
      { ...GAME, name: 'Minecraft 1.21.5' },
    ])
    expect(
      indexSources({ environment: undefined, previous, named: [GAME_SOURCE_ID, null], version: '1.21.5' }),
    ).toBeUndefined()
    expect(indexSources({ environment: undefined, previous: undefined, named: [], version: '1.21.5' })).toBeUndefined()
  })
})
