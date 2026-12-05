// `mas versions diff|scan` and the window's `versions.scan` (wave U4, item 4.3, D-159). The files of
// each version come from the caller (minecraft/versionAssets.ts: workflows/ does not import
// minecraft/), resources/assetDiff.ts compares them, and the results of a scan are kept in
// <data>/catalog/asset-changes.json, the only file written here: one entry per version, replaced by a
// newer comparison of the same version, under a lock, atomically. A file that cannot be understood is
// copied aside before it is replaced; one that cannot be read at all is never replaced.
import {
  AssetChangesFileSchema,
  AssetChangeSummarySchema,
  type AssetChangesFile,
  type AssetChangeSummary,
  type FileImageChange,
  type ImageFacts,
  type VersionsDiff,
  type VersionsScan,
} from '@mas/contracts'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { imageFactsOf, MAX_FACTS_FILE_BYTES } from '../imaging/alphaKind.ts'
import { atomicWriteFile, errorCode } from '../platform/atomicWrite.ts'
import { acquireLock, LockHeldError, type FileLock } from '../platform/lock.ts'
import {
  ASSET_DIFF_RULES,
  compareAssetInventories,
  readAssetInventory,
  type AssetInventory,
} from '../resources/assetDiff.ts'
import { openResourceReader, type ResourceReader } from '../resources/resourceReader.ts'

export type AssetChangeEntry = AssetChangesFile['entries'][number]

/** The files of one version, present and verified (minecraft/versionAssets.ts, fetchVersionAssets). */
export interface ComparedVersionFiles {
  /** SHA-1 of the version file, from Mojang's catalog. */
  readonly versionSha1: string
  readonly jarPath: string
  readonly assetIndexPath: string
  readonly javaMajor: number
  readonly downloadedFiles: number
  readonly downloadedBytes: number
}

export interface AssetComparisonEnv {
  /** Makes the files of a version present (downloading only what is missing) and says where they are. */
  fetch(version: string, signal: AbortSignal | undefined): Promise<ComparedVersionFiles>
  readonly now: () => Date
  readonly signal?: AbortSignal | undefined
  /**
   * Wave U7 (D-236): where the store keeps the object of an asset index entry, by its SHA-1
   * (minecraft/installer.ts storePaths().assetObject), for the image facts of `index/` PNG files.
   * Without it, or when the object is absent (the version is not installed), such a side has a problem.
   */
  readonly assetObjectPath?: ((sha1: string) => string) | undefined
}

/**
 * Where a diff stands (wave U7): `fetching` and `comparing` count versions (`done` of 2), `images`
 * counts the PNG files whose facts are read.
 */
export interface VersionDiffProgress {
  readonly step: 'fetching' | 'comparing' | 'images'
  readonly done: number
  readonly total: number
}

export interface VersionDiffEnv extends AssetComparisonEnv {
  readonly onProgress?: ((progress: VersionDiffProgress) => void) | undefined
}

/** Where a scan stands: `done` versions out of `total` compared or given up. */
export interface VersionScanProgress {
  readonly done: number
  readonly total: number
  /** The version whose files are being fetched, or whose assets are being read and compared. */
  readonly current: { readonly version: string; readonly step: 'fetching' | 'comparing' } | null
}

export interface VersionScanEnv extends AssetComparisonEnv {
  /** <data>/catalog/asset-changes.json */
  readonly cacheFile: string
  readonly onProgress?: (progress: VersionScanProgress) => void
  readonly onWarning?: (message: string) => void
}

/** One comparison of a scan (minecraft/versionSeries.ts, scanPairs). */
export interface AssetComparisonPair {
  readonly version: string
  /** Null when nothing comes before the version: listed in `failed`. */
  readonly against: string | null
}

const messageOf = (error: unknown): string =>
  error instanceof Error && error.message !== '' ? error.message : String(error)

// ---- the results kept ---------------------------------------------------------------------------

type CacheContent =
  | { readonly state: 'absent' }
  | { readonly state: 'valid'; readonly entries: readonly AssetChangeEntry[] }
  | { readonly state: 'invalid'; readonly problem: string }

/** Throws when the file exists and cannot be read (rights, a folder in its place). */
async function readCache(cacheFile: string): Promise<CacheContent> {
  let text: string
  try {
    text = await readFile(cacheFile, 'utf8')
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return { state: 'absent' }
    throw error
  }
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch (error) {
    return { state: 'invalid', problem: `it is not JSON (${messageOf(error)})` }
  }
  const file = AssetChangesFileSchema.safeParse(json)
  return file.success
    ? { state: 'valid', entries: file.data.entries }
    : { state: 'invalid', problem: z.prettifyError(file.error) }
}

