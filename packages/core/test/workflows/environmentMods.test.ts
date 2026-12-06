// The environment of a collection with Fabric mods (wave U6B, D-219, D-222, D-225): a change of the
// packs alone writes exactly what U6A wrote; a change with mods writes collection.json 1.2 (mods in
// SHA-256 order), approves the new mods and counts them in the history line; only `mods-not-supported`
// and `mod-missing` refuse a change, like the locks, writing nothing; the other check errors are saved
// and shown by the view; the checks of a list being edited write nothing.
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import {
  type CollectionManifest,
  EnvironmentViewSchema,
  HistorySchema,
  type ModRef,
  ModChecksSchema,
  modIdOf,
  sortModRefs,
} from '@mas/contracts'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  appendHistory,
  EnvironmentError,
  type EnvironmentAccess,
  environmentHistoryEntry,
  environmentModChecks,
  environmentView,
  FrozenCollectionError,
  LibraryError,
  setEnvironment,
  type WorkflowError,
} from '../../src/index.ts'
import { filesOf } from '../export/exportFixture.ts'
import { closedJournals, folderOf, tempLibrary } from '../library/libraryFixture.ts'
import { IMAGES, integrated, manifestText, type PackSet, packSet, refOf, stagePlan } from './environmentFixture.ts'
import { MOD_GAME, type ModSet, modRefOf, modSet, ORNITHE_GAME } from './modWorkflowFixture.ts'

let packs: PackSet
let mods: ModSet

beforeAll(async () => {
  packs = await packSet()
  mods = await modSet()
}, 60_000)

const access = (overrides: Partial<EnvironmentAccess> = {}): EnvironmentAccess => ({
  store: packs.store,
  clientJar: packs.jar,
  modStore: mods.store,
  modGame: MOD_GAME,
  ...overrides,
})

const AT = new Date('2026-12-05T12:00:00Z')
const element = { key: 'inventory/minecraft:stone', path: 'blocks/stone.png', image: IMAGES.stone }

/** Every file of a collection but its closed journals, with its bytes. */
async function contents(dir: string): Promise<Map<string, string>> {
  const files = (await filesOf(dir)).filter((file) => !file.startsWith('METADATA/journals/'))
  const result = new Map<string, string>()
  for (const file of files) result.set(file, await readFile(path.join(dir, ...file.split('/')), 'base64'))
  return result
}

const changedFiles = (before: Map<string, string>, after: Map<string, string>) =>
  [...new Set([...before.keys(), ...after.keys()])].filter((name) => before.get(name) !== after.get(name)).sort()

const historyOf = async (dir: string) =>
  HistorySchema.parse(JSON.parse(await readFile(path.join(dir, 'METADATA', 'history.json'), 'utf8'))).operations

const approvals = async () =>
  Object.fromEntries((await mods.store.list()).mods.map((record) => [record.fileName, record.approvedAt]))

async function refusal(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error('not refused')
    },
    (error: unknown) => error,
  )
}

