// LIBRARY/index.json, the public index of a collection (docs/ASSET_FORMAT.md, part B), format
// mas.asset-index 1.x, published as the JSON schema asset-index-v1. Consumers read only this file and
// the images it names (part D).
import { z } from 'zod'
import {
  CAMERA_PRESETS,
  type CameraPreset,
  ContentBoxSchema,
  ENTITY_GROUPS,
  type EntryKind,
  GameIdSchema,
  GLINT_MODES,
  MAX_CANVAS_SIZE,
  MAX_VARIANT_KEY_LENGTH,
  MIN_CANVAS_SIZE,
  PixelHashSchema,
  RENDER_TYPES,
  type RenderType,
  VariantKeySchema,
} from './agentProtocol.ts'
import {
  ASSET_FORMAT_VERSION,
  checkFormatHeader,
  FILE_FORMATS,
  formatVersionSchema,
  GeneratorSchema,
  IsoDateSchema,
  MinecraftVersionSchema,
  parseFormatVersion,
  Sha256Schema,
} from './assetFormat.ts'
import { targetKey } from './assetNaming.ts'
import { AssetSourceIdSchema, AssetSourcesSchema } from './assetSources.ts'
import { AssetPathSchema } from './collectionLayout.ts'
import { COLLECTION_KINDS, CollectionIdSchema } from './library.ts'

const nonEmpty = z.string().min(1)
const count = z.int().min(0)
const primitive = z.union([z.string(), z.number(), z.boolean()])

/** Nature of an element (B.2): an item of a block is a `block`. */
export const ASSET_TYPES = ['block', 'item', 'entity'] as const
export type AssetType = (typeof ASSET_TYPES)[number]

/** Categories in the order of their rules (A.3): the first rule that applies wins. */
export const ASSET_CATEGORIES = [
  'entities',
  'blockstates',
  'special',
  'redstone',
  'plants',
  'equipment',
  'blocks',
  'items',
  'other',
] as const
export type AssetCategory = (typeof ASSET_CATEGORIES)[number]

/** `removed`: the element no longer exists in the collection's version; its image is kept. */
export const ASSET_STATUSES = ['active', 'removed'] as const
export type AssetStatus = (typeof ASSET_STATUSES)[number]

/** Type of an element from its enumeration entry: entity, block (an item of a block included), item. */
export function assetTypeOf(kind: EntryKind, isBlock: boolean): AssetType {
  if (kind === 'entity') return 'entity'
  return kind === 'block' || isBlock ? 'block' : 'item'
}

// Keys: `<render>/<id>[#<variant>][@<camera>]`, the camera only for an entity portrait and only
// when it is not `default` (B.2). Stable from one revision to the next.

export const MAX_ASSET_KEY_LENGTH = 256
const ID = '[a-z0-9_.-]+:[a-z0-9_./-]+'
const VARIANT = `[a-z0-9_.-]{1,${MAX_VARIANT_KEY_LENGTH}}`
const CAMERAS = CAMERA_PRESETS.filter((camera) => camera !== 'default').join('|')
const OTHER_RENDERS = RENDER_TYPES.filter((render) => render !== 'entity').join('|')
const ASSET_KEY = new RegExp(
  `^(?:(${OTHER_RENDERS})/(${ID})(?:#(${VARIANT}))?|(entity)/(${ID})(?:#(${VARIANT}))?(?:@(${CAMERAS}))?)$`,
)
const TARGET_KEY = new RegExp(`^(${RENDER_TYPES.join('|')}):(${ID})#([a-z0-9_.-]*)(?:@(${CAMERAS}))?$`)

export const AssetKeySchema = z.string().max(MAX_ASSET_KEY_LENGTH).regex(ASSET_KEY, {
  message: 'not an asset key: <render>/<id>[#<variant>][@<camera>], the camera for entities only',
})

export interface AssetKeyParts {
  readonly render: RenderType
  readonly id: string
  readonly variant: string | null
  readonly camera: CameraPreset
}

/** True for a well-formed asset key. */
export function isAssetKey(key: string): boolean {
  return key.length <= MAX_ASSET_KEY_LENGTH && ASSET_KEY.test(key)
}

/** `inventory/minecraft:potion#swiftness`, `entity/minecraft:sheep#red@side`; RangeError if impossible. */
export function assetKey(
  render: RenderType,
  id: string,
  variant: string | null,
  camera: CameraPreset = 'default',
): string {
  const key = `${render}/${id}${variant === null ? '' : `#${variant}`}${camera === 'default' ? '' : `@${camera}`}`
  if (!isAssetKey(key)) {
    throw new RangeError(`no asset key for ${JSON.stringify({ render, id, variant, camera })}`)
  }
  return key
}

