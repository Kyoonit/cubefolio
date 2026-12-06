// The render cache shared across collections (wave U7, D-235): images the game rendered, kept under
// <data>/render-cache/ outside every library, and found again by an exact key. A bucket holds one
// exact rendering context (RenderCacheKeySchema: game version, render type and settings, agent jar,
// loader, environment); inside it an image is found by the element's source fingerprint. Nothing is
// ever "close enough" (I-1): every part of the key and the fingerprint must be equal, and a preview
// that serves images also renders a sample of them to check them byte for byte (preview.ts).
//
// The cache is never part of a library (I-5): an image served is copied into the staging area like a
// fresh render (library/staging.ts, stageImage), and cleaning the cache (minecraft/cache.ts) never
// touches a collection. Images are content-addressed and written once; a bucket file is replaced
// atomically, under the cache's write lock (platform/paths.ts, RENDER_CACHE_LOCKS).
import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readdir, readFile, stat } from 'node:fs/promises'
import {
  type AgentEntry,
  type PlanEntry,
  type PlanReason,
  RENDER_CACHE_BUCKET_FORMAT,
  RENDER_CACHE_BUCKETS_DIR,
  RENDER_CACHE_IMAGES_DIR,
  type RenderCacheBucket,
  RenderCacheBucketSchema,
  type RenderCacheEntry,
  type RenderCacheKey,
  RenderCacheKeySchema,
  type RenderCacheUse,
  type RenderSettings,
  type RenderType,
  type UpdatePlan,
} from '@mas/contracts'
import { controlSampleRank, controlSampleSize } from '../diff/controlSample.ts'
import { atomicWriteFile, errorCode } from '../platform/atomicWrite.ts'
import { acquireLock, evictStaleLock, type FileLock, isLockHeld, LockHeldError } from '../platform/lock.ts'
import { DATA_SUBFOLDERS, RENDER_CACHE_LOCKS } from '../platform/paths.ts'
import { safeJoin } from '../platform/safePath.ts'
import { canonicalJson, renderSettingsDigest } from '../resources/fingerprinter.ts'

const sha256Of = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex')
const SHA256_HEX = /^[0-9a-f]{64}$/

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/**
 * What a preview needs to use the cache, built by the caller (CLI, engine) from the agent it prepared
 * (its agents.json entry, the jar's SHA-256 included) and the data folder. Absent from a GameAccess:
 * the preview neither reads nor fills the cache, exactly as before the wave.
 */
export interface RenderCacheAccess {
  /** `<data>/render-cache`. */
  readonly dir: string
  readonly agent: RenderCacheKey['agent']
  readonly loader: RenderCacheKey['loader']
}

/** `<data>/render-cache`. */
export function renderCacheDir(dataDir: string): string {
  return safeJoin(dataDir, DATA_SUBFOLDERS.renderCache)
}

/** The access of the agent `entry` (the agents.json entry the session loads) in the data folder `dataDir`. */
export function renderCacheAccessOf(
  dataDir: string,
  entry: Pick<AgentEntry, 'family' | 'agentVersion' | 'renderRevision' | 'loader'> & {
    readonly jar: Pick<AgentEntry['jar'], 'sha256'>
  },
): RenderCacheAccess {
  return {
    dir: renderCacheDir(dataDir),
    agent: {
      family: entry.family,
      agentVersion: entry.agentVersion,
      renderRevision: entry.renderRevision,
      jarSha256: entry.jar.sha256,
    },
    loader: { kind: entry.loader.kind, version: entry.loader.version },
  }
}

/** The context of a collection's preview that every bucket key shares (one key per render type). */
export interface RenderCacheContext {
  readonly minecraftVersion: string
  /** The render settings the session is asked (renderRequestFor). */
  readonly settings: RenderSettings
  /** SHA-256 of the resource packs, top first. */
  readonly resourcePacks: readonly string[]
  /** SHA-256 of the mods, in any order (a set: sorted here). */
  readonly mods: readonly string[]
}

