// The public index of a collection, LIBRARY/index.json (docs/ASSET_FORMAT.md, part B): the facts of
// an image file, the record of one element, and the whole index in canonical order, the same
// content always giving the same bytes (stringifyAssetIndex). Building is pure; the read functions
// only read. Writing the index is the transaction's job (transaction.ts).
//
// Wave U6A (D-211): an index whose images were drawn with resource packs lists its `sources` and
// names the `source` of each element (format 1.1); an index of the game alone stays 1.0, byte for
// byte, without either field.
//
// library/ may not import imaging/ (docs/ARCHITECTURE.md, 3.2): the PNG decoder and the pixel hash
// are passed in (PngDecoder), and the caller (workflows/) gives imaging's decodePng and pixelHash.
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import {
  ASSET_INDEX_PATH,
  type AssetImageFacts,
  type AssetIndex,
  type AssetMeta,
  type AssetRecord,
  AssetRecordSchema,
  type AssetSource,
  type AssetVersionFields,
  assetIndexFormatVersion,
  assetKey,
  assetTypeOf,
  type CameraPreset,
  type CollectionManifest,
  canonicalAssetIndex,
  compareAssets,
  computeIndexCounts,
  FILE_FORMATS,
  GAME_SOURCE_ID,
  type Generator,
  type InventoryEntry,
  parseAssetIndexJson,
  type RenderType,
  type AssetCategory,
} from '@mas/contracts'
import { safeJoin } from '../platform/safePath.ts'

/** RGBA, 8 bits per channel, straight alpha, row-major, top row first (imaging's RgbaImage). */
export interface DecodedImage {
  readonly width: number
  readonly height: number
  readonly data: Uint8Array
}

/** What library needs of imaging/: give `{ decode: decodePng, pixelHash }`. */
export interface PngDecoder {
  /** Decodes a PNG file; throws for a file it cannot read. */
  decode(bytes: Uint8Array): DecodedImage
  /** "sha256:" and the hash of the decoded pixels (docs/AGENT_PROTOCOL.md, message `rendered`). */
  pixelHash(image: DecodedImage): string
}

/** An image that cannot be an element of an index (no visible pixel). */
export class ImageFactsError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ImageFactsError'
  }
}

/** SHA-256 of bytes, 64 lower-case hexadecimal digits. */
export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/**
 * One pass over the pixels: the smallest rectangle holding every pixel with alpha > 0 (null when
 * there is none), and whether any pixel is not opaque (alpha < 255).
 */
