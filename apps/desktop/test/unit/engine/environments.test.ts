// Wave U6A (D-210, D-215, D-216, D-217): the environment commands of the real engine over the test
// backend (a synthetic 26.2 jar whose version.json names its pack format 88.0, the fake agent drawing
// squares): packs imported as an operation and listed, the environment of a collection shown and
// changed after approval, with its locks and its refusals by code, and generations whose game is
// prepared with the collection's packs (its own instance, index 1.1 sources) or without any (the game
// alone, exactly as before). Every pack and image is made by the test (I-4).
import { mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { GAME_SOURCE_ID, packSourceId, type ResourcePackRef } from '@mas/contracts'
import type { OperationSnapshot } from '@mas/contracts/ipc'
import { environmentId, readHistoryFile } from '@mas/core'
import { buildStoredZip, encodeTestPng, iconImage } from '@mas/core/testing'
import { expect, test } from 'vitest'
import { startTestEngine, type TestEngine } from './engineHarness.ts'

const VERSION = '26.2'
const STONE = 'inventory/minecraft:stone'
const STONE_TEXTURE = 'assets/minecraft/textures/block/stone.png'

const text = (value: string) => new Uint8Array(Buffer.from(value, 'utf8'))
const mcmeta = (pack: Record<string, unknown>) =>
  text(JSON.stringify({ pack: { description: 'made by the test', ...pack } }))

/** 26.2 reads format 88.0: compatible. */
const RED_STONE = {
  'pack.mcmeta': mcmeta({ min_format: 88, max_format: 88 }),
  [STONE_TEXTURE]: encodeTestPng(iconImage(16, [200, 30, 30])),
}
/** Made for 1.21.1 (format 34): 26.2 says it is for an older version (partial). */
const OLD_PACK = { 'pack.mcmeta': mcmeta({ pack_format: 34 }) }

async function writeZip(engine: TestEngine, name: string, files: Record<string, Uint8Array>): Promise<string> {
  const file = path.join(engine.root, 'inputs', `${name}.zip`)
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, buildStoredZip(new Map(Object.entries(files))))
  return file
}

async function writeFolder(engine: TestEngine, name: string, files: Record<string, Uint8Array>): Promise<string> {
  const folder = path.join(engine.root, 'inputs', name)
  for (const [relative, bytes] of Object.entries(files)) {
    const file = path.join(folder, ...relative.split('/'))
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, bytes)
  }
  return folder
}

async function importPack(engine: TestEngine, file: string, origin: 'zip' | 'folder' = 'zip') {
  const { operationId } = await engine.call('packs.import', { path: file, origin })
  return engine.finished(operationId)
}

function imported(snapshot: OperationSnapshot) {
  if (snapshot.kind !== 'pack-import' || snapshot.result === null) {
    throw new Error(`not a succeeded import: ${snapshot.state} ${snapshot.error?.code ?? ''}`)
  }
  return snapshot.result
}

async function install(engine: TestEngine, version = VERSION): Promise<void> {
  const done = await engine.finished((await engine.call('versions.install', { version })).operationId)
  expect(done.state).toBe('succeeded')
}

/** A library, a collection of 26.2 with the two test packs kept, 26.2 installed. */
async function collectionWithPacks(engine: TestEngine, id: string) {
  await engine.newCollection(id)
  const red = imported(await importPack(engine, await writeZip(engine, 'Red stone', RED_STONE))).pack
  const old = imported(await importPack(engine, await writeZip(engine, 'Old pack', OLD_PACK))).pack
  await install(engine)
  return { red, old }
}