/**
 * The key of the bucket of one render type. `settingsDigest` is renderSettingsDigest (fingerprinter.ts):
 * the SHA-256 of the canonical JSON of the settings of that type that change its pixels, as the session
 * is asked them.
 */
export function renderCacheKey(
  access: Pick<RenderCacheAccess, 'agent' | 'loader'>,
  context: RenderCacheContext,
  render: RenderType,
): RenderCacheKey {
  return RenderCacheKeySchema.parse({
    minecraftVersion: context.minecraftVersion,
    render,
    settingsDigest: renderSettingsDigest(render, context.settings),
    agent: { ...access.agent },
    loader: { ...access.loader },
    environment: { resourcePacks: [...context.resourcePacks], mods: [...context.mods].sort(compareText) },
  } satisfies RenderCacheKey)
}

/** The id of a bucket: the SHA-256 of the canonical JSON of its key. */
export function renderCacheBucketId(key: RenderCacheKey): string {
  return sha256Of(canonicalJson(RenderCacheKeySchema.parse(key)))
}

/** `<cache>/buckets/<bucketId>.json`. */
export function renderCacheBucketPath(dir: string, bucketId: string): string {
  if (!SHA256_HEX.test(bucketId)) throw new RangeError(`not a bucket id: ${bucketId}`)
  return safeJoin(dir, RENDER_CACHE_BUCKETS_DIR, `${bucketId}.json`)
}

/** `<cache>/images/<sha256[0..2]>/<sha256>.png`. */
export function renderCacheImagePath(dir: string, sha256: string): string {
  if (!SHA256_HEX.test(sha256)) throw new RangeError(`not a SHA-256: ${sha256}`)
  return safeJoin(dir, RENDER_CACHE_IMAGES_DIR, sha256.slice(0, 2), `${sha256}.png`)
}

// ---- Which elements ---------------------------------------------------------------------------------

/**
 * The reasons for which an element may be served from the cache, and stored into it once rendered:
 * new to the collection, or a candidate because its files, the settings, the agent changed, or because
 * it reappears. Every other reason excludes it: `requested` and `full` (the person asked for a fresh
 * render), `code-driven` (its fingerprint does not capture what the code draws), `control-sample`
 * (rendered on purpose to check the fingerprints).
 */
const SERVABLE_REASONS: ReadonlySet<PlanReason> = new Set<PlanReason>([
  'absent-from-collection',
  'fingerprint-equal',
  'fingerprint-changed',
  'settings-changed',
  'agent-revision-changed',
  'reappeared',
])

/**
 * Whether an entry of a plan that is not yet rendered may be served from the cache or stored into it.
 * Entity portraits never are: they are drawn by code (resourceGraph.ts makes every portrait
 * code-driven), a portrait's index record needs the scale its session measured, and in `shared` scale
 * that scale depends on the whole entity set.
 */
export function cacheableEntry(
  entry: Pick<PlanEntry, 'class' | 'render' | 'reasons' | 'codeDriven' | 'toRender' | 'fingerprint'>,
): boolean {
  return (
    entry.toRender &&
    (entry.class === 'new' || entry.class === 'candidate') &&
    !entry.codeDriven &&
    entry.render !== 'entity' &&
    entry.fingerprint.new !== null &&
    entry.reasons.every((reason) => SERVABLE_REASONS.has(reason))
  )
}

/**
 * The check sample among the served keys, drawn per bucket (`servedByBucket`: bucket id → keys it
 * serves): in each bucket that serves, `percent` of its keys (the profile's controlSamplePercent,
 * rounded up), at least one, drawn reproducibly with `seed` (controlSample.ts's ranks). A jar or a
 * driver could draw one render type otherwise with the same key, so every bucket is checked. Returns
 * the union, sorted.
 */
