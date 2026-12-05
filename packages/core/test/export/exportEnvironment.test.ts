// export.json 1.2 (wave U7, D-238): an export of a collection rendered with resource packs or mods says
// so in `environment` (packs top first, mods by SHA-256, the loader of the mods) and copies the published
// schema; an export of a collection of the game alone keeps every byte it had before the wave (export.json
// 1.0 or 1.1, the schema of mas.export 1.1, counts.bytes). Synthetic images only.
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import {
  COLLECTION_MANIFEST_FILE,
  type CollectionManifest,
  collectionFormatVersion,
  exportManifestSchemaText,
  type History,
  type HistoryOperation,
  HistorySchema,
  metadataFilePath,
  parseExportManifest,
} from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import { ExportError } from '../../src/export/exportError.ts'
import { planExport } from '../../src/export/exporter.ts'
import { appendHistory } from '../../src/library/history.ts'
import { readCollectionManifest, runExport, runTransaction } from '../../src/index.ts'
import { exportFixture, type ExportFixture, exportOptions, filesOf, profileOf, readText } from './exportFixture.ts'

const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex')
/** SHA-256 of packages/contracts/schemas/export-manifest-v1.schema.json at b6d834b (before the wave). */
const SCHEMA_1_1_SHA256 = '2dfddae85f8cf8c198b8ce7a26435cbb049f5a224542c248c65cd54df8b47f75'
const SCHEMA = 'schema/export-manifest-v1.schema.json'

const PACK_TOP = { sha256: 'f'.repeat(64), name: 'Shiny', allowIncompatible: false }
const PACK_BOTTOM = { sha256: '1'.repeat(64), name: 'Old pack', allowIncompatible: true }
const MOD_B = { sha256: 'b'.repeat(64), name: 'Better Mod' }
const MOD_A = { sha256: 'a'.repeat(64), name: 'Another Mod' }

/** Rewrites the fixture's collection.json with `change` applied to its profile. */
async function withProfile(
  fixture: ExportFixture,
  change: (profile: CollectionManifest['profile']) => CollectionManifest['profile'],
): Promise<void> {
  const manifest = await readCollectionManifest(fixture.collectionDir)
  const profile = change(manifest.profile)
  const next = { ...manifest, formatVersion: collectionFormatVersion(profile), profile }
  await runTransaction(fixture.collectionDir, {
    operation: 'metadata',
    steps: [{ op: 'write', to: COLLECTION_MANIFEST_FILE, data: `${JSON.stringify(next, null, 2)}\n` }],
  })
}

/** Appends to the collection's history one line per operation, a minute apart, in this order. */
async function withHistory(fixture: ExportFixture, operations: readonly HistoryOperation[]): Promise<void> {
  const file = path.join(fixture.collectionDir, ...metadataFilePath('history').split('/'))
  let history: History | null = null
  try {
    history = HistorySchema.parse(JSON.parse(await readFile(file, 'utf8')))
  } catch {
    history = null
  }
  operations.forEach((operation, position) => {
    history = appendHistory(history, {
      at: new Date(Date.UTC(2026, 11, 2, 10, position)).toISOString(),
      operation,
      revision: 1,
      minecraftVersion: '1.21.4',
      report: null,
      summary: `${operation} (test)`,
    })
  })
  await runTransaction(fixture.collectionDir, {
    operation: 'metadata',
    steps: [{ op: 'write', to: metadataFilePath('history'), data: `${JSON.stringify(history, null, 2)}\n` }],
  })
}

async function exported(fixture: ExportFixture, name: string, sizes?: (number | 'source')[]) {
  const profile = profileOf({
    name: 'p',
    ...(sizes === undefined ? { size: 64 } : { size: 'source', sizes }),
    formats: ['png', 'json'],
  })
  const options = exportOptions(fixture, profile, name)
  await runExport({ ...options, replace: false })
  const text = await readText(options.destination, 'export.json')
  return { dir: options.destination, text, manifest: parseExportManifest(JSON.parse(text)) }
}

/** The bytes of every file but export.json: what counts.bytes says. */
async function bytesOf(dir: string): Promise<number> {
  let total = 0
  for (const file of await filesOf(dir)) {
    if (file !== 'export.json') total += (await readFile(path.join(dir, ...file.split('/')))).length
  }
  return total
}

