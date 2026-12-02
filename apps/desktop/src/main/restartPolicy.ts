// When the engine process dies, the main process starts it again after a growing delay; beyond
// MAX_DEATHS deaths in DEATH_WINDOW_MS it gives up and waits for the user (`engine.restart`).
// Pure: the engine host keeps the death times and asks.

/** Deaths tolerated in the window before the engine is left `crashed`. */
export const MAX_DEATHS = 3
/** The window over which deaths are counted. */
export const DEATH_WINDOW_MS = 2 * 60_000
/** Delay before the first automatic restart; it doubles with each death in the window. */
export const FIRST_RESTART_DELAY_MS = 500
export const MAX_RESTART_DELAY_MS = 8_000

export type RestartDecision = { readonly restart: true; readonly delayMs: number } | { readonly restart: false }

/**
 * What to do after a death. `deaths` holds the times (ms) of every death so far, the last one
 * included; only those within DEATH_WINDOW_MS of `now` count.
 */
export function decideRestart(deaths: readonly number[], now: number): RestartDecision {
  const recent = deaths.filter((time) => now - time < DEATH_WINDOW_MS).length
  if (recent > MAX_DEATHS) return { restart: false }
  const delayMs = Math.min(FIRST_RESTART_DELAY_MS * 2 ** Math.max(0, recent - 1), MAX_RESTART_DELAY_MS)
  return { restart: true, delayMs }
}

/** The death times worth keeping (older ones no longer count). */
export function recentDeaths(deaths: readonly number[], now: number): number[] {
  return deaths.filter((time) => now - time < DEATH_WINDOW_MS)
}
