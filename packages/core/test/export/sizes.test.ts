// Exports of several sizes (wave U3, D-154): one folder `<N>px/` per size, each size derived from
// the master directly, export.json 1.1 at the root; an export of one size stays byte for byte what
// mas.export 1.0 wrote. Synthetic images only (exportFixture.ts).
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import {
  ASSET_INDEX_PATH,
  manifestScope,
  parseAssetIndexJson,
  parseExportManifest,
  withExportSizes,
} from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import {
  decodePng,
  encodePng,
  ExportError,
  fittedSize,
  listArchiveEntries,
  planExport,
  readArchiveEntry,
  resizeToFit,
  runExport,
} from '../../src/index.ts'
import {
  exportFixture,
  type ExportFixture,
  exportOptions,
  filesOf,
  profileOf,
  readBytes,
  readText,
} from './exportFixture.ts'

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

/** Files and bytes of an export folder, export.json left out (what counts.files and counts.bytes hold). */
async function countsOf(dir: string): Promise<{ files: number; bytes: number }> {
  const files = (await filesOf(dir)).filter((file) => file !== 'export.json')
  let bytes = 0
  for (const file of files) bytes += (await readBytes(dir, file)).length
  return { files: files.length, bytes }
}

/** The master reduced straight to `side`, as an export must write it. */
function derived(fixture: ExportFixture, key: string, side: number): Uint8Array {
  const master = fixture.sources.get(key)
  if (master === undefined) throw new Error(`no master for ${key}`)
  const image = decodePng(master)
  if (Math.max(image.width, image.height) === side) return master
  return encodePng(resizeToFit(image, side))
}

async function refusal(promise: Promise<unknown>): Promise<ExportError> {
  try {
    await promise
  } catch (error) {
    if (error instanceof ExportError) return error
    throw error
  }
  throw new Error('expected an ExportError')
}