describe('export.json of a collection of the game alone (D-238)', () => {
  it('keeps the bytes of before the wave: 1.0, no environment, the schema of 1.1', async () => {
    const fixture = await exportFixture(64)
    const { dir, text, manifest } = await exported(fixture, 'vanilla')
    expect(manifest.formatVersion).toBe('1.0')
    expect(text).not.toContain('"environment"')
    const schema = await readText(dir, SCHEMA)
    expect(sha256(schema)).toBe(SCHEMA_1_1_SHA256)
    expect(manifest.counts.bytes).toBe(await bytesOf(dir))
    // The bytes of export.json for this fixture. Before the wave the exporter wrote the same object
    // (no field of it changed) with the schema copy above, whose length counts.bytes includes.
    expect(sha256(text)).toBe('18b8d603950149697a53ac927264e7f3f1a4f5be565368d88b99efc7dd8ac0c1')
  })

  it('keeps 1.1 for several sizes, without environment', async () => {
    const fixture = await exportFixture(64)
    const { dir, text, manifest } = await exported(fixture, 'several', [16, 'source'])
    expect(manifest.formatVersion).toBe('1.1')
    expect(text).not.toContain('"environment"')
    expect(sha256(await readText(dir, SCHEMA))).toBe(SCHEMA_1_1_SHA256)
    expect(manifest.counts.bytes).toBe(await bytesOf(dir))
  })
})

describe('an export after the packs or mods changed (D-238, ruling of review U7 I-2)', () => {
  it.each([
    ['packs added', [PACK_TOP]],
    ['packs removed', []],
  ] as const)(
    'is refused before writing anything when an environment line follows the last integration (%s)',
    async (_case, packs) => {
      const fixture = await exportFixture(64)
      await withProfile(fixture, (profile) => ({ ...profile, resourcePacks: [...packs] }))
      await withHistory(fixture, ['preview', 'integration', 'environment'])
      const profile = profileOf({ name: 'p', size: 64, formats: ['png', 'json'] })
      const options = exportOptions(fixture, profile, 'changed')
      const plan = await planExport(options)
      expect(plan.problems.map((problem) => problem.code)).toEqual(['environment-changed'])
      const error = await runExport({ ...options, replace: false }).catch((caught: unknown) => caught)
      expect(error).toBeInstanceOf(ExportError)
      expect((error as ExportError).problems.map((problem) => problem.code)).toEqual(['environment-changed'])
      expect(await filesOf(fixture.outDir)).toEqual([])
    },
  )

  it('keeps every byte of a collection of the game alone with no environment line', async () => {
    const fixture = await exportFixture(64)
    await withHistory(fixture, ['preview', 'integration'])
    const { text } = await exported(fixture, 'vanilla')
    expect(sha256(text)).toBe('18b8d603950149697a53ac927264e7f3f1a4f5be565368d88b99efc7dd8ac0c1')
  })
})

describe('export.json 1.2: the environment of the collection (D-238)', () => {
  it('lists the packs top first, without mods nor loader', async () => {
    const fixture = await exportFixture(64)
    await withProfile(fixture, (profile) => ({ ...profile, resourcePacks: [PACK_TOP, PACK_BOTTOM] }))
    const { dir, manifest } = await exported(fixture, 'packs')
    expect(manifest.formatVersion).toBe('1.2')
    expect(manifest.environment).toEqual({
      modLoader: null,
      resourcePacks: [
        { sha256: PACK_TOP.sha256, name: 'Shiny' },
        { sha256: PACK_BOTTOM.sha256, name: 'Old pack' },
      ],
      mods: [],
    })
    expect(await readText(dir, SCHEMA)).toBe(exportManifestSchemaText(true))
    expect(manifest.counts.bytes).toBe(await bytesOf(dir))
  })

  it('lists Fabric mods by SHA-256, with the loader, and works with several sizes', async () => {
    const fixture = await exportFixture(64)
    await withProfile(fixture, (profile) => ({ ...profile, mods: [MOD_B, MOD_A] }))
    const { manifest } = await exported(fixture, 'mods', [16, 'source'])
    expect(manifest.formatVersion).toBe('1.2')
    expect(manifest.sizes).toEqual([16, 64])
    expect(manifest.environment).toEqual({
      modLoader: 'fabric',
      resourcePacks: [],
      mods: [
        { sha256: MOD_A.sha256, name: 'Another Mod' },
        { sha256: MOD_B.sha256, name: 'Better Mod' },
      ],
    })
  })

  it('exports with the environment when the last integration follows the last environment change', async () => {
    const fixture = await exportFixture(64)
    await withProfile(fixture, (profile) => ({ ...profile, resourcePacks: [PACK_TOP] }))
    await withHistory(fixture, ['integration', 'environment', 'preview', 'integration'])
    const { manifest } = await exported(fixture, 'rendered-with')
    expect(manifest.environment?.resourcePacks).toEqual([{ sha256: PACK_TOP.sha256, name: 'Shiny' }])
  })

  it('names NeoForge as the loader of NeoForge mods, with packs', async () => {
    const fixture = await exportFixture(64)
    await withProfile(fixture, (profile) => ({
      ...profile,
      resourcePacks: [PACK_TOP],
      mods: [MOD_A],
      modLoader: 'neoforge',
    }))
    const { manifest } = await exported(fixture, 'neoforge')
    expect(manifest.environment).toEqual({
      modLoader: 'neoforge',
      resourcePacks: [{ sha256: PACK_TOP.sha256, name: 'Shiny' }],
      mods: [{ sha256: MOD_A.sha256, name: 'Another Mod' }],
    })
  })
})
