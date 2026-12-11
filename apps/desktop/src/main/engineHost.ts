// The main process side of the engine process (wave 07, section 6.3): starts it, sends `init`,
// waits for `ready`, relays requests and validates what comes back, mirrors the operations, and
// starts the engine again when it dies (restartPolicy.ts). Electron stays outside: the process is
// given by `fork`, so the tests drive a fake one.
import {
  EngineOutboundSchema,
  IPC_EVENTS,
  isIpcEvent,
  parseIpcResult,
  type EngineInbound,
  type EngineInit,
  type EngineState,
  type EngineStatus,
  type IpcCommandName,
  type IpcError,
  type IpcEventName,
  type OperationSnapshot,
} from '@mas/contracts/ipc'
import { decideRestart, recentDeaths } from './restartPolicy.ts'

/** The engine process as the host sees it (an Electron UtilityProcess in the application). */
export interface EngineChild {
  postMessage(message: EngineInbound): void
  onMessage(listener: (message: unknown) => void): void
  onExit(listener: (code: number) => void): void
  kill(): void
}

/** What a relayed command gives back: the envelope without its id. */
export type EngineReply =
  { readonly ok: true; readonly result: unknown } | { readonly ok: false; readonly error: IpcError }

/** Events the engine itself may emit; `engine.status` and `app.closeRequested` belong to main. */
export const ENGINE_EVENTS = ['operation.updated', 'library.changed', 'library.recovered', 'studio.updated'] as const
type EngineEventName = (typeof ENGINE_EVENTS)[number]

/** How long the engine has to answer `ready` after `init`. */
export const READY_TIMEOUT_MS = 20_000
/** Extra time after the grace period of `shutdown` before the process is killed. */
export const KILL_MARGIN_MS = 2_000
/** Finished operations kept in the mirror. */
const MIRROR_LIMIT = 200

export interface EngineHostOptions {
  readonly fork: () => EngineChild
  readonly init: Omit<EngineInit, 'type'>
  /** Receives every event for the window: the engine's (validated) and `engine.status`. */
  readonly emit: (event: IpcEventName, payload: unknown) => void
  readonly readyTimeoutMs?: number
  readonly log?: (message: string, detail?: unknown) => void
}

interface Pending {
  readonly command: IpcCommandName
  readonly resolve: (reply: EngineReply) => void
}

const unavailable = (message: string): EngineReply => ({ ok: false, error: { code: 'engine-unavailable', message } })

export class EngineHost {
  readonly #options: EngineHostOptions
  /** What `init` sends; D-247: reload() changes the agents folder. */
  #init: Omit<EngineInit, 'type'>
  #state: EngineState = 'starting'
  #since = new Date().toISOString()
  #restarts = 0
  #lastError: EngineStatus['lastError'] = null
  #deaths: number[] = []

  #child: EngineChild | null = null
  #generation = 0
  #readyTimer: ReturnType<typeof setTimeout> | null = null
  #restartTimer: ReturnType<typeof setTimeout> | null = null
  /** Why the current process is being killed by the host (ready timeout), for lastError. */
  #killReason: string | null = null

  #nextId = 0
  readonly #pending = new Map<string, Pending>()
  readonly #operations = new Map<string, OperationSnapshot>()

  #shutdown: Promise<void> | null = null
  #onShutdownExit: (() => void) | null = null
  /**
   * D-247: reload() asked the engine to stop; it answers reload-refused (it works) or stops, and its
   * exit is then not a death.
   */
  #reload: { readonly refused: (reason: string) => void; readonly exited: () => void } | null = null

  constructor(options: EngineHostOptions) {
    this.#options = options
    this.#init = options.init
  }