test('packs are imported as an operation, kept once, listed newest first; a refusal says its code', async () => {
  const engine = await startTestEngine()
  const zip = await writeZip(engine, 'Red stone', RED_STONE)

  const first = await importPack(engine, zip)
  expect(first.state).toBe('succeeded')
  const kept = imported(first)
  expect(kept.alreadyPresent).toBe(false)
  expect(kept.pack).toMatchObject({ name: 'Red stone', origin: 'zip' })
  const seen = engine.operations.filter((snapshot) => snapshot.id === first.id)
  expect(seen.every((snapshot) => snapshot.kind === 'pack-import' && snapshot.collectionId === null)).toBe(true)
  expect(new Set(seen.map((snapshot) => snapshot.stage))).toContain('importing')
  expect(seen.every((snapshot) => snapshot.progress === null || snapshot.progress.unit === 'bytes')).toBe(true)

  const again = imported(await importPack(engine, zip))
  expect(again).toMatchObject({ alreadyPresent: true, pack: { sha256: kept.pack.sha256 } })

  const folder = imported(await importPack(engine, await writeFolder(engine, 'Folder pack', RED_STONE), 'folder'))
  expect(folder.pack).toMatchObject({ name: 'Folder pack', origin: 'folder' })
  expect((await engine.call('packs.list', {})).packs.map((pack) => pack.sha256)).toEqual([
    folder.pack.sha256,
    kept.pack.sha256,
  ])

  // Refusals: the store's code, the input named; nothing more is kept.
  const noMcmeta = await importPack(engine, await writeZip(engine, 'Not a pack', { 'readme.txt': text('hello') }))
  expect(noMcmeta.state).toBe('failed')
  expect(noMcmeta.error?.code).toBe('no-pack-mcmeta')
  expect(noMcmeta.error?.detail).toContain('Not a pack.zip')
  expect((await importPack(engine, zip, 'folder')).error?.code).toBe('not-a-folder')
  expect((await importPack(engine, path.join(engine.root, 'inputs', 'absent.zip'))).error?.code).toBe('not-found')
  expect((await engine.refusal('packs.import', { path: 'relative.zip', origin: 'zip' })).code).toBe('invalid-path')
  expect((await engine.call('packs.list', {})).packs).toHaveLength(2)
})

