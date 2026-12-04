// Temporary libraries for the library tests, always under the OS temp directory (never in the
// repository nor under Documents).
import { mkdtemp, readdir, readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  ASSET_INDEX_PATH,
  type CollectionKind,
  type CollectionManifest,
  LIBRARY_JOURNAL_FILE,
  LIBRARY_MANIFEST_FILE,
  type LibraryManifest,
  stringifyAssetIndex,
} from '@mas/contracts'
import {
  buildAssetIndex,
  createCollection,
  defaultProfile,
  initLibrary,
  readCollectionManifest,
  runTransaction,
} from '../../src/index.ts'

/** A new empty library in a fresh folder of the OS temp directory. */
export async function tempLibrary(): Promise<string> {
  const parent = await mkdtemp(path.join(tmpdir(), 'cubefolio-library-test-'))
  const root = path.join(parent, 'library')
  await initLibrary(root)
  return root
}

/** Creates a collection, optionally with an empty index (so that the index header is rewritten). */
export async function addCollection(
  root: string,
  id: string,
  name: string,
  options: { kind?: CollectionKind; withIndex?: boolean } = {},
): Promise<CollectionManifest> {
  const kind = options.kind ?? 'custom'
  const manifest = await createCollection(root, {
    id,
    name,
    kind,
    minecraftVersion: '1.21.4',
    profile: defaultProfile(kind),
  })
  if (options.withIndex === true) {
    const index = buildAssetIndex({
      collection: manifest,
      generator: { name: 'cubefolio-test', version: '1.0.0' },
      generatedAt: new Date('2026-12-02T10:00:00Z'),
      render: manifest.profile.render,
      assets: [],
    })
    await runTransaction(await folderOf(root, id), {
      operation: 'metadata',
      steps: [{ op: 'write', to: ASSET_INDEX_PATH, data: stringifyAssetIndex(index) }],
    })
  }
  return manifest
}

export async function readLibraryJson(root: string): Promise<LibraryManifest> {
  return JSON.parse(await readFile(path.join(root, LIBRARY_MANIFEST_FILE), 'utf8')) as LibraryManifest
}

/** Absolute folder of a collection, from library.json. */
export async function folderOf(root: string, id: string): Promise<string> {
  const entry = (await readLibraryJson(root)).collections.find((collection) => collection.id === id)
  if (entry === undefined) throw new Error(`no ${id} in library.json`)
  return path.join(root, ...entry.path.split('/'))
}

/** Exact names of the entries of collections/. */
export async function collectionFolders(root: string): Promise<string[]> {
  return (await readdir(path.join(root, 'collections'))).sort()
}

export async function exists(file: string): Promise<boolean> {
  try {
    await stat(file)
    return true
  } catch {
    return false
  }
}

export async function indexName(dir: string): Promise<string | null> {
  try {
    const index = JSON.parse(await readFile(path.join(dir, ...ASSET_INDEX_PATH.split('/')), 'utf8')) as {
      collection: { name: string }
    }
    return index.collection.name
  } catch {
    return null
  }
}

export async function closedJournals(dir: string): Promise<string[]> {
  try {
    return (await readdir(path.join(dir, 'METADATA', 'journals'))).sort()
  } catch {
    return []
  }
}

/**
 * The state of one collection as the tests compare it: where library.json puts it, the exact
 * folders on the disk, the names it holds, whether a library journal is open.
 */
export async function snapshot(root: string, id: string) {
  const library = await readLibraryJson(root)
  const entry = library.collections.find((collection) => collection.id === id)
  const dir = entry === undefined ? null : path.join(root, ...entry.path.split('/'))
  const manifest = dir === null || !(await exists(dir)) ? null : await readCollectionManifest(dir)
  return {
    formatVersion: library.formatVersion,
    path: entry?.path ?? null,
    folders: await collectionFolders(root),
    name: manifest?.name ?? null,
    indexName: dir === null ? null : await indexName(dir),
    journalOpen: await exists(path.join(root, LIBRARY_JOURNAL_FILE)),
    lockLeft: dir === null ? false : await exists(path.join(dir, 'METADATA', 'collection.lock')),
  }
}
