// Collection folders named after the display name (D-139): collectionFolderName and its numbered
// form, the comparison key, CollectionPathSchema (1.0 and 1.1 paths), library.json uniqueness and
// the library journal schema.
import { describe, expect, it } from 'vitest'
import {
  collectionFolderKey,
  collectionFolderName,
  collectionFolderOf,
  collectionFolderPath,
  CollectionPathSchema,
  DEFAULT_COLLECTION_FOLDER,
  FILE_FORMATS,
  isCollectionFolderName,
  type LibraryJournal,
  LibraryJournalSchema,
  LibraryManifestSchema,
  MAX_COLLECTION_FOLDER_LENGTH,
  numberedCollectionFolderName,
} from '../src/index.ts'

describe('collectionFolderName', () => {
  it('keeps a plain name, its case and its accents', () => {
    expect(collectionFolderName('Vanilla — Current')).toBe('Vanilla — Current')
    expect(collectionFolderName('Écran Été')).toBe('Écran Été')
  })

  it('replaces every character Windows refuses by _', () => {
    expect(collectionFolderName('a<b>c:d"e/f\\g|h?i*j')).toBe('a_b_c_d_e_f_g_h_i_j')
    expect(collectionFolderName('a\u0001b\u007fc')).toBe('a_b_c')
  })

  it('collapses white space and trims spaces at both ends and dots at the end', () => {
    expect(collectionFolderName('  My   Pack\t1 ')).toBe('My Pack 1')
    expect(collectionFolderName('Name. . ')).toBe('Name')
    expect(collectionFolderName('.hidden')).toBe('.hidden')
  })

  it('gives a Windows device name a final _ on its first word', () => {
    expect(collectionFolderName('CON')).toBe('CON_')
    expect(collectionFolderName('con.txt')).toBe('con_.txt')
    expect(collectionFolderName('aux 2')).toBe('aux_ 2')
    expect(collectionFolderName('lpt1')).toBe('lpt1_')
    expect(collectionFolderName('nul.')).toBe('nul_')
    expect(collectionFolderName('Console')).toBe('Console')
  })

  it('caps the folder at 64 code units without cutting a surrogate pair', () => {
    expect(collectionFolderName('a'.repeat(100))).toHaveLength(MAX_COLLECTION_FOLDER_LENGTH)
    const emoji = `${'a'.repeat(63)}😀`
    expect(collectionFolderName(emoji)).toBe('a'.repeat(63))
    expect(collectionFolderName(`${'a'.repeat(62)}😀b`)).toBe(`${'a'.repeat(62)}😀`)
    expect(collectionFolderName(`${'a'.repeat(63)} b`)).toBe('a'.repeat(63))
  })

  it('falls back to Collection when nothing is left', () => {
    for (const name of ['', '   ', '...', '. . .']) expect(collectionFolderName(name)).toBe(DEFAULT_COLLECTION_FOLDER)
  })

  it('normalizes to NFC', () => {
    expect(collectionFolderName('Cafe\u0301')).toBe('Café')
  })

  it('always gives a valid folder name', () => {
    const names = [
      'CON',
      'con.txt',
      'aux 2',
      'a:b',
      'x'.repeat(300),
      '😀'.repeat(40),
      ' (2)',
      'Name.',
      '\t\n',
      'é'.repeat(70),
    ]
    for (const name of names) expect(isCollectionFolderName(collectionFolderName(name)), name).toBe(true)
  })
})

describe('numberedCollectionFolderName', () => {
  it('adds " (n)" and stays within 64 code units', () => {
    expect(numberedCollectionFolderName('Vanilla', 2)).toBe('Vanilla (2)')
    const long = numberedCollectionFolderName('a'.repeat(64), 12)
    expect(long).toHaveLength(MAX_COLLECTION_FOLDER_LENGTH)
    expect(long.endsWith(' (12)')).toBe(true)
    expect(isCollectionFolderName(long)).toBe(true)
  })

  it('refuses a number below 2', () => {
    expect(() => numberedCollectionFolderName('Vanilla', 1)).toThrow(RangeError)
    expect(() => numberedCollectionFolderName('Vanilla', 2.5)).toThrow(RangeError)
  })
})