describe('an export of one size', () => {
  it('is written exactly as mas.export 1.0 wrote it: formatVersion 1.0, no sizes anywhere, the same files', async () => {
    const fixture = await exportFixture(256)
    const profile = profileOf({ name: 'web-like', size: 128, formats: ['png', 'json', 'csv', 'catalogue'] })
    const options = exportOptions(fixture, profile, 'one')
    const result = await runExport({ ...options, replace: false })
    const dir = options.destination

    expect(await filesOf(dir)).toEqual([
      'blocks/stone.png',
      'blockstates/stone_wall.png',
      'catalogue.html',
      'export.json',
      'index.csv',
      'index.json',
      'items/apple.png',
      'schema/asset-index-v1.schema.json',
      'schema/export-manifest-v1.schema.json',
    ])
    // export.json as mas.export 1.0 lays it out, key by key.
    const sourceIndex = await readFile(path.join(fixture.collectionDir, ...ASSET_INDEX_PATH.split('/')))
    const counts = await countsOf(dir)
    const expected = {
      format: 'mas.export',
      formatVersion: '1.0',
      generator: { name: 'cubefolio-test', version: '1.0.0' },
      exportedAt: '2026-12-04T10:00:00Z',
      collection: fixture.index.collection,
      sourceIndexSha256: sha256(sourceIndex),
      profile: {
        name: 'web-like',
        label: null,
        size: 128,
        layout: 'category',
        include: { types: null, renders: null, categories: null, statuses: ['active'], variants: true },
        formats: ['png', 'json', 'csv', 'catalogue'],
        zip: false,
        sprites: null,
        languages: null,
      },
      scope: manifestScope({ kind: 'collection' }),
      size: 128,
      counts: { assets: 3, files: counts.files, bytes: counts.bytes },
      contents: {
        index: 'index.json',
        csv: 'index.csv',
        sprites: null,
        catalogue: 'catalogue.html',
        schemas: ['schema/asset-index-v1.schema.json', 'schema/export-manifest-v1.schema.json'],
      },
    }
    const manifestText = await readText(dir, 'export.json')
    expect(manifestText).toBe(`${JSON.stringify(expected, null, 2)}\n`)
    expect(manifestText).not.toContain('"sizes"')
    expect(result.manifest.formatVersion).toBe('1.0')
    expect('sizes' in result.manifest).toBe(false)
    expect('sizes' in result.manifest.contents).toBe(false)

    // The images and the index of the root, as before: reduced from the master, paths of the layout.
    const indexText = await readText(dir, 'index.json')
    expect(indexText).not.toContain('"sizes"')
    const index = parseAssetIndexJson(indexText)
    for (const record of index.assets) {
      const bytes = await readBytes(dir, record.path)
      expect(Buffer.from(bytes).equals(Buffer.from(derived(fixture, record.key, 128)))).toBe(true)
      expect(record.sha256).toBe(sha256(bytes))
    }
  })

  it('is the same, file for file, when the one size comes through a list of sizes', async () => {
    const fixture = await exportFixture(256)
    const profile = profileOf({ name: 'p', size: 64, formats: ['png', 'json', 'csv'] })
    const direct = exportOptions(fixture, profile, 'direct')
    await runExport({ ...direct, replace: false })
    const viaList = exportOptions(fixture, profileOf(withExportSizes(profile, [64])), 'via-list')
    await runExport({ ...viaList, replace: false })
    const files = await filesOf(direct.destination)
    expect(await filesOf(viaList.destination)).toEqual(files)
    for (const file of files) {
      const a = await readBytes(direct.destination, file)
      const b = await readBytes(viaList.destination, file)
      expect(Buffer.from(a).equals(Buffer.from(b)), file).toBe(true)
    }
  })

  it('is what `source` and the collection size named together give', async () => {
    const fixture = await exportFixture(64)
    const profile = profileOf({ name: 'p', sizes: ['source', 64] })
    const plan = await planExport(exportOptions(fixture, profile, 'plan'))
    expect(plan.problems).toEqual([])
    expect(plan.size).toBe(64)
    expect(plan.sizes).toBeNull()
    const result = await runExport({ ...exportOptions(fixture, profile, 'same'), replace: false })
    expect(result.manifest.formatVersion).toBe('1.0')
    expect(result.manifest.profile.size).toBe(64)
    expect(result.manifest.profile.sizes).toBeUndefined()
    expect(await filesOf(result.destination)).toContain('index.json')
  })
})

