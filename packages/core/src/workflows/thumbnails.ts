// Thumbnails of the explorer (wave 08): a 128 px copy of each image of a collection, made on demand
// and kept in the data folder, at `<data>/thumbnails/<collectionId>/<sha[0..2]>/<sha256>.png`, named
// by the SHA-256 of the source image. Nothing is ever written in the collection folder: the source
// is only read, and checked against its SHA-256 before it is reduced.
//
// This module does not write itself (only library/transaction.ts and library/staging.ts may write
// from these folders, tests/tooling/libraryWrites.test.ts): the caller hands it a writer that puts
// the bytes in place atomically (temporary file, then rename), the engine's being atomicWriteFile.
//
// Limit: old thumbnails are never deleted. A thumbnail whose image left the collection (an element
// updated, a collection deleted) stays in `<data>/thumbnails/` until the user empties that folder;
// no automatic deletion anywhere (I-5 applies to the library, and the same caution is kept here).
import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { type AssetIndex, CollectionIdSchema, LIBRARY_DIR, Sha256Schema } from '@mas/contracts'
import { THUMBNAIL_SIZE, type ThumbnailEnsure } from '@mas/contracts/ipc'
import { decodePng, encodePng } from '../imaging/png.ts'
import { resizeToFit } from '../imaging/resize.ts'
import { listStagedVersionNames, readUpdatePlan } from '../library/staging.ts'
import { errorCode } from '../platform/atomicWrite.ts'
import { DATA_SUBFOLDERS } from '../platform/paths.ts'
import { safeJoin, safeJoinReal } from '../platform/safePath.ts'

/** The folder of the data folder that holds the thumbnails. */
export const THUMBNAILS_DIR = DATA_SUBFOLDERS.thumbnails

/** Puts `bytes` at `file` atomically (temporary file, then rename), creating the folders it needs. */
export type ThumbnailWriter = (file: string, bytes: Uint8Array) => Promise<void>

/** Plan statuses whose staged images still wait for a decision (NEW/ and UPDATED/). */
const PENDING_PLAN_STATUSES: ReadonlySet<string> = new Set(['planned', 'rendering', 'staged'])

function checkedIds(collectionId: string, sha256: string): void {
  if (!CollectionIdSchema.safeParse(collectionId).success) {
    throw new RangeError(`Invalid collection identifier for a thumbnail: ${JSON.stringify(collectionId)}.`)
  }
  if (!Sha256Schema.safeParse(sha256).success) {
    throw new RangeError(`Invalid SHA-256 for a thumbnail: ${JSON.stringify(sha256)}.`)
  }
}

/** Where the thumbnail of the image `sha256` of collection `collectionId` lives, absolute. */
export function thumbnailPath(dataDir: string, collectionId: string, sha256: string): string {
  checkedIds(collectionId, sha256)
  return safeJoin(dataDir, THUMBNAILS_DIR, collectionId, sha256.slice(0, 2), `${sha256}.png`)
}

export interface EnsureThumbnailInput {
  readonly dataDir: string
  readonly collectionId: string
  /** The collection folder: only read. */
  readonly collectionDir: string
  readonly sha256: string
  /**
   * The image, relative to the collection folder (`LIBRARY/<path>`, `NEW/<version>/<path>` or
   * `UPDATED/<version>/<path>`); null when no element of the collection has this SHA-256.
   */
  readonly source: string | null
  readonly write: ThumbnailWriter
  /** The largest side of the thumbnail; THUMBNAIL_SIZE by default. */
  readonly size?: number
}

type Outcome = 'made' | 'existing' | 'missing-source' | 'stale'

async function isFile(file: string): Promise<boolean> {
  try {
    return (await stat(file)).isFile()
  } catch (error) {
    if (errorCode(error) === 'ENOENT' || errorCode(error) === 'ENOTDIR') return false
    throw error
  }
}

