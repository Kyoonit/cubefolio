// What a comparison of assets needs of one version (wave U4, D-159): its version file and its client
// jar in the shared store, where an installation would put them and find them again, and its asset
// index. Every file goes through the Downloader (official hosts only, SHA-1 checked); what is already
// there and right is kept, so only what is missing is downloaded. Nothing else of the version (loader,
// libraries, sounds, Java) is fetched.
//
// The asset index is kept by its SHA-1 under <data>/catalog/asset-indexes/, not in the store's
// assets/indexes/<id>.json: Mojang gives one index id to several versions with different contents
// (index 36 changes between snapshots of 26.4), and an installed version must keep its own.
import { readFile } from 'node:fs/promises'
import { z } from 'zod'
import { safeJoin } from '../platform/safePath.ts'
import { storePaths } from './installer.ts'
import { javaRequirementOf } from './javaRuntimes.ts'
import type { CatalogVersion, DownloadItem, DownloadOptions, Downloader } from './types.ts'

/** <data>/catalog/asset-indexes/<sha1>.json */
export const ASSET_INDEXES_FOLDER = 'asset-indexes'

export interface VersionAssetsDeps {
  /** <data>/minecraft */
  readonly storeDir: string
  /** <data>/catalog */
  readonly catalogDir: string
  readonly downloader: Pick<Downloader, 'ensure'>
  /** The catalog entry of a version (URL and SHA-1 of its version file). Throws when unknown. */
  readonly resolveVersion: (gameVersion: string) => Promise<CatalogVersion>
}

/** The files of one version, present and verified. */
export interface VersionAssets {
  readonly version: string
  /** SHA-1 of the version file, from Mojang's catalog. */
  readonly versionSha1: string
  readonly jarPath: string
  readonly assetIndexPath: string
  /** The Java major version the version file asks for (8 when it names none). */
  readonly javaMajor: number
  /** What this call downloaded (0 when everything was already there). */
  readonly downloadedFiles: number
  readonly downloadedBytes: number
}

const SHA1 = /^[0-9a-f]{40}$/

const DownloadSchema = z.object({ url: z.url(), sha1: z.string().regex(SHA1), size: z.int().min(0) })
type Download = z.infer<typeof DownloadSchema>

// Mojang's version file: only what is read here, every other field ignored.
const VersionFileSchema = z.object({ downloads: z.object({ client: DownloadSchema }), assetIndex: DownloadSchema })

const itemOf = (file: string, download: Download): DownloadItem => ({
  path: file,
  urls: [download.url],
  sha1: download.sha1,
  size: download.size,
})

/**
 * Makes the version file, the client jar and the asset index of `version` present and verified, and
 * says where they are. Throws UnknownVersionError (resolveVersion) for a version Mojang does not
 * list, an Error for an id the store cannot hold or a version file without client or index, and
 * DownloadError when a file cannot be had.
 */
export async function fetchVersionAssets(
  deps: VersionAssetsDeps,
  version: string,
  options: Pick<DownloadOptions, 'signal' | 'onProgress'> = {},
): Promise<VersionAssets> {
  options.signal?.throwIfAborted()
  const paths = storePaths(deps.storeDir)
  // Ids the store cannot hold ("1.14 Pre-Release 1") are refused before any request.
  const versionPath = paths.versionJson(version)
  const jarPath = paths.clientJar(version)
  const catalog = await deps.resolveVersion(version)
  const versionSha1 = catalog.sha1.toLowerCase()
  let downloadedFiles = 0
  let downloadedBytes = 0
  const ensure = async (item: DownloadItem, phase: string): Promise<void> => {
    const report = await deps.downloader.ensure([item], { ...options, phase })
    downloadedFiles += report.downloadedFiles
    downloadedBytes += report.downloadedBytes
  }

  await ensure({ path: versionPath, urls: [catalog.url], sha1: versionSha1 }, 'version')
  const json: unknown = JSON.parse(await readFile(versionPath, 'utf8'))
  const file = VersionFileSchema.safeParse(json)
  if (!file.success) {
    throw new Error(
      `the version file of Minecraft ${version} names no client jar or asset index: ${z.prettifyError(file.error)}`,
    )
  }
  const javaMajor = javaRequirementOf(json).majorVersion
  await ensure(itemOf(jarPath, file.data.downloads.client), 'client')
  const index = file.data.assetIndex
  const assetIndexPath = safeJoin(deps.catalogDir, ASSET_INDEXES_FOLDER, `${index.sha1}.json`)
  await ensure(itemOf(assetIndexPath, index), 'assets-index')
  return { version, versionSha1, jarPath, assetIndexPath, javaMajor, downloadedFiles, downloadedBytes }
}
