// Wave U6B (D-219 to D-227): the Fabric mod commands of the real engine over the test backend (the
// fake agent runs "Fabric Loader 0.20.1" and gives Java 21 once 26.2 is installed; its game draws
// squares and loads nothing). Jars imported as one operation, each kept or refused with the store's
// code; the checks of a list being edited; the change of a collection's mods, approved by the same
// confirmation; a generation that prepares the environment's instance with the mods, while a vanilla
// and a packs-only collection take exactly the U6A path; refusals by code before any launch; a launch
// Fabric Loader refuses told by the loader's sentence; the elements by class, the diagnostics and the
// logs folder. Every jar is made by the test (I-4), never downloaded.
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { modIdOf, modSourceId, type ModRef, type ResourcePackRef } from '@mas/contracts'
import type { OperationSnapshot } from '@mas/contracts/ipc'
import { environmentId, modGameOf, readCollectionManifest } from '@mas/core'
import { buildStoredZip, encodeTestPng, iconImage } from '@mas/core/testing'
import { expect, test } from 'vitest'
import { gameEnvironment } from '../../../src/engine/backend.ts'
import { ipcErrorOf } from '../../../src/engine/errors.ts'
import { TEST_AGENT } from '../../../src/engine/testing/testBackend.ts'
import { startTestEngine, type TestEngine } from './engineHarness.ts'

const VERSION = '26.2'

const bytes = (value: string) => new Uint8Array(Buffer.from(value, 'utf8'))

function fabricJson(id: string, extra: Record<string, unknown> = {}): Uint8Array {
  return bytes(JSON.stringify({ schemaVersion: 1, id, version: '1.0.0', name: `Mod ${id}`, ...extra }))
}

async function writeJar(engine: TestEngine, name: string, files: Record<string, Uint8Array>): Promise<string> {
  const file = path.join(engine.root, 'inputs', name)
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, buildStoredZip(new Map(Object.entries(files))))
  return file
}

/** A Fabric mod with a texture of its own namespace. */
const rubyJar = (engine: TestEngine) =>
  writeJar(engine, 'ruby.jar', {
    'fabric.mod.json': fabricJson('ruby_tools'),
    'assets/ruby_tools/textures/item/ruby.png': encodeTestPng(iconImage(16, [200, 20, 60])),
  })

/** A mod that needs Fabric API, which the environment never has. */
const pipesJar = (engine: TestEngine) =>
  writeJar(engine, 'pipes.jar', { 'fabric.mod.json': fabricJson('copper_pipes', { depends: { 'fabric-api': '*' } }) })

async function importMods(engine: TestEngine, paths: string[]): Promise<OperationSnapshot> {
  const { operationId } = await engine.call('mods.import', { paths })
  return engine.finished(operationId)
}

function importedOf(snapshot: OperationSnapshot) {
  if (snapshot.kind !== 'mod-import' || snapshot.result === null) {
    throw new Error(`not a succeeded import: ${snapshot.state} ${snapshot.error?.code ?? ''}`)
  }
  return snapshot.result
}

async function install(engine: TestEngine, version = VERSION): Promise<void> {
  const done = await engine.finished((await engine.call('versions.install', { version })).operationId)
  expect(done.state).toBe('succeeded')
}

async function keptMod(engine: TestEngine, jar: Promise<string>): Promise<ModRef> {
  const result = importedOf(await importMods(engine, [await jar]))
  const mod = result.imported[0]?.mod
  if (mod === undefined) throw new Error(`refused: ${JSON.stringify(result.refused)}`)
  return { sha256: mod.sha256, name: mod.name }
}

