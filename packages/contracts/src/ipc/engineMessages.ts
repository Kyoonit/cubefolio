// Messages between the main process and the engine process (Electron utilityProcess, wave 07,
// section 6.3). The main process starts the engine, sends `init` once, then relays requests; the
// engine answers `ready`, then responses and events. `shutdown` asks the engine to stop its
// operations cleanly (game sessions included) before it exits. `reload` (D-247) asks the same only when
// nothing runs, for a restart on other capture agents: the engine stops as for `shutdown`, or answers
// `reload-refused` and keeps working when a request is being answered or an operation runs.
import { z } from 'zod'
import { IpcEventSchema, IpcRequestSchema, IpcResponseSchema } from './envelope.ts'

export const EngineInitSchema = z.object({
  type: z.literal('init'),
  /** Version of the application (package.json of apps/desktop). */
  appVersion: z.string().min(1),
  /** agents/dist/ in development; the resources of the installed application later (wave 10). */
  agentsDir: z.string().min(1),
  /**
   * D-247: the SHA-256 of agents.json as the main process checked it (its signature, for an agents
   * pack) just before this start. The engine compares the bytes it reads with it and refuses another
   * manifest. Absent where packs cannot work (development): the folder is then read as it is.
   */
  agentsSha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
  /**
   * Only for the build on the fake agent (electron-vite build --mode e2e): the engine built from the test entry point (src/engine/testing/)
   * renders with the fake agent. The production engine refuses `true`.
   */
  testMode: z.boolean(),
})
export type EngineInit = z.infer<typeof EngineInitSchema>

export const EngineInboundSchema = z.discriminatedUnion('type', [
  EngineInitSchema,
  z.object({ type: z.literal('request'), request: IpcRequestSchema }),
  z.object({
    type: z.literal('shutdown'),
    /** How long the engine has to stop its operations before the main process kills it. */
    graceMs: z.int().min(0).max(120_000),
  }),
  z.object({
    type: z.literal('reload'),
    /** As for shutdown; nothing runs when the engine accepts, so it stops at once. */
    graceMs: z.int().min(0).max(120_000),
  }),
])
export type EngineInbound = z.infer<typeof EngineInboundSchema>

export const EngineOutboundSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready') }),
  z.object({ type: z.literal('response'), response: IpcResponseSchema }),
  z.object({ type: z.literal('event'), event: IpcEventSchema }),
  /** Every operation is stopped and every game session closed: the engine exits next. */
  z.object({ type: z.literal('stopped') }),
  /** D-247: the engine works (a request, an operation, a held collection): it keeps running. */
  z.object({ type: z.literal('reload-refused'), reason: z.string().min(1).max(500) }),
])
export type EngineOutbound = z.infer<typeof EngineOutboundSchema>
