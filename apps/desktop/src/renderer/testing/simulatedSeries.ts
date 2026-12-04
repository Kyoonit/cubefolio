// What the simulated engine compares each version with (wave U4, D-159): a copy of the rule of
// packages/core (minecraft/versionSeries.ts), which the renderer cannot import, applied to the
// simulated catalog only. The real window never computes it: it reads `previous` from the rows the
// engine sends.
import { type VersionsList } from '@mas/contracts'

type SeriesRow = Pick<VersionsList['versions'][number], 'id' | 'type' | 'releaseTime' | 'series'>

/** 26.4, 26.4.1, 26.4-snapshot-6, 26.4-pre-1, 1.21.5-pre1, 1.14.2 Pre-Release 4. */
const NUMBERED_ID = /^\d+\.\d+(?:\.\d+)?(?:-(?:snapshot|pre|rc)-?\d+| Pre-Release \d+)?$/
/** 25w14a, 18w10d. */
const WEEKLY_ID = /^\d{2}w\d{2}[a-z]$/

const takesPart = (row: Pick<SeriesRow, 'type'>): boolean => row.type === 'release' || row.type === 'snapshot'

/**
 * An April Fools version (25w14craftmine, 23w13a_or_b, or a weekly id published on 1 April, UTC):
 * a side branch, compared with what comes before it but never what another version is compared with.
 */
export function isAprilFools(row: Pick<SeriesRow, 'id' | 'type' | 'releaseTime'>): boolean {
  if (row.type !== 'snapshot' || NUMBERED_ID.test(row.id)) return false
  if (!WEEKLY_ID.test(row.id)) return true
  const date = new Date(row.releaseTime)
  return date.getUTCMonth() === 3 && date.getUTCDate() === 1
}

/**
 * The newest earlier regular version of its series, else the newest earlier release, else null, for
 * every release and snapshot. Equal times keep the list's order (Mojang's, newest first): the later
 * entry is the older one.
 */
export function previousVersionsOf(rows: readonly SeriesRow[]): ReadonlyMap<string, string | null> {
  const ordered = rows
    .map((row, index) => ({ row, index, time: Date.parse(row.releaseTime) }))
    .sort((a, b) => (a.time === b.time ? b.index - a.index : a.time - b.time))
    .map((item) => item.row)
  const newestOfSeries = new Map<string, string>()
  let newestRelease: string | null = null
  const previous = new Map<string, string | null>()
  for (const row of ordered) {
    if (!takesPart(row)) continue
    previous.set(row.id, newestOfSeries.get(row.series) ?? newestRelease)
    if (isAprilFools(row)) continue
    newestOfSeries.set(row.series, row.id)
    if (row.type === 'release') newestRelease = row.id
  }
  return previous
}