/** The parts of an asset key; RangeError for a malformed key. */
export function parseAssetKey(key: string): AssetKeyParts {
  const match = key.length <= MAX_ASSET_KEY_LENGTH ? ASSET_KEY.exec(key) : null
  if (match === null) throw new RangeError(`not an asset key: ${JSON.stringify(key)}`)
  if (match[1] !== undefined) {
    return { render: match[1] as RenderType, id: match[2] ?? '', variant: match[3] ?? null, camera: 'default' }
  }
  return {
    render: 'entity',
    id: match[5] ?? '',
    variant: match[6] ?? null,
    camera: (match[7] ?? 'default') as CameraPreset,
  }
}

/** Library key of a session key: `inventory:minecraft:stone#` → `inventory/minecraft:stone`. */
export function assetKeyFromTargetKey(sessionKey: string): string {
  const match = TARGET_KEY.exec(sessionKey)
  if (match === null) throw new RangeError(`not a session target key: ${JSON.stringify(sessionKey)}`)
  const variant = match[3] === undefined || match[3] === '' ? null : match[3]
  return assetKey(match[1] as RenderType, match[2] ?? '', variant, (match[4] ?? 'default') as CameraPreset)
}

/** Session key of a library key (assetNaming.ts, `targetKey`). */
export function targetKeyFromAssetKey(key: string): string {
  const parts = parseAssetKey(key)
  return targetKey(parts.render, parts.id, parts.variant, parts.camera)
}

// One element (B.2).

export const AssetCreativeSchema = z.object({
  in: z.boolean(),
  /** The game's creative tabs, in the game's order. */
  tabs: z.array(nonEmpty),
  /** Rank in the game's full creative listing; null when absent from it. */
  order: count.nullable(),
})

export const AssetLegacySchema = z.object({ numericId: count, meta: count, unlocalizedName: nonEmpty })

export const AssetEntitySchema = z.object({
  group: z.enum(ENTITY_GROUPS),
  spawnable: z.boolean(),
  camera: z.enum(CAMERA_PRESETS),
  /** Final pixels per block of the portrait. */
  pixelsPerBlock: z.number().positive(),
})

const AssetRecordObject = z.object({
  key: AssetKeySchema,
  id: GameIdSchema,
  type: z.enum(ASSET_TYPES),
  render: z.enum(RENDER_TYPES),
  category: z.enum(ASSET_CATEGORIES),
  variant: VariantKeySchema.nullable(),
  variantProps: z.record(z.string(), primitive).nullable(),
  /** The game's English name (en_us). */
  name: nonEmpty,
  /** Names by language of the profile; always holds en_us. */
  names: z.object({ en_us: nonEmpty }).catchall(nonEmpty),
  /** Relative to LIBRARY/, with `/`. */
  path: AssetPathSchema,
  width: z.int().min(1),
  height: z.int().min(1),
  contentBox: ContentBoxSchema,
  transparent: z.boolean(),
  /** SHA-256 of the PNG file. */
  sha256: Sha256Schema,
  /** SHA-256 of the decoded pixels (docs/AGENT_PROTOCOL.md, message `rendered`). */
  pixelHash: PixelHashSchema,
  /** null for entities and block views. */
  creative: AssetCreativeSchema.nullable(),
  /** null outside inventory icons. */
  maxStackSize: count.nullable(),
  status: z.enum(ASSET_STATUSES),
  /** Version of Minecraft that produced this file. */
  renderedWith: MinecraftVersionSchema,
  /** Last version for which the image was checked up to date. */
  verifiedWith: MinecraftVersionSchema,
  addedIn: MinecraftVersionSchema.nullable(),
  updatedIn: MinecraftVersionSchema.nullable(),
  /** Non-null exactly when status is `removed`. */
  removedIn: MinecraftVersionSchema.nullable(),
  /** Before 1.13. */
  legacy: AssetLegacySchema.nullable(),
  entity: AssetEntitySchema.nullable(),
  /**
   * 1.1 (D-211), with `sources` only: the id of the source whose file wins among the files the image
   * depends on (the resource graph); null when the graph names no file for it (entity portraits,
   * what the game draws by code alone), which may still be drawn from a pack's files.
   */
  source: AssetSourceIdSchema.nullable().optional(),
})
type AssetRecordShape = z.infer<typeof AssetRecordObject>

