// Version series and what a scan compares each version with (wave U4, D-158, D-159), over entries of
// Mojang's real version manifest (ids, types and release times only), the odd ids included.
import { describe, expect, it } from 'vitest'
import { versionSeries, type SeriesVersion } from '../../src/minecraft/versionSeries.ts'

/** An excerpt of version_manifest_v2.json, newest first as Mojang lists it, plus 26.4 (not out yet). */
const MANIFEST: readonly SeriesVersion[] = (
  [
    ['26.4', 'release', '2026-12-08T12:00:00Z'],
    ['26.4-rc-1', 'snapshot', '2026-12-03T12:29:10Z'],
    ['26.4-pre-1', 'snapshot', '2026-11-24T12:48:31Z'],
    ['26.4-snapshot-6', 'snapshot', '2026-10-27T13:40:29Z'],
    ['26.4-snapshot-1', 'snapshot', '2026-09-22T13:38:53Z'],
    ['26.3', 'release', '2026-09-15T11:23:02Z'],
    ['26.3-rc-1', 'snapshot', '2026-09-10T11:28:25Z'],
    ['26.2', 'release', '2026-06-16T12:03:33Z'],
    ['26.1.2', 'release', '2026-04-09T10:12:23Z'],
    ['26.1.2-rc-1', 'snapshot', '2026-04-08T12:47:45Z'],
    ['26.2-snapshot-1', 'snapshot', '2026-04-07T11:52:43Z'],
    ['26w14a', 'snapshot', '2026-04-01T12:13:30Z'],
    ['26.1.1', 'release', '2026-04-01T09:06:36Z'],
    ['26.1.1-rc-1', 'snapshot', '2026-03-31T10:07:21Z'],
    ['26.1', 'release', '2026-03-24T12:11:04Z'],
    ['26.1-rc-3', 'snapshot', '2026-03-23T11:11:54Z'],
    ['1.21.11', 'release', '2025-12-09T12:23:30Z'],
    ['25w14craftmine', 'snapshot', '2025-04-01T15:50:09Z'],
    ['1.21.5', 'release', '2025-03-25T12:14:58Z'],
    ['1.21.5-rc2', 'snapshot', '2025-03-24T13:07:03Z'],
    ['1.21.5-pre1', 'snapshot', '2025-03-11T12:49:44Z'],
    ['25w10a', 'snapshot', '2025-03-05T13:11:13Z'],
    ['25w02a', 'snapshot', '2025-01-08T13:42:18Z'],
    ['1.21.4', 'release', '2024-12-03T10:12:57Z'],
    ['24w14a', 'snapshot', '2024-04-03T11:49:39Z'],
    ['24w14potato', 'snapshot', '2024-04-01T11:07:19Z'],
    ['24w13a', 'snapshot', '2024-03-27T14:30:20Z'],
    ['23w14a', 'snapshot', '2023-04-05T12:05:17Z'],
    ['23w13a_or_b', 'snapshot', '2023-04-01T12:52:18Z'],
    ['23w13a', 'snapshot', '2023-03-29T13:54:16Z'],
    ['1.19.4', 'release', '2023-03-14T12:56:18Z'],
    ['20w14a', 'snapshot', '2020-04-02T14:28:06Z'],
    ['20w14infinite', 'snapshot', '2020-04-01T12:47:08Z'],
    ['20w13b', 'snapshot', '2020-03-26T13:00:34Z'],
    ['1.14', 'release', '2019-04-23T14:52:44Z'],
    ['1.14 Pre-Release 1', 'snapshot', '2019-04-10T14:24:16Z'],
    ['19w14b', 'snapshot', '2019-04-05T10:33:58Z'],
    ['3D Shareware v1.34', 'snapshot', '2019-04-01T11:18:08Z'],
    ['19w13b', 'snapshot', '2019-03-29T16:53:22Z'],
    ['1.13.2', 'release', '2018-10-22T11:41:07Z'],
    ['1.9.3', 'release', '2016-05-10T08:33:35Z'],
    ['16w14a', 'snapshot', '2016-04-07T12:47:51Z'],
    ['1.RV-Pre1', 'snapshot', '2016-03-31T16:18:53Z'],
    ['1.9.2', 'release', '2016-03-30T15:23:55Z'],
    ['1.9.1', 'release', '2016-03-30T13:43:07Z'],
    ['1.8.4', 'release', '2015-04-17T11:37:50Z'],
    ['15w14a', 'snapshot', '2015-04-01T07:08:00Z'],
    ['1.8.3', 'release', '2015-02-20T14:00:09Z'],
    ['1.7.10', 'release', '2014-05-14T17:29:23Z'],
    ['b1.8.1', 'old_beta', '2011-09-18T22:00:00Z'],
  ] as const
).map(([id, type, releaseTime]) => ({ id, type, releaseTime }))

const series = versionSeries(MANIFEST)
const previous = (id: string) => series.previousOf(id)?.id ?? null

