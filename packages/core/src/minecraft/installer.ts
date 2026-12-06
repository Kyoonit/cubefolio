// Verified installation of a game version in the shared store (<data>/minecraft/, the official
// layout: versions/, libraries/, assets/). Every file goes through Downloader.ensure, so every file
// comes from an official host and is checked against its SHA-1. This file does not import @xmcl:
// what xmcl computes (inherited version, library list, natives) comes in through the InstallPlanner.
import { access, readFile, stat } from 'node:fs/promises'
import { z } from 'zod'
import type { Logger } from '../platform/logger.ts'
import { safeJoin } from '../platform/safePath.ts'
import { javaRequirementOf } from './javaRuntimes.ts'
import { findLoaderProfile, installLoaderProfile, type LoaderProfile } from './loaderInstaller.ts'
import { installNeoForgeProfile, readNeoForgeInstallState, type NeoForgeProcessorRunner } from './neoforgeInstaller.ts'
import type {
  CatalogVersion,
  DownloadItem,
  DownloadOptions,
  DownloadReport,
  Downloader,
  InstallReport,
  InstallStatus,
  InstalledGame,
  JavaRuntimes,
  LoaderSpec,
} from './types.ts'

export const ASSET_OBJECTS_URL = 'https://resources.download.minecraft.net'

/** One file to download, as the planner (xmcl) resolved it. `sha1` is '' when the source gave none. */
export interface PlannedDownload {
  readonly urls: readonly string[]
  readonly sha1: string
  /** Absent when unknown. */
  readonly size?: number
}

export interface PlannedLibrary extends PlannedDownload {
  /** Maven coordinates, with the classifier for natives: "org.lwjgl.lwjgl:lwjgl-platform:2.9.4:natives-windows". */
  readonly name: string
  /** Path under <store>/libraries/, from the manifest or the coordinates. */
  readonly relativePath: string
}

/** Everything a launchable version needs from the network, resolved from the store's version files. */
export interface InstallPlan {
  /** The vanilla version whose jar the client runs on. */
  readonly minecraftVersion: string
  readonly client: PlannedDownload | null
  readonly libraries: readonly PlannedLibrary[]
  readonly assetIndex: (PlannedDownload & { readonly id: string }) | null
  readonly logConfig: (PlannedDownload & { readonly id: string }) | null
}

/** Implemented with @xmcl in minecraftRuntime.ts: reads the version file (and its parent) from the store. */
export interface InstallPlanner {
  plan(versionId: string): Promise<InstallPlan>
}

export interface InstallerDeps {
  /** <data>/minecraft */
  readonly storeDir: string
  readonly downloader: Downloader
  /** The catalog entry (URL and SHA-1 of the version file) of a vanilla version. Throws when unknown. */
  readonly resolveVersion: (gameVersion: string) => Promise<CatalogVersion>
  readonly planner: InstallPlanner
  readonly logger?: Logger
  /**
   * Wave U6C (D-233): the Java runtimes, for NeoForge's installer processors (the version's Mojang
   * runtime). Not used by the other loaders; a NeoForge install without them is refused.
   */
  readonly javaRuntimes?: JavaRuntimes
  /** Runs a NeoForge processor (default: spawned Java). Tests replace it. */
  readonly runProcessor?: NeoForgeProcessorRunner
}

export class MissingChecksumError extends Error {
  readonly library: string

  constructor(library: string, message: string) {
    super(message)
    this.name = 'MissingChecksumError'
    this.library = library
  }
}

const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/
const SHA1 = /^[0-9a-f]{40}$/

function safeSegment(value: string, what: string): string {
  if (!SAFE_SEGMENT.test(value)) throw new Error(`unsafe ${what}: ${JSON.stringify(value)}`)
  return value
}

/** Every path of the store, joined safely: the names come from manifests, not from us. */
export function storePaths(storeDir: string) {
  return {
    versionJson: (id: string) => safeJoin(storeDir, 'versions', safeSegment(id, 'version id'), `${id}.json`),
    clientJar: (id: string) => safeJoin(storeDir, 'versions', safeSegment(id, 'version id'), `${id}.jar`),
    library: (relativePath: string) => safeJoin(storeDir, 'libraries', relativePath),
    assetIndex: (id: string) => safeJoin(storeDir, 'assets', 'indexes', `${safeSegment(id, 'asset index id')}.json`),
    assetObject: (hash: string) => safeJoin(storeDir, 'assets', 'objects', hash.slice(0, 2), hash),
    logConfig: (id: string) => safeJoin(storeDir, 'assets', 'log_configs', safeSegment(id, 'log config id')),
  }
}

