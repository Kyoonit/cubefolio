// The GameAccess of the update workflows (packages/core/src/workflows/types.ts) over a version the
// command line prepared (game.ts): the client jar of the store, the agent chosen for that version,
// the sessions folder of the data folder, and game sessions opened as `render run` opens them. With
// resource packs (wave U6A, D-215, D-217) or mods (wave U6B, D-222 to D-225) the access carries the
// collection's environment, resolved for that version, and its sessions launch the environment's own
// instance with those packs and mods; the workflow refuses a collection whose packs and mods are not
// exactly these (assertEnvironment). Wave U6C (D-228, D-234): a collection of NeoForge mods is prepared
// with the version's NeoForge agent (prepareGame's `loader`), resolved with the loader `neoforge`, and
// its access carries what FancyModLoader's order of the mods needs (`modOrder`).
import path from 'node:path'
import type { KeptModLoader, ModRef, ResourcePackRef } from '@mas/contracts'
import {
  agentModIdOf,
  modGameOf,
  renderCacheAccessOf,
  storePaths,
  type FmlOrderContext,
  type GameAccess,
  type ModGame,
  type PreparedVersion,
  type ResolvedEnvironment,
} from '@mas/core'
import { collectionEnvironment, instanceEnvironmentOf } from './environmentShared.ts'
import { openGameSession, type PreparedGame } from './game.ts'
import { formatDuration, type CommandContext } from './shared.ts'

/** The client jar of the version prepared (installed and checked by prepareVersion). */
export function preparedClientJar(game: PreparedGame): string {
  return storePaths(game.services.folders.store).clientJar(game.prepared.game.gameVersion)
}

/**
 * What the game of the version prepared gives mods (D-222), built by the engine's modGameOf
 * (workflows/environment.ts, shared with the window): the agent chosen (its family and loader: the
 * NeoForge agent for a NeoForge collection), the Java major of the version file
 * (`javaVersion.majorVersion`, the runtime prepareVersion ensured), the agent's mod id.
 */
export function preparedModGame(game: PreparedGame): ModGame | null {
  const { prepared } = game
  return modGameOf(prepared.game.gameVersion, prepared.agent.entry, prepared.game.javaMajor)
}

/**
 * What FancyModLoader's order of the mods needs of the NeoForge agent prepared (D-234, FmlOrderContext):
 * its mod id, and its file name in mods/, the name of its jar (instanceManager copies the agent jar under
 * its own name). NeoForge's own Jar-in-Jar identifications are not known here: left out.
 */
export function preparedModOrder(prepared: {
  readonly agent: { readonly entry: { readonly family: string }; readonly jarPath: string }
}): FmlOrderContext {
  return { agentModId: agentModIdOf(prepared.agent.entry.family), agentFileName: path.basename(prepared.agent.jarPath) }
}

/**
 * The environment of a collection's `resourcePacks` and `mods` for the version prepared, every pack
 * checked and opened once, the mods checked as their loader would and approved (environmentShared.ts),
 * or null without either. Throws EnvironmentError, PackLayerError, ModLayerError or
 * VersionPackFormatError before any game is launched. The ModGame is built only with mods: a
 * packs-only collection is resolved exactly as in U6A. Wave U6C: `loader`, the collection's
 * (collectionModLoader); `neoforge` only for a game prepared with the NeoForge agent.
 */
export function preparedEnvironment(
  game: PreparedGame,
  resourcePacks: readonly ResourcePackRef[],
  mods: readonly ModRef[] = [],
  loader: KeptModLoader = 'fabric',
): Promise<ResolvedEnvironment | null> {
  return collectionEnvironment(
    game.services.folders.dataDir,
    resourcePacks,
    game.prepared.game.gameVersion,
    preparedClientJar(game),
    game.logger,
    mods.length === 0
      ? undefined
      : {
          refs: mods,
          game: preparedModGame(game),
          ...(loader === 'neoforge' ? { loader, order: preparedModOrder(game.prepared) } : {}),
        },
  )
}

/** The NeoForge context of an access: only for an environment of NeoForge mods (absent otherwise, as in U6B). */
function modOrderOf(prepared: PreparedVersion, environment: ResolvedEnvironment | null): FmlOrderContext | undefined {
  return environment?.modLoader === 'neoforge' ? preparedModOrder(prepared) : undefined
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
  const modOrder = modOrderOf(prepared, environment)
  return {
    version,
    clientJar: preparedClientJar(game),
    agent: { family: prepared.agent.entry.family, renderRevision: prepared.agent.entry.renderRevision },
    environment,
    ...(modOrder === undefined ? {} : { modOrder }),
    // Wave U7 (D-235): the render cache shared across collections, for this agent.
    renderCache: renderCacheAccessOf(game.services.folders.dataDir, prepared.agent.entry),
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
