// What the preload script exposes as `window.mas` (MasBridge of the contract): one way to send a
// command, one way to listen to events, and (wave U6B) the path on disk of a file dropped on the
// window, nothing else. Built over a minimal IPC surface so that the tests run it without Electron (they
// give `pathOf`). No zod here: the main process validates, the window validates.
import { IPC_CHANNELS, IPC_PROTOCOL_VERSION } from '@mas/contracts/ipc/channels'
import type { IpcEventName, IpcResponseEnvelope, MasBridge } from '@mas/contracts/ipc'
import { webUtils } from 'electron'

/** The part of ipcRenderer the bridge uses. */
export interface BridgeIpc {
  invoke(channel: string, request: unknown): Promise<unknown>
  on(channel: string, listener: (event: unknown, envelope: unknown) => void): void
}

type Listener = (payload: unknown) => void

/**
 * The path of a dropped file, from Electron's `webUtils.getPathForFile` (available to a sandboxed
 * preload script): '' for a file that is not on disk (dragged from a web page). Only the path leaves
 * here; the engine checks the file as untrusted input (D-220).
 */
function electronPathOf(file: File): string {
  return webUtils.getPathForFile(file)
}

export function createBridge(
  ipc: BridgeIpc,
  now: () => number = Date.now,
  pathOf: (file: File) => string = electronPathOf,
): MasBridge {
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
    // The window gives what a drop event holds. Not checked with `instanceof File`: the object crosses
    // the context bridge, and getPathForFile itself refuses anything else, which gives '' (as for a file
    // not on disk), never an exception across the bridge.
    pathForFile(file: unknown) {
      if (typeof file !== 'object' || file === null) return ''
      try {
        return pathOf(file as File)
      } catch {
        return ''
      }
    },
  } satisfies MasBridge)
}
