// The environment of a collection (wave U6A, D-210, D-216, D-218): its view (packs, compatibility,
// locks, what the images were drawn with, conflicts per source), its change (approved, refused when
// locked or for a pack the version cannot use, one transaction otherwise), the elements a pack
// touches, and the sources of one element with its vanilla counterpart compared pixel by pixel.
import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import {
  AssetSourcesViewSchema,
  type CollectionManifest,
  DEFAULT_COLLECTION_PROFILE,
  EnvironmentViewSchema,
  GAME_SOURCE_ID,
  HistorySchema,
  MAX_RESOURCE_PACKS,
  type PackCompatibility,
  packSourceId,
  type ResourcePackRef,
} from '@mas/contracts'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  createModStore,
  EnvironmentError,
  environmentAsset,
  type EnvironmentAccess,
  environmentId,
  environmentOverrides,
  environmentView,
  FrozenCollectionError,
  LibraryError,
  type ModStore,
  setEnvironment,
  WorkflowError,
} from '../../src/index.ts'
import { tempDir } from '../environments/modFixtures.ts'
import { addCollection, closedJournals, folderOf, tempLibrary } from '../library/libraryFixture.ts'
import { MOD_GAME } from './modWorkflowFixture.ts'
import {
  FILES,
  gameSource,
  integrated,
  IMAGES,
  manifestText,
  type PackSet,
  packSet,
  readLibrary,
  refOf,
  sourceOf,
  stageLooseImage,
  stagePlan,
  VERSION,
} from './environmentFixture.ts'

let packs: PackSet
let root: string
let modStore: ModStore

beforeAll(async () => {
  packs = await packSet()
  root = await readLibrary(packs)
  // Wave U6B: an empty mod store; the collections of these tests have no mod.
  modStore = createModStore({ dataDir: await tempDir('environment-no-mods') })
}, 60_000)

const access = (overrides: Partial<EnvironmentAccess> = {}): EnvironmentAccess => ({
  store: packs.store,
  clientJar: packs.jar,
  modStore,
  modGame: MOD_GAME,
  instance: (refs) =>
    Promise.resolve(refs.length === 0 ? null : { id: `${VERSION}__test__${environmentId(refs)}`, bytes: 1234 }),
  ...overrides,
})

/** Verdict and reason of each pack of a list, with its record's name. */
const verdicts = (list: readonly { record: { name: string } | null; compatibility: PackCompatibility | null }[]) =>
  list.map((pack) => [
    pack.record?.name ?? null,
    pack.compatibility?.verdict ?? null,
    pack.compatibility?.reason ?? null,
  ])

