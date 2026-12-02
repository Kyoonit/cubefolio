// Everything a version needs before a session, in the order that keeps the invariants: the agent
// is chosen first (a version without agent is refused before any download, I-1 and C6), then the
// game and its loader are installed and verified, then its Java runtime.
import type { AgentCatalog } from './agentCatalog.ts'
import type {
  AgentChoice,
  DownloadOptions,
  InstalledGame,
  InstallReport,
  JavaRuntime,
  JavaRuntimes,
  MinecraftRuntime,
} from './types.ts'

export interface VersionServices {
  readonly agents: AgentCatalog
  readonly runtime: MinecraftRuntime
  readonly javaRuntimes: JavaRuntimes
}

export interface PreparedVersion {
  readonly agent: AgentChoice
  readonly game: InstalledGame
  readonly java: JavaRuntime
  readonly install: InstallReport
  /** Whole preparation, Java included. */
  readonly durationMs: number
}

export async function prepareVersion(
  services: VersionServices,
  gameVersion: string,
  options: DownloadOptions = {},
): Promise<PreparedVersion> {
  const started = Date.now()
  const agent = await services.agents.choose(gameVersion)
  const install = await services.runtime.install(gameVersion, agent.entry.loader, options)
  const java = await services.javaRuntimes.ensure(install.game.javaComponent, {
    ...options,
    phase: `java:${install.game.javaComponent}`,
  })
  return { agent, game: install.game, java, install, durationMs: Date.now() - started }
}
