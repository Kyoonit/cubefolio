// ARCHIVE/<version>/<path> (docs/ASSET_FORMAT.md, A.1): the images LIBRARY/ replaced, filed by the
// version they represented. Pure path and step preparation: the copies themselves are steps of a
// transaction (transaction.ts), which refuses to overwrite a different archived file.
import { readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import {
  ARCHIVE_DIR,
  archiveAssetPath,
  libraryAssetPath,
  MinecraftVersionSchema,
  stagedAssetPath,
  type StagingArea,
} from '@mas/contracts'
import { errorCode } from '../platform/atomicWrite.ts'
import { safeJoin } from '../platform/safePath.ts'
import { LibraryError, type TransactionStep } from './transaction.ts'

export { archiveAssetPath }

export interface ReplacedImage {
  /** Path of the image in LIBRARY/ (the index's `path`). */
  readonly path: string
  /** Version the replaced image represented: its `renderedWith`. */
  readonly renderedWith: string
}

function uniquePaths(paths: readonly string[]): void {
  const seen = new Set<string>()
  for (const item of paths) {
    const key = item.toLowerCase()
    if (seen.has(key)) throw new LibraryError('invalid-step', `${item} is replaced twice in one transaction`)
    seen.add(key)
  }
}

/** The copies LIBRARY/<path> → ARCHIVE/<renderedWith>/<path> of the images about to be replaced. */
export function archiveCopySteps(replaced: readonly ReplacedImage[]): TransactionStep[] {
  uniquePaths(replaced.map((image) => image.path))
  return replaced.map((image) => ({
    op: 'copy',
    from: libraryAssetPath(image.path),
    to: archiveAssetPath(image.renderedWith, image.path),
  }))
}

export interface StagedReplacement {
  /** Path of the image in LIBRARY/. */
  readonly path: string
  /** NEW for a new element, UPDATED for a changed one. */
  readonly area: StagingArea
  /** Version of the update: the staging folder the image waits in. */
  readonly minecraftVersion: string
  /** The image in place, archived first; null when LIBRARY/ has none (a new element). */
  readonly previous: { readonly renderedWith: string } | null
}

/**
 * The image steps of an integration (D-12, wave 06 section 6.7), element by element: copy of the
 * image in place into ARCHIVE/, then move of the staged one into LIBRARY/.
 */
export function integrationImageSteps(items: readonly StagedReplacement[]): TransactionStep[] {
  uniquePaths(items.map((item) => item.path))
  const steps: TransactionStep[] = []
  for (const item of items) {
    if (item.previous !== null) {
      steps.push({
        op: 'copy',
        from: libraryAssetPath(item.path),
        to: archiveAssetPath(item.previous.renderedWith, item.path),
      })
    }
    steps.push({
      op: 'move',
      from: stagedAssetPath(item.area, item.minecraftVersion, item.path),
      to: libraryAssetPath(item.path),
    })
  }
  return steps
}

/** Versions whose ARCHIVE/ folder holds a copy of `assetPath`, sorted by name. */
export async function archivedVersionsOf(collectionDir: string, assetPath: string): Promise<string[]> {
  const dir = path.resolve(collectionDir)
  let names: string[]
  try {
    names = await readdir(path.join(dir, ARCHIVE_DIR))
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return []
    throw error
  }
  const versions: string[] = []
  for (const name of names.sort()) {
    if (!MinecraftVersionSchema.safeParse(name).success) continue
    try {
      if ((await stat(safeJoin(dir, ...archiveAssetPath(name, assetPath).split('/')))).isFile()) versions.push(name)
    } catch (error) {
      if (errorCode(error) !== 'ENOENT') throw error
    }
  }
  return versions
}
