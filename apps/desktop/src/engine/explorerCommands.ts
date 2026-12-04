// Explorer of a collection (wave 08): search, filters and pages over an index kept in memory, the
// card of one asset, the same element across versions, thumbnails and the file of an image. Every
// read goes through @mas/core; the only writes are the thumbnails, in <data>/thumbnails/, never in
// the collection folder.
//
// The search index of a collection is built at its first request and kept, keyed by the collection
// folder, for the MAX_SEARCH_INDEXES collections used last (AUD-C-05): the memory of the engine
// does not grow with the number of collections, and the look-up of an element across versions reads
// the index.json of the others for its answer alone, without pushing them out. Each request checks
// an index with a stat of LIBRARY/index.json and METADATA/history.json (modification time and
// size): a new revision rewrites index.json, so the index is rebuilt at the first request after an
// integration, a regeneration or a change made by the command line.
import { mkdir, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import {
  ASSET_INDEX_PATH,
  type AssetIndex,
  type AssetRecord,
  FingerprintsSchema,
  LIBRARY_DIR,
  metadataFilePath,
  parseLibraryFile,
  updatePlanPath,
} from '@mas/contracts'
import type { AcrossVersions, ExplorerAsset, ThumbnailEnsure } from '@mas/contracts/ipc'
import {
  type AssetSearchIndex,
  archiveAssetPath,
  archivedVersionsOf,
  assetGroupOf,
  atomicWriteFile,
  buildSearchIndex,
  collectionFolder,
  compareVersionNames,
  emptyExplorerFacets,
  ensureThumbnail,
  findElement,
  type FindElementResult,
  type LibraryHandle,
  listStagedVersionNames,
  nameIn,
  NO_KNOWN_MAPPING,
  openLibrary,
  pendingStagedImages,
  pregenerateThumbnails,
  readCollectionIndex,
  readCollectionManifest,
  readCollectionMetadataJson,
  readHistoryFile,
  safeJoin,
  safeJoinReal,
  SafePathError,
  type SearchQuery,
  type ThumbnailWriter,
} from '@mas/core'
import { runningOn } from './collectionCommands.ts'
import type { CommandHandlers, EngineContext } from './context.ts'
import { EngineError, ipcErrorOf } from './errors.ts'
import { collectionDir, libraryStatusOf, openReadyLibrary, summaryOf } from './libraryAccess.ts'

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error))

function systemCode(error: unknown): string | null {
  return typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
    ? error.code
    : null
}

/** `mtime:size` of a file, or `-` when it does not exist: what changes when the file is rewritten. */
async function stampOf(file: string): Promise<string> {
  try {
    const info = await stat(file)
    return `${String(info.mtimeMs)}:${String(info.size)}`
  } catch (error) {
    const code = systemCode(error)
    if (code === 'ENOENT' || code === 'ENOTDIR') return '-'
    throw error
  }
}

async function isFile(file: string): Promise<boolean> {
  try {
    return (await stat(file)).isFile()
  } catch (error) {
    const code = systemCode(error)
    if (code === 'ENOENT' || code === 'ENOTDIR') return false
    throw error
  }
}

/** `candidate` lies under `root` (not `root` itself); case follows the platform (path.relative). */
function isStrictlyInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate)
  return relative !== '' && !path.isAbsolute(relative) && relative.split(path.sep)[0] !== '..'
}

// ---- What the engine keeps between requests -----------------------------------------------------

interface Stamped<T> {
  readonly stamp: string
  readonly value: Promise<T>
}

/**
 * Search indexes kept at most (AUD-C-05): the collection explored, the one it is compared with, and
 * one more. A collection beyond them reads its index.json again at its next request.
 */
export const MAX_SEARCH_INDEXES = 3

interface ExplorerState {
  /**
   * Search indexes by collection folder, the one used last at the end (MAX_SEARCH_INDEXES at
   * most); null value: the collection has no index.json yet.
   */
  readonly indexes: Map<string, Stamped<AssetSearchIndex | null>>
  /** The last failure to make an index in advance, by collection: logged once (AUD-C-05). */
  readonly warmFailures: Map<string, string>
  /** Staged images waiting for a decision, by collection folder. */
  readonly staged: Map<string, Stamped<Map<string, string>>>
  /** Source fingerprints (key → fingerprint), by collection folder. */
  readonly fingerprints: Map<string, Stamped<Map<string, string> | null>>
  /** Thumbnails being made, by target: two requests for one image make it once. */
  readonly thumbnails: Map<string, Promise<ThumbnailEnsure>>
  /** Thumbnails made in advance, by collection: one run at a time, one more waiting at most. */
  readonly pregenerating: Map<string, SerialRun>
  /** Release dates of the version catalog, once read. */
  releases: Map<string, string> | null
}

