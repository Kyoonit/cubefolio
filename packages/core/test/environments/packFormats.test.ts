// The pack format of a version (wave U6A, D-212 to D-214): the table of the release lines before 1.14,
// version.json `pack_version` of the client jar from 1.14 in its three shapes (as the real jars write
// them: 4; {resource: 34, data: 48}; {resource_major: 97, resource_minor: 1, …}), and what a version
// allows (texture packs before 1.6.1, one pack in 1.6.x).
import { describe, expect, it } from 'vitest'
import {
  isTexturePackEra,
  packLimitFor,
  VersionPackFormatError,
  versionPackFormat,
} from '../../src/environments/packFormats.ts'
import { clientJar, tempDir } from './packFixtures.ts'

const format = (major: number, minor = 0) => ({ major, minor })

describe('the pack format of a version', () => {
  it('comes from the table before 1.14, releases and pre-releases', async () => {
    const table: [string, number][] = [
      ['1.6.1', 1],
      ['1.6.4', 1],
      ['1.7.10', 1],
      ['1.8', 1],
      ['1.8.9', 1],
      ['1.9-pre2', 2],
      ['1.9.4', 2],
      ['1.10.2', 2],
      ['1.11', 3],
      ['1.12.2', 3],
      ['1.13-pre1', 4],
      ['1.13.2', 4],
    ]
    for (const [version, major] of table) expect(await versionPackFormat(version, null), version).toEqual(format(major))
  })

  it('is null before 1.6.1 and for a weekly snapshot before 1.14 (not proven, no agent)', async () => {
    for (const version of ['1.0', '1.2.5', '1.5.2', 'b1.7.3', '13w23a', '15w31a', '17w48a', 'combat-test'])
      expect(await versionPackFormat(version, null), version).toBeNull()
  })

  it('is read from the client jar from 1.14, in its three shapes', async () => {
    const dir = await tempDir('formats')
    expect(await versionPackFormat('1.14.4', await clientJar(dir, 4))).toEqual(format(4))
    expect(await versionPackFormat('1.16.5', await clientJar(dir, 6))).toEqual(format(6))
    expect(await versionPackFormat('1.21.1', await clientJar(dir, { resource: 34, data: 48 }))).toEqual(format(34))
    expect(await versionPackFormat('1.21.8', await clientJar(dir, { resource: 64, data: 81 }))).toEqual(format(64))
    const v26 = { resource_major: 97, resource_minor: 1, data_major: 121, data_minor: 0 }
    expect(await versionPackFormat('26.3', await clientJar(dir, v26))).toEqual(format(97, 1))
    const snapshot = { resource_major: 100, resource_minor: 2, data_major: 125, data_minor: 0 }
    expect(await versionPackFormat('26.4-snapshot-5', await clientJar(dir, snapshot))).toEqual(format(100, 2))
    expect(await versionPackFormat('19w14a', await clientJar(dir, 4))).toEqual(format(4))
  })

  it('is null from 1.14 while the jar is not installed; a jar without a readable pack_version is an error', async () => {
    const dir = await tempDir('formats')
    expect(await versionPackFormat('1.21.4', null)).toBeNull()
    await expect(versionPackFormat('1.21.4', await clientJar(dir, undefined))).rejects.toThrow(VersionPackFormatError)
    await expect(versionPackFormat('1.21.4', await clientJar(dir, 'x'))).rejects.toThrow(VersionPackFormatError)
    // 18w43a to 18w47a have no version.json yet.
    expect(await versionPackFormat('18w44a', await clientJar(dir, undefined))).toBeNull()
  })
})

describe('what a version allows', () => {
  it('texture packs before 1.6.1, one pack in 1.6.x, any number after', () => {
    expect(isTexturePackEra('1.5.2')).toBe(true)
    expect(isTexturePackEra('1.0')).toBe(true)
    expect(isTexturePackEra('b1.7.3')).toBe(true)
    expect(isTexturePackEra('13w23b')).toBe(true)
    expect(isTexturePackEra('1.6.1')).toBe(false)
    expect(isTexturePackEra('13w24a')).toBe(false)
    expect(isTexturePackEra('26.3')).toBe(false)
    expect(packLimitFor('1.4.7')).toBe('texture-packs')
    expect(packLimitFor('1.6.1')).toBe('one-pack')
    expect(packLimitFor('1.6.4')).toBe('one-pack')
    expect(packLimitFor('1.7.2')).toBeNull()
    expect(packLimitFor('1.21.11')).toBeNull()
    expect(packLimitFor('26.4-pre-3')).toBeNull()
  })
})
