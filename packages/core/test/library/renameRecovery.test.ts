// A folder rename cut at each of its fault points, then recovered (D-139): the collection ends
// renamed or not renamed, never in between; skipped while locked; left alone (failed) when the
// disk shows both folders or neither, the library still opening.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { LIBRARY_JOURNAL_FILE, type LibraryJournal } from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import {
  acquireCollectionLock,
  LibraryError,
  type LibraryFaultPoint,
  libraryJournalProblem,
  listCollections,
  openLibrary,
  recoverLibrary,
  renameCollection,
} from '../../src/index.ts'
import { addCollection, closedJournals, exists, folderOf, snapshot, tempLibrary } from './libraryFixture.ts'

const BEFORE = {
  formatVersion: '1.1',
  path: 'collections/Alpha',
  folders: ['Alpha'],
  name: 'Alpha',
  indexName: 'Alpha',
  journalOpen: false,
  lockLeft: false,
}
const AFTER = {
  formatVersion: '1.1',
  path: 'collections/Omega',
  folders: ['Omega'],
  name: 'Omega',
  indexName: 'Omega',
  journalOpen: false,
  lockLeft: false,
}

/** A library with one collection "Alpha" (with an index) whose rename to "Omega" was cut at `point`. */
async function cutAt(point: LibraryFaultPoint): Promise<string> {
  const root = await tempLibrary()
  await addCollection(root, 'a', 'Alpha', { withIndex: true })
  const crash = new Error(`cut at ${point}`)
  await expect(
    renameCollection(root, 'a', 'Omega', {
      faults: (at) => {
        if (at === point) throw crash
      },
    }),
  ).rejects.toBe(crash)
  return root
}

async function openJournal(root: string): Promise<LibraryJournal> {
  return JSON.parse(await readFile(path.join(root, LIBRARY_JOURNAL_FILE), 'utf8')) as LibraryJournal
}

