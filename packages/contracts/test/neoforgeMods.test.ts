// Wave U6C: the contracts of NeoForge mods (D-228 to D-232): the NeoForge record (mas.mod 1.1), the
// collection's mod loader (collection.json 1.3), the agents of a second loader, the new checks. A
// collection with Fabric mods or without mods keeps the files of formats 1.0 to 1.2, byte for byte.
import { describe, expect, it } from 'vitest'
import {
  AGENT_LOADERS,
  AgentsManifestSchema,
  collectionFormatVersion,
  collectionModLoader,
  CollectionProfileSchema,
  DEFAULT_COLLECTION_PROFILE,
  FILE_FORMATS,
  MOD_CHECK_RULES,
  ModImportRefusalSchema,
  modIdOf,
  ModRecordSchema,
  modRecordFormatVersion,
  ModSupportSchema,
  modVersionOf,
  NEOFORGE_BUILTIN_MOD_IDS,
  NestedModSchema,
  RENDERER_REPLACING_MOD_IDS,
} from '../src/index.ts'

const SHA_A = 'a'.repeat(64)
const SHA_B = 'b'.repeat(64)

const neoforge = {
  modLoader: 'javafml',
  loaderVersion: '[4,)',
  license: 'MIT',
  mods: [
    {
      modId: 'example_neo',
      version: '1.0.0',
      name: 'Example Neo',
      description: '',
      dependencies: [
        {
          modId: 'neoforge',
          type: 'required' as const,
          versionRange: '[21.1,)',
          ordering: 'NONE' as const,
          side: 'BOTH' as const,
          reason: null,
        },
        {
          modId: 'minecraft',
          type: 'required' as const,
          versionRange: '[1.21.1,1.21.2)',
          ordering: 'NONE' as const,
          side: 'BOTH' as const,
          reason: null,
        },
      ],
    },
  ],
  mixins: 1,
  accessTransformers: 0,
}

const record = {
  format: 'mas.mod',
  formatVersion: '1.1',
  sha256: SHA_A,
  fileName: 'example-neo-1.0.0.jar',
  name: 'Example Neo',
  importedAt: '2026-12-05T10:00:00.000Z',
  bytes: 1234,
  files: 12,
  loader: 'neoforge',
  neoforge,
  nested: [
    {
      path: ['META-INF/jarjar/lib.jar'],
      sha256: SHA_B,
      bytes: 100,
      fabric: null,
      neoforge: null,
      jarJar: { group: 'com.example', artifact: 'lib', version: '1.2.0', range: '[1.2,)' },
    },
  ],
  classVersion: { classMajor: 65, java: 21, file: 'com/example/Neo.class' },
  assetNamespaces: ['example_neo'],
  approvedAt: null,
}

describe('the NeoForge mod record (mas.mod 1.1)', () => {
  it('parses a NeoForge record, and names its id and version from its first [[mods]] entry', () => {
    const parsed = ModRecordSchema.parse(record)
    expect(parsed.loader).toBe('neoforge')
    expect(modIdOf(parsed)).toBe('example_neo')
    expect(modVersionOf(parsed)).toBe('1.0.0')
    expect(FILE_FORMATS.mod.version).toBe('1.1')
    expect(modRecordFormatVersion('neoforge')).toBe('1.1')
    expect(modRecordFormatVersion('fabric')).toBe('1.0')
  })

  it('refuses a record whose loader and metadata disagree, or a mod id FancyModLoader would refuse', () => {
    expect(ModRecordSchema.safeParse({ ...record, loader: 'fabric' }).success).toBe(false)
    expect(ModRecordSchema.safeParse({ ...record, loader: 'forge' }).success).toBe(false)
    const badId = { ...neoforge, mods: [{ ...neoforge.mods[0], modId: 'Example' }] }
    expect(ModRecordSchema.safeParse({ ...record, neoforge: badId }).success).toBe(false)
    const dashed = { ...neoforge, mods: [{ ...neoforge.mods[0], modId: 'example-neo' }] }
    expect(ModRecordSchema.safeParse({ ...record, neoforge: dashed }).success).toBe(false)
    // FML 5 and later accept dot-separated ids (ModInfo); a part still starts with a letter.
    const dotted = { ...neoforge, mods: [{ ...neoforge.mods[0], modId: 'example.neo' }] }
    expect(ModRecordSchema.safeParse({ ...record, neoforge: dotted }).success).toBe(true)
    const badDot = { ...neoforge, mods: [{ ...neoforge.mods[0], modId: 'example.9' }] }
    expect(ModRecordSchema.safeParse({ ...record, neoforge: badDot }).success).toBe(false)
    expect(ModRecordSchema.safeParse({ ...record, neoforge: { ...neoforge, mods: [] } }).success).toBe(false)
  })

  it('keeps a Fabric nested jar without the NeoForge fields', () => {
    const fabricNested = { path: ['META-INF/jars/lib.jar'], sha256: SHA_B, bytes: 100, fabric: null }
    expect(NestedModSchema.parse(fabricNested)).toEqual(fabricNested)
  })

  it('refuses a jar of two loaders with its own code', () => {
    const refusal = {
      file: 'C:\\mods\\both.jar',
      code: 'several-loaders',
      message: 'two loaders',
      loader: null,
      modId: null,
      detail: 'fabric.mod.json, META-INF/neoforge.mods.toml',
    }
    expect(ModImportRefusalSchema.safeParse(refusal).success).toBe(true)
  })
})