describe('the view of an environment', () => {
  it('shows a collection rendered with packs: packs, compatibility, sources, conflicts per source', async () => {
    const view = await environmentView(root, 'packed', access())
    expect(EnvironmentViewSchema.parse(view)).toEqual(view)
    const soft = sourceOf(packs.soft)
    const old = sourceOf(packs.old)
    expect(view).toMatchObject({
      collectionId: 'packed',
      name: 'Packed',
      kind: 'custom',
      minecraftVersion: VERSION,
      revision: 1,
      versionFormat: { major: 46, minor: 0 },
      packLimit: null,
      locked: null,
      renderedWith: [soft, old, gameSource()],
      changedSinceRender: false,
      instance: { id: `${VERSION}__test__${environmentId([refOf(packs.soft), refOf(packs.old, true)])}`, bytes: 1234 },
    })
    expect(view.packs.map((pack) => [pack.ref, pack.record])).toEqual([
      [refOf(packs.soft), packs.soft],
      [refOf(packs.old, true), packs.old],
    ])
    expect(verdicts(view.packs)).toEqual([
      ['Soft Light', 'compatible', 'same-format'],
      ['Old Times', 'partial', 'older-format'],
    ])
    expect(view.packs[0]?.compatibility?.versionFormat).toEqual({ major: 46, minor: 0 })
    expect(view.available.map((pack) => pack.record)).toEqual([packs.future])
    expect(verdicts(view.available)).toEqual([['Future', 'incompatible', 'no-format']])
    expect(view.rendering).toEqual({ render: DEFAULT_COLLECTION_PROFILE.render, sizes: null })
    // Soft Light wins stone and the wall, holds stone.png and glow.png, and hides stone.png of the
    // packs below; Old Times wins the apple, hides apple.png; the game holds every other file.
    expect(view.conflicts).toEqual([
      { source: soft.id, wins: 2, files: 2, overrides: 1 },
      { source: old.id, wins: 1, files: 2, overrides: 1 },
      { source: GAME_SOURCE_ID, wins: 0, files: 7, overrides: 0 },
    ])
  })

  it('shows a collection drawn by the game alone: no sources, no conflicts, every pack available', async () => {
    const view = await environmentView(root, 'vanilla', access())
    expect(view).toMatchObject({
      packs: [],
      renderedWith: null,
      changedSinceRender: false,
      conflicts: null,
      instance: null,
      locked: null,
    })
    // Newest import first.
    expect(verdicts(view.available)).toEqual([
      ['Future', 'incompatible', 'no-format'],
      ['Old Times', 'partial', 'older-format'],
      ['Soft Light', 'compatible', 'same-format'],
    ])
  })

  it('checks nothing while the version is not installed, and refuses packs before 1.6.1', async () => {
    const unknown = await environmentView(root, 'packed', access({ clientJar: null }))
    expect(unknown.versionFormat).toBeNull()
    expect(unknown.packs.map((pack) => pack.compatibility)).toEqual([null, null])
    expect(unknown.available.map((pack) => pack.compatibility)).toEqual([null])

    const library = await tempLibrary()
    const alpha = await integratedVersion(library, '1.5.2')
    const view = await environmentView(library, alpha, access({ clientJar: null }))
    expect(view).toMatchObject({ minecraftVersion: '1.5.2', versionFormat: null, packLimit: 'texture-packs' })
    expect(view.available.map((pack) => pack.compatibility?.reason)).toEqual([
      'texture-packs',
      'texture-packs',
      'texture-packs',
    ])
  })

  it('names a pack no longer kept, and says one pack at a time for 1.6.x', async () => {
    const library = await tempLibrary()
    const id = await integratedVersion(library, '1.6.4', [
      { sha256: 'f'.repeat(64), name: 'Gone', allowIncompatible: true },
    ])
    const view = await environmentView(library, id, access({ clientJar: null }))
    expect(view.packLimit).toBe('one-pack')
    expect(view.versionFormat).toEqual({ major: 1, minor: 0 })
    expect(view.packs).toEqual([
      { ref: { sha256: 'f'.repeat(64), name: 'Gone', allowIncompatible: true }, record: null, compatibility: null },
    ])
  })

  it('says when the packs differ from those the images were drawn with', async () => {
    const library = await tempLibrary()
    await integrated(library, {
      id: 'drawn',
      name: 'Drawn',
      packs: [refOf(packs.soft)],
      sources: [sourceOf(packs.soft), gameSource()],
      elements: [{ key: 'inventory/minecraft:stone', path: 'blocks/stone.png', image: IMAGES.stone, source: null }],
    })
    await integrated(library, {
      id: 'plain',
      name: 'Plain',
      elements: [{ key: 'inventory/minecraft:stone', path: 'blocks/stone.png', image: IMAGES.stone }],
    })
    await addCollection(library, 'new', 'New')
    expect((await environmentView(library, 'drawn', access())).changedSinceRender).toBe(false)
    expect((await environmentView(library, 'plain', access())).changedSinceRender).toBe(false)

    await setEnvironment(library, 'drawn', { resourcePacks: [refOf(packs.old, true)], confirm: true }, access())
    await setEnvironment(library, 'plain', { resourcePacks: [refOf(packs.soft)], confirm: true }, access())
    await setEnvironment(library, 'new', { resourcePacks: [refOf(packs.soft)], confirm: true }, access())
    expect((await environmentView(library, 'drawn', access())).changedSinceRender).toBe(true)
    expect((await environmentView(library, 'plain', access())).changedSinceRender).toBe(true)
    // Nothing drawn yet: nothing changed since.
    expect((await environmentView(library, 'new', access())).changedSinceRender).toBe(false)

    await setEnvironment(library, 'drawn', { resourcePacks: [refOf(packs.soft)], confirm: true }, access())
    expect((await environmentView(library, 'drawn', access())).changedSinceRender).toBe(false)
  })
})

