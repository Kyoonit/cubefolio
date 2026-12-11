// What a checked pack would change, and where each of its jars comes from (D-247). Pure. A jar
// identical to one of the installer (same SHA-256 and size, whatever its name) is copied from the
// bundled agents; every other jar is downloaded from the release of this version.
import type { AgentEntry, AgentsManifest } from '@mas/contracts'
import type { AgentsInUse, AgentsPackChange, AgentsPackOffer } from '@mas/contracts/ipc'
import { slotOf } from './packCheck.ts'

export interface PlannedJar {
  /** The name in the pack (and in its folder). */
  readonly file: string
  readonly sha256: string
  readonly size: number
  /** `bundle`: copied from `bundledFile` of the bundled agents; `release`: downloaded. */
  readonly from: 'bundle' | 'release'
  readonly bundledFile: string | null
}

export interface PackPlan {
  readonly offer: AgentsPackOffer
  readonly jars: readonly PlannedJar[]
}

const byVersion = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true })

/** Every Minecraft version that has an agent, any loader. */
export function versionsOf(manifest: AgentsManifest): Set<string> {
  return new Set(manifest.agents.flatMap((agent) => agent.gameVersions))
}

function bySlot(manifest: AgentsManifest): Map<string, AgentEntry> {
  const table = new Map<string, AgentEntry>()
  for (const agent of manifest.agents) {
    for (const version of agent.gameVersions) table.set(`${slotOf(agent)}:${version}`, agent)
  }
  return table
}

/** The agents in use, as Settings › Updates shows them. */
export function inUseOf(
  manifest: AgentsManifest,
  source: AgentsInUse['source'],
  fallback: AgentsInUse['fallback'],
): AgentsInUse {
  return {
    source,
    generatedAt: manifest.generatedAt,
    versions: versionsOf(manifest).size,
    agents: manifest.agents.length,
    fallback,
  }
}

export function planPack(pack: AgentsManifest, bundled: AgentsManifest, inUse: AgentsManifest): PackPlan {
  const bundledJars = new Map<string, string>()
  for (const agent of bundled.agents) bundledJars.set(`${agent.jar.sha256}:${String(agent.jar.size)}`, agent.jar.file)

  const jars: PlannedJar[] = []
  const seen = new Set<string>()
  for (const agent of pack.agents) {
    const { file, sha256, size } = agent.jar
    if (seen.has(file)) continue
    seen.add(file)
    const bundledFile = bundledJars.get(`${sha256}:${String(size)}`) ?? null
    jars.push({ file, sha256, size, from: bundledFile === null ? 'release' : 'bundle', bundledFile })
  }

  const packVersions = versionsOf(pack)
  const usedVersions = versionsOf(inUse)
  const used = bySlot(inUse)
  const changed: AgentsPackChange[] = []
  for (const [slot, agent] of bySlot(pack)) {
    const previous = used.get(slot)
    if (previous === undefined || previous.jar.sha256 === agent.jar.sha256) continue
    changed.push({
      gameVersion: slot.slice(slot.indexOf(':') + 1),
      loader: agent.loader.kind,
      family: agent.family,
      agentVersion: agent.agentVersion,
      renderRevisionChanged: previous.renderRevision !== agent.renderRevision,
    })
  }
  changed.sort((a, b) => byVersion(a.gameVersion, b.gameVersion) || a.loader.localeCompare(b.loader))
  const downloaded = jars.filter((jar) => jar.from === 'release')
  return {
    jars,
    offer: {
      generatedAt: pack.generatedAt,
      addedVersions: [...packVersions].filter((version) => !usedVersions.has(version)).sort(byVersion),
      changed,
      removedVersions: [...usedVersions].filter((version) => !packVersions.has(version)).sort(byVersion),
      download: { files: downloaded.length, bytes: downloaded.reduce((total, jar) => total + jar.size, 0) },
      versions: packVersions.size,
    },
  }
}