const states = new WeakMap<EngineContext, ExplorerState>()

function stateOf(ctx: EngineContext): ExplorerState {
  let state = states.get(ctx)
  if (state === undefined) {
    state = {
      indexes: new Map(),
      warmFailures: new Map(),
      staged: new Map(),
      fingerprints: new Map(),
      thumbnails: new Map(),
      pregenerating: new Map(),
      releases: null,
    }
    states.set(ctx, state)
  }
  return state
}

/**
 * The value kept under `key` while its stamp holds; made again (once, for concurrent callers)
 * otherwise. With `limit`, the cache keeps the `limit` keys used last: a Map keeps its order of
 * insertion, so a key used goes to the end and the first ones go.
 */
async function stamped<T>(
  cache: Map<string, Stamped<T>>,
  key: string,
  stamp: string,
  make: () => Promise<T>,
  limit = Number.POSITIVE_INFINITY,
): Promise<T> {
  const kept = cache.get(key)
  cache.delete(key)
  if (kept !== undefined && kept.stamp === stamp) {
    cache.set(key, kept)
    return kept.value
  }
  const value = make()
  cache.set(key, { stamp, value })
  for (const oldest of cache.keys()) {
    if (cache.size <= limit) break
    cache.delete(oldest)
  }
  value.catch(() => {
    if (cache.get(key)?.value === value) cache.delete(key)
  })
  return value
}

// ---- The library and the collection -------------------------------------------------------------

interface OpenedLibrary {
  readonly library: LibraryHandle
  readonly dataDir: string
}

/**
 * The library, for the frequent read-only requests (search, thumbnails, images, across versions):
 * library.json only, no listing of every collection nor recovery of open journals (a journal never
 * leaves index.json half written). Same refusals as openReadyLibrary.
 */
async function openedLibrary(ctx: EngineContext): Promise<OpenedLibrary> {
  const { paths } = await ctx.locations()
  const root = paths.libraryDir.path
  let library: LibraryHandle
  try {
    library = await openLibrary(root, { recover: false })
  } catch (error) {
    const status = await libraryStatusOf(root)
    if (status.state === 'missing') {
      throw new EngineError(
        'library-missing',
        `the library folder ${root} does not exist (removed, or a drive disconnected)`,
        status.problem ?? undefined,
      )
    }
    if (status.state === 'not-initialized') {
      throw new EngineError(
        'library-not-initialized',
        `${root} holds no library: create one there or choose another folder`,
      )
    }
    throw error
  }
  return { library, dataDir: paths.dataDir.path }
}

/** The folder of a collection of library.json (`not-found` otherwise), and the data folder. */
async function openedCollection(ctx: EngineContext, collectionId: string): Promise<{ dir: string; dataDir: string }> {
  const { library, dataDir } = await openedLibrary(ctx)
  return { dir: collectionFolder(library, collectionId), dataDir }
}

/**
 * The search index of a collection, kept while index.json and history.json are unchanged; null
 * when the collection was never generated (no index.json at revision 0). An index.json missing
 * from a generated collection is an error (I-8), as is an index.json that cannot be read. A
 * history.json that cannot be read leaves the dates of addition unknown and is logged.
 */
async function searchIndexOf(ctx: EngineContext, collectionId: string, dir: string): Promise<AssetSearchIndex | null> {
  return stamped(
    stateOf(ctx).indexes,
    dir,
    await indexStampOf(dir),
    async () => {
      const index = await collectionIndexOf(collectionId, dir)
      if (index === null) return null
      let history = null
      try {
        history = await readHistoryFile(dir)
      } catch (error) {
        ctx.log(
          `the history.json of the collection "${collectionId}" cannot be read: dates of addition are unknown`,
          error,
        )
      }
      return buildSearchIndex(index, history)
    },
    MAX_SEARCH_INDEXES,
  )
}

/** What a search index is kept against: LIBRARY/index.json and METADATA/history.json. */
async function indexStampOf(dir: string): Promise<string> {
  const indexFile = safeJoin(dir, ...ASSET_INDEX_PATH.split('/'))
  const historyFile = safeJoin(dir, ...metadataFilePath('history').split('/'))
  return `${await stampOf(indexFile)}|${await stampOf(historyFile)}`
}

