// The capture agents that were built (agents/dist/agents.json, written by scripts/build-agents.mjs).
// An agent is chosen only by the EXACT game version it lists, never "the closest one" (I-1, D-28),
// and only after its jar matches the manifest's SHA-256 and size.
import { AGENTS_MANIFEST_FILE_NAME, AgentsManifestSchema, type AgentEntry } from '@mas/contracts'
import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { errorCode } from '../platform/atomicWrite.ts'
import { safeJoin, SafePathError } from '../platform/safePath.ts'
import { UnsupportedVersionError, type AgentChoice } from './types.ts'

/** The manifest or a jar is unusable: unreadable, invalid, or not what the manifest says. */
export class AgentCatalogError extends Error {
  readonly path: string

  constructor(path: string, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'AgentCatalogError'
    this.path = path
  }
}

export interface AgentCatalogOptions {
  /** Names the family that would cover a version (families.ts), for the refusal message. May return null. */
  readonly expectedFamily?: (gameVersion: string) => string | null
}

export interface AgentCatalog {
  readonly agentsDir: string
  /** Set when agents.json is absent: says what to run. Null when the manifest was read. */
  readonly notice: string | null
  readonly agents: readonly AgentEntry[]
  /** Every game version that has an agent, sorted. */
  supportedVersions(): readonly string[]
  /**
   * The agent for exactly this version, after checking its jar (SHA-256 and size).
   * Throws UnsupportedVersionError when there is none, AgentCatalogError when the jar is absent or modified.
   */
  choose(gameVersion: string): Promise<AgentChoice>
  /**
   * Wave U4 (D-158): why the agent listed for this version cannot be used (jar missing, unreadable or
   * modified), or null when it can be or when no agent is listed. For the version lists: the jar's
   * SHA-256 is computed again only when its size or modification time changed since the last check
   * of this catalog. `choose` always checks the jar in full before a launch.
   */
  problemOf(gameVersion: string): Promise<string | null>
}

const REBUILD = 'run "npm run agents:build"'

const missingManifestNotice = (file: string) =>
  `no agents manifest at ${file}: run "npm run agents:build" to build the capture agents`

async function readManifest(file: string): Promise<AgentEntry[] | null> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return null
    throw new AgentCatalogError(file, `cannot read the agents manifest ${file}: ${String(error)}`, { cause: error })
  }
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch (error) {
    throw new AgentCatalogError(file, `the agents manifest ${file} is not valid JSON; ${REBUILD}`, { cause: error })
  }
  const parsed = AgentsManifestSchema.safeParse(json)
  if (!parsed.success) {
    const problems = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')
    throw new AgentCatalogError(file, `the agents manifest ${file} is invalid (${problems}); ${REBUILD}`, {
      cause: parsed.error,
    })
  }
  return parsed.data.agents
}

async function verifyJar(agentsDir: string, entry: AgentEntry): Promise<string> {
  let jarPath: string
  try {
    jarPath = safeJoin(agentsDir, entry.jar.file)
  } catch (error) {
    if (error instanceof SafePathError) {
      throw new AgentCatalogError(entry.jar.file, `agent ${entry.family}: jar name refused: ${error.message}`, {
        cause: error,
      })
    }
    throw error
  }
  let bytes: Buffer
  try {
    if (!(await stat(jarPath)).isFile()) throw Object.assign(new Error('not a file'), { code: 'ENOENT' })
    bytes = await readFile(jarPath)
  } catch (error) {
    if (errorCode(error) === 'ENOENT') {
      throw new AgentCatalogError(jarPath, `agent ${entry.family}: jar ${jarPath} is missing; ${REBUILD}`, {
        cause: error,
      })
    }
    throw new AgentCatalogError(jarPath, `agent ${entry.family}: cannot read jar ${jarPath}: ${String(error)}`, {
      cause: error,
    })
  }
  if (bytes.length !== entry.jar.size) {
    throw new AgentCatalogError(
      jarPath,
      `agent ${entry.family}: jar ${jarPath} was modified (size ${bytes.length}, manifest says ${entry.jar.size}); ${REBUILD}`,
    )
  }
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  if (sha256 !== entry.jar.sha256) {
    throw new AgentCatalogError(
      jarPath,
      `agent ${entry.family}: jar ${jarPath} was modified (SHA-256 ${sha256}, manifest says ${entry.jar.sha256}); ${REBUILD}`,
    )
  }
  return jarPath
}

