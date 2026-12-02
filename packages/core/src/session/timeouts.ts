// Default delays of a render session. Rationale for each value: session/README.md.
import type { SessionTimeouts } from './types.ts'

/** The agent sends a heartbeat this often (docs/AGENT_PROTOCOL.md, section 1). */
export const HEARTBEAT_INTERVAL_MS = 2_000

export const DEFAULT_SESSION_TIMEOUTS: SessionTimeouts = {
  helloMs: 120_000,
  readyMs: 120_000,
  /** Ten missed heartbeats: 20 s. */
  heartbeatSilenceMs: 10 * HEARTBEAT_INTERVAL_MS,
  stopMs: 15_000,
  renderJobMs: 120_000,
  enumerateMs: 300_000,
}

/**
 * How long the engine waits for the game process to report its exit after the connection to the
 * agent dropped, to tell a crash from a closed window.
 */
export const EXIT_GRACE_MS = 1_500

/** A render run writes session.json at most this often while it renders (and always at the end). */
export const MANIFEST_WRITE_INTERVAL_MS = 2_000

/**
 * After an interruption (signal), how long a render run waits for the answers of the jobs already
 * sent (the agent answers `cancelled` for those not started) before it stops the game.
 */
export const ABORT_DRAIN_MS = 10_000
