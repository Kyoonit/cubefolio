// The GameAccess of the update workflows (packages/core/src/workflows/types.ts) over a version the
// command line prepared (game.ts): the client jar of the store, the agent chosen for that version,
// the sessions folder of the data folder, and game sessions opened as `render run` opens them. With
// resource packs (wave U6A, D-215, D-217) the access carries the collection's environment, resolved
// for that version, and its sessions launch the environment's own instance with those packs; the
// workflow refuses a collection whose packs are not exactly these (assertEnvironment).
import type { ResourcePackRef } from '@mas/contracts'
import { storePaths, type GameAccess, type ResolvedEnvironment } from '@mas/core'
import { collectionEnvironment, instanceEnvironmentOf } from './environmentShared.ts'
import { openGameSession, type PreparedGame } from './game.ts'
import { formatDuration, type CommandContext } from './shared.ts'

/** The client jar of the version prepared (installed and checked by prepareVersion). */
export function preparedClientJar(game: PreparedGame): string {
  return storePaths(game.services.folders.store).clientJar(game.prepared.game.gameVersion)
}

/**
 * The environment of a collection's `resourcePacks` for the version prepared, every pack checked and
 * opened once (environmentShared.ts), or null without packs. Throws EnvironmentError, PackLayerError or
 * VersionPackFormatError before any game is launched.
 */
export function preparedEnvironment(
  game: PreparedGame,
  resourcePacks: readonly ResourcePackRef[],
): Promise<ResolvedEnvironment | null> {
  return collectionEnvironment(
    game.services.folders.dataDir,
    resourcePacks,
    game.prepared.game.gameVersion,
    preparedClientJar(game),
    game.logger,
  )
}

export function gameAccess(
  ctx: CommandContext,
  game: PreparedGame,
  environment: ResolvedEnvironment | null = null,
): GameAccess {
  const { prepared, logger } = game
  const version = prepared.game.gameVersion
  const startedAt = performance.now()
  const instance = environment === null ? undefined : instanceEnvironmentOf(environment)
  return {
    version,
    clientJar: preparedClientJar(game),
    agent: { family: prepared.agent.entry.family, renderRevision: prepared.agent.entry.renderRevision },
    environment,
    sessionsDir: game.services.folders.sessions,
    logger,
    openSession: (attempt, sessionDir, sessionId) =>
      openGameSession(ctx, game, {
        sessionDir,
        sessionId,
        ...(instance === undefined ? {} : { environment: instance }),
        events: {
          onState: (state) =>
            ctx.io.stderr(
              `  [${formatDuration(performance.now() - startedAt)}] ${sessionId}, game launch ${attempt}: ${state}\n`,
            ),
          onLog: (log) => {
            if (log.level === 'warn' || log.level === 'error') ctx.io.stderr(`  agent ${log.level}: ${log.message}\n`)
          },
        },
      }),
  }
}