/** A collection of `version`, integrated with one image (no graph), with these packs in its profile. */
async function integratedVersion(library: string, version: string, refs: ResourcePackRef[] = []): Promise<string> {
  const id = `v${version.replace(/\./g, '-')}`
  await integrated(library, {
    id,
    name: `Version ${version}`,
    version,
    packs: refs,
    elements: [{ key: 'inventory/minecraft:stone', path: 'blocks/stone.png', image: IMAGES.stone }],
  })
  return id
}

describe('the locks of an environment', () => {
  it('is frozen, staged or busy, in that order; an integrated plan is no lock', async () => {
    const library = await tempLibrary()
    const element = { key: 'inventory/minecraft:stone', path: 'blocks/stone.png', image: IMAGES.stone }
    await integrated(library, { id: 'hist', name: 'Hist', kind: 'historical', elements: [element] })
    await integrated(library, { id: 'staged', name: 'Staged', elements: [element] })
    await integrated(library, { id: 'loose', name: 'Loose', elements: [element] })
    await integrated(library, { id: 'done', name: 'Done', elements: [element] })
    await stagePlan(library, 'staged', 'staged')
    await stageLooseImage(library, 'loose')
    await stagePlan(library, 'done', 'integrated')

    const lockOf = async (id: string, busy = false) => (await environmentView(library, id, access({ busy }))).locked
    expect(await lockOf('hist', true)).toBe('frozen')
    expect(await lockOf('staged', true)).toBe('staged')
    expect(await lockOf('loose')).toBe('staged')
    expect(await lockOf('done')).toBeNull()
    expect(await lockOf('done', true)).toBe('busy')
  })
})

