// Wave U7: the contracts of the shared render cache (D-235), the comparator's image columns (D-236), the
// explorer's provenance and filters (D-237, D-240), export.json 1.2 (D-238) and the history's
// environment changes (D-239).
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  CACHE_PARTS,
  CacheStatusSchema,
  ExportEnvironmentSchema,
  exportManifestFormatVersion,
  exportManifestSchemaText,
  FILE_FORMATS,
  FileImageChangeSchema,
  RenderCacheBucketSchema,
  RenderCacheKeySchema,
  updatePlanFormatVersion,
  VersionsDiffSchema,
} from '../src/index.ts'
import { ExplorerFiltersSchema, EXPLORER_SOURCE_KINDS } from '../src/ipc/workflows.ts'

const sha = (c: string) => c.repeat(64)
const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')

describe('export.json 1.2 (D-238)', () => {
  it('copies the schema of mas.export 1.1 exactly into an export without environment', () => {
    // SHA-256 of packages/contracts/schemas/export-manifest-v1.schema.json at b6d834b (wave U6C).
    expect(sha256(exportManifestSchemaText(false))).toBe(
      '2dfddae85f8cf8c198b8ce7a26435cbb049f5a224542c248c65cd54df8b47f75',
    )
    expect(exportManifestSchemaText(true)).toContain('"environment"')
  })

  it('writes 1.2 only with an environment', () => {
    const environment = { modLoader: null, resourcePacks: [{ sha256: sha('a'), name: 'Pack' }], mods: [] }
    expect(exportManifestFormatVersion(undefined)).toBe('1.0')
    expect(exportManifestFormatVersion([16, 32])).toBe('1.1')
    expect(exportManifestFormatVersion(undefined, environment)).toBe('1.2')
    expect(exportManifestFormatVersion([16, 32], environment)).toBe('1.2')
    expect(FILE_FORMATS.exportManifest.version).toBe('1.2')
  })

  it('refuses an empty environment and a loader without mods', () => {
    expect(ExportEnvironmentSchema.safeParse({ modLoader: null, resourcePacks: [], mods: [] }).success).toBe(false)
    expect(
      ExportEnvironmentSchema.safeParse({
        modLoader: 'fabric',
        resourcePacks: [{ sha256: sha('a'), name: 'P' }],
        mods: [],
      }).success,
    ).toBe(false)
    expect(
      ExportEnvironmentSchema.safeParse({
        modLoader: 'neoforge',
        resourcePacks: [],
        mods: [{ sha256: sha('b'), name: 'M' }],
      }).success,
    ).toBe(true)
  })
})

describe('render cache (D-235)', () => {
  const key = {
    minecraftVersion: '1.21.4',
    render: 'inventory',
    settingsDigest: sha('1'),
    agent: { family: 'fabric-1.21.2-1.21.4', agentVersion: '0.9.0', renderRevision: 1, jarSha256: sha('2') },
    loader: { kind: 'fabric', version: '0.17.2' },
    environment: { resourcePacks: [], mods: [] },
  }

  it('reads a bucket', () => {
    expect(RenderCacheKeySchema.parse(key)).toEqual(key)
    const bucket = {
      format: 'mas.render-cache-bucket',
      formatVersion: '1.0',
      bucketId: sha('3'),
      key,
      createdAt: '2026-12-05T20:00:00.000Z',
      updatedAt: '2026-12-05T20:00:00.000Z',
      refused: null,
      entries: {
        [sha('4')]: {
          sha256: sha('5'),
          width: 64,
          height: 64,
          key: 'inventory/minecraft:stone',
          storedAt: '2026-12-05T20:00:00.000Z',
        },
      },
    }
    expect(RenderCacheBucketSchema.safeParse(bucket).success).toBe(true)
  })

  it('is a cache part of its own', () => {
    expect(CACHE_PARTS).toContain('renders')
  })

  it('is described in mas cache status --json', () => {
    const status = { schema: 1, dataDir: 'C:/data', parts: [], totalBytes: 0 }
    const renders = { buckets: 2, refusedBuckets: 0, entries: 10, images: 9, bytes: 1024, locked: false }
    expect(CacheStatusSchema.safeParse(status).success).toBe(false)
    expect(CacheStatusSchema.safeParse({ ...status, renders }).success).toBe(true)
  })

  it('writes an update plan 1.1 only when it used the cache', () => {
    expect(updatePlanFormatVersion({})).toBe('1.0')
    expect(updatePlanFormatVersion({ cache: { bucketIds: [sha('3')], checkKeys: [], mismatches: [] } })).toBe('1.1')
    expect(FILE_FORMATS.updatePlan.version).toBe('1.1')
  })
})

describe('comparator columns (D-236)', () => {
  const facts = { width: 16, height: 16, alpha: 'cutout' as const }

  it('compares both sides only when both are known', () => {
    expect(
      FileImageChangeSchema.safeParse({
        before: facts,
        after: { ...facts, width: 32 },
        dimensions: 'changed',
        transparency: 'same',
        problem: null,
      }).success,
    ).toBe(true)
    expect(
      FileImageChangeSchema.safeParse({
        before: null,
        after: facts,
        dimensions: 'same',
        transparency: null,
        problem: null,
      }).success,
    ).toBe(false)
  })

  it('keeps a diff without image facts readable (mas versions diff before U7)', () => {
    const summary = {
      version: '26.4-snapshot-2',
      against: '26.4-snapshot-1',
      comparedAt: '2026-12-05T20:00:00.000Z',
      class: 'modified',
      visual: { added: 0, modified: 1, removed: 0 },
      groups: [{ group: 'textures', added: 0, modified: 1, removed: 0 }],
      other: { added: 0, modified: 0, removed: 0 },
      adaptation: [],
    }
    const diff = { schema: 1, summary, files: [{ path: 'minecraft/textures/block/stone.png', change: 'modified' }] }
    expect(VersionsDiffSchema.safeParse(diff).success).toBe(true)
  })
})

describe('explorer filters (D-240)', () => {
  it('takes namespace, source kind, source, mod and version', () => {
    expect(EXPLORER_SOURCE_KINDS).toEqual(['game', 'resource-pack', 'mod', 'code'])
    const filters = {
      namespaces: ['minecraft', 'gems'],
      sourceKinds: ['mod', 'code'],
      sources: ['pack-0123456789ab'],
      mods: [sha('c')],
      renderedWith: ['1.21.1'],
    }
    expect(ExplorerFiltersSchema.parse(filters)).toEqual(filters)
    expect(ExplorerFiltersSchema.safeParse({ namespaces: [] }).success).toBe(false)
  })
})
