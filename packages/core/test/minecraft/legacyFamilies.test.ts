// Wave U5B: the families of the versions before 1.8, named for refusals and the version list
// (D-158). The eras are those of docs/MAJOR_UPDATE_PLAN.md, section 6 (U5B): 1.7, 1.6, 1.3 to 1.5,
// 1.0 to 1.2. The versions from 1.8 on keep the family they had.
import { describe, expect, it } from 'vitest'
import { AGENT_FAMILY_RANGES, expectedFamily } from '../../src/minecraft/families.ts'
import type { CatalogSnapshot } from '../../src/minecraft/types.ts'

const version = (id: string, releaseTime: string, type: 'release' | 'snapshot' | 'old_beta' = 'release') => ({
  id,
  type,
  releaseTime,
  url: `https://piston-meta.mojang.com/v1/packages/${'0'.repeat(40)}/${id}.json`,
  sha1: '0'.repeat(40),
})

// Release times of Mojang's manifest (1.7.10 carries 2014-05-14 there).
const snapshot = {
  fetchedAt: '2026-12-04T00:00:00Z',
  source: 'network',
  latest: { release: '1.8.9', snapshot: '1.8.9' },
  versions: [
    version('1.8.9', '2015-12-03T09:24:39Z'),
    version('1.8', '2014-09-02T08:24:35Z'),
    version('14w34d', '2014-08-22T10:03:39Z', 'snapshot'),
    version('1.7.10', '2014-05-14T17:29:23Z'),
    version('1.7.2', '2013-10-25T13:00:00Z'),
    version('1.6.4', '2013-09-19T15:52:37Z'),
    version('1.6.1', '2013-06-28T00:00:00Z'),
    version('1.5.2', '2013-04-25T15:45:00Z'),
    version('1.4.7', '2012-12-27T22:00:00Z'),
    version('1.3.1', '2012-07-31T22:00:00Z'),
    version('1.2.5', '2012-03-29T22:00:00Z'),
    version('1.0', '2011-11-17T22:00:00Z'),
    version('b1.8.1', '2011-09-18T22:00:00Z', 'old_beta'),
  ],
} as unknown as CatalogSnapshot

describe('expectedFamily before 1.8', () => {
  it('names the era of each release', () => {
    expect(expectedFamily('1.7.10', snapshot)).toBe('legacy-1.7')
    expect(expectedFamily('1.7.2', snapshot)).toBe('legacy-1.7')
    expect(expectedFamily('1.6.4', snapshot)).toBe('legacy-1.6')
    expect(expectedFamily('1.6.1', snapshot)).toBe('legacy-1.6')
    expect(expectedFamily('1.5.2', snapshot)).toBe('legacy-1.3-1.5')
    expect(expectedFamily('1.4.7', snapshot)).toBe('legacy-1.3-1.5')
    expect(expectedFamily('1.3.1', snapshot)).toBe('legacy-1.3-1.5')
    expect(expectedFamily('1.2.5', snapshot)).toBe('legacy-1.0-1.2')
    expect(expectedFamily('1.0', snapshot)).toBe('legacy-1.0-1.2')
  })

  it('names no family before 1.0', () => {
    expect(expectedFamily('b1.8.1', snapshot)).toBeNull()
  })

  it('keeps 1.8 where it was; a 1.8 snapshot released after 1.7.10 is named legacy-1.8 (null before)', () => {
    expect(expectedFamily('1.8', snapshot)).toBe('legacy-1.8')
    expect(expectedFamily('1.8.9', snapshot)).toBe('legacy-1.8')
    expect(expectedFamily('14w34d', snapshot)).toBe('legacy-1.8')
  })

  it('names 1.8 and later as before with a catalog that lacks the versions before 1.8', () => {
    const recent = {
      ...snapshot,
      versions: [
        version('1.9', '2016-02-29T13:49:54Z'),
        version('1.8.9', '2015-12-03T09:24:39Z'),
        version('1.8', '2014-09-02T08:24:35Z'),
      ],
    } as unknown as CatalogSnapshot
    expect(expectedFamily('1.8', recent)).toBe('legacy-1.8')
    expect(expectedFamily('1.9', recent)).toBe('legacy-1.9-1.12')
  })

  it('lists the ranges oldest first, without overlap', () => {
    const families = AGENT_FAMILY_RANGES.map((range) => range.family)
    expect(families.slice(0, 5)).toEqual(['legacy-1.0-1.2', 'legacy-1.3-1.5', 'legacy-1.6', 'legacy-1.7', 'legacy-1.8'])
  })
})