/** Rules between the fields of one element; each broken rule is one message. */
export function assetRecordProblems(record: AssetRecordShape): string[] {
  const problems: string[] = []
  const camera = record.entity?.camera ?? 'default'
  const expected = `${record.render}/${record.id}${record.variant === null ? '' : `#${record.variant}`}${camera === 'default' ? '' : `@${camera}`}`
  if (record.key !== expected)
    problems.push(`key ${record.key} does not match render, id, variant and camera (${expected})`)
  if ((record.render === 'entity') !== (record.type === 'entity')) problems.push('type entity goes with render entity')
  if ((record.render === 'entity') !== (record.entity !== null))
    problems.push('entity is set for entity portraits only')
  if (record.render === 'blockstate' && record.type !== 'block') problems.push('a block view is of type block')
  if ((record.render === 'inventory') !== (record.creative !== null))
    problems.push('creative is set for inventory icons only')
  if ((record.render === 'inventory') !== (record.maxStackSize !== null)) {
    problems.push('maxStackSize is set for inventory icons only')
  }
  if ((record.variant === null) !== (record.variantProps === null))
    problems.push('variant and variantProps are null together')
  if (record.names.en_us !== record.name) problems.push('name is names.en_us')
  if ((record.status === 'removed') !== (record.removedIn !== null))
    problems.push('removedIn is set exactly when status is removed')
  const box = record.contentBox
  if (box.x + box.w > record.width || box.y + box.h > record.height) problems.push('contentBox goes outside the image')
  return problems
}

export const AssetRecordSchema = AssetRecordObject.superRefine((record, ctx) => {
  for (const message of assetRecordProblems(record)) ctx.addIssue({ code: 'custom', message })
})
export type AssetRecord = z.infer<typeof AssetRecordSchema>

/** Fields of a record that describe its image file. */
export const ASSET_IMAGE_FIELDS = ['width', 'height', 'contentBox', 'transparent', 'sha256', 'pixelHash'] as const
/** Fields of a record that follow its versions. */
export const ASSET_VERSION_FIELDS = [
  'status',
  'renderedWith',
  'verifiedWith',
  'addedIn',
  'updatedIn',
  'removedIn',
] as const
export type AssetImageFacts = Pick<AssetRecord, (typeof ASSET_IMAGE_FIELDS)[number]>
export type AssetVersionFields = Pick<AssetRecord, (typeof ASSET_VERSION_FIELDS)[number]>
/**
 * What the enumeration and the collection say of an element before it is rendered: a record
 * without its image, its versions and its entity block (whose pixelsPerBlock comes from the render).
 */
export type AssetMeta = Omit<
  AssetRecord,
  (typeof ASSET_IMAGE_FIELDS)[number] | (typeof ASSET_VERSION_FIELDS)[number] | 'entity'
>

/** Keys listed twice, and paths shared regardless of case: both forbidden in an index. */
export function findIndexDuplicates(assets: readonly Pick<AssetRecord, 'key' | 'path'>[]): {
  readonly keys: string[]
  readonly paths: string[]
} {
  const keys = new Set<string>()
  const paths = new Set<string>()
  const duplicateKeys = new Set<string>()
  const duplicatePaths = new Set<string>()
  for (const asset of assets) {
    const path = asset.path.toLowerCase()
    if (keys.has(asset.key)) duplicateKeys.add(asset.key)
    if (paths.has(path)) duplicatePaths.add(path)
    keys.add(asset.key)
    paths.add(path)
  }
  return { keys: [...duplicateKeys].sort(), paths: [...duplicatePaths].sort() }
}

// The index (B.1).

/**
 * `source` of each element against `sources` (D-211): with `sources`, every element has a `source`
 * (an id of the list, or null); without, none has one. At most the first 20 problems are given.
 */
export function indexSourceProblems(index: {
  readonly sources?: readonly { readonly id: string }[] | undefined
  readonly assets: readonly { readonly key: string; readonly source?: string | null | undefined }[]
}): string[] {
  const problems: string[] = []
  const ids = index.sources === undefined ? null : new Set(index.sources.map((source) => source.id))
  for (const asset of index.assets) {
    if (problems.length >= 20) break
    if (ids === null) {
      if (asset.source !== undefined) problems.push(`${asset.key} has a source, the index lists no sources`)
    } else if (asset.source === undefined) {
      problems.push(`${asset.key} has no source, the index lists sources`)
    } else if (asset.source !== null && !ids.has(asset.source)) {
      problems.push(`${asset.key}: source ${asset.source} is not listed in sources`)
    }
  }
  return problems
}

