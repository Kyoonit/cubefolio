// The agents the engine starts with (D-247), decided by the main process before the engine starts:
// the newest installed pack of this version once checked again in full, otherwise the agents bundled
// with the application (resources/agents). Packs follow the updates: none in development (the
// repository's agents/dist stays the developer's), none without a key to check a signature with.
import { RELEASE_VERSION_PATTERN, SUPPORTED_PROTOCOL_VERSIONS } from '@mas/contracts'
import type { AgentPackManagerDeps } from './agentPackManager.ts'
import { inUseOf } from './packPlan.ts'
import { chooseAgents, readBundled, type BundledAgents } from './packStore.ts'

export interface AgentPacksStartOptions {
  readonly packaged: boolean
  /** The keys of the update files (releaseKeys.json, or a test build's): the same ones vouch for packs. */
  readonly keys: readonly string[]
  readonly dataDir: string
  readonly appVersion: string
  /** The signed `product` (PRODUCT.appUserModelId). */
  readonly product: string
  /** resources/agents of the installed application (agents/dist in development). */
  readonly bundledDir: string
  readonly log?: (message: string, detail?: unknown) => void
}

export async function prepareAgentPacks(options: AgentPacksStartOptions): Promise<AgentPackManagerDeps['setup']> {
  const { bundledDir, log } = options
  let bundled: BundledAgents | null = null
  try {
    bundled = await readBundled(bundledDir)
  } catch (error) {
    log?.('the bundled agents manifest could not be read', error instanceof Error ? error.message : error)
  }
  const unavailable = (reason: 'development' | 'no-release-key' | 'no-bundled-agents') => ({
    kind: 'unavailable' as const,
    reason,
    inUse: bundled === null ? null : inUseOf(bundled.manifest, 'bundled', null),
    dir: bundledDir,
  })
  if (!options.packaged || !RELEASE_VERSION_PATTERN.test(options.appVersion)) return unavailable('development')
  if (options.keys.length === 0) return unavailable('no-release-key')
  if (bundled === null) return unavailable('no-bundled-agents')
  const rules = {
    product: options.product,
    appVersion: options.appVersion,
    keys: options.keys,
    protocols: SUPPORTED_PROTOCOL_VERSIONS,
    bundledGeneratedAt: bundled.manifest.generatedAt,
  }
  try {
    const choice = await chooseAgents({ dataDir: options.dataDir, appVersion: options.appVersion, bundled, rules, log })
    return { kind: 'ready', rules, bundled, choice }
  } catch (error) {
    // Never keeps the application from starting: the bundled agents, and the reason for the window.
    const message = error instanceof Error ? error.message : String(error)
    log?.('the installed agents packs could not be read', message)
    const fallback = { code: 'unknown' as const, message: `the installed agents could not be read: ${message}` }
    return {
      kind: 'ready',
      rules,
      bundled,
      choice: { dir: bundledDir, source: 'bundled', manifest: bundled.manifest, sha256: bundled.sha256, fallback },
    }
  }
}