const AssetIndexFile = z.object({
  objects: z.record(z.string(), z.object({ hash: z.string().regex(SHA1), size: z.number().int().nonnegative() })),
})

/** The objects of an asset index file (hash and size), for download and for status. */
export async function readAssetObjects(indexPath: string): Promise<{ hash: string; size: number }[]> {
  const parsed = AssetIndexFile.parse(JSON.parse(await readFile(indexPath, 'utf8')))
  const unique = new Map<string, number>()
  for (const object of Object.values(parsed.objects)) unique.set(object.hash, object.size)
  return [...unique].map(([hash, size]) => ({ hash, size }))
}

const coordinate = (name: string) => name.split(':').slice(0, 3).join(':')

/**
 * Gives each library a SHA-1 and its own repository first:
 *  1. the one the planner got from the version file;
 *  2. the one the loader profile lists for it;
 *  3. the `.sha1` file published next to it on the same official Maven repository;
 *  4. otherwise a MissingChecksumError: an unverifiable file is never installed.
 * The profile's repository comes first in the sources because xmcl forgets it for natives.
 */
export async function resolveLibraryItems(
  libraries: readonly PlannedLibrary[],
  profile: LoaderProfile | null,
  downloader: Downloader,
  storeDir: string,
  signal?: AbortSignal,
): Promise<DownloadItem[]> {
  const fromProfile = new Map<string, { sha1?: string; size?: number; repo?: string }>()
  for (const library of profile?.libraries ?? []) {
    const entry: { sha1?: string; size?: number; repo?: string } = {}
    if (library.sha1 !== undefined) entry.sha1 = library.sha1.toLowerCase()
    if (library.size !== undefined) entry.size = library.size
    if (library.url !== undefined) entry.repo = library.url
    fromProfile.set(library.name, entry)
    fromProfile.set(coordinate(library.name), entry)
  }
  const paths = storePaths(storeDir)
  const items: DownloadItem[] = []
  for (const library of libraries) {
    const listed = fromProfile.get(library.name) ?? fromProfile.get(coordinate(library.name))
    const urls: string[] = []
    if (listed?.repo !== undefined) {
      const base = listed.repo.endsWith('/') ? listed.repo : `${listed.repo}/`
      urls.push(new URL(library.relativePath, base).href)
    }
    for (const url of library.urls) if (!urls.includes(url)) urls.push(url)

    let sha1 = library.sha1.toLowerCase()
    if (!SHA1.test(sha1)) sha1 = listed?.sha1 ?? ''
    if (!SHA1.test(sha1)) sha1 = await checksumNextToFile(library, urls, downloader, signal)
    const size = library.size !== undefined && library.size >= 0 ? library.size : listed?.size
    items.push({ path: paths.library(library.relativePath), urls, sha1, ...(size === undefined ? {} : { size }) })
  }
  return items
}

