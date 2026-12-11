// agents/dist/agents.json: the capture agents that were built, written by scripts/build-agents.mjs.
// The engine chooses an agent only from this file, by exact game version (docs/TECHNICAL_DECISIONS.md,
// D-28): never "the closest agent" (I-1).
import { z } from 'zod'
import { RENDER_TYPES } from './agentProtocol.ts'

export const AGENTS_MANIFEST_FILE_NAME = 'agents.json'
export const AGENTS_MANIFEST_SCHEMA_VERSION = 1

/**
 * Mod loaders the agents run on. ornithe: Fabric Loader with Ornithe's gen2 intermediary (D-02).
 * neoforge (wave U6C, D-228): a second agent of a version, launched only for a collection whose mods
 * are NeoForge mods; a version has at most one agent per loader, and one that is not `neoforge`.
 */
export const AGENT_LOADERS = ['fabric', 'ornithe', 'neoforge'] as const
export type AgentLoader = (typeof AGENT_LOADERS)[number]

/** A family name of docs/VERSION_COMPATIBILITY.md, section 3: fabric-26, legacy-1.8… */
export const AgentFamilySchema = z.string().regex(/^[a-z][a-z0-9.-]*$/)

/** A plain jar file name: no folder, no drive, no traversal. Also the jars of an agents pack (D-247). */
export const AGENT_JAR_FILE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._+-]*\.jar$/
const jarFileName = z.string().regex(AGENT_JAR_FILE_PATTERN)

export const AgentEntrySchema = z.object({
  family: AgentFamilySchema,
  /** Version of the agent code (the adapter's Gradle version). */
  agentVersion: z.string().min(1),
  /** Raised whenever a change of the adapter changes the images it produces (D-11). */
  renderRevision: z.int().min(0),
  /** Protocol versions the agent speaks, as in its hello. */
  protocol: z.array(z.int().min(1)).min(1),
  /** Exact Minecraft versions this jar is built for: the "range" of the agent, spelled out. */
  gameVersions: z.array(z.string().min(1)).min(1),
  /**
   * Wave U4 (D-158): the render types proven by a real trial, when only some were. Absent: all three
   * were proven (the rule of docs/VERSION_COMPATIBILITY.md, section 1).
   */
  coverage: z
    .array(z.enum(RENDER_TYPES))
    .min(1)
    .refine((types) => new Set(types).size === types.length, 'coverage lists a render type twice')
    .optional(),
  /** The loader and its pinned version. */
  loader: z.object({ kind: z.enum(AGENT_LOADERS), version: z.string().min(1) }),
  /** The jar, next to agents.json. */
  jar: z.object({
    file: jarFileName,
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    size: z.int().min(1),
  }),
})
export type AgentEntry = z.infer<typeof AgentEntrySchema>

export const AgentsManifestSchema = z
  .object({
    schema: z.literal(AGENTS_MANIFEST_SCHEMA_VERSION),
    generatedAt: z.iso.datetime({ offset: true }),
    agents: z.array(AgentEntrySchema),
  })
  .meta({ title: 'MAS agents manifest', description: 'agents/dist/agents.json, written by scripts/build-agents.mjs.' })
export type AgentsManifest = z.infer<typeof AgentsManifestSchema>