function isInside(dir: string, file: string): boolean {
  const relative = path.relative(path.resolve(dir), path.resolve(file))
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

async function ensure(input: EnsureThumbnailInput): Promise<{ outcome: Outcome; path: string | null }> {
  const target = thumbnailPath(input.dataDir, input.collectionId, input.sha256)
  if (isInside(input.collectionDir, target)) {
    throw new RangeError(`The thumbnail ${target} would be inside the collection folder ${input.collectionDir}.`)
  }
  if (input.source === null) return { outcome: 'stale', path: null }
  const sourceFile = await safeJoinReal(input.collectionDir, ...input.source.split('/'))
  if (!(await isFile(sourceFile))) return { outcome: 'missing-source', path: null }
  // Named by the SHA-256 of its source: a thumbnail on the disk is the right one.
  if (await isFile(target)) return { outcome: 'existing', path: target }

  let bytes: Uint8Array
  try {
    bytes = await readFile(sourceFile)
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return { outcome: 'missing-source', path: null }
    throw error
  }
  if (createHash('sha256').update(bytes).digest('hex') !== input.sha256) return { outcome: 'stale', path: null }
  const image = decodePng(bytes)
  const reduced = resizeToFit(image, input.size ?? THUMBNAIL_SIZE)
  // An image that already fits is its own thumbnail: copied as it is, byte for byte.
  await input.write(target, reduced === image ? bytes : encodePng(reduced))
  return { outcome: 'made', path: target }
}

/**
 * The thumbnail of one image, made when it is not on the disk yet. `missing-source`: the image is
 * not on the disk; `stale`: no element has this SHA-256 (`source` null) or the file on the disk no
 * longer has it. Throws on an invalid identifier or SHA-256, a source path that leaves the
 * collection, an image that cannot be decoded and a failed write.
 */
export async function ensureThumbnail(input: EnsureThumbnailInput): Promise<ThumbnailEnsure> {
  const { outcome, path: file } = await ensure(input)
  if (outcome === 'made' || outcome === 'existing') return { state: 'ready', path: file }
  return { state: outcome, path: null }
}

/**
 * The staged images of a collection that still wait for a decision, by SHA-256: the path of each,
 * relative to the collection folder (`NEW/<version>/<path>` or `UPDATED/<version>/<path>`), from
 * the update plans planned, rendering or staged. Read only; throws on an invalid plan.
 */
export async function pendingStagedImages(collectionDir: string): Promise<Map<string, string>> {
  const images = new Map<string, string>()
  for (const version of await listStagedVersionNames(collectionDir)) {
    const plan = await readUpdatePlan(collectionDir, version)
    if (plan === null || !PENDING_PLAN_STATUSES.has(plan.status)) continue
    for (const entry of plan.entries) {
      if (entry.staged !== null && !images.has(entry.staged.sha256)) images.set(entry.staged.sha256, entry.staged.path)
    }
  }
  return images
}

export interface PregenerateThumbnailsInput {
  readonly dataDir: string
  readonly collectionId: string
  readonly collectionDir: string
  /** The index of the collection (LIBRARY/index.json): one thumbnail per distinct SHA-256. */
  readonly index: AssetIndex
  readonly write: ThumbnailWriter
  readonly size?: number
  readonly signal?: AbortSignal
  /** Called after each image, with the images done and their total. */
  readonly onProgress?: (done: number, total: number) => void
}

export interface PregenerateThumbnailsResult {
  /** Distinct images of the index. */
  readonly total: number
  readonly made: number
  /** Already on the disk. */
  readonly existing: number
  readonly missingSource: readonly string[]
  /** Images whose file no longer has the SHA-256 the index gives. */
  readonly stale: readonly string[]
  /** Images that could not be reduced or written, with the reason. */
  readonly failed: readonly { readonly path: string; readonly message: string }[]
}

/**
 * The thumbnails of every image of a collection, made in advance (images already done are kept).
 * Each failure is counted and kept with its reason, never hidden; an abort stops between images.
 */
export async function pregenerateThumbnails(input: PregenerateThumbnailsInput): Promise<PregenerateThumbnailsResult> {
  const sources = new Map<string, string>()
  for (const record of input.index.assets) {
    if (!sources.has(record.sha256)) sources.set(record.sha256, `${LIBRARY_DIR}/${record.path}`)
  }
  let made = 0
  let existing = 0
  const missingSource: string[] = []
  const stale: string[] = []
  const failed: { path: string; message: string }[] = []
  let done = 0
  for (const [sha256, source] of sources) {
    input.signal?.throwIfAborted()
    try {
      const { outcome } = await ensure({
        dataDir: input.dataDir,
        collectionId: input.collectionId,
        collectionDir: input.collectionDir,
        sha256,
        source,
        write: input.write,
        ...(input.size === undefined ? {} : { size: input.size }),
      })
      if (outcome === 'made') made += 1
      else if (outcome === 'existing') existing += 1
      else if (outcome === 'missing-source') missingSource.push(source)
      else stale.push(source)
    } catch (error) {
      failed.push({ path: source, message: error instanceof Error ? error.message : String(error) })
    }
    done += 1
    input.onProgress?.(done, sources.size)
  }
  return { total: sources.size, made, existing, missingSource, stale, failed }
}
