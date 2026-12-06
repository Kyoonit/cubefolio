// Wave U6A (D-215): the launcher of a collection with resource packs hands its environment to the
// instance manager, which gives it its own instance, and logs the environment's id. The command line
// is built on that instance's game folder, where the old asset layout of a `map_to_resources` index
// also goes (minecraftRuntime.ts passes LaunchRequest.gameDir to layOutLegacyAssets). The game alone
// asks for the shared instance exactly as before. Nothing here starts a real game (I-1).
import { describe, expect, it } from 'vitest'
import { createLogger, memorySink } from '../../src/platform/logger.ts'
import { createGameLauncher } from '../../src/session/gameLauncher.ts'
import type {
  AgentChoice,
  GameExit,
  GameProcess,
  GameStart,
  InstalledGame,
  InstanceEnvironment,
  InstanceManager,
  InstanceSpec,
  JavaRuntime,
  LaunchRequest,
  MinecraftRuntime,
  PreparedInstance,
} from '../../src/minecraft/types.ts'

const ENVIRONMENT: InstanceEnvironment = {
  id: 'env-0123456789ab',
  resourcePacks: [{ path: 'C:/data/environments/packs/a.zip', sha256: 'a'.repeat(64), acceptIncompatible: false }],
}
const FABRIC: InstalledGame['loader'] = { kind: 'fabric', version: '0.20.1' }
const EXIT: GameExit = { code: 0, signal: null, forced: false, crash: null, durationMs: 1 }

function launcherWith(environment: InstanceEnvironment | undefined, loader: InstalledGame['loader'] = FABRIC) {
  const specs: InstanceSpec[] = []
  const requests: LaunchRequest[] = []
  const starts: GameStart[] = []
  let released = 0
  const instances: InstanceManager = {
    prepare(spec) {
      specs.push(spec)
      const dir = `C:/data/instances/1.21.11__fabric-1.21.5-1.21.11${spec.environment === undefined ? '' : `__${spec.environment.id}`}`
      const prepared: PreparedInstance = {
        dir,
        gameDir: `${dir}/game`,
        modsDir: `${dir}/game/mods`,
        nativesDir: `${dir}/natives`,
        savesDir: `${dir}/game/saves`,
        release: () => {
          released++
          return Promise.resolve()
        },
      }
      return Promise.resolve(prepared)
    },
  }
  const runtime = {
    buildLaunch(request: LaunchRequest) {
      requests.push(request)
      return Promise.resolve({ command: 'java', args: [], cwd: request.gameDir })
    },
  } as unknown as MinecraftRuntime
  const sink = memorySink()
  const launcher = createGameLauncher({
    runtime,
    instances,
    agent: { entry: { family: 'fabric-1.21.5-1.21.11' }, jarPath: 'C:/agents/mas-agent.jar' } as unknown as AgentChoice,
    game: { gameVersion: '1.21.11', profileId: 'fabric-loader-0.20.1-1.21.11', loader } as unknown as InstalledGame,
    java: { component: 'java-runtime-delta' } as unknown as JavaRuntime,
    environment,
    logDir: 'C:/data/sessions/s1',
    logger: createLogger({ scope: 'test', sink }),
    startGame: (start) => {
      starts.push(start)
      const process: GameProcess = {
        pid: 1,
        exited: Promise.resolve(EXIT),
        isRunning: () => false,
        kill: () => Promise.resolve(EXIT),
      }
      return Promise.resolve(process)
    },
  })
  return { launcher, specs, requests, starts, records: sink.records, released: () => released }
}

const PROPERTIES = { port: 1, token: 't', session: 's1', outDir: 'C:/data/sessions/s1/out' }

describe('createGameLauncher and the environment', () => {
  it('asks for the environment instance, launches on its game folder and logs its id', async () => {
    const run = launcherWith(ENVIRONMENT)
    const game = await run.launcher.start(PROPERTIES)
    await game.exited
    expect(run.specs).toEqual([
      {
        gameVersion: '1.21.11',
        family: 'fabric-1.21.5-1.21.11',
        agentJar: 'C:/agents/mas-agent.jar',
        environment: ENVIRONMENT,
      },
    ])
    const gameDir = 'C:/data/instances/1.21.11__fabric-1.21.5-1.21.11__env-0123456789ab/game'
    expect(run.requests[0]?.gameDir).toBe(gameDir)
    expect(run.starts[0]?.gameDir).toBe(gameDir)
    const started = run.records.find((record) => record.message === 'starting the game')
    expect(started?.['environment']).toBe('env-0123456789ab')
    await Promise.resolve()
    expect(run.released()).toBe(1)
  })

  it('asks for the shared instance exactly as before without an environment', async () => {
    const run = launcherWith(undefined)
    await run.launcher.start(PROPERTIES)
    expect(run.specs).toEqual([
      { gameVersion: '1.21.11', family: 'fabric-1.21.5-1.21.11', agentJar: 'C:/agents/mas-agent.jar' },
    ])
    expect(Object.keys(run.specs[0] ?? {})).toEqual(['gameVersion', 'family', 'agentJar'])
    const started = run.records.find((record) => record.message === 'starting the game')
    expect(started).not.toHaveProperty('environment')
  })
})

