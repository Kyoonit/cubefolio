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
  type VersionsDiff,
  type VersionsScan,
} from '@mas/contracts'
import { copyFile, mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { atomicWriteFile, errorCode } from '../platform/atomicWrite.ts'
import { acquireLock, LockHeldError, type FileLock } from '../platform/lock.ts'
import {
  ASSET_DIFF_RULES,
  compareAssetInventories,
  readAssetInventory,
  type AssetInventory,
} from '../resources/assetDiff.ts'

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
      const loaded = { inventory, versionSha1: files.versionSha1 }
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

/** What changed in the assets from `against` (older) to `version`. Keeps nothing. */
export async function diffVersions(env: AssetComparisonEnv, against: string, version: string): Promise<VersionsDiff> {
  if (against === version) throw new Error(`Minecraft ${version} cannot be compared with itself`)
  const loader = versionLoader(env, () => undefined)
  const [older, newer] = await loader.pair(against, version)
  env.signal?.throwIfAborted()
  return compareAssetInventories(older.inventory, newer.inventory, env.now().toISOString())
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
