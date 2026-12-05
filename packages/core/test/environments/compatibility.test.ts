// The compatibility of a pack with a version, each era by its own rule (wave U6A, D-212), with the real
// formats of the versions (read from their jars): 1.6.4 to 1.8.9 = 1, 1.12.2 = 3, 1.20.1 = 15,
// 1.20.2 = 18, 1.21.4 = 46, 1.21.8 = 64, 1.21.9 = 69.0, 1.21.11 = 75.0, 26.3 = 97.1. `compatible` must be
// exactly the game's isCompatible() from 1.13 (the instance lists only `partial` packs in
// incompatibleResourcePacks, and the game skips a compatible pack listed there).
import type { PackMetadata } from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import { applicableOverlays, packCompatibility } from '../../src/environments/compatibility.ts'
import { parsePackMetadata } from '../../src/environments/packMetadata.ts'
import { mcmeta } from './packFixtures.ts'

const meta = (pack: Record<string, unknown>, rest: Record<string, unknown> = {}): PackMetadata =>
  parsePackMetadata(Buffer.from(mcmeta(pack, rest), 'utf8'))
const at = (version: string, major: number, minor = 0) => ({ version, format: { major, minor } })
const check = (metadata: PackMetadata, where: { version: string; format: { major: number; minor: number } }) => {
  const result = packCompatibility(metadata, where.version, where.format)
  return `${result.verdict}/${result.reason}`
}

const V1_6_4 = at('1.6.4', 1)
const V1_7_10 = at('1.7.10', 1)
const V1_8_9 = at('1.8.9', 1)
const V1_12_2 = at('1.12.2', 3)
const V1_20_1 = at('1.20.1', 15)
const V1_20_2 = at('1.20.2', 18)
const V1_21_4 = at('1.21.4', 46)
const V1_21_8 = at('1.21.8', 64)
const V1_21_9 = at('1.21.9', 69)
const V1_21_11 = at('1.21.11', 75)
const V26_3 = at('26.3', 97, 1)

describe('before 1.6.1', () => {
  it('texture packs: never a resource pack', () => {
    const result = packCompatibility(meta({ pack_format: 1 }), '1.5.2', null)
    expect(result).toEqual({ verdict: 'incompatible', reason: 'texture-packs', versionFormat: null, packFormats: null })
  })

  it('needs the format of a later version', () => {
    expect(() => packCompatibility(meta({ pack_format: 34 }), '1.21.4', null)).toThrow(RangeError)
  })
})

describe('1.6.1 to 1.20.1: pack_format alone', () => {
  it('1.6.x: the same format, another one (loaded silently by the game, accepted first here), none', () => {
    expect(check(meta({ pack_format: 1 }), V1_6_4)).toBe('compatible/same-format')
    expect(check(meta({ pack_format: 15 }), V1_6_4)).toBe('partial/newer-format')
    // 1.6.x refuses a pack.mcmeta without pack_format or below 1.
    expect(check(meta({ pack_format: 0 }), V1_6_4)).toBe('incompatible/no-format')
    expect(check(meta({ min_format: 69, max_format: 75 }), V1_6_4)).toBe('incompatible/no-format')
  })

  it('1.7 to 1.12.2: a format below or above asks first; 0 is read from 1.7', () => {
    expect(check(meta({ pack_format: 0 }), V1_7_10)).toBe('partial/older-format')
    expect(check(meta({ pack_format: 1 }), V1_8_9)).toBe('compatible/same-format')
    expect(check(meta({ pack_format: 2 }), V1_8_9)).toBe('partial/newer-format')
    expect(check(meta({ pack_format: 3 }), V1_12_2)).toBe('compatible/same-format')
    expect(check(meta({ pack_format: 2 }), V1_12_2)).toBe('partial/older-format')
  })

  it('1.20.1 ignores supported_formats and overlays', () => {
    const result = packCompatibility(meta({ pack_format: 18, supported_formats: [15, 22] }), '1.20.1', V1_20_1.format)
    expect(result).toEqual({
      verdict: 'partial',
      reason: 'newer-format',
      versionFormat: { major: 15, minor: 0 },
      packFormats: { min: { major: 18, minor: 0 }, max: { major: 18, minor: 0 } },
    })
    const overlays = { overlays: { entries: [{ directory: 'bare' }] } }
    expect(check(meta({ pack_format: 15 }, overlays), V1_20_1)).toBe('compatible/same-format')
  })
})

describe('1.20.2 to 1.21.8: supported_formats', () => {
  it('compares the declared range when it holds pack_format', () => {
    expect(check(meta({ pack_format: 15, supported_formats: [15, 22] }), V1_20_2)).toBe('compatible/declared-range')
    expect(check(meta({ pack_format: 18 }), V1_20_2)).toBe('compatible/same-format')
    expect(check(meta({ pack_format: 34, supported_formats: { min_inclusive: 34, max_inclusive: 64 } }), V1_21_8)).toBe(
      'compatible/declared-range',
    )
    expect(check(meta({ pack_format: 34, supported_formats: [34, 42] }), V1_21_4)).toBe('partial/older-format')
    expect(check(meta({ pack_format: 55, supported_formats: [55, 64] }), V1_21_4)).toBe('partial/newer-format')
  })

  it('reads pack_format alone when the range does not hold it', () => {
    const result = packCompatibility(meta({ pack_format: 30, supported_formats: [15, 22] }), '1.20.2', V1_20_2.format)
    expect(result.reason).toBe('newer-format')
    expect(result.packFormats).toEqual({ min: { major: 30, minor: 0 }, max: { major: 30, minor: 0 } })
  })

  it('needs pack_format, and formats in every overlay entry (else the game hides the pack)', () => {
    expect(check(meta({ min_format: 46, max_format: 75 }), V1_21_4)).toBe('incompatible/no-format')
    const withoutFormats = { overlays: { entries: [{ directory: 'ov', min_format: 46, max_format: 75 }] } }
    expect(check(meta({ pack_format: 46 }, withoutFormats), V1_21_4)).toBe('incompatible/no-format')
  })
})