export function measureImage(image: DecodedImage): {
  readonly contentBox: AssetImageFacts['contentBox'] | null
  readonly transparent: boolean
} {
  const { width, height, data } = image
  if (data.length !== width * height * 4) {
    throw new RangeError(`an RGBA image of ${width}×${height} needs ${width * height * 4} bytes, not ${data.length}`)
  }
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1
  let transparent = false
  for (let y = 0; y < height; y++) {
    let row = y * width * 4 + 3
    for (let x = 0; x < width; x++, row += 4) {
      const alpha = data[row] as number
      if (alpha < 255) transparent = true
      if (alpha > 0) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  const contentBox = maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 }
  return { contentBox, transparent }
}

/**
 * The image fields of a record (B.2) from the bytes of its PNG file: dimensions, content box,
 * transparency, SHA-256 of the file and hash of the pixels. Throws what the decoder throws for an
 * unreadable file, and an ImageFactsError for an image without any visible pixel.
 */
export function imageFacts(pngBytes: Uint8Array, decoder: PngDecoder): AssetImageFacts {
  const image = decoder.decode(pngBytes)
  const { contentBox, transparent } = measureImage(image)
  if (contentBox === null) throw new ImageFactsError(`the image (${image.width}×${image.height}) has no visible pixel`)
  return {
    width: image.width,
    height: image.height,
    contentBox,
    transparent,
    sha256: sha256Hex(pngBytes),
    pixelHash: decoder.pixelHash(image),
  }
}

/** The job that produced an image: its render, its element and its camera. */
export interface AssetJob {
  readonly render: RenderType
  readonly id: string
  readonly variant: string | null
  /** `default` when absent. */
  readonly camera?: CameraPreset
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function sortedNames(names: InventoryEntry['names'], languages: readonly string[], key: string): AssetRecord['names'] {
  const wanted = [...new Set(languages.filter((language) => language !== 'en_us'))].sort(compareText)
  const result: Record<string, string> = { en_us: names.en_us }
  for (const language of wanted) {
    const name = names[language]
    if (name === undefined) {
      throw new RangeError(
        `${key}: the enumeration gave no ${language} name (was it asked for the profile's languages?)`,
      )
    }
    result[language] = name
  }
  return result as AssetRecord['names']
}

/**
 * What the enumeration and the collection say of an element (AssetMeta): its key, type, render,
 * category, variant and dimensions (sorted by name), English name and the names of the profile's
 * languages (en_us first, then by code), path, creative data and stack size for an inventory icon
 * (null otherwise), and the data of versions before 1.13. Throws a RangeError when the job is not of
 * this entry or a language of the profile has no name.
 */
export function assetMetaFor(
  entry: InventoryEntry,
  job: AssetJob,
  category: AssetCategory,
  path: string,
  languages: readonly string[],
): AssetMeta {
  if (job.id !== entry.id || job.variant !== entry.variant) {
    throw new RangeError(
      `the job ${job.render}/${job.id}#${job.variant ?? ''} is not of the entry ${entry.id}#${entry.variant ?? ''}`,
    )
  }
  const camera = job.camera ?? 'default'
  const key = assetKey(job.render, job.id, job.variant, camera)
  const inventory = job.render === 'inventory'
  const variantProps =
    job.variant === null
      ? null
      : Object.fromEntries(
          Object.keys(entry.variantProps)
            .sort(compareText)
            .map((name) => [name, entry.variantProps[name]]),
        )
  return {
    key,
    id: job.id,
    type: assetTypeOf(entry.kind, entry.isBlock),
    render: job.render,
    category,
    variant: job.variant,
    variantProps: variantProps as AssetMeta['variantProps'],
    name: entry.names.en_us,
    names: sortedNames(entry.names, languages, key),
    path,
    creative: inventory ? { in: entry.creative.in, tabs: [...entry.creative.tabs], order: entry.creative.order } : null,
    maxStackSize: inventory ? entry.maxStackSize : null,
    legacy: entry.legacy === null ? null : { ...entry.legacy },
  }
}

/** The `entity` block of a portrait (B.2); null for an entry that is not an entity. */
export function assetEntityFor(
  entry: Pick<InventoryEntry, 'entity'>,
  camera: CameraPreset,
  pixelsPerBlock: number,
): AssetRecord['entity'] {
  if (entry.entity === null) return null
  return { group: entry.entity.group, spawnable: entry.entity.spawnable, camera, pixelsPerBlock }
}

/**
 * One element of the index (B.2), fields in the order of the document. Throws a RangeError that
 * names the key and every problem when the parts do not make a valid record (assetRecordProblems
 * included).
 */
export function buildAssetRecord(
  meta: AssetMeta,
  image: AssetImageFacts,
  versions: AssetVersionFields,
  entity: AssetRecord['entity'],
): AssetRecord {
  const record = {
    key: meta.key,
    id: meta.id,
    type: meta.type,
    render: meta.render,
    category: meta.category,
    variant: meta.variant,
    variantProps: meta.variantProps,
    name: meta.name,
    names: meta.names,
    path: meta.path,
    width: image.width,
    height: image.height,
    contentBox: image.contentBox,
    transparent: image.transparent,
    sha256: image.sha256,
    pixelHash: image.pixelHash,
    creative: meta.creative,
    maxStackSize: meta.maxStackSize,
    status: versions.status,
    renderedWith: versions.renderedWith,
    verifiedWith: versions.verifiedWith,
    addedIn: versions.addedIn,
    updatedIn: versions.updatedIn,
    removedIn: versions.removedIn,
    legacy: meta.legacy,
    entity,
  }
  const parsed = AssetRecordSchema.safeParse(record)
  if (!parsed.success) {
    const problems = parsed.error.issues.map((issue) =>
      issue.path.length === 0 ? issue.message : `${issue.path.map(String).join('.')}: ${issue.message}`,
    )
    throw new RangeError(`invalid index record ${meta.key}: ${problems.join('; ')}`)
  }
  return parsed.data
}

export interface AssetIndexInput {
  readonly collection: Pick<CollectionManifest, 'id' | 'name' | 'kind' | 'minecraftVersion' | 'revision'>
  readonly generator: Generator
  /** A Date is written in UTC to the second (`2026-12-01T10:42:07Z`). */
  readonly generatedAt: Date | string
  /** The render settings of the profile that the index records. */
  readonly render: Pick<CollectionManifest['profile']['render'], 'size' | 'supersample' | 'glint'>
  /**
   * 1.1 (D-211): the sources of the images, highest priority first, the game last (indexSources);
   * every record then names its `source`. Absent for the game alone: the index is 1.0 and no record
   * may have a `source`.
   */
  readonly sources?: readonly AssetSource[] | undefined
  readonly assets: readonly AssetRecord[]
}

/** `2026-12-01T10:42:07Z`: a date in UTC to the second. */
export function isoSecond(at: Date): string {
  if (Number.isNaN(at.getTime())) throw new RangeError('invalid date')
  return at.toISOString().replace(/\.\d{3}Z$/, 'Z')
}

/**
 * The index of a collection (B.1) in canonical form: assets sorted by compareAssets, counts of every
 * type and category (computeIndexCounts), names and variant dimensions sorted. The same content,
 * given in any order, gives the same bytes with stringifyAssetIndex (the date apart). `formatVersion`
 * is 1.1 with `sources`, 1.0 without (assetIndexFormatVersion, D-211): FILE_FORMATS.assetIndex is
 * the latest version, not the one every index is written with. Throws a ZodError for an invalid
 * index: a key listed twice, a path shared regardless of case, a `source` without `sources` or the
 * other way round (indexSourceProblems).
 */
export function buildAssetIndex(input: AssetIndexInput): AssetIndex {
  const { collection, render } = input
  const assets = [...input.assets].sort(compareAssets)
  const sources = input.sources === undefined ? undefined : input.sources.map((source) => ({ ...source }))
  return canonicalAssetIndex({
    format: FILE_FORMATS.assetIndex.format,
    formatVersion: assetIndexFormatVersion({ sources }),
    generator: { name: input.generator.name, version: input.generator.version },
    generatedAt: typeof input.generatedAt === 'string' ? input.generatedAt : isoSecond(input.generatedAt),
    collection: {
      id: collection.id,
      name: collection.name,
      kind: collection.kind,
      minecraftVersion: collection.minecraftVersion,
      revision: collection.revision,
    },
    render: { size: render.size, supersample: render.supersample, background: 'transparent', glint: render.glint },
    ...(sources === undefined ? {} : { sources }),
    counts: computeIndexCounts(assets),
    assets,
  })
}

/**
 * The `source` of an image (D-211): for each file it depends on, the source whose file wins (the
 * first of the graph's `providers`, the game when no pack holds the file); of those, the one of
 * highest priority in `sources`. Null when the graph names no file for it (entity portraits, what
 * the game draws by code alone), even though a pack may change it.
 */
export function recordSource(
  deps: readonly string[],
  providers: Readonly<Record<string, readonly string[]>>,
  sources: readonly Pick<AssetSource, 'id'>[],
): string | null {
  const rank = new Map(sources.map((source, position) => [source.id, position]))
  let best: string | null = null
  let bestRank = Number.POSITIVE_INFINITY
  for (const dep of deps) {
    const winner = (Object.hasOwn(providers, dep) ? providers[dep]?.[0] : undefined) ?? GAME_SOURCE_ID
    const position = rank.get(winner) ?? Number.POSITIVE_INFINITY
    if (best === null || position < bestRank) {
      best = winner
      bestRank = position
    }
  }
  return best
}

/**
 * The `sources` of an index (D-211): those of the environment the images were just drawn with (the
 * resource graph's, the game last), then every other source that an element of the index still
 * names, in the order of the previous index (a pack dropped from the collection whose image was kept,
 * a render that failed for instance), the game last: named `Minecraft <version>` when the environment
 * is the game alone. Undefined when no source but the game is left: the index is then 1.0, and its
 * elements carry no `source`.
 */
export function indexSources(input: {
  /** The sources of the environment (the staged resource graph's), or undefined for the game alone. */
  readonly environment: readonly AssetSource[] | undefined
  /** The sources of the previous index, or undefined. */
  readonly previous: readonly AssetSource[] | undefined
  /** The `source` of every element of the new index. */
  readonly named: Iterable<string | null | undefined>
  /** The collection's version once integrated. */
  readonly version: string
}): AssetSource[] | undefined {
  const isGame = (source: AssetSource) => source.id === GAME_SOURCE_ID
  const current = (input.environment ?? []).filter((source) => !isGame(source))
  const listed = new Set(current.map((source) => source.id))
  const named = new Set<string>()
  for (const id of input.named) if (typeof id === 'string') named.add(id)
  const kept = (input.previous ?? []).filter(
    (source) => !isGame(source) && !listed.has(source.id) && named.has(source.id),
  )
  if (current.length + kept.length === 0) return undefined
  const game = input.environment?.find(isGame) ?? {
    id: GAME_SOURCE_ID,
    kind: 'game',
    name: `Minecraft ${input.version}`,
    sha256: null,
  }
  return [...current, ...kept, game].map((source) => ({ ...source }))
}

/** The records of an index by key (an empty map for no index). */
export function recordsByKey(index: Pick<AssetIndex, 'assets'> | null): Map<string, AssetRecord> {
  return new Map((index?.assets ?? []).map((record) => [record.key, record]))
}

/**
 * Reads and validates an index.json file (B.3: any 1.x, unknown fields ignored). Throws the file
 * system error (ENOENT for a missing file), a SyntaxError for text that is not JSON, a
 * FormatVersionError for another format or major, a ZodError for an invalid 1.x.
 */
export async function readAssetIndexFile(path: string): Promise<AssetIndex> {
  return parseAssetIndexJson(await readFile(path, 'utf8'))
}

/** LIBRARY/index.json of a collection folder, or null when the collection has no index yet. */
export async function readCollectionIndex(collectionDir: string): Promise<AssetIndex | null> {
  try {
    return await readAssetIndexFile(safeJoin(collectionDir, ASSET_INDEX_PATH))
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') return null
    throw error
  }
}
