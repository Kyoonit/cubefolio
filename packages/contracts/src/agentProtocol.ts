// MAP, the protocol between the engine and the capture agent (docs/AGENT_PROTOCOL.md).
// The Java codec in agents/common mirrors this file; both must follow the same protocol fixtures and return the same verdict for every line.
import { z } from 'zod'

/** Protocol version spoken by this engine. */
export const PROTOCOL_VERSION = 1
/** Every protocol version this engine can decode. */
export const SUPPORTED_PROTOCOL_VERSIONS: readonly number[] = [PROTOCOL_VERSION]
/** Largest encoded message, in UTF-8 bytes, line feed excluded. */
export const MAX_LINE_BYTES = 1024 * 1024
/** Longest message identifier, in UTF-16 code units (same unit as Java's String.length()). */
export const MAX_MESSAGE_ID_LENGTH = 128
/** Deepest nesting of objects and arrays in a line; the top-level object is depth 1. */
export const MAX_NESTING_DEPTH = 64

const nonEmpty = z.string().min(1)
const count = z.int().min(0)

export const MessageIdSchema = z.string().min(1).max(MAX_MESSAGE_ID_LENGTH)

/** The envelope shared by every message. Unknown fields are ignored (stripped). */
export const EnvelopeSchema = z.object({
  v: z.int().min(1),
  type: nonEmpty,
  id: MessageIdSchema,
  re: MessageIdSchema.nullable(),
  body: z.looseObject({}),
})
export type Envelope = z.infer<typeof EnvelopeSchema>

export const GPU_BACKENDS = ['opengl', 'vulkan'] as const

export const HelloBodySchema = z.object({
  token: nonEmpty,
  protocol: z.array(z.int().min(1)).min(1),
  agent: z.object({ family: nonEmpty, version: nonEmpty, renderRevision: count }),
  game: z.object({ version: nonEmpty, loader: nonEmpty, javaVersion: nonEmpty }),
  gpu: z.object({ backend: z.enum(GPU_BACKENDS), vendor: z.string(), renderer: z.string() }),
  capabilities: z.object({
    inventory: z.boolean(),
    blockstate: z.boolean(),
    entity: z.boolean(),
    variants: z.boolean(),
    hiddenWindow: z.boolean(),
    directAlpha: z.boolean(),
    maxCanvas: z.int().min(1),
  }),
})

/** Ticks in a Minecraft day: frozenTime is in [0, DAY_TICKS). */
export const DAY_TICKS = 24000

export const WelcomeBodySchema = z.object({
  protocol: z.int().min(1),
  session: nonEmpty,
  settings: z.object({
    language: nonEmpty,
    frozenTime: z
      .int()
      .min(0)
      .max(DAY_TICKS - 1),
  }),
})

export const ReadyBodySchema = z.object({
  /** How many entries each registry of the running game holds. */
  registries: z.object({ items: count, blocks: count, entities: count }),
  /** Language codes the game offers, as the game writes them (en_us, or en_US before 1.11). */
  languages: z.array(nonEmpty).min(1),
  /** The studio world: its folder name, and whether this session created it. */
  studio: z.object({ world: nonEmpty, created: z.boolean() }),
})

export const AGENT_STATES = ['loading', 'idle', 'enumerating', 'rendering', 'stopping'] as const

export const HeartbeatBodySchema = z.object({
  state: z.enum(AGENT_STATES),
  job: nonEmpty.nullable(),
  memoryMb: count,
})

/** Error codes are snake_case identifiers; the list of known codes is in docs/AGENT_PROTOCOL.md. */
export const ErrorCodeSchema = z.string().regex(/^[a-z][a-z0-9_]*$/)

export const ErrorBodySchema = z.object({ code: ErrorCodeSchema, message: nonEmpty, fatal: z.boolean() })
export const AGENT_LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const
export const LogBodySchema = z.object({ level: z.enum(AGENT_LOG_LEVELS), message: nonEmpty })
export const ShutdownBodySchema = z.object({ reason: nonEmpty })
export const ByeBodySchema = z.object({ reason: nonEmpty })

// ---- Enumeration and rendering (wave 03; docs/AGENT_PROTOCOL.md, sections 4 and 5) ----