async function checksumNextToFile(
  library: PlannedLibrary,
  urls: readonly string[],
  downloader: Downloader,
  signal: AbortSignal | undefined,
): Promise<string> {
  const failures: string[] = []
  for (const url of urls) {
    try {
      const text = await downloader.fetchText(`${url}.sha1`, signal === undefined ? {} : { signal })
      const token = /^\s*([0-9a-f]{40})(?![0-9a-f])/i.exec(text)?.[1]
      if (token !== undefined) return token.toLowerCase()
      failures.push(`${url}.sha1: not a SHA-1`)
    } catch (error) {
      failures.push(`${url}.sha1: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  throw new MissingChecksumError(
    library.name,
    `library ${library.name} has no SHA-1 in its profile and none is published next to it; refusing to install an unverifiable file (${failures.join('; ')})`,
  )
}

function add(total: DownloadReport, report: DownloadReport): DownloadReport {
  return {
    downloadedFiles: total.downloadedFiles + report.downloadedFiles,
    downloadedBytes: total.downloadedBytes + report.downloadedBytes,
    keptFiles: total.keptFiles + report.keptFiles,
  }
}

function itemOf(file: string, download: PlannedDownload, what: string): DownloadItem {
  const sha1 = download.sha1.toLowerCase()
  if (!SHA1.test(sha1))
    throw new MissingChecksumError(what, `${what} has no SHA-1: refusing to install an unverifiable file`)
  return {
    path: file,
    urls: [...download.urls],
    sha1,
    ...(download.size === undefined || download.size < 0 ? {} : { size: download.size }),
  }
}

/**
 * Installs `gameVersion` and its loader profile, with everything they need, and returns what was
 * fetched and what was already there. Safe to run again: verified files are left untouched.
 */
export async function installGame(
  deps: InstallerDeps,
  gameVersion: string,
  loader: LoaderSpec,
  options: DownloadOptions = {},
): Promise<InstallReport> {
  const started = Date.now()
  const { storeDir, downloader } = deps
  const paths = storePaths(storeDir)
  const signal = options.signal === undefined ? {} : { signal: options.signal }
  const phase = (name: string): DownloadOptions => ({ ...options, phase: name })
  let report: DownloadReport = { downloadedFiles: 0, downloadedBytes: 0, keptFiles: 0 }

  // 1. The vanilla version file, with the SHA-1 of Mojang's catalog.
  const catalog = await deps.resolveVersion(gameVersion)
  const versionFile = paths.versionJson(gameVersion)
  report = add(
    report,
    await downloader.ensure(
      [{ path: versionFile, urls: [catalog.url], sha1: catalog.sha1.toLowerCase() }],
      phase('version'),
    ),
  )
  const javaRequirement = javaRequirementOf(JSON.parse(await readFile(versionFile, 'utf8')))

  // 2. The loader profile (already there: reused without any request). NeoForge (wave U6C, D-233): its
  // installer, libraries and processors (neoforgeInstaller.ts), every file counted in the report.
  let installedProfile: { readonly profileId: string; readonly profile: LoaderProfile; readonly reused: boolean }
  if (loader.kind === 'neoforge') {
    const neoforge = await installNeoForgeProfile({
      storeDir,
      downloader,
      gameVersion,
      loader,
      javaRuntimes: deps.javaRuntimes,
      runProcessor: deps.runProcessor,
      download: options,
      logger: deps.logger,
    })
    installedProfile = neoforge
    report = add(report, neoforge.report)
  } else {
    installedProfile = await installLoaderProfile({
      storeDir,
      downloader,
      gameVersion,
      loader,
      ...signal,
      ...(deps.logger === undefined ? {} : { logger: deps.logger }),
    })
    if (installedProfile.reused) report = add(report, { downloadedFiles: 0, downloadedBytes: 0, keptFiles: 1 })
    else report = add(report, { downloadedFiles: 1, downloadedBytes: 0, keptFiles: 0 })
  }
  const profileId = installedProfile.profileId

  // 3. What the profile (and its parent) need.
  const plan = await deps.planner.plan(profileId)
  if (plan.minecraftVersion !== gameVersion) {
    throw new Error(`the profile ${profileId} runs Minecraft ${plan.minecraftVersion}, not ${gameVersion}`)
  }
  if (plan.client === null) throw new Error(`Minecraft ${gameVersion} has no client download`)
  report = add(
    report,
    await downloader.ensure(
      [itemOf(paths.clientJar(gameVersion), plan.client, `client jar ${gameVersion}`)],
      phase('client'),
    ),
  )
  const libraryItems = await resolveLibraryItems(
    plan.libraries,
    installedProfile.profile,
    downloader,
    storeDir,
    options.signal,
  )
  report = add(report, await downloader.ensure(libraryItems, phase('libraries')))

  // 4. Asset index and log configuration, then the asset objects the index lists.
  const metadata: DownloadItem[] = []
  if (plan.logConfig !== null) {
    metadata.push(itemOf(paths.logConfig(plan.logConfig.id), plan.logConfig, `log config ${plan.logConfig.id}`))
  }
  if (plan.assetIndex !== null) {
    metadata.push(itemOf(paths.assetIndex(plan.assetIndex.id), plan.assetIndex, `asset index ${plan.assetIndex.id}`))
  }
  report = add(report, await downloader.ensure(metadata, phase('assets-index')))
  if (plan.assetIndex !== null) {
    const objects = await readAssetObjects(paths.assetIndex(plan.assetIndex.id))
    const items: DownloadItem[] = objects.map((object) => ({
      path: paths.assetObject(object.hash),
      urls: [`${ASSET_OBJECTS_URL}/${object.hash.slice(0, 2)}/${object.hash}`],
      sha1: object.hash,
      size: object.size,
    }))
    report = add(report, await downloader.ensure(items, phase('assets')))
  }

  const game: InstalledGame = {
    gameVersion,
    profileId,
    loader: { kind: loader.kind, version: loader.version },
    javaComponent: javaRequirement.component,
    javaMajor: javaRequirement.majorVersion,
  }
  deps.logger?.info('game installed', { gameVersion, profileId, ...report })
  return { game, durationMs: Date.now() - started, ...report }
}

async function exists(file: string, size?: number): Promise<boolean> {
  const info = await stat(file).catch(() => null)
  if (info === null || !info.isFile()) return false
  return size === undefined || size < 0 || info.size === size
}

async function countPresent(files: readonly { path: string; size?: number }[]): Promise<number> {
  let present = 0
  // Bounded batches: thousands of stat calls at once would open too many handles.
  for (let i = 0; i < files.length; i += 256) {
    const results = await Promise.all(files.slice(i, i + 256).map((file) => exists(file.path, file.size)))
    present += results.filter(Boolean).length
  }
  return present
}

/** What is in the store for this version, by existence and size only: no network, no hashing. */
export async function readInstallStatus(
  deps: InstallerDeps,
  gameVersion: string,
  loader: LoaderSpec,
): Promise<InstallStatus> {
  const paths = storePaths(deps.storeDir)
  const versionFilePath = paths.versionJson(gameVersion)
  const versionFile = await access(versionFilePath).then(
    () => true,
    () => false,
  )
  let javaComponent: string | null = null
  if (versionFile) {
    try {
      javaComponent = javaRequirementOf(JSON.parse(await readFile(versionFilePath, 'utf8'))).component
    } catch {
      javaComponent = null
    }
  }
  let profile = versionFile ? await findLoaderProfile(deps.storeDir, gameVersion, loader, deps.logger) : null
  // NeoForge (D-233): the profile counts once its record says the processors ran and every file it
  // names (installer, libraries, mappings, outputs) is present with its size.
  let neoforgeFiles: { present: number; total: number } | null = null
  if (profile !== null && loader.kind === 'neoforge') {
    const state = await readNeoForgeInstallState(deps.storeDir, gameVersion, loader)
    if (!state.recorded) profile = null
    else neoforgeFiles = state
  }

  let clientJar = false
  let libraries: InstallStatus['libraries'] = null
  let assets: InstallStatus['assets'] = null
  if (versionFile && profile !== null) {
    try {
      const plan = await deps.planner.plan(profile.profileId)
      clientJar = plan.client !== null && (await exists(paths.clientJar(gameVersion), plan.client.size))
      const files = plan.libraries.map((library) => ({
        path: paths.library(library.relativePath),
        ...(library.size === undefined || library.size < 0 ? {} : { size: library.size }),
      }))
      libraries = { present: await countPresent(files), total: files.length }
      if (neoforgeFiles !== null) {
        libraries = {
          present: libraries.present + neoforgeFiles.present,
          total: libraries.total + neoforgeFiles.total,
        }
      }
      if (plan.assetIndex !== null && (await exists(paths.assetIndex(plan.assetIndex.id)))) {
        const objects = await readAssetObjects(paths.assetIndex(plan.assetIndex.id))
        const present = await countPresent(objects.map((o) => ({ path: paths.assetObject(o.hash), size: o.size })))
        assets = { present, total: objects.length }
      }
    } catch (error) {
      deps.logger?.warn('install status: the version files could not be read', { gameVersion, error })
    }
  }
  const complete =
    versionFile &&
    clientJar &&
    profile !== null &&
    libraries !== null &&
    libraries.present === libraries.total &&
    assets !== null &&
    assets.present === assets.total
  return {
    gameVersion,
    versionFile,
    clientJar,
    loaderProfile: profile !== null,
    libraries,
    assets,
    javaComponent,
    complete,
  }
}

/**
 * The install state of `mas versions list`, `mas versions status` and the window's list: partial
 * once an install has begun (loader profile, libraries or asset objects). The version file and the
 * client jar alone are what a check of asset changes fetches into the store (D-159): an install finds
 * them again, but they do not make the version partly installed.
 */
export function installStateOf(status: InstallStatus): 'complete' | 'partial' | 'absent' {
  if (status.complete) return 'complete'
  const begun = status.loaderProfile || (status.libraries?.present ?? 0) > 0 || (status.assets?.present ?? 0) > 0
  return begun ? 'partial' : 'absent'
}
