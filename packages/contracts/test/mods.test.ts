// Wave U6B: the contracts of Fabric mods (D-219 to D-227): mods in collection.json 1.2, the store's
// record, the checks before any launch, the source kind `mod` and the class of each element. A
// collection without mods keeps the files of format 1.0 or 1.1, byte for byte.
import { describe, expect, it } from 'vitest'
import {
  AssetSourcesSchema,
  assetSourcesProblems,
  collectionFormatVersion,
  CollectionProfileSchema,
  DEFAULT_COLLECTION_PROFILE,
  ELEMENT_ORIGINS,
  EnvironmentElementsSchema,
  FILE_FORMATS,
  hasEnvironment,
  hasMods,
  javaOfClassMajor,
  MAX_MODS,
  MOD_CHECK_CODES,
  MOD_CHECK_RULES,
  ModCheckSchema,
  ModChecksSchema,
  ModImportSchema,
  ModListSchema,
  ModRecordSchema,
  modSourceId,
  packSourceId,
  RENDERER_REPLACING_MOD_IDS,
  sortModRefs,
} from '../src/index.ts'
import { IPC_COMMANDS, OperationSnapshotSchema } from '../src/ipc/index.ts'

const SHA_A = 'a'.repeat(64)
const SHA_B = 'b'.repeat(64)
const SHA_C = 'c'.repeat(64)
const mod = (sha256: string, name = 'Mod') => ({ sha256, name })
const pack = (sha256: string) => ({ sha256, name: 'Pack', allowIncompatible: false })

const fabric = {
  id: 'example_mod',
  version: '1.0.0',
  name: 'Example Mod',
  description: '',
  environment: '*' as const,
  depends: { minecraft: ['~1.21.4'], fabricloader: ['>=0.16.0'] },
  recommends: {},
  suggests: {},
  breaks: {},
  conflicts: {},
  provides: [],
  jars: ['META-INF/jars/lib.jar'],
  entrypoints: ['main'],
  mixins: 0,
}

const record = {
  format: 'mas.mod',
  formatVersion: '1.0',
  sha256: SHA_A,
  fileName: 'example-mod-1.0.0.jar',
  name: 'Example Mod',
  importedAt: '2026-12-05T10:00:00.000Z',
  bytes: 1234,
  files: 12,
  loader: 'fabric',
  fabric,
  nested: [{ path: ['META-INF/jars/lib.jar'], sha256: SHA_B, bytes: 100, fabric: null }],
  classVersion: { classMajor: 65, java: 21, file: 'com/example/Mod.class' },
  assetNamespaces: ['example_mod'],
  approvedAt: null,
}

describe('collection.json 1.2: mods', () => {
  it('writes 1.2 only with mods, and keeps 1.0 and 1.1 otherwise', () => {
    // 1.3 since wave U6C (NeoForge mods, D-231); Fabric mods still write 1.2.
    expect(FILE_FORMATS.collection.version).toBe('1.3')
    expect(collectionFormatVersion(DEFAULT_COLLECTION_PROFILE)).toBe('1.0')
    expect(collectionFormatVersion({ ...DEFAULT_COLLECTION_PROFILE, resourcePacks: [pack(SHA_A)] })).toBe('1.1')
    expect(collectionFormatVersion({ ...DEFAULT_COLLECTION_PROFILE, mods: [] })).toBe('1.0')
    expect(collectionFormatVersion({ ...DEFAULT_COLLECTION_PROFILE, mods: [mod(SHA_A)] })).toBe('1.2')
    expect(
      collectionFormatVersion({ ...DEFAULT_COLLECTION_PROFILE, resourcePacks: [pack(SHA_B)], mods: [mod(SHA_A)] }),
    ).toBe('1.2')
  })

  it('a profile without mods has no mods key, so it parses to the same object as before', () => {
    const parsed = CollectionProfileSchema.parse(DEFAULT_COLLECTION_PROFILE)
    expect('mods' in parsed).toBe(false)
    expect(hasMods(parsed)).toBe(false)
    expect(hasEnvironment(parsed)).toBe(false)
    const modded = CollectionProfileSchema.parse({ ...DEFAULT_COLLECTION_PROFILE, mods: [mod(SHA_A)] })
    expect(hasMods(modded)).toBe(true)
    expect(hasEnvironment(modded)).toBe(true)
  })

  it('lists a mod once, at most MAX_MODS, and sorts by SHA-256', () => {
    expect(ModListSchema.safeParse([mod(SHA_A), mod(SHA_A)]).success).toBe(false)
    const many = Array.from({ length: MAX_MODS + 1 }, (_, i) => mod(i.toString(16).padStart(64, '0')))
    expect(ModListSchema.safeParse(many).success).toBe(false)
    expect(ModListSchema.safeParse(many.slice(0, MAX_MODS)).success).toBe(true)
    expect(sortModRefs([mod(SHA_C), mod(SHA_A), mod(SHA_B)]).map((ref) => ref.sha256)).toEqual([SHA_A, SHA_B, SHA_C])
  })
})