function refusal(
  gameVersion: string,
  family: string | null,
  familyVersions: readonly string[],
  supported: readonly string[],
  notice: string | null,
): UnsupportedVersionError {
  // A family proves the versions it was tested on (docs/VERSION_COMPATIBILITY.md, section 7): being
  // built for its neighbours proves nothing for this one.
  const why =
    family === null
      ? 'no known agent family covers it'
      : familyVersions.length === 0
        ? `it belongs to the agent family "${family}", which is not built`
        : `it belongs to the agent family "${family}", which proves only ${familyVersions.join(', ')}`
  const next =
    family === null
      ? 'see docs/VERSION_COMPATIBILITY.md'
      : familyVersions.length === 0
        ? `build the adapter of that family (agents/adapters/${family}) following docs/MAINTENANCE.md, then run "npm run agents:build"`
        : `add this version to agents/adapters/${family} after a real test, following docs/MAINTENANCE.md, then run "npm run agents:build"`
  const have = supported.length === 0 ? 'no agent is built' : `agents are built for: ${supported.join(', ')}`
  const tail = notice === null ? '' : ` ${notice}.`
  return new UnsupportedVersionError(
    gameVersion,
    family,
    `Minecraft ${gameVersion} has no capture agent (${why}; ${have}). Images are never made with the agent of another version: ${next}.${tail}`,
  )
}

/** Reads agents/dist/agents.json. An absent manifest gives an empty catalog; an invalid one throws. */
export async function loadAgentCatalog(agentsDir: string, options: AgentCatalogOptions = {}): Promise<AgentCatalog> {
  const file = safeJoin(agentsDir, AGENTS_MANIFEST_FILE_NAME)
  const agents = await readManifest(file)
  const byVersion = new Map<string, AgentEntry>()
  for (const entry of agents ?? []) {
    // The build script refuses two agents for one version; the engine refuses it too, never picks one.
    for (const version of entry.gameVersions) {
      const other = byVersion.get(version)
      if (other !== undefined) {
        throw new AgentCatalogError(
          file,
          `the agents manifest ${file} gives game version ${version} to two agents (${other.family} and ${entry.family})`,
        )
      }
      byVersion.set(version, entry)
    }
  }
  const supported = [...byVersion.keys()].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
  const notice = agents === null ? missingManifestNotice(file) : null

  // The last verdict on each jar, with the size and modification time it was given for.
  const verdicts = new Map<AgentEntry, { readonly stamp: string; readonly problem: string | null }>()
  const stampOf = async (entry: AgentEntry): Promise<string | null> => {
    try {
      const info = await stat(safeJoin(agentsDir, entry.jar.file))
      return info.isFile() ? `${info.size}:${info.mtimeMs}` : null
    } catch {
      return null // the full check says what is wrong
    }
  }
  const verify = async (entry: AgentEntry): Promise<string> => {
    const stamp = await stampOf(entry)
    try {
      const jarPath = await verifyJar(agentsDir, entry)
      if (stamp !== null) verdicts.set(entry, { stamp, problem: null })
      return jarPath
    } catch (error) {
      if (stamp !== null && error instanceof AgentCatalogError) {
        verdicts.set(entry, { stamp, problem: error.message })
      }
      throw error
    }
  }

  return {
    agentsDir,
    notice,
    agents: agents ?? [],
    supportedVersions: () => supported,
    async choose(gameVersion) {
      const entry = byVersion.get(gameVersion)
      if (entry === undefined) {
        const family = options.expectedFamily?.(gameVersion) ?? null
        const familyVersions = supported.filter((version) => byVersion.get(version)?.family === family)
        throw refusal(gameVersion, family, familyVersions, supported, notice)
      }
      return { entry, jarPath: await verify(entry) }
    },
    async problemOf(gameVersion) {
      const entry = byVersion.get(gameVersion)
      if (entry === undefined) return null
      const known = verdicts.get(entry)
      if (known !== undefined && known.stamp === (await stampOf(entry))) return known.problem
      try {
        await verify(entry)
        return null
      } catch (error) {
        if (error instanceof AgentCatalogError) return error.message
        throw error
      }
    },
  }
}