describe('changing an environment', () => {
  async function refusal(promise: Promise<unknown>): Promise<unknown> {
    return promise.then(
      () => {
        throw new Error('not refused')
      },
      (error: unknown) => error,
    )
  }

  const problemOf = (error: unknown) => (error instanceof EnvironmentError ? error.problem : error)

  it('refuses each lock and each pack the version cannot use, and writes nothing', async () => {
    const library = await tempLibrary()
    const element = { key: 'inventory/minecraft:stone', path: 'blocks/stone.png', image: IMAGES.stone }
    await integrated(library, { id: 'open', name: 'Open', elements: [element] })
    await integrated(library, { id: 'hist', name: 'Hist', kind: 'historical', elements: [element] })
    await integrated(library, { id: 'staged', name: 'Staged', elements: [element] })
    await stagePlan(library, 'staged', 'rendering')
    const alpha = await integratedVersion(library, '1.5.2')
    const six = await integratedVersion(library, '1.6.4')
    const ids = ['open', 'hist', 'staged', alpha, six]
    const before = new Map<string, [string, string[]]>()
    for (const id of ids)
      before.set(id, [await manifestText(library, id), await closedJournals(await folderOf(library, id))])

    const set = (
      id: string,
      resourcePacks: ResourcePackRef[],
      extra: Partial<EnvironmentAccess> = {},
      confirm = true,
    ) => refusal(setEnvironment(library, id, { resourcePacks, confirm }, access(extra)))
    const soft = refOf(packs.soft)

    const notConfirmed = await set('open', [soft], {}, false)
    expect(notConfirmed).toBeInstanceOf(WorkflowError)
    expect((notConfirmed as WorkflowError).code).toBe('not-confirmed')
    const frozen = await set('hist', [soft])
    expect(frozen).toBeInstanceOf(FrozenCollectionError)
    const staged = await set('staged', [soft])
    expect(staged).toBeInstanceOf(WorkflowError)
    expect((staged as WorkflowError).code).toBe('staging-not-empty')
    const busy = await set('open', [soft], { busy: true })
    expect(busy).toBeInstanceOf(LibraryError)
    expect((busy as LibraryError).code).toBe('locked')
    const twice = await set('open', [soft, refOf(packs.soft, true)])
    expect((twice as WorkflowError).code).toBe('invalid-input')

    expect(problemOf(await set('open', [{ sha256: 'f'.repeat(64), name: 'Gone', allowIncompatible: false }]))).toBe(
      'pack-missing',
    )
    expect(problemOf(await set('open', [refOf(packs.future, true)]))).toBe('pack-incompatible')
    expect(problemOf(await set('open', [soft, refOf(packs.old)]))).toBe('pack-not-accepted')
    expect(problemOf(await set('open', [soft], { clientJar: null }))).toBe('version-format-unknown')
    expect(problemOf(await set(alpha, [soft], { clientJar: null }))).toBe('texture-packs')
    expect(problemOf(await set(six, [refOf(packs.soft, true), refOf(packs.old, true)], { clientJar: null }))).toBe(
      'too-many-packs',
    )
    const many = Array.from({ length: MAX_RESOURCE_PACKS + 1 }, (_, index) => ({
      sha256: index.toString(16).padStart(64, '0'),
      name: `Pack ${index}`,
      allowIncompatible: false,
    }))
    expect(problemOf(await set('open', many))).toBe('too-many-packs')

    for (const id of ids) {
      expect([await manifestText(library, id), await closedJournals(await folderOf(library, id))]).toEqual(
        before.get(id),
      )
    }
  })

  it('writes the packs and one history line, names from the kept packs, and nothing for the same list', async () => {
    const library = await tempLibrary()
    await integrated(library, {
      id: 'shown',
      name: 'Shown',
      elements: [{ key: 'inventory/minecraft:stone', path: 'blocks/stone.png', image: IMAGES.stone }],
    })
    const dir = await folderOf(library, 'shown')
    const images = await readdir(path.join(dir, 'LIBRARY', 'blocks'))
    const seen: (readonly ResourcePackRef[])[] = []
    const watched = access({
      instance: (refs) => {
        seen.push(refs)
        return Promise.resolve(refs.length === 0 ? null : { id: environmentId(refs), bytes: 1 })
      },
    })
    const view = await setEnvironment(
      library,
      'shown',
      {
        resourcePacks: [
          { sha256: packs.old.sha256, name: 'typed by someone', allowIncompatible: true },
          { sha256: packs.soft.sha256, name: 'another name', allowIncompatible: false },
        ],
        confirm: true,
      },
      watched,
    )
    const wanted = [refOf(packs.old, true), refOf(packs.soft)]
    expect(view.packs.map((pack) => pack.ref)).toEqual(wanted)
    expect(view.instance).toEqual({ id: environmentId(wanted), bytes: 1 })
    expect(seen.at(-1)).toEqual(wanted)
    const manifest = JSON.parse(await manifestText(library, 'shown')) as CollectionManifest
    expect(manifest.formatVersion).toBe('1.1')
    expect(manifest.profile.resourcePacks).toEqual(wanted)
    expect(manifest.revision).toBe(1)
    expect(await readdir(path.join(dir, 'LIBRARY', 'blocks'))).toEqual(images)
    const history = async () =>
      HistorySchema.parse(JSON.parse(await readFile(path.join(dir, 'METADATA', 'history.json'), 'utf8'))).operations
    expect((await history()).at(-1)).toMatchObject({
      operation: 'environment',
      summaryCode: 'environment',
      summaryParams: { packs: 2, added: 2, removed: 0, moved: 0 },
    })

    // The same packs and acceptances, whatever names are sent: nothing written.
    const journals = await closedJournals(dir)
    const text = await manifestText(library, 'shown')
    const same = await setEnvironment(
      library,
      'shown',
      { resourcePacks: wanted.map((ref) => ({ ...ref, name: 'renamed' })), confirm: true },
      watched,
    )
    expect(same.packs.map((pack) => pack.ref)).toEqual(wanted)
    expect(await closedJournals(dir)).toEqual(journals)
    expect(await manifestText(library, 'shown')).toBe(text)

    // Soft Light to the top: one pack moved. Then the game alone, even with the version not installed.
    await setEnvironment(
      library,
      'shown',
      { resourcePacks: [wanted[1], wanted[0]] as ResourcePackRef[], confirm: true },
      watched,
    )
    expect((await history()).at(-1)?.summaryParams).toEqual({ packs: 2, added: 0, removed: 0, moved: 1 })
    const none = await setEnvironment(
      library,
      'shown',
      { resourcePacks: [], confirm: true },
      access({ clientJar: null }),
    )
    expect(none.packs).toEqual([])
    expect((JSON.parse(await manifestText(library, 'shown')) as CollectionManifest).formatVersion).toBe('1.0')
    expect((await history()).at(-1)?.summaryParams).toEqual({ packs: 0, added: 0, removed: 2, moved: 0 })
  })

  // D-216: an acceptance is a standing permission, kept on any pack, so that an update to a version
  // that calls a pack made for another version renders with it (lot G).
  it('keeps an acceptance on a pack the version calls compatible, and changing only it moves no pack', async () => {
    const library = await tempLibrary()
    await integrated(library, {
      id: 'ahead',
      name: 'Ahead',
      elements: [{ key: 'inventory/minecraft:stone', path: 'blocks/stone.png', image: IMAGES.stone }],
    })
    const dir = await folderOf(library, 'ahead')
    const view = await setEnvironment(
      library,
      'ahead',
      { resourcePacks: [refOf(packs.soft, true)], confirm: true },
      access(),
    )
    expect(view.packs.map((pack) => [pack.ref.allowIncompatible, pack.compatibility?.verdict])).toEqual([
      [true, 'compatible'],
    ])
    const manifest = JSON.parse(await manifestText(library, 'ahead')) as CollectionManifest
    expect(manifest.profile.resourcePacks).toEqual([refOf(packs.soft, true)])

    // The acceptance withdrawn: written, with a history line that adds, removes and moves nothing.
    await setEnvironment(library, 'ahead', { resourcePacks: [refOf(packs.soft)], confirm: true }, access())
    expect((JSON.parse(await manifestText(library, 'ahead')) as CollectionManifest).profile.resourcePacks).toEqual([
      refOf(packs.soft),
    ])
    const history = HistorySchema.parse(
      JSON.parse(await readFile(path.join(dir, 'METADATA', 'history.json'), 'utf8')),
    ).operations
    expect(history.at(-1)).toMatchObject({
      operation: 'environment',
      summaryParams: { packs: 1, added: 0, removed: 0, moved: 0 },
    })
  })
})

