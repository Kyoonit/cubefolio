// Version catalog: Mojang's version_manifest_v2.json, read through the Downloader (official hosts
// only), validated, and cached on the disk with a validity time. Offline, the last saved copy is
// used with a dated warning.
import { mkdir, readFile, stat } from 'node:fs/promises'
import { dirname } from 'node:path'
import { z } from 'zod'
import { atomicWriteFile, errorCode } from '../platform/atomicWrite.ts'
import { createLogger, type Logger } from '../platform/logger.ts'
import {
  VERSION_TYPES,
  type CatalogSnapshot,
  type CatalogVersion,
  type Downloader,
  type VersionCatalog,
  type VersionType,
} from './types.ts'

export const VERSION_MANIFEST_URL = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json'

/** A cached manifest younger than this is used without asking the network: 10 minutes. */
export const DEFAULT_CATALOG_TTL_MS = 10 * 60 * 1000

/** Neither the network nor a usable cache could provide the manifest. */
export class CatalogUnavailableError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'CatalogUnavailableError'
  }
}

// Mojang's own format (not ours): unknown fields are ignored, entries are checked one by one so
// that a single new or odd entry never hides the others.
const manifestSchema = z.object({
  latest: z.object({ release: z.string().min(1), snapshot: z.string().min(1) }),
  versions: z.array(z.unknown()),
})

const entrySchema = z.object({
  id: z.string().min(1),
  type: z.string(),
  url: z.string().min(1),
  sha1: z.string().regex(/^[0-9a-f]{40}$/i),
  releaseTime: z.string().refine((value) => !Number.isNaN(Date.parse(value)), 'not a date'),
})

const KNOWN_TYPES: ReadonlySet<string> = new Set(VERSION_TYPES)

interface ParsedManifest {
  readonly latest: { readonly release: string; readonly snapshot: string }
  readonly versions: readonly CatalogVersion[]
}

function parseManifest(text: string, logger: Logger): ParsedManifest {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch (error) {
    throw new Error('the version manifest is not valid JSON', { cause: error })
  }
  const manifest = manifestSchema.safeParse(json)
  if (!manifest.success) {
    throw new Error(`the version manifest has an unexpected shape: ${z.prettifyError(manifest.error)}`)
  }
  const versions: CatalogVersion[] = []
  for (const raw of manifest.data.versions) {
    const entry = entrySchema.safeParse(raw)
    if (!entry.success) {
      logger.warn('version manifest entry ignored: malformed', { entry: raw, problem: z.prettifyError(entry.error) })
      continue
    }
    if (!KNOWN_TYPES.has(entry.data.type)) {
      logger.warn('version manifest entry ignored: unknown type', { id: entry.data.id, type: entry.data.type })
      continue
    }
    versions.push({
      id: entry.data.id,
      type: entry.data.type as VersionType,
      url: entry.data.url,
      sha1: entry.data.sha1.toLowerCase(),
      releaseTime: entry.data.releaseTime,
    })
  }
  if (versions.length === 0) throw new Error('the version manifest lists no usable version')
  return { latest: manifest.data.latest, versions }
}

export interface VersionCatalogOptions {
  readonly downloader: Pick<Downloader, 'fetchText'>
  /** Where the copy of the manifest is kept (<data>/catalog/version_manifest_v2.json). */
  readonly cacheFile: string
  /** Default: DEFAULT_CATALOG_TTL_MS. */
  readonly ttlMs?: number
  readonly now?: () => Date
  readonly logger?: Logger
}

function formatUtc(date: Date): string {
  return `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`
}

function formatAge(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000)
  if (minutes < 1) return 'less than a minute old'
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} old`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return `${hours} hour${hours === 1 ? '' : 's'} old`
  const days = Math.floor(hours / 24)
  return `${days} days old`
}

export function createVersionCatalog(options: VersionCatalogOptions): VersionCatalog {
  const ttlMs = options.ttlMs ?? DEFAULT_CATALOG_TTL_MS
  const now = options.now ?? (() => new Date())
  const logger = options.logger ?? createLogger({ scope: 'minecraft.catalog', sink: () => {} })

  /** The cached copy and its date, or null when absent or unusable. */
  async function readCache(): Promise<{ manifest: ParsedManifest; savedAt: Date } | null> {
    try {
      const [text, info] = await Promise.all([readFile(options.cacheFile, 'utf8'), stat(options.cacheFile)])
      return { manifest: parseManifest(text, logger), savedAt: info.mtime }
    } catch (error) {
      if (errorCode(error) !== 'ENOENT')
        logger.warn('version manifest cache unusable', { file: options.cacheFile, error })
      return null
    }
  }

  async function load(
    loadOptions: { readonly refresh?: boolean; readonly signal?: AbortSignal } = {},
  ): Promise<CatalogSnapshot> {
    const cached = await readCache()
    if (cached !== null && loadOptions.refresh !== true && now().getTime() - cached.savedAt.getTime() < ttlMs) {
      return { source: 'cache', fetchedAt: cached.savedAt, warning: null, ...cached.manifest }
    }

    let failure: unknown
    try {
      const text = await options.downloader.fetchText(
        VERSION_MANIFEST_URL,
        loadOptions.signal === undefined ? {} : { signal: loadOptions.signal },
      )
      const manifest = parseManifest(text, logger)
      try {
        await mkdir(dirname(options.cacheFile), { recursive: true })
        await atomicWriteFile(options.cacheFile, text)
      } catch (error) {
        logger.warn('could not save the version manifest cache', { file: options.cacheFile, error })
      }
      return { source: 'network', fetchedAt: now(), warning: null, ...manifest }
    } catch (error) {
      if (loadOptions.signal?.aborted === true) throw error
      failure = error
    }

    const reason = failure instanceof Error ? failure.message : String(failure)
    if (cached === null) {
      throw new CatalogUnavailableError(
        `The Minecraft version list is unavailable: it could not be downloaded (${reason}) and no saved copy exists. ` +
          'Connect to the internet and try again.',
        { cause: failure },
      )
    }
    const age = formatAge(now().getTime() - cached.savedAt.getTime())
    const warning =
      `Could not refresh the Minecraft version list (${reason}). Showing the copy saved on ` +
      `${formatUtc(cached.savedAt)} (${age}); newer versions may be missing.`
    logger.warn('version manifest served from the cache', { savedAt: cached.savedAt.toISOString(), reason })
    return { source: 'cache', fetchedAt: cached.savedAt, warning, ...cached.manifest }
  }

  return { load }
}

/**
 * Versions to offer: releases only by default; with `snapshots`, also snapshots (which covers
 * pre-releases and release candidates in Mojang's manifest). Order is kept (newest first).
 */
export function selectVersions(
  snapshot: CatalogSnapshot,
  options: { readonly snapshots?: boolean } = {},
): CatalogVersion[] {
  return snapshot.versions.filter(
    (version) => version.type === 'release' || (options.snapshots === true && version.type === 'snapshot'),
  )
}

/** The entry with this exact id, whatever its type. */
export function findVersion(snapshot: CatalogSnapshot, id: string): CatalogVersion | undefined {
  return snapshot.versions.find((version) => version.id === id)
}