test('the environment of a collection is shown, changed after approval, and refused by code', async () => {
  const engine = await startTestEngine()
  await engine.newCollection('crisp')
  const red = imported(await importPack(engine, await writeZip(engine, 'Red stone', RED_STONE))).pack
  const old = imported(await importPack(engine, await writeZip(engine, 'Old pack', OLD_PACK))).pack
  const redRef: ResourcePackRef = { sha256: red.sha256, name: red.name, allowIncompatible: false }
  const oldRef: ResourcePackRef = { sha256: old.sha256, name: old.name, allowIncompatible: false }

  // 26.2 is not installed: its pack format is not known yet, so nothing can be checked nor set.
  const before = await engine.call('environment.get', { collectionId: 'crisp' })
  expect(before).toMatchObject({
    collectionId: 'crisp',
    minecraftVersion: VERSION,
    versionFormat: null,
    packLimit: null,
    packs: [],
    locked: null,
    renderedWith: null,
    changedSinceRender: false,
    instance: null,
    conflicts: null,
  })
  expect(before.available.map((item) => [item.record.sha256, item.compatibility])).toEqual([
    [old.sha256, null],
    [red.sha256, null],
  ])
  const unknown = await engine.refusal('environment.set', {
    collectionId: 'crisp',
    resourcePacks: [redRef],
    confirm: true,
  })
  expect(unknown.code).toBe('version-format-unknown')

  await install(engine)
  const installed = await engine.call('environment.get', { collectionId: 'crisp' })
  expect(installed.versionFormat).toEqual({ major: 88, minor: 0 })
  expect(installed.available.map((item) => item.compatibility?.verdict)).toEqual(['partial', 'compatible'])

  // Refusals, nothing written: no confirmation, a partial pack not accepted, a pack not kept.
  const notConfirmed = await engine.refusal('environment.set', {
    collectionId: 'crisp',
    resourcePacks: [redRef],
    confirm: false as never,
  })
  expect(notConfirmed.code).toBe('not-confirmed')
  const notAccepted = await engine.refusal('environment.set', {
    collectionId: 'crisp',
    resourcePacks: [redRef, oldRef],
    confirm: true,
  })
  expect(notAccepted.code).toBe('pack-not-accepted')
  expect(notAccepted.message).toContain('Old pack')
  expect(notAccepted.detail).toContain(old.sha256)
  expect(notAccepted.detail).toContain('partial')
  const missing = await engine.refusal('environment.set', {
    collectionId: 'crisp',
    resourcePacks: [{ sha256: 'f'.repeat(64), name: 'Gone', allowIncompatible: false }],
    confirm: true,
  })
  expect(missing.code).toBe('pack-missing')
  const { path: dir } = await engine.call('paths.folder', { target: 'collection', collectionId: 'crisp' })
  const environmentLines = async () =>
    ((await readHistoryFile(dir))?.operations ?? []).filter((entry) => entry.operation === 'environment')
  expect(await environmentLines()).toEqual([])

  // Approved: one history line; the change is announced, also when nothing had to be written.
  const refs = [redRef, { ...oldRef, allowIncompatible: true }]
  const changedBefore = engine.changed.length
  const view = await engine.call('environment.set', { collectionId: 'crisp', resourcePacks: refs, confirm: true })
  expect(view.packs.map((pack) => [pack.ref.sha256, pack.ref.allowIncompatible, pack.compatibility?.verdict])).toEqual([
    [red.sha256, false, 'compatible'],
    [old.sha256, true, 'partial'],
  ])
  expect(view.locked).toBeNull()
  expect(engine.changed.slice(changedBefore)).toEqual([['crisp']])
  expect(await environmentLines()).toHaveLength(1)
  await engine.call('environment.set', { collectionId: 'crisp', resourcePacks: refs, confirm: true })
  expect(await environmentLines()).toHaveLength(1)
  expect(engine.changed.slice(changedBefore)).toEqual([['crisp'], ['crisp']])

  // The instance of the environment, once prepared: its folder name and its disk use.
  const instanceId = `${VERSION}__fake__${environmentId(refs)}`
  const options = path.join(engine.dirs.data, 'instances', instanceId, 'game', 'options.txt')
  await mkdir(path.dirname(options), { recursive: true })
  await writeFile(options, 'lang:en_us\n')
  expect((await engine.call('environment.get', { collectionId: 'crisp' })).instance).toEqual({
    id: instanceId,
    bytes: 'lang:en_us\n'.length,
  })

  // Back to the game alone: always allowed when unlocked; the shared instance is shown then.
  const vanilla = await engine.call('environment.set', { collectionId: 'crisp', resourcePacks: [], confirm: true })
  expect(vanilla.packs).toEqual([])
  expect(vanilla.instance).toBeNull()
})

test('the environment is locked while an operation works on the collection', { timeout: 60_000 }, async () => {
  const engine = await startTestEngine({ renderDelayMs: 200 })
  const { red } = await collectionWithPacks(engine, 'busy')
  const refs = [{ sha256: red.sha256, name: red.name, allowIncompatible: false }]
  const { operationId } = await engine.call('collections.generate', { id: 'busy' })
  expect((await engine.call('environment.get', { collectionId: 'busy' })).locked).toBe('busy')
  const refused = await engine.refusal('environment.set', { collectionId: 'busy', resourcePacks: refs, confirm: true })
  expect(refused.code).toBe('locked')
  await engine.call('operations.cancel', { operationId })
  expect((await engine.finished(operationId)).state).toBe('cancelled')
  expect((await engine.call('environment.get', { collectionId: 'busy' })).locked).toBeNull()
})