export function cacheCheckSample(
  servedByBucket: ReadonlyMap<string, readonly string[]>,
  percent: number,
  seed: string,
): string[] {
  const sample = new Set<string>()
  for (const keys of servedByBucket.values()) {
    const unique = [...new Set(keys)]
    if (unique.length === 0) continue
    const size = Math.max(1, controlSampleSize(unique.length, percent))
    unique
      .map((key) => ({ key, rank: controlSampleRank(seed, key) }))
      .sort((a, b) => compareText(a.rank, b.rank) || compareText(a.key, b.key))
      .slice(0, size)
      .forEach((entry) => sample.add(entry.key))
  }
  return [...sample].sort(compareText)
}

/** What a staged plan says of its use of the cache (PreviewOutcome.cache); undefined without `cache`. */
export function renderCacheUseOf(plan: Pick<UpdatePlan, 'cache' | 'entries'>): RenderCacheUse | undefined {
  if (plan.cache === undefined) return undefined
  return {
    served: plan.entries.filter((entry) => entry.cached === true).length,
    checked: plan.cache.checkKeys.length,
    mismatches: plan.cache.mismatches.length,
  }
}

// ---- Reading and writing --------------------------------------------------------------------------

/** A bucket file that exists but cannot be read as a bucket of its own key. */
export class RenderCacheError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'RenderCacheError'
  }
}

/** The bucket `bucketId` of the cache `dir`, or null when it does not exist. Throws RenderCacheError when unreadable. */
export async function readRenderCacheBucket(dir: string, bucketId: string): Promise<RenderCacheBucket | null> {
  const file = renderCacheBucketPath(dir, bucketId)
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if (errorCode(error) === 'ENOENT' || errorCode(error) === 'ENOTDIR') return null
    throw error
  }
  let bucket: RenderCacheBucket
  try {
    bucket = RenderCacheBucketSchema.parse(JSON.parse(text))
  } catch (error) {
    throw new RenderCacheError(`the render cache bucket ${file} cannot be read`, { cause: error })
  }
  if (bucket.bucketId !== bucketId || renderCacheBucketId(bucket.key) !== bucketId) {
    throw new RenderCacheError(`the render cache bucket ${file} is not the bucket of its key`)
  }
  return bucket
}

function bucketText(bucket: RenderCacheBucket): string {
  const entries = Object.fromEntries(Object.entries(bucket.entries).sort(([a], [b]) => compareText(a, b)))
  return `${JSON.stringify(RenderCacheBucketSchema.parse({ ...bucket, entries }), null, 2)}\n`
}

async function writeBucket(dir: string, bucket: RenderCacheBucket): Promise<void> {
  const file = renderCacheBucketPath(dir, bucket.bucketId)
  await mkdir(safeJoin(dir, RENDER_CACHE_BUCKETS_DIR), { recursive: true })
  await atomicWriteFile(file, bucketText(bucket))
}

async function exists(file: string): Promise<boolean> {
  try {
    await stat(file)
    return true
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return false
    throw error
  }
}