describe('1.21.9 on: min_format and max_format, the declarations checked first', () => {
  it('compares major.minor ranges; a max without minor takes every minor', () => {
    expect(check(meta({ min_format: 69, max_format: 69 }), V1_21_9)).toBe('compatible/same-format')
    expect(check(meta({ min_format: 69, max_format: 75 }), V1_21_9)).toBe('compatible/declared-range')
    expect(check(meta({ min_format: 75, max_format: 88 }), V1_21_9)).toBe('partial/newer-format')
    expect(check(meta({ min_format: 69, max_format: 75 }), V1_21_11)).toBe('compatible/declared-range')
    expect(check(meta({ min_format: 69, max_format: 97 }), V26_3)).toBe('compatible/declared-range')
    expect(check(meta({ min_format: 69, max_format: [97, 0] }), V26_3)).toBe('partial/older-format')
    expect(check(meta({ min_format: [97, 2], max_format: 98 }), V26_3)).toBe('partial/newer-format')
    // pack_format may stay for older versions when it lies inside the majors and is from 15.
    expect(check(meta({ pack_format: 70, min_format: 69, max_format: 75 }), V1_21_9)).toBe('compatible/declared-range')
  })

  it('reads an older pack by its old fields: made for an older version', () => {
    expect(check(meta({ pack_format: 34 }), V1_21_9)).toBe('partial/older-format')
    expect(check(meta({ pack_format: 34, supported_formats: [34, 64] }), V1_21_11)).toBe('partial/older-format')
  })

  it('a pack spanning both eras declares both, as the game requires', () => {
    const both = { pack_format: 34, supported_formats: [34, 64], min_format: 34, max_format: 75 }
    expect(check(meta(both), V1_21_9)).toBe('compatible/declared-range')
    expect(check(meta(both), V1_21_4)).toBe('compatible/declared-range')
    expect(check(meta({ ...both, max_format: 75, supported_formats: [34, 75] }), V1_21_9)).toBe(
      'compatible/declared-range',
    )
  })

  it('declarations the game reads as of unknown compatibility: partial, loaded once accepted', () => {
    const unknown = [
      { pack_format: 34, supported_formats: [34, 99] },
      { pack_format: 69 },
      { pack_format: 6, supported_formats: [6, 6] },
      { pack_format: 20, supported_formats: [34, 64] },
      { min_format: 34, max_format: 75 },
      { pack_format: 34, min_format: 34, max_format: 75, supported_formats: [30, 64] },
      { pack_format: 70, min_format: 69, max_format: 75, supported_formats: [69, 75] },
      { pack_format: 80, min_format: 69, max_format: 75 },
      {},
    ]
    for (const pack of unknown) {
      expect(check(meta(pack), V1_21_9), JSON.stringify(pack)).toBe('partial/unknown-format')
    }
  })

  it('overlays the version cannot read hide the pack', () => {
    const pack = { min_format: 69, max_format: 75 }
    const old = { overlays: { entries: [{ directory: 'a', formats: [34, 99] }] } }
    expect(check(meta(pack, old), V1_21_9)).toBe('incompatible/no-format')
    const mixed = {
      overlays: {
        entries: [
          { directory: 'a', formats: [34, 64] },
          { directory: 'b', min_format: 69, max_format: 75 },
        ],
      },
    }
    expect(check(meta(pack, mixed), V1_21_9)).toBe('incompatible/no-format')
    const fine = {
      overlays: { entries: [{ directory: 'a', min_format: 69, max_format: 75 }, { directory: 'skipped' }] },
    }
    expect(check(meta(pack, fine), V1_21_9)).toBe('compatible/declared-range')
  })
})

describe('the overlays a version applies', () => {
  const pack = {
    pack_format: 18,
    supported_formats: [18, 64],
    min_format: 18,
    max_format: 97,
  }
  const overlays = {
    overlays: {
      entries: [
        { directory: 'from18', formats: [18, 64], min_format: 18, max_format: 97 },
        { directory: 'to22', formats: [18, 22], min_format: 18, max_format: 22 },
        { directory: 'from46', formats: [46, 64], min_format: 46, max_format: [97, 0] },
      ],
    },
  }
  it('keeps the order of the entries, the version format inside each range', () => {
    expect(applicableOverlays(meta(pack, overlays), V1_20_1.format)).toEqual([])
    expect(applicableOverlays(meta(pack, overlays), V1_20_2.format)).toEqual(['from18', 'to22'])
    expect(applicableOverlays(meta(pack, overlays), V1_21_4.format)).toEqual(['from18', 'from46'])
    expect(applicableOverlays(meta(pack, overlays), V26_3.format)).toEqual(['from18'])
    expect(applicableOverlays(meta(pack, overlays), V1_21_11.format)).toEqual(['from18', 'from46'])
  })
})