test(
  'a generation launches the game with the collection packs; its images name their sources',
  { timeout: 60_000 },
  async () => {
    const engine = await startTestEngine()
    const { red, old } = await collectionWithPacks(engine, 'packs')
    const refs: ResourcePackRef[] = [
      { sha256: red.sha256, name: red.name, allowIncompatible: false },
      { sha256: old.sha256, name: old.name, allowIncompatible: true },
    ]
    await engine.call('environment.set', { collectionId: 'packs', resourcePacks: refs, confirm: true })
    await engine.generateAndIntegrate('packs')

    // The instance of the environment: packs kept by the store, checked, accepted only when partial.
    const packsDir = path.join(engine.dirs.data, 'environments', 'packs')
    const prepared = engine.backend.preparations.at(-1)
    expect(prepared?.version).toBe(VERSION)
    expect(prepared?.access.environment?.id).toBe(environmentId(refs))
    expect(prepared?.instance).toEqual({
      id: environmentId(refs),
      resourcePacks: [
        { path: path.join(packsDir, `${red.sha256}.zip`), sha256: red.sha256, acceptIncompatible: false },
        { path: path.join(packsDir, `${old.sha256}.zip`), sha256: old.sha256, acceptIncompatible: true },
      ],
    })

    const view = await engine.call('environment.get', { collectionId: 'packs' })
    const redId = packSourceId(red.sha256)
    expect(view.renderedWith?.map((source) => source.id)).toEqual([redId, packSourceId(old.sha256), GAME_SOURCE_ID])
    expect(view.changedSinceRender).toBe(false)
    expect(view.conflicts?.find((entry) => entry.source === redId)).toMatchObject({ wins: 1, overrides: 1 })

    const overrides = await engine.call('environment.overrides', {
      collectionId: 'packs',
      source: null,
      offset: 0,
      limit: 20,
    })
    expect(overrides.items.map((item) => [item.key, item.winner])).toEqual([[STONE, redId]])

    // A collection of the same version without packs: the game alone, exactly as before.
    await engine.newCollection('plain')
    await engine.generateAndIntegrate('plain')
    const plain = engine.backend.preparations.at(-1)
    expect(plain?.instance).toBeNull()
    expect(plain !== undefined && 'environment' in plain.access).toBe(false)
    expect((await engine.call('environment.get', { collectionId: 'plain' })).renderedWith).toBeNull()

    const asset = await engine.call('environment.asset', { collectionId: 'packs', key: STONE })
    expect(asset.winner).toBe(redId)
    expect(asset.files.find((file) => file.path === STONE_TEXTURE)?.providers).toEqual([redId, GAME_SOURCE_ID])
    // The fake agent draws by key: the same image in both, compared pixel by pixel.
    expect(asset.vanilla).toMatchObject({ collectionId: 'plain', differentPixels: 0 })
    expect(
      (await engine.refusal('environment.asset', { collectionId: 'packs', key: 'inventory/minecraft:nope' })).code,
    ).toBe('not-found')

    // A regeneration renders with the same packs (the workflow refuses any other environment).
    const regenerated = await engine.finished(
      (await engine.call('collections.regenerate', { id: 'packs', keys: [STONE] })).operationId,
    )
    expect(regenerated.state).toBe('succeeded')
    expect(engine.backend.preparations.at(-1)?.instance?.id).toBe(environmentId(refs))
  },
)