describe('the mod record (mas.mod 1.0)', () => {
  it('parses a record and refuses an id Fabric Loader would refuse', () => {
    // 1.1 since wave U6C (NeoForge records, D-230); a Fabric record is still written 1.0.
    expect(FILE_FORMATS.mod).toEqual({ format: 'mas.mod', version: '1.1' })
    expect(ModRecordSchema.safeParse(record).success).toBe(true)
    expect(ModRecordSchema.safeParse({ ...record, fabric: { ...fabric, id: 'Example' } }).success).toBe(false)
    expect(ModRecordSchema.safeParse({ ...record, fabric: { ...fabric, id: 'a' } }).success).toBe(false)
    expect(ModRecordSchema.safeParse({ ...record, loader: 'neoforge' }).success).toBe(false)
  })

  it('reads the Java release of a class file version', () => {
    expect(javaOfClassMajor(52)).toBe(8)
    expect(javaOfClassMajor(65)).toBe(21)
    expect(javaOfClassMajor(69)).toBe(25)
  })

  it('an import keeps some jars and refuses others with a code', () => {
    const result = {
      imported: [{ mod: record, alreadyPresent: false }],
      refused: [
        {
          file: 'C:\\mods\\neo.jar',
          code: 'loader-not-supported',
          message: 'a NeoForge mod',
          loader: 'neoforge',
          modId: 'neo',
          detail: null,
        },
      ],
    }
    expect(ModImportSchema.safeParse(result).success).toBe(true)
    const snapshot = {
      kind: 'mod-import',
      id: 'op-abcd',
      collectionId: null,
      state: 'succeeded',
      stage: 'importing',
      progress: null,
      startedAt: '2026-12-05T10:00:00.000Z',
      updatedAt: '2026-12-05T10:00:01.000Z',
      finishedAt: '2026-12-05T10:00:01.000Z',
      error: null,
      result,
    }
    expect(OperationSnapshotSchema.safeParse(snapshot).success).toBe(true)
  })
})

describe('mods as sources of an image', () => {
  const game = { id: 'minecraft', kind: 'game', name: 'Minecraft 1.21.4', sha256: null }

  it('names a mod after its SHA-256, between the packs and the game', () => {
    expect(modSourceId(SHA_A)).toBe('mod-aaaaaaaaaaaa')
    expect(() => modSourceId('nope')).toThrow(RangeError)
    const sources = [
      { id: packSourceId(SHA_B), kind: 'resource-pack', name: 'Pack', sha256: SHA_B },
      { id: modSourceId(SHA_A), kind: 'mod', name: 'Example Mod', sha256: SHA_A },
      game,
    ]
    expect(AssetSourcesSchema.safeParse(sources).success).toBe(true)
    expect(assetSourcesProblems([{ id: 'mod-x', kind: 'mod', name: 'M', sha256: null }, game])).toEqual([
      'mod mod-x has no sha256',
    ])
    expect(assetSourcesProblems([{ id: 'mod-bbbbbbbbbbbb', kind: 'mod', name: 'M', sha256: SHA_A }, game])).toEqual([
      'mod mod-bbbbbbbbbbbb is not named after its sha256 (mod-aaaaaaaaaaaa)',
    ])
  })
})

describe('checks before any launch', () => {
  const check = {
    code: 'missing-dependency',
    level: 'error',
    effect: 'no-launch',
    mod: { sha256: SHA_A, id: 'example_mod', name: 'Example Mod', version: '1.0.0' },
    file: 'example-mod-1.0.0.jar',
    subject: 'fabric-api',
    expected: '*',
    found: null,
  }

  it('gives every code a level and an effect, and a check follows them', () => {
    expect(Object.keys(MOD_CHECK_RULES).sort()).toEqual([...MOD_CHECK_CODES].sort())
    expect(ModCheckSchema.safeParse(check).success).toBe(true)
    expect(ModCheckSchema.safeParse({ ...check, level: 'warning' }).success).toBe(false)
    expect(ModCheckSchema.safeParse({ ...check, effect: 'none' }).success).toBe(false)
  })

  it('is launchable exactly when no check is an error', () => {
    expect(ModChecksSchema.safeParse({ launchable: false, checks: [check] }).success).toBe(true)
    expect(ModChecksSchema.safeParse({ launchable: true, checks: [check] }).success).toBe(false)
    expect(ModChecksSchema.safeParse({ launchable: true, checks: [] }).success).toBe(true)
  })

  it('names the renderers that would replace the game drawing the images', () => {
    expect(RENDERER_REPLACING_MOD_IDS).toContain('sodium')
    expect(RENDERER_REPLACING_MOD_IDS).toContain('iris')
  })
})

describe('the class of each element', () => {
  it('has the five classes of the plan, in its order', () => {
    expect(ELEMENT_ORIGINS).toEqual(['in-files', 'registered', 'generated', 'environment', 'not-renderable'])
    const page = {
      collectionId: 'modded',
      namespace: 'example_mod',
      total: 1,
      counts: { 'not-renderable': 1 },
      items: [
        {
          key: 'inventory/example_mod:ruby',
          namespace: 'example_mod',
          mod: SHA_A,
          origin: 'not-renderable',
          failureCode: 'missing_texture',
          reason: 'The agent warned that the image shows the missing-texture checkerboard.',
          winner: null,
          path: null,
        },
      ],
    }
    expect(EnvironmentElementsSchema.safeParse(page).success).toBe(true)
  })
})

describe('commands of wave U6B', () => {
  it('opens the logs of an environment only for a collection', () => {
    const openFolder = IPC_COMMANDS['shell.openFolder'].request
    expect(openFolder.safeParse({ target: 'environment-logs', collectionId: 'modded' }).success).toBe(true)
    expect(openFolder.safeParse({ target: 'environment-logs' }).success).toBe(false)
    expect(openFolder.safeParse({ target: 'logs' }).success).toBe(true)
  })

  it('keeps the mods of a collection when environment.set does not give them', () => {
    const set = IPC_COMMANDS['environment.set'].request
    expect(set.safeParse({ collectionId: 'modded', resourcePacks: [], confirm: true }).success).toBe(true)
    expect(
      set.safeParse({ collectionId: 'modded', resourcePacks: [], mods: [mod(SHA_A)], confirm: true }).success,
    ).toBe(true)
  })
})