/** Kinds of elements the game lists. */
export const ENTRY_KINDS = ['item', 'block', 'entity'] as const
export type EntryKind = (typeof ENTRY_KINDS)[number]
/** Types of render (docs/RENDERING_GUIDE.md, section 2). */
export const RENDER_TYPES = ['inventory', 'blockstate', 'entity'] as const
export type RenderType = (typeof RENDER_TYPES)[number]

/** A namespaced identifier as the game writes it, for example `minecraft:potion`. */
export const GameIdSchema = z.string().regex(/^[a-z0-9_.-]+:[a-z0-9_./-]+$/)
/** Longest variant key, in characters. */
export const MAX_VARIANT_KEY_LENGTH = 64
/** A variant key (docs/ASSET_FORMAT.md, A.2), computed by agents/common (catalog.VariantKeys). */
export const VariantKeySchema = z
  .string()
  .regex(/^[a-z0-9_.-]+$/)
  .max(MAX_VARIANT_KEY_LENGTH)
/** Data the game gave for one element. Opaque: the engine sends it back unchanged, never builds it. */
export const TargetDataSchema = z.record(z.string(), z.unknown())

/** How many tropical fish variants an entity enumeration lists (docs/RENDERING_GUIDE.md, section 8). */
export const TROPICAL_FISH_MODES = ['named', 'all', 'none'] as const

/**
 * Optional entity variants of an enumeration (wave 04, section 6.2): baby variants, every tropical
 * fish pattern or only the named ones, villager levels. Absent or null in `enumerate`: the defaults.
 */
export const EntityVariantOptionsSchema = z.object({
  includeBabies: z.boolean(),
  tropicalFish: z.enum(TROPICAL_FISH_MODES),
  villagerLevels: z.boolean(),
})
export type EntityVariantOptions = z.infer<typeof EntityVariantOptionsSchema>

export const DEFAULT_ENTITY_VARIANT_OPTIONS: EntityVariantOptions = {
  includeBabies: false,
  tropicalFish: 'named',
  villagerLevels: false,
}

export const EnumerateBodySchema = z.object({
  kinds: z.array(z.enum(ENTRY_KINDS)).min(1),
  includeVariants: z.boolean(),
  /** Read only when kinds holds `entity`; absent or null: DEFAULT_ENTITY_VARIANT_OPTIONS. */
  entityVariants: EntityVariantOptionsSchema.nullable().optional(),
})

export const ENTRY_TRAITS = ['plant', 'damageable', 'wearable', 'operator'] as const
export const ENTITY_GROUPS = [
  'animal',
  'aquatic',
  'monster',
  'villager',
  'golem',
  'vehicle',
  'projectile',
  'decoration',
  'boss',
  'other',
] as const

const primitive = z.union([z.string(), z.number(), z.boolean()])

/**
 * The render hint `"opaqueSprite": true` of an inventory entry: the icon the game draws is fully
 * opaque given its flat sprite and the game's own slot state (D-189; in 1.3 to 1.5, blending off and an
 * alpha test that every texel of the sprite passes: lava, water, signs), so an icon without any
 * transparent pixel is right and the engine's `no_transparency` check does not apply to it (wave
 * U5B). Only `true` counts; block views and portraits are checked as always.
 */
export const OPAQUE_SPRITE_HINT = 'opaqueSprite'

export const InventoryEntrySchema = z.object({
  kind: z.enum(ENTRY_KINDS),
  id: GameIdSchema,
  variant: VariantKeySchema.nullable(),
  /** What distinguishes this variant from the other entries of the same id ({} when nothing). */
  variantProps: z.record(z.string(), primitive),
  isBlock: z.boolean(),
  /** Display names by language code; en_us is always present. */
  names: z.object({ en_us: nonEmpty }).catchall(nonEmpty),
  /** Tabs as the game names them; order is the rank in the game's full creative listing, null when absent. */
  creative: z.object({ in: z.boolean(), tabs: z.array(nonEmpty), order: count.nullable() }),
  maxStackSize: count,
  traits: z.array(z.enum(ENTRY_TRAITS)),
  legacy: z.object({ numericId: count, meta: count, unlocalizedName: nonEmpty }).nullable(),
  codeDriven: z.boolean(),
  renderHints: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
  data: TargetDataSchema,
  /** Entities only (wave 04); null for items and blocks. */
  entity: z.object({ group: z.enum(ENTITY_GROUPS), spawnable: z.boolean() }).nullable(),
})
export type InventoryEntry = z.infer<typeof InventoryEntrySchema>

