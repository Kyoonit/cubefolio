// TEST CODE ONLY (I-1): an in-memory SessionLauncher whose "game" is a fake agent. It simulates a
// clean exit, a window closed by the user, a crash and a killed process tree. Never imported by
// production code, never exported by src/index.ts.
import { connect } from 'node:net'
import type { CrashEvidence, GameExit, GameProcess } from '../../minecraft/types.ts'
import type { AgentLaunchProperties, SessionLauncher } from '../types.ts'
import { startFakeAgent, type FakeAgent, type FakeAgentBehaviour, type FakeAgentScenario } from './fakeAgent.ts'

export interface FakeGameOptions {
  readonly scenario?: FakeAgentScenario
  /** False: the game starts but its agent never connects. Default: true. */
  readonly connect?: boolean
  /** The launcher fails with this error. */
  readonly launchError?: Error
  /** The launcher takes this long before the game process exists (instance, files, spawn). */
  readonly launchDelayMs?: number
  readonly heartbeatMs?: number
  readonly readyDelayMs?: number
  readonly linesAfterHello?: readonly string[]
  /** Opens a silent connection to the agent port before the agent connects (an intruder). */
  readonly intruder?: boolean
  /** Enumeration and rendering of the agent (wave 03); images go to the session's outDir. */
  readonly agent?: FakeAgentBehaviour
}

export interface FakeGameProcess extends GameProcess {
  readonly agent: FakeAgent | null
  /** True once kill() ended a running process. */
  readonly killed: boolean
  /** The user closes the game window: connection dropped, exit code 0. */
  closeWindow(): void
  /** The game crashes: connection dropped, exit with crash evidence. */
  crash(evidence?: CrashEvidence): void
}

export interface FakeGame extends SessionLauncher {
  readonly properties: readonly AgentLaunchProperties[]
  readonly processes: readonly FakeGameProcess[]
}

const DEFAULT_CRASH: CrashEvidence = { kind: 'exit-code', file: null, summary: 'the game exited with code 1' }

export function createFakeGame(options: FakeGameOptions = {}): FakeGame {
  const properties: AgentLaunchProperties[] = []
  const processes: FakeGameProcess[] = []

  return {
    properties,
    processes,
    async start(launch) {
      properties.push(launch)
      if (options.launchDelayMs !== undefined) {
        await new Promise((resolve) => setTimeout(resolve, options.launchDelayMs))
      }
      if (options.launchError !== undefined) throw options.launchError
      const startedAt = Date.now()
      let exitResult: GameExit | null = null
      let killed = false
      let resolveExit: (exit: GameExit) => void = () => undefined
      const exited = new Promise<GameExit>((resolve) => {
        resolveExit = resolve
      })
      let agent: FakeAgent | null = null

      const finish = (exit: Omit<GameExit, 'durationMs'>) => {
        if (exitResult !== null) return
        const result: GameExit = { ...exit, durationMs: Date.now() - startedAt }
        exitResult = result
        agent?.destroy()
        resolveExit(result)
      }

      const game: FakeGameProcess = {
        pid: 1000 + processes.length,
        exited,
        get agent() {
          return agent
        },
        get killed() {
          return killed
        },
        isRunning: () => exitResult === null,
        kill() {
          if (exitResult === null) {
            killed = true
            finish({ code: null, signal: 'SIGKILL', forced: true, crash: null })
          }
          return exited
        },
        closeWindow: () => finish({ code: 0, signal: null, forced: false, crash: null }),
        crash: (evidence = DEFAULT_CRASH) => finish({ code: 1, signal: null, forced: false, crash: evidence }),
      }
      processes.push(game)

      if (options.intruder === true) {
        const socket = connect({ host: '127.0.0.1', port: launch.port })
        socket.on('error', () => undefined)
        void exited.then(() => socket.destroy())
        await new Promise<void>((resolve) => socket.once('connect', () => resolve()))
      }
      if (options.connect !== false) {
        agent = startFakeAgent({
          ...options.agent,
          port: launch.port,
          token: launch.token,
          session: launch.session,
          outDir: launch.outDir,
          ...(options.scenario === undefined ? {} : { scenario: options.scenario }),
          ...(options.heartbeatMs === undefined ? {} : { heartbeatMs: options.heartbeatMs }),
          ...(options.readyDelayMs === undefined ? {} : { readyDelayMs: options.readyDelayMs }),
          ...(options.linesAfterHello === undefined ? {} : { linesAfterHello: options.linesAfterHello }),
          onExit: (how) => {
            if (how === 'crash') game.crash()
            else if (how === 'bye') game.closeWindow()
            // 'hangup': the connection is gone but the game process keeps running.
          },
        })
      }
      return game
    },
  }
}
