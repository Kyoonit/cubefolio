// Wave U3: the one list of sizes (D-153), the sizes of a collection (collection.json 1.1), the sizes
// of an export (D-154, export.json 1.1), kept outputs (D-155) and the studio's stages (D-157).
import { describe, expect, it } from 'vitest'
import {
  BUILT_IN_EXPORT_PROFILES,
  collectionFormatVersion,
  CollectionProfileSchema,
  collectionSizes,
  DEFAULT_COLLECTION_PROFILE,
  ExportProfileSchema,
  exportManifestFormatVersion,
  exportProfileSizes,
  ExportSettingsSchema,
  FILE_FORMATS,
  isAscending,
  keptOutputKey,
  SIZE_PRESETS,
  sizeFolder,
  SIZE_FOLDER_PATTERN,
  SizeListSchema,
  sortedSizes,
  withExportSizes,
} from '../src/index.ts'
import { StudioSnapshotSchema } from '../src/ipc/index.ts'

describe('size presets', () => {
  it('are the nine sizes of the plan, ascending', () => {
    expect([...SIZE_PRESETS]).toEqual([16, 32, 48, 64, 128, 256, 512, 1024, 2048])
    expect(isAscending(SIZE_PRESETS)).toBe(true)
  })

  it('name the folder of a size', () => {
    expect(sizeFolder(16)).toBe('16px')
    expect(sizeFolder(2048)).toBe('2048px')
    expect(SIZE_FOLDER_PATTERN.test('128px')).toBe(true)
    expect(SIZE_FOLDER_PATTERN.test('0128px')).toBe(false)
    expect(SIZE_FOLDER_PATTERN.test('128')).toBe(false)
  })

  it('sorts and deduplicates', () => {
    expect(sortedSizes([128, 16, 64, 16])).toEqual([16, 64, 128])
  })

  it('lists two to nine sizes, ascending, each once, within the canvas bounds', () => {
    expect(SizeListSchema.safeParse([16, 32]).success).toBe(true)
    expect(SizeListSchema.safeParse([16]).success).toBe(false)
    expect(SizeListSchema.safeParse([32, 16]).success).toBe(false)
    expect(SizeListSchema.safeParse([16, 16]).success).toBe(false)
    expect(SizeListSchema.safeParse([8, 16]).success).toBe(false)
    expect(SizeListSchema.safeParse([16, 4096]).success).toBe(false)
    expect(SizeListSchema.safeParse([...SIZE_PRESETS, 4000]).success).toBe(false)
  })
})

describe('collection sizes (collection.json 1.1)', () => {
  const profile = (render: number, sizes?: number[]) => ({
    ...DEFAULT_COLLECTION_PROFILE,
    render: { ...DEFAULT_COLLECTION_PROFILE.render, size: render },
    ...(sizes === undefined ? {} : { sizes }),
  })

  it('accepts a profile without sizes, as 1.0 wrote it, and writes it 1.0', () => {
    const parsed = CollectionProfileSchema.parse(profile(512))
    expect('sizes' in parsed).toBe(false)
    expect(collectionSizes(parsed)).toEqual([512])
    expect(collectionFormatVersion(parsed)).toBe('1.0')
  })

  it('accepts sizes whose largest is the render size, and writes them 1.1', () => {
    const parsed = CollectionProfileSchema.parse(profile(128, [16, 32, 64, 128]))
    expect(collectionSizes(parsed)).toEqual([16, 32, 64, 128])
    expect(collectionFormatVersion(parsed)).toBe('1.1')
    // The latest collection.json is 1.3 since wave U6C (NeoForge mods, D-231); sizes alone still write 1.1.
    expect(FILE_FORMATS.collection.version).toBe('1.3')
  })

  it('refuses sizes whose largest is not the render size', () => {
    expect(CollectionProfileSchema.safeParse(profile(256, [16, 32, 64, 128])).success).toBe(false)
    expect(CollectionProfileSchema.safeParse(profile(64, [16, 32, 64, 128])).success).toBe(false)
  })
})

