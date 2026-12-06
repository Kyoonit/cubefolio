// The render cache shared across collections in the simulated engine (wave U7, D-235): what Settings ›
// Cache shows of it, its cleaning, and what a preview takes from it. One cache per simulated world.
// Synthetic counts only: no image is stored and nothing is rendered.
import { type CacheStatus, type RenderCacheSummary, type RenderCacheUse } from '@mas/contracts'
import { type CacheDetail } from '@mas/contracts/ipc'
import { DATA_DIR, join, type SimWorld } from './simulatedWorld.ts'

/** `<data>/render-cache/`. */
export const RENDER_CACHE_PATH = join(DATA_DIR, 'render-cache')

/** About what one cached PNG weighs. */
const BYTES_PER_IMAGE = 7_820
/** About what one bucket file weighs per entry. */
const BYTES_PER_ENTRY = 214

const caches = new WeakMap<SimWorld, RenderCacheSummary>()

/** The render cache of a world: a few buckets once the data folder holds game versions, else empty. */
export function renderCacheOf(world: SimWorld): RenderCacheSummary {
  let cache = caches.get(world)
  if (cache === undefined) {
    cache =
      world.cache.versions.length === 0
        ? { buckets: 0, refusedBuckets: 0, entries: 0, images: 0, bytes: 0 }
        : { buckets: 6, refusedBuckets: 1, entries: 8_412, images: 7_906, bytes: 0 }
    cache.bytes = cache.images * BYTES_PER_IMAGE + cache.entries * BYTES_PER_ENTRY
    caches.set(world, cache)
  }
  return cache
}

/** The cache detail with the render cache added (the other parts come from simulatedWorld.ts). */
export function withRenderCache(detail: Omit<CacheDetail, 'renders'>, world: SimWorld, locked: boolean): CacheDetail {
  const cache = renderCacheOf(world)
  const part: CacheStatus['parts'][number] = {
    part: 'renders',
    path: RENDER_CACHE_PATH,
    bytes: cache.bytes,
    files: cache.images + cache.buckets,
  }
  const parts = [...detail.status.parts.filter((item) => item.part !== 'renders'), part]
  return {
    ...detail,
    status: { ...detail.status, parts, totalBytes: parts.reduce((total, item) => total + item.bytes, 0) },
    renders: { ...cache, locked },
  }
}

/** Empties the render cache; what was removed, or null when it held nothing. Never a library. */
export function cleanRenderCache(world: SimWorld): { path: string; bytes: number } | null {
  const cache = renderCacheOf(world)
  const bytes = cache.bytes
  if (bytes === 0 && cache.buckets === 0) return null
  Object.assign(cache, { buckets: 0, refusedBuckets: 0, entries: 0, images: 0, bytes: 0 })
  return { path: RENDER_CACHE_PATH, bytes }
}

/** How the check of the served images ends in a world: `mismatch` is the dev page's `?cache=mismatch`. */
export type SimRenderCacheCheck = 'match' | 'mismatch'

const checks = new WeakMap<SimWorld, SimRenderCacheCheck>()

/** Every later check of the world's cache finds other bytes (`mismatch`) or the same (`match`). */
export function setRenderCacheCheck(world: SimWorld, check: SimRenderCacheCheck): void {
  checks.set(world, check)
}

/** The bucket a simulated preview uses: one context, a fixed id. */
const SIM_BUCKET = 'b7c1e5d0a9f4c3e2d1b0a9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c3b2a1f0e9d8'

/** What a preview did with the cache: the operation's use, and what update-plan.json 1.1 keeps of it. */
export interface SimPreviewCache {
  readonly use: RenderCacheUse
  /** The plan's `cache`. */
  readonly plan: { readonly bucketIds: string[]; readonly checkKeys: string[]; readonly mismatches: string[] }
  /** The entries whose staged image was taken from the cache (plan entry `cached`). */
  readonly cachedKeys: ReadonlySet<string>
}

/**
 * What a preview takes from the cache (D-235): nothing for a full preview (the user asked for fresh
 * renders) or when no bucket can serve; otherwise about a third of the eligible elements (in order), a
 * tenth of those (at least one) rendered again by the game for the check. The check matches unless the
 * world plays a mismatch: then nothing is served, every element is rendered and the bucket is refused.
 * The images the game rendered fill the cache.
 */
export function previewCacheOf(
  world: SimWorld,
  toRender: number,
  eligible: readonly string[],
  full: boolean,
): SimPreviewCache | undefined {
  const cache = renderCacheOf(world)
  if (full || toRender === 0 || cache.buckets - cache.refusedBuckets <= 0) return undefined
  const taken = eligible.slice(0, Math.floor(toRender / 3))
  if (taken.length === 0) return undefined
  const checkKeys = taken.slice(0, Math.max(1, Math.ceil(taken.length / 10)))
  const bucketIds = [SIM_BUCKET]
  if (checks.get(world) === 'mismatch') {
    const mismatches = checkKeys.slice(0, 1)
    cache.refusedBuckets = Math.min(cache.buckets, cache.refusedBuckets + 1)
    return {
      use: { served: 0, checked: checkKeys.length, mismatches: mismatches.length },
      plan: { bucketIds, checkKeys, mismatches },
      cachedKeys: new Set(),
    }
  }
  const rendered = toRender - taken.length
  cache.entries += rendered
  cache.images += rendered
  cache.bytes += rendered * (BYTES_PER_IMAGE + BYTES_PER_ENTRY)
  return {
    use: { served: taken.length, checked: checkKeys.length, mismatches: 0 },
    plan: { bucketIds, checkKeys, mismatches: [] },
    cachedKeys: new Set(taken),
  }
}
