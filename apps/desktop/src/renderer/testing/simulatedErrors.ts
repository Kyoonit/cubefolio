// The refusals of the simulated engine, shared by its modules (synthetic data only).
import { type IpcError } from '@mas/contracts/ipc'

/** A refusal of a command, as the engine or the main process would send it. */
export class SimError extends Error {
  readonly code: string
  readonly detail: string | undefined

  constructor(code: string, message: string, detail?: string) {
    super(message)
    this.code = code
    this.detail = detail
  }

  toIpcError(): IpcError {
    return this.detail === undefined
      ? { code: this.code, message: this.message }
      : { code: this.code, message: this.message, detail: this.detail }
  }
}
