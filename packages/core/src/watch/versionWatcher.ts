// Detection of a new Minecraft release (wave 06, section 6.10): `latest.release` of Mojang's
// version manifest against the version of each current collection. The manifest is read through
// the version catalog (official host, cached copy offline); no game file is downloaded and
// nothing is changed (I-6): updating a collection stays the owner's decision.
import type { AgentCatalog } from '../minecraft/agentCatalog.ts'
import type { CatalogSnapshot, VersionCatalog } from '../minecraft/types.ts'
import { findVersion } from '../minecraft/versionCatalog.ts'

/**
 * `up-to-date`: a current collection at the latest release (or at a later version of the
 * manifest). `behind`: a current collection at any other version. `not-tracked`: a collection of
 * another kind (historical, snapshot, custom), which keeps its version.
 */
export const COLLECTION_WATCH_STATUSES = ['up-to-date', 'behind', 'not-tracked'] as const
export type CollectionWatchStatus = (typeof COLLECTION_WATCH_STATUSES)[number]

/** The collection kind whose version follows the latest release (ASSET_FORMAT.md, A.5). */
export const TRACKED_COLLECTION_KIND = 'current'

export interface WatchedCollection {
  readonly id: string
  readonly kind: string
  readonly minecraftVersion: string
}

export interface CollectionWatch {
  readonly id: string
  readonly minecraftVersion: string
  readonly status: CollectionWatchStatus
  /** The latest release has a capture agent (agentCatalog): an update of the collection can be rendered. */
  readonly supported: boolean
}

export interface VersionWatchResult {
  readonly latestRelease: string
  /** When the check ran, ISO 8601. */
  readonly checkedAt: string
  /** `cache`: Mojang could not be reached and the copy saved earlier was read (see `warning`). */
  readonly source: CatalogSnapshot['source']
  /** When the manifest that was read had been fetched, ISO 8601. */
  readonly manifestFetchedAt: string
  /** Says how old the manifest is when it comes from the cache after a network failure; null otherwise. */
  readonly warning: string | null
  /** The latest release has a capture agent. */
  readonly latestSupported: boolean
  /** One per collection, in the order given. */
  readonly collections: readonly CollectionWatch[]
}

export interface VersionWatcherDeps {
  /** The version catalog of the Minecraft services (minecraft/services.ts). */
  readonly catalog: Pick<VersionCatalog, 'load'>
  readonly agents: Pick<AgentCatalog, 'supportedVersions'>
  readonly now?: () => Date
}

export interface VersionWatchOptions {
  readonly signal?: AbortSignal
}

/** `version` comes after `latest` in the manifest (a later release time); false when either is unknown. */
function isLater(snapshot: CatalogSnapshot, version: string, latest: string): boolean {
  const entry = findVersion(snapshot, version)
  const latestEntry = findVersion(snapshot, latest)
  if (entry === undefined || latestEntry === undefined) return false
  return Date.parse(entry.releaseTime) > Date.parse(latestEntry.releaseTime)
}

/**
 * Reads `latest.release` from Mojang's version manifest (asked to the network, the saved copy when
 * offline, with its warning) and compares it with the version of each current collection. Throws
 * the catalog's error (CatalogUnavailableError) when neither the network nor a saved copy can give
 * the manifest. Downloads nothing else, writes nothing.
 */
export async function checkLatestRelease(
  deps: VersionWatcherDeps,
  collections: readonly WatchedCollection[],
  options: VersionWatchOptions = {},
): Promise<VersionWatchResult> {
  const now = deps.now ?? (() => new Date())
  const snapshot = await deps.catalog.load({
    refresh: true,
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  })
  const latestRelease = snapshot.latest.release
  const latestSupported = deps.agents.supportedVersions().includes(latestRelease)
  const statusOf = (collection: WatchedCollection): CollectionWatchStatus => {
    if (collection.kind !== TRACKED_COLLECTION_KIND) return 'not-tracked'
    if (collection.minecraftVersion === latestRelease) return 'up-to-date'
    return isLater(snapshot, collection.minecraftVersion, latestRelease) ? 'up-to-date' : 'behind'
  }
  return {
    latestRelease,
    checkedAt: now().toISOString(),
    source: snapshot.source,
    manifestFetchedAt: snapshot.fetchedAt.toISOString(),
    warning: snapshot.warning,
    latestSupported,
    collections: collections.map((collection) => ({
      id: collection.id,
      minecraftVersion: collection.minecraftVersion,
      status: statusOf(collection),
      supported: latestSupported,
    })),
  }
}
