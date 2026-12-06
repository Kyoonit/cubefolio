// Wave U6A: the contracts of collection environments (D-210 to D-216): resource packs in
// collection.json 1.1, the sources of an image in index.json 1.1 and resource-graph.json 1.1, pack
// formats and compatibility verdicts. A collection without packs keeps the files of format 1.0.
import { describe, expect, it } from 'vitest'
import {
  assetIndexFormatVersion,
  AssetIndexSchema,
  assetSourcesProblems,
  AssetSourcesSchema,
  MAX_ASSET_SOURCES,
  collectionFormatVersion,
  CollectionProfileSchema,
  comparePackFormats,
  DEFAULT_COLLECTION_PROFILE,
  FILE_FORMATS,
  HISTORY_OPERATIONS,
  MAX_RESOURCE_PACKS,
  PackCompatibilitySchema,
  PACK_FORMAT_CEILING,
  packFormatInRange,
  packFormatText,
  PackOverlaySchema,
  packSourceId,
  parseAssetIndex,
  resourceGraphFormatVersion,
  ResourceGraphSchema,
  verdictOfReason,
} from '../src/index.ts'

const SHA_A = 'a'.repeat(64)
const SHA_B = 'b'.repeat(64)
const pack = (sha256: string, name = 'Pack') => ({ sha256, name, allowIncompatible: false })

describe('the sources of an index', () => {
  // Independent review of wave U6A (F6): 32 packs replaced by 32 others while an image of each old
  // pack is kept (its render failed) gives 65 sources; the list used to stop at 64.
  const source = (i: number) => {
    // The id takes the first 12 digits: they differ from one source to the next.
    const sha256 = i.toString(16).padStart(12, '0') + 'c'.repeat(52)
    return { id: packSourceId(sha256), kind: 'resource-pack', name: `Pack ${i}`, sha256 }
  }
  const game = { id: 'minecraft', kind: 'game', name: 'Minecraft 1.21.4', sha256: null }

  it('holds the packs of two whole environments and the game, and has a bound', () => {
    expect(AssetSourcesSchema.safeParse([...Array.from({ length: 64 }, (_, i) => source(i + 1)), game]).success).toBe(
      true,
    )
    expect(
      AssetSourcesSchema.safeParse([...Array.from({ length: MAX_ASSET_SOURCES }, (_, i) => source(i + 1)), game])
        .success,
    ).toBe(false)
    expect(MAX_ASSET_SOURCES).toBeGreaterThanOrEqual(2 * MAX_RESOURCE_PACKS + 1)
  })
})

describe('collection.json 1.1: resource packs', () => {
  it('a profile without packs or sizes is still written 1.0', () => {
    expect(collectionFormatVersion(DEFAULT_COLLECTION_PROFILE)).toBe('1.0')
    expect(collectionFormatVersion({ ...DEFAULT_COLLECTION_PROFILE, resourcePacks: [pack(SHA_A)] })).toBe('1.1')
  })

  it('accepts packs top first, refuses one listed twice and more than the limit', () => {
    const two = { ...DEFAULT_COLLECTION_PROFILE, resourcePacks: [pack(SHA_A, 'Top'), pack(SHA_B, 'Below')] }
    expect(CollectionProfileSchema.parse(two).resourcePacks.map((p) => p.name)).toEqual(['Top', 'Below'])
    expect(CollectionProfileSchema.safeParse({ ...two, resourcePacks: [pack(SHA_A), pack(SHA_A)] }).success).toBe(false)
    const many = Array.from({ length: MAX_RESOURCE_PACKS + 1 }, (_, i) => pack(i.toString(16).padStart(64, '0')))
    expect(CollectionProfileSchema.safeParse({ ...two, resourcePacks: many }).success).toBe(false)
  })

  it('refuses a pack name with a control character', () => {
    expect(
      CollectionProfileSchema.safeParse({ ...DEFAULT_COLLECTION_PROFILE, resourcePacks: [pack(SHA_A, 'a\nb')] })
        .success,
    ).toBe(false)
  })
})