describe('an export of several sizes', () => {
  it('writes one folder per size, ascending, each derived from the master, and export.json 1.1 last', async () => {
    const fixture = await exportFixture(256)
    // Given in any order, `source` among them: resolved to 256, sorted.
    const profile = profileOf({
      name: 'several',
      sizes: [64, 'source', 16],
      formats: ['png', 'json', 'csv', 'catalogue'],
    })
    const options = exportOptions(fixture, profile, 'several')
    const progress: { done: number; total: number }[] = []
    const result = await runExport({ ...options, replace: false, onProgress: (p) => progress.push(p) })
    const dir = options.destination

    const perSize = (n: number) => [
      `${String(n)}px/blocks/stone.png`,
      `${String(n)}px/blockstates/stone_wall.png`,
      `${String(n)}px/catalogue.html`,
      `${String(n)}px/index.csv`,
      `${String(n)}px/index.json`,
      `${String(n)}px/items/apple.png`,
    ]
    expect(await filesOf(dir)).toEqual([
      ...perSize(16),
      ...perSize(256),
      ...perSize(64),
      'export.json',
      'schema/asset-index-v1.schema.json',
      'schema/export-manifest-v1.schema.json',
    ])

    const manifest = parseExportManifest(JSON.parse(await readText(dir, 'export.json')))
    expect(manifest.formatVersion).toBe('1.1')
    expect(manifest.size).toBe(256)
    expect(manifest.sizes).toEqual([16, 64, 256])
    expect(manifest.counts).toEqual({ assets: 3, ...(await countsOf(dir)) })
    expect(manifest.contents).toEqual({
      index: null,
      csv: null,
      sprites: null,
      catalogue: null,
      schemas: ['schema/asset-index-v1.schema.json', 'schema/export-manifest-v1.schema.json'],
      sizes: [16, 64, 256].map((n) => ({
        size: n,
        folder: `${String(n)}px`,
        index: `${String(n)}px/index.json`,
        csv: `${String(n)}px/index.csv`,
        catalogue: `${String(n)}px/catalogue.html`,
      })),
    })
    expect(result.manifest).toEqual(manifest)
    // The contract ties contents.sizes to sizes: same sizes, same order, each in its <N>px folder.
    const raw = JSON.parse(await readText(dir, 'export.json')) as typeof manifest
    const listed = raw.contents.sizes ?? []
    const swapped = { ...raw, contents: { ...raw.contents, sizes: [listed[1], listed[0], listed[2]] } }
    expect(() => parseExportManifest(swapped)).toThrow(/contents\.sizes/)
    const renamed = {
      ...raw,
      contents: { ...raw.contents, sizes: listed.map((e) => ({ ...e, folder: `x${e.folder}` })) },
    }
    expect(() => parseExportManifest(renamed)).toThrow()

    // Each folder: its own index, paths relative to it, images derived straight from the master.
    for (const n of [16, 64, 256]) {
      const folder = path.join(dir, `${String(n)}px`)
      const index = parseAssetIndexJson(await readText(folder, 'index.json'))
      expect(index.assets.map((record) => record.path).sort()).toEqual([
        'blocks/stone.png',
        'blockstates/stone_wall.png',
        'items/apple.png',
      ])
      for (const record of index.assets) {
        const master = fixture.index.assets.find((source) => source.key === record.key)
        if (master === undefined) throw new Error(record.key)
        const bytes = await readBytes(folder, record.path)
        expect(
          Buffer.from(bytes).equals(Buffer.from(derived(fixture, record.key, n))),
          `${record.key} ${String(n)}`,
        ).toBe(true)
        expect({ width: record.width, height: record.height }).toEqual(fittedSize(master.width, master.height, n))
        expect(record.sha256).toBe(sha256(bytes))
      }
      expect(await readText(folder, 'index.csv')).toContain('blocks/stone.png')
      expect(await readText(folder, 'catalogue.html')).toContain('src="blocks/stone.png"')
    }
    // The master itself is copied as it is.
    const master = fixture.sources.get('inventory/minecraft:stone')
    expect(Buffer.from(await readBytes(dir, '256px/blocks/stone.png')).equals(Buffer.from(master ?? []))).toBe(true)

    // Progress covers every size of every element.
    expect(progress.at(-1)).toEqual({ done: 9, total: 9 })
    expect(progress.every((p) => p.total === 9)).toBe(true)
  })

  it('never cascades: a size is reduced from the master, not from the size above it', async () => {
    const fixture = await exportFixture(256)
    const profile = profileOf({ name: 'p', sizes: [48, 96] })
    const result = await runExport({ ...exportOptions(fixture, profile, 'cascade'), replace: false })
    const key = 'inventory/minecraft:apple'
    const written = await readBytes(result.destination, '48px/items/apple.png')
    expect(Buffer.from(written).equals(Buffer.from(derived(fixture, key, 48)))).toBe(true)
    const viaUpper = encodePng(resizeToFit(decodePng(derived(fixture, key, 96)), 48))
    // Two roundings in a row are not the one rounding of a direct reduction (non-integer ratios).
    expect(Buffer.from(written).equals(Buffer.from(viaUpper))).toBe(false)
    expect(result.manifest.size).toBe(96)
    expect(result.manifest.sizes).toEqual([48, 96])
  })

  it('reports one upscale problem per size larger than the master, naming the size and the render size needed', async () => {
    const fixture = await exportFixture(64)
    const profile = profileOf({ name: 'p', sizes: [32, 128, 256] })
    const plan = await planExport(exportOptions(fixture, profile, 'up'))
    const upscale = plan.problems.filter((problem) => problem.code === 'upscale')
    expect(upscale).toHaveLength(2)
    expect(upscale[0]?.message).toContain('smaller than 128 px, one of the sizes asked')
    expect(upscale[0]?.message).toContain('regenerate the collection at a render size of at least 128 px')
    expect(upscale[1]?.message).toContain('at least 256 px')
    expect(upscale[0]?.count).toBe(3)
    const error = await refusal(runExport({ ...exportOptions(fixture, profile, 'up'), replace: false }))
    expect(error.code).toBe('upscale')
  })

  it('is planned with every size: sides, files and bytes of each folder', async () => {
    const fixture = await exportFixture(128)
    const one = await planExport(exportOptions(fixture, profileOf({ name: 'p', size: 'source' }), 'p1'))
    const several = await planExport(
      exportOptions(
        fixture,
        profileOf({ name: 'p', sizes: [16, 32, 'source'], formats: ['png', 'json', 'csv'] }),
        'p2',
      ),
    )
    expect(one.sizes).toBeNull()
    expect(one.size).toBe(128)
    expect(several.problems).toEqual([])
    expect(several.size).toBe(128)
    expect(several.sizes).toEqual([16, 32, 128])
    // export.json, 2 schemas, then per size 3 images, index.json and index.csv.
    expect(several.files).toBe(1 + 2 + 3 * (3 + 2))
    expect(several.estimatedBytes).toBeGreaterThan(one.estimatedBytes)
    const result = await runExport({ ...exportOptions(fixture, several.profile, 'p3'), replace: false })
    expect(result.manifest.counts.files + 1).toBe(several.files)
  })

  it('writes the same tree into a ZIP file', async () => {
    const fixture = await exportFixture(64)
    const profile = profileOf({ name: 'p', sizes: [16, 64], zip: true })
    const plan = await planExport(exportOptions(fixture, profile, 'zipped', true))
    expect(plan.problems).toEqual([])
    expect(plan.files).toBe(1 + 2 + 2 * 4)
    const result = await runExport({ ...exportOptions(fixture, profile, 'zipped', true), replace: false })
    const entries = (await listArchiveEntries(result.destination)).filter((entry) => !entry.directory)
    expect(entries.map((entry) => entry.name).sort()).toEqual([
      '16px/blocks/stone.png',
      '16px/blockstates/stone_wall.png',
      '16px/index.json',
      '16px/items/apple.png',
      '64px/blocks/stone.png',
      '64px/blockstates/stone_wall.png',
      '64px/index.json',
      '64px/items/apple.png',
      'export.json',
      'schema/asset-index-v1.schema.json',
      'schema/export-manifest-v1.schema.json',
    ])
    const manifest = parseExportManifest(
      JSON.parse((await readArchiveEntry(result.destination, 'export.json')).toString('utf8')),
    )
    expect(manifest.sizes).toEqual([16, 64])
    expect(manifest.profile.zip).toBe(true)
    expect(entries.at(-1)?.name).toBe('export.json')
  })

  it('refuses sprite sheets: they are written by a profile of one size', async () => {
    const fixture = await exportFixture(64)
    const plan = await planExport(
      exportOptions(
        fixture,
        {
          ...profileOf({ name: 'p', size: 64, formats: ['png', 'json', 'sprites'], sprites: { tile: 16, columns: 4 } }),
          sizes: [16, 64],
        },
        'sprites',
      ),
    )
    expect(plan.problems.map((problem) => problem.code)).toEqual(['invalid-profile'])
    expect(plan.sizes).toBeNull()
  })
})
