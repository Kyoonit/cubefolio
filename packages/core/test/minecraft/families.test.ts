// The family a version would belong to, named in refusals and in the version list (D-158). Wave U5
// builds 1.13 to 1.14.4 as one Ornithe family, `legacy-1.13-1.14` (D-164).
import { describe, expect, it } from 'vitest'
import { AGENT_FAMILY_RANGES, expectedFamily, NEOFORGE_FAMILIES } from '../../src/minecraft/families.ts'
import type { CatalogSnapshot } from '../../src/minecraft/types.ts'

const release = (id: string, releaseTime: string) => ({
  id,
  type: 'release' as const,
  releaseTime,
  url: `https://piston-meta.mojang.com/v1/packages/${'0'.repeat(40)}/${id}.json`,
  sha1: '0'.repeat(40),
})

const snapshot = {
  fetchedAt: '2026-12-04T00:00:00Z',
  source: 'network',
  latest: { release: '1.16.5', snapshot: '1.16.5' },
  versions: [
    release('1.16.5', '2021-01-14T16:05:32Z'),
    release('1.15', '2019-12-09T13:13:38Z'),
    release('1.14.4', '2019-07-19T09:25:47Z'),
    release('1.14', '2019-04-23T14:52:44Z'),
    release('1.13.2', '2018-10-22T11:41:07Z'),
    release('1.13', '2018-07-18T15:11:46Z'),
    release('1.12.2', '2017-09-18T08:39:46Z'),
    release('1.9', '2016-02-29T13:49:54Z'),
    release('1.8.9', '2015-12-03T09:24:39Z'),
    release('1.8', '2014-09-02T08:24:35Z'),
  ],
} as unknown as CatalogSnapshot

describe('expectedFamily', () => {
  it('names one Ornithe family for 1.13 to 1.14.4', () => {
    for (const version of ['1.13', '1.13.2', '1.14', '1.14.4']) {
      expect(expectedFamily(version, snapshot)).toBe('legacy-1.13-1.14')
    }
    expect(AGENT_FAMILY_RANGES.map((range) => range.family)).not.toContain('legacy-1.13')
    expect(AGENT_FAMILY_RANGES.map((range) => range.family)).not.toContain('fabric-1.14')
  })

  it('keeps the neighbours of that family', () => {
    expect(expectedFamily('1.12.2', snapshot)).toBe('legacy-1.9-1.12')
    expect(expectedFamily('1.15', snapshot)).toBe('fabric-1.15-1.16')
    expect(expectedFamily('1.8.9', snapshot)).toBe('legacy-1.8')
  })
})

