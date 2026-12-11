// The engine process (wave 07, section 6.3; docs/ARCHITECTURE.md, section 5): it receives `init`,
// answers `ready`, then answers each request of the window and sends the events of its operations.
// Everything it receives is validated again (D-75): the envelope, the command, its payload; and
// everything it answers: the result of each command against its schema (`invalid-result`
// otherwise), each event against its own. Errors keep the code core gives them. It imports neither
// electron nor React: it talks through an EnginePort.
import { GENERATOR_NAME } from '@mas/contracts'
import {
  commandOwner,
  EngineInboundSchema,
  IPC_COMMANDS,
  IPC_EVENTS,
  isIpcCommand,
  type EngineInit,
  type IpcError,
  type IpcRequestEnvelope,
} from '@mas/contracts/ipc'
import { currentPathContext, type PathContext, type Recycler } from '@mas/core'
import type { z } from 'zod'
import type { EngineBackend } from './backend.ts'
import { catalogCommands } from './catalogCommands.ts'
import { collectionCommands } from './collectionCommands.ts'
import { collectionOperations } from './collectionOperations.ts'
import {
  readLocations,
  type CommandHandlers,
  type EngineCommandName,
  type EngineContext,
  type EngineEventName,
} from './context.ts'
import { environmentCommands } from './environmentCommands.ts'
import { ipcErrorOf } from './errors.ts'
import { explorerCommands } from './explorerCommands.ts'
import { expectedFailureCommands } from './expectedFailureCommands.ts'
import { exportCommands } from './exportCommands.ts'
import { libraryCommands } from './libraryCommands.ts'
import { OperationManager } from './operations.ts'
import type { EnginePort } from './port.ts'
import { reportCommands } from './reportCommands.ts'
import { settingsCommands } from './settingsCommands.ts'
import { studioCommands } from './studioCommands.ts'
import { studioOf } from './studioObserver.ts'
import { updateCommands } from './updateCommands.ts'
import { versionCommands } from './versionCommands.ts'

/** Every command the engine owns, one handler each (checked by the type). */
export const ENGINE_HANDLERS: CommandHandlers = {
  ...settingsCommands,
  ...libraryCommands,
  ...collectionCommands,
  ...collectionOperations,
  ...catalogCommands,
  ...explorerCommands,
  ...updateCommands,
  ...expectedFailureCommands,
  ...studioCommands,
  ...reportCommands,
  ...versionCommands,
  ...exportCommands,
  ...environmentCommands,
}

export interface EngineOptions {
  readonly port: EnginePort
  /** The test entry point expects `testMode: true`, the production one `false`; anything else is fatal. */
  readonly expectTestMode: boolean
  readonly backendFor: (init: EngineInit) => EngineBackend
  /** Environment, platform, home and working folder of the paths; the process's by default. */
  readonly pathContext?: () => PathContext
  readonly now?: () => Date
  /** Minimum time between two progress-only snapshots of an operation. */
  readonly progressIntervalMs?: number
  /**
   * Where a replaced export goes once it is set aside (D-93): the Recycle Bin of Windows by default.
   * The test entry point and the tests keep it aside, so that they never touch the machine's bin.
   */
  readonly recycle?: Recycler
  readonly log?: (message: string, detail?: unknown) => void
  /** The init message cannot be honoured (test mode refused): the process should exit. */
  readonly onFatal?: (error: IpcError) => void
  /** `stopped` was sent: the process may exit. */
  readonly onStopped?: () => void
}

export type EngineState = 'waiting-init' | 'ready' | 'stopping' | 'stopped' | 'failed'

export interface Engine {
  readonly state: EngineState
  /** Resolves once every message received so far has been answered (tests). */
  idle(): Promise<void>
}

/** Fields a payload refusal names when only the explicit confirmation is missing. */
const CONFIRMATIONS = new Set<PropertyKey>(['confirm', 'accept'])

