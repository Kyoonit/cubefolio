// The engine's side of its channel to the main process (wave 07, section 6.3). In the application
// it is the `process.parentPort` of an Electron utilityProcess; the tests give a fake one. The
// engine never imports electron: it only needs these two calls.
import type { EngineOutbound } from '@mas/contracts/ipc'

export interface EnginePort {
  /** Every message the main process sends, not validated yet. */
  onMessage(listener: (message: unknown) => void): void
  postMessage(message: EngineOutbound): void
}

/** What the engine uses of Electron's `process.parentPort` (a MessagePortMain). */
export interface ParentPortLike {
  on(event: 'message', listener: (event: { readonly data: unknown }) => void): unknown
  postMessage(message: unknown): void
}

export function parentPortAdapter(port: ParentPortLike): EnginePort {
  return {
    onMessage: (listener) => {
      port.on('message', (event) => listener(event.data))
    },
    postMessage: (message) => port.postMessage(message),
  }
}

/** The parent port of this process when it runs as an Electron utilityProcess; null otherwise. */
export function processParentPort(): ParentPortLike | null {
  const candidate = (process as unknown as { parentPort?: unknown }).parentPort
  if (typeof candidate !== 'object' || candidate === null) return null
  const port = candidate as Partial<ParentPortLike>
  return typeof port.on === 'function' && typeof port.postMessage === 'function' ? (port as ParentPortLike) : null
}
