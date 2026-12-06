// Agent families (docs/VERSION_COMPATIBILITY.md, section 3). expectedFamily only NAMES the family
// that would cover a version, for a refusal message; it never selects an agent (the agent
// manifest does, agentCatalog.ts).
import type { CatalogSnapshot } from './types.ts'
import { findVersion } from './versionCatalog.ts'

export interface AgentFamilyRange {
  readonly family: string
  /** First Minecraft version of the family. */
  readonly first: string
  /** Last version of the family, or null for "and later". */
  readonly last: string | null
}

/** Oldest first. Keep in step with docs/VERSION_COMPATIBILITY.md, section 3. */
export const AGENT_FAMILY_RANGES: readonly AgentFamilyRange[] = [
  // Wave U5B: the eras before 1.8 of docs/MAJOR_UPDATE_PLAN.md, section 6 (Ornithe, Feather, LWJGL 2),
  // each confirmed by complete generations of its versions with the real game (D-191, D-202).
  { family: 'legacy-1.0-1.2', first: '1.0', last: '1.2.5' },
  { family: 'legacy-1.3-1.5', first: '1.3.1', last: '1.5.2' },
  { family: 'legacy-1.6', first: '1.6.1', last: '1.6.4' },
  { family: 'legacy-1.7', first: '1.7.2', last: '1.7.10' },
  { family: 'legacy-1.8', first: '1.8', last: '1.8.9' },
  { family: 'legacy-1.9-1.12', first: '1.9', last: '1.12.2' },
  // Wave U5A (D-164): Ornithe covers 1.13 to 1.14.4 with one set of mappings (Feather), where Fabric
  // has no intermediary before 1.14 and Mojang's mappings start at 1.14.4.
  { family: 'legacy-1.13-1.14', first: '1.13', last: '1.14.4' },
  { family: 'fabric-1.15-1.16', first: '1.15', last: '1.16.5' },
  { family: 'fabric-1.17-1.19.2', first: '1.17', last: '1.19.2' },
  { family: 'fabric-1.19.3-1.20.4', first: '1.19.3', last: '1.20.4' },
  { family: 'fabric-1.20.5-1.21.1', first: '1.20.5', last: '1.21.1' },
  { family: 'fabric-1.21.2-1.21.4', first: '1.21.2', last: '1.21.4' },
  { family: 'fabric-1.21.5-1.21.11', first: '1.21.5', last: '1.21.11' },
  { family: 'fabric-26', first: '26.1', last: null },
]

/**
 * Wave U6C (D-228): the NeoForge family of each Fabric family compiled against Mojang's names (1.20.5
 * and later). Same version bounds, so a version's NeoForge agent shares the render code of its Fabric
 * agent; before 1.20.5 NeoForge is not offered (no family).
 */
export const NEOFORGE_FAMILIES: ReadonlyMap<string, string> = new Map([
  ['fabric-1.20.5-1.21.1', 'neoforge-1.20.5-1.21.1'],
  ['fabric-1.21.2-1.21.4', 'neoforge-1.21.2-1.21.4'],
  ['fabric-1.21.5-1.21.11', 'neoforge-1.21.5-1.21.11'],
  ['fabric-26', 'neoforge-26'],
])

/**
 * The family whose release-date interval contains the version. A version released between two
 * families (typically a snapshot) goes to the family whose first version comes out right after. Null
 * before 1.0, or when the version is not in the catalog. This is a naming aid based on dates: a
 * pre-release follows its date, so it is named by its own release, and so does a weekly snapshot in
 * most periods. Limit: the catalog does not say which release a weekly snapshot leads to, so one
 * released while the previous line was still patched (14w02a, during 1.7.5 to 1.7.10) is named by
 * that line's family (D-158). With `loader` `neoforge` (wave U6C, D-228): the NeoForge family of the
 * same versions (NEOFORGE_FAMILIES), null where NeoForge is not offered.
 */
export function expectedFamily(versionId: string, snapshot: CatalogSnapshot, loader?: 'neoforge'): string | null {
  const family = defaultFamily(versionId, snapshot)
  if (loader !== 'neoforge' || family === null) return family
  return NEOFORGE_FAMILIES.get(family) ?? null
}

function defaultFamily(versionId: string, snapshot: CatalogSnapshot): string | null {
  const version = findVersion(snapshot, versionId)
  if (version === undefined) return null
  const time = Date.parse(version.releaseTime)
  if (Number.isNaN(time)) return null

  const timeOf = (id: string): number | null => {
    const entry = findVersion(snapshot, id)
    return entry === undefined ? null : Date.parse(entry.releaseTime)
  }

  for (const range of AGENT_FAMILY_RANGES) {
    if (versionId === range.first || versionId === range.last) return range.family
  }
  // The oldest first version the catalog knows bounds everything (a partial catalog may lack 1.0).
  let first: number | null = null
  for (const range of AGENT_FAMILY_RANGES) {
    first = timeOf(range.first)
    if (first !== null) break
  }
  if (first === null || time < first) return null

  for (const range of AGENT_FAMILY_RANGES) {
    if (range.last === null) return range.family
    const last = timeOf(range.last)
    // A family whose last version is unknown to the catalog cannot bound anything: skip it.
    if (last !== null && time <= last) return range.family
  }
  return null
}
