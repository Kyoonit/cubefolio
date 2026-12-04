// Version support (wave U4, D-158): what a Minecraft version can be given today, with its reason.
// One status per row of `mas versions list` and of the window's version lists. `partial` only comes
// from a coverage declared in agents.json after a real trial (agentsManifest.ts), never from a guess.
import { z } from 'zod'
import { RENDER_TYPES } from './agentProtocol.ts'

export const VERSION_SUPPORT_STATUSES = ['supported', 'partial', 'not-yet', 'error'] as const
export type VersionSupportStatus = (typeof VERSION_SUPPORT_STATUSES)[number]

export const VERSION_STATUS_REASONS = [
  /** `partial`: the agent of this version proved only some render types. */
  'partial-coverage',
  /** `not-yet`: no agent family covers it (before 1.8). */
  'no-family',
  /** `not-yet`: a family covers it, but no agent is built for this exact version. */
  'no-agent',
  /** `error`: an agent is listed for it but cannot be used (jar missing or modified). */
  'agent-unusable',
] as const
export type VersionStatusReason = (typeof VERSION_STATUS_REASONS)[number]

export const VersionSupportSchema = z
  .object({
    status: z.enum(VERSION_SUPPORT_STATUSES),
    /** Why; null exactly when `supported`. */
    reason: z.enum(VERSION_STATUS_REASONS).nullable(),
    /** Render types proven for this version: all for `supported`, some for `partial`, none otherwise. */
    coverage: z.array(z.enum(RENDER_TYPES)),
    /** The engine's own explanation, set exactly when `error`. */
    detail: z.string().min(1).nullable(),
  })
  .superRefine((support, ctx) => {
    const { status, reason, coverage, detail } = support
    const issue = (message: string) => ctx.addIssue({ code: 'custom', message })
    if (new Set(coverage).size !== coverage.length) issue('coverage lists a render type twice')
    if ((status === 'supported') !== (reason === null)) issue('reason is null exactly when supported')
    if (status === 'supported' && coverage.length !== RENDER_TYPES.length) issue('supported covers every render type')
    if (status === 'partial') {
      if (reason !== 'partial-coverage') issue('partial has the reason partial-coverage')
      if (coverage.length === 0 || coverage.length >= RENDER_TYPES.length) issue('partial covers some render types')
    }
    if (status === 'not-yet' && reason !== 'no-family' && reason !== 'no-agent') {
      issue('not-yet has the reason no-family or no-agent')
    }
    if (status === 'error' && reason !== 'agent-unusable') issue('error has the reason agent-unusable')
    if ((status === 'not-yet' || status === 'error') && coverage.length !== 0) issue('nothing is covered')
    if ((status === 'error') !== (detail !== null)) issue('detail is given exactly when the status is error')
  })
export type VersionSupport = z.infer<typeof VersionSupportSchema>
