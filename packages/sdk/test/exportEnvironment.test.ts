// export.json 1.2 (wave U7, D-238, SDK 1.4.0): the SDK reads `environment` (the packs top first, the mods
// by SHA-256, their loader) when present, leaves it out of an export of the game alone, keeps a loader it
// does not know, and refuses an environment that breaks the format's rules. Synthetic JSON written by the
// @mas/contracts functions.
import { type ExportManifest as ContractManifest, stringifyExportManifest } from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import { type ExportEnvironment, readExportManifest, SDK_VERSION, SdkValidationError } from '../src/index.ts'

const HASH = 'a'.repeat(64)
const PACK = { sha256: 'f'.repeat(64), name: 'Shiny' }
const MOD = { sha256: 'b'.repeat(64), name: 'Better Mod' }

function manifestOf(environment?: ContractManifest['environment']): Record<string, unknown> {
  const manifest: ContractManifest = {
    format: 'mas.export',
    formatVersion: environment === undefined ? '1.0' : '1.2',
    generator: { name: 'cubefolio-test', version: '1.0.0' },
    exportedAt: '2026-12-05T10:00:00Z',
    collection: { id: 'modded', name: 'Modded', kind: 'custom', minecraftVersion: '1.21.4', revision: 2 },
    sourceIndexSha256: HASH,
    profile: {
      name: 'p',
      label: null,
      size: 64,
      layout: 'category',
      include: { types: null, renders: null, categories: null, statuses: ['active'], variants: true },
      formats: ['png', 'json'],
      zip: false,
      sprites: null,
      languages: null,
    },
    scope: { kind: 'collection', categories: null, keys: null },
    size: 64,
    counts: { assets: 1, files: 4, bytes: 1000 },
    contents: {
      index: 'index.json',
      csv: null,
      sprites: null,
      catalogue: null,
      schemas: ['schema/asset-index-v1.schema.json', 'schema/export-manifest-v1.schema.json'],
    },
    ...(environment === undefined ? {} : { environment }),
  }
  return JSON.parse(stringifyExportManifest(manifest)) as Record<string, unknown>
}

describe('export.json 1.2: environment', () => {
  it('reads the packs, the mods and their loader, frozen', () => {
    expect(SDK_VERSION).toBe('1.4.0')
    const read = readExportManifest(
      manifestOf({ modLoader: 'neoforge', resourcePacks: [PACK], mods: [MOD] }),
      'export.json',
    )
    expect(read.formatVersion).toBe('1.2')
    const environment: ExportEnvironment | undefined = read.environment
    expect(environment).toEqual({ modLoader: 'neoforge', resourcePacks: [PACK], mods: [MOD] })
    expect(Object.isFrozen(environment)).toBe(true)
    expect(Object.isFrozen(environment?.resourcePacks)).toBe(true)
    expect(Object.isFrozen(environment?.mods[0])).toBe(true)
  })

  it('reads packs alone (loader null), and gives no environment for the game alone', () => {
    const packs = readExportManifest(manifestOf({ modLoader: null, resourcePacks: [PACK], mods: [] }), 'export.json')
    expect(packs.environment).toEqual({ modLoader: null, resourcePacks: [PACK], mods: [] })
    const alone = readExportManifest(manifestOf(), 'export.json')
    expect(alone.formatVersion).toBe('1.0')
    expect('environment' in alone).toBe(false)
  })

  it('keeps a loader it does not know, and ignores unknown fields of the environment', () => {
    const value = manifestOf({ modLoader: 'fabric', resourcePacks: [], mods: [MOD] })
    const environment = { ...(value['environment'] as Record<string, unknown>), modLoader: 'quilt', later: 1 }
    const read = readExportManifest({ ...value, formatVersion: '1.5', environment }, 'export.json')
    expect(read.environment).toEqual({ modLoader: 'quilt', resourcePacks: [], mods: [MOD] })
  })

  it('refuses an empty environment, a loader without mods, mods without loader, a bad entry', () => {
    const value = manifestOf({ modLoader: 'fabric', resourcePacks: [PACK], mods: [MOD] })
    const read = (environment: unknown) => readExportManifest({ ...value, environment }, 'export.json')
    expect(() => read({ modLoader: null, resourcePacks: [], mods: [] })).toThrow(/environment/)
    expect(() => read({ modLoader: 'fabric', resourcePacks: [PACK], mods: [] })).toThrow(/environment\.modLoader/)
    expect(() => read({ modLoader: null, resourcePacks: [], mods: [MOD] })).toThrow(/environment\.modLoader/)
    expect(() => read({ modLoader: null, resourcePacks: [{ sha256: 'x', name: 'P' }], mods: [] })).toThrow(
      /environment\.resourcePacks\[0\]\.sha256/,
    )
    expect(() => read({ modLoader: 'fabric', resourcePacks: [], mods: [{ sha256: HASH, name: '' }] })).toThrow(
      /environment\.mods\[0\]\.name/,
    )
    expect(() => read('packs')).toThrow(SdkValidationError)
  })
})
