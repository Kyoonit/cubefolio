// Wave U6A (D-214): the resource packs of an environment are written in options.txt in the option
// names of the version's own era, read from the game's code: `skin` (one pack, 1.6.x), then
// `resourcePacks` and `incompatibleResourcePacks` with file names (1.7.2 to 1.12.2), then with the
// pack repository's ids (`vanilla`, `file/<name>`, 1.13 on). The game lists the lowest priority first.
import { describe, expect, it } from 'vitest'
import { InstanceError } from '../../src/minecraft/types.ts'
import {
  instancePackFileName,
  resourcePackOptions,
  resourcePackOptionsEra,
} from '../../src/minecraft/resourcePackOptions.ts'

const TOP = { fileName: 'cubefolio-aaaaaaaaaaaaaaaa.zip', acceptIncompatible: false }
const MIDDLE = { fileName: 'cubefolio-bbbbbbbbbbbbbbbb.zip', acceptIncompatible: true }
const BOTTOM = { fileName: 'cubefolio-cccccccccccccccc.zip', acceptIncompatible: false }

describe('instancePackFileName', () => {
  it('names a copy after the first 16 hex digits of its SHA-256', () => {
    expect(instancePackFileName(`0123456789abcdef${'0'.repeat(48)}`)).toBe('cubefolio-0123456789abcdef.zip')
  })

  it('refuses what is not a SHA-256', () => {
    for (const value of ['', 'ABCDEF'.padEnd(64, '0'), `${'a'.repeat(63)}/`, '../x']) {
      expect(() => instancePackFileName(value)).toThrow(InstanceError)
    }
  })
})

describe('resourcePackOptions per era', () => {
  it('1.6.4: one pack in `skin`, Default without one', () => {
    expect(resourcePackOptions('1.6.4', [TOP])).toEqual({ skin: 'cubefolio-aaaaaaaaaaaaaaaa.zip' })
    expect(resourcePackOptions('1.6.1', [MIDDLE])).toEqual({ skin: 'cubefolio-bbbbbbbbbbbbbbbb.zip' })
    expect(resourcePackOptions('1.6.4', [])).toEqual({ skin: 'Default' })
  })

  it('1.7.10, 1.8.9, 1.12.2: file names, lowest priority first, the accepted ones listed again', () => {
    for (const version of ['1.7.2', '1.7.10', '1.8', '1.8.9', '1.9.4', '1.12.2']) {
      expect(resourcePackOptions(version, [TOP, MIDDLE, BOTTOM])).toEqual({
        resourcePacks:
          '["cubefolio-cccccccccccccccc.zip","cubefolio-bbbbbbbbbbbbbbbb.zip","cubefolio-aaaaaaaaaaaaaaaa.zip"]',
        incompatibleResourcePacks: '["cubefolio-bbbbbbbbbbbbbbbb.zip"]',
      })
    }
    expect(resourcePackOptions('1.12.2', [TOP])).toEqual({
      resourcePacks: '["cubefolio-aaaaaaaaaaaaaaaa.zip"]',
      incompatibleResourcePacks: '[]',
    })
  })

  it('1.13.2, 1.20.4, 1.21.11, 26.3: the repository ids, vanilla at the bottom', () => {
    for (const version of ['1.13', '1.13.2', '1.14.4', '1.20.4', '1.21.11', '26.3', '26.4-snapshot-1', '26.4-pre-3']) {
      expect(resourcePackOptions(version, [TOP, MIDDLE, BOTTOM])).toEqual({
        resourcePacks:
          '["vanilla","file/cubefolio-cccccccccccccccc.zip","file/cubefolio-bbbbbbbbbbbbbbbb.zip","file/cubefolio-aaaaaaaaaaaaaaaa.zip"]',
        incompatibleResourcePacks: '["file/cubefolio-bbbbbbbbbbbbbbbb.zip"]',
      })
    }
    expect(resourcePackOptions('1.21.11', [])).toEqual({
      resourcePacks: '["vanilla"]',
      incompatibleResourcePacks: '[]',
    })
  })

  it('keeps the accepted packs in the order of resourcePacks', () => {
    const accepted = [
      { fileName: 'cubefolio-1111111111111111.zip', acceptIncompatible: true },
      TOP,
      { fileName: 'cubefolio-2222222222222222.zip', acceptIncompatible: true },
    ]
    expect(resourcePackOptions('1.20.4', accepted).incompatibleResourcePacks).toBe(
      '["file/cubefolio-2222222222222222.zip","file/cubefolio-1111111111111111.zip"]',
    )
  })
})

describe('resourcePackOptionsEra', () => {
  it('places the versions of each family', () => {
    expect(resourcePackOptionsEra('1.6.2')).toBe('one-pack')
    expect(resourcePackOptionsEra('1.7.5')).toBe('file-names')
    expect(resourcePackOptionsEra('1.10.2')).toBe('file-names')
    expect(resourcePackOptionsEra('1.11.2')).toBe('file-names')
    expect(resourcePackOptionsEra('1.16.5')).toBe('pack-ids')
    expect(resourcePackOptionsEra('1.14.4-pre1')).toBe('pack-ids')
    expect(resourcePackOptionsEra('1.14 Pre-Release 2')).toBe('pack-ids')
    expect(resourcePackOptionsEra('20w14a')).toBe('pack-ids')
    expect(resourcePackOptionsEra('26.4-rc-1')).toBe('pack-ids')
  })

  it('refuses the texture-pack era (D-213)', () => {
    for (const version of ['1.0', '1.2.5', '1.5.2']) {
      expect(() => resourcePackOptionsEra(version)).toThrow(/texture packs/)
      expect(() => resourcePackOptions(version, [TOP])).toThrow(InstanceError)
    }
  })

  it('refuses a version between the eras read in the game, or one it cannot place', () => {
    for (const version of ['1.7', '1.7.1', '1.13-pre1', '13w36a', '17w43a', 'b1.7.3', '1.14_combat-212796', '']) {
      expect(() => resourcePackOptionsEra(version)).toThrow(InstanceError)
    }
  })
})

describe('refusals', () => {
  it('refuses two packs in 1.6.x (D-214)', () => {
    expect(() => resourcePackOptions('1.6.4', [TOP, BOTTOM])).toThrow(/one resource pack at a time/)
  })
})