describe('the series of a version', () => {
  it('is the first two numbers of a numbered id, whatever its suffix', () => {
    const cases = {
      '26.4': '26.4',
      '26.4-snapshot-6': '26.4',
      '26.4-pre-1': '26.4',
      '26.4-rc-1': '26.4',
      '26.1.2-rc-1': '26.1',
      '1.21.5-pre1': '1.21',
      '1.21.5-rc2': '1.21',
      '1.14 Pre-Release 1': '1.14',
      '1.7.10': '1.7',
    }
    for (const [id, expected] of Object.entries(cases)) expect(series.seriesOf(id), id).toBe(expected)
  })

  it('is the series of the next release for a weekly id or an April Fools version', () => {
    expect(series.seriesOf('25w02a')).toBe('1.21')
    expect(series.seriesOf('25w14craftmine')).toBe('1.21')
    expect(series.seriesOf('26w14a')).toBe('26.1')
    expect(series.seriesOf('3D Shareware v1.34')).toBe('1.14')
    expect(series.seriesOf('1.RV-Pre1')).toBe('1.9')
  })

  it('takes the newest release when no release came after, and is null for an id the list lacks', () => {
    const latest = versionSeries([...MANIFEST, { id: '27w14a', type: 'snapshot', releaseTime: '2027-04-01T12:00:00Z' }])
    expect(latest.seriesOf('27w14a')).toBe('26.4')
    expect(series.seriesOf('99.9')).toBeNull()
  })

  it('lists a series oldest first, its April Fools version included', () => {
    expect(series.versionsOf('26.4').map((version) => version.id)).toEqual([
      '26.4-snapshot-1',
      '26.4-snapshot-6',
      '26.4-pre-1',
      '26.4-rc-1',
      '26.4',
    ])
    expect(series.versionsOf('26.1').map((version) => version.id)).toEqual([
      '26.1-rc-3',
      '26.1',
      '26.1.1-rc-1',
      '26.1.1',
      '26w14a',
      '26.1.2-rc-1',
      '26.1.2',
    ])
    expect(series.versionsOf('1.0')).toEqual([])
  })
})

describe('April Fools versions', () => {
  it('are the snapshots of another shape, and the weekly ids of 1 April', () => {
    const jokes = MANIFEST.filter((version) => series.isAprilFools(version.id)).map((version) => version.id)
    expect(jokes).toEqual([
      '26w14a',
      '25w14craftmine',
      '24w14potato',
      '23w13a_or_b',
      '20w14infinite',
      '3D Shareware v1.34',
      '1.RV-Pre1',
      '15w14a',
    ])
  })

  it('are never what another version is compared with', () => {
    expect(previous('26.1.2-rc-1')).toBe('26.1.1')
    expect(previous('24w14a')).toBe('24w13a')
    expect(previous('23w14a')).toBe('23w13a')
    expect(previous('20w14a')).toBe('20w13b')
    expect(previous('19w14b')).toBe('19w13b')
    expect(previous('16w14a')).toBe('1.9.2')
    expect(previous('1.8.4')).toBe('1.8.3')
  })

  it('are compared with the version they come from', () => {
    expect(previous('26w14a')).toBe('26.1.1')
    expect(previous('25w14craftmine')).toBe('1.21.5')
    expect(previous('23w13a_or_b')).toBe('23w13a')
    expect(previous('3D Shareware v1.34')).toBe('19w13b')
    expect(previous('1.RV-Pre1')).toBe('1.9.2')
    expect(previous('15w14a')).toBe('1.8.3')
  })
})

describe('what a version is compared with', () => {
  it('is the newest earlier version of its series', () => {
    expect(previous('26.4')).toBe('26.4-rc-1')
    expect(previous('26.4-rc-1')).toBe('26.4-pre-1')
    expect(previous('26.4-snapshot-6')).toBe('26.4-snapshot-1')
    expect(previous('1.21.5-pre1')).toBe('25w10a')
    expect(previous('25w02a')).toBe('1.21.4')
    expect(previous('1.14')).toBe('1.14 Pre-Release 1')
    expect(previous('1.14 Pre-Release 1')).toBe('19w14b')
  })

  it('is the newest earlier release for the first version of a series', () => {
    expect(previous('26.4-snapshot-1')).toBe('26.3')
    expect(previous('26.2-snapshot-1')).toBe('26.1.1')
    expect(previous('26.1-rc-3')).toBe('1.21.11')
  })

  it('is the release published just before on the same day; equal times keep Mojang order', () => {
    expect(previous('1.9.2')).toBe('1.9.1')
    const tied = versionSeries([
      { id: '9.1.1', type: 'release', releaseTime: '2030-01-02T10:00:00Z' },
      { id: '9.1', type: 'release', releaseTime: '2030-01-02T10:00:00Z' },
    ])
    expect(tied.previousOf('9.1.1')?.id).toBe('9.1')
    expect(tied.previousOf('9.1')).toBeNull()
  })

  it('is nothing before the first release, for an old beta, or for an id the list lacks', () => {
    expect(previous('1.7.10')).toBeNull()
    expect(previous('b1.8.1')).toBeNull()
    expect(previous('99.9')).toBeNull()
  })
})

describe('the pairs of a scan', () => {
  it('are in date order, each version once, whatever the order asked', () => {
    expect(series.scanPairs(['26.4', '26.4-snapshot-1', '26.4-pre-1', '26.4'])).toEqual([
      { version: '26.4-snapshot-1', against: '26.3' },
      { version: '26.4-pre-1', against: '26.4-snapshot-6' },
      { version: '26.4', against: '26.4-rc-1' },
    ])
    expect(series.scanPairs(['1.7.10'])).toEqual([{ version: '1.7.10', against: null }])
  })

  it('refuse an id the list lacks: the caller checks the ids first', () => {
    expect(() => series.scanPairs(['26.3', '99.9'])).toThrow(/99\.9/)
  })
})