/** Most entries in one `inventory` message; the agent also keeps each line under MAX_LINE_BYTES. */
export const INVENTORY_CHUNK_MAX_ENTRIES = 500

export const InventoryBodySchema = z.object({
  entries: z.array(InventoryEntrySchema).max(INVENTORY_CHUNK_MAX_ENTRIES),
  /** 0, 1, 2… in sending order. */
  chunk: count,
  lastChunk: z.boolean(),
})

export const MIN_CANVAS_SIZE = 16
export const MAX_CANVAS_SIZE = 2048
export const SUPERSAMPLE_FACTORS = [1, 2, 4] as const
export const GLINT_MODES = ['off', 'frozen'] as const
export const ALPHA_MODES = ['matte', 'direct'] as const
/**
 * Camera presets (docs/RENDERING_GUIDE.md, section 8). Entity portraits take all four: `default`
 * three-quarter view, `front`, `side`, `back`. Icons and block views take `default` only.
 */
export const CAMERA_PRESETS = ['default', 'front', 'side', 'back'] as const
export type CameraPreset = (typeof CAMERA_PRESETS)[number]
export const LIGHTING_PRESETS = ['default'] as const
/** Most jobs the engine sends without an answer (back-pressure). */
export const MAX_OUTSTANDING_JOBS = 16

export const JobIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9_.-]+$/)
  .max(64)
/**
 * A file inside the session folder: lower-case segments separated by `/`, none starting with a dot
 * or an `@` (so no `.` or `..`), ending in `.png`. `@` introduces the camera of a portrait
 * (`zombie@front.png`, docs/ASSET_FORMAT.md, A.2). The agent also refuses any path that resolves
 * outside.
 */
export const SessionFileSchema = z
  .string()
  .max(512)
  .regex(/^[a-z0-9_-][a-z0-9_.@-]*(\/[a-z0-9_-][a-z0-9_.@-]*)*\.png$/)

/**
 * A fixed scale for a framed render (wave 04, section 6.4, `entityScale: "shared"`), in final pixels
 * per block: the agent centres the content at this scale instead of fitting it, and answers
 * `clipped` if it does not fit. Absent or null in `render`: the content is fitted to the image.
 */
export const FixedScaleSchema = z.object({ pixelsPerBlock: z.number().positive() })

export const RenderTargetSchema = z.object({
  render: z.enum(RENDER_TYPES),
  id: GameIdSchema,
  variant: VariantKeySchema.nullable(),
  data: TargetDataSchema,
})

export const RenderBodySchema = z.object({
  job: JobIdSchema,
  target: RenderTargetSchema,
  canvas: z.object({
    size: z.int().min(MIN_CANVAS_SIZE).max(MAX_CANVAS_SIZE),
    supersample: z.union([z.literal(1), z.literal(2), z.literal(4)]),
    /** Margin around the content, in final pixels (block views and entities); at most a quarter of size. */
    padding: z
      .int()
      .min(0)
      .max(MAX_CANVAS_SIZE / 4),
  }),
  camera: z.enum(CAMERA_PRESETS),
  lighting: z.enum(LIGHTING_PRESETS),
  glint: z.enum(GLINT_MODES),
  tick: z.literal(0),
  staging: z.null(),
  alpha: z.enum(ALPHA_MODES),
  out: SessionFileSchema,
  /** blockstate and entity only; absent or null: fitted to the image (FixedScaleSchema). */
  scale: FixedScaleSchema.nullable().optional(),
})

export const ContentBoxSchema = z.object({ x: count, y: count, w: z.int().min(1), h: z.int().min(1) })
export const PixelHashSchema = z.string().regex(/^sha256:[0-9a-f]{64}$/)

/** Warnings the agents of this repository send; the schema accepts any snake_case code. */
export const RENDER_WARNINGS = ['touches_border', 'missing_texture', 'framing_retried'] as const

