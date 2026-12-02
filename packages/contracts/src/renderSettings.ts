// What a render session is asked to produce, and with which settings (docs/RENDERING_GUIDE.md,
// section 3). The engine turns these into `render` messages (agentProtocol.ts).
import { z } from 'zod'
import {
  ALPHA_MODES,
  CAMERA_PRESETS,
  DEFAULT_ENTITY_VARIANT_OPTIONS,
  EntityVariantOptionsSchema,
  GLINT_MODES,
  MAX_CANVAS_SIZE,
  MAX_VARIANT_KEY_LENGTH,
  MIN_CANVAS_SIZE,
  RENDER_TYPES,
} from './agentProtocol.ts'

/** Largest margin, in percent of the image side. */
export const MAX_PADDING_PERCENT = 25

const percent = z.number().min(0).max(MAX_PADDING_PERCENT)

/**
 * `fit`: each portrait fills the image, `scale.pixelsPerBlock` tells its size. `shared`: one scale for
 * every entity of the session, set by the largest (wave 04, section 6.4).
 */
export const ENTITY_SCALE_MODES = ['fit', 'shared'] as const

/**
 * Entity portraits (wave 04): the cameras to render (each one gives its own image, `@<camera>` in the
 * key and the file name except for `default`), the scale mode, and the optional variants.
 */
export const EntitySettingsSchema = z.object({
  cameras: z
    .array(z.enum(CAMERA_PRESETS))
    .min(1)
    .refine((cameras) => new Set(cameras).size === cameras.length, { message: 'a camera is listed twice' }),
  scale: z.enum(ENTITY_SCALE_MODES),
  variants: EntityVariantOptionsSchema,
})
export type EntitySettings = z.infer<typeof EntitySettingsSchema>

export const DEFAULT_ENTITY_SETTINGS: EntitySettings = {
  cameras: ['default'],
  scale: 'fit',
  variants: DEFAULT_ENTITY_VARIANT_OPTIONS,
}

/**
 * The shared scale is measured on images of this side, without supersampling (one cheap render per
 * entity), then brought to the requested size (D-46).
 */
export const SHARED_SCALE_MEASURE_SIZE = 128
/** The shared scale keeps this share of the smallest measured fit, against rounding at measure size. */
export const SHARED_SCALE_SAFETY = 0.98

export const RenderSettingsSchema = z.object({
  /** Side of the final image, in pixels. */
  size: z.int().min(MIN_CANVAS_SIZE).max(MAX_CANVAS_SIZE),
  supersample: z.union([z.literal(1), z.literal(2), z.literal(4)]),
  /** Margin around the content, in percent of size, per type of render. */
  padding: z.object({ inventory: percent, blockstate: percent, entity: percent }),
  glint: z.enum(GLINT_MODES),
  alpha: z.enum(ALPHA_MODES),
  /** Entity portraits; absent in the manifests of wave 03, read as DEFAULT_ENTITY_SETTINGS. */
  entity: EntitySettingsSchema.default(DEFAULT_ENTITY_SETTINGS),
})
export type RenderSettings = z.infer<typeof RenderSettingsSchema>

export const DEFAULT_RENDER_SETTINGS: RenderSettings = {
  size: 512,
  supersample: 4,
  padding: { inventory: 0, blockstate: 4, entity: 4 },
  glint: 'off',
  alpha: 'matte',
  entity: DEFAULT_ENTITY_SETTINGS,
}

/** Margin in final pixels sent in `render.canvas.padding`. */
export function paddingPixels(size: number, paddingPercent: number): number {
  return Math.round((size * paddingPercent) / 100)
}

// The parts of a key, as GameIdSchema and VariantKeySchema (agentProtocol.ts) define them.
const ID_PATTERN = '[a-z0-9_.-]+:[a-z0-9_./-]+'
const VARIANT_PATTERN = `[a-z0-9_.-]{0,${MAX_VARIANT_KEY_LENGTH}}`
const FLAT_RENDERS = RENDER_TYPES.filter((render) => render !== 'entity').join('|')
const OTHER_CAMERAS = CAMERA_PRESETS.filter((camera) => camera !== 'default').join('|')

/**
 * The session key of one job, as targetKey (assetNaming.ts) writes it:
 * `<render>:<id>#<variant>[@<camera>]`, empty after `#` without a variant, `@<camera>` only for an
 * entity portrait seen by a camera other than `default` (`entity:minecraft:zombie#baby@front`).
 */
export const TARGET_KEY_PATTERN = new RegExp(
  `^(?:(?:${FLAT_RENDERS}):${ID_PATTERN}#${VARIANT_PATTERN}|entity:${ID_PATTERN}#${VARIANT_PATTERN}(?:@(?:${OTHER_CAMERAS}))?)$`,
)
export const TargetKeySchema = z.string().regex(TARGET_KEY_PATTERN)

/**
 * A render session request.
 *
 * filter: null for everything, otherwise comma-separated patterns; an element is kept when one
 * pattern matches. `*` matches any run of characters, `?` one character. A pattern is compared with
 * the full identifier (`minecraft:oak_door`), with its path alone (`oak_door`), and, when it holds
 * `__`, with `<path>__<variant>` (`potion__swiftness`). Matching is case-sensitive.
 *
 * targets (wave 06, targeted generation): absent, every job that `kinds`, `filter` and the cameras
 * keep is rendered. Present, only these final jobs, given by their session key (TargetKeySchema);
 * each one must be a job the request keeps over the enumeration, otherwise the session fails
 * (`target_not_found`, the keys listed) before any render. `[]` renders nothing: the game is
 * launched for the enumeration alone, kept in session.json, and the session completes. The order
 * does not matter; the jobs keep the plan order and numbers of the session without targets. In
 * shared-scale mode the measure still covers every entity `kinds` and `filter` keep, targeted or
 * not, so that a portrait rendered alone has the scale of the whole set (D-46).
 */
export const RenderRequestSchema = z.object({
  version: z.string().min(1),
  kinds: z.array(z.enum(RENDER_TYPES)).min(1),
  filter: z.string().min(1).nullable(),
  settings: RenderSettingsSchema,
  targets: z
    .array(TargetKeySchema)
    .refine((targets) => new Set(targets).size === targets.length, { message: 'a target is listed twice' })
    .optional(),
})
export type RenderRequest = z.infer<typeof RenderRequestSchema>