describe('sources', () => {
  const game = { id: 'minecraft', kind: 'game', name: 'Minecraft 1.21.4', sha256: null }
  const top = { id: packSourceId(SHA_A), kind: 'resource-pack', name: 'Top', sha256: SHA_A }

  it('names a pack after its SHA-256', () => {
    expect(packSourceId(SHA_A)).toBe('pack-aaaaaaaaaaaa')
    expect(() => packSourceId('xyz')).toThrow(RangeError)
  })

  it('lists the game exactly once, last', () => {
    expect(assetSourcesProblems([top, game])).toEqual([])
    expect(assetSourcesProblems([game, top])).toHaveLength(1)
    expect(assetSourcesProblems([top])).toHaveLength(1)
    expect(assetSourcesProblems([top, top, game])).toHaveLength(1)
    expect(assetSourcesProblems([{ ...top, id: 'pack-bbbbbbbbbbbb' }, game])).toHaveLength(1)
  })
})

describe('index.json 1.1', () => {
  const record = {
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
    width: 16,
    height: 16,
    contentBox: { x: 0, y: 0, w: 16, h: 16 },
    transparent: true,
    sha256: SHA_A,
    pixelHash: `sha256:${SHA_B}`,
    creative: { in: true, tabs: [], order: 1 },
    maxStackSize: 64,
    status: 'active',
    renderedWith: '1.21.4',
    verifiedWith: '1.21.4',
    addedIn: '1.21.4',
    updatedIn: null,
    removedIn: null,
    legacy: null,
    entity: null,
  }
  const index = {
    format: 'mas.asset-index',
    formatVersion: '1.0',
    generator: { name: 'Cubefolio', version: '1.0.0' },
    generatedAt: '2026-12-05T10:00:00+01:00',
    collection: { id: 'packs', name: 'Packs', kind: 'current', minecraftVersion: '1.21.4', revision: 1 },
    render: { size: 16, supersample: 1, background: 'transparent', glint: 'off' },
    counts: { total: 1, byType: { block: 1 }, byCategory: { blocks: 1 } },
    assets: [record],
  }
  const sources = [
    { id: 'pack-aaaaaaaaaaaa', kind: 'resource-pack', name: 'Top', sha256: SHA_A },
    { id: 'minecraft', kind: 'game', name: 'Minecraft 1.21.4', sha256: null },
  ]

  it('an index without sources is 1.0, with sources 1.1', () => {
    expect(assetIndexFormatVersion(AssetIndexSchema.parse(index))).toBe('1.0')
    expect(FILE_FORMATS.assetIndex.version).toBe('1.1')
    const withSources = {
      ...index,
      formatVersion: '1.1',
      sources,
      assets: [{ ...record, source: 'pack-aaaaaaaaaaaa' }],
    }
    expect(assetIndexFormatVersion(AssetIndexSchema.parse(withSources))).toBe('1.1')
  })

  it('needs a source on every element exactly when the index lists sources', () => {
    expect(AssetIndexSchema.safeParse({ ...index, sources }).success).toBe(false)
    expect(AssetIndexSchema.safeParse({ ...index, assets: [{ ...record, source: null }] }).success).toBe(false)
    expect(AssetIndexSchema.safeParse({ ...index, sources, assets: [{ ...record, source: 'pack-x' }] }).success).toBe(
      false,
    )
    expect(AssetIndexSchema.safeParse({ ...index, sources, assets: [{ ...record, source: null }] }).success).toBe(true)
  })

  it('a 1.0 reader rule still reads a 1.1 index (any 1.x)', () => {
    const withSources = { ...index, formatVersion: '1.1', sources, assets: [{ ...record, source: 'minecraft' }] }
    expect(parseAssetIndex(withSources).assets[0]?.source).toBe('minecraft')
  })
})