describe('the elements a pack touches', () => {
  it('lists the elements whose files a pack holds, sorted by key, by page and by source', async () => {
    const soft = packSourceId(packs.soft.sha256)
    const old = packSourceId(packs.old.sha256)
    const all = await environmentOverrides(root, 'packed', { source: null, offset: 0, limit: 50 })
    expect(all).toEqual({
      collectionId: 'packed',
      total: 3,
      items: [
        {
          key: 'blockstate/minecraft:stone_wall',
          path: 'blockstates/stone_wall.png',
          winner: soft,
          sources: [soft, GAME_SOURCE_ID],
        },
        { key: 'inventory/minecraft:apple', path: 'items/apple.png', winner: old, sources: [old, GAME_SOURCE_ID] },
        {
          key: 'inventory/minecraft:stone',
          path: 'blocks/stone.png',
          winner: soft,
          sources: [soft, old, GAME_SOURCE_ID],
        },
      ],
    })
    const page = await environmentOverrides(root, 'packed', { source: null, offset: 1, limit: 1 })
    expect(page.total).toBe(3)
    expect(page.items.map((item) => item.key)).toEqual(['inventory/minecraft:apple'])
    const byOld = await environmentOverrides(root, 'packed', { source: old, offset: 0, limit: 50 })
    expect(byOld.total).toBe(2)
    expect(byOld.items.map((item) => item.key)).toEqual(['inventory/minecraft:apple', 'inventory/minecraft:stone'])
    expect(
      (await environmentOverrides(root, 'packed', { source: 'pack-000000000000', offset: 0, limit: 5 })).total,
    ).toBe(0)
    expect(await environmentOverrides(root, 'vanilla', { source: null, offset: 0, limit: 5 })).toEqual({
      collectionId: 'vanilla',
      total: 0,
      items: [],
    })
    const bad = await environmentOverrides(root, 'packed', { source: null, offset: 0, limit: 0 }).catch(
      (e: unknown) => e,
    )
    expect((bad as WorkflowError).code).toBe('invalid-input')
  })
})

