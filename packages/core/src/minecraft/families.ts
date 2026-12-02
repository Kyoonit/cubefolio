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
  { family: 'legacy-1.8', first: '1.8', last: '1.8.9' },
  { family: 'legacy-1.9-1.12', first: '1.9', last: '1.12.2' },
  { family: 'legacy-1.13', first: '1.13', last: '1.13.2' },
  { family: 'fabric-1.14', first: '1.14', last: '1.14.4' },
  { family: 'fabric-1.15-1.16', first: '1.15', last: '1.16.5' },
  { family: 'fabric-1.17-1.19.2', first: '1.17', last: '1.19.2' },
  { family: 'fabric-1.19.3-1.20.4', first: '1.19.3', last: '1.20.4' },
  { family: 'fabric-1.20.5-1.21.1', first: '1.20.5', last: '1.21.1' },
  { family: 'fabric-1.21.2-1.21.4', first: '1.21.2', last: '1.21.4' },
  { family: 'fabric-1.21.5-1.21.11', first: '1.21.5', last: '1.21.11' },
  { family: 'fabric-26', first: '26.1', last: null },
]

/**
 * The family whose release-date interval contains the version. A version released between two
 * families (typically a snapshot) goes to the family whose first version comes out right after.
 * Null before 1.8, or when the version is not in the catalog. This is a naming aid based on dates:
 * snapshots released while an older family was still being patched can be named one family early.
 */
export function expectedFamily(versionId: string, snapshot: CatalogSnapshot): string | null {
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
  const first = timeOf(AGENT_FAMILY_RANGES[0]!.first)
  if (first === null || time < first) return null

  for (const range of AGENT_FAMILY_RANGES) {
    if (range.last === null) return range.family
    const last = timeOf(range.last)
    // A family whose last version is unknown to the catalog cannot bound anything: skip it.
    if (last !== null && time <= last) return range.family
  }
  return null
}
