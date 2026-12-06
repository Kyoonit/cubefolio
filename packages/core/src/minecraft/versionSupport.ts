// Version support (wave U4, D-158): the status of one version, from what agents/dist/agents.json says
// about it. Pure. `partial` comes only from the coverage an agent entry declares after a real trial;
// an entry without `coverage` claims the three render types, as every agent built before U4.
import { RENDER_TYPES, type AgentEntry, type VersionSupport } from '@mas/contracts'

export interface VersionSupportFacts {
  /** The agent listed for exactly this version, or null. */
  readonly entry: AgentEntry | null
  /** Why that agent cannot be used (AgentCatalog.problemOf: jar missing or modified), or null. */
  readonly problem: string | null
  /** The family that covers the version or would cover it (families.ts), or null (before 1.8). */
  readonly family: string | null
}

export function supportOf({ entry, problem, family }: VersionSupportFacts): VersionSupport {
  if (entry === null) {
    return { status: 'not-yet', reason: family === null ? 'no-family' : 'no-agent', coverage: [], detail: null }
  }
  if (problem !== null) return { status: 'error', reason: 'agent-unusable', coverage: [], detail: problem }
  const declared = entry.coverage
  // In the order of RENDER_TYPES, whatever the order of the manifest.
  const coverage = RENDER_TYPES.filter((type) => declared === undefined || declared.includes(type))
  return coverage.length === RENDER_TYPES.length
    ? { status: 'supported', reason: null, coverage, detail: null }
    : { status: 'partial', reason: 'partial-coverage', coverage, detail: null }
}

/** True for the statuses that can render (`supported` and `partial`): the `supported` column of the list. */
export const canRender = (support: VersionSupport): boolean =>
  support.status === 'supported' || support.status === 'partial'