// A snapshot is named by the family whose release dates contain it, as any version (D-158): a
// pre-release or release candidate belongs to its own release, a weekly snapshot to the family of
// the release it leads to in most periods (wave U5 reviews).
describe('expectedFamily for snapshots and pre-releases', () => {
  const pre = (id: string, releaseTime: string) => ({ ...release(id, releaseTime), type: 'snapshot' as const })
  const catalog = {
    ...snapshot,
    versions: [
      ...snapshot.versions,
      release('1.7.10', '2014-05-14T17:29:23Z'),
      release('1.7.2', '2013-10-25T13:00:00Z'),
      release('1.10.2', '2016-06-23T09:17:32Z'),
      release('1.11', '2016-11-14T14:34:40Z'),
      release('1.15.2', '2020-01-17T10:03:52Z'),
      release('1.16', '2020-06-23T16:20:52Z'),
      pre('14w02a', '2014-01-09T15:00:00Z'),
      pre('1.7.10-pre4', '2014-05-14T16:29:23Z'),
      pre('15w31a', '2015-07-29T13:00:00Z'),
      pre('1.8-pre1', '2014-08-22T10:00:00Z'),
      pre('16w32a', '2016-08-10T13:08:35Z'),
      pre('17w43a', '2017-10-25T14:00:00Z'),
      pre('18w43a', '2018-10-24T14:00:00Z'),
      pre('1.14.4-pre7', '2019-07-18T09:00:00Z'),
      pre('20w06a', '2020-02-05T14:15:33Z'),
    ],
  } as unknown as CatalogSnapshot

  it('names a weekly snapshot by the family of the release it leads to', () => {
    // 1.11 inside legacy-1.9-1.12, 1.13 starting legacy-1.13-1.14, 1.14 inside it, 1.16 inside fabric-1.15-1.16.
    expect(expectedFamily('16w32a', catalog)).toBe('legacy-1.9-1.12')
    expect(expectedFamily('17w43a', catalog)).toBe('legacy-1.13-1.14')
    expect(expectedFamily('18w43a', catalog)).toBe('legacy-1.13-1.14')
    expect(expectedFamily('20w06a', catalog)).toBe('fabric-1.15-1.16')
  })

  it('names a weekly snapshot of a period when the previous line was still patched by that line (a limit)', () => {
    // 14w02a led to 1.8 while 1.7.5 to 1.7.10 came out; 15w31a led to 1.9 while 1.8.9 did. The
    // catalog does not say which release a weekly snapshot leads to: the dates name the older family.
    expect(expectedFamily('14w02a', catalog)).toBe('legacy-1.7')
    expect(expectedFamily('15w31a', catalog)).toBe('legacy-1.8')
  })

  it('names a pre-release by the family of its release', () => {
    expect(expectedFamily('1.7.10-pre4', catalog)).toBe('legacy-1.7')
    expect(expectedFamily('1.8-pre1', catalog)).toBe('legacy-1.8')
    expect(expectedFamily('1.14.4-pre7', catalog)).toBe('legacy-1.13-1.14')
  })
})

// Wave U6C (D-228): the NeoForge family of a version, for the refusal of a collection with NeoForge
// mods; the same bounds as the Fabric family of the same versions, none before 1.20.5. What is
// named without a loader does not change.
describe('expectedFamily for NeoForge', () => {
  const modern = {
    ...snapshot,
    versions: [
      release('26.3', '2026-11-10T10:00:00Z'),
      release('26.1', '2026-03-24T10:00:00Z'),
      release('1.21.11', '2025-12-09T10:00:00Z'),
      release('1.21.5', '2025-03-25T10:00:00Z'),
      release('1.21.4', '2024-12-03T10:00:00Z'),
      release('1.21.2', '2024-10-22T10:00:00Z'),
      release('1.21.1', '2024-08-08T12:24:45Z'),
      release('1.20.5', '2024-04-23T12:00:00Z'),
      release('1.20.4', '2023-12-07T12:00:00Z'),
      release('1.19.3', '2022-12-07T12:00:00Z'),
      ...snapshot.versions,
    ],
  } as unknown as CatalogSnapshot

  it('names the NeoForge family of the versions NeoForge is offered on', () => {
    expect(expectedFamily('1.21.1', modern, 'neoforge')).toBe('neoforge-1.20.5-1.21.1')
    expect(expectedFamily('1.21.4', modern, 'neoforge')).toBe('neoforge-1.21.2-1.21.4')
    expect(expectedFamily('1.21.11', modern, 'neoforge')).toBe('neoforge-1.21.5-1.21.11')
    expect(expectedFamily('26.3', modern, 'neoforge')).toBe('neoforge-26')
  })

  it('names none before 1.20.5, and keeps the Fabric names without a loader', () => {
    expect(expectedFamily('1.20.4', modern, 'neoforge')).toBeNull()
    expect(expectedFamily('1.8.9', modern, 'neoforge')).toBeNull()
    expect(expectedFamily('1.21.1', modern)).toBe('fabric-1.20.5-1.21.1')
    expect(expectedFamily('26.3', modern)).toBe('fabric-26')
    expect([...NEOFORGE_FAMILIES.keys()].every((family) => AGENT_FAMILY_RANGES.some((r) => r.family === family))).toBe(
      true,
    )
  })
})