/** The SHA-256 and the weight of an image in a collection's LIBRARY/, read from the disk. */
async function imageFacts(id: string, relative: string): Promise<{ sha256: string; bytes: number }> {
  const bytes = await readFile(path.join(await folderOf(root, id), 'LIBRARY', ...relative.split('/')))
  return { sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length }
}

describe('the sources of one element', () => {
  it('gives the sources, the files with their providers, the winner and the vanilla image compared', async () => {
    const soft = sourceOf(packs.soft)
    const old = sourceOf(packs.old)
    const stone = await environmentAsset(root, 'packed', 'inventory/minecraft:stone')
    expect(AssetSourcesViewSchema.parse(stone)).toEqual(stone)
    // The fingerprint and the weight of both images, for the comparator's details (seen in the U6A trial).
    const own = await imageFacts('packed', 'blocks/stone.png')
    const plain = await imageFacts('vanilla', 'blocks/stone.png')
    expect(own.sha256).not.toBe(plain.sha256)
    expect(stone).toEqual({
      collectionId: 'packed',
      key: 'inventory/minecraft:stone',
      path: 'blocks/stone.png',
      ...own,
      sources: [soft, old, gameSource()],
      winner: soft.id,
      codeDriven: false,
      reason: null,
      files: [
        { path: FILES.stoneItem, providers: [GAME_SOURCE_ID] },
        { path: FILES.stoneModel, providers: [GAME_SOURCE_ID] },
        { path: FILES.stoneTexture, providers: [soft.id, old.id, GAME_SOURCE_ID] },
      ],
      // Same size first (not `a-big`, 16 px), never a collection drawn with a pack nor another version.
      // Five pixels differ; a pixel transparent in both images differs by its hidden colour only.
      vanilla: {
        collectionId: 'vanilla',
        name: 'Vanilla',
        path: 'blocks/stone.png',
        ...plain,
        differentPixels: 5,
        pixels: 64,
      },
    })
  })

  it('takes a current collection first, says when the sizes differ, and names no file drawn by code', async () => {
    const wall = await environmentAsset(root, 'packed', 'blockstate/minecraft:stone_wall')
    expect(wall.vanilla).toEqual({
      collectionId: 'z-current',
      name: 'Current',
      path: 'blockstates/stone_wall.png',
      ...(await imageFacts('z-current', 'blockstates/stone_wall.png')),
      differentPixels: 0,
      pixels: 64,
    })
    const apple = await environmentAsset(root, 'packed', 'inventory/minecraft:apple')
    expect(apple.vanilla).toEqual({
      collectionId: 'a-big',
      name: 'A big one',
      path: 'items/apple.png',
      ...(await imageFacts('a-big', 'items/apple.png')),
      differentPixels: null,
      pixels: null,
    })
    const compass = await environmentAsset(root, 'packed', 'inventory/minecraft:compass')
    expect(compass).toMatchObject({
      winner: null,
      codeDriven: true,
      reason: 'the needle is drawn by code',
      files: [],
      vanilla: null,
    })
  })

  it('gives the game alone for a collection without packs, and refuses an unknown element', async () => {
    const stone = await environmentAsset(root, 'vanilla', 'inventory/minecraft:stone')
    expect(stone).toMatchObject({
      sources: [gameSource()],
      winner: GAME_SOURCE_ID,
      files: [
        { path: FILES.stoneItem, providers: [GAME_SOURCE_ID] },
        { path: FILES.stoneModel, providers: [GAME_SOURCE_ID] },
        { path: FILES.stoneTexture, providers: [GAME_SOURCE_ID] },
      ],
      vanilla: null,
    })
    // No resource graph: no file is known, so no winner either.
    expect((await environmentAsset(root, 'a-big', 'inventory/minecraft:apple')).winner).toBeNull()
    const missing = await environmentAsset(root, 'packed', 'inventory/minecraft:nothing').catch((e: unknown) => e)
    expect(missing).toBeInstanceOf(LibraryError)
    expect((missing as LibraryError).code).toBe('not-found')
  })
})
