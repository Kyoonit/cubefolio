// What `render run` and `bench render` share with `session smoke`: the licence attestation, the
// preparation of the version, the game sessions they open, and Ctrl+C.
import {
  prepareVersion,
  type InstanceEnvironment,
  type Logger,
  type ManagedRenderSession,
  type MinecraftServices,
  type PreparedVersion,
  type SessionEvents,
} from '@mas/core'
import { ensureLicenseOwnership } from './license.ts'
import {
  cliLogger,
  formatDuration,
  INTERRUPT_EXIT_CODES,
  locations,
  progressPrinter,
  type CommandContext,
  type InterruptSignal,
} from './shared.ts'

/** SIGINT and SIGTERM for one command: aborts its signal and runs the registered stops once. */
export class Interrupts {
  signal: InterruptSignal | null = null
  readonly controller = new AbortController()
  readonly #stops = new Set<() => void>()
  readonly #release: () => void

  constructor(ctx: CommandContext, doing: string) {
    this.#release = ctx.deps.onInterrupt((signal) => {
      if (this.signal !== null) return
      this.signal = signal
      ctx.io.stderr(`\n${signal}: ${doing}...\n`)
      this.controller.abort()
      for (const stop of this.#stops) stop()
    })
  }

  /** Runs `stop` on the first signal (at once if it already came). */
  onSignal(stop: () => void): void {
    this.#stops.add(stop)
    if (this.signal !== null) stop()
  }

  /** 130 or 143 once a signal came, otherwise null. */
  get exitCode(): number | null {
    return this.signal === null ? null : INTERRUPT_EXIT_CODES[this.signal]
  }

  dispose(): void {
    this.#release()
  }
}

export interface PreparedGame {
  readonly services: MinecraftServices
  readonly prepared: PreparedVersion
  readonly logger: Logger
  readonly prepareMs: number
}

/**
 * The attestation (an explicit refusal returns null), the engine over the data folder, then the
 * version, its loader, its agent and its Java runtime, with the download progress on stderr. Wave U6C
 * (D-228, D-233): `loader` `neoforge` (collectionAgentLoader of a collection of NeoForge mods) prepares
 * the version with its NeoForge agent and installs NeoForge; absent, the version's own agent, as before.
 */
export async function prepareGame(
  ctx: CommandContext,
  command: string,
  version: string,
  accept: boolean,
  signal: AbortSignal,
  loader?: 'neoforge',
): Promise<PreparedGame | null> {
  const { io, deps } = ctx
  if (!(await ensureLicenseOwnership(ctx, command, accept))) return null
  const where = await locations(deps)
  const logger = cliLogger(io)
  const services = await deps.createServices({ dataDir: where.dataDir, env: where.env, logger })
  io.stderr(`Preparing Minecraft ${version}${loader === 'neoforge' ? ' with NeoForge' : ''}...\n`)
  const prepared = await (deps.prepareVersion ?? prepareVersion)(services, version, {
    signal,
    onProgress: progressPrinter(io, () => deps.now()),
    ...(loader === undefined ? {} : { loader }),
  })
  io.stderr(
    `Prepared in ${formatDuration(prepared.durationMs)}: agent ${prepared.agent.entry.family} ${prepared.agent.entry.agentVersion}, ` +
      `profile ${prepared.game.profileId}, Java ${prepared.java.component} ${prepared.java.version}\n`,
  )
  return { services, prepared, logger, prepareMs: prepared.durationMs }
}

/**
 * A new game session writing into the session folder (not started). With an environment (wave U6A,
 * D-215) the game runs in its own instance with the environment's packs; without one, in the shared
 * instance of the version, exactly as before (the launcher gets no `environment` key at all).
 */
export function openGameSession(
  ctx: CommandContext,
  game: PreparedGame,
  options: {
    readonly sessionDir: string
    readonly sessionId: string
    readonly events?: SessionEvents
    readonly environment?: InstanceEnvironment
  },
): ManagedRenderSession {
  const { prepared, services, logger } = game
  const launcher = ctx.deps.createLauncher({
    runtime: services.runtime,
    instances: services.instances,
    agent: prepared.agent,
    game: prepared.game,
    java: prepared.java,
    ...(options.environment === undefined ? {} : { environment: options.environment }),
    logDir: options.sessionDir,
    logger,
  })
  return ctx.deps.render.createRenderSession({
    launcher,
    sessionDir: options.sessionDir,
    id: options.sessionId,
    logger,
    ...(options.events === undefined ? {} : { events: options.events }),
  })
}
