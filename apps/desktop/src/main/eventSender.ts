// Every event reaches the window through here: validated against its schema (events.ts of the
// contract), then sent as an envelope on the event channel. An invalid event is dropped and
// logged, never forwarded.
import { isIpcEvent, parseIpcEvent, type IpcEventEnvelope, type IpcEventName } from '@mas/contracts/ipc'

export type EventSender = (event: IpcEventName, payload: unknown) => boolean

export function createEventSender(
  send: (envelope: IpcEventEnvelope) => void,
  log?: (message: string, detail?: unknown) => void,
): EventSender {
  return (event, payload) => {
    if (!isIpcEvent(event)) {
      log?.(`unknown event dropped: ${String(event)}`)
      return false
    }
    try {
      parseIpcEvent(event, payload)
    } catch (error) {
      log?.(`invalid ${event} event dropped`, error instanceof Error ? error.message : error)
      return false
    }
    try {
      send({ event, payload })
      return true
    } catch (error) {
      log?.(`${event} event could not be sent`, error instanceof Error ? error.message : error)
      return false
    }
  }
}