  /** The values sent with `init` to the next engine process. */
  init(): Omit<EngineInit, 'type'> {
    return { ...this.#init }
  }

  status(): EngineStatus {
    return { state: this.#state, restarts: this.#restarts, since: this.#since, lastError: this.#lastError }
  }

  /** Operations the engine reported as running, as last seen. */
  runningOperations(): OperationSnapshot[] {
    return [...this.#operations.values()].filter((operation) => operation.state === 'running')
  }

  /** Starts the engine process; called once, then the host restarts it on its own. */
  start(): void {
    if (this.#child !== null || this.#shutdown !== null) return
    this.#spawn()
  }

  /** `engine.restart`: starts the engine again after it was left `crashed` (or `stopped`). */
  restart(): EngineStatus {
    if ((this.#state === 'crashed' || this.#state === 'stopped') && this.#child === null) {
      this.#deaths = []
      this.#shutdown = null
      this.#restarts += 1
      this.#setState('restarting')
      this.#spawn()
    }
    return this.status()
  }

  /**
   * D-247: restarts the engine with `changes` merged into its `init` (another agents folder), only
   * when it works on nothing. Only from `ready` and with no request in flight here; then the engine
   * itself decides (`reload`): it answers reload-refused while it answers a request, runs an
   * operation, holds a collection or has a game client open, which the main process may not know
   * yet; otherwise it stops as for `shutdown`, in the same turn as its check, and a request sent
   * meanwhile is answered engine-unavailable, never cut. A process that does not stop is killed after
   * `graceMs` plus a margin. The window sees starting then ready, not a crash. Resolves false when
   * nothing was done.
   */
  async reload(changes: Partial<Omit<EngineInit, 'type'>>, graceMs: number): Promise<boolean> {
    const child = this.#child
    if (this.#state !== 'ready' || child === null || this.#shutdown !== null || this.#reload !== null) {
      return false
    }
    if (this.#pending.size > 0) {
      this.#options.log?.(`restart on other capture agents not asked: ${this.#pending.size} request(s) in flight`)
      return false
    }
    const stopped = await new Promise<boolean>((resolve) => {
      let giveUpTimer: ReturnType<typeof setTimeout> | null = null
      const killTimer = setTimeout(() => {
        this.#options.log?.('the engine did not stop in time for its restart: killed')
        child.kill()
        // A process that does not even die is left to Electron; the new one starts anyway.
        giveUpTimer = setTimeout(() => this.#exited(this.#generation, -1), KILL_MARGIN_MS)
      }, graceMs + KILL_MARGIN_MS)
      const settle = (value: boolean) => {
        clearTimeout(killTimer)
        if (giveUpTimer !== null) clearTimeout(giveUpTimer)
        this.#reload = null
        resolve(value)
      }
      this.#reload = {
        refused: (reason) => {
          this.#options.log?.(`the engine refused to restart on other capture agents: ${reason}`)
          settle(false)
        },
        exited: () => settle(true),
      }
      try {
        child.postMessage({ type: 'reload', graceMs })
      } catch (error) {
        this.#options.log?.('reload could not be sent: the engine keeps running', error)
        settle(false)
      }
    })
    if (!stopped || this.#shutdown !== null) return false
    this.#init = { ...this.#init, ...changes }
    this.#spawn()
    return true
  }

  /** Relays one command of the engine; never rejects. */
  request(command: IpcCommandName, payload: unknown): Promise<EngineReply> {
    const child = this.#child
    if (this.#state !== 'ready' || child === null) {
      return Promise.resolve(unavailable(`the engine is not ready (${this.#state})`))
    }
    this.#nextId += 1
    const id = `m${this.#nextId}`
    return new Promise<EngineReply>((resolve) => {
      this.#pending.set(id, { command, resolve })
      try {
        child.postMessage({ type: 'request', request: { id, command, payload } })
      } catch (error) {
        this.#pending.delete(id)
        resolve({ ok: false, error: { code: 'invalid-request', message: describe(error) } })
      }
    })
  }

  /**
   * Asks the engine to stop its operations and game sessions, waits for it to exit, kills it after
   * `graceMs` plus a margin. No restart follows. Resolves once the process is gone.
   */
  shutdown(graceMs: number): Promise<void> {
    if (this.#shutdown !== null) return this.#shutdown
    this.#clearTimer('restart')
    const child = this.#child
    if (child === null) {
      this.#setState('stopped')
      this.#shutdown = Promise.resolve()
      return this.#shutdown
    }
    this.#shutdown = new Promise<void>((resolve) => {
      let killTimer: ReturnType<typeof setTimeout> | null = null
      let giveUpTimer: ReturnType<typeof setTimeout> | null = null
      this.#onShutdownExit = () => {
        if (killTimer !== null) clearTimeout(killTimer)
        if (giveUpTimer !== null) clearTimeout(giveUpTimer)
        resolve()
      }
      killTimer = setTimeout(() => {
        this.#options.log?.('the engine did not stop in time: killed')
        child.kill()
        // A process that does not even die is left to Electron, which ends it with the application.
        giveUpTimer = setTimeout(() => this.#exited(this.#generation, -1), KILL_MARGIN_MS)
      }, graceMs + KILL_MARGIN_MS)
      try {
        child.postMessage({ type: 'shutdown', graceMs })
      } catch (error) {
        this.#options.log?.('shutdown could not be sent: killing the engine', error)
        child.kill()
      }
    })
    return this.#shutdown
  }

  // ---------------------------------------------------------------------------------------------

  #spawn(): void {
    this.#generation += 1
    const generation = this.#generation
    this.#killReason = null
    let child: EngineChild
    try {
      child = this.#options.fork()
    } catch (error) {
      this.#child = null
      this.#died(`the engine process could not be started: ${describe(error)}`)
      return
    }
    this.#child = child
    child.onMessage((message) => {
      if (generation === this.#generation) this.#received(message)
    })
    child.onExit((code) => this.#exited(generation, code))
    if (this.#state !== 'restarting') this.#setState('starting')
    this.#readyTimer = setTimeout(() => {
      this.#readyTimer = null
      if (generation !== this.#generation) return
      this.#killReason = `the engine did not answer ready within ${this.#options.readyTimeoutMs ?? READY_TIMEOUT_MS} ms`
      this.#options.log?.(this.#killReason)
      child.kill()
    }, this.#options.readyTimeoutMs ?? READY_TIMEOUT_MS)
    try {
      child.postMessage({ type: 'init', ...this.#init })
    } catch (error) {
      this.#killReason = `init could not be sent: ${describe(error)}`
      child.kill()
    }
  }

  #received(raw: unknown): void {
    const parsed = EngineOutboundSchema.safeParse(raw)
    if (!parsed.success) {
      this.#options.log?.('invalid message from the engine', parsed.error.message)
      this.#failInvalidResponse(raw, parsed.error.message)
      return
    }
    const message = parsed.data
    switch (message.type) {
      case 'ready':
        if (this.#state === 'starting' || this.#state === 'restarting') {
          this.#clearTimer('ready')
          this.#setState('ready')
        }
        return
      case 'response': {
        const { response } = message
        const pending = this.#pending.get(response.id)
        if (pending === undefined) {
          this.#options.log?.(`response to an unknown request: ${response.id}`)
          return
        }
        this.#pending.delete(response.id)
        if (!response.ok) {
          pending.resolve({ ok: false, error: response.error })
          return
        }
        try {
          parseIpcResult(pending.command, response.result)
          pending.resolve({ ok: true, result: response.result })
        } catch (error) {
          pending.resolve({
            ok: false,
            error: {
              code: 'invalid-result',
              message: `the engine answered ${pending.command} with a result that does not match its schema`,
              detail: describe(error).slice(0, 8000),
            },
          })
        }
        return
      }
      case 'event':
        this.#engineEvent(message.event.event, message.event.payload)
        return
      case 'stopped':
        // The engine exits next; the exit closes the shutdown (or the reload).
        return
      case 'reload-refused':
        this.#reload?.refused(message.reason)
        return
    }
  }

  #engineEvent(name: string, payload: unknown): void {
    if (!isIpcEvent(name) || !(ENGINE_EVENTS as readonly string[]).includes(name)) {
      this.#options.log?.(`event refused from the engine: ${name}`)
      return
    }
    const parsed = IPC_EVENTS[name as EngineEventName].safeParse(payload)
    if (!parsed.success) {
      this.#options.log?.(`invalid ${name} event from the engine`, parsed.error.message)
      return
    }
    if (name === 'operation.updated') this.#mirror(parsed.data as OperationSnapshot)
    this.#options.emit(name, payload)
  }

  #mirror(operation: OperationSnapshot): void {
    this.#operations.delete(operation.id)
    this.#operations.set(operation.id, operation)
    if (this.#operations.size <= MIRROR_LIMIT) return
    for (const [id, kept] of this.#operations) {
      if (this.#operations.size <= MIRROR_LIMIT) break
      if (kept.state !== 'running') this.#operations.delete(id)
    }
  }

  /** A malformed response still ends its request, when its id can be read. */
  #failInvalidResponse(raw: unknown, detail: string): void {
    const id =
      typeof raw === 'object' && raw !== null && 'response' in raw && typeof raw.response === 'object'
        ? (raw.response as { id?: unknown } | null)?.id
        : undefined
    if (typeof id !== 'string') return
    const pending = this.#pending.get(id)
    if (pending === undefined) return
    this.#pending.delete(id)
    pending.resolve({
      ok: false,
      error: { code: 'invalid-result', message: 'the engine sent a malformed response', detail: detail.slice(0, 8000) },
    })
  }

  #exited(generation: number, code: number): void {
    if (generation !== this.#generation || this.#child === null) return
    this.#child = null
    this.#clearTimer('ready')
    const reloaded = this.#reload
    if (reloaded !== null) {
      this.#failAll({ code: 'engine-unavailable', message: 'the engine is restarting on other capture agents' })
      reloaded.exited()
      if (this.#shutdown === null) return
    }
    if (this.#shutdown !== null) {
      const error = { code: 'engine-unavailable', message: 'the engine stopped with the application' }
      this.#failAll(error)
      this.#setState('stopped')
      this.#onShutdownExit?.()
      this.#onShutdownExit = null
      return
    }
    this.#died(this.#killReason ?? `the engine process exited with code ${code}`)
  }

  #died(message: string): void {
    const now = Date.now()
    this.#deaths = [...recentDeaths(this.#deaths, now), now]
    this.#lastError = { code: 'engine-crashed', message }
    this.#options.log?.(message)
    this.#failAll({ code: 'engine-crashed', message })
    const decision = decideRestart(this.#deaths, now)
    if (!decision.restart) {
      this.#setState('crashed')
      return
    }
    this.#setState('restarting')
    this.#restartTimer = setTimeout(() => {
      this.#restartTimer = null
      if (this.#shutdown !== null) return
      this.#restarts += 1
      this.#spawn()
    }, decision.delayMs)
  }

  /** Ends every pending request and marks every running operation interrupted. */
  #failAll(error: IpcError): void {
    for (const [id, pending] of this.#pending) {
      this.#pending.delete(id)
      pending.resolve({ ok: false, error })
    }
    const now = new Date().toISOString()
    for (const operation of this.runningOperations()) {
      const interrupted = {
        ...operation,
        state: 'interrupted',
        updatedAt: now,
        finishedAt: now,
        result: null,
        error,
      } as OperationSnapshot
      this.#mirror(interrupted)
      this.#options.emit('operation.updated', interrupted)
    }
  }

  #setState(state: EngineState): void {
    this.#state = state
    this.#since = new Date().toISOString()
    this.#options.emit('engine.status', this.status())
  }

  #clearTimer(which: 'ready' | 'restart'): void {
    const timer = which === 'ready' ? this.#readyTimer : this.#restartTimer
    if (timer !== null) clearTimeout(timer)
    if (which === 'ready') this.#readyTimer = null
    else this.#restartTimer = null
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
