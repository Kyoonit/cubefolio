// Envelopes of the window ⇄ engine contract (docs/ARCHITECTURE.md, section 5): a request names a
// command of commands.ts and carries its payload, a response carries its result or an error, an
// event carries the payload of an event of events.ts. The main process validates every envelope
// it relays, the engine validates again what it receives (validation on both sides, D-75).
import { z } from 'zod'

export { IPC_CHANNELS, IPC_PROTOCOL_VERSION } from './channels.ts'

/**
 * Error codes of the contract itself. Errors of the engine keep the code core gives them
 * (LibraryError, WorkflowError, version errors: `stale-preview`, `locked`, `recovery-failed`…),
 * so `code` is any kebab-case word; the window translates the codes it knows and shows `message`
 * otherwise.
 */
export const IPC_ERROR_CODES = [
  /** The request does not match the schema of its command (checked by main and by the engine). */
  'invalid-request',
  /** The engine answered something that does not match the schema of the command. */
  'invalid-result',
  /** No such command or event. */
  'unknown-command',
  /** The engine is starting, restarting or stopped: try again once it is ready. */
  'engine-unavailable',
  /** The engine process stopped while the command ran; it is restarted. */
  'engine-crashed',
  /** A command that changes or removes something was sent without `confirm: true`. */
  'not-confirmed',
  /** Nothing is downloaded nor launched before the licence attestation (D-06). */
  'license-required',
  /** The library folder does not exist. */
  'library-missing',
  /** The library folder exists but holds no library.json. */
  'library-not-initialized',
  /** The folder is set by an environment variable (MAS_LIBRARY_DIR…): the window cannot change it. */
  'env-override',
  /** No collection, operation or folder by that id. */
  'not-found',
  /** An operation already runs on that collection, or on that game version. */
  'busy',
  /** The operation was cancelled by the user. */
  'cancelled',
  /** Anything else: a defect, reported with its detail. */
  'internal',
] as const
export type IpcErrorCode = (typeof IPC_ERROR_CODES)[number]

export const IpcErrorSchema = z.object({
  code: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),
  /** English, for the logs; the window shows its own translation of `code` when it has one. */
  message: z.string().min(1).max(4000),
  /** Technical detail (path, cause), shown on demand. */
  detail: z.string().max(8000).optional(),
})
export type IpcError = z.infer<typeof IpcErrorSchema>

/** Id of a request, chosen by the window. */
export const IpcRequestIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/)

/** A request before its command is known to be valid: `command` and `payload` are checked next. */
export const IpcRequestSchema = z.object({
  id: IpcRequestIdSchema,
  command: z.string().min(1).max(64),
  payload: z.unknown(),
})
export type IpcRequestEnvelope = z.infer<typeof IpcRequestSchema>

export const IpcResponseSchema = z.discriminatedUnion('ok', [
  z.object({ id: IpcRequestIdSchema, ok: z.literal(true), result: z.unknown() }),
  z.object({ id: IpcRequestIdSchema, ok: z.literal(false), error: IpcErrorSchema }),
])
export type IpcResponseEnvelope = z.infer<typeof IpcResponseSchema>

export const IpcEventSchema = z.object({
  event: z.string().min(1).max(64),
  payload: z.unknown(),
})
export type IpcEventEnvelope = z.infer<typeof IpcEventSchema>

/** An IpcError from what was thrown: keeps `code` when the error has a valid one. */
export function toIpcError(error: unknown, fallback: IpcErrorCode = 'internal'): IpcError {
  const code =
    typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
      ? error.code
      : fallback
  const message = error instanceof Error && error.message !== '' ? error.message : 'unknown error'
  const detail =
    typeof error === 'object' && error !== null && 'detail' in error && typeof error.detail === 'string'
      ? error.detail
      : undefined
  const parsed = IpcErrorSchema.safeParse({
    code,
    message: message.slice(0, 4000),
    ...(detail === undefined ? {} : { detail: detail.slice(0, 8000) }),
  })
  return parsed.success ? parsed.data : { code: fallback, message: message.slice(0, 4000) }
}

/** An Error carrying an IpcError, thrown by the client side of the contract. */
export class IpcCallError extends Error {
  readonly code: string
  readonly detail: string | undefined

  constructor(error: IpcError) {
    super(error.message)
    this.name = 'IpcCallError'
    this.code = error.code
    this.detail = error.detail
  }
}