/** index.json of a collection: null when it was never generated, `index-missing` beyond (I-8). */
async function collectionIndexOf(collectionId: string, dir: string): Promise<AssetIndex | null> {
  const index = await readCollectionIndex(dir)
  if (index !== null) return index
  const manifest = await readCollectionManifest(dir)
  if (manifest.revision > 0) {
    throw new EngineError(
      'index-missing',
      `the collection "${collectionId}" is at revision ${String(manifest.revision)} but its ${ASSET_INDEX_PATH} is missing: verify the library`,
    )
  }
  return null
}

/**
 * The records of a collection for one look-up across versions (explorer.across): from its search
 * index when one is kept and still fresh, otherwise from its index.json read for this answer alone.
 * The look-up visits every collection, more than MAX_SEARCH_INDEXES: it neither pushes out nor
 * rebuilds the indexes the explorer keeps (AUD-C-05).
 */
async function recordsOf(
  ctx: EngineContext,
  collectionId: string,
  dir: string,
): Promise<(key: string) => AssetRecord | undefined> {
  const kept = stateOf(ctx).indexes.get(dir)
  if (kept !== undefined && kept.stamp === (await indexStampOf(dir))) {
    const search = await kept.value
    return (key) => search?.record(key)
  }
  const index = await collectionIndexOf(collectionId, dir)
  const records = new Map((index?.assets ?? []).map((record) => [record.key, record]))
  return (key) => records.get(key)
}

/**
 * The search index of a collection made in advance, when the window lists the collections (D-90,
 * wave 11): the first search of the explorer then finds it ready instead of reading index.json
 * (about 200 ms for 5 000 elements). Best effort and never awaited by the listing: a failure is
 * logged once (code, message and detail, without the stack) until the index can be made again
 * (AUD-C-05), and the search reads the index itself (and says why it cannot). A search that comes
 * while it is being made waits for the same reading (stamped), it never reads twice.
 */
export async function warmSearchIndex(ctx: EngineContext, collectionId: string): Promise<void> {
  const failures = stateOf(ctx).warmFailures
  try {
    const { dir } = await openedCollection(ctx, collectionId)
    await searchIndexOf(ctx, collectionId, dir)
    failures.delete(collectionId)
  } catch (error) {
    const { code, message, detail } = ipcErrorOf(error)
    const text = [`${code}: ${message}`, ...(detail === undefined ? [] : [detail])].join('\n')
    if (failures.get(collectionId) === text) return
    failures.set(collectionId, text)
    ctx.log(`the search index of "${collectionId}" could not be made in advance`, text)
  }
}

/**
 * The keys of every element a search of the explorer matches (wave 09, export of "all results"):
 * no grouping, index order, at most `limit` keys with the total of every match; null when the
 * collection was never generated. Uses the same in-memory index as the grid.
 */
export async function explorerKeys(
  ctx: EngineContext,
  collectionId: string,
  query: Pick<SearchQuery, 'text' | 'language' | 'filters'>,
  limit: number,
): Promise<{ total: number; keys: string[] } | null> {
  const { dir } = await openedCollection(ctx, collectionId)
  const search = await searchIndexOf(ctx, collectionId, dir)
  if (search === null) return null
  const result = search.search({ ...query, group: false, sort: 'game', offset: 0, limit })
  return { total: result.total, keys: result.items.map((item) => item.key) }
}

/** The staged images that wait for a decision, kept while the staging folders and plans are unchanged. */
async function stagedImagesOf(ctx: EngineContext, dir: string): Promise<Map<string, string>> {
  const versions = await listStagedVersionNames(dir)
  const stamps: string[] = []
  for (const version of versions) {
    stamps.push(`${version}=${await stampOf(safeJoin(dir, ...updatePlanPath(version).split('/')))}`)
  }
  return stamped(stateOf(ctx).staged, dir, stamps.join('|'), () => pendingStagedImages(dir))
}

/** Source fingerprints by key (METADATA/fingerprints.json); null when the file does not exist. */
async function fingerprintsOf(ctx: EngineContext, dir: string): Promise<Map<string, string> | null> {
  const relative = metadataFilePath('fingerprints')
  const stamp = await stampOf(safeJoin(dir, ...relative.split('/')))
  return stamped(stateOf(ctx).fingerprints, dir, stamp, async () => {
    const value = await readCollectionMetadataJson(dir, relative)
    if (value === undefined) return null
    const file = parseLibraryFile(FingerprintsSchema, value, 'fingerprints')
    return new Map(Object.entries(file.entries).map(([key, entry]) => [key, entry.fingerprint]))
  })
}

