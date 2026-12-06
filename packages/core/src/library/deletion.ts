// Deleting a collection (D-243): an explicit action of the user, confirmed, and recoverable. The
// collection's folder is sent to the Windows Recycle Bin (platform/recycleBin.ts, never a permanent
// deletion), then its line leaves library.json. Not an automatic deletion (I-5): nothing here runs
// without `confirm: true`, which the window sends from its confirmation dialog and `mas collection
// delete` only with --yes. A frozen collection can be deleted too: deleting it is not changing it.
//
// Order, under library.lock: library.json must be writable and no folder rename unsettled
// (library-journal.json); the folder comes from library.json through the safe path functions and must
// be inside the library, no link; the collection lock is taken (another process: `locked`) and no
// transaction journal may be open (`journal-open`). Then the Recycle Bin; any refusal there leaves
// everything as it was (`not-recycled`). Then library.json; a failure there, once the folder is in the
// Recycle Bin, is said plainly (`delete-incomplete`) and never hidden (I-8). Exports written elsewhere
// are never touched. A collection whose folder is already gone only loses its line.
import { lstat } from 'node:fs/promises'
import path from 'node:path'
import { COLLECTIONS_DIR, type CollectionKind, type LibraryManifest } from '@mas/contracts'
import { errorCode } from '../platform/atomicWrite.ts'
import { type Recycler, sendToRecycleBin } from '../platform/recycleBin.ts'
import { SafePathError, safeJoin, safeJoinReal } from '../platform/safePath.ts'
import { hasOpenLibraryJournal } from './folderRename.ts'
import { readCollectionIndex } from './indexBuilder.ts'
import { readLibraryManifest, withLibraryLock } from './library.ts'
import {
  acquireCollectionLock,
  assertLibraryWritable,
  hasOpenJournal,
  LibraryError,
  readCollectionManifestFile,
  replaceLibraryManifest,
} from './transaction.ts'

/** Where the folder is: before (`present`, `missing`) or after the deletion (`recycle-bin`, `missing`). */
export type DeletedFolderState = 'present' | 'recycle-bin' | 'missing'

/** What a deletion concerns, read before it (and the same facts in its result). */
export interface CollectionDeletionFacts {
  readonly id: string
  /** From collection.json; null when it cannot be read. */
  readonly name: string | null
  readonly kind: CollectionKind
  readonly frozen: boolean | null
  readonly minecraftVersion: string | null
  readonly revision: number | null
  /** The folder relative to the library (library.json) and its absolute path. */
  readonly path: string
  readonly dir: string
  /** Active elements of LIBRARY/index.json; null before the first integration or when unreadable. */
  readonly elements: number | null
  readonly folder: DeletedFolderState
}