/** The `formatVersion` an index is written with: 1.1 with `sources`, 1.0 otherwise (D-211). */
export function assetIndexFormatVersion(index: { readonly sources?: unknown }): '1.0' | '1.1' {
  return index.sources === undefined ? '1.0' : '1.1'
}

export const AssetIndexCollectionSchema = z.object({
  id: CollectionIdSchema,
  name: nonEmpty,
  kind: z.enum(COLLECTION_KINDS),
  minecraftVersion: MinecraftVersionSchema,
  revision: count,
})

export const AssetIndexRenderSchema = z.object({
  size: z.int().min(MIN_CANVAS_SIZE).max(MAX_CANVAS_SIZE),
  supersample: z.union([z.literal(1), z.literal(2), z.literal(4)]),
  background: z.literal('transparent'),
  glint: z.enum(GLINT_MODES),
})

/** Counted over every element of `assets`, removed ones included. */
export const AssetIndexCountsSchema = z.object({
  total: count,
  byType: z.partialRecord(z.enum(ASSET_TYPES), count),
  byCategory: z.partialRecord(z.enum(ASSET_CATEGORIES), count),
})
export type AssetIndexCounts = z.infer<typeof AssetIndexCountsSchema>

export const AssetIndexSchema = z
  .object({
    format: z.literal(FILE_FORMATS.assetIndex.format),
    formatVersion: formatVersionSchema(1),
    generator: GeneratorSchema,
    generatedAt: IsoDateSchema,
    collection: AssetIndexCollectionSchema,
    render: AssetIndexRenderSchema,
    /**
     * 1.1 (D-211): the sources the images are drawn from, highest priority first, the game last;
     * absent when the collection renders with the game's resources alone (then the index is 1.0).
     */
    sources: AssetSourcesSchema.optional(),
    counts: AssetIndexCountsSchema,
    /** Ordered by compareAssets. */
    assets: z.array(AssetRecordSchema),
  })
  .superRefine((index, ctx) => {
    const duplicates = findIndexDuplicates(index.assets)
    for (const key of duplicates.keys)
      ctx.addIssue({ code: 'custom', message: `key listed twice: ${key}`, path: ['assets'] })
    for (const path of duplicates.paths) {
      ctx.addIssue({ code: 'custom', message: `path shared by two elements: ${path}`, path: ['assets'] })
    }
    for (const message of indexSourceProblems(index)) ctx.addIssue({ code: 'custom', message, path: ['assets'] })
  })
  .meta({
    title: 'MAS asset index',
    description:
      'LIBRARY/index.json of a Minecraft Asset Studio collection (mas.asset-index 1.x, docs/ASSET_FORMAT.md, part B).',
  })
export type AssetIndex = z.infer<typeof AssetIndexSchema>

// Order, counts and canonical text.

const RENDER_RANK: ReadonlyMap<string, number> = new Map(RENDER_TYPES.map((render, rank) => [render, rank]))