/** Release dates of the catalog, read once (a timeout keeps the window from waiting on the network). */
async function releaseDates(ctx: EngineContext, dataDir: string): Promise<Map<string, string> | null> {
  const state = stateOf(ctx)
  if (state.releases !== null) return state.releases
  try {
    const services = await ctx.backend.services(dataDir)
    const snapshot = await services.catalog.load({ signal: AbortSignal.timeout(3000) })
    state.releases = new Map(snapshot.versions.map((version) => [version.id, version.releaseTime]))
    return state.releases
  } catch (error) {
    ctx.log('the version catalog cannot be read: collections are ordered by version number', error)
    return null
  }
}

// ---- The card of one asset ----------------------------------------------------------------------

async function regenerateUnavailable(
  ctx: EngineContext,
  input: {
    readonly summary: ReturnType<typeof summaryOf>
    readonly manifest: Awaited<ReturnType<typeof readCollectionManifest>>
    readonly record: AssetRecord
    readonly dataDir: string
    readonly licensed: boolean
  },
): Promise<string | null> {
  const { summary, manifest, record } = input
  if (summary.problem !== null) return summary.problem
  if (summary.transactionOpen) {
    return 'a transaction was cut: it is replayed or undone when the collection is next opened'
  }
  if (manifest.frozen) {
    return `the collection is frozen (${manifest.kind}, revision ${String(manifest.revision)}): it can only be read, verified and duplicated`
  }
  if (manifest.revision === 0) return 'the collection was never integrated: generate it first'
  if (summary.staged.length > 0) return 'images wait in the staging area: integrate or discard them first'
  const services = await ctx.backend.services(input.dataDir)
  if (!services.agents.supportedVersions().includes(manifest.minecraftVersion)) {
    return `no capture agent is built for Minecraft ${manifest.minecraftVersion} yet`
  }
  if (!input.licensed) return 'nothing is downloaded nor launched before the licence attestation'
  if (record.status === 'removed') {
    return `the element is not in Minecraft ${manifest.minecraftVersion} any more (removed in ${record.removedIn ?? 'an earlier version'})`
  }
  const running = runningOn(ctx, summary.id)
  if (running !== undefined) {
    return running.collectionId === null
      ? 'the library is being verified'
      : `an operation (${running.kind}) runs on this collection`
  }
  return null
}

// ---- Across versions ----------------------------------------------------------------------------

type FoundCollection = FindElementResult['collections'][number]

/**
 * Oldest version first: by release date when the catalog dates every versioned collection, by
 * version number otherwise; collections whose version is unknown last; library order on a tie.
 */
function byVersion(collections: readonly FoundCollection[], releases: Map<string, string> | null): FoundCollection[] {
  const versioned = collections.filter((collection) => collection.minecraftVersion !== null)
  const dated = releases !== null && versioned.every((collection) => releases.has(collection.minecraftVersion ?? ''))
  const order = (a: string, b: string): number => {
    if (dated) {
      const left = releases.get(a) ?? ''
      const right = releases.get(b) ?? ''
      if (left !== right) return Date.parse(left) - Date.parse(right)
    }
    return compareVersionNames(a, b)
  }
  return [...collections].sort((a, b) => {
    if (a.minecraftVersion === null || b.minecraftVersion === null) {
      return (a.minecraftVersion === null ? 1 : 0) - (b.minecraftVersion === null ? 1 : 0)
    }
    return order(a.minecraftVersion, b.minecraftVersion)
  })
}

// ---- Thumbnails ---------------------------------------------------------------------------------

/** The thumbnails' writer: the folders, then a temporary file renamed in place (atomicWriteFile). */
const writeThumbnail: ThumbnailWriter = async (file, bytes) => {
  await mkdir(path.dirname(file), { recursive: true })
  await atomicWriteFile(file, bytes)
}

/** The runs of one key (runSerially). */
export interface SerialRun {
  /** Ends with the last run of the key, the one asked during a run included. */
  done: Promise<void>
  /** The task asked while a run goes on: it runs once that run ended; null when none was asked. */
  next: (() => Promise<void>) | null
}

