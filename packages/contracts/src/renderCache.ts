// The render cache shared across collections (wave U7, D-235): images the game rendered, kept under
// <data>/render-cache/ by their SHA-256, and found again by an exact key. Outside every library (I-5):
// a library never points into the cache, an image served from it is copied into the collection's
// staging area like a fresh render, and cleaning the cache never touches a collection.
//
// A bucket holds the images of one exact rendering context (the key): the same game version, the same
// render type and render settings, the same agent jar, the same loader and the same environment. Inside
// a bucket an image is found by the element's source fingerprint (fingerprinter.ts), which already
// covers the element, its camera, its image settings, the agent's family and render revision and the
// bytes of every file it depends on. Nothing is ever "close enough" (I-1): every part of the key, and
// the fingerprint, must be equal.
import { z } from 'zod'
import { RENDER_TYPES } from './agentProtocol.ts'
import { AgentFamilySchema, AGENT_LOADERS } from './agentsManifest.ts'
import { IsoDateSchema, MinecraftVersionSchema, Sha256Schema } from './assetFormat.ts'
import { AssetKeySchema } from './assetIndex.ts'

const nonEmpty = z.string().min(1)
const count = z.int().min(0)

/** `<data>/render-cache/`: `buckets/<bucketId>.json` and `images/<sha256[0..2]>/<sha256>.png`. */
export const RENDER_CACHE_DIR = 'render-cache'
export const RENDER_CACHE_BUCKETS_DIR = 'buckets'
export const RENDER_CACHE_IMAGES_DIR = 'images'
export const RENDER_CACHE_BUCKET_FORMAT = { format: 'mas.render-cache-bucket', version: '1.0' } as const

/**
 * The exact rendering context of a bucket. Its id is the SHA-256 of its canonical JSON (core,
 * `renderCacheBucketId`), so the same context always finds the same bucket.
 */
export const RenderCacheKeySchema = z.object({
  /**
   * The game version. The source fingerprint leaves it out on purpose (a collection keeps an image
   * whose files did not change across versions, then compares it); the cache does not: two versions
   * may draw the same files differently by code, and a collection of version X uses only the game at
   * version X (I-2).
   */
  minecraftVersion: MinecraftVersionSchema,
  /** The render type: a bucket holds one, with that type's settings. */
  render: z.enum(RENDER_TYPES),
  /** SHA-256 of the canonical JSON of the render settings of that type, as the session is asked them. */
  settingsDigest: Sha256Schema,
  /** The capture agent that rendered: its entry of agents.json, the jar's SHA-256 included. */
  agent: z.object({
    family: AgentFamilySchema,
    agentVersion: nonEmpty,
    renderRevision: count,
    jarSha256: Sha256Schema,
  }),
  /** The loader the game ran on (agents.json), and its pinned version. */
  loader: z.object({ kind: z.enum(AGENT_LOADERS), version: nonEmpty }),
  /**
   * The environment: the resource packs top first (their order is part of what the game draws) and
   * the mods by SHA-256 ascending (a set: the loader orders them). Both empty: the game alone.
   */
  environment: z.object({
    resourcePacks: z.array(Sha256Schema),
    mods: z.array(Sha256Schema),
  }),
})
export type RenderCacheKey = z.infer<typeof RenderCacheKeySchema>

/** One cached image of a bucket. */
export const RenderCacheEntrySchema = z.object({
  /** SHA-256 of the PNG: its file `images/<sha256[0..2]>/<sha256>.png`. */
  sha256: Sha256Schema,
  width: z.int().min(1),
  height: z.int().min(1),
  /** The element it was rendered for (the first one, when several share the fingerprint). */
  key: AssetKeySchema,
  storedAt: IsoDateSchema,
})
export type RenderCacheEntry = z.infer<typeof RenderCacheEntrySchema>

/**
 * `buckets/<bucketId>.json`. `entries` maps a source fingerprint to its image. `refused` is set when a
 * check render of an image served from this bucket gave other bytes: the bucket is never served
 * again (it is not deleted: cleaning is explicit, Settings › Cache).
 */
export const RenderCacheBucketSchema = z
  .object({
    format: z.literal(RENDER_CACHE_BUCKET_FORMAT.format),
    formatVersion: z.literal(RENDER_CACHE_BUCKET_FORMAT.version),
    bucketId: Sha256Schema,
    key: RenderCacheKeySchema,
    createdAt: IsoDateSchema,
    updatedAt: IsoDateSchema,
    refused: z.object({ at: IsoDateSchema, key: AssetKeySchema, reason: nonEmpty }).nullable(),
    entries: z.record(Sha256Schema, RenderCacheEntrySchema),
  })
  .meta({
    title: 'MAS render cache bucket',
    description: '<data>/render-cache/buckets/<bucketId>.json (mas.render-cache-bucket 1.0, wave U7, D-235).',
  })
export type RenderCacheBucket = z.infer<typeof RenderCacheBucketSchema>

/**
 * What one preview did with the shared cache (D-235), given only when a bucket of the collection's
 * context existed: `served`, images taken from the cache instead of rendered; `checked`, those also
 * rendered by the game for the check; `mismatches`, checked images whose bytes differed (then nothing
 * of that bucket is served: every image of the preview is rendered).
 */
export const RenderCacheUseSchema = z.object({
  served: count,
  checked: count,
  mismatches: count,
})
export type RenderCacheUse = z.infer<typeof RenderCacheUseSchema>

/** The render cache as Settings › Cache shows it. */
export const RenderCacheSummarySchema = z.object({
  buckets: count,
  /** Buckets never served again after a check mismatch. */
  refusedBuckets: count,
  entries: count,
  images: count,
  bytes: count,
})
export type RenderCacheSummary = z.infer<typeof RenderCacheSummarySchema>