describe('a change of the packs alone', () => {
  it('writes collection.json, history and every file exactly as U6A: 1.1, no mods key, no mod params', async () => {
    const wanted = [refOf(packs.soft)]
    // With `mods` absent, and with an empty list: the same bytes.
    for (const request of [
      { resourcePacks: wanted, confirm: true },
      { resourcePacks: wanted, mods: [], confirm: true },
    ]) {
      const library = await tempLibrary()
      const own = await integrated(library, { id: 'plain', name: 'Plain', elements: [element] })
      const original = JSON.parse(await manifestText(library, 'plain')) as CollectionManifest
      const before = await contents(own)
      await setEnvironment(library, 'plain', request, access(), { now: () => AT })
      const expected = `${JSON.stringify(
        { ...original, formatVersion: '1.1', profile: { ...original.profile, resourcePacks: wanted } },
        null,
        2,
      )}\n`
      expect(await manifestText(library, 'plain')).toBe(expected)
      // The collection had no history yet: one line, the U6A one.
      const history = await historyOf(own)
      expect(history).toHaveLength(1)
      const line = environmentHistoryEntry({
        at: AT,
        revision: 1,
        minecraftVersion: '1.21.4',
        before: [],
        after: wanted,
      })
      expect(await readFile(path.join(own, 'METADATA', 'history.json'), 'utf8')).toBe(
        `${JSON.stringify(appendHistory(null, line), null, 2)}\n`,
      )
      expect(line.summary).toBe('resource packs: Soft Light (top first); 1 added, 0 removed, 0 moved')
      expect(Object.keys(history.at(-1)?.summaryParams ?? {})).toEqual(['packs', 'added', 'removed', 'moved'])
      const after = await contents(own)
      expect(changedFiles(before, after)).toEqual(['METADATA/history.json', 'collection.json'])
    }
    // No mod was approved by a change without mods.
    expect(Object.values(await approvals()).every((at) => at === null)).toBe(true)
  })
})

describe('a change with mods', () => {
  it('writes 1.2 with sorted mods, approves the new ones only, keeps the history params', async () => {
    const root = await tempLibrary()
    const dir = await integrated(root, {
      id: 'modded',
      name: 'Modded',
      packs: [refOf(packs.soft)],
      elements: [element],
    })
    const before = await contents(dir)
    const gems = modRefOf(mods.gems)
    const loader = modRefOf(mods.loader)
    const view = await setEnvironment(
      root,
      'modded',
      {
        resourcePacks: [refOf(packs.soft)],
        mods: [{ ...loader, name: 'typed by someone' }, gems],
        confirm: true,
      },
      access(),
      { now: () => AT },
    )
    expect(EnvironmentViewSchema.parse(view)).toEqual(view)
    const manifest = JSON.parse(await manifestText(root, 'modded')) as CollectionManifest
    expect(manifest.formatVersion).toBe('1.2')
    // Sorted by SHA-256, each named after its record.
    expect(manifest.profile.mods).toEqual(sortModRefs([gems, loader]))
    expect(changedFiles(before, await contents(dir))).toEqual(['METADATA/history.json', 'collection.json'])
    expect((await historyOf(dir)).at(-1)).toMatchObject({
      operation: 'environment',
      summaryCode: 'environment',
      summaryParams: { packs: 1, added: 0, removed: 0, moved: 0, mods: 2, modsAdded: 2, modsRemoved: 0 },
    })
    const approved = await approvals()
    expect(approved).toMatchObject({
      'u6b-gems-1.0.0.jar': '2026-12-05T12:00:00Z',
      'u6b-resource-loader-1.0.0.jar': '2026-12-05T12:00:00Z',
      'needs-absent.jar': null,
      'sodium-like.jar': null,
    })
    // The view: mods by mod id, their namespaces, nothing drawn with them yet; checks without error.
    expect(view.mods.map((mod) => [mod.record && modIdOf(mod.record), mod.namespaces, mod.elements])).toEqual([
      ['u6b_gems', ['u6b_gems', 'u6b_gems_core'], null],
      // Its id and `provides` hold no element (U6B review: namespaces).
      ['u6b_resource_loader', [], null],
    ])
    expect(view.modChecks.launchable).toBe(true)
    expect(view.availableMods.map((record) => record.fileName)).toEqual(['sodium-like.jar', 'needs-absent.jar'])
    expect(view.changedSinceRender).toBe(true)

    // A mod added later is approved then; one approved before keeps its date.
    await setEnvironment(
      root,
      'modded',
      { resourcePacks: [refOf(packs.soft)], mods: [gems, modRefOf(mods.needs)], confirm: true },
      access(),
      { now: () => new Date('2026-12-06T08:00:00Z') },
    )
    expect(await approvals()).toMatchObject({
      'u6b-gems-1.0.0.jar': '2026-12-05T12:00:00Z',
      'needs-absent.jar': '2026-12-06T08:00:00Z',
      'u6b-resource-loader-1.0.0.jar': '2026-12-05T12:00:00Z',
    })
    expect((await historyOf(dir)).at(-1)?.summaryParams).toMatchObject({ mods: 2, modsAdded: 1, modsRemoved: 1 })

    // Packs alone on a collection with mods: the mods stay as they are.
    const kept = JSON.parse(await manifestText(root, 'modded')) as CollectionManifest
    await setEnvironment(root, 'modded', { resourcePacks: [], confirm: true }, access())
    expect((JSON.parse(await manifestText(root, 'modded')) as CollectionManifest).profile.mods).toEqual(
      kept.profile.mods,
    )

    // No mod any more: no `mods` key, the format of a collection without them.
    await setEnvironment(root, 'modded', { resourcePacks: [], mods: [], confirm: true }, access())
    const none = JSON.parse(await manifestText(root, 'modded')) as CollectionManifest
    expect(none.formatVersion).toBe('1.0')
    expect('mods' in none.profile).toBe(false)
    expect((await historyOf(dir)).at(-1)?.summaryParams).toMatchObject({ mods: 0, modsRemoved: 2 })
  })

  it('saves the other check errors, and the view shows them', async () => {
    const root = await tempLibrary()
    await integrated(root, { id: 'risky', name: 'Risky', elements: [element] })
    const view = await setEnvironment(
      root,
      'risky',
      { resourcePacks: [], mods: [modRefOf(mods.needs), modRefOf(mods.sodium)], confirm: true },
      access(),
    )
    const manifest = JSON.parse(await manifestText(root, 'risky')) as CollectionManifest
    expect(manifest.profile.mods?.map((ref) => ref.sha256).sort()).toEqual(
      [mods.needs.sha256, mods.sodium.sha256].sort(),
    )
    expect(view.modChecks.launchable).toBe(false)
    const errors = view.modChecks.checks.filter((check) => check.level === 'error').map((check) => check.code)
    expect(errors).toEqual(expect.arrayContaining(['missing-dependency', 'renderer-replaced']))
    expect(errors).not.toContain('not-approved')
    // The view read afterwards says the same.
    expect((await environmentView(root, 'risky', access())).modChecks).toEqual(view.modChecks)
  })
})