/**
 * Runs `task` for `key`, one run at a time. Asked while a run goes on, the task runs once more
 * after it (the task last asked: one waiting at most, never two at once for a key). `task` never
 * rejects: it reports its own failures. Resolves when the runs of the key ended.
 */
export function runSerially(runs: Map<string, SerialRun>, key: string, task: () => Promise<void>): Promise<void> {
  const going = runs.get(key)
  if (going !== undefined) {
    going.next = task
    return going.done
  }
  const entry: SerialRun = { done: Promise.resolve(), next: null }
  runs.set(key, entry)
  entry.done = (async () => {
    try {
      let current: (() => Promise<void>) | null = task
      while (current !== null) {
        entry.next = null
        await current()
        current = entry.next
      }
    } finally {
      runs.delete(key)
    }
  })()
  return entry.done
}

/**
 * The thumbnails of a collection made in advance, in the background, once its images changed (an
 * integration): the explorer then opens on thumbnails that exist. Best effort: what fails is logged
 * with its reason, and the explorer makes a missing thumbnail on demand (thumbnails.ensure). One
 * run at a time for a collection: an integration that ends during a run starts another once it
 * ended, on the index of that moment (runSerially). The library itself is only read.
 */
export function pregenerateInBackground(ctx: EngineContext, collectionId: string): Promise<void> {
  const run = async (): Promise<void> => {
    try {
      const { dir, dataDir } = await openedCollection(ctx, collectionId)
      const index = await readCollectionIndex(dir)
      if (index === null) return
      const result = await pregenerateThumbnails({
        dataDir,
        collectionId,
        collectionDir: dir,
        index,
        write: writeThumbnail,
      })
      if (result.failed.length > 0 || result.missingSource.length > 0 || result.stale.length > 0) {
        ctx.log(`thumbnails of "${collectionId}" made in advance with problems`, {
          failed: result.failed,
          missingSource: result.missingSource,
          stale: result.stale,
        })
      }
    } catch (error) {
      ctx.log(`the thumbnails of "${collectionId}" could not be made in advance`, error)
    }
  }
  return runSerially(stateOf(ctx).pregenerating, collectionId, run)
}

// ---- Commands -----------------------------------------------------------------------------------

