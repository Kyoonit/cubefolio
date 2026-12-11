// Events sent to the window (wave 07, section 6.3). The engine emits `operation.updated`,
// `library.changed` and `library.recovered`; the main process emits `engine.status`,
// `app.closeRequested`, `appUpdate.state` and `agentsPack.state`. The main process validates every event before forwarding it.
import { z } from 'zod'
import { CollectionIdSchema } from '../library.ts'
import { RECOVERY_ACTIONS } from '../libraryCliOutput.ts'
import { AgentsPackStateSchema } from './agentPacks.ts'
import { EngineStatusSchema } from './commands.ts'
import { OperationSnapshotSchema } from './operations.ts'
import { UpdateStateSchema } from './updates.ts'
import { StudioSnapshotSchema } from './workflows.ts'

export const IPC_EVENTS = {
  'engine.status': EngineStatusSchema,
  'operation.updated': OperationSnapshotSchema,
  /** Something was written in the library: screens showing these collections read them again. */
  'library.changed': z.object({ collectionIds: z.array(CollectionIdSchema) }),
  /** A journal left open by a cut was replayed or undone when a collection was opened. */
  'library.recovered': z.object({
    collectionId: CollectionIdSchema,
    action: z.enum(RECOVERY_ACTIONS),
    journalId: z.string().min(1).nullable(),
    reason: z.string().min(1).nullable(),
  }),
  /** The user closes the window while operations run: the window asks, then answers app.answerClose. */
  'app.closeRequested': z.object({ operations: z.array(OperationSnapshotSchema).min(1) }),
  /** Wave 08, emitted by the engine: the game client changed (state, progress, a render, an error, a log line); throttled. */
  'studio.updated': StudioSnapshotSchema,
  /** Wave 10, emitted by the main process: the update state changed (phase, progress, error). */
  'appUpdate.state': UpdateStateSchema,
  /** D-247, emitted by the main process: the agents in use or the agents pack of this version changed. */
  'agentsPack.state': AgentsPackStateSchema,
} as const satisfies Record<string, z.ZodType>

export type IpcEventName = keyof typeof IPC_EVENTS
export const IPC_EVENT_NAMES = Object.keys(IPC_EVENTS) as IpcEventName[]
export type IpcEventPayload<E extends IpcEventName> = z.output<(typeof IPC_EVENTS)[E]>

export function isIpcEvent(name: string): name is IpcEventName {
  return Object.hasOwn(IPC_EVENTS, name)
}

/** Validates the payload of an event; throws a ZodError. */
export function parseIpcEvent<E extends IpcEventName>(event: E, payload: unknown): IpcEventPayload<E> {
  return IPC_EVENTS[event].parse(payload) as IpcEventPayload<E>
}