export const RenderedBodySchema = z.object({
  job: JobIdSchema,
  file: SessionFileSchema,
  width: z.int().min(1),
  height: z.int().min(1),
  contentBox: ContentBoxSchema,
  pixelHash: PixelHashSchema,
  /** Final pixels per block: size for inventory icons, the framing scale for block views. */
  scale: z.object({ pixelsPerBlock: z.number().positive() }),
  durationMs: count,
  warnings: z.array(ErrorCodeSchema),
})

export const RENDER_FAILURE_CODES = [
  'unknown_target',
  'unsupported',
  'empty_render',
  'clipped',
  'canvas_too_large',
  'game_error',
  'io_error',
  'invalid_job',
  'queue_full',
  'cancelled',
] as const
export type RenderFailureCode = (typeof RENDER_FAILURE_CODES)[number]

export const FailedBodySchema = z.object({
  job: JobIdSchema,
  code: z.enum(RENDER_FAILURE_CODES),
  message: nonEmpty,
  /** Stack trace or measure behind the failure, or null. */
  detail: z.string().nullable(),
})

/** all: every job not yet started (jobs is then empty); otherwise the listed jobs not yet started. */
export const CancelBodySchema = z.object({ all: z.boolean(), jobs: z.array(JobIdSchema) })

function messageOf<T extends string, B extends z.ZodObject>(type: T, body: B) {
  return EnvelopeSchema.extend({ type: z.literal(type), body })
}

export const HelloMessageSchema = messageOf('hello', HelloBodySchema)
export const WelcomeMessageSchema = messageOf('welcome', WelcomeBodySchema)
export const ReadyMessageSchema = messageOf('ready', ReadyBodySchema)
export const HeartbeatMessageSchema = messageOf('heartbeat', HeartbeatBodySchema)
export const LogMessageSchema = messageOf('log', LogBodySchema)
export const ErrorMessageSchema = messageOf('error', ErrorBodySchema)
export const ShutdownMessageSchema = messageOf('shutdown', ShutdownBodySchema)
export const ByeMessageSchema = messageOf('bye', ByeBodySchema)
export const EnumerateMessageSchema = messageOf('enumerate', EnumerateBodySchema)
export const InventoryMessageSchema = messageOf('inventory', InventoryBodySchema)
export const RenderMessageSchema = messageOf('render', RenderBodySchema)
export const RenderedMessageSchema = messageOf('rendered', RenderedBodySchema)
export const FailedMessageSchema = messageOf('failed', FailedBodySchema)
export const CancelMessageSchema = messageOf('cancel', CancelBodySchema)

export const ProtocolMessageSchema = z
  .discriminatedUnion('type', [
    HelloMessageSchema,
    WelcomeMessageSchema,
    ReadyMessageSchema,
    HeartbeatMessageSchema,
    LogMessageSchema,
    ErrorMessageSchema,
    ShutdownMessageSchema,
    ByeMessageSchema,
    EnumerateMessageSchema,
    InventoryMessageSchema,
    RenderMessageSchema,
    RenderedMessageSchema,
    FailedMessageSchema,
    CancelMessageSchema,
  ])
  .meta({ title: 'MAS agent protocol message', description: 'One line of the MAP protocol (docs/AGENT_PROTOCOL.md).' })

export type ProtocolMessage = z.infer<typeof ProtocolMessageSchema>
export type MessageType = ProtocolMessage['type']
export type MessageOf<T extends MessageType> = Extract<ProtocolMessage, { type: T }>

const MESSAGE_SCHEMAS: { readonly [T in MessageType]: z.ZodType<MessageOf<T>> } = {
  hello: HelloMessageSchema,
  welcome: WelcomeMessageSchema,
  ready: ReadyMessageSchema,
  heartbeat: HeartbeatMessageSchema,
  log: LogMessageSchema,
  error: ErrorMessageSchema,
  shutdown: ShutdownMessageSchema,
  bye: ByeMessageSchema,
  enumerate: EnumerateMessageSchema,
  inventory: InventoryMessageSchema,
  render: RenderMessageSchema,
  rendered: RenderedMessageSchema,
  failed: FailedMessageSchema,
  cancel: CancelMessageSchema,
}

/** Message types implemented so far, in the order of docs/AGENT_PROTOCOL.md. */
export const MESSAGE_TYPES = Object.keys(MESSAGE_SCHEMAS) as readonly MessageType[]