test('jars are imported as one operation, each kept or refused with its code, and listed', async () => {
  const engine = await startTestEngine()
  const ruby = await rubyJar(engine)
  const neoforge = await writeJar(engine, 'backpacks.jar', {
    'META-INF/neoforge.mods.toml': bytes('modLoader="javafml"\n[[mods]]\nmodId="backpacks"\n'),
  })
  const notAMod = await writeJar(engine, 'library.jar', { 'readme.txt': bytes('hello') })

  const done = await importMods(engine, [ruby, neoforge, notAMod])
  expect(done.state).toBe('succeeded')
  const result = importedOf(done)
  expect(result.imported.map((item) => [modIdOf(item.mod), item.alreadyPresent])).toEqual([['ruby_tools', false]])
  expect(result.imported[0]?.mod.approvedAt).toBeNull()
  expect(result.refused.map((item) => [path.basename(item.file), item.code, item.loader])).toEqual([
    // Wave U6C (D-230): NeoForge jars are read now; this one lacks the fields FancyModLoader requires.
    ['backpacks.jar', 'invalid-mod-metadata', null],
    ['library.jar', 'no-mod-metadata', null],
  ])
  // One operation outside any collection, its progress counted in files.
  const seen = engine.operations.filter((snapshot) => snapshot.id === done.id)
  expect(seen.every((snapshot) => snapshot.kind === 'mod-import' && snapshot.collectionId === null)).toBe(true)
  expect(new Set(seen.map((snapshot) => snapshot.stage))).toContain('importing')
  expect(seen.some((snapshot) => snapshot.progress?.unit === 'files')).toBe(true)
  expect(seen.every((snapshot) => snapshot.progress === null || snapshot.progress.unit === 'files')).toBe(true)

  // The same jar again: kept once.
  expect(importedOf(await importMods(engine, [ruby])).imported[0]?.alreadyPresent).toBe(true)
  expect((await engine.call('mods.list', {})).mods.map((mod) => modIdOf(mod))).toEqual(['ruby_tools'])
  expect((await engine.refusal('mods.import', { paths: ['relative.jar'] })).code).toBe('invalid-path')
})

test('a vanilla and a packs-only collection take exactly the U6A path', { timeout: 60_000 }, async () => {
  const engine = await startTestEngine()
  await engine.newCollection('plain')
  await install(engine)
  await keptMod(engine, rubyJar(engine)) // kept, but used by no collection
  const view = await engine.call('environment.get', { collectionId: 'plain' })
  expect(view.modSupport).toEqual({
    supported: true,
    family: 'fake',
    loader: { kind: 'fabric', version: '0.20.1' },
    java: 21,
    // Wave U6C (D-228): the loader of the collection's mods and every loader the version offers.
    modLoader: 'fabric',
    loaders: [{ kind: 'fabric', family: 'fake', version: '0.20.1' }],
  })
  expect(view.mods).toEqual([])
  expect(view.modChecks).toEqual({ launchable: true, checks: [] })
  expect(view.availableMods.map((mod) => modIdOf(mod))).toEqual(['ruby_tools'])

  await engine.generateAndIntegrate('plain')
  const plain = engine.backend.preparations.at(-1)
  expect(plain?.instance).toBeNull()
  expect(plain !== undefined && 'environment' in plain.access).toBe(false)

  // Packs only: the U6A instance and environment, no `mods` anywhere, collection.json without mods.
  await engine.newCollection('packs')
  const zip = path.join(engine.root, 'inputs', 'red.zip')
  await writeFile(
    zip,
    buildStoredZip(
      new Map([
        ['pack.mcmeta', bytes(JSON.stringify({ pack: { description: 'test', min_format: 88, max_format: 88 } }))],
      ]),
    ),
  )
  const packOp = await engine.finished((await engine.call('packs.import', { path: zip, origin: 'zip' })).operationId)
  if (packOp.kind !== 'pack-import' || packOp.result === null) throw new Error('pack not imported')
  const refs: ResourcePackRef[] = [{ sha256: packOp.result.pack.sha256, name: 'red', allowIncompatible: false }]
  await engine.call('environment.set', { collectionId: 'packs', resourcePacks: refs, confirm: true })
  await engine.generateAndIntegrate('packs')
  const packs = engine.backend.preparations.at(-1)
  expect(packs?.access.environment?.id).toBe(environmentId(refs))
  expect(packs?.access.environment?.mods).toBeUndefined()
  expect(packs?.instance).not.toHaveProperty('mods')
  expect(packs?.instance?.id).toBe(environmentId(refs))
  const { path: dir } = await engine.call('paths.folder', { target: 'collection', collectionId: 'packs' })
  const manifest = await readCollectionManifest(dir)
  expect(manifest.profile.mods).toBeUndefined()
  expect(manifest.formatVersion).not.toBe('1.2')
})