export const explorerCommands = {
  'explorer.search': async (ctx, payload) => {
    const started = performance.now()
    const { collectionId, ...query } = payload
    const { dir } = await openedCollection(ctx, collectionId)
    const search = await searchIndexOf(ctx, collectionId, dir)
    if (search === null) {
      const manifest = await readCollectionManifest(dir)
      return {
        collectionId,
        revision: manifest.revision,
        state: 'not-generated',
        total: 0,
        offset: payload.offset,
        items: [],
        facets: emptyExplorerFacets(),
        corrected: [],
        tookMs: performance.now() - started,
      }
    }
    const result = search.search(query)
    return {
      collectionId,
      revision: search.revision,
      state: 'ready',
      total: result.total,
      offset: result.offset,
      items: result.items,
      facets: result.facets,
      corrected: result.corrected,
      tookMs: performance.now() - started,
    }
  },

  'explorer.asset': async (ctx, { collectionId, key, language }) => {
    const { root, listing } = await openReadyLibrary(ctx)
    const summary = summaryOf(listing, collectionId)
    const dir = collectionDir(root, summary)
    const manifest = await readCollectionManifest(dir)
    const search = await searchIndexOf(ctx, collectionId, dir)
    const record = search?.record(key)
    if (search === null || record === undefined) {
      throw new EngineError('not-found', `no element "${key}" in the collection "${collectionId}"`)
    }
    const { paths, settings } = await ctx.locations()
    const file = safeJoin(dir, LIBRARY_DIR, ...record.path.split('/'))

    let fingerprint: string | null = null
    try {
      fingerprint = (await fingerprintsOf(ctx, dir))?.get(key) ?? null
    } catch (error) {
      ctx.log(`the fingerprints.json of the collection "${collectionId}" cannot be read`, error)
    }
    const archived = (await archivedVersionsOf(dir, record.path))
      .sort((a, b) => compareVersionNames(b, a))
      .map((version) => ({ version, path: archiveAssetPath(version, record.path) }))

    const asset: ExplorerAsset = {
      collection: {
        id: manifest.id,
        name: manifest.name,
        kind: manifest.kind,
        minecraftVersion: manifest.minecraftVersion,
        revision: manifest.revision,
        frozen: manifest.frozen,
      },
      record,
      name: nameIn(record, language),
      file,
      fileExists: await isFile(file),
      fingerprint,
      addedAt: search.addedAt(record.addedIn),
      archived,
      variants: search.groupItems(assetGroupOf(record), language),
      regenerateUnavailable: await regenerateUnavailable(ctx, {
        summary,
        manifest,
        record,
        dataDir: paths.dataDir.path,
        licensed: settings.licenseOwnership !== undefined,
      }),
    }
    return asset
  },

  'explorer.across': async (ctx, { id, variant, language }) => {
    const { library, dataDir } = await openedLibrary(ctx)
    const found = await findElement(library, variant === null ? id : `${id}#${variant}`)
    const releases = await releaseDates(ctx, dataDir)

    const collections: AcrossVersions['collections'] = []
    for (const collection of byVersion(found.collections, releases)) {
      const dir = collectionFolder(library, collection.collectionId)
      const recordOf = collection.elements.length === 0 ? null : await recordsOf(ctx, collection.collectionId, dir)
      const elements = collection.elements.map((element) => {
        const record = recordOf?.(element.key)
        if (record === undefined) {
          throw new EngineError(
            'index-changed',
            `the index of the collection "${collection.collectionId}" changed during the search: try again`,
          )
        }
        return {
          ...element,
          file: safeJoin(dir, LIBRARY_DIR, ...element.path.split('/')),
          name: nameIn(record, language),
          sha256: record.sha256,
          width: record.width,
          height: record.height,
        }
      })
      collections.push({ ...collection, elements })
    }

    let mappingsMessage = found.mappingsMessage
    if (found.mappingProblems.length > 0) {
      const unread = found.mappingProblems.map((problem) => problem.collectionId).join(', ')
      ctx.log(`mapping tables cannot be read (${unread})`, found.mappingProblems)
      if (mappingsMessage === NO_KNOWN_MAPPING) {
        mappingsMessage = `${NO_KNOWN_MAPPING} in the tables read (the mapping tables of ${unread} cannot be read)`
      }
    }
    return {
      id: found.id,
      variant: found.variant,
      collections,
      mappings: found.mappings.map((mapping) => ({
        ...mapping,
        listedIn: [...mapping.listedIn],
        otherFoundIn: mapping.otherFoundIn.map((side) => ({ ...side, keys: [...side.keys] })),
      })),
      mappingsMessage,
    }
  },

  'thumbnails.ensure': async (ctx, { collectionId, sha256 }) => {
    const { dir, dataDir } = await openedCollection(ctx, collectionId)
    const search = await searchIndexOf(ctx, collectionId, dir)
    const record = search?.recordBySha256(sha256)
    const source =
      record !== undefined ? `${LIBRARY_DIR}/${record.path}` : ((await stagedImagesOf(ctx, dir)).get(sha256) ?? null)
    const running = stateOf(ctx).thumbnails
    const key = `${dataDir}\n${collectionId}\n${sha256}`
    const pending = running.get(key)
    if (pending !== undefined) return pending
    const made = ensureThumbnail({ dataDir, collectionId, collectionDir: dir, sha256, source, write: writeThumbnail })
    running.set(key, made)
    try {
      return await made
    } finally {
      running.delete(key)
    }
  },

  'paths.image': async (ctx, { collectionId, area, path: relative }) => {
    const { dir } = await openedCollection(ctx, collectionId)
    let file: string
    try {
      file = await safeJoinReal(dir, area, ...relative.split('/'))
    } catch (error) {
      if (!(error instanceof SafePathError)) throw error
      throw new EngineError(
        'invalid-path',
        `the image path ${area}/${relative} leaves the collection folder`,
        describe(error),
      )
    }
    // shell.openImage opens what this gives: a link that stays in the collection but leads out of
    // its area (METADATA/, another area) or to another kind of file is refused, as the protocol does.
    if (!isStrictlyInside(path.join(await realpath(dir), area), file)) {
      throw new EngineError(
        'invalid-path',
        `the image path ${area}/${relative} leads outside ${area}/ through a link`,
        file,
      )
    }
    if (!file.toLowerCase().endsWith('.png')) {
      throw new EngineError(
        'invalid-path',
        `the image path ${area}/${relative} leads to something that is not a PNG image`,
        file,
      )
    }
    return { path: file, exists: await isFile(file) }
  },
} satisfies Pick<
  CommandHandlers,
  'explorer.search' | 'explorer.asset' | 'explorer.across' | 'thumbnails.ensure' | 'paths.image'
>
