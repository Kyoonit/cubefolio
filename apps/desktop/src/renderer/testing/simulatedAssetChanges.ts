// The asset comparisons of the simulated engine (wave U4, D-159): what each version is compared
// with (the engine's rule), the results already kept when it starts (one of each class), and what a
// check of the simulation finds. Synthetic data only: no game file is downloaded or read, and the
// counts mean nothing.
import { type AssetChangeSummary, type AssetCounts } from '@mas/contracts'
import { fakeSha256, fnv } from './simulatedCatalog.ts'
import { CATALOG, previousInCatalog } from './simulatedWorld.ts'

/** A version of the simulation whose game file never matches its fingerprint: it cannot be compared. */
export const UNCOMPARABLE_VERSION = '26.4-snapshot-3'

/** What a check downloads for a version missing from the store: version file, client jar, asset index. */
export const SCAN_FILES_PER_VERSION = 3
export const SCAN_BYTES_PER_VERSION = 41_276_503

const SHA1 = (text: string): string => fakeSha256(text).slice(0, 40)

export const UNCOMPARABLE_MESSAGE =
  `The download of https://piston-data.mojang.com/v1/objects/${SHA1(UNCOMPARABLE_VERSION)}/client.jar failed ` +
  `three times: its fingerprint does not match (expected ${SHA1('expected')}, received ${SHA1('received')}). ` +
  'Nothing of it was kept; check the connection, then run the check again.'

// ---- what a version is compared with (simulatedSeries.ts, the engine's rule)

/** The comparisons of a check, oldest version first (each inventory is read once), as the engine. */
export function scanPairsOf(versions: readonly string[]): { version: string; against: string | null }[] {
  const wanted = new Set(versions)
  // CATALOG is newest first, as Mojang's list.
  return CATALOG.filter((entry) => wanted.has(entry.id))
    .reverse()
    .map((entry) => ({ version: entry.id, against: previousInCatalog(entry.id) }))
}

// ---- the verdicts

type Changes = Pick<AssetChangeSummary, 'visual' | 'groups' | 'other' | 'adaptation'>

const counts = (added: number, modified: number, removed: number): AssetCounts => ({ added, modified, removed })
const NONE = counts(0, 0, 0)

/** The class of a summary, as the contract defines it. */
function classOf({ visual, adaptation }: Changes): AssetChangeSummary['class'] {
  if (adaptation.length > 0) return 'adaptation'
  if (visual.modified + visual.removed > 0) return 'modified'
  return visual.added > 0 ? 'new' : 'unchanged'
}

const UNCHANGED: Changes = { visual: NONE, groups: [], other: counts(0, 3, 0), adaptation: [] }
const NEW: Changes = {
  visual: counts(10, 0, 0),
  groups: [
    { group: 'textures', ...counts(6, 0, 0) },
    { group: 'models', ...counts(2, 0, 0) },
    { group: 'blockstates', ...counts(2, 0, 0) },
  ],
  other: counts(4, 2, 0),
  adaptation: [],
}
const MODIFIED: Changes = {
  visual: counts(3, 1_204, 2),
  groups: [
    { group: 'textures', ...counts(3, 1_188, 2) },
    { group: 'models', ...counts(0, 12, 0) },
    { group: 'shaders', ...counts(0, 4, 0) },
  ],
  other: counts(5, 20, 1),
  adaptation: [],
}
const ADAPTATION: Changes = {
  visual: counts(14, 3, 1),
  groups: [
    { group: 'items', ...counts(2, 1, 0) },
    { group: 'textures', ...counts(12, 2, 1) },
  ],
  other: counts(40, 12, 0),
  adaptation: [
    {
      reason: 'item-types',
      values: [
        'minecraft:special/banner_layers',
        'minecraft:condition/has_component',
        'minecraft:tint/dye_color_of_the_wearer',
      ],
    },
    { reason: 'asset-folder', values: ['equipment', 'waypoint_style'] },
    { reason: 'java', values: ['25 → 26'] },
  ],
}

const summary = (version: string, against: string, changes: Changes, comparedAt: string): AssetChangeSummary => ({
  version,
  against,
  comparedAt,
  class: classOf(changes),
  ...changes,
})

/** The results the simulated data folder holds when the engine starts: one of each class. */
export function keptAssetChanges(): Map<string, AssetChangeSummary> {
  const at = '2026-11-28T08:30:00Z'
  const kept = [
    summary('26.4-pre-2', '26.4-pre-1', ADAPTATION, at),
    summary('26.4-pre-1', '26.4-snapshot-8', MODIFIED, at),
    summary('26.4-snapshot-8', '26.4-snapshot-7', NEW, at),
    summary('26.4-snapshot-7', '26.4-snapshot-6', UNCHANGED, at),
    summary('26.4-snapshot-5', '26.4-snapshot-4', MODIFIED, at),
    summary('26.3', '26.3-rc-1', UNCHANGED, at),
  ]
  return new Map(kept.map((item) => [item.version, item]))
}

/** What a check finds for a version compared with the one before it: always the same for a pair. */
export function compareAssets(version: string, against: string, comparedAt: string): AssetChangeSummary {
  const found = [UNCHANGED, NEW, MODIFIED, ADAPTATION][fnv(`${version} ${against}`) % 4] ?? UNCHANGED
  return summary(version, against, found, comparedAt)
}
