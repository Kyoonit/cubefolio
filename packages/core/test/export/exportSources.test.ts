// The index of an export keeps the sources of the library's index (wave U6A, D-211, I-10): a
// collection rendered by the game alone exports index.json 1.0 exactly as before the wave; a
// collection with packs exports 1.1 with `sources` and each element's `source`. Synthetic images only.
import { createHash } from 'node:crypto'
import {
  ASSET_INDEX_PATH,
  type AssetSource,
  GAME_SOURCE_ID,
  packSourceId,
  parseAssetIndexJson,
  stringifyAssetIndex,
} from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import { buildExportIndex } from '../../src/export/exportIndex.ts'
import { buildAssetIndex, runExport, runTransaction } from '../../src/index.ts'
import { EXPORTED_AT, exportFixture, exportOptions, GENERATOR, profileOf, readText } from './exportFixture.ts'

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')
const A = 'a'.repeat(64)
const PACK: AssetSource = { id: packSourceId(A), kind: 'resource-pack', name: 'Shiny', sha256: A }
const GAME: AssetSource = { id: GAME_SOURCE_ID, kind: 'game', name: 'Minecraft 1.21.4', sha256: null }
const GAME_KEY = 'inventory/minecraft:apple'
const SOURCE_OF: Readonly<Record<string, string | null>> = {
  'inventory/minecraft:stone': PACK.id,
  [GAME_KEY]: GAME_SOURCE_ID,
  'blockstate/minecraft:stone_wall': null,
}

describe('the index of an export', () => {
  it('stays 1.0, byte for byte, for a collection rendered by the game alone', async () => {
    const fixture = await exportFixture(64)
    const options = exportOptions(fixture, profileOf({ name: 'p', size: 64, formats: ['png', 'json'] }), 'vanilla')
    await runExport({ ...options, replace: false })
    const text = await readText(options.destination, 'index.json')
    expect(parseAssetIndexJson(text).formatVersion).toBe('1.0')
    expect(text).not.toMatch(/"sources?":/)
    // The bytes the exporter wrote before the wave for this fixture (its index format was 1.0).
    expect(sha256(text)).toBe('aa6c8c5416f64c19fab231319a44e8f1ae7a41137c16e249d22bc6d6213ced4d')
  })

  it('keeps the sources and the source of each element, 1.1, for a collection with packs', async () => {
    const fixture = await exportFixture(64)
    const library = buildAssetIndex({
      collection: fixture.index.collection,
      generator: GENERATOR,
      generatedAt: new Date('2026-12-01T10:00:00Z'),
      render: fixture.index.render,
      sources: [PACK, GAME],
      assets: fixture.index.assets.map((asset) => ({ ...asset, source: SOURCE_OF[asset.key] ?? null })),
    })
    await runTransaction(fixture.collectionDir, {
      operation: 'metadata',
      steps: [{ op: 'write', to: ASSET_INDEX_PATH, data: stringifyAssetIndex(library) }],
    })
    const profile = profileOf({ name: 'p', size: 64, formats: ['png', 'json'] })

    const whole = exportOptions(fixture, profile, 'whole')
    await runExport({ ...whole, replace: false })
    const exported = parseAssetIndexJson(await readText(whole.destination, 'index.json'))
    expect(exported.formatVersion).toBe('1.1')
    expect(exported.sources).toEqual([PACK, GAME])
    expect(Object.fromEntries(exported.assets.map((asset) => [asset.key, asset.source]))).toEqual(SOURCE_OF)

    // A part of the collection: the environment is listed whole, even a pack no exported image names.
    const part = { ...exportOptions(fixture, profile, 'part'), scope: { kind: 'keys' as const, keys: [GAME_KEY] } }
    await runExport({ ...part, replace: false })
    const partial = parseAssetIndexJson(await readText(part.destination, 'index.json'))
    expect(partial.formatVersion).toBe('1.1')
    expect(partial.sources).toEqual([PACK, GAME])
    expect(partial.assets.map((asset) => [asset.key, asset.source])).toEqual([[GAME_KEY, GAME_SOURCE_ID]])
  })

  it('is built from the sources of the library index, when it has them', () => {
    const base = {
      collection: { id: 'c', name: 'C', kind: 'custom', minecraftVersion: '1.21.4', revision: 1 },
    } as const
    const render = { size: 64, supersample: 1, background: 'transparent', glint: 'off' } as const
    expect(buildExportIndex({ ...base, render }, [], GENERATOR, EXPORTED_AT).formatVersion).toBe('1.0')
    const withSources = buildExportIndex({ ...base, render, sources: [PACK, GAME] }, [], GENERATOR, EXPORTED_AT)
    expect(withSources.formatVersion).toBe('1.1')
    expect(withSources.sources).toEqual([PACK, GAME])
  })
})
