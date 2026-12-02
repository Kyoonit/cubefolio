// tests/visual/expectations/<version>.json: what the witnesses must measure (docs/TEST_PLAN.md,
// section 4.2). Measures, never images. Definitions of each measure: packages/core/src/imaging.
import { z } from 'zod'
import { CAMERA_PRESETS, GameIdSchema, RENDER_TYPES, VariantKeySchema } from './agentProtocol.ts'

export const VISUAL_EXPECTATIONS_SCHEMA = 'mas-visual-expectations/1'

const fraction = z.number().min(0).max(1)
const range = (value: z.ZodNumber) => z.object({ min: value, max: value })

export const VisualExpectationSchema = z.object({
  /** Unique label of the witness in this file, for example `oak_door_closed_block`. */
  witness: z.string().regex(/^[a-z0-9_.-]+$/),
  render: z.enum(RENDER_TYPES),
  id: GameIdSchema,
  variant: VariantKeySchema.nullable(),
  /** Camera of an entity portrait (wave 04); `default` when absent, the only one of the other render types. */
  camera: z.enum(CAMERA_PRESETS).default('default'),
  /** What the game shows that justifies these numbers. */
  why: z.string().min(1),
  /** Share of the image's pixels with alpha > 0. */
  contentCoverage: range(fraction).optional(),
  /** Width / height of the content box. */
  aspect: range(z.number().positive()).optional(),
  /** Mean alpha (0 to 1) of the pixels with alpha > 0. */
  meanAlphaOfContent: range(fraction).optional(),
  /** Dominant hue in degrees with its tolerance; null means no dominant hue (grey, black, white). */
  dominantHue: z
    .object({ degrees: z.number().min(0).lt(360), tolerance: z.number().min(0).max(180) })
    .nullable()
    .optional(),
  /** Witnesses (labels) whose image must differ from this one. */
  differsFrom: z.array(z.string().min(1)).optional(),
  /** Witnesses (labels) whose alpha mask must match this one. */
  sameSilhouetteAs: z.array(z.string().min(1)).optional(),
})
export type VisualExpectation = z.infer<typeof VisualExpectationSchema>

export const VisualExpectationsSchema = z
  .object({
    schema: z.literal(VISUAL_EXPECTATIONS_SCHEMA),
    /** Minecraft version the measures apply to. */
    version: z.string().min(1),
    /** Size and supersample the measures assume. */
    settings: z.object({ size: z.int().min(16), supersample: z.union([z.literal(1), z.literal(2), z.literal(4)]) }),
    witnesses: z.array(VisualExpectationSchema).min(1),
  })
  .meta({ title: 'MAS visual expectations', description: 'Measures the witness renders of one version must meet.' })
export type VisualExpectations = z.infer<typeof VisualExpectationsSchema>