test('a pack whose filter Cubefolio cannot read as Java does fails the run with its own code', async () => {
  const engine = await startTestEngine()
  await engine.newCollection('filtered')
  await install(engine)
  // `a++` is possessive in Java, a syntax error in JavaScript: never read with another meaning.
  const files = {
    'pack.mcmeta': text(
      JSON.stringify({
        pack: { description: 'filter', min_format: 88, max_format: 88 },
        filter: { block: [{ namespace: 'minecraft', path: 'a++' }] },
      }),
    ),
  }
  const pack = imported(await importPack(engine, await writeZip(engine, 'Possessive', files))).pack
  const refs = [{ sha256: pack.sha256, name: pack.name, allowIncompatible: false }]
  await engine.call('environment.set', { collectionId: 'filtered', resourcePacks: refs, confirm: true })
  const failed = await engine.finished((await engine.call('collections.generate', { id: 'filtered' })).operationId)
  expect(failed.state).toBe('failed')
  expect(failed.error?.code).toBe('pack-unreadable')
  expect(failed.error?.detail).toContain(`pack: Possessive (${pack.sha256})`)
  expect(failed.error?.detail).toContain('PackPatternError')
  // Nothing was staged: the pack can be removed at once.
  expect((await engine.call('environment.get', { collectionId: 'filtered' })).locked).toBeNull()
  await engine.call('environment.set', { collectionId: 'filtered', resourcePacks: [], confirm: true })
})

test('a pack ZIP damaged after its import fails the run with the pack named, not an archive error', async () => {
  const engine = await startTestEngine()
  const { red } = await collectionWithPacks(engine, 'damaged')
  const refs = [{ sha256: red.sha256, name: red.name, allowIncompatible: false }]
  await engine.call('environment.set', { collectionId: 'damaged', resourcePacks: refs, confirm: true })
  // The test damages its own kept copy, in its own temporary data folder: same size, every byte changed.
  const zip = path.join(engine.dirs.data, 'environments', 'packs', `${red.sha256}.zip`)
  await writeFile(zip, Buffer.alloc(red.bytes, 0x5a))
  const failed = await engine.finished((await engine.call('collections.generate', { id: 'damaged' })).operationId)
  expect(failed.state).toBe('failed')
  expect(failed.error?.code).toBe('pack-unreadable')
  expect(failed.error?.message).toContain('Red stone')
  expect(failed.error?.message).toContain('import it again')
  expect(failed.error?.detail).toContain(`pack: Red stone (${red.sha256})`)
  expect(failed.error?.detail).toContain('ArchiveError')

  // Another size: the store sees it before any operation, and names the pack too.
  await writeFile(zip, 'not a zip any more')
  const refused = await engine.refusal('collections.generate', { id: 'damaged' })
  expect(refused.code).toBe('pack-record-unreadable')
  expect(refused.message).toContain('Red stone')
  expect(refused.message).toContain('import it again')
})

test('a game is never prepared for a collection whose pack is no longer kept', { timeout: 60_000 }, async () => {
  const engine = await startTestEngine()
  const { red } = await collectionWithPacks(engine, 'lost')
  const refs = [{ sha256: red.sha256, name: red.name, allowIncompatible: false }]
  await engine.call('environment.set', { collectionId: 'lost', resourcePacks: refs, confirm: true })
  // The test removes its own pack from its own temporary data folder.
  await rm(path.join(engine.dirs.data, 'environments', 'packs', `${red.sha256}.zip`))
  const operationsBefore = engine.operations.length
  const refused = await engine.refusal('collections.generate', { id: 'lost' })
  expect(refused.code).toBe('pack-missing')
  expect(refused.message).toContain('Red stone')
  expect(engine.operations.length).toBe(operationsBefore)
  expect(engine.backend.preparations).toHaveLength(0)
  const view = await engine.call('environment.get', { collectionId: 'lost' })
  expect(view.packs[0]?.record).toBeNull()

  // The version not installed: checked once it is prepared, and the operation fails before any launch.
  await rm(path.join(engine.dirs.data, 'e2e-synthetic', `${VERSION}.jar`))
  const failed = await engine.finished((await engine.call('collections.generate', { id: 'lost' })).operationId)
  expect(failed.state).toBe('failed')
  expect(failed.error?.code).toBe('pack-missing')
  expect(failed.error?.detail).toContain(`pack: Red stone (${red.sha256})`)
  expect(engine.backend.games).toHaveLength(0)
  expect(engine.backend.preparations).toHaveLength(0)
})