/** The kept results; none when the file is absent, or (with a warning) when it cannot be used. */
export async function readAssetChanges(
  cacheFile: string,
  onWarning?: (message: string) => void,
): Promise<AssetChangeEntry[]> {
  let problem: string
  try {
    const content = await readCache(cacheFile)
    if (content.state === 'absent') return []
    if (content.state === 'valid') return [...content.entries]
    problem = content.problem
  } catch (error) {
    problem = messageOf(error)
  }
  onWarning?.(`the asset comparisons kept in ${cacheFile} are ignored: ${problem}`)
  return []
}

/** A version of Mojang's catalog: its id and the SHA-1 of its version file. */
export interface CatalogFile {
  readonly id: string
  readonly sha1: string
}

/**
 * The kept comparison of `version` that still holds, or null. It holds when it was made under the
 * rules of today (ASSET_DIFF_RULES), from the same two version files (a version Mojang published
 * again is compared again), and against the version a scan would compare it with today (`against`,
 * from minecraft/versionSeries.ts; null when there is none).
 */
export function currentAssetChange(
  entries: readonly AssetChangeEntry[],
  version: CatalogFile,
  against: CatalogFile | null,
): AssetChangeSummary | null {
  if (against === null) return null
  const entry = entries.find((item) => item.summary.version === version.id)
  const holds =
    entry !== undefined &&
    entry.rules === ASSET_DIFF_RULES &&
    entry.versionSha1 === version.sha1.toLowerCase() &&
    entry.summary.against === against.id &&
    entry.againstSha1 === against.sha1.toLowerCase()
  return holds ? entry.summary : null
}

/** Another process may hold the lock for the time of one small write: waited for, up to 5 s. */
async function lockCache(cacheFile: string, onWarning: ((message: string) => void) | undefined): Promise<FileLock> {
  const lockFile = `${cacheFile}.lock`
  for (let attempt = 1; ; attempt++) {
    try {
      return await acquireLock(lockFile, onWarning === undefined ? {} : { onWarning })
    } catch (error) {
      if (!(error instanceof LockHeldError) || attempt >= 50) throw error
      await delay(100)
    }
  }
}

const asideStamp = (date: Date): string => date.toISOString().replace(/[:.]/g, '-')

/**
 * Keeps one comparison, in place of the one of the same version; the others stay. Under the lock of
 * the file, written atomically. A file that cannot be understood is copied aside first (a warning
 * names the copy); one that cannot be read throws and stays as it is.
 */
export async function saveAssetChange(
  cacheFile: string,
  entry: AssetChangeEntry,
  options: { readonly now?: () => Date; readonly onWarning?: ((message: string) => void) | undefined } = {},
): Promise<void> {
  await mkdir(path.dirname(cacheFile), { recursive: true })
  const lock = await lockCache(cacheFile, options.onWarning)
  try {
    const content = await readCache(cacheFile)
    if (content.state === 'invalid') {
      const aside = `${cacheFile}.invalid-${asideStamp(options.now?.() ?? new Date())}`
      await copyFile(cacheFile, aside)
      options.onWarning?.(`${cacheFile} could not be understood (${content.problem}); it is kept as ${aside}`)
    }
    const kept = content.state === 'valid' ? content.entries : []
    const file: AssetChangesFile = AssetChangesFileSchema.parse({
      format: 'mas.asset-changes',
      formatVersion: '1.0',
      entries: [...kept.filter((item) => item.summary.version !== entry.summary.version), entry],
    })
    await atomicWriteFile(cacheFile, `${JSON.stringify(file, null, 2)}\n`)
  } finally {
    await lock.release()
  }
}

// ---- comparisons --------------------------------------------------------------------------------

interface LoadedVersion {
  readonly inventory: AssetInventory
  readonly versionSha1: string
  readonly jarPath: string
}

/**
 * Fetches and reads the versions of one diff or scan. Only the two inventories of the comparison being
 * made are held (about 3 MB each for 26.x): a scan in date order reads each version once. A version
 * that could not be had fails again at once, with the same error, for the rest of the run.
 */
