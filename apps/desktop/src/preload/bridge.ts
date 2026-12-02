// What the preload script exposes as `window.mas` (MasBridge of the contract): one way to send a
// command, one way to listen to events, nothing else. Built over a minimal IPC surface so that the
// tests run it without Electron. No zod here: the main process validates, the window validates.
import { IPC_CHANNELS, IPC_PROTOCOL_VERSION } from '@mas/contracts/ipc/channels'
import type { IpcEventName, IpcResponseEnvelope, MasBridge } from '@mas/contracts/ipc'

/** The part of ipcRenderer the bridge uses. */
export interface BridgeIpc {
  invoke(channel: string, request: unknown): Promise<unknown>
  on(channel: string, listener: (event: unknown, envelope: unknown) => void): void
}

type Listener = (payload: unknown) => void

export function createBridge(ipc: BridgeIpc, now: () => number = Date.now): MasBridge {
  const session = now().toString(36)
  let counter = 0
  const listeners = new Map<string, Set<Listener>>()
  let subscribed = false

  /** One subscription to the event channel, shared by every listener. */
  function subscribe(): void {
    if (subscribed) return
    subscribed = true
    ipc.on(IPC_CHANNELS.event, (_event, envelope) => {
      if (typeof envelope !== 'object' || envelope === null) return
      const { event, payload } = envelope as { event?: unknown; payload?: unknown }
      if (typeof event !== 'string') return
      for (const listener of [...(listeners.get(event) ?? [])]) {
        try {
          listener(payload)
        } catch (error) {
          console.error(error)
        }
      }
    })
  }

  return Object.freeze({
    protocolVersion: IPC_PROTOCOL_VERSION,
    invoke(command, payload) {
      counter += 1
      const id = `w${session}-${counter.toString(36)}`
      return ipc.invoke(IPC_CHANNELS.invoke, { id, command, payload }).then(
        (response) => response as IpcResponseEnvelope,
        (error: unknown): IpcResponseEnvelope => ({
          id,
          ok: false,
          error: { code: 'internal', message: error instanceof Error ? error.message : 'the request failed' },
        }),
      )
    },
    on(event: IpcEventName, listener: Listener) {
      subscribe()
      let set = listeners.get(event)
      if (set === undefined) {
        set = new Set()
        listeners.set(event, set)
      }
      // The same function given twice is two subscriptions: wrap it.
      const own: Listener = (payload) => listener(payload)
      set.add(own)
      return () => {
        listeners.get(event)?.delete(own)
      }
    },
  } satisfies MasBridge)
}
