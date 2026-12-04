// A collection folder follows its display name (D-139): folder chosen at creation, collisions
// refused with a suggestion, rename moving the folder with library.json 1.1, collection.json, the
// index header and a closed journal; case-only rename; locked collection; folder kept open.
import { mkdir, open, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { LIBRARY_MANIFEST_FILE, type LibraryJournal } from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import {
  acquireCollectionLock,
  checkCollectionName,
  createCollection,
  defaultProfile,
  duplicateCollection,
  isLockHeld,
  LibraryError,
  listCollections,
  openLibrary,
  renameCollection,
} from '../../src/index.ts'
import {
  addCollection,
  closedJournals,
  collectionFolders,
  exists,
  folderOf,
  readLibraryJson,
  snapshot,
  tempLibrary,
} from './libraryFixture.ts'

async function refusal(promise: Promise<unknown>): Promise<LibraryError> {
  try {
    await promise
  } catch (error) {
    if (error instanceof LibraryError) return error
    throw error
  }
  throw new Error('expected a LibraryError')
}

const busy = () => Object.assign(new Error('resource busy or locked'), { code: 'EPERM' })

describe('folder of a new collection', () => {
  it('is named after the display name, not the id', async () => {
    const root = await tempLibrary()
    await addCollection(root, 'vanilla-current', '  Vanilla: Current  ')
    const library = await readLibraryJson(root)
    expect(library.formatVersion).toBe('1.1')
    expect(library.collections[0]?.path).toBe('collections/Vanilla_ Current')
    expect(await collectionFolders(root)).toEqual(['Vanilla_ Current'])
    const listing = await listCollections(root)
    expect(listing.collections[0]?.name).toBe('Vanilla: Current')
    expect(listing.collections[0]?.problem).toBeNull()
  })

  it('refuses a folder taken by another collection, case ignored, with a free suggestion', async () => {
    const root = await tempLibrary()
    await addCollection(root, 'a', 'Vanilla')
    const error = await refusal(addCollection(root, 'b', 'VANILLA'))
    expect(error.code).toBe('name-taken')
    expect(error.message).toContain('"VANILLA (2)"')
    await addCollection(root, 'b', 'VANILLA (2)')
    expect(await collectionFolders(root)).toEqual(['VANILLA (2)', 'Vanilla'])
    const choice = await checkCollectionName(root, 'vanilla')
    expect(choice).toEqual({
      name: 'vanilla',
      path: 'collections/vanilla',
      unchanged: false,
      free: false,
      suggestion: 'vanilla (3)',
    })
  })

  it('refuses a folder an orphan folder or file of collections/ holds', async () => {
    const root = await tempLibrary()
    await mkdir(path.join(root, 'collections', 'Orphan'))
    await writeFile(path.join(root, 'collections', 'notes.txt'), 'kept')
    expect((await refusal(addCollection(root, 'a', 'orphan'))).code).toBe('name-taken')
    expect((await refusal(addCollection(root, 'b', 'Notes.TXT'))).code).toBe('name-taken')
    expect(await collectionFolders(root)).toEqual(['Orphan', 'notes.txt'])
    expect((await readLibraryJson(root)).collections).toEqual([])
  })

  it('suggests a name whose folder keeps its number under the 64-character cap', async () => {
    const root = await tempLibrary()
    const long = 'a'.repeat(70)
    await addCollection(root, 'a', long)
    const choice = await checkCollectionName(root, long)
    expect(choice.free).toBe(false)
    expect(choice.suggestion?.endsWith(' (2)')).toBe(true)
    const again = await checkCollectionName(root, choice.suggestion ?? '')
    expect(again.free).toBe(true)
    expect(again.path.endsWith(' (2)')).toBe(true)
  })

  it('duplicates into a folder named after the copy, refused when taken', async () => {
    const root = await tempLibrary()
    await addCollection(root, 'source', 'Source', { withIndex: true })
    expect((await refusal(duplicateCollection(root, 'source', { id: 'copy', name: 'source' }))).code).toBe('name-taken')
    const copy = await duplicateCollection(root, 'source', { id: 'copy', name: 'Source copy' })
    expect(copy.name).toBe('Source copy')
    expect(await collectionFolders(root)).toEqual(['Source', 'Source copy'])
  })
})

describe('renameCollection', () => {
  it('moves the folder, rewrites library.json 1.1, collection.json and the index header, files the journal', async () => {
    const root = await tempLibrary()
    await addCollection(root, 'vanilla-current', 'Vanilla', { withIndex: true })
    const renamed = await renameCollection(root, 'vanilla-current', 'Vanilla — Current')
    expect(renamed).toMatchObject({ path: 'collections/Vanilla — Current', previousPath: 'collections/Vanilla' })
    expect(renamed.manifest.id).toBe('vanilla-current')
    expect(await snapshot(root, 'vanilla-current')).toEqual({
      formatVersion: '1.1',
      path: 'collections/Vanilla — Current',
      folders: ['Vanilla — Current'],
      name: 'Vanilla — Current',
      indexName: 'Vanilla — Current',
      journalOpen: false,
      lockLeft: false,
    })
    const dir = await folderOf(root, 'vanilla-current')
    const journals = await closedJournals(dir)
    const filed = journals.find((name) => name.includes('folder-rename'))
    expect(filed).toBeDefined()
    const journal = JSON.parse(
      await readFile(path.join(dir, 'METADATA', 'journals', filed ?? ''), 'utf8'),
    ) as LibraryJournal
    expect(journal).toMatchObject({
      state: 'committed',
      stage: 'named',
      fromPath: 'collections/Vanilla',
      previousName: 'Vanilla',
    })
    expect(await isLockHeld(path.join(dir, 'METADATA', 'collection.lock'))).toBe(false)
  })

  it('renames by case only', async () => {
    const root = await tempLibrary()
    await addCollection(root, 'vanilla', 'vanilla')
    const renamed = await renameCollection(root, 'vanilla', 'Vanilla')
    expect(renamed.path).toBe('collections/Vanilla')
    expect(await collectionFolders(root)).toEqual(['Vanilla'])
    expect((await snapshot(root, 'vanilla')).name).toBe('Vanilla')
  })

  it('keeps the folder when it already is the target or its numbered form, never giving a name twice', async () => {
    const root = await tempLibrary()
    await addCollection(root, 'a', 'Pack')
    await addCollection(root, 'b', 'Pack (2)')
    const same = await renameCollection(root, 'a', 'Pack')
    expect(same).toMatchObject({ path: 'collections/Pack', previousPath: 'collections/Pack' })
    // "Pack" beside another "Pack": refused, even though b would keep its own folder.
    expect(await checkCollectionName(root, 'pack', 'b')).toMatchObject({
      unchanged: false,
      free: false,
      suggestion: 'pack (2)',
    })
    expect((await refusal(renameCollection(root, 'b', 'Pack'))).code).toBe('name-taken')
    expect((await snapshot(root, 'b')).name).toBe('Pack (2)')
    // Once "Pack" is free, b takes the name and keeps its numbered folder.
    await renameCollection(root, 'a', 'Other')
    expect(await checkCollectionName(root, 'Pack', 'b')).toMatchObject({
      unchanged: true,
      free: true,
      path: 'collections/Pack (2)',
    })
    const numbered = await renameCollection(root, 'b', 'Pack')
    expect(numbered).toMatchObject({ path: 'collections/Pack (2)', previousPath: 'collections/Pack (2)' })
    expect(numbered.manifest.name).toBe('Pack')
    expect(await collectionFolders(root)).toEqual(['Other', 'Pack (2)'])
  })

  it('refuses a display name another collection has, even when its folder is named after its id (1.0)', async () => {
    const root = await tempLibrary()
    await addCollection(root, 'alpha-id', 'Alpha')
    await addCollection(root, 'b', 'Beta')
    // A 1.0 library: the folder of "Alpha" is named after its id.
    await rename(path.join(root, 'collections', 'Alpha'), path.join(root, 'collections', 'alpha-id'))
    const library = await readLibraryJson(root)
    const old = {
      ...library,
      formatVersion: '1.0',
      collections: library.collections.map((c) => (c.id === 'alpha-id' ? { ...c, path: 'collections/alpha-id' } : c)),
    }
    await writeFile(path.join(root, LIBRARY_MANIFEST_FILE), JSON.stringify(old, null, 2))
    expect(await checkCollectionName(root, 'ALPHA', 'b')).toMatchObject({ free: false, suggestion: 'ALPHA (2)' })
    expect((await refusal(renameCollection(root, 'b', 'ALPHA'))).code).toBe('name-taken')
    const created = refusal(
      createCollection(root, {
        id: 'c',
        name: 'alpha',
        kind: 'custom',
        minecraftVersion: '1.21.4',
        profile: defaultProfile('custom'),
      }),
    )
    expect((await created).code).toBe('name-taken')
  })

  it('refuses a name whose folder another collection has, changing nothing', async () => {
    const root = await tempLibrary()
    await addCollection(root, 'a', 'Alpha')
    await addCollection(root, 'b', 'Beta')
    const before = await readFile(path.join(root, LIBRARY_MANIFEST_FILE), 'utf8')
    const error = await refusal(renameCollection(root, 'b', 'ALPHA'))
    expect(error.code).toBe('name-taken')
    expect(error.message).toContain('"ALPHA (2)"')
    expect(await readFile(path.join(root, LIBRARY_MANIFEST_FILE), 'utf8')).toBe(before)
    expect((await snapshot(root, 'b')).name).toBe('Beta')
  })

  it('refuses while another holder has the collection lock', async () => {
    const root = await tempLibrary()
    await addCollection(root, 'a', 'Alpha')
    const lock = await acquireCollectionLock(await folderOf(root, 'a'))
    try {
      expect((await refusal(renameCollection(root, 'a', 'Omega'))).code).toBe('locked')
    } finally {
      await lock.release()
    }
    expect(await snapshot(root, 'a')).toMatchObject({ path: 'collections/Alpha', name: 'Alpha', journalOpen: false })
  })

  it('retries a folder Windows keeps busy, then refuses with folder-in-use and nothing changed', async () => {
    const root = await tempLibrary()
    await addCollection(root, 'a', 'Alpha', { withIndex: true })
    const before = await readFile(path.join(root, LIBRARY_MANIFEST_FILE), 'utf8')
    let attempts = 0
    const error = await refusal(
      renameCollection(root, 'a', 'Omega', {
        retryDelaysMs: [1, 1, 1],
        moveFolder: () => {
          attempts += 1
          return Promise.reject(busy())
        },
      }),
    )
    expect(error.code).toBe('folder-in-use')
    expect(error.message).toContain('nothing was changed')
    expect(attempts).toBe(4)
    expect(await readFile(path.join(root, LIBRARY_MANIFEST_FILE), 'utf8')).toBe(before)
    expect(await snapshot(root, 'a')).toEqual({
      formatVersion: '1.1',
      path: 'collections/Alpha',
      folders: ['Alpha'],
      name: 'Alpha',
      indexName: 'Alpha',
      journalOpen: false,
      lockLeft: false,
    })
    const dir = await folderOf(root, 'a')
    const filed = (await closedJournals(dir)).find((name) => name.includes('folder-rename')) ?? ''
    const journal = JSON.parse(await readFile(path.join(dir, 'METADATA', 'journals', filed), 'utf8')) as LibraryJournal
    expect(journal).toMatchObject({ state: 'rolled-back', stage: 'prepared' })
    // A later attempt, once the folder is free, works.
    expect((await renameCollection(root, 'a', 'Omega')).path).toBe('collections/Omega')
  })

  it.runIf(process.platform === 'win32')('refuses for real while a file of the folder is open', async () => {
    const root = await tempLibrary()
    await addCollection(root, 'a', 'Alpha')
    const handle = await open(path.join(await folderOf(root, 'a'), 'collection.json'), 'r')
    try {
      const error = await refusal(renameCollection(root, 'a', 'Omega', { retryDelaysMs: [5, 5] }))
      expect(error.code).toBe('folder-in-use')
    } finally {
      await handle.close()
    }
    expect(await snapshot(root, 'a')).toMatchObject({
      path: 'collections/Alpha',
      folders: ['Alpha'],
      journalOpen: false,
    })
  })

  it('refuses an index of a newer minor before the folder moves', async () => {
    const root = await tempLibrary()
    await addCollection(root, 'a', 'Alpha')
    const dir = await folderOf(root, 'a')
    // An index of a newer minor cannot be rewritten: refused before anything is written.
    await mkdir(path.join(dir, 'LIBRARY'), { recursive: true })
    await writeFile(
      path.join(dir, 'LIBRARY', 'index.json'),
      JSON.stringify({ format: 'mas.asset-index', formatVersion: '1.9' }),
    )
    let moves = 0
    const error = await refusal(
      renameCollection(root, 'a', 'Omega', {
        moveFolder: () => {
          moves += 1
          return Promise.reject(new Error('must not move'))
        },
      }),
    )
    expect(error.code).toBe('newer-format')
    expect(moves).toBe(0)
    expect((await closedJournals(dir)).filter((name) => name.includes('folder-rename'))).toEqual([])
    expect(await snapshot(root, 'a')).toMatchObject({
      path: 'collections/Alpha',
      folders: ['Alpha'],
      name: 'Alpha',
      journalOpen: false,
      lockLeft: false,
    })
  })

  it('moves the folder back when the name step fails after the move', async () => {
    const root = await tempLibrary()
    await addCollection(root, 'a', 'Alpha', { withIndex: true })
    // The disk refuses writes in the moved folder only: the check before the move passes.
    const readOnly = Object.assign(new Error('read-only file system'), { code: 'EROFS' })
    const error = await refusal(
      renameCollection(root, 'a', 'Omega', {
        disk: {
          access: (file) => (file.includes('Omega') ? Promise.reject(readOnly) : Promise.resolve()),
        },
      }),
    )
    expect(error.code).toBe('read-only')
    expect(await snapshot(root, 'a')).toMatchObject({
      path: 'collections/Alpha',
      folders: ['Alpha'],
      name: 'Alpha',
      indexName: 'Alpha',
      journalOpen: false,
      lockLeft: false,
    })
    const dir = await folderOf(root, 'a')
    const filed = (await closedJournals(dir)).find((name) => name.includes('folder-rename')) ?? ''
    const journal = JSON.parse(await readFile(path.join(dir, 'METADATA', 'journals', filed), 'utf8')) as LibraryJournal
    expect(journal).toMatchObject({ state: 'rolled-back' })
  })

  it('refuses a frozen collection', async () => {
    const root = await tempLibrary()
    await addCollection(root, 'a', 'Alpha')
    const file = path.join(await folderOf(root, 'a'), 'collection.json')
    const manifest = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>
    await writeFile(
      file,
      JSON.stringify({
        ...manifest,
        frozen: true,
        revision: 1,
        lastGeneration: {
          at: '2026-12-02T10:00:00Z',
          session: null,
          report: 'REPORTS/20261202-100000-integration-1.21.4.json',
        },
      }),
    )
    expect((await refusal(renameCollection(root, 'a', 'Omega'))).code).toBe('frozen')
    expect(await collectionFolders(root)).toEqual(['Alpha'])
  })
})

describe('a library.json of a newer minor', () => {
  it('is read but never rewritten: create and a folder rename are refused before anything is written', async () => {
    const root = await tempLibrary()
    await addCollection(root, 'a', 'Alpha')
    const file = path.join(root, LIBRARY_MANIFEST_FILE)
    const newer = `${JSON.stringify({ ...(await readLibraryJson(root)), formatVersion: '1.2', future: { kept: true } }, null, 2)}\n`
    await writeFile(file, newer)
    expect((await openLibrary(root)).manifest.formatVersion).toBe('1.2')
    let moves = 0
    const renamed = await refusal(
      renameCollection(root, 'a', 'Omega', {
        moveFolder: () => {
          moves += 1
          return Promise.reject(new Error('must not move'))
        },
      }),
    )
    expect(renamed.code).toBe('newer-format')
    expect(renamed.message).toContain('1.2')
    expect(moves).toBe(0)
    const created = await refusal(
      createCollection(root, {
        id: 'b',
        name: 'Beta',
        kind: 'custom',
        minecraftVersion: '1.21.4',
        profile: defaultProfile('custom'),
      }),
    )
    expect(created.code).toBe('newer-format')
    expect(await readFile(file, 'utf8')).toBe(newer)
    expect(await collectionFolders(root)).toEqual(['Alpha'])
    // A name change that keeps the folder does not touch library.json: it still works.
    expect((await renameCollection(root, 'a', 'Alpha')).path).toBe('collections/Alpha')
    expect(await readFile(file, 'utf8')).toBe(newer)
  })
})

describe('a library of format 1.0', () => {
  it('opens unchanged, keeps its folders named after the ids until the next rename', async () => {
    const root = await tempLibrary()
    await addCollection(root, 'vanilla-current', 'vanilla-current')
    await addCollection(root, 'vanilla-1.8', 'vanilla-1.8')
    const file = path.join(root, LIBRARY_MANIFEST_FILE)
    const old = `${JSON.stringify({ ...(await readLibraryJson(root)), formatVersion: '1.0' }, null, 2)}\n`
    await writeFile(file, old)

    const library = await openLibrary(root)
    expect(library.manifest.formatVersion).toBe('1.0')
    expect(library.recovery?.action).toBe('none')
    expect(await readFile(file, 'utf8')).toBe(old)
    expect((await listCollections(root)).collections.map((c) => c.problem)).toEqual([null, null])

    const renamed = await renameCollection(root, 'vanilla-current', 'Vanilla — Current')
    expect(renamed).toMatchObject({
      previousPath: 'collections/vanilla-current',
      path: 'collections/Vanilla — Current',
    })
    const after = await readLibraryJson(root)
    expect(after.formatVersion).toBe('1.1')
    expect(after.collections.map((c) => c.path)).toEqual(['collections/Vanilla — Current', 'collections/vanilla-1.8'])
    expect(await exists(path.join(root, 'collections', 'vanilla-1.8', 'collection.json'))).toBe(true)
  })
})