describe('refusals', () => {
  it('refuses mods-not-supported, mod-missing, the locks and a list twice, and writes nothing', async () => {
    const root = await tempLibrary()
    await integrated(root, { id: 'open', name: 'Open', elements: [element] })
    await integrated(root, { id: 'hist', name: 'Hist', kind: 'historical', elements: [element] })
    await integrated(root, { id: 'staged', name: 'Staged', elements: [element] })
    await stagePlan(root, 'staged', 'rendering')
    const ids = ['open', 'hist', 'staged']
    const before = new Map<string, [string, string[]]>()
    for (const id of ids) before.set(id, [await manifestText(root, id), await closedJournals(await folderOf(root, id))])
    const approvedBefore = await approvals()
    const gems = modRefOf(mods.gems)
    const set = (id: string, list: ModRef[], extra: Partial<EnvironmentAccess> = {}, confirm = true) =>
      refusal(setEnvironment(root, id, { resourcePacks: [], mods: list, confirm }, access(extra)))
    const problemOf = (error: unknown) => (error instanceof EnvironmentError ? error.problem : error)

    const ornithe = await set('open', [gems], { modGame: ORNITHE_GAME })
    expect(problemOf(ornithe)).toBe('mods-not-supported')
    expect((ornithe as EnvironmentError).modChecks?.checks.map((check) => check.code)).toContain('mods-not-supported')
    expect(problemOf(await set('open', [gems], { modGame: null }))).toBe('mods-not-supported')
    const missing = await set('open', [gems, { sha256: 'f'.repeat(64), name: 'Gone' }])
    expect(problemOf(missing)).toBe('mod-missing')
    expect((missing as EnvironmentError).mod).toEqual({ sha256: 'f'.repeat(64), name: 'Gone' })
    expect(await set('hist', [gems])).toBeInstanceOf(FrozenCollectionError)
    expect(((await set('staged', [gems])) as WorkflowError).code).toBe('staging-not-empty')
    const busy = await set('open', [gems], { busy: true })
    expect(busy).toBeInstanceOf(LibraryError)
    expect((busy as LibraryError).code).toBe('locked')
    expect(((await set('open', [gems], {}, false)) as WorkflowError).code).toBe('not-confirmed')
    expect(((await set('open', [gems, { ...gems, name: 'Again' }])) as WorkflowError).code).toBe('invalid-input')

    for (const id of ids) {
      expect([await manifestText(root, id), await closedJournals(await folderOf(root, id))]).toEqual(before.get(id))
    }
    expect(await approvals()).toEqual(approvedBefore)
  })
})