describe('collectionFolderKey and paths', () => {
  it('ignores case and Unicode composition', () => {
    expect(collectionFolderKey('Vanilla')).toBe(collectionFolderKey('VANILLA'))
    expect(collectionFolderKey('Cafe\u0301')).toBe(collectionFolderKey('CAFÉ'))
  })

  it('composes and splits collections/<folder>', () => {
    expect(collectionFolderPath('My Pack')).toBe('collections/My Pack')
    expect(collectionFolderOf('collections/My Pack')).toBe('My Pack')
    expect(() => collectionFolderPath('con')).toThrow(RangeError)
    expect(() => collectionFolderOf('other/x')).toThrow(RangeError)
  })
})

describe('CollectionPathSchema', () => {
  it('accepts 1.0 paths (the id) and 1.1 paths (the display name)', () => {
    for (const value of [
      'collections/vanilla-current',
      'collections/vanilla-1.8',
      'collections/Vanilla — Current',
      'collections/My Pack (2)',
      `collections/${'a'.repeat(64)}`,
    ]) {
      expect(CollectionPathSchema.safeParse(value).success, value).toBe(true)
    }
  })

  it('refuses unsafe or misplaced paths', () => {
    for (const value of [
      'collections/',
      'collections/..',
      'collections/a/b',
      'collections/con',
      'collections/con.txt',
      'collections/x.',
      'collections/x ',
      'collections/ x',
      'collections/a:b',
      `collections/${'a'.repeat(65)}`,
      'other/vanilla',
      'vanilla',
      'C:/collections/vanilla',
    ]) {
      expect(CollectionPathSchema.safeParse(value).success, value).toBe(false)
    }
  })

  it('library.json refuses two folders that differ only by case', () => {
    const manifest = {
      format: 'mas.library',
      formatVersion: '1.1',
      collections: [
        { id: 'a', path: 'collections/Vanilla', kind: 'current' },
        { id: 'b', path: 'collections/vanilla', kind: 'custom' },
      ],
    }
    expect(LibraryManifestSchema.safeParse(manifest).success).toBe(false)
    expect(
      LibraryManifestSchema.safeParse({ ...manifest, collections: manifest.collections.slice(0, 1) }).success,
    ).toBe(true)
  })

  it('library.json of format 1.0 stays valid', () => {
    const manifest = {
      format: 'mas.library',
      formatVersion: '1.0',
      collections: [{ id: 'vanilla-current', path: 'collections/vanilla-current', kind: 'current' }],
    }
    expect(LibraryManifestSchema.safeParse(manifest).success).toBe(true)
    expect(FILE_FORMATS.library.version).toBe('1.1')
  })
})

describe('LibraryJournalSchema', () => {
  const journal: LibraryJournal = {
    format: 'mas.library-journal',
    formatVersion: '1.0',
    id: '20261202-101500-folder-rename',
    operation: 'rename',
    collection: 'vanilla-current',
    previousName: 'vanilla',
    name: 'Vanilla',
    fromPath: 'collections/vanilla',
    toPath: 'collections/Vanilla',
    stage: 'prepared',
    state: 'open',
    createdAt: '2026-12-02T10:15:00.000Z',
    updatedAt: '2026-12-02T10:15:00.000Z',
    closedAt: null,
  }

  it('accepts an open journal and a closed one', () => {
    expect(LibraryJournalSchema.safeParse(journal).success).toBe(true)
    const closed = { ...journal, stage: 'named', state: 'committed', closedAt: '2026-12-02T10:15:01.000Z' }
    expect(LibraryJournalSchema.safeParse(closed).success).toBe(true)
  })

  it('refuses closedAt out of step with the state', () => {
    expect(LibraryJournalSchema.safeParse({ ...journal, closedAt: '2026-12-02T10:15:01.000Z' }).success).toBe(false)
    expect(LibraryJournalSchema.safeParse({ ...journal, state: 'rolled-back' }).success).toBe(false)
  })

  it('refuses the same folder twice, an unknown stage and an unsafe path', () => {
    expect(LibraryJournalSchema.safeParse({ ...journal, toPath: journal.fromPath }).success).toBe(false)
    expect(LibraryJournalSchema.safeParse({ ...journal, stage: 'done' }).success).toBe(false)
    expect(LibraryJournalSchema.safeParse({ ...journal, toPath: 'collections/../x' }).success).toBe(false)
  })
})