export type AssetOrderFields = Pick<AssetRecord, 'key' | 'render'> & {
  readonly creative: { readonly order: number | null } | null
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/**
 * Order of `assets` (B.2): by render in the order inventory, blockstate, entity; then by creative
 * order, elements without one after those that have one; then by key, compared by UTF-16 code units
 * (never by locale).
 */
export function compareAssets(a: AssetOrderFields, b: AssetOrderFields): number {
  const byRender = (RENDER_RANK.get(a.render) ?? 0) - (RENDER_RANK.get(b.render) ?? 0)
  if (byRender !== 0) return byRender
  const orderA = a.creative?.order ?? null
  const orderB = b.creative?.order ?? null
  if (orderA !== null && orderB === null) return -1
  if (orderA === null && orderB !== null) return 1
  if (orderA !== null && orderB !== null && orderA !== orderB) return orderA - orderB
  return compareText(a.key, b.key)
}

/** Counts of an index: every type and every category, zeros included, in the order of their lists. */
export function computeIndexCounts(assets: readonly Pick<AssetRecord, 'type' | 'category'>[]): AssetIndexCounts {
  const byType = Object.fromEntries(ASSET_TYPES.map((type) => [type, 0])) as Record<AssetType, number>
  const byCategory = Object.fromEntries(ASSET_CATEGORIES.map((category) => [category, 0])) as Record<
    AssetCategory,
    number
  >
  for (const asset of assets) {
    byType[asset.type] += 1
    byCategory[asset.category] += 1
  }
  return { total: assets.length, byType, byCategory }
}

function sortedRecord<T>(record: Readonly<Record<string, T>>, first: readonly string[] = []): Record<string, T> {
  const keys = Object.keys(record)
  const head = first.filter((key) => keys.includes(key))
  const tail = keys.filter((key) => !first.includes(key)).sort(compareText)
  return Object.fromEntries([...head, ...tail].map((key) => [key, record[key] as T]))
}

/**
 * The index in canonical form: validated, fields in schema order (unknown fields dropped), assets
 * sorted by compareAssets, names with en_us first then by code, variant dimensions by name, counts
 * in the order of ASSET_TYPES and ASSET_CATEGORIES. Throws a ZodError for an invalid index.
 */
export function canonicalAssetIndex(index: unknown): AssetIndex {
  const parsed = AssetIndexSchema.parse(index)
  const assets = parsed.assets
    .map((asset) => ({
      ...asset,
      variantProps: asset.variantProps === null ? null : sortedRecord(asset.variantProps),
      names: sortedRecord(asset.names, ['en_us']) as AssetRecord['names'],
    }))
    .sort(compareAssets)
  const counts: AssetIndexCounts = {
    total: parsed.counts.total,
    byType: sortedRecord(parsed.counts.byType, ASSET_TYPES),
    byCategory: sortedRecord(parsed.counts.byCategory, ASSET_CATEGORIES),
  }
  return { ...parsed, counts, assets }
}

/**
 * The bytes of index.json: canonical form, two-space indentation, final line feed. The same content
 * always gives the same text, whatever the order of the input.
 */
export function stringifyAssetIndex(index: unknown): string {
  return `${JSON.stringify(canonicalAssetIndex(index), null, 2)}\n`
}

const KNOWN_MINOR = parseFormatVersion(ASSET_FORMAT_VERSION)?.minor ?? 0
const CATEGORY_SET: ReadonlySet<string> = new Set(ASSET_CATEGORIES)
const GROUP_SET: ReadonlySet<string> = new Set(ENTITY_GROUPS)

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** B.3: in a newer minor, an unknown category or entity group is read as `other`. */
function normalizeNewerMinor(index: Record<string, unknown>): Record<string, unknown> {
  const assets = Array.isArray(index.assets)
    ? index.assets.map((asset: unknown) => {
        if (!isObject(asset)) return asset
        const copy: Record<string, unknown> = { ...asset }
        if (typeof copy.category === 'string' && !CATEGORY_SET.has(copy.category)) copy.category = 'other'
        if (isObject(copy.entity) && typeof copy.entity.group === 'string' && !GROUP_SET.has(copy.entity.group)) {
          copy.entity = { ...copy.entity, group: 'other' }
        }
        return copy
      })
    : index.assets
  let counts = index.counts
  if (isObject(counts) && isObject(counts.byCategory)) {
    const byCategory: Record<string, unknown> = {}
    for (const [category, value] of Object.entries(counts.byCategory)) {
      const target = CATEGORY_SET.has(category) ? category : 'other'
      const previous = byCategory[target]
      byCategory[target] =
        typeof previous === 'number' && typeof value === 'number'
          ? previous + value
          : previous === undefined
            ? value
            : NaN
    }
    counts = { ...counts, byCategory }
  }
  return { ...index, counts, assets }
}

/**
 * Reads an index (B.3, D.2): any 1.x is accepted, unknown fields are ignored, and in a newer minor an
 * unknown category or entity group becomes `other`. Another major, or another format, throws a
 * FormatVersionError with a clear message; an invalid 1.x throws a ZodError.
 */
export function parseAssetIndex(value: unknown): AssetIndex {
  const version = checkFormatHeader(value, 'assetIndex')
  const input = version.minor > KNOWN_MINOR && isObject(value) ? normalizeNewerMinor(value) : value
  return AssetIndexSchema.parse(input)
}

/** parseAssetIndex on the text of index.json (a UTF-8 byte order mark is accepted). */
export function parseAssetIndexJson(text: string): AssetIndex {
  let value: unknown
  try {
    value = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)
  } catch (error) {
    throw new SyntaxError(`index.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    })
  }
  return parseAssetIndex(value)
}
