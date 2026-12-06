// Deleting a collection (D-243): an explicit, confirmed action that sends the folder to the Recycle
// Bin (a fake recycler here: the machine's Recycle Bin is never used by these tests) and then removes
// the line of library.json. Refused while the collection is locked or a journal is open, for a
// folder outside the library or a link, and reported plainly when the second step fails.
import { mkdir, readFile, rename, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { LIBRARY_JOURNAL_FILE } from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import {
  acquireCollectionLock,
  deleteCollection,
  describeCollectionDeletion,
  LibraryError,
  listCollections,
  type Recycler,
} from '../../src/index.ts'
import { addCollection, collectionFolders, exists, folderOf, readLibraryJson, tempLibrary } from './libraryFixture.ts'

async function refusal(promise: Promise<unknown>): Promise<Error & { code?: string; problem?: string }> {
  try {
    await promise
  } catch (error) {
    if (error instanceof Error) return error
    throw error
  }
  throw new Error('expected a refusal')
}

/** A recycler that moves the folder into a "bin" folder beside the library, and remembers what it got. */
function fakeBin(root: string) {
  const received: string[] = []
  const bin = path.join(path.dirname(root), 'bin')
  const recycle: Recycler = async (target) => {
    received.push(target)
    await mkdir(bin, { recursive: true })
    await rename(target, path.join(bin, path.basename(target)))
    return { recycled: true }
  }
  return { received, bin, recycle }
}

const refusingBin: Recycler = () =>
  Promise.resolve({ recycled: false, reason: 'not-recyclable', detail: 'Windows would have deleted it for good' })

describe('deleteCollection', () => {
  it('sends the folder to the Recycle Bin, then removes the line of library.json', async () => {
    const root = await tempLibrary()
    await addCollection(root, 'keep', 'Keep')
    await addCollection(root, 'gone', 'Gone away', { withIndex: true })
    const dir = await folderOf(root, 'gone')
    const bin = fakeBin(root)

    const deleted = await deleteCollection(root, 'gone', { confirm: true, recycle: bin.recycle })

    expect(bin.received).toEqual([dir])
    expect(deleted).toMatchObject({
      id: 'gone',
      name: 'Gone away',
      kind: 'custom',
      path: 'collections/Gone away',
      dir,
      folder: 'recycle-bin',
    })
    expect((await readLibraryJson(root)).collections.map((entry) => entry.id)).toEqual(['keep'])
    expect(await collectionFolders(root)).toEqual(['Keep'])
    // The folder is whole in the bin (its collection.json), and the lock taken during the deletion is not left held.
    expect(await exists(path.join(bin.bin, 'Gone away', 'collection.json'))).toBe(true)
    expect((await listCollections(root)).orphans).toEqual([])
    // A new collection may take the name again.
    await addCollection(root, 'gone', 'Gone away')
  })

  it('deletes a frozen historical collection too: deleting is not changing it', async () => {
    const root = await tempLibrary()
    await addCollection(root, 'old', 'Old', { kind: 'historical', withIndex: true })
    const dir = await folderOf(root, 'old')
    const manifest = JSON.parse(await readFile(path.join(dir, 'collection.json'), 'utf8')) as Record<string, unknown>
    // As its first integration leaves it: revision 1, frozen (written by the test, no game involved).
    const lastGeneration = { at: '2026-12-06T10:00:00Z', session: null, report: 'REPORTS/first.json' }
    await writeFile(
      path.join(dir, 'collection.json'),
      JSON.stringify({ ...manifest, revision: 1, frozen: true, lastGeneration }),
    )
    expect((await listCollections(root)).collections[0]).toMatchObject({ frozen: true, problem: null })
    const bin = fakeBin(root)
    const deleted = await deleteCollection(root, 'old', { confirm: true, recycle: bin.recycle })
    expect(deleted.frozen).toBe(true)
    expect((await readLibraryJson(root)).collections).toEqual([])
  })

  it('refuses without confirm, and changes nothing', async () => {
    const root = await tempLibrary()
    await addCollection(root, 'a', 'A')
    const bin = fakeBin(root)
    const error = await refusal(deleteCollection(root, 'a', { confirm: false as never, recycle: bin.recycle }))
    expect(error.code).toBe('not-confirmed')
    expect(bin.received).toEqual([])
    expect((await readLibraryJson(root)).collections).toHaveLength(1)
  })

  it('refuses an unknown id', async () => {
    const root = await tempLibrary()
    const error = await refusal(deleteCollection(root, 'nobody', { confirm: true, recycle: fakeBin(root).recycle }))
    expect(error.code).toBe('not-found')
  })

  it('refuses a collection another process has locked, and changes nothing', async () => {
    const root = await tempLibrary()
    await addCollection(root, 'busy', 'Busy')
    const dir = await folderOf(root, 'busy')
    // A lock written by another (live) machine: acquireCollectionLock cannot take it over.
    await writeFile(
      path.join(dir, 'METADATA', 'collection.lock'),
      JSON.stringify({ pid: 1, host: 'another-machine', createdAt: '2026-12-06T10:00:00Z', token: 'x' }),
    )
    const bin = fakeBin(root)
    const error = await refusal(deleteCollection(root, 'busy', { confirm: true, recycle: bin.recycle }))
    expect(error.code).toBe('locked')
    expect(bin.received).toEqual([])
    expect(await exists(dir)).toBe(true)
    expect((await readLibraryJson(root)).collections).toHaveLength(1)
  })

  it('refuses while this process holds the collection for a change', async () => {
    const root = await tempLibrary()
    await addCollection(root, 'held', 'Held')
    const lock = await acquireCollectionLock(await folderOf(root, 'held'))
    try {
      const bin = fakeBin(root)
      const error = await refusal(deleteCollection(root, 'held', { confirm: true, recycle: bin.recycle }))
      expect(error.code).toBe('locked')
      expect(bin.received).toEqual([])
    } finally {
      await lock.release()
    }
  })

  it('refuses while a transaction journal is open, and changes nothing', async () => {
    const root = await tempLibrary()
    await addCollection(root, 'cut', 'Cut')
    const dir = await folderOf(root, 'cut')
    await writeFile(path.join(dir, 'METADATA', 'journal.json'), '{}')
    const bin = fakeBin(root)
    const error = await refusal(deleteCollection(root, 'cut', { confirm: true, recycle: bin.recycle }))
    expect(error.code).toBe('journal-open')
    expect(bin.received).toEqual([])
    expect((await readLibraryJson(root)).collections).toHaveLength(1)
    // The lock it took is released.
    expect(await exists(path.join(dir, 'METADATA', 'collection.lock'))).toBe(false)
  })

  it('refuses while a folder rename of the library is not settled (library-journal.json)', async () => {
    const root = await tempLibrary()
    await addCollection(root, 'a', 'A')
    await writeFile(path.join(root, LIBRARY_JOURNAL_FILE), '{}')
    const bin = fakeBin(root)
    const error = await refusal(deleteCollection(root, 'a', { confirm: true, recycle: bin.recycle }))
    expect(error.code).toBe('journal-open')
    expect(bin.received).toEqual([])
  })

  it('refuses a folder that leads outside the library through a link, and sends nothing', async () => {
    const root = await tempLibrary()
    await addCollection(root, 'linked', 'Linked')
    const dir = await folderOf(root, 'linked')
    const outside = path.join(path.dirname(root), 'outside')
    await rename(dir, outside)
    await symlink(outside, dir, 'junction')
    const bin = fakeBin(root)
    const error = await refusal(deleteCollection(root, 'linked', { confirm: true, recycle: bin.recycle }))
    expect(error.name).toBe('SafePathError')
    expect(bin.received).toEqual([])
    expect(await exists(path.join(outside, 'collection.json'))).toBe(true)
    expect((await readLibraryJson(root)).collections).toHaveLength(1)
  })

  it('says why Windows did not recycle the folder, and changes nothing', async () => {
    const root = await tempLibrary()
    await addCollection(root, 'a', 'A')
    const dir = await folderOf(root, 'a')
    const error = await refusal(deleteCollection(root, 'a', { confirm: true, recycle: refusingBin }))
    expect(error.code).toBe('not-recycled')
    expect(error.message).toContain('Windows would have deleted it for good')
    expect(error.message).toContain('nothing was changed')
    expect(await exists(path.join(dir, 'collection.json'))).toBe(true)
    expect(await exists(path.join(dir, 'METADATA', 'collection.lock'))).toBe(false)
    expect((await readLibraryJson(root)).collections).toHaveLength(1)
  })

  it('reports plainly a library.json it could not update once the folder is in the Recycle Bin', async () => {
    const root = await tempLibrary()
    await addCollection(root, 'half', 'Half')
    const bin = fakeBin(root)
    const error = await refusal(
      deleteCollection(root, 'half', {
        confirm: true,
        recycle: bin.recycle,
        faults: () => {
          throw new Error('disk removed')
        },
      }),
    )
    expect(error).toBeInstanceOf(LibraryError)
    expect(error.code).toBe('delete-incomplete')
    expect(error.message).toContain('Recycle Bin')
    expect(error.message).toContain('disk removed')
    expect(bin.received).toHaveLength(1)
    // Still listed, its folder missing: deleting it again removes the line only.
    const listing = await listCollections(root)
    expect(listing.collections[0]?.problem).toContain('missing')
    const again = await deleteCollection(root, 'half', { confirm: true, recycle: bin.recycle })
    expect(again.folder).toBe('missing')
    expect(bin.received).toHaveLength(1)
    expect((await readLibraryJson(root)).collections).toEqual([])
  })
})

describe('describeCollectionDeletion', () => {
  it('says what would be deleted, and changes nothing', async () => {
    const root = await tempLibrary()
    await addCollection(root, 'a', 'Alpha', { withIndex: true })
    const plan = await describeCollectionDeletion(root, 'a')
    expect(plan).toMatchObject({
      id: 'a',
      name: 'Alpha',
      kind: 'custom',
      frozen: false,
      path: 'collections/Alpha',
      folder: 'present',
      elements: 0,
    })
    expect(await exists(path.join(plan.dir, 'METADATA', 'collection.lock'))).toBe(false)
    expect((await readLibraryJson(root)).collections).toHaveLength(1)
  })
})
