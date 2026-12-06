// The mods of a collection's profile (wave U6B, D-219): collection.json 1.2 with `profile.mods` in
// SHA-256 order, absent rather than empty; the `environment` history line counts the mods only when the
// collection has or had some; a new collection's profile refuses them; a collection.json of a newer
// minor than this version writes is refused before anything is written (newer-format), which is how a
// version that writes 1.1 keeps its hands off a 1.2 collection.
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  type CollectionManifest,
  DEFAULT_COLLECTION_PROFILE,
  FILE_FORMATS,
  HistorySchema,
  isNewerMinor,
  type ModRef,
  type ResourcePackRef,
} from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import {
  environmentHistoryEntry,
  environmentModHistoryParams,
  LibraryError,
  profileErrors,
  setCollectionEnvironment,
  setCollectionResourcePacks,
  validateProfile,
} from '../../src/index.ts'
import { filesOf } from '../export/exportFixture.ts'
import { addCollection, closedJournals, folderOf, tempLibrary } from './libraryFixture.ts'

const sha = (letter: string) => letter.repeat(64)
const pack = (letter: string): ResourcePackRef => ({
  sha256: sha(letter),
  name: `Pack ${letter}`,
  allowIncompatible: false,
})
const mod = (letter: string, name = `Mod ${letter}`): ModRef => ({ sha256: sha(letter), name })
const AT = new Date('2026-12-05T12:00:00Z')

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

describe('the history line of an environment with mods', () => {
  it('counts the mods as a set, and stays the U6A line without mods', () => {
    expect(environmentModHistoryParams([mod('a'), mod('b')], [mod('c'), mod('b')])).toEqual({
      mods: 2,
      modsAdded: 1,
      modsRemoved: 1,
    })
    const line = environmentHistoryEntry({
      at: AT,
      revision: 1,
      minecraftVersion: '1.21.4',
      before: [],
      after: [pack('e')],
      modsBefore: [],
      modsAfter: [mod('b', 'Zeta'), mod('a', 'Alpha')],
    })
    expect(line.summary).toBe(
      'resource packs: Pack e (top first); 1 added, 0 removed, 0 moved; mods: Alpha, Zeta; 2 added, 0 removed',
    )
    expect(line.summaryParams).toEqual({
      packs: 1,
      added: 1,
      removed: 0,
      moved: 0,
      mods: 2,
      modsAdded: 2,
      modsRemoved: 0,
    })
    const packsOnly = environmentHistoryEntry({
      at: AT,
      revision: 1,
      minecraftVersion: '1.21.4',
      before: [],
      after: [pack('e')],
    })
    expect(packsOnly.summary).toBe('resource packs: Pack e (top first); 1 added, 0 removed, 0 moved')
    expect(Object.keys(packsOnly.summaryParams ?? {})).toEqual(['packs', 'added', 'removed', 'moved'])
  })
})

describe('setting the mods of a collection', () => {
  it('writes 1.2 with the mods sorted, keeps them on a change of packs, and removes the key when emptied', async () => {
    const root = await tempLibrary()
    await addCollection(root, 'modded', 'Modded', { withIndex: true })
    const dir = await folderOf(root, 'modded')
    const original = await readFile(path.join(dir, 'collection.json'), 'utf8')
    const before = await contents(dir)

    const result = await setCollectionEnvironment(
      root,
      'modded',
      { resourcePacks: [], mods: [mod('c'), { ...mod('a'), extra: 'dropped' } as ModRef] },
      { now: () => AT },
    )
    expect(result.changed).toBe(true)
    const after = await contents(dir)
    expect(changedFiles(before, after)).toEqual(['METADATA/history.json', 'collection.json'])
    const written = JSON.parse(await readFile(path.join(dir, 'collection.json'), 'utf8')) as CollectionManifest
    expect(written.formatVersion).toBe('1.2')
    expect(written.profile.mods).toEqual([mod('a'), mod('c')])
    expect(Object.keys(written.profile).at(-1)).toBe('mods')
    expect((await historyOf(dir)).at(-1)?.summaryParams).toEqual({
      packs: 0,
      added: 0,
      removed: 0,
      moved: 0,
      mods: 2,
      modsAdded: 2,
      modsRemoved: 0,
    })

    // The same set in another order: nothing written.
    const journals = await closedJournals(dir)
    const same = await setCollectionEnvironment(root, 'modded', { resourcePacks: [], mods: [mod('a'), mod('c')] })
    expect(same).toMatchObject({ changed: false, journal: null })
    expect(await closedJournals(dir)).toEqual(journals)

    // Packs alone: the mods stay, key and bytes; the line still counts them (the collection has mods).
    await setCollectionResourcePacks(root, 'modded', [pack('e')], { now: () => AT })
    const packed = JSON.parse(await readFile(path.join(dir, 'collection.json'), 'utf8')) as CollectionManifest
    expect(packed.formatVersion).toBe('1.2')
    expect(packed.profile.mods).toEqual([mod('a'), mod('c')])
    expect((await historyOf(dir)).at(-1)?.summaryParams).toMatchObject({
      packs: 1,
      mods: 2,
      modsAdded: 0,
      modsRemoved: 0,
    })

    // No mod and no pack: collection.json is the original one, byte for byte.
    await setCollectionEnvironment(root, 'modded', { resourcePacks: [], mods: [] }, { now: () => AT })
    expect(await readFile(path.join(dir, 'collection.json'), 'utf8')).toBe(original)
    expect((await historyOf(dir)).at(-1)?.summaryParams).toEqual({
      packs: 0,
      added: 0,
      removed: 1,
      moved: 0,
      mods: 0,
      modsAdded: 0,
      modsRemoved: 2,
    })
  })

  it('refuses a mod twice as an invalid manifest, and writes nothing', async () => {
    const root = await tempLibrary()
    await addCollection(root, 'twice', 'Twice')
    const dir = await folderOf(root, 'twice')
    const before = await contents(dir)
    const error = await setCollectionEnvironment(root, 'twice', {
      resourcePacks: [],
      mods: [mod('a'), mod('a', 'Again')],
    }).catch((caught: unknown) => caught)
    expect((error as LibraryError).code).toBe('invalid-manifest')
    expect(await contents(dir)).toEqual(before)
  })
})

