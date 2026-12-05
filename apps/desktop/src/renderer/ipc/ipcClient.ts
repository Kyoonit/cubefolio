// The window's side of the window ⇄ engine contract (wave 07, section 6.3). It wraps the bridge
// (`window.mas`, or the simulated engine): every request is checked before it leaves, every
// response and every event is validated against its schema before the window reads it. A failure
// always becomes an IpcError (code, message, detail), never a raw exception nor a silent drop.
import {
  IPC_PROTOCOL_VERSION,
  IpcCallError,
  IpcResponseSchema,
  isIpcCommand,
  isIpcEvent,
  parseIpcEvent,
  parseIpcPayload,
  parseIpcResult,
  toIpcError,
  type IpcCommandName,
  type IpcError,
  type IpcEventName,
  type IpcEventPayload,
  type IpcPayload,
  type IpcResult,
  type MasBridge,
} from '@mas/contracts/ipc'

/** What a command gave: its validated result, or the error that stopped it. */
export type IpcOutcome<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: IpcError }

/** An event that did not match its schema, or a listener that threw while handling one. */
export interface IpcProblem {
  readonly source: 'event' | 'listener'
  readonly event: string
  readonly error: IpcError
}

export interface IpcClientOptions {
  /** Told of every event refused and every listener failure; nothing is dropped silently. */
  readonly onProblem?: (problem: IpcProblem) => void
}

export interface IpcClient {
  /** The protocol version of the bridge; requests are refused when it is not IPC_PROTOCOL_VERSION. */
  readonly protocolVersion: number
  readonly compatible: boolean
  /** Sends one command; resolves with its validated result, rejects with an IpcCallError. */
  invoke<C extends IpcCommandName>(command: C, payload: IpcPayload<C>): Promise<IpcResult<C>>
  /** Same as invoke, but never rejects: the error comes back as an outcome. */
  call<C extends IpcCommandName>(command: C, payload: IpcPayload<C>): Promise<IpcOutcome<IpcResult<C>>>
  /** Listens to one event; the listener only ever sees payloads that passed the schema. */
  on<E extends IpcEventName>(event: E, listener: (payload: IpcEventPayload<E>) => void): () => void
  /**
   * Wave U6B: the path on disk of a file dropped on the window (the preload's webUtils, or the
   * simulated engine); '' when the file is not on disk or the bridge cannot say.
   */
  pathForFile(file: File): string
}

/** Code of a bridge that speaks another version of the contract. */
export const PROTOCOL_MISMATCH = 'protocol-mismatch'

/** One line per issue of a ZodError (`path: message`), or the message of anything else. */
export function describeValidationError(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'issues' in error && Array.isArray(error.issues)) {
    const lines = (error.issues as unknown[]).map((issue) => {
      if (typeof issue !== 'object' || issue === null) return String(issue)
      const path = 'path' in issue && Array.isArray(issue.path) ? issue.path.map(String).join('.') : ''
      const message = 'message' in issue && typeof issue.message === 'string' ? issue.message : 'invalid'
      return path === '' ? message : `${path}: ${message}`
    })
    return lines.join('\n').slice(0, 8000)
  }
  return error instanceof Error ? error.message.slice(0, 8000) : String(error).slice(0, 8000)
}

/** The IpcError of anything thrown by a call: an IpcCallError keeps its code and detail. */
export function asIpcError(error: unknown): IpcError {
  return toIpcError(error, 'internal')
}

export function createIpcClient(bridge: MasBridge, options: IpcClientOptions = {}): IpcClient {
  const compatible = bridge.protocolVersion === IPC_PROTOCOL_VERSION
  const report = (problem: IpcProblem): void => options.onProblem?.(problem)

  async function invoke<C extends IpcCommandName>(command: C, payload: IpcPayload<C>): Promise<IpcResult<C>> {
    if (!compatible) {
      throw new IpcCallError({
        code: PROTOCOL_MISMATCH,
        message: `the window speaks IPC protocol ${IPC_PROTOCOL_VERSION}, the bridge ${bridge.protocolVersion}`,
      })
    }
    if (!isIpcCommand(command)) {
      throw new IpcCallError({ code: 'unknown-command', message: `no such command: ${String(command)}` })
    }
    try {
      parseIpcPayload(command, payload)
    } catch (error) {
      throw new IpcCallError({
        code: 'invalid-request',
        message: `the request of ${command} does not match its schema`,
        detail: describeValidationError(error),
      })
    }
    let raw: unknown
    try {
      raw = await bridge.invoke(command, payload)
    } catch (error) {
      // The bridge never rejects for an error of the command: this is the transport failing.
      throw new IpcCallError({ ...asIpcError(error), code: 'internal' })
    }
    const envelope = IpcResponseSchema.safeParse(raw)
    if (!envelope.success) {
      throw new IpcCallError({
        code: 'invalid-result',
        message: `the response to ${command} is not an envelope of the contract`,
        detail: describeValidationError(envelope.error),
      })
    }
    if (!envelope.data.ok) throw new IpcCallError(envelope.data.error)
    try {
      return parseIpcResult(command, envelope.data.result)
    } catch (error) {
      throw new IpcCallError({
        code: 'invalid-result',
        message: `the result of ${command} does not match its schema`,
        detail: describeValidationError(error),
      })
    }
  }

  async function call<C extends IpcCommandName>(command: C, payload: IpcPayload<C>): Promise<IpcOutcome<IpcResult<C>>> {
    try {
      return { ok: true, value: await invoke(command, payload) }
    } catch (error) {
      return { ok: false, error: asIpcError(error) }
    }
  }

  function on<E extends IpcEventName>(event: E, listener: (payload: IpcEventPayload<E>) => void): () => void {
    if (!isIpcEvent(event))
      throw new IpcCallError({ code: 'unknown-command', message: `no such event: ${String(event)}` })
    return bridge.on(event, (payload) => {
      let parsed: IpcEventPayload<E>
      try {
        parsed = parseIpcEvent(event, payload)
      } catch (error) {
        report({
          source: 'event',
          event,
          error: {
            code: 'invalid-result',
            message: `the event ${event} does not match its schema`,
            detail: describeValidationError(error),
          },
        })
        return
      }
      try {
        listener(parsed)
      } catch (error) {
        report({ source: 'listener', event, error: asIpcError(error) })
      }
    })
  }

  // A preload of an older build has no pathForFile: its files are then named as not on disk.
  const pathForFile = (file: File): string => {
    try {
      const path: unknown = (bridge as Partial<MasBridge>).pathForFile?.(file)
      return typeof path === 'string' ? path : ''
    } catch {
      return ''
    }
  }

  return { protocolVersion: bridge.protocolVersion, compatible, invoke, call, on, pathForFile }
}