function versionLoader(env: AssetComparisonEnv, onStep: (version: string, step: 'fetching' | 'comparing') => void) {
  let held: LoadedVersion[] = []
  const failures = new Map<string, unknown>()
  const downloaded = { files: 0, bytes: 0 }
  const load = async (version: string): Promise<LoadedVersion> => {
    const known = held.find((item) => item.inventory.version === version)
    if (known !== undefined) return known
    if (failures.has(version)) throw failures.get(version)
    env.signal?.throwIfAborted()
    try {
      onStep(version, 'fetching')
      const files = await env.fetch(version, env.signal)
      downloaded.files += files.downloadedFiles
      downloaded.bytes += files.downloadedBytes
      onStep(version, 'comparing')
      const inventory = await readAssetInventory({
        version,
        jarPath: files.jarPath,
        assetIndexPath: files.assetIndexPath,
        javaMajor: files.javaMajor,
        signal: env.signal,
      })
      const loaded = { inventory, versionSha1: files.versionSha1, jarPath: files.jarPath }
      held.push(loaded)
      return loaded
    } catch (error) {
      if (!(env.signal?.aborted ?? false)) failures.set(version, error)
      throw error
    }
  }
  /** The two versions of one comparison, the older first. */
  const pair = async (against: string, version: string): Promise<[LoadedVersion, LoadedVersion]> => {
    // What this comparison cannot reuse is let go before anything is read.
    held = held.filter((item) => item.inventory.version === against || item.inventory.version === version)
    let older: LoadedVersion
    try {
      older = await load(against)
    } catch (error) {
      if (env.signal?.aborted ?? false) throw error
      throw new Error(
        `Minecraft ${against}, which ${version} is compared with, could not be read: ${messageOf(error)}`,
        {
          cause: error,
        },
      )
    }
    return [older, await load(version)]
  }
  return { pair, downloaded }
}

// ---- image facts (wave U7, D-236) ---------------------------------------------------------------

const isPng = (file: string): boolean => file.toLowerCase().endsWith('.png')

const INDEX_PREFIX = 'index/'

/** The bytes of one asset object of the store, checked against its SHA-1; throws why it cannot be had. */
async function readAssetObject(env: AssetComparisonEnv, hash: string): Promise<Uint8Array> {
  if (env.assetObjectPath === undefined) throw new Error('the asset objects of the store are not read here')
  const objectPath = env.assetObjectPath(hash)
  let size: number
  try {
    size = (await stat(objectPath)).size
  } catch (error) {
    if (errorCode(error) === 'ENOENT') {
      throw new Error(`its asset object ${hash} is not in the store (the version is not installed)`, {
        cause: error,
      })
    }
    throw error
  }
  if (size > MAX_FACTS_FILE_BYTES) {
    throw new Error(`its asset object holds ${size} bytes, more than the ${MAX_FACTS_FILE_BYTES} read here`)
  }
  const bytes = await readFile(objectPath)
  if (createHash('sha1').update(bytes).digest('hex') !== hash) {
    throw new Error(`its asset object ${hash} in the store does not match its SHA-1`)
  }
  return bytes
}

/**
 * Adds the image facts of every PNG file of a diff: both sides decoded one file at a time, from the
 * client jars (opened once each, read in order) and from the store's asset objects for `index/` paths.
 * A side present in its version that cannot be decoded is null and `problem` says why; a cancellation
 * throws. Only the facts of one file are held besides the diff.
 */