/** Writes an image once, by its SHA-256 (atomic). An image already there is left as it is. */
async function writeImage(dir: string, data: Uint8Array): Promise<string> {
  const sha256 = sha256Of(data)
  const file = renderCacheImagePath(dir, sha256)
  if (!(await exists(file))) {
    await mkdir(safeJoin(dir, RENDER_CACHE_IMAGES_DIR, sha256.slice(0, 2)), { recursive: true })
    await atomicWriteFile(file, data)
  }
  return sha256
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** How long a writer waits for `write.lock` (another preview adding its entries). */
const WRITE_LOCK_ATTEMPTS = 100
const WRITE_LOCK_PAUSE_MS = 100
/** How long a preview waits for a writer before leaving the cache alone for this run. */
const USE_WAIT_ATTEMPTS = 30

function locksDir(dir: string): string {
  return safeJoin(dir, RENDER_CACHE_LOCKS.dir)
}

/** `<cache>/locks/write.lock`. */
export function renderCacheWriteLockPath(dir: string): string {
  return safeJoin(locksDir(dir), RENDER_CACHE_LOCKS.write)
}

async function withWriteLock<T>(
  dir: string,
  onWarning: ((message: string) => void) | undefined,
  run: () => Promise<T>,
): Promise<T> {
  await mkdir(locksDir(dir), { recursive: true })
  let lock: FileLock | null = null
  for (let attempt = 1; lock === null; attempt++) {
    try {
      lock = await acquireLock(renderCacheWriteLockPath(dir), onWarning === undefined ? {} : { onWarning })
    } catch (error) {
      if (!(error instanceof LockHeldError) || attempt >= WRITE_LOCK_ATTEMPTS) throw error
      await sleep(WRITE_LOCK_PAUSE_MS)
    }
  }
  try {
    return await run()
  } finally {
    await lock.release()
  }
}

/** One image to store: rendered by the game in this preview and staged. */
export interface RenderCacheItem {
  readonly fingerprint: string
  /** The element it was rendered for. */
  readonly key: string
  readonly data: Uint8Array
  readonly width: number
  readonly height: number
}

/** What a store did to one bucket. */
export interface RenderCacheStoreResult {
  readonly bucketId: string
  readonly added: number
  /** True when the bucket was refused by this store (a render gave other bytes than its entry). */
  readonly refused: boolean
}

/** An image served from the cache: its file and its bytes, checked against the entry's SHA-256. */
export interface RenderCacheImage {
  readonly file: string
  readonly data: Buffer
}

/** The cache, opened by one preview for its whole time (its use lock held). */
export interface OpenedRenderCache {
  readonly dir: string
  /** The bucket of `key` when it exists and is not refused; null otherwise. */
  bucket(key: RenderCacheKey): Promise<RenderCacheBucket | null>
  /** The image of an entry, or null when its file is missing or its bytes are not its SHA-256. */
  image(entry: RenderCacheEntry): Promise<RenderCacheImage | null>
  /** Adds the images to the bucket of `key` (created when absent; a refused bucket is left alone). */
  store(key: RenderCacheKey, items: readonly RenderCacheItem[], now: Date): Promise<RenderCacheStoreResult>
  /** Marks the buckets refused: never served again, not deleted. */
  refuse(
    bucketIds: readonly string[],
    refusal: { readonly key: string; readonly reason: string },
    now: Date,
  ): Promise<void>
  release(): Promise<void>
}

/**
 * Removes the use locks a crashed preview left (a dead process of this machine, platform/lock.ts):
 * their names are unique, so nothing else would ever take them over, and a process id Windows gives
 * again to a live process would make them look held for good.
 */
async function evictDeadUseLocks(dir: string, onWarning: ((message: string) => void) | undefined): Promise<void> {
  let names: string[]
  try {
    names = await readdir(locksDir(dir))
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return
    throw error
  }
  for (const name of names) {
    if (!name.startsWith(RENDER_CACHE_LOCKS.usePrefix) || !name.endsWith(RENDER_CACHE_LOCKS.suffix)) continue
    await evictStaleLock(safeJoin(locksDir(dir), name), onWarning === undefined ? {} : { onWarning })
  }
}

/**
 * Opens the cache for one preview: takes a use lock of its own (a cleaning is refused while it is
 * held), then waits a little while `write.lock` is held. Returns null when the cache cannot be used now
 * (a cleaning runs): the preview then renders everything, as without a cache.
 */
export async function openRenderCache(
  access: Pick<RenderCacheAccess, 'dir'>,
  options: { readonly onWarning?: ((message: string) => void) | undefined } = {},
): Promise<OpenedRenderCache | null> {
  const dir = access.dir
  const onWarning = options.onWarning
  await mkdir(locksDir(dir), { recursive: true })
  await evictDeadUseLocks(dir, onWarning)
  const useName = `${RENDER_CACHE_LOCKS.usePrefix}${process.pid}-${randomBytes(6).toString('hex')}${RENDER_CACHE_LOCKS.suffix}`
  const use = await acquireLock(safeJoin(locksDir(dir), useName), onWarning === undefined ? {} : { onWarning })
  for (let attempt = 1; await isLockHeld(renderCacheWriteLockPath(dir)); attempt++) {
    if (attempt >= USE_WAIT_ATTEMPTS) {
      await use.release()
      onWarning?.(`the render cache ${dir} is being written or cleaned: this preview renders without it`)
      return null
    }
    await sleep(WRITE_LOCK_PAUSE_MS)
  }

  const bucket = async (key: RenderCacheKey): Promise<RenderCacheBucket | null> => {
    const id = renderCacheBucketId(key)
    let found: RenderCacheBucket | null
    try {
      found = await readRenderCacheBucket(dir, id)
    } catch (error) {
      if (!(error instanceof RenderCacheError)) throw error
      onWarning?.(`${error.message}: it is not used`)
      return null
    }
    return found === null || found.refused !== null ? null : found
  }

  return {
    dir,
    bucket,
    async image(entry) {
      const file = renderCacheImagePath(dir, entry.sha256)
      let data: Buffer
      try {
        data = await readFile(file)
      } catch (error) {
        if (errorCode(error) === 'ENOENT') return null
        throw error
      }
      if (sha256Of(data) !== entry.sha256) {
        onWarning?.(`the cached image ${file} is not its SHA-256: it is not served`)
        return null
      }
      return { file, data }
    },
    async store(key, items, now) {
      const bucketId = renderCacheBucketId(key)
      if (items.length === 0) return { bucketId, added: 0, refused: false }
      return withWriteLock(dir, onWarning, async () => {
        let current: RenderCacheBucket | null
        try {
          current = await readRenderCacheBucket(dir, bucketId)
        } catch (error) {
          if (!(error instanceof RenderCacheError)) throw error
          onWarning?.(`${error.message}: nothing is added to it`)
          return { bucketId, added: 0, refused: false }
        }
        if (current !== null && current.refused !== null) return { bucketId, added: 0, refused: false }
        const at = now.toISOString()
        const entries: Record<string, RenderCacheEntry> = { ...(current?.entries ?? {}) }
        let added = 0
        let differing: RenderCacheItem | null = null
        for (const item of items) {
          const sha256 = sha256Of(item.data)
          const known = Object.hasOwn(entries, item.fingerprint) ? entries[item.fingerprint] : undefined
          if (known !== undefined) {
            if (known.sha256 !== sha256) differing ??= item
            continue
          }
          await writeImage(dir, item.data)
          entries[item.fingerprint] = { sha256, width: item.width, height: item.height, key: item.key, storedAt: at }
          added += 1
        }
        const base: RenderCacheBucket = current ?? {
          format: RENDER_CACHE_BUCKET_FORMAT.format,
          formatVersion: RENDER_CACHE_BUCKET_FORMAT.version,
          bucketId,
          key: RenderCacheKeySchema.parse(key),
          createdAt: at,
          updatedAt: at,
          refused: null,
          entries: {},
        }
        const refused =
          differing === null
            ? null
            : {
                at,
                key: differing.key,
                reason: 'the game rendered other bytes for an element already in this bucket with the same fingerprint',
              }
        if (added === 0 && refused === null) return { bucketId, added: 0, refused: false }
        await writeBucket(dir, { ...base, updatedAt: at, refused, entries: refused === null ? entries : base.entries })
        return { bucketId, added: refused === null ? added : 0, refused: refused !== null }
      })
    },
    async refuse(bucketIds, refusal, now) {
      const at = now.toISOString()
      await withWriteLock(dir, onWarning, async () => {
        for (const bucketId of [...new Set(bucketIds)].sort(compareText)) {
          const current = await readRenderCacheBucket(dir, bucketId)
          if (current === null || current.refused !== null) continue
          await writeBucket(dir, {
            ...current,
            updatedAt: at,
            refused: { at, key: refusal.key, reason: refusal.reason },
          })
        }
      })
    },
    release: () => use.release(),
  }
}