test(
  'a collection with mods is checked, saved after approval and launched in an instance with its mods',
  { timeout: 60_000 },
  async () => {
    const engine = await startTestEngine()
    await engine.newCollection('modded')
    await install(engine)
    const ruby = await keptMod(engine, rubyJar(engine))
    const pipes = await keptMod(engine, pipesJar(engine))

    // The checks of a list being edited: nothing written.
    const checks = await engine.call('environment.modChecks', { collectionId: 'modded', mods: [ruby, pipes] })
    expect(checks.launchable).toBe(false)
    expect(
      checks.checks.filter((check) => check.level === 'error').map((check) => [check.code, check.subject]),
    ).toEqual(expect.arrayContaining([['missing-dependency', 'fabric-api']]))
    expect((await engine.call('environment.get', { collectionId: 'modded' })).mods).toEqual([])

    // A mod no longer kept is refused by environment.set with its code.
    const gone = await engine.refusal('environment.set', {
      collectionId: 'modded',
      resourcePacks: [],
      mods: [{ sha256: 'e'.repeat(64), name: 'Gone' }],
      confirm: true,
    })
    expect(gone.code).toBe('mod-missing')
    expect(gone.detail).toContain(`mod: Gone (${'e'.repeat(64)})`)

    // A list whose checks fail is saved (the screen shows it), and the generation refuses it at once.
    const saved = await engine.call('environment.set', {
      collectionId: 'modded',
      resourcePacks: [],
      mods: [ruby, pipes],
      confirm: true,
    })
    expect(saved.mods.map((mod) => (mod.record === null ? null : modIdOf(mod.record)))).toEqual([
      'copper_pipes',
      'ruby_tools',
    ])
    expect(saved.mods.every((mod) => mod.record?.approvedAt !== null)).toBe(true)
    const refused = await engine.refusal('collections.generate', { id: 'modded' })
    expect(refused.code).toBe('mod-checks')
    expect(refused.detail).toContain('check missing-dependency:')
    expect(refused.detail).toContain('fabric-api')
    expect(engine.backend.preparations).toHaveLength(0)

    // Ruby alone: generated in the instance of the environment, with the kept jar in mods/.
    await engine.call('environment.set', { collectionId: 'modded', resourcePacks: [], mods: [ruby], confirm: true })
    await engine.generateAndIntegrate('modded')
    const prepared = engine.backend.preparations.at(-1)
    const id = environmentId([], [ruby])
    const jarPath = path.join(engine.dirs.data, 'environments', 'mods', `${ruby.sha256}.jar`)
    expect(prepared?.access.environment?.id).toBe(id)
    expect(prepared?.access.environment?.mods?.map((mod) => mod.sourceId)).toEqual([modSourceId(ruby.sha256)])
    expect(prepared?.instance).toEqual({ id, resourcePacks: [], mods: [{ path: jarPath, sha256: ruby.sha256 }] })

    const { path: dir } = await engine.call('paths.folder', { target: 'collection', collectionId: 'modded' })
    const manifest = await readCollectionManifest(dir)
    expect(manifest.formatVersion).toBe('1.2')
    expect(manifest.profile.mods).toEqual([ruby])

    // The elements by class, after an integration drawn with the mod.
    const elements = await engine.call('environment.elements', {
      collectionId: 'modded',
      namespace: null,
      origin: null,
      offset: 0,
      limit: 500,
    })
    expect(elements.total).toBeGreaterThan(0)
    expect(elements.items.every((item) => item.namespace === 'minecraft' && item.mod === null)).toBe(true)

    // A regeneration launches with the same mods.
    const regenerated = await engine.finished(
      (await engine.call('collections.regenerate', { id: 'modded', keys: ['inventory/minecraft:stone'] })).operationId,
    )
    expect(regenerated.state).toBe('succeeded')
    expect(engine.backend.preparations.at(-1)?.instance?.id).toBe(id)
  },
)