async function withImageFacts(
  env: VersionDiffEnv,
  diff: VersionsDiff,
  older: LoadedVersion,
  newer: LoadedVersion,
): Promise<VersionsDiff> {
  const total = diff.files.filter((file) => isPng(file.path)).length
  if (total === 0) return diff
  const readers = new Map<LoadedVersion, Promise<ResourceReader>>()
  // Every entry of the jar: the paths are under assets/ from 1.6, at its root before.
  const readerOf = (side: LoadedVersion): Promise<ResourceReader> => {
    let reader = readers.get(side)
    if (reader === undefined) {
      reader = openResourceReader(side.jarPath, { prefixes: [''] })
      readers.set(side, reader)
    }
    return reader
  }
  const factsOf = async (side: LoadedVersion, file: string): Promise<ImageFacts> => {
    let bytes: Uint8Array
    if (file.startsWith(INDEX_PREFIX)) {
      bytes = await readAssetObject(env, side.inventory.files.get(file) as string)
    } else {
      const reader = await readerOf(side)
      const size = reader.size(file)
      if (size > MAX_FACTS_FILE_BYTES) {
        throw new Error(`the file holds ${size} bytes, more than the ${MAX_FACTS_FILE_BYTES} read here`)
      }
      bytes = await reader.read(file)
    }
    return imageFactsOf(bytes)
  }
  const sideOf = async (side: LoadedVersion, file: string, problems: string[]): Promise<ImageFacts | null> => {
    if (!side.inventory.files.has(file)) return null
    try {
      return await factsOf(side, file)
    } catch (error) {
      env.signal?.throwIfAborted()
      problems.push(`${side.inventory.version}: ${messageOf(error)}`)
      return null
    }
  }
  try {
    let done = 0
    env.onProgress?.({ step: 'images', done, total })
    const files: VersionsDiff['files'] = []
    for (const file of diff.files) {
      if (!isPng(file.path)) {
        files.push(file)
        continue
      }
      env.signal?.throwIfAborted()
      const problems: string[] = []
      const before = await sideOf(older, file.path, problems)
      const after = await sideOf(newer, file.path, problems)
      const both = before !== null && after !== null
      const image: FileImageChange = {
        before,
        after,
        dimensions: both ? (before.width === after.width && before.height === after.height ? 'same' : 'changed') : null,
        transparency: both ? (before.alpha === after.alpha ? 'same' : 'changed') : null,
        problem: problems.length === 0 ? null : problems.join('; '),
      }
      files.push({ ...file, image })
      env.onProgress?.({ step: 'images', done: ++done, total })
    }
    return { ...diff, files }
  } finally {
    for (const reader of readers.values()) {
      await reader.then((opened) => opened.close()).catch(() => undefined)
    }
  }
}

/**
 * What changed in the assets from `against` (older) to `version`, with the image facts of every PNG
 * file (wave U7, D-236). Keeps nothing.
 */
export async function diffVersions(env: VersionDiffEnv, against: string, version: string): Promise<VersionsDiff> {
  if (against === version) throw new Error(`Minecraft ${version} cannot be compared with itself`)
  const order = [against, version]
  const loader = versionLoader(env, (current, step) =>
    env.onProgress?.({ step, done: order.indexOf(current), total: order.length }),
  )
  const [older, newer] = await loader.pair(against, version)
  env.signal?.throwIfAborted()
  const diff = compareAssetInventories(older.inventory, newer.inventory, env.now().toISOString())
  return withImageFacts(env, diff, older, newer)
}

/**
 * Compares each version with the one named beside it, in the order given (oldest first: each version
 * is then read once), and keeps each result as soon as it is made. A comparison that fails is listed
 * in `failed` and the others go on; a cancellation throws, and the results already kept stay.
 */
export async function scanVersions(
  env: VersionScanEnv,
  pairs: readonly AssetComparisonPair[],
  series: string | null,
): Promise<VersionsScan> {
  const total = pairs.length
  let done = 0
  const report = (current: VersionScanProgress['current']) => env.onProgress?.({ done, total, current })
  const loader = versionLoader(env, (version, step) => report({ version, step }))
  const results: AssetChangeSummary[] = []
  const failed: VersionsScan['failed'] = []
  report(null)
  for (const { version, against } of pairs) {
    env.signal?.throwIfAborted()
    try {
      if (against === null) throw new Error(`no earlier release or snapshot to compare Minecraft ${version} with`)
      const [older, newer] = await loader.pair(against, version)
      env.signal?.throwIfAborted()
      const { summary } = compareAssetInventories(older.inventory, newer.inventory, env.now().toISOString())
      const entry: AssetChangeEntry = {
        summary: AssetChangeSummarySchema.parse(summary),
        rules: ASSET_DIFF_RULES,
        versionSha1: newer.versionSha1,
        againstSha1: older.versionSha1,
      }
      try {
        await saveAssetChange(env.cacheFile, entry, { now: env.now, onWarning: env.onWarning })
      } catch (error) {
        throw new Error(`Minecraft ${version} was compared but the result could not be kept: ${messageOf(error)}`, {
          cause: error,
        })
      }
      results.push(summary)
    } catch (error) {
      env.signal?.throwIfAborted()
      failed.push({ version, message: messageOf(error) })
    }
    done++
    report(null)
  }
  return {
    schema: 1,
    series,
    results,
    failed,
    downloadedFiles: loader.downloaded.files,
    downloadedBytes: loader.downloaded.bytes,
  }
}
