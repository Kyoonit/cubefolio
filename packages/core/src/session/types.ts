// Shared types of the session/ folder, fixed before the wave 02 lots started
// (wave 02) and extended by wave 03 (enumeration and jobs). The command line and, later, the
// workflows use RenderSession only through these types.
import type { InventoryEntry, MessageOf, RenderType } from '@mas/contracts'
import type { CrashEvidence, GameExit, GameProcess } from '../minecraft/types.ts'

export type HelloBody = MessageOf<'hello'>['body']
export type ReadyBody = MessageOf<'ready'>['body']
export type HeartbeatBody = MessageOf<'heartbeat'>['body']
export type LogBody = MessageOf<'log'>['body']
export type EnumerateBody = MessageOf<'enumerate'>['body']
export type RenderBody = MessageOf<'render'>['body']
export type RenderedBody = MessageOf<'rendered'>['body']
export type FailedBody = MessageOf<'failed'>['body']

/** The agent's answer to one render job. */
export type RenderOutcome =
  { readonly kind: 'rendered'; readonly body: RenderedBody } | { readonly kind: 'failed'; readonly body: FailedBody }

/** Delays of a session, in milliseconds. Defaults: DEFAULT_SESSION_TIMEOUTS (session/README.md). */
export interface SessionTimeouts {
  /** From the start of the game process to a valid hello. */
  readonly helloMs: number
  /** From welcome to ready (studio world created or opened). */
  readonly readyMs: number
  /** Silence after which the agent is declared frozen (docs/AGENT_PROTOCOL.md: 20 s). */
  readonly heartbeatSilenceMs: number
  /** After shutdown: how long to wait for bye and the exit before killing the process tree. */
  readonly stopMs: number
  /**
   * Jobs wait for an answer and none arrives for this long: the game is considered stuck, the
   * session fails with render_timeout and its process tree is killed (wave 03).
   */
  readonly renderJobMs: number
  /** From enumerate to the last inventory chunk; beyond, the session fails with enumeration_failed. */
  readonly enumerateMs: number
}

/** Properties handed to the game: -Dmas.port, -Dmas.token, -Dmas.session, -Dmas.out. */
export interface AgentLaunchProperties {
  readonly port: number
  /** One-time token, random, never logged. */
  readonly token: string
  readonly session: string
  /** Session folder where the agent writes its images (wave 03 onwards). */
  readonly outDir: string
}

/** How a session starts its game: prepares install, instance and command, then spawns. */
export interface SessionLauncher {
  start(properties: AgentLaunchProperties): Promise<GameProcess>
  /**
   * The render types a real trial proved for this version (agents.json `coverage`, D-158), when its
   * agent entry declares them; absent, the three. A job of another type is refused (renderRun.ts).
   */
  readonly coverage?: readonly RenderType[]
}

export const SESSION_ERROR_CODES = [
  /** The game could not be started. */
  'launch_failed',
  /** No valid hello within helloMs. */
  'hello_timeout',
  /** No ready within readyMs. */
  'ready_timeout',
  /** No message for heartbeatSilenceMs. */
  'agent_frozen',
  /** The game exited without being asked to: window closed by the user, or crash. */
  'client_closed',
  'game_crashed',
  /** The agent sent a wrong token: it is not the game this session launched. */
  'invalid_token',
  /** No protocol version in common. */
  'protocol_mismatch',
  /** The agent sent a fatal error. */
  'agent_error',
  /** A message that breaks the protocol (undecodable, out of order), or a render line the agent refused. */
  'protocol_violation',
  /** The agent could not list the elements (its error), sent its chunks out of order, or took too long. */
  'enumeration_failed',
  /** Jobs waited longer than renderJobMs without any answer: the game is stuck, its tree is killed. */
  'render_timeout',
  /** The session was stopped while a job or the enumeration waited for its answer. */
  'session_stopped',
] as const
export type SessionErrorCode = (typeof SESSION_ERROR_CODES)[number]

export class SessionError extends Error {
  readonly code: SessionErrorCode
  /** Set when the game exited abnormally. */
  readonly crash: CrashEvidence | null

  constructor(code: SessionErrorCode, message: string, options?: ErrorOptions & { crash?: CrashEvidence | null }) {
    super(message, options)
    this.name = 'SessionError'
    this.code = code
    this.crash = options?.crash ?? null
  }
}

export type SessionState =
  'created' | 'launching' | 'handshake' | 'studio' | 'ready' | 'stopping' | 'stopped' | 'failed'

export interface SessionEvents {
  onState?(state: SessionState): void
  onLog?(log: LogBody): void
  onHeartbeat?(heartbeat: HeartbeatBody): void
  /** The session failed during or after start(): frozen agent, closed window, crash… */
  onFailed?(error: SessionError): void
}

export interface SessionReady {
  readonly sessionId: string
  readonly protocol: number
  readonly hello: HelloBody
  readonly ready: ReadyBody
  /** The launcher's coverage (SessionLauncher.coverage), when it declares one. */
  readonly coverage?: readonly RenderType[]
  readonly durations: {
    /** Game process started → hello received. */
    readonly launchToHelloMs: number
    /** hello → ready. */
    readonly helloToReadyMs: number
    /** start() called → ready. */
    readonly totalMs: number
  }
}

export interface SessionStop {
  /** The agent said bye and the game exited by itself within stopMs. */
  readonly clean: boolean
  readonly byeReason: string | null
  readonly exit: GameExit
  readonly durationMs: number
}

/** Life cycle of one game session (wave 02: start, ready, stop; wave 03: enumeration and jobs). */
export interface RenderSession {
  readonly id: string
  readonly state: SessionState
  /** Why the session failed, once its state is "failed". */
  readonly failure: SessionError | null
  /** Launches the game and resolves once the studio world is ready. Rejects with SessionError. */
  start(): Promise<SessionReady>
  /** Asks the agent to stop, waits, then kills the process tree if needed. Never rejects. */
  stop(reason?: string): Promise<SessionStop>
  /**
   * Once ready: asks the game for its elements and resolves with the entries of every chunk, in
   * order. One enumeration at a time (a second call throws). Rejects with a SessionError:
   * enumeration_failed (the agent's error, a chunk out of order, enumerateMs exceeded), the failure
   * of the session, or session_stopped.
   */
  enumerate(request: EnumerateBody): Promise<readonly InventoryEntry[]>
  /**
   * Once ready: sends one job and resolves with the agent's answer, rendered or failed. Throws a
   * RangeError when MAX_OUTSTANDING_JOBS jobs already wait for an answer (back-pressure), an Error
   * before ready or for a job identifier already waiting. A failure of the session rejects every job
   * still waiting with that SessionError; a stop rejects them with session_stopped; a render line the
   * agent refused rejects that job with protocol_violation.
   */
  render(job: RenderBody): Promise<RenderOutcome>
  /** Asks the agent to drop jobs not yet started; each one is answered with failed `cancelled`. */
  cancel(jobs: readonly string[] | 'all'): void
  /** Jobs sent and not yet answered. */
  readonly outstanding: number
  /** The latest heartbeat of the agent, or null before the first one. */
  readonly lastHeartbeat: HeartbeatBody | null
}

/**
 * A session as createRenderSession returns it: RenderSession with its failure observable
 * (session/README.md). The two names denote the same type.
 */
export type ManagedRenderSession = RenderSession
