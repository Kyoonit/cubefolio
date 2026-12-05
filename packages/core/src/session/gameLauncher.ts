// The SessionLauncher of a real game: it puts together what minecraft/ prepared (verified agent,
// installed version, Java runtime), locks an isolated instance (the environment's own one when the
// collection has resource packs, D-215), builds the command line with the session properties, and
// starts the watched process. The instance lock is held until the game exits.
import { join } from 'node:path'
import type { Logger } from '../platform/logger.ts'
import { startGame as defaultStartGame } from '../minecraft/gameProcess.ts'
import { offlinePlayer, type OfflinePlayer } from '../minecraft/offlineProfile.ts'
import type {
  AgentChoice,
  GameProcess,
  GameStart,
  InstalledGame,
  InstanceEnvironment,
  InstanceManager,
  JavaRuntime,
  MinecraftRuntime,
} from '../minecraft/types.ts'
import type { AgentLaunchProperties, SessionLauncher } from './types.ts'

/** Memory given to the game: enough for the studio world at render distance 2. */
export const DEFAULT_GAME_MEMORY_MB = 2048
/** Window of the game while it renders (wave 03 may hide it when the agent can). */
export const DEFAULT_GAME_WINDOW = { width: 854, height: 480 } as const

export interface GameLauncherOptions {
  readonly runtime: MinecraftRuntime
  readonly instances: InstanceManager
  /** Prepared by prepareVersion (minecraft/versionSetup.ts): verified agent, game and Java. */
  readonly agent: AgentChoice
  readonly game: InstalledGame
  readonly java: JavaRuntime
  /**
   * The collection's environment (D-215): the game runs in its own instance with its resource packs.
   * Absent for the game alone, which keeps the shared instance.
   */
  readonly environment?: InstanceEnvironment | undefined
  /** stdout and stderr of the game go to <logDir>/game.log. */
  readonly logDir: string
  readonly memoryMb?: number
  readonly window?: { readonly width: number; readonly height: number }
  readonly player?: OfflinePlayer
  readonly logger?: Logger
  /** For tests. */
  readonly startGame?: (start: GameStart) => Promise<GameProcess>
}

/** The -D properties of docs/AGENT_PROTOCOL.md, section 2. The token is never logged. */
export function agentJvmArgs(properties: AgentLaunchProperties): string[] {
  return [
    `-Dmas.port=${String(properties.port)}`,
    `-Dmas.token=${properties.token}`,
    `-Dmas.session=${properties.session}`,
    `-Dmas.out=${properties.outDir}`,
  ]
}

/**
 * Loader flags (wave U6B, D-227). When Fabric Loader refuses a launch (mods it cannot resolve),
 * FabricGuiEntry.displayError opens a Swing window and FabricMainWindow.open waits on a latch until
 * someone closes it, then exits: the game, started hidden, would wait until the session's hello
 * timeout. `fabric.noGui` (SystemProperties.NO_GUI) makes displayError skip the window and the
 * loader exit with code 1 at once. The property is read nowhere else in Fabric Loader 0.20.1, so a
 * launch that succeeds (every vanilla render) is unchanged. Only the `fabric` loader: mods are
 * supported on the fabric-* families alone, and the Ornithe launches stay as their trials proved.
 */
export function loaderJvmArgs(loader: InstalledGame['loader']): string[] {
  return loader.kind === 'fabric' ? ['-Dfabric.noGui=true'] : []
}

export function createGameLauncher(options: GameLauncherOptions): SessionLauncher {
  const { runtime, instances, agent, game, java, environment, logDir, logger } = options
  const spawn = options.startGame ?? ((start: GameStart) => defaultStartGame(start))

  return {
    // A version declared partial renders only what its trial proved (D-158).
    ...(agent.entry.coverage === undefined ? {} : { coverage: [...agent.entry.coverage] }),
    async start(properties: AgentLaunchProperties): Promise<GameProcess> {
      const instance = await instances.prepare({
        gameVersion: game.gameVersion,
        family: agent.entry.family,
        agentJar: agent.jarPath,
        ...(environment === undefined ? {} : { environment }),
      })
      try {
        const launch = await runtime.buildLaunch({
          game,
          java,
          gameDir: instance.gameDir,
          nativesDir: instance.nativesDir,
          player: options.player ?? offlinePlayer(),
          memoryMb: options.memoryMb ?? DEFAULT_GAME_MEMORY_MB,
          extraJvmArgs: [...agentJvmArgs(properties), ...loaderJvmArgs(game.loader)],
          window: options.window ?? DEFAULT_GAME_WINDOW,
          // 26.x: --graphicsBackend wins over options.txt and its resets (issue #17, D-124).
          ...(instance.graphicsBackend === undefined ? {} : { graphicsBackend: instance.graphicsBackend }),
        })
        const logFile = join(logDir, 'game.log')
        logger?.info('starting the game', {
          version: game.gameVersion,
          profile: game.profileId,
          family: agent.entry.family,
          java: java.component,
          instance: instance.dir,
          ...(environment === undefined ? {} : { environment: environment.id }),
          ...(instance.graphicsBackend === undefined ? {} : { graphicsBackend: instance.graphicsBackend }),
          logFile,
        })
        const process = await spawn({ launch, logFile, gameDir: instance.gameDir })
        void process.exited
          .then(() => instance.release())
          .catch((error: unknown) => {
            logger?.warn('could not release the instance lock', { instance: instance.dir, error: String(error) })
          })
        return process
      } catch (error) {
        await instance.release()
        throw error
      }
    },
  }
}
