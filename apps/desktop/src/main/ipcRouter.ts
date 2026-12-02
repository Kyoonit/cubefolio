// The one handler of the invoke channel (wave 07, section 6.3). It accepts only the main window,
// checks the envelope, the command and its payload, runs `main` commands here and relays `engine`
// commands to the engine process. It always answers an envelope that matches IpcResponseSchema
// and never throws towards the window.
import {
  IpcRequestIdSchema,
  IpcRequestSchema,
  commandOwner,
  isIpcCommand,
  parseIpcPayload,
  parseIpcResult,
  toIpcError,
  type IPC_COMMANDS,
  type IpcCommandName,
  type IpcError,
  type IpcPayload,
  type IpcResponseEnvelope,
  type IpcResult,
} from '@mas/contracts/ipc'
import type { EngineReply } from './engineHost.ts'

type MainCommandName = {
  [C in IpcCommandName]: (typeof IPC_COMMANDS)[C]['owner'] extends 'main' ? C : never
}[IpcCommandName]

/** Handlers of the commands owned by the main process; a thrown error becomes `ok: false`. */
export type MainHandlers = {
  readonly [C in MainCommandName]: (payload: IpcPayload<C>) => Promise<IpcResult<C>> | IpcResult<C>
}

export interface IpcRouterOptions {
  readonly main: MainHandlers
  readonly engine: (command: IpcCommandName, payload: unknown) => Promise<EngineReply>
  readonly log?: (message: string, detail?: unknown) => void
}

/** Id used when the request carries none that can be read back. */
export const UNREADABLE_REQUEST_ID = 'unreadable'

export type IpcRouter = (raw: unknown, trustedSender: boolean) => Promise<IpcResponseEnvelope>

export function createIpcRouter(options: IpcRouterOptions): IpcRouter {
  const failure = (id: string, error: IpcError): IpcResponseEnvelope => ({ id, ok: false, error })

  return async (raw, trustedSender) => {
    const id = readId(raw)
    if (!trustedSender) {
      options.log?.('request refused from a sender other than the main window')
      return failure(id, { code: 'invalid-request', message: 'requests are accepted from the main window only' })
    }
    const envelope = IpcRequestSchema.safeParse(raw)
    if (!envelope.success) {
      return failure(id, { code: 'invalid-request', message: 'malformed request', detail: detail(envelope.error) })
    }
    const { command, payload } = envelope.data
    if (!isIpcCommand(command)) {
      return failure(id, { code: 'unknown-command', message: `unknown command: ${command.slice(0, 64)}` })
    }
    let checked: unknown
    try {
      checked = parseIpcPayload(command, payload)
    } catch (error) {
      return failure(id, { code: 'invalid-request', message: `invalid payload for ${command}`, detail: detail(error) })
    }

    if (commandOwner(command) === 'engine') {
      // The engine validates again what it receives (D-75); it gets the payload as sent.
      const reply = await options
        .engine(command, payload)
        .catch((error: unknown): EngineReply => ({ ok: false, error: toIpcError(error) }))
      return reply.ok ? { id, ok: true, result: reply.result } : failure(id, reply.error)
    }

    try {
      const handler = options.main[command as MainCommandName] as (payload: unknown) => unknown
      const result = await handler(checked)
      parseIpcResult(command, result)
      return { id, ok: true, result }
    } catch (error) {
      options.log?.(`${command} failed`, error instanceof Error ? error.message : error)
      return failure(id, toIpcError(error))
    }
  }
}

function readId(raw: unknown): string {
  const id = typeof raw === 'object' && raw !== null && 'id' in raw ? raw.id : undefined
  return IpcRequestIdSchema.safeParse(id).success ? (id as string) : UNREADABLE_REQUEST_ID
}

function detail(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 8000)
}