describe('resource-graph.json 1.1', () => {
  const graph = {
    format: 'mas.resource-graph',
    formatVersion: '1.0',
    minecraftVersion: '1.21.4',
    epoch: 'item-definitions',
    resources: { 'assets/minecraft/textures/block/stone.png': SHA_A },
    entries: {
      'inventory/minecraft:stone': {
        deps: ['assets/minecraft/textures/block/stone.png'],
        codeDriven: false,
        reason: null,
      },
    },
  }
  const sources = [
    { id: 'pack-aaaaaaaaaaaa', kind: 'resource-pack', name: 'Top', sha256: SHA_A },
    { id: 'minecraft', kind: 'game', name: 'Minecraft 1.21.4', sha256: null },
  ]

  it('is 1.0 without sources, 1.1 with them; sources and providers go together', () => {
    expect(resourceGraphFormatVersion(ResourceGraphSchema.parse(graph))).toBe('1.0')
    const providers = { 'assets/minecraft/textures/block/stone.png': ['pack-aaaaaaaaaaaa', 'minecraft'] }
    expect(resourceGraphFormatVersion(ResourceGraphSchema.parse({ ...graph, sources, providers }))).toBe('1.1')
    expect(ResourceGraphSchema.safeParse({ ...graph, sources }).success).toBe(false)
    expect(
      ResourceGraphSchema.safeParse({ ...graph, sources, providers: { 'assets/x.png': ['minecraft'] } }).success,
    ).toBe(false)
    expect(
      ResourceGraphSchema.safeParse({
        ...graph,
        sources,
        providers: { 'assets/minecraft/textures/block/stone.png': ['pack-unknown'] },
      }).success,
    ).toBe(false)
  })
})

describe('pack formats and verdicts', () => {
  it('orders and writes formats as the game does', () => {
    expect(comparePackFormats({ major: 22, minor: 0 }, { major: 34, minor: 0 })).toBeLessThan(0)
    expect(comparePackFormats({ major: 97, minor: 1 }, { major: 97, minor: 0 })).toBeGreaterThan(0)
    expect(packFormatText({ major: 22, minor: 0 })).toBe('22')
    expect(packFormatText({ major: 69, minor: 0 })).toBe('69.0')
    expect(packFormatText({ major: 97, minor: 1 })).toBe('97.1')
    // `max_format: 70` reads as any minor of 70; an end the game reads as "every later format" is kept
    // as the ceiling.
    expect(packFormatText({ major: 70, minor: PACK_FORMAT_CEILING })).toBe('70.*')
    expect(packFormatText({ major: PACK_FORMAT_CEILING, minor: 0 })).toBe('*')
    const range = { min: { major: 18, minor: 0 }, max: { major: 34, minor: 0 } }
    expect(packFormatInRange({ major: 22, minor: 0 }, range)).toBe(true)
    expect(packFormatInRange({ major: 46, minor: 0 }, range)).toBe(false)
  })

  it('ties each reason to its verdict', () => {
    expect(verdictOfReason('declared-range')).toBe('compatible')
    expect(verdictOfReason('older-format')).toBe('partial')
    expect(verdictOfReason('texture-packs')).toBe('incompatible')
    // 1.21.9 on: the game shows a pack.mcmeta it cannot validate as of unknown compatibility and loads
    // it once the player confirms.
    expect(verdictOfReason('unknown-format')).toBe('partial')
    const value = { verdict: 'compatible', reason: 'older-format', versionFormat: null, packFormats: null }
    expect(PackCompatibilitySchema.safeParse(value).success).toBe(false)
  })

  it('takes overlay folders as the game does, upper case included', () => {
    const overlay = (directory: string) => ({ directory, formats: null, formatRange: null })
    expect(PackOverlaySchema.safeParse(overlay('Overlay_1.21-a')).success).toBe(true)
    expect(PackOverlaySchema.safeParse(overlay('a/b')).success).toBe(false)
    expect(PackOverlaySchema.safeParse(overlay('')).success).toBe(false)
  })

  it('records environment changes in the history', () => {
    expect(HISTORY_OPERATIONS).toContain('environment')
  })
})