// Wave U6B (D-227): a Fabric launch the loader refuses exits at once instead of waiting on its error
// window (FabricGuiEntry.displayError, SystemProperties.NO_GUI); the agent properties are unchanged.
describe('createGameLauncher and the loader flags', () => {
  it('adds fabric.noGui after the agent properties of a Fabric launch', async () => {
    const run = launcherWith(undefined)
    await run.launcher.start(PROPERTIES)
    expect(run.requests[0]?.extraJvmArgs).toEqual([
      '-Dmas.port=1',
      '-Dmas.token=t',
      '-Dmas.session=s1',
      '-Dmas.out=C:/data/sessions/s1/out',
      '-Dfabric.noGui=true',
    ])
  })

  it('leaves an Ornithe launch with the agent properties alone', async () => {
    const run = launcherWith(undefined, { kind: 'ornithe', version: '0.20.1' })
    await run.launcher.start(PROPERTIES)
    expect(run.requests[0]?.extraJvmArgs).not.toContain('-Dfabric.noGui=true')
    expect(run.requests[0]?.extraJvmArgs).toHaveLength(4)
  })
})

// Wave U6C (D-233): a NeoForge launch asks for a NeoForge instance and is watched for FancyModLoader's
// refusal; from NeoForge 26.3 (FML 12) the variable CI makes FML print its error and exit by itself.
describe('createGameLauncher and NeoForge', () => {
  function neoforgeRun(version: string) {
    const options: unknown[] = []
    const specs: InstanceSpec[] = []
    const requests: LaunchRequest[] = []
    const launcher = createGameLauncher({
      runtime: {
        buildLaunch(request: LaunchRequest) {
          requests.push(request)
          return Promise.resolve({ command: 'java', args: [], cwd: request.gameDir })
        },
      } as unknown as MinecraftRuntime,
      instances: {
        prepare(spec) {
          specs.push(spec)
          const dir = 'C:/data/instances/x'
          return Promise.resolve({
            dir,
            gameDir: `${dir}/game`,
            modsDir: `${dir}/game/mods`,
            nativesDir: `${dir}/natives`,
            savesDir: `${dir}/game/saves`,
            release: () => Promise.resolve(),
          })
        },
      },
      agent: {
        entry: { family: 'neoforge-26' },
        jarPath: 'C:/agents/mas-agent-neoforge.jar',
      } as unknown as AgentChoice,
      game: {
        gameVersion: '26.3',
        profileId: `neoforge-${version}`,
        loader: { kind: 'neoforge', version },
      } as unknown as InstalledGame,
      java: { component: 'java-runtime-epsilon' } as unknown as JavaRuntime,
      logDir: 'C:/data/sessions/s1',
      startGame: (_start, startOptions) => {
        options.push(startOptions)
        return Promise.resolve({
          pid: 1,
          exited: Promise.resolve(EXIT),
          isRunning: () => false,
          kill: () => Promise.resolve(EXIT),
        })
      },
    })
    return { launcher, options, specs, requests }
  }

  it('asks for a NeoForge instance, adds no JVM flag and watches the launch with CI from 26.3', async () => {
    const run = neoforgeRun('26.3.0.119')
    await run.launcher.start(PROPERTIES)
    expect(run.specs[0]).toEqual({
      gameVersion: '26.3',
      family: 'neoforge-26',
      loader: 'neoforge',
      agentJar: 'C:/agents/mas-agent-neoforge.jar',
    })
    expect(run.requests[0]?.extraJvmArgs).toHaveLength(4)
    expect(run.options).toEqual([{ loader: 'neoforge', env: { CI: 'true' } }])
  })

  it('watches an older NeoForge launch without CI, which its FML never reads', async () => {
    for (const version of ['21.1.268', '21.11.48', '26.2.0.95']) {
      const run = neoforgeRun(version)
      await run.launcher.start(PROPERTIES)
      expect(run.options).toEqual([{ loader: 'neoforge' }])
    }
  })

  it('starts a Fabric launch with no option, as before', async () => {
    const run = launcherWith(undefined)
    const seen: unknown[] = []
    const launcher = createGameLauncher({
      runtime: {
        buildLaunch: () => Promise.resolve({ command: 'java', args: [], cwd: 'C:/x' }),
      } as unknown as MinecraftRuntime,
      instances: {
        prepare: () =>
          Promise.resolve({
            dir: 'C:/x',
            gameDir: 'C:/x/game',
            modsDir: 'C:/x/game/mods',
            nativesDir: 'C:/x/natives',
            savesDir: 'C:/x/game/saves',
            release: () => Promise.resolve(),
          }),
      },
      agent: {
        entry: { family: 'fabric-1.21.5-1.21.11' },
        jarPath: 'C:/agents/mas-agent.jar',
      } as unknown as AgentChoice,
      game: { gameVersion: '1.21.11', profileId: 'p', loader: FABRIC } as unknown as InstalledGame,
      java: { component: 'java-runtime-delta' } as unknown as JavaRuntime,
      logDir: 'C:/data/sessions/s1',
      startGame: (...args: unknown[]) => {
        seen.push(args.length)
        return Promise.resolve({
          pid: 1,
          exited: Promise.resolve(EXIT),
          isRunning: () => false,
          kill: () => Promise.resolve(EXIT),
        })
      },
    })
    await launcher.start(PROPERTIES)
    expect(seen).toEqual([1])
    expect(run.specs).toEqual([])
  })
})