export interface DeleteCollectionOptions {
  /** Must be true: the user confirmed (the window's dialog, or --yes). */
  readonly confirm: true
  /** Sends the folder to the Recycle Bin; the Recycle Bin of Windows by default. The tests give a fake. */
  readonly recycle?: Recycler
  readonly onWarning?: (message: string) => void
  /** Tests only: called once the folder is in the Recycle Bin, before library.json is written. */
  readonly faults?: (point: 'after-recycle') => void
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

type Entry = LibraryManifest['collections'][number]

function entryOf(manifest: LibraryManifest, root: string, id: string): Entry {
  const entry = manifest.collections.find((collection) => collection.id === id)
  if (entry !== undefined) return entry
  const known = manifest.collections.map((collection) => collection.id).join(', ') || 'none'
  throw new LibraryError('not-found', `no collection "${id}" in the library ${root} (collections: ${known})`, root)
}

async function isLink(file: string): Promise<boolean | null> {
  try {
    return (await lstat(file)).isSymbolicLink()
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return null
    throw error
  }
}

/**
 * The folder of `entry`, checked: joined by the safe functions, inside the real library folder, and
 * neither it nor collections/ a link or a junction (the Recycle Bin would get what the link names).
 * `exists` is false when the folder is gone.
 */
async function checkedFolder(root: string, entry: Entry): Promise<{ dir: string; exists: boolean }> {
  const segments = entry.path.split('/')
  const dir = safeJoin(root, ...segments)
  if (segments.length !== 2 || segments[0] !== COLLECTIONS_DIR) {
    throw new SafePathError('outside', entry.path, `${entry.path} is not a folder of ${COLLECTIONS_DIR}/`)
  }
  for (const [shown, file] of [
    [COLLECTIONS_DIR, safeJoin(root, COLLECTIONS_DIR)],
    [entry.path, dir],
  ] as const) {
    if ((await isLink(file)) === true) {
      throw new SafePathError(
        'outside',
        shown,
        `${shown} is a link or a junction: a library holds none, and the studio sends nothing it leads to to the Recycle Bin`,
      )
    }
  }
  // Also follows any link above it: the real folder must be inside the real library folder.
  await safeJoinReal(root, ...segments)
  return { dir, exists: (await isLink(dir)) !== null }
}

async function factsOf(root: string, entry: Entry, dir: string, exists: boolean, onWarning?: (text: string) => void) {
  let manifest = null
  let elements: number | null = null
  if (exists) {
    try {
      manifest = (await readCollectionManifestFile(dir))?.manifest ?? null
    } catch (error) {
      onWarning?.(`collection.json of "${entry.id}" cannot be read: ${message(error)}`)
    }
    try {
      elements = (await readCollectionIndex(dir))?.counts.total ?? null
    } catch (error) {
      onWarning?.(`the index of "${entry.id}" cannot be read: ${message(error)}`)
    }
  }
  return {
    id: entry.id,
    name: manifest?.name ?? null,
    kind: entry.kind,
    frozen: manifest?.frozen ?? null,
    minecraftVersion: manifest?.minecraftVersion ?? null,
    revision: manifest?.revision ?? null,
    path: entry.path,
    dir,
    elements,
  }
}

/** What `deleteCollection` would delete; reads only (no lock, nothing written). */
export async function describeCollectionDeletion(
  libraryRoot: string,
  collectionId: string,
  options: { readonly onWarning?: (message: string) => void } = {},
): Promise<CollectionDeletionFacts> {
  const root = path.resolve(libraryRoot)
  const entry = entryOf(await readLibraryManifest(root), root, collectionId)
  const { dir, exists } = await checkedFolder(root, entry)
  return { ...(await factsOf(root, entry, dir, exists, options.onWarning)), folder: exists ? 'present' : 'missing' }
}

/**
 * Deletes a collection: its folder to the Recycle Bin, then its line out of library.json (see the top
 * of this file). LibraryError `not-confirmed`, `not-found`, `newer-format`, `journal-open`, `locked`,
 * `not-recycled` (nothing changed), `delete-incomplete` (the folder is in the Recycle Bin, library.json
 * still lists it); SafePathError for a folder outside the library or a link.
 */
export async function deleteCollection(
  libraryRoot: string,
  collectionId: string,
  options: DeleteCollectionOptions,
): Promise<CollectionDeletionFacts> {
  if ((options.confirm as boolean) !== true) {
    throw new LibraryError('not-confirmed', `deleting the collection "${collectionId}" must be confirmed first`)
  }
  const root = path.resolve(libraryRoot)
  const recycle = options.recycle ?? sendToRecycleBin
  return withLibraryLock(root, async (libraryLock) => {
    const manifest = await readLibraryManifest(root)
    // Checked before anything moves: library.json must be writable once the folder is gone.
    assertLibraryWritable(manifest, root)
    if (await hasOpenLibraryJournal(root)) {
      throw new LibraryError(
        'journal-open',
        `a folder rename of the library is not settled (library-journal.json): open the library again so that ` +
          `it is finished or undone, then delete the collection "${collectionId}". Nothing was changed`,
        root,
      )
    }
    const entry = entryOf(manifest, root, collectionId)
    const { dir, exists } = await checkedFolder(root, entry)
    const facts = await factsOf(root, entry, dir, exists, options.onWarning)
    let folder: DeletedFolderState = 'missing'
    if (exists) {
      const lock = await acquireCollectionLock(
        dir,
        options.onWarning === undefined ? {} : { onWarning: options.onWarning },
      )
      try {
        if (await hasOpenJournal(dir)) {
          throw new LibraryError(
            'journal-open',
            `a transaction of the collection "${collectionId}" is open or was cut (METADATA/journal.json): open the ` +
              'collection so that it is replayed or undone, then delete it. Nothing was changed',
            dir,
          )
        }
        const outcome = await recycle(dir)
        if (!outcome.recycled) {
          throw new LibraryError(
            'not-recycled',
            `the folder ${entry.path} of the collection "${collectionId}" was not sent to the Recycle Bin ` +
              `(${outcome.reason}: ${outcome.detail}): nothing was changed, the collection stays in the library`,
            dir,
          )
        }
      } finally {
        // Once recycled, the lock file went with the folder: the release finds nothing to remove.
        await lock.release()
      }
      folder = 'recycle-bin'
    }
    try {
      options.faults?.('after-recycle')
      const latest = await readLibraryManifest(root)
      await replaceLibraryManifest(libraryLock, {
        ...latest,
        collections: latest.collections.filter((collection) => collection.id !== collectionId),
      })
    } catch (error) {
      if (folder === 'missing') throw error
      throw new LibraryError(
        'delete-incomplete',
        `the folder ${entry.path} of the collection "${collectionId}" is in the Recycle Bin, but library.json could ` +
          `not be updated (${message(error)}): the library still lists the collection, without its folder. ` +
          'Restore the folder from the Recycle Bin to keep the collection, or delete the collection again to ' +
          'remove it from the list',
        root,
        { cause: error },
      )
    }
    return { ...facts, folder }
  })
}