describe('the checks of a list being edited', () => {
  it('checks the mods for the collection version and writes nothing', async () => {
    const root = await tempLibrary()
    const dir = await integrated(root, { id: 'edit', name: 'Edit', elements: [element] })
    const before = await contents(dir)
    const approvedBefore = await approvals()
    const checks = await environmentModChecks(root, { collectionId: 'edit', mods: [modRefOf(mods.gems)] }, access())
    expect(ModChecksSchema.parse(checks)).toEqual(checks)
    const codes = checks.checks.map((check) => check.code)
    expect(codes).toEqual(expect.arrayContaining(['missing-recommended', 'no-resource-loader']))
    expect(await environmentModChecks(root, { collectionId: 'edit', mods: [] }, access())).toEqual({
      launchable: true,
      checks: [],
    })
    const unsupported = await environmentModChecks(
      root,
      { collectionId: 'edit', mods: [modRefOf(mods.gems)] },
      access({ modGame: null }),
    )
    expect(unsupported.checks.map((check) => check.code)).toContain('mods-not-supported')
    const twice = await environmentModChecks(
      root,
      { collectionId: 'edit', mods: [modRefOf(mods.gems), modRefOf(mods.gems)] },
      access(),
    ).catch((error: unknown) => error)
    expect((twice as WorkflowError).code).toBe('invalid-input')
    expect(await contents(dir)).toEqual(before)
    expect(await approvals()).toEqual(approvedBefore)
  })
})

describe('the mod support of a version', () => {
  it('says whether its agent family runs Fabric Loader', async () => {
    const root = await tempLibrary()
    await integrated(root, { id: 'support', name: 'Support', elements: [element] })
    expect((await environmentView(root, 'support', access())).modSupport).toEqual({
      supported: true,
      family: 'fabric-1.21.2-1.21.4',
      loader: { kind: 'fabric', version: '0.20.1' },
      java: 21,
      // Wave U6C: the collection's loader, and the loaders the version offers (no NeoForge agent here).
      modLoader: 'fabric',
      loaders: [{ kind: 'fabric', family: 'fabric-1.21.2-1.21.4', version: '0.20.1' }],
    })
    expect((await environmentView(root, 'support', access({ modGame: ORNITHE_GAME }))).modSupport).toEqual({
      supported: false,
      family: 'legacy-1.8',
      loader: { kind: 'ornithe', version: '0.17.0' },
      java: 8,
      modLoader: 'fabric',
      loaders: [],
    })
    const none = await environmentView(root, 'support', access({ modGame: null }))
    expect(none.modSupport).toEqual({
      supported: false,
      family: null,
      loader: null,
      java: null,
      modLoader: 'fabric',
      loaders: [],
    })
    expect(none).toMatchObject({ mods: [], modChecks: { launchable: true, checks: [] } })
    expect(none.availableMods).toHaveLength(4)
  })
})
