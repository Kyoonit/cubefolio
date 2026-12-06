// The asset objects of the versions before 1.7.3, laid out by name as Mojang's launcher does before a
// launch (wave U5B, audit A-10). The store keeps every object by its SHA-1 (assets/objects/<2>/<sha1>);
// the old games read them by name instead:
// - an index `virtual: true` (`legacy`: 1.6.x and 1.7.2) under <store>/assets/virtual/<id>/<name>, where
//   the game's --assetsDir (`${game_assets}`, set by xmcl) points;
// - an index `map_to_resources: true` (`pre-1.6`: 1.5.2 and before) under <gameDir>/resources/<name>,
//   the folder the game reads itself (ResourceDownloader of 1.5.2 loads it when Mojang's old bucket of
//   resources does not answer).
// Each object is copied, checked against its SHA-1 (the store's copy before it is written, an earlier
// copy before it is kept), atomically, and only when missing or different: a second launch writes
// nothing. Every name comes from the index and is joined safely (platform/safePath.ts); the files go
// into the store or the instance only, never into the user's Minecraft (I-3). Nothing is deleted. An
// index without either flag (1.7.3 and later) is not read further and nothing is written.
import { createHash } from 'node:crypto'
import { mkdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { atomicWriteFile, errorCode } from '../platform/atomicWrite.ts'
import { safeJoin, safeJoinReal } from '../platform/safePath.ts'
import { storePaths } from './installer.ts'

export interface LegacyAssetsRequest {
  /** <data>/minecraft */
  readonly storeDir: string
  /** The asset index id of the version (`pre-1.6`, `legacy`, `1.7.10`…), as its version file names it. */
  readonly assetIndexId: string
  /** The game folder of the instance (resources/ goes there). */
  readonly gameDir: string
  /** Told when nothing can be laid out because the index is not in the store. */
  readonly onWarning?: (message: string) => void
}

export type LegacyAssetLayoutKind = 'virtual' | 'resources'

export interface LegacyAssetsReport {
  /** Where the objects were laid out; empty for an index without either flag. */
  readonly layouts: readonly { readonly kind: LegacyAssetLayoutKind; readonly root: string }[]
  /** Files of the layouts, together. */
  readonly files: number
  /** Copies written by this call. */
  readonly copied: number
  /** Copies already there and right. */
  readonly kept: number
}

const NOTHING: LegacyAssetsReport = { layouts: [], files: 0, copied: 0, kept: 0 }

/** Copies made at once: each is small (a sound), and the first launch makes about a thousand. */
const COPIES_IN_FLIGHT = 8

const IndexObjectsSchema = z.object({
  objects: z.record(z.string(), z.object({ hash: z.string().regex(/^[0-9a-f]{40}$/), size: z.int().nonnegative() })),
})

const sha1Of = (bytes: Uint8Array): string => createHash('sha1').update(bytes).digest('hex')

async function sameCopy(file: string, size: number, hash: string): Promise<boolean> {
  const info = await stat(file).catch((error: unknown) => {
    if (errorCode(error) === 'ENOENT') return null
    throw error
  })
  if (info === null || !info.isFile() || info.size !== size) return false
  return sha1Of(await readFile(file)) === hash
}

/** The store's copy of an object, checked against its SHA-1. */
async function storedObject(storeDir: string, name: string, hash: string): Promise<Uint8Array> {
  const file = storePaths(storeDir).assetObject(hash)
  let bytes: Uint8Array
  try {
    bytes = await readFile(file)
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') throw error
    throw new Error(`the asset object ${name} (${hash}) is not in the store (${file}): install the version first`, {
      cause: error,
    })
  }
  if (sha1Of(bytes) !== hash) {
    throw new Error(`the asset object ${name} in the store (${file}) does not match its SHA-1 ${hash}`)
  }
  return bytes
}

async function eachLimited<T>(items: readonly T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  let failed = false
  const worker = async (): Promise<void> => {
    while (!failed && next < items.length) {
      const item = items[next++] as T
      try {
        await work(item)
      } catch (error) {
        failed = true
        throw error
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
}

/**
 * Lays out the objects of a version's asset index by name when the index asks for it (`virtual`,
 * `map_to_resources`), and says what it did. Throws when a name is unsafe (before anything is
 * written), when an object is missing from the store or does not match its SHA-1, or when the index
 * is not JSON. An index absent from the store lays out nothing, with a warning.
 */
export async function layOutLegacyAssets(request: LegacyAssetsRequest): Promise<LegacyAssetsReport> {
  const { storeDir, assetIndexId, gameDir } = request
  const indexFile = storePaths(storeDir).assetIndex(assetIndexId)
  let text: string
  try {
    text = await readFile(indexFile, 'utf8')
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') throw error
    request.onWarning?.(
      `the asset index ${assetIndexId} is not in the store (${indexFile}): its objects cannot be laid out`,
    )
    return NOTHING
  }
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch (error) {
    throw new Error(
      `the asset index ${assetIndexId} (${indexFile}) is not JSON: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    )
  }
  const flags = typeof json === 'object' && json !== null ? (json as Record<string, unknown>) : {}
  const layouts: { kind: LegacyAssetLayoutKind; root: string }[] = []
  if (flags['virtual'] === true) {
    layouts.push({ kind: 'virtual', root: safeJoin(storeDir, 'assets', 'virtual', assetIndexId) })
  }
  if (flags['map_to_resources'] === true) layouts.push({ kind: 'resources', root: safeJoin(gameDir, 'resources') })
  if (layouts.length === 0) return NOTHING

  const index = IndexObjectsSchema.safeParse(json)
  if (!index.success) {
    throw new Error(`the asset index ${assetIndexId} (${indexFile}) is not one: ${z.prettifyError(index.error)}`)
  }
  const objects = Object.entries(index.data.objects)
  // Every name is checked before anything is written: one unsafe name refuses the whole index.
  for (const { root } of layouts) for (const [name] of objects) safeJoin(root, name)

  let copied = 0
  let kept = 0
  for (const { root } of layouts) {
    await mkdir(root, { recursive: true })
    await eachLimited(objects, COPIES_IN_FLIGHT, async ([name, object]) => {
      const target = await safeJoinReal(root, name)
      if (await sameCopy(target, object.size, object.hash)) {
        kept++
        return
      }
      const bytes = await storedObject(storeDir, name, object.hash)
      await mkdir(path.dirname(target), { recursive: true })
      await atomicWriteFile(target, bytes)
      copied++
    })
  }
  return { layouts, files: objects.length * layouts.length, copied, kept }
}
