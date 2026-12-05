// The GameAccess of the update workflows (packages/core/src/workflows/types.ts) over a version the
// command line prepared (game.ts): the client jar of the store, the agent chosen for that version,
// the sessions folder of the data folder, and game sessions opened as `render run` opens them. With
// resource packs (wave U6A, D-215, D-217) or mods (wave U6B, D-222 to D-225) the access carries the
// collection's environment, resolved for that version, and its sessions launch the environment's own
// instance with those packs and mods; the workflow refuses a collection whose packs and mods are not
// exactly these (assertEnvironment).
import type { ModRef, ResourcePackRef } from '@mas/contracts'
import { storePaths, type GameAccess, type ModGame, type ResolvedEnvironment } from '@mas/core'
import { collectionEnvironment, instanceEnvironmentOf, modGameOf } from './environmentShared.ts'
import { openGameSession, type PreparedGame } from './game.ts'
import { formatDuration, type CommandContext } from './shared.ts'

/** The client jar of the version prepared (installed and checked by prepareVersion). */
export function preparedClientJar(game: PreparedGame): string {
  return storePaths(game.services.folders.store).clientJar(game.prepared.game.gameVersion)
}

/**
 * What the game of the version prepared gives mods (D-222), as the engine builds it: the agent chosen
 * (its family and loader), the Java major of the version file (`javaVersion.majorVersion`, the runtime
 * prepareVersion ensured), the agent's mod id.
 */
export function preparedModGame(game: PreparedGame): ModGame | null {
  const { prepared } = game
  return modGameOf(prepared.game.gameVersion, prepared.agent.entry, prepared.game.javaMajor)
}

/**
 * The environment of a collection's `resourcePacks` and `mods` for the version prepared, every pack
 * checked and opened once, the mods checked as Fabric Loader would and approved (environmentShared.ts),
 * or null without either. Throws EnvironmentError, PackLayerError, ModLayerError or
 * VersionPackFormatError before any game is launched. The ModGame is built only with mods: a
 * packs-only collection is resolved exactly as in U6A.
 */
export function preparedEnvironment(
  game: PreparedGame,
  resourcePacks: readonly ResourcePackRef[],
  mods: readonly ModRef[] = [],
): Promise<ResolvedEnvironment | null> {
  return collectionEnvironment(
    game.services.folders.dataDir,
    resourcePacks,
    game.prepared.game.gameVersion,
    preparedClientJar(game),
    game.logger,
    mods.length === 0 ? undefined : { refs: mods, game: preparedModGame(game) },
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
