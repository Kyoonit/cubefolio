// session.json, the manifest of a render session (docs/RENDERING_GUIDE.md, section 11;
// wave 03, section 6.5). Written atomically and regularly by packages/core/src/session/sessionStore.ts.
import { z } from 'zod'
import {
  CAMERA_PRESETS,
  ENTRY_KINDS,
  ErrorCodeSchema,
  GameIdSchema,
  HelloBodySchema,
  InventoryEntrySchema,
  JobIdSchema,
  RENDER_TYPES,
  RenderedBodySchema,
  SessionFileSchema,
  VariantKeySchema,
} from './agentProtocol.ts'
import { RenderRequestSchema, RenderSettingsSchema } from './renderSettings.ts'

export const SESSION_MANIFEST_SCHEMA = 'mas-session/1'
export const SESSION_MANIFEST_FILE = 'session.json'
/** Images that failed a quality check are moved here, under the same relative path. */
export const REJECTED_DIR = 'rejected'

const count = z.int().min(0)
const isoDate = z.iso.datetime({ offset: true })

export const SESSION_STATUSES = ['running', 'completed', 'interrupted', 'failed'] as const
export const JOB_STATUSES = ['pending', 'rendered', 'failed', 'quarantined'] as const
/** Who failed a job: the agent (`failed`), the engine's checks of the file, or the session itself. */
export const FAILURE_SOURCES = ['agent', 'quality', 'session'] as const

/** Engine-side checks of a received file (docs/RENDERING_GUIDE.md, section 11). */
export const QUALITY_CHECKS = [
  'missing_file',
  'unreadable_png',
  'dimensions',
  'pixel_hash_mismatch',
  'empty',
  'clipped',
  'missing_texture',
  'no_transparency',
  /** Entity portraits: the content reaches into the margin (padding) of the image. */
  'outside_margin',
] as const
export type QualityCheck = (typeof QUALITY_CHECKS)[number]
/** Largest share of the content that may be the game's missing-texture checkerboard. */
export const MISSING_TEXTURE_LIMIT = 0.05
/** A game crash attributed to the same job this many times puts it in quarantine. */
export const QUARANTINE_CRASHES = 3

export const JobFailureSchema = z.object({
  source: z.enum(FAILURE_SOURCES),
  /** The agent's `failed` code, the quality check, or a session error code. */
  code: ErrorCodeSchema,
  message: z.string().min(1),
  detail: z.string().nullable(),
})

export const JobRecordSchema = z.object({
  job: JobIdSchema,
  render: z.enum(RENDER_TYPES),
  id: GameIdSchema,
  variant: VariantKeySchema.nullable(),
  /** Camera of an entity portrait; `default` for icons and block views, and in the manifests of wave 03. */
  camera: z.enum(CAMERA_PRESETS).default('default'),
  /** Relative to the session folder (packages/contracts/src/assetNaming.ts). */
  file: SessionFileSchema,
  status: z.enum(JOB_STATUSES),
  /** The agent's `rendered` answer, without job and file. */
  result: RenderedBodySchema.omit({ job: true, file: true }).nullable(),
  failure: JobFailureSchema.nullable(),
  /** Times this job was sent to an agent. */
  attempts: count,
  /** Game crashes attributed to this job. */
  crashes: count,
  /** Quality checks that failed (empty when all passed); null until the checks ran. */
  checks: z.array(z.enum(QUALITY_CHECKS)).nullable(),
  /** Where an image that failed its checks was moved (relative path), or null. */
  rejectedFile: z.string().nullable(),
  finishedAt: isoDate.nullable(),
})
export type JobRecord = z.infer<typeof JobRecordSchema>

export const SESSION_ATTEMPT_OUTCOMES = ['running', 'completed', 'crashed', 'failed', 'interrupted'] as const

/** One launch of the game within the session (a crash leads to a new attempt). */
export const SessionAttemptSchema = z.object({
  attempt: z.int().min(1),
  startedAt: isoDate,
  endedAt: isoDate.nullable(),
  outcome: z.enum(SESSION_ATTEMPT_OUTCOMES),
  error: z.object({ code: ErrorCodeSchema, message: z.string().min(1) }).nullable(),
})

export const SessionManifestSchema = z
  .object({
    schema: z.literal(SESSION_MANIFEST_SCHEMA),
    sessionId: z.string().min(1),
    createdAt: isoDate,
    updatedAt: isoDate,
    status: z.enum(SESSION_STATUSES),
    request: RenderRequestSchema,
    /** Settings actually used; differs from request.settings only through `adjustments`. */
    settings: RenderSettingsSchema,
    adjustments: z.array(
      z.object({
        setting: z.string().min(1),
        requested: z.union([z.number(), z.string()]),
        used: z.union([z.number(), z.string()]),
        reason: z.string().min(1),
      }),
    ),
    /** What the agent of the latest attempt announced in `hello`; null before the first hello. */
    agent: z
      .object({
        protocol: z.int().min(1),
        agent: HelloBodySchema.shape.agent,
        game: HelloBodySchema.shape.game,
        gpu: HelloBodySchema.shape.gpu,
        capabilities: HelloBodySchema.shape.capabilities,
      })
      .nullable(),
    /** The complete enumeration, as the game gave it; null before it arrived. */
    enumeration: z
      .object({
        kinds: z.array(z.enum(ENTRY_KINDS)),
        includeVariants: z.boolean(),
        entries: z.array(InventoryEntrySchema),
      })
      .nullable(),
    jobs: z.array(JobRecordSchema),
    /**
     * Settings entity.scale "shared" (D-46): the scale measured once on every entity, then sent with
     * each portrait. null in "fit" mode, and until the measure is done; absent in wave 03 manifests.
     */
    sharedScale: z
      .object({
        /** Final pixels per block sent in `render.scale`. */
        pixelsPerBlock: z.number().positive(),
        /** Entities measured with a visual. */
        measured: count,
        /** `<render>:<id>#<variant>` of the entity that set the scale (the largest). */
        largest: z.string().min(1),
      })
      .nullable()
      .default(null),
    attempts: z.array(SessionAttemptSchema),
    stats: z.object({
      total: count,
      pending: count,
      rendered: count,
      /** Failed jobs, `noVisual` included. */
      failed: count,
      /** Failed with the agent code empty_render: elements without a visual. */
      noVisual: count,
      quarantined: count,
    }),
    durations: z.object({ enumerationMs: count.nullable(), renderMs: count, totalMs: count }),
  })
  .meta({ title: 'MAS render session manifest', description: 'session.json of a render session.' })
export type SessionManifest = z.infer<typeof SessionManifestSchema>