describe('recoverLibrary after a cut', () => {
  const expected: Record<LibraryFaultPoint, 'rolled-back' | 'finished'> = {
    'after-journal': 'rolled-back',
    'after-move': 'finished',
    'after-list': 'finished',
    'after-name': 'finished',
    'after-commit': 'finished',
  }

  for (const [point, action] of Object.entries(expected) as [LibraryFaultPoint, 'rolled-back' | 'finished'][]) {
    it(`${point}: ${action}, never half`, async () => {
      const root = await cutAt(point)
      expect((await snapshot(root, 'a')).journalOpen).toBe(true)
      const result = await recoverLibrary(root)
      expect(result).toMatchObject({ action, collectionId: 'a' })
      const state = await snapshot(root, 'a')
      expect(state).toEqual(action === 'finished' ? AFTER : BEFORE)
      const dir = await folderOf(root, 'a')
      const filed = (await closedJournals(dir)).filter((name) => name.includes('folder-rename'))
      expect(filed).toHaveLength(1)
      const journal = JSON.parse(
        await readFile(path.join(dir, 'METADATA', 'journals', filed[0] ?? ''), 'utf8'),
      ) as LibraryJournal
      expect(journal.state).toBe(action === 'finished' ? 'committed' : 'rolled-back')
      // A second recovery has nothing left to do; the collection can be renamed again.
      expect((await recoverLibrary(root)).action).toBe('none')
      expect((await renameCollection(root, 'a', 'Zeta')).path).toBe('collections/Zeta')
    })
  }

  it('openLibrary recovers first', async () => {
    const root = await cutAt('after-list')
    const library = await openLibrary(root)
    expect(library.recovery?.action).toBe('finished')
    expect(library.manifest.collections[0]?.path).toBe('collections/Omega')
    expect(await snapshot(root, 'a')).toEqual(AFTER)
  })

  it('a rename refused while a journal stays open finishes it first', async () => {
    const root = await cutAt('after-move')
    const renamed = await renameCollection(root, 'a', 'Zeta')
    expect(renamed).toMatchObject({ previousPath: 'collections/Omega', path: 'collections/Zeta' })
  })

  it('skips while another holder has the collection, then finishes', async () => {
    const root = await cutAt('after-move')
    const journal = await openJournal(root)
    const lock = await acquireCollectionLock(path.join(root, 'collections', 'Omega'))
    try {
      expect(await recoverLibrary(root)).toMatchObject({ action: 'skipped-locked', journalId: journal.id })
      expect((await snapshot(root, 'a')).journalOpen).toBe(true)
      const listing = await listCollections(root)
      expect(listing.collections[0]?.problem).toContain('collections/Omega')
    } finally {
      await lock.release()
    }
    expect((await recoverLibrary(root)).action).toBe('finished')
    expect(await snapshot(root, 'a')).toEqual(AFTER)
  })

  it('fails without writing anything when both folders exist; the library still opens', async () => {
    const root = await cutAt('after-journal')
    await mkdir(path.join(root, 'collections', 'Omega'))
    const journalBefore = await readFile(path.join(root, LIBRARY_JOURNAL_FILE), 'utf8')
    const library = await openLibrary(root)
    expect(library.recovery).toMatchObject({ action: 'failed', collectionId: 'a' })
    expect(library.recovery?.reason).toContain('both')
    expect(await readFile(path.join(root, LIBRARY_JOURNAL_FILE), 'utf8')).toBe(journalBefore)
    const listing = await listCollections(root)
    expect(listing.collections[0]?.problem).toContain('was cut')
    expect(listing.orphans).toEqual(['collections/Omega'])
  })

  it('fails without writing anything when neither folder exists', async () => {
    const root = await cutAt('after-move')
    await rename(path.join(root, 'collections', 'Omega'), path.join(root, 'collections', 'Elsewhere'))
    const result = await recoverLibrary(root)
    expect(result).toMatchObject({ action: 'failed' })
    expect(result.reason).toContain('neither')
    expect(await exists(path.join(root, LIBRARY_JOURNAL_FILE))).toBe(true)
    // Put back by a person: the next opening finishes it.
    await rename(path.join(root, 'collections', 'Elsewhere'), path.join(root, 'collections', 'Omega'))
    expect((await recoverLibrary(root)).action).toBe('finished')
    expect(await snapshot(root, 'a')).toEqual(AFTER)
  })

  it('finishes a case-only rename cut after the move', async () => {
    const root = await tempLibrary()
    await addCollection(root, 'v', 'vanilla')
    const crash = new Error('cut')
    await expect(
      renameCollection(root, 'v', 'Vanilla', {
        faults: (at) => {
          if (at === 'after-move') throw crash
        },
      }),
    ).rejects.toBe(crash)
    expect((await recoverLibrary(root)).action).toBe('finished')
    expect(await snapshot(root, 'v')).toMatchObject({
      path: 'collections/Vanilla',
      folders: ['Vanilla'],
      name: 'Vanilla',
    })
  })
})

async function refusal(promise: Promise<unknown>): Promise<LibraryError> {
  try {
    await promise
  } catch (error) {
    if (error instanceof LibraryError) return error
    throw error
  }
  throw new Error('expected a LibraryError')
}

const busy = () => Object.assign(new Error('resource busy or locked'), { code: 'EBUSY' })

// Windows ignores case: library.json may say collections/Alpha of a folder renamed "alpha" by hand.
describe.runIf(process.platform === 'win32')('a folder whose case differs from library.json', () => {
  async function renamedByHand(): Promise<string> {
    const root = await tempLibrary()
    await addCollection(root, 'a', 'Alpha', { withIndex: true })
    await rename(path.join(root, 'collections', 'Alpha'), path.join(root, 'collections', 'alpha'))
    return root
  }

  it('a move refused as in use closes the journal (rolled back), nothing left open', async () => {
    const root = await renamedByHand()
    const error = await refusal(
      renameCollection(root, 'a', 'Omega', { retryDelaysMs: [], moveFolder: () => Promise.reject(busy()) }),
    )
    expect(error.code).toBe('folder-in-use')
    expect(await exists(path.join(root, LIBRARY_JOURNAL_FILE))).toBe(false)
    expect(await libraryJournalProblem(root)).toBeNull()
    expect((await recoverLibrary(root)).action).toBe('none')
    expect(await snapshot(root, 'a')).toMatchObject({ path: 'collections/Alpha', folders: ['alpha'], name: 'Alpha' })
  })

  it('a cut before the move is rolled back, not left failed', async () => {
    const root = await renamedByHand()
    const crash = new Error('cut')
    await expect(
      renameCollection(root, 'a', 'Omega', {
        faults: (at) => {
          if (at === 'after-journal') throw crash
        },
      }),
    ).rejects.toBe(crash)
    expect(await recoverLibrary(root)).toMatchObject({ action: 'rolled-back', collectionId: 'a' })
    expect(await exists(path.join(root, LIBRARY_JOURNAL_FILE))).toBe(false)
  })
})