test('the diagnostics and the logs folder of a collection environment', { timeout: 60_000 }, async () => {
  const engine = await startTestEngine()
  await engine.newCollection('diag')
  await install(engine)
  const ruby = await keptMod(engine, rubyJar(engine))
  await engine.call('environment.set', { collectionId: 'diag', resourcePacks: [], mods: [ruby], confirm: true })

  // Never launched: no logs folder; the folder target is refused with its own code.
  const before = await engine.call('environment.diagnostics', { collectionId: 'diag' })
  expect(before.logFolder).toBeNull()
  expect(before.text).toContain(ruby.sha256)
  expect(before.text).not.toContain(engine.dirs.data)
  const notLaunched = await engine.refusal('paths.folder', { target: 'environment-logs', collectionId: 'diag' })
  expect(notLaunched.code).toBe('environment-not-launched')

  // The instance's game log, as Fabric Loader writes it: its lines reach the text, the folder is given.
  const logs = path.join(
    engine.dirs.data,
    'instances',
    `${VERSION}__fake__${environmentId([], [ruby])}`,
    'game',
    'logs',
  )
  await mkdir(logs, { recursive: true })
  await writeFile(
    path.join(logs, 'latest.log'),
    [
      '[10:00:00] [main/INFO]: Loading Minecraft 26.2 with Fabric Loader 0.20.1',
      '[10:00:01] [main/INFO]: Some unrelated line',
      '[10:00:02] [main/ERROR]: Something failed badly',
      '',
    ].join('\n'),
  )
  const after = await engine.call('environment.diagnostics', { collectionId: 'diag' })
  expect(after.logFolder).toBe(logs)
  expect(after.text).toContain('Fabric Loader 0.20.1')
  expect(after.text).toContain('Something failed badly')
  expect(after.text).not.toContain('Some unrelated line')
  expect(await engine.call('paths.folder', { target: 'environment-logs', collectionId: 'diag' })).toEqual({
    path: logs,
  })
})

test('what a version gives mods comes from its agent; without one it takes no mod', async () => {
  const fabric = { ...TEST_AGENT, family: 'fabric-1.20.5-1.21.1' }
  expect(modGameOf('1.21.1', fabric, 21)).toEqual({
    version: '1.21.1',
    family: 'fabric-1.20.5-1.21.1',
    loader: { kind: 'fabric', version: '0.20.1' },
    javaMajor: 21,
    agentModId: 'mas_agent',
  })
  const ornithe = { ...TEST_AGENT, family: 'legacy-1.8', loader: { kind: 'ornithe' as const, version: '0.20.1' } }
  expect(modGameOf('1.8.9', ornithe, null)).toMatchObject({ loader: { kind: 'ornithe' }, javaMajor: null })
  // No agent, or a family Cubefolio has no agent for (agentModIdOf refuses it): no mod at all.
  expect(modGameOf('1.8.9', null, 8)).toBeNull()
  expect(modGameOf('26.2', TEST_AGENT, 21)).toBeNull()

  // The checks of such a version refuse every mod before any launch, with the check in the detail.
  const engine = await startTestEngine()
  const ruby = await keptMod(engine, rubyJar(engine))
  const jar = path.join(engine.root, 'inputs', 'client.jar')
  const refusal = await gameEnvironment(engine.dirs.data, [], [ruby], '1.8.9', jar, null).then(
    () => null,
    (error: unknown) => ipcErrorOf(error),
  )
  expect(refusal?.code).toBe('mods-not-supported')
  expect(refusal?.detail).toContain('check mods-not-supported:')
  // Without mods nothing is resolved: the game alone.
  expect(await gameEnvironment(engine.dirs.data, [], [], '1.8.9', jar, null)).toBeNull()
})

test('a launch Fabric Loader refuses ends with the loader sentence', { timeout: 60_000 }, async () => {
  const sentence = 'Mod ruby_tools requires fabric-api, which is missing!'
  const engine = await startTestEngine({ fabricRefusal: sentence })
  await engine.newCollection('refused')
  await install(engine)
  const ruby = await keptMod(engine, rubyJar(engine))
  await engine.call('environment.set', { collectionId: 'refused', resourcePacks: [], mods: [ruby], confirm: true })
  const failed = await engine.finished((await engine.call('collections.generate', { id: 'refused' })).operationId)
  expect(failed.state).toBe('failed')
  expect(failed.error?.code).toBe('fabric-launch-refused')
  expect(failed.error?.message).toContain(sentence)
  expect(failed.error?.detail).toContain('latest.log')
  expect(failed.error?.detail).toContain('cause: WorkflowError')
})
