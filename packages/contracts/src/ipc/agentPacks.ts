// Agents packs (D-247): new capture agents for the installed version of the application, without a
// new release of it. The main process reads the pack of the GitHub release of its own version, checks
// it (Ed25519 signature, no older agents, protocol, every jar's SHA-256 and size), installs it on the
// user's click and gives its folder to the engine. The window only shows this state and asks.
import { z } from 'zod'
import { AGENT_LOADERS } from '../agentsManifest.ts'
import { UPDATE_UNAVAILABLE_REASONS, UpdateBusySchema } from './updates.ts'

export const AGENTS_PACK_PHASES = [
  /** Packs cannot work in this build (as updates: `unavailableReason`). */
  'unavailable',
  /** Nothing checked yet in this run. */
  'idle',
  'checking',
  /** The release of this version has no pack, or nothing newer than the agents in use. */
  'none',
  /** A newer pack is published and its signature and manifest were checked. */
  'available',
  /** Its jars are downloaded or copied, then checked, then written. */
  'installing',
  /** Installed: the engine uses it once it restarts (or at the next start of the application). */
  'installed',
  'error',
] as const
export type AgentsPackPhase = (typeof AGENTS_PACK_PHASES)[number]

/** Why packs cannot work in this build: those of the updates, or no readable bundled agents.json. */
export const AGENTS_PACK_UNAVAILABLE_REASONS = [...UPDATE_UNAVAILABLE_REASONS, 'no-bundled-agents'] as const
export type AgentsPackUnavailableReason = (typeof AGENTS_PACK_UNAVAILABLE_REASONS)[number]

export const AGENTS_PACK_ERROR_CODES = [
  /** The release could not be reached; the next check tries again. */
  'network',
  /** The signature is missing, wrong, or made by a key this version does not know. */
  'signature',
  /** The pack is not newer than the agents bundled with this version, or than the agents in use. */
  'older',
  /** An agent of the pack speaks no protocol version this application speaks. */
  'protocol',
  /** agents.json is unreadable, too large, or not a consistent list of agents. */
  'manifest',
  /** A jar is missing from the release, or does not match its SHA-256 or its size. */
  'jar',
  /** A download led to a host outside the allow-list (a redirect elsewhere): refused. */
  'host',
  /** The pack could not be written in the data folder. */
  'disk',
  'unknown',
] as const
export type AgentsPackErrorCode = (typeof AGENTS_PACK_ERROR_CODES)[number]

const isoDate = z.iso.datetime({ offset: true })
const count = z.int().min(0)
const gameVersion = z.string().min(1).max(64)
const message = z.string().max(2000)

export const AgentsPackErrorSchema = z.object({ code: z.enum(AGENTS_PACK_ERROR_CODES), message })
export type AgentsPackError = z.infer<typeof AgentsPackErrorSchema>

/** The agents the engine uses now. */
export const AgentsInUseSchema = z.object({
  /** `bundled`: those of the installer; `pack`: an installed pack. */
  source: z.enum(['bundled', 'pack']),
  /** The generatedAt of the agents.json in use. */
  generatedAt: isoDate,
  /** Minecraft versions that have an agent (any loader). */
  versions: count,
  agents: count,
  /** An installed pack could not be used at start (checked again every time): why. Bundled agents are used. */
  fallback: AgentsPackErrorSchema.nullable(),
})
export type AgentsInUse = z.infer<typeof AgentsInUseSchema>

/** An agent of the pack that replaces the one in use for the same version and loader. */
export const AgentsPackChangeSchema = z.object({
  gameVersion,
  loader: z.enum(AGENT_LOADERS),
  family: z.string().min(1).max(100),
  agentVersion: z.string().min(1).max(100),
  /** Its render revision differs from the one in use: images of that version may change (D-11). */
  renderRevisionChanged: z.boolean(),
})
export type AgentsPackChange = z.infer<typeof AgentsPackChangeSchema>

/** What a published pack would change, against the agents in use. Lists are bounded and sorted. */
export const AgentsPackOfferSchema = z.object({
  generatedAt: isoDate,
  /** Minecraft versions that gain an agent. */
  addedVersions: z.array(gameVersion).max(2000),
  /** Agents replaced by another jar. */
  changed: z.array(AgentsPackChangeSchema).max(2000),
  /** Minecraft versions that lose their agent with this pack. */
  removedVersions: z.array(gameVersion).max(2000),
  /** Jars downloaded from the release, and their total size; the others are copied from the installer. */
  download: z.object({ files: count, bytes: count }),
  /** Minecraft versions the pack covers in all. */
  versions: count,
})
export type AgentsPackOffer = z.infer<typeof AgentsPackOfferSchema>

export const AgentsPackStateSchema = z.object({
  phase: z.enum(AGENTS_PACK_PHASES),
  unavailableReason: z.enum(AGENTS_PACK_UNAVAILABLE_REASONS).nullable(),
  /** Null when the agents manifest in use could not be read (development without built agents). */
  inUse: AgentsInUseSchema.nullable(),
  /** The newer pack, once its signature and manifest are checked. */
  available: AgentsPackOfferSchema.nullable(),
  /** While installing: jars done out of jars of the pack. */
  progress: z.object({ done: count, total: count }).nullable(),
  /** Installed and waiting for the engine to restart: the generatedAt of that pack. */
  installed: z.object({ generatedAt: isoDate }).nullable(),
  error: AgentsPackErrorSchema.nullable(),
  lastCheckedAt: isoDate.nullable(),
})
export type AgentsPackState = z.infer<typeof AgentsPackStateSchema>

/** The answer to an installation or an engine restart: refused (and why) while work runs. */
export const AgentsPackActionResultSchema = z.object({
  state: AgentsPackStateSchema,
  /** Null when the action ran; what keeps it from running otherwise (operations, a game client). */
  refused: UpdateBusySchema.nullable(),
})
export type AgentsPackActionResult = z.infer<typeof AgentsPackActionResultSchema>
