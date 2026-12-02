// The GameAccess of the update workflows (packages/core/src/workflows/types.ts) over a version the
// command line prepared (game.ts): the client jar of the store, the agent chosen for that version,
// the sessions folder of the data folder, and game sessions opened as `render run` opens them.
import { storePaths, type GameAccess } from '@mas/core'
import { openGameSession, type PreparedGame } from './game.ts'
import { formatDuration, type CommandContext } from './shared.ts'

export function gameAccess(ctx: CommandContext, game: PreparedGame): GameAccess {
  const { prepared, services, logger } = game
  const version = prepared.game.gameVersion
  const startedAt = performance.now()
  return {
    version,
    clientJar: storePaths(services.folders.store).clientJar(version),
    agent: { family: prepared.agent.entry.family, renderRevision: prepared.agent.entry.renderRevision },
    sessionsDir: services.folders.sessions,
    logger,
    openSession: (attempt, sessionDir, sessionId) =>
      openGameSession(ctx, game, {
        sessionDir,
        sessionId,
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