describe('a library-journal.json that stays', () => {
  it('damaged but naming its collection: shown on it, renames refused saying what to do, create still works', async () => {
    const root = await cutAt('after-journal')
    await writeFile(path.join(root, LIBRARY_JOURNAL_FILE), JSON.stringify({ format: 'nonsense', collection: 'a' }))
    const recovery = await recoverLibrary(root)
    expect(recovery).toMatchObject({ action: 'failed', collectionId: 'a' })
    expect(recovery.reason).toContain(LIBRARY_JOURNAL_FILE)
    const listing = await listCollections(root)
    expect(listing.journalProblem).toMatchObject({ collectionId: 'a' })
    expect(listing.collections[0]?.problem).toContain('damaged')
    expect(listing.collections[0]?.problem).toContain('move the file out of the library folder')
    const error = await refusal(renameCollection(root, 'a', 'Zeta'))
    expect(error.code).toBe('journal-open')
    expect(error.message).toContain(LIBRARY_JOURNAL_FILE)
    expect(error.message).toContain('move the file out of the library folder')
    expect(error.path).toBe(path.join(root, LIBRARY_JOURNAL_FILE))
    await addCollection(root, 'b', 'Beta')
    expect((await refusal(renameCollection(root, 'b', 'Gamma'))).code).toBe('journal-open')
    // Moved out by the owner: renames work again.
    await rename(path.join(root, LIBRARY_JOURNAL_FILE), path.join(root, '..', 'kept-journal.json'))
    expect((await renameCollection(root, 'b', 'Gamma')).path).toBe('collections/Gamma')
  })

  it('unreadable JSON: no collection to show it on, so the listing carries it for the library', async () => {
    const root = await cutAt('after-journal')
    await writeFile(path.join(root, LIBRARY_JOURNAL_FILE), '{ not json')
    const listing = await listCollections(root)
    expect(listing.journalProblem).toMatchObject({ collectionId: null, open: true })
    expect(listing.journalProblem?.problem).toContain(path.join(root, LIBRARY_JOURNAL_FILE))
    expect(listing.collections.map((c) => c.problem)).toEqual([null])
    expect((await recoverLibrary(root)).reason).toContain('damaged')
  })

  it('closed but its folder gone: shown, recovery failed, nothing deleted', async () => {
    const root = await cutAt('after-commit')
    await rename(path.join(root, 'collections', 'Omega'), path.join(root, 'collections', 'Elsewhere'))
    const before = await readFile(path.join(root, LIBRARY_JOURNAL_FILE), 'utf8')
    expect((await recoverLibrary(root)).action).toBe('failed')
    const listing = await listCollections(root)
    expect(listing.journalProblem).toMatchObject({ collectionId: 'a', open: false })
    expect(listing.collections[0]?.problem).toContain('no longer exists')
    expect(await readFile(path.join(root, LIBRARY_JOURNAL_FILE), 'utf8')).toBe(before)
  })
})

describe('a read-only opening', () => {
  it('openLibrary with recover false writes nothing and leaves the cut rename', async () => {
    const root = await cutAt('after-list')
    const journal = await readFile(path.join(root, LIBRARY_JOURNAL_FILE), 'utf8')
    const before = await snapshot(root, 'a')
    const library = await openLibrary(root, { recover: false })
    expect(library.recovery).toBeUndefined()
    expect(await readFile(path.join(root, LIBRARY_JOURNAL_FILE), 'utf8')).toBe(journal)
    expect(await snapshot(root, 'a')).toEqual(before)
    expect((await listCollections(root)).collections[0]?.problem).toContain('is finished or undone')
    expect((await openLibrary(root)).recovery?.action).toBe('finished')
  })
})
