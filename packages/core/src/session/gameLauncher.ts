// The SessionLauncher of a real game: it puts together what minecraft/ prepared (verified agent,
// installed version, Java runtime), locks an isolated instance (the environment's own one when the
// collection has resource packs, D-215), builds the command line with the session properties, and
// starts the watched process. The instance lock is held until the game exits.
import { join } from 'node:path'
import type { Logger } from '../platform/logger.ts'
import { startGame as defaultStartGame, type StartGameOptions } from '../minecraft/gameProcess.ts'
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
  readonly startGame?: (start: GameStart, options?: StartGameOptions) => Promise<GameProcess>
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

/** The first NeoForge version whose FancyModLoader (12.0, 26.3.0.119) reads the variable CI. */
const NEOFORGE_CI_FROM = [26, 3] as const

/**
 * Wave U6C (D-233): how a NeoForge launch is started. FancyModLoader has no property that ends a refused
 * launch (no fml.headless, no exit-on-error: the early window is switched off in config/fml.toml by the
 * instance manager), so startGame watches the game's log for FML's refusal and stops it
 * (gameProcess.ts, `loader: 'neoforge'`). From FML 12 (NeoForge 26.3) the environment variable CI also
 * makes FatalErrorReporting.reportFatalError print the error on stderr and exit 1 instead of opening a
 * dialog (and DisplayWindow skip the early window); no other code of FML 3 to 12, NeoForge 20.6.144,
 * 21.1.268, 21.10.64 and 26.3.0.119 or the 26.3 client reads CI, so it is set only from 26.3 on, where it was
 * checked. Nothing for the other loaders: their launches stay as before.
 */
export function loaderStartOptions(loader: InstalledGame['loader']): StartGameOptions {
  if (loader.kind !== 'neoforge') return {}
  const [major = 0, minor = 0] = loader.version.split('.').map((part) => Number.parseInt(part, 10))
  const [fromMajor, fromMinor] = NEOFORGE_CI_FROM
  const readsCi = major > fromMajor || (major === fromMajor && minor >= fromMinor)
  return { loader: 'neoforge', ...(readsCi ? { env: { CI: 'true' } } : {}) }
}

export function createGameLauncher(options: GameLauncherOptions): SessionLauncher {
  const { runtime, instances, agent, game, java, environment, logDir, logger } = options
  const spawn =
    options.startGame ?? ((start: GameStart, startOptions?: StartGameOptions) => defaultStartGame(start, startOptions))

  return {
    // A version declared partial renders only what its trial proved (D-158).
    ...(agent.entry.coverage === undefined ? {} : { coverage: [...agent.entry.coverage] }),
    async start(properties: AgentLaunchProperties): Promise<GameProcess> {
      const instance = await instances.prepare({
        gameVersion: game.gameVersion,
        family: agent.entry.family,
        // Wave U6C: mods/ follows the agent's loader; the other launches ask exactly as before.
        ...(game.loader.kind === 'neoforge' ? { loader: 'neoforge' as const } : {}),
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
        const startOptions = loaderStartOptions(game.loader)
        const process =
          Object.keys(startOptions).length === 0
            ? await spawn({ launch, logFile, gameDir: instance.gameDir })
            : await spawn({ launch, logFile, gameDir: instance.gameDir }, startOptions)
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