/** Who may send each message. */
export const MESSAGE_SENDERS: { readonly [T in MessageType]: 'agent' | 'engine' | 'both' } = {
  hello: 'agent',
  welcome: 'engine',
  ready: 'agent',
  heartbeat: 'agent',
  log: 'agent',
  error: 'both',
  shutdown: 'engine',
  bye: 'agent',
  enumerate: 'engine',
  inventory: 'agent',
  render: 'engine',
  rendered: 'agent',
  failed: 'agent',
  cancel: 'engine',
}

/**
 * Why a line was refused, checked in this order. The Java codec returns the same codes.
 * - malformed: too long, not strict JSON (RFC 8259, as JSON.parse reads it), nested too deep, or not
 *   a JSON object
 * - invalid_envelope: v, type, id, re or body missing or of the wrong type
 * - unsupported_version: v is not a supported protocol version
 * - unknown_type: type is not a message this side knows
 * - invalid_body: body does not match the schema of its type
 */
export const DECODE_ERROR_CODES = [
  'malformed',
  'invalid_envelope',
  'unsupported_version',
  'unknown_type',
  'invalid_body',
] as const
export type DecodeErrorCode = (typeof DECODE_ERROR_CODES)[number]

export type DecodeResult =
  | { readonly ok: true; readonly message: ProtocolMessage }
  | {
      readonly ok: false
      readonly code: DecodeErrorCode
      readonly detail: string
      /** Identifier of the refused message when it could be read, so that an error can answer it. */
      readonly id: string | null
    }

const encoder = new TextEncoder()

function utf8Length(text: string): number {
  return encoder.encode(text).length
}

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isMessageType(type: string): type is MessageType {
  return Object.hasOwn(MESSAGE_SCHEMAS, type)
}

/** Whether objects and arrays nest deeper than `limit`. Iterative: a line can hold 500 000 brackets. */
function nestsDeeperThan(value: unknown, limit: number): boolean {
  const pending: [unknown, number][] = [[value, 1]]
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const [node, depth] = next
    if (typeof node !== 'object' || node === null) continue
    if (depth > limit) return true
    for (const child of Object.values(node)) pending.push([child, depth + 1])
  }
  return false
}

/** Decodes one line (without its line feed). Never throws. */
export function decodeMessage(line: string): DecodeResult {
  const refuse = (code: DecodeErrorCode, detail: string, id: string | null = null): DecodeResult => ({
    ok: false,
    code,
    detail,
    id,
  })

  if (utf8Length(line) > MAX_LINE_BYTES) return refuse('malformed', `line longer than ${MAX_LINE_BYTES} bytes`)
  let raw: unknown
  try {
    raw = JSON.parse(line)
  } catch {
    return refuse('malformed', 'not valid JSON')
  }
  if (nestsDeeperThan(raw, MAX_NESTING_DEPTH)) return refuse('malformed', `nested deeper than ${MAX_NESTING_DEPTH}`)
  if (!isJsonObject(raw)) return refuse('malformed', 'a message must be a JSON object')

  const rawId = MessageIdSchema.safeParse(raw.id)
  const id = rawId.success ? rawId.data : null
  const envelope = EnvelopeSchema.safeParse(raw)
  if (!envelope.success) return refuse('invalid_envelope', z.prettifyError(envelope.error), id)

  const { v, type } = envelope.data
  if (!SUPPORTED_PROTOCOL_VERSIONS.includes(v)) return refuse('unsupported_version', `protocol version ${v}`, id)
  if (!isMessageType(type)) return refuse('unknown_type', `unknown message type "${type}"`, id)

  const message = MESSAGE_SCHEMAS[type].safeParse(raw)
  if (!message.success) return refuse('invalid_body', z.prettifyError(message.error), id)
  return { ok: true, message: message.data }
}

/** Encodes a message as one line (without its line feed). Throws if the message is invalid or too long. */
export function encodeMessage(message: ProtocolMessage): string {
  const valid = ProtocolMessageSchema.parse(message)
  if (!SUPPORTED_PROTOCOL_VERSIONS.includes(valid.v)) throw new RangeError(`unsupported protocol version ${valid.v}`)
  const line = JSON.stringify(valid)
  if (utf8Length(line) > MAX_LINE_BYTES) throw new RangeError(`message longer than ${MAX_LINE_BYTES} bytes`)
  return line
}