describe('the loader of the mods (wave U6C, D-231)', () => {
  it('writes 1.3 with modLoader for NeoForge mods, keeps it on a change of packs, and drops it with them', async () => {
    const root = await tempLibrary()
    await addCollection(root, 'neo', 'Neo', { withIndex: true })
    const dir = await folderOf(root, 'neo')
    const original = await readFile(path.join(dir, 'collection.json'), 'utf8')
    const read = async () => JSON.parse(await readFile(path.join(dir, 'collection.json'), 'utf8')) as CollectionManifest

    await setCollectionEnvironment(
      root,
      'neo',
      { resourcePacks: [], mods: [mod('c'), mod('a')], modLoader: 'neoforge' },
      { now: () => AT },
    )
    const written = await read()
    expect(written.formatVersion).toBe('1.3')
    expect(written.profile.mods).toEqual([mod('a'), mod('c')])
    expect(written.profile.modLoader).toBe('neoforge')
    // The new keys come last, the loader after the mods.
    expect(Object.keys(written.profile).slice(-2)).toEqual(['mods', 'modLoader'])

    // The same set and loader: nothing written.
    const journals = await closedJournals(dir)
    const same = await setCollectionEnvironment(root, 'neo', {
      resourcePacks: [],
      mods: [mod('a'), mod('c')],
      modLoader: 'neoforge',
    })
    expect(same).toMatchObject({ changed: false, journal: null })
    expect(await closedJournals(dir)).toEqual(journals)

    // Packs alone: mods and loader stay.
    await setCollectionResourcePacks(root, 'neo', [pack('e')], { now: () => AT })
    expect(await read()).toMatchObject({ formatVersion: '1.3', profile: { modLoader: 'neoforge' } })

    // The same mods as Fabric mods (no modLoader): 1.2 again, the key removed.
    await setCollectionEnvironment(root, 'neo', { resourcePacks: [pack('e')], mods: [mod('a'), mod('c')] })
    const fabric = await read()
    expect(fabric.formatVersion).toBe('1.2')
    expect('modLoader' in fabric.profile).toBe(false)

    // NeoForge again, then no mod: the loader goes with the mods, collection.json is the original.
    await setCollectionEnvironment(root, 'neo', { resourcePacks: [], mods: [mod('a')], modLoader: 'neoforge' })
    await setCollectionEnvironment(root, 'neo', { resourcePacks: [], mods: [], modLoader: 'neoforge' })
    expect(await readFile(path.join(dir, 'collection.json'), 'utf8')).toBe(original)
  })
})

describe('a collection.json of a newer minor', () => {
  it('is refused before anything is written, as a 1.1 writer refuses a 1.2 collection', async () => {
    // The rule this version applies to 1.4 is the one a version that writes 1.2 applies to 1.3 (D-231),
    // and one that writes 1.1 to 1.2.
    expect(FILE_FORMATS.collection.version).toBe('1.3')
    expect(isNewerMinor('1.4', 'collection')).toBe(true)
    expect(isNewerMinor('1.3', 'collection')).toBe(false)
    const root = await tempLibrary()
    await addCollection(root, 'future', 'Future')
    const dir = await folderOf(root, 'future')
    const file = path.join(dir, 'collection.json')
    const manifest = JSON.parse(await readFile(file, 'utf8')) as CollectionManifest
    const newer = `${JSON.stringify({ ...manifest, formatVersion: '1.4', profile: { ...manifest.profile, mods: [mod('a')] } }, null, 2)}\n`
    await writeFile(file, newer)
    const before = await contents(dir)
    for (const attempt of [
      () => setCollectionResourcePacks(root, 'future', [pack('e')]),
      () => setCollectionEnvironment(root, 'future', { resourcePacks: [], mods: [] }),
    ]) {
      const error = await attempt().catch((caught: unknown) => caught)
      expect(error).toBeInstanceOf(LibraryError)
      expect((error as LibraryError).code).toBe('newer-format')
    }
    expect(await contents(dir)).toEqual(before)
    expect(await readFile(file, 'utf8')).toBe(newer)
  })
})

describe('the profile of a new collection', () => {
  it('refuses mods: they are chosen afterwards, on the Environment screen', () => {
    const context = { minecraftVersion: '1.21.4', supportedVersions: ['1.21.4'] }
    const profile = { ...structuredClone(DEFAULT_COLLECTION_PROFILE), mods: [mod('a')] }
    expect(profileErrors(validateProfile(profile, context))).toEqual([
      { severity: 'error', field: 'mods', message: expect.stringMatching(/environment/i) as unknown },
    ])
  })
})
