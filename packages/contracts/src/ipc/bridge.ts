// What the preload script exposes to the window as `window.mas`, and nothing else (wave 07,
// section 6.3): one way to send a command, one way to listen to events. Types only: the preload
// script implements it, the window uses it through its client (src/renderer/ipc/).
import type { IpcCommandName, IpcPayload } from './commands.ts'
import type { IpcResponseEnvelope } from './envelope.ts'
import type { IpcEventName } from './events.ts'

export interface MasBridge {
  /** IPC_PROTOCOL_VERSION of the preload script. */
  readonly protocolVersion: number
  /**
   * Sends one command and resolves with its envelope; never rejects for an error of the command
   * (`ok: false` carries it). The window validates the result with parseIpcResult.
   */
  invoke<C extends IpcCommandName>(command: C, payload: IpcPayload<C>): Promise<IpcResponseEnvelope>
  /** Listens to one event; the payload is validated by the main process. Returns the unsubscribe. */
  on(event: IpcEventName, listener: (payload: unknown) => void): () => void
}
