// Fabric mods as sources (wave U6B, D-224, SDK 1.3.0): `mod` is a known kind, its id is `mod-` and the
// first 12 hexadecimal digits of the jar's SHA-256, it sits between the packs and the game, and the
// elements of a mod's namespace are read like the game's. The index of a collection with mods alone
// is 1.1 too (its sources are the mods and the game). Synthetic JSON written by the @mas/contracts
// functions (which validate it); no image is read.
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  ASSET_SOURCE_KINDS as CONTRACT_SOURCE_KINDS,
  type AssetRecord,
  modSourceId,
  packSourceId,
  stringifyAssetIndex,
} from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import { ASSET_SOURCE_KINDS, GAME_SOURCE_ID, openLibrary, readAssetIndex, SDK_VERSION } from '../src/index.ts'

const HASH = 'b'.repeat(64)
const PACK_SHA = '0123456789abcdef'.repeat(4)
const MOD_SHA = 'a1c2e3f405162738495a6b7c8d9e0f1a2b3c4d5e6f708192a3b4c5d6e7f80912'
const PACK = { id: packSourceId(PACK_SHA), kind: 'resource-pack', name: 'Magenta', sha256: PACK_SHA }
const MOD = { id: modSourceId(MOD_SHA), kind: 'mod', name: 'Example Blocks', sha256: MOD_SHA }
const GAME = { id: GAME_SOURCE_ID, kind: 'game', name: 'Minecraft 1.21.4', sha256: null }

function block(id: string, order: number): AssetRecord {
  const [namespace, name] = id.split(':') as [string, string]
  return {
    key: `inventory/${id}`,
    id,
    type: 'block',
    render: 'inventory',
    category: 'blocks',
    variant: null,
    variantProps: null,
    name,
    names: { en_us: name },
    path: namespace === 'minecraft' ? `blocks/${name}.png` : `blocks/${namespace}/${name}.png`,
    width: 64,
    height: 64,
    contentBox: { x: 0, y: 0, w: 64, h: 64 },
    transparent: false,
    sha256: HASH,
    pixelHash: `sha256:${HASH}`,
    creative: { in: true, tabs: ['building_blocks'], order },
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
}

/** index.json of a collection rendered with mods (and a pack when `withPack`), as Cubefolio writes it. */
function modIndexText(withPack: boolean): string {
  return stringifyAssetIndex({
    format: 'mas.asset-index',
    formatVersion: '1.1',
    generator: { name: 'cubefolio-test', version: '1.0.0' },
    generatedAt: '2026-12-05T10:00:00Z',
    collection: { id: 'modded', name: 'Modded', kind: 'snapshot', minecraftVersion: '1.21.4', revision: 1 },
    render: { size: 64, supersample: 1, background: 'transparent', glint: 'off' },
    sources: withPack ? [PACK, MOD, GAME] : [MOD, GAME],
    counts: { total: 3, byType: { block: 3 }, byCategory: { blocks: 3 } },
    assets: [
      { ...block('minecraft:stone', 1), source: withPack ? PACK.id : GAME_SOURCE_ID },
      { ...block('minecraft:dirt', 2), source: GAME_SOURCE_ID },
      { ...block('exampleblocks:marble', 3), source: MOD.id },
    ],
  })
}

async function libraryFolder(text: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'cubefolio-sdk-mods-'))
  await writeFile(path.join(dir, 'index.json'), text)
  return dir
}

describe('index.json 1.1: mod sources (SDK 1.3.0)', () => {
  it('knows the kind mod, as the contracts do', () => {
    // 1.3.0 added the kind; 1.4.0 (wave U7) keeps it.
    expect(SDK_VERSION).toBe('1.4.0')
    expect([...ASSET_SOURCE_KINDS]).toEqual([...CONTRACT_SOURCE_KINDS])
    expect(ASSET_SOURCE_KINDS).toContain('mod')
    expect(MOD.id).toBe('mod-a1c2e3f40516')
  })

  it('reads the packs, then the mods, then the game, and a mod namespace like the game', async () => {
    const lib = await openLibrary(await libraryFolder(modIndexText(true)))
    expect(lib.formatVersion).toBe('1.1')
    expect(lib.sources?.map((source) => source.kind)).toEqual(['resource-pack', 'mod', 'game'])
    expect(lib.sources?.[1]).toEqual(MOD)
    const marble = lib.icon('exampleblocks:marble')
    if (marble === undefined) throw new Error('exampleblocks:marble is not in the index')
    expect(marble.path).toBe('blocks/exampleblocks/marble.png')
    expect(lib.resolve(marble)).toBe(path.join(lib.dir, 'blocks', 'exampleblocks', 'marble.png'))
    expect(lib.sourceOf(marble)).toEqual(MOD)
    expect(lib.sourceOf(lib.icon('minecraft:stone') ?? {})?.kind).toBe('resource-pack')
    expect(lib.filter({ category: 'blocks' }).map((asset) => asset.id)).toContain('exampleblocks:marble')
  })

  it('reads a collection with mods alone: the mods and the game', async () => {
    const lib = await openLibrary(await libraryFolder(modIndexText(false)))
    expect(lib.sources).toEqual([MOD, GAME])
    expect(lib.sourceOf(lib.icon('minecraft:stone') ?? {})).toEqual(GAME)
    expect(lib.sourceOf(lib.icon('exampleblocks:marble') ?? {})?.name).toBe('Example Blocks')
  })

  it('refuses an element whose source names a mod the index does not list', () => {
    const value = JSON.parse(modIndexText(false)) as Record<string, unknown>
    const assets = (value['assets'] as Record<string, unknown>[]).map((asset) =>
      asset['id'] === 'exampleblocks:marble' ? { ...asset, source: modSourceId('f'.repeat(64)) } : asset,
    )
    expect(() => readAssetIndex({ ...value, assets }, 'index.json')).toThrow(
      /source must be null or the id of a source listed in sources/,
    )
  })
})