describe('export sizes (export.json 1.1)', () => {
  it('leaves the built-in profiles without a sizes field, as in 1.0', () => {
    for (const builtIn of BUILT_IN_EXPORT_PROFILES) expect('sizes' in builtIn).toBe(false)
    expect(JSON.stringify(ExportProfileSchema.parse({ name: 'web', size: 128 }))).not.toContain('sizes')
  })

  it('accepts several sizes with size left at source', () => {
    const parsed = ExportProfileSchema.parse({ name: 'small', sizes: [16, 32, 'source'] })
    expect(parsed.size).toBe('source')
    expect(exportProfileSizes(parsed)).toEqual([16, 32, 'source'])
  })

  it('refuses a size listed twice, a size given with sizes, and sprite sheets with several sizes', () => {
    expect(ExportProfileSchema.safeParse({ name: 'a', sizes: [16, 16] }).success).toBe(false)
    expect(ExportProfileSchema.safeParse({ name: 'a', size: 64, sizes: [16, 32] }).success).toBe(false)
    expect(
      ExportProfileSchema.safeParse({
        name: 'a',
        sizes: [32, 64],
        formats: ['png', 'json', 'sprites'],
        sprites: { tile: 64, columns: 32, maxSheetSize: 8192, groupBy: 'render' },
      }).success,
    ).toBe(false)
  })

  it('replaces the size of a profile with one size or several', () => {
    const web = ExportProfileSchema.parse({ name: 'web', size: 128 })
    const one = ExportProfileSchema.parse(withExportSizes(web, [64]))
    expect(one.size).toBe(64)
    expect('sizes' in one).toBe(false)
    const several = ExportProfileSchema.parse(withExportSizes(web, [16, 64]))
    expect(several.size).toBe('source')
    expect(several.sizes).toEqual([16, 64])
    const back = ExportProfileSchema.parse(withExportSizes(several, [256]))
    expect(back.size).toBe(256)
    expect('sizes' in back).toBe(false)
  })

  it('writes export.json 1.0 for one size and 1.1 for several', () => {
    expect(exportManifestFormatVersion(undefined)).toBe('1.0')
    expect(exportManifestFormatVersion([16, 32])).toBe('1.1')
    expect(FILE_FORMATS.exportManifest.version).toBe('1.1')
  })
})

describe('kept outputs (settings.json)', () => {
  const output = {
    library: 'D:\\Library',
    collectionId: 'vanilla-current',
    profile: 'web',
    destination: 'D:\\Exports\\web',
    zip: false,
    since: '2026-12-04T10:00:00Z',
    lastRun: null,
  }

  it('accepts a kept output and refuses the same destination twice, case ignored', () => {
    expect(ExportSettingsSchema.safeParse({ keptOutputs: [output] }).success).toBe(true)
    const twice = { ...output, destination: 'd:\\exports\\WEB' }
    expect(keptOutputKey(twice)).toBe(keptOutputKey(output))
    expect(ExportSettingsSchema.safeParse({ keptOutputs: [output, twice] }).success).toBe(false)
  })
})

describe('studio snapshot (wave U3)', () => {
  it('carries the stages and the tiles of the feed', () => {
    const snapshot = {
      state: 'rendering',
      operation: null,
      sessionId: 's-1',
      version: '26.3',
      agent: null,
      gpu: null,
      capabilities: null,
      startedAt: null,
      updatedAt: '2026-12-04T10:00:00Z',
      progress: null,
      stages: { render: 'running', check: 'pending', integrate: 'pending', export: 'none' },
      recent: [
        {
          key: 'inventory/minecraft:stone',
          sessionId: 's-1',
          file: 'images/stone.png',
          at: '2026-12-04T10:00:00Z',
          seq: 1,
          render: 'inventory',
          category: null,
          source: 'vanilla',
        },
      ],
      errors: [],
      logTail: [],
      lastError: null,
      resumable: null,
    }
    const parsed = StudioSnapshotSchema.safeParse(snapshot)
    expect(parsed.success, parsed.error?.message).toBe(true)
    expect(
      StudioSnapshotSchema.safeParse({ ...snapshot, stages: { ...snapshot.stages, check: 'later' } }).success,
    ).toBe(false)
    // Wave U6A: a tile of a collection rendered with resource packs; an unknown source is refused.
    const tileWith = (source: string) => ({
      ...snapshot,
      recent: snapshot.recent.map((tile) => ({ ...tile, source })),
    })
    expect(StudioSnapshotSchema.safeParse(tileWith('resource-packs')).success).toBe(true)
    expect(StudioSnapshotSchema.safeParse(tileWith('mods')).success).toBe(false)
  })
})