describe('collection.json 1.3: the mods loader', () => {
  const mods = [{ sha256: SHA_A, name: 'Example Neo' }]

  it('writes 1.3 only with NeoForge mods, and 1.2 with Fabric mods as before', () => {
    expect(FILE_FORMATS.collection.version).toBe('1.3')
    expect(collectionFormatVersion({ ...DEFAULT_COLLECTION_PROFILE, mods, modLoader: 'neoforge' })).toBe('1.3')
    expect(collectionFormatVersion({ ...DEFAULT_COLLECTION_PROFILE, mods })).toBe('1.2')
    expect(collectionFormatVersion(DEFAULT_COLLECTION_PROFILE)).toBe('1.0')
    expect(collectionModLoader({ modLoader: 'neoforge' })).toBe('neoforge')
    expect(collectionModLoader({})).toBe('fabric')
  })

  it('accepts modLoader only with mods, and only neoforge', () => {
    expect(
      CollectionProfileSchema.safeParse({ ...DEFAULT_COLLECTION_PROFILE, mods, modLoader: 'neoforge' }).success,
    ).toBe(true)
    expect(CollectionProfileSchema.safeParse({ ...DEFAULT_COLLECTION_PROFILE, modLoader: 'neoforge' }).success).toBe(
      false,
    )
    expect(
      CollectionProfileSchema.safeParse({ ...DEFAULT_COLLECTION_PROFILE, mods, modLoader: 'fabric' }).success,
    ).toBe(false)
    const parsed = CollectionProfileSchema.parse({ ...DEFAULT_COLLECTION_PROFILE, mods })
    expect('modLoader' in parsed).toBe(false)
  })
})

describe('agents of NeoForge', () => {
  it('knows neoforge as an agent loader', () => {
    expect(AGENT_LOADERS).toContain('neoforge')
    const manifest = {
      schema: 1,
      generatedAt: '2026-12-05T10:00:00.000Z',
      agents: [
        {
          family: 'neoforge-1.20.5-1.21.1',
          agentVersion: '0.5.0',
          renderRevision: 0,
          protocol: [1],
          gameVersions: ['1.21.1'],
          loader: { kind: 'neoforge', version: '21.1.268' },
          jar: { file: 'mas-agent-neoforge-1.20.5-1.21.1-0.5.0+1.21.1.jar', sha256: SHA_A, size: 1 },
        },
      ],
    }
    expect(AgentsManifestSchema.safeParse(manifest).success).toBe(true)
  })

  it('says which loaders a version takes mods with', () => {
    const support = {
      supported: true,
      family: 'neoforge-1.20.5-1.21.1',
      loader: { kind: 'neoforge', version: '21.1.268' },
      java: 21,
      modLoader: 'neoforge',
      loaders: [
        { kind: 'fabric', family: 'fabric-1.20.5-1.21.1', version: '0.20.1' },
        { kind: 'neoforge', family: 'neoforge-1.20.5-1.21.1', version: '21.1.268' },
      ],
    }
    expect(ModSupportSchema.safeParse(support).success).toBe(true)
    expect(ModSupportSchema.safeParse({ ...support, modLoader: 'forge' }).success).toBe(false)
  })
})

describe('checks of wave U6C', () => {
  it('refuses a mod of the other loader, an incompatible mod and a cycle; warns on a discouraged one', () => {
    expect(MOD_CHECK_RULES['wrong-loader']).toEqual({ level: 'error', effect: 'no-launch' })
    expect(MOD_CHECK_RULES.incompatible).toEqual({ level: 'error', effect: 'no-launch' })
    expect(MOD_CHECK_RULES['dependency-cycle']).toEqual({ level: 'error', effect: 'no-launch' })
    expect(MOD_CHECK_RULES.discouraged).toEqual({ level: 'warning', effect: 'may-differ' })
  })

  it('names NeoForge built-in mods and the renderers of NeoForge', () => {
    expect(NEOFORGE_BUILTIN_MOD_IDS).toEqual(['minecraft', 'neoforge'])
    for (const id of ['embeddium', 'oculus', 'sodium', 'iris', 'xenon']) {
      expect(RENDERER_REPLACING_MOD_IDS).toContain(id)
    }
  })
})
