// Version series (wave U4, D-158 and D-159): which releases and snapshots belong together, and what a
// scan of the assets compares each version with. Pure: built once over the entries of Mojang's
// version manifest, then asked as often as needed (a version list asks for every row).
//
// - The series of a version is the first two numbers of its id (26.4 for 26.4, 26.4.1,
//   26.4-snapshot-6, 26.4-pre-1, 26.4-rc-1; 1.21 for 1.21.5-pre1 and 1.14 for "1.14 Pre-Release 1").
//   An id without them (a weekly snapshot, 25w14a) takes the series of the first release published
//   after it, else of the newest release.
// - An April Fools version is a side branch: never what another version is compared with. It is a
//   snapshot whose id has neither form (25w14craftmine, 23w13a_or_b, 1.RV-Pre1, 3D Shareware v1.34),
//   or a weekly id published on 1 April, UTC (15w14a, 26w14a). Mojang has published no regular
//   snapshot on 1 April since weekly ids began; a future one would be taken for a joke (documented
//   limit of D-159).
// - What a version is compared with: the newest earlier release or regular snapshot of its series,
//   else the newest earlier release. "Earlier" is the release time, then Mojang's order for equal
//   times (the manifest lists the newest first).
import type { CatalogVersion } from './types.ts'

export type SeriesVersion = Pick<CatalogVersion, 'id' | 'type' | 'releaseTime'>

/** One comparison of a scan: `against` is null when nothing comes before `version`. */
export interface VersionScanPair {
  readonly version: string
  readonly against: string | null
}

export interface VersionSeries<V extends SeriesVersion> {
  /** The series of a version of the list; null when the list does not have the id. */
  seriesOf(id: string): string | null
  /** True for a version of the list that is an April Fools version (see above). */
  isAprilFools(id: string): boolean
  /** What a scan compares the version with; null when nothing comes before it or the id is unknown. */
  previousOf(id: string): V | null
  /** The releases and snapshots of a series, oldest first (April Fools versions included). */
  versionsOf(series: string): V[]
  /**
   * The comparisons a scan of these versions makes, oldest version first, each version once (so that
   * a scan reads each version once when they follow each other). An id the list does not have is a
   * mistake of the caller, which checks the ids first (UnknownVersionError): it throws.
   */
  scanPairs(ids: readonly string[]): VersionScanPair[]
}

/** 26.4, 26.4.1, 26.4-snapshot-6, 26.4-pre-1, 26.4-rc-1, 1.21.5-pre1, 1.21-rc1, 1.14.2 Pre-Release 4. */
const NUMBERED_ID = /^(\d+\.\d+)(?:\.\d+)?(?:-(?:snapshot|pre|rc)-?\d+| Pre-Release \d+)?$/
/** 25w14a, 18w10d. */
const WEEKLY_ID = /^\d{2}w\d{2}[a-z]$/

const numberedSeries = (id: string): string | null => NUMBERED_ID.exec(id)?.[1] ?? null

/** Releases and snapshots take part in series and comparisons; old alphas and betas do not. */
const takesPart = (version: SeriesVersion): boolean => version.type === 'release' || version.type === 'snapshot'

function publishedOnFirstApril(releaseTime: string): boolean {
  const date = new Date(releaseTime)
  return !Number.isNaN(date.getTime()) && date.getUTCMonth() === 3 && date.getUTCDate() === 1
}

function isAprilFoolsEntry(version: SeriesVersion): boolean {
  if (version.type !== 'snapshot' || numberedSeries(version.id) !== null) return false
  return !WEEKLY_ID.test(version.id) || publishedOnFirstApril(version.releaseTime)
}

/** Builds the series of the versions of one manifest (any order; Mojang's is newest first). */
export function versionSeries<V extends SeriesVersion>(versions: readonly V[]): VersionSeries<V> {
  // Oldest first; equal times keep Mojang's order reversed (its later entry is the older one).
  const ordered = versions
    .map((version, index) => ({ version, index, time: Date.parse(version.releaseTime) }))
    .sort((a, b) => (a.time === b.time ? b.index - a.index : a.time - b.time))
    .map((item) => item.version)

  // Series: walking newest first, the next release is always known.
  const seriesById = new Map<string, string>()
  const newestRelease = ordered.findLast((version) => version.type === 'release' && numberedSeries(version.id) !== null)
  let nextReleaseSeries = newestRelease === undefined ? null : numberedSeries(newestRelease.id)
  for (const version of ordered.toReversed()) {
    const named = numberedSeries(version.id)
    seriesById.set(version.id, named ?? nextReleaseSeries ?? version.id)
    if (version.type === 'release' && named !== null) nextReleaseSeries = named
  }

  // Predecessors: walking oldest first, the newest regular version of each series and the newest
  // release seen so far.
  const aprilFools = new Set(ordered.filter(isAprilFoolsEntry).map((version) => version.id))
  const previousById = new Map<string, V | null>()
  const newestOfSeries = new Map<string, V>()
  let newestReleaseSoFar: V | null = null
  for (const version of ordered) {
    if (!takesPart(version)) continue
    const series = seriesById.get(version.id) as string
    previousById.set(version.id, newestOfSeries.get(series) ?? newestReleaseSoFar)
    if (aprilFools.has(version.id)) continue
    newestOfSeries.set(series, version)
    if (version.type === 'release') newestReleaseSoFar = version
  }

  const byId = new Map(versions.map((version) => [version.id, version]))
  return {
    seriesOf: (id) => seriesById.get(id) ?? null,
    isAprilFools: (id) => aprilFools.has(id),
    previousOf: (id) => previousById.get(id) ?? null,
    versionsOf: (series) => ordered.filter((version) => takesPart(version) && seriesById.get(version.id) === series),
    scanPairs(ids) {
      const wanted = new Set(ids)
      for (const id of wanted) {
        if (!byId.has(id)) throw new Error(`Minecraft ${id} is not in the version list a scan was asked over`)
      }
      return ordered
        .filter((version) => wanted.has(version.id))
        .map((version) => ({ version: version.id, against: previousById.get(version.id)?.id ?? null }))
    },
  }
}