function issuesText(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.length === 0 ? '(root)' : issue.path.map(String).join('.')}: ${issue.message}`)
    .join('\n')
    .slice(0, 8000)
}

/** The id of a request whose envelope is invalid, when one can be read: the refusal reaches it. */
function requestIdOf(raw: unknown): string | null {
  if (typeof raw !== 'object' || raw === null || !('request' in raw)) return null
  const request = raw.request
  if (typeof request !== 'object' || request === null || !('id' in request)) return null
  return typeof request.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(request.id) ? request.id : null
}

export function createEngine(options: EngineOptions): Engine {
  const { port } = options
  const log = options.log ?? (() => {})
  const now = options.now ?? (() => new Date())
  const pathContext = options.pathContext ?? currentPathContext
  let state: EngineState = 'waiting-init'
  let ctx: EngineContext | null = null
  const pending = new Set<Promise<void>>()
  /** Requests accepted and not answered yet: a failure after acceptance still answers them (I-8). */
  const unanswered = new Set<string>()

  const respond = (id: string, outcome: { ok: true; result: unknown } | { ok: false; error: IpcError }) => {
    port.postMessage({ type: 'response', response: { id, ...outcome } })
    unanswered.delete(id)
  }

  const emit = <E extends EngineEventName>(event: E, payload: unknown) => {
    const parsed = IPC_EVENTS[event].safeParse(payload)
    if (!parsed.success) {
      log(`the event ${event} does not match its schema: not sent`, issuesText(parsed.error))
      return
    }
    port.postMessage({ type: 'event', event: { event, payload: parsed.data } })
  }

  function onInit(init: EngineInit): void {
    if (state !== 'waiting-init') {
      log('a second init message was ignored')
      return
    }
    if (init.testMode !== options.expectTestMode) {
      state = 'failed'
      options.onFatal?.({
        code: 'test-mode-refused',
        message: options.expectTestMode
          ? 'this engine is the test build (fake agent): it runs only with testMode true'
          : 'the production engine refuses testMode: the fake agent exists only in the build on the fake agent (electron-vite build --mode e2e)',
      })
      return
    }
    const backend = options.backendFor(init)
    const operations = new OperationManager({
      onUpdate: (snapshot) => emit('operation.updated', snapshot),
      now,
      ...(options.progressIntervalMs === undefined ? {} : { progressIntervalMs: options.progressIntervalMs }),
      log,
    })
    const context = pathContext()
    ctx = {
      init,
      backend,
      operations,
      generator: { name: GENERATOR_NAME, version: init.appVersion },
      pathContext: context,
      now,
      log,
      emit,
      locations: () => readLocations(context),
      latestRelease: null,
      ...(options.recycle === undefined ? {} : { recycle: options.recycle }),
    }
    state = 'ready'
    port.postMessage({ type: 'ready' })
  }

  /**
   * Answers a request whatever happens: an error thrown after it was accepted (its answer could not
   * be sent, for one) is logged and answered `internal`, so that the window never waits forever.
   */
  async function onRequest(request: IpcRequestEnvelope): Promise<void> {
    const { id } = request
    const command = request.command.slice(0, 64)
    unanswered.add(id)
    try {
      await answerRequest(request)
    } catch (error) {
      if (!unanswered.has(id)) {
        log(`${command} failed after its answer was sent`, error)
        return
      }
      log(`${command} failed after it was accepted: answered internal`, error)
      try {
        respond(id, {
          ok: false,
          error: {
            code: 'internal',
            message: `${command} failed in the engine after it was accepted: ${ipcErrorOf(error).message}`.slice(
              0,
              4000,
            ),
          },
        })
      } catch (second) {
        log(`the internal error of ${command} could not be sent either`, second)
      }
    } finally {
      unanswered.delete(id)
    }
  }

  async function answerRequest(request: IpcRequestEnvelope): Promise<void> {
    const { id, command } = request
    if (state !== 'ready' || ctx === null) {
      const why = state === 'waiting-init' ? 'is starting' : 'is stopping'
      respond(id, {
        ok: false,
        error: { code: 'engine-unavailable', message: `the engine ${why}: try again once it is ready` },
      })
      return
    }
    if (!isIpcCommand(command) || commandOwner(command) !== 'engine') {
      respond(id, {
        ok: false,
        error: {
          code: 'unknown-command',
          message: isIpcCommand(command)
            ? `${command} is a command of the main process, not of the engine`
            : `no command ${command.slice(0, 64)}`,
        },
      })
      return
    }
    const spec = IPC_COMMANDS[command]
    const payload = spec.request.safeParse(request.payload)
    if (!payload.success) {
      const confirmation = payload.error.issues.every(
        (issue) => issue.path.length > 0 && CONFIRMATIONS.has(issue.path[0] as PropertyKey),
      )
      respond(id, {
        ok: false,
        error: confirmation
          ? { code: 'not-confirmed', message: `${command} changes or removes something: it needs confirm: true` }
          : {
              code: 'invalid-request',
              message: `the payload of ${command} does not match its schema`,
              detail: issuesText(payload.error),
            },
      })
      return
    }
    let result: unknown
    try {
      const handler = ENGINE_HANDLERS[command as EngineCommandName] as (
        context: EngineContext,
        value: unknown,
      ) => Promise<unknown>
      result = await handler(ctx, payload.data)
    } catch (error) {
      const ipcError = ipcErrorOf(error)
      if (ipcError.code === 'internal') log(`${command} failed`, error)
      respond(id, { ok: false, error: ipcError })
      return
    }
    const checked = spec.result.safeParse(result)
    if (!checked.success) {
      log(`the result of ${command} does not match its schema`, issuesText(checked.error))
      respond(id, {
        ok: false,
        error: {
          code: 'invalid-result',
          message: `the engine answered ${command} with a result that does not match its schema`,
          detail: issuesText(checked.error),
        },
      })
      return
    }
    respond(id, { ok: true, result: checked.data })
  }

  async function onShutdown(graceMs: number): Promise<void> {
    if (state === 'stopping' || state === 'stopped') return
    const operations = ctx?.operations
    state = 'stopping'
    if (operations !== undefined) {
      const ended = await operations.shutdown(graceMs)
      if (!ended) log(`operations still ran after ${graceMs} ms: the engine stops anyway`)
    }
    state = 'stopped'
    port.postMessage({ type: 'stopped' })
    options.onStopped?.()
  }

  /**
   * D-247: what keeps the engine from restarting on other capture agents now, or null. The engine sees
   * what the main process cannot yet: a request accepted and not answered (an operation it is about
   * to start), a collection held by a command, a game client still open.
   */
  function busyReason(): string | null {
    if (unanswered.size > 0) {
      return unanswered.size === 1 ? 'a request is being answered' : `${unanswered.size} requests are being answered`
    }
    if (ctx === null) return null
    const running = ctx.operations.running().length
    if (running > 0) return running === 1 ? 'an operation runs' : `${running} operations run`
    if (ctx.operations.holdsAny()) return 'a command holds a collection'
    const studio = studioOf(ctx).snapshot().state
    if (studio !== 'stopped' && studio !== 'error') return `a game client is open in the studio (${studio})`
    return null
  }

  /**
   * D-247: stops as for shutdown when nothing runs, in the same turn as the check (state becomes
   * `stopping` at once: a request that arrives next is answered engine-unavailable, never cut).
   * Otherwise answers reload-refused and keeps working.
   */
  async function onReload(graceMs: number): Promise<void> {
    if (state === 'stopping' || state === 'stopped') return
    const reason = state === 'ready' ? busyReason() : `the engine is ${state}`
    if (reason !== null) {
      log(`restart on other capture agents refused: ${reason}`)
      port.postMessage({ type: 'reload-refused', reason })
      return
    }
    await onShutdown(graceMs)
  }

  async function handle(raw: unknown): Promise<void> {
    const parsed = EngineInboundSchema.safeParse(raw)
    if (!parsed.success) {
      const id = requestIdOf(raw)
      const detail = issuesText(parsed.error)
      if (id === null) log('a message of the main process does not match the contract: ignored', detail)
      else
        respond(id, {
          ok: false,
          error: { code: 'invalid-request', message: 'the request does not match the contract', detail },
        })
      return
    }
    const message = parsed.data
    if (message.type === 'init') onInit(message)
    else if (message.type === 'request') await onRequest(message.request)
    else if (message.type === 'reload') await onReload(message.graceMs)
    else await onShutdown(message.graceMs)
  }

  port.onMessage((raw) => {
    const done = handle(raw)
      .catch((error: unknown) => log('a message could not be handled', error))
      .finally(() => pending.delete(done))
    pending.add(done)
  })

  return {
    get state() {
      return state
    },
    async idle() {
      while (pending.size > 0) await Promise.allSettled([...pending])
    },
  }
}
