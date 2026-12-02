// What the mas-asset:// protocol asks the engine (wave 07; wave 08): the folder of a collection
// (`paths.folder`) and of a game session (`paths.session`), kept a little while so that a screen of
// images asks once per folder, not once per image; and the thumbnail of an image
// (`thumbnails.ensure`), asked each time, since the engine says whether it is still current. Entries
// expire, and the caches are cleared when the library changes (another folder, a collection
// written, an engine restart). An engine that cannot answer makes the protocol answer 503.
import type { EngineReply } from './engineHost.ts'
import { AssetEngineUnavailableError } from './assetProtocol.ts'

export const FOLDER_CACHE_TTL_MS = 30_000
export const FOLDER_CACHE_SIZE = 64

export interface FolderCache {
  /** The folder; null when the engine knows no such collection or session. */
  readonly get: (id: string) => Promise<string | null>
  readonly clear: () => void
}

/** The result of a reply, null for a refusal; throws while the engine is away. */
function resultOf(reply: EngineReply): unknown {
  if (reply.ok) return reply.result
  if (reply.error.code === 'engine-unavailable' || reply.error.code === 'engine-crashed') {
    throw new AssetEngineUnavailableError(reply.error.message)
  }
  return null
}

function folderOf(result: unknown): string | null {
  const folder = (result as { path?: unknown } | null)?.path
  return typeof folder === 'string' && folder !== '' ? folder : null
}

/** A bounded cache of folders by id; a null answer is not kept (the folder may appear). */
function createCache(lookup: (id: string) => Promise<string | null>, now: () => number): FolderCache {
  const entries = new Map<string, { readonly folder: string; readonly at: number }>()
  return {
    async get(id) {
      const cached = entries.get(id)
      if (cached !== undefined && now() - cached.at < FOLDER_CACHE_TTL_MS) return cached.folder
      entries.delete(id)
      const folder = await lookup(id)
      if (folder === null) return null
      entries.set(id, { folder, at: now() })
      while (entries.size > FOLDER_CACHE_SIZE) {
        const oldest = entries.keys().next().value
        if (oldest === undefined) break
        entries.delete(oldest)
      }
      return folder
    },
    clear() {
      entries.clear()
    },
  }
}

/** `request` relays `paths.folder` to the engine. */
export function createFolderCache(
  request: (payload: { target: 'collection'; collectionId: string }) => Promise<EngineReply>,
  now: () => number = Date.now,
): FolderCache {
  return createCache(
    async (collectionId) => folderOf(resultOf(await request({ target: 'collection', collectionId }))),
    now,
  )
}

/** `request` relays `paths.session` to the engine. */
export function createSessionFolderCache(
  request: (payload: { sessionId: string }) => Promise<EngineReply>,
  now: () => number = Date.now,
): FolderCache {
  return createCache(async (sessionId) => folderOf(resultOf(await request({ sessionId }))), now)
}

/**
 * `request` relays `thumbnails.ensure` to the engine: the file of a ready thumbnail; null when its
 * image is not on the disk (`missing-source`) or no element has that fingerprint any more (`stale`).
 */
export function thumbnailLookup(
  request: (payload: { collectionId: string; sha256: string }) => Promise<EngineReply>,
): (collectionId: string, sha256: string) => Promise<string | null> {
  return async (collectionId, sha256) => {
    const result = resultOf(await request({ collectionId, sha256 })) as { state?: unknown; path?: unknown } | null
    return result?.state === 'ready' ? folderOf(result) : null
  }
}
