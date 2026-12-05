// The resource packs of a collection's profile (wave U6A, D-210, D-216): one `metadata` transaction
// writes collection.json (1.1 with packs, 1.0 again without) and one `environment` line of
// METADATA/history.json, nothing else; the same list writes nothing; a frozen collection and a
// refusal of the caller's check leave everything as it was.
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import {
  type CollectionManifest,
  DEFAULT_COLLECTION_PROFILE,
  HistorySchema,
  type ResourcePackRef,
} from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import {
  createCollection,
  environmentHistoryEntry,
  environmentHistoryParams,
  FrozenCollectionError,
  freezeCollection,
  LibraryError,
  profileErrors,
  runTransaction,
  setCollectionResourcePacks,
  validateProfile,
} from '../../src/index.ts'
import { filesOf } from '../export/exportFixture.ts'
import { addCollection, closedJournals, folderOf, tempLibrary } from './libraryFixture.ts'

const sha = (letter: string) => letter.repeat(64)
const ref = (letter: string, allowIncompatible = false): ResourcePackRef => ({
  sha256: sha(letter),
  name: `Pack ${letter.toUpperCase()}`,
  allowIncompatible,
})
const AT = new Date('2026-12-05T10:00:00Z')

/** Every file of a collection but its closed journals, with its bytes. */
async function contents(dir: string): Promise<Map<string, string>> {
  const files = (await filesOf(dir)).filter((file) => !file.startsWith('METADATA/journals/'))
  const result = new Map<string, string>()
  for (const file of files) result.set(file, await readFile(path.join(dir, ...file.split('/')), 'base64'))
  return result
}

function changedFiles(before: Map<string, string>, after: Map<string, string>): string[] {
  const names = new Set([...before.keys(), ...after.keys()])
  return [...names].filter((name) => before.get(name) !== after.get(name)).sort()
}

describe('the counts of an environment line', () => {
  it('counts the packs added, removed, and kept but moved against the others', () => {
    const [a, b, c, d] = [ref('a'), ref('b'), ref('c'), ref('d')]
    expect(environmentHistoryParams([a, b], [c, b])).toEqual({ packs: 2, added: 1, removed: 1, moved: 0 })
    // C goes to the top: only C changed its order against the others.
    expect(environmentHistoryParams([a, b, c], [c, a, b])).toEqual({ packs: 3, added: 0, removed: 0, moved: 1 })
    expect(environmentHistoryParams([a, b, c, d], [d, c, b, a])).toEqual({ packs: 4, added: 0, removed: 0, moved: 3 })
    expect(environmentHistoryParams([a, b, c], [b, a])).toEqual({ packs: 2, added: 0, removed: 1, moved: 1 })
    expect(environmentHistoryParams([], [a])).toEqual({ packs: 1, added: 1, removed: 0, moved: 0 })
    expect(environmentHistoryParams([a], [])).toEqual({ packs: 0, added: 0, removed: 1, moved: 0 })
    // An acceptance alone changes none of the counts.
    expect(environmentHistoryParams([a], [ref('a', true)])).toEqual({ packs: 1, added: 0, removed: 0, moved: 0 })
  })

  it('writes a valid line with the code environment and its counts', () => {
    const entry = environmentHistoryEntry({
      at: AT,
      revision: 3,
      minecraftVersion: '1.21.4',
      before: [ref('a')],
      after: [ref('b'), ref('a', true)],
    })
    expect(entry).toEqual({
      at: '2026-12-05T10:00:00Z',
      operation: 'environment',
      revision: 3,
      minecraftVersion: '1.21.4',
      report: null,
      summary: 'resource packs: Pack B, Pack A (top first); 1 added, 0 removed, 0 moved',
      summaryCode: 'environment',
      summaryParams: { packs: 2, added: 1, removed: 0, moved: 0 },
    })
    const none = environmentHistoryEntry({
      at: AT,
      revision: 0,
      minecraftVersion: '1.21.4',
      before: [ref('a')],
      after: [],
    })
    expect(none.summary).toBe('resource packs: none, the game alone; 0 added, 1 removed, 0 moved')
  })
})

describe('setting the resource packs of a collection', () => {
  it('writes collection.json 1.1 and one history line, nothing else, then nothing for the same list', async () => {
    const root = await tempLibrary()
    await addCollection(root, 'packed', 'Packed', { withIndex: true })
    const dir = await folderOf(root, 'packed')
    const before = await contents(dir)
    const original = await readFile(path.join(dir, 'collection.json'), 'utf8')
    const originalManifest = JSON.parse(original) as CollectionManifest
    expect(originalManifest.formatVersion).toBe('1.0')

    const packs = [ref('b'), ref('a', true)]
    const result = await setCollectionResourcePacks(root, 'packed', packs, { now: () => AT })
    expect(result.changed).toBe(true)
    expect(result.journal).toMatch(/metadata/)
    expect(result.manifest.formatVersion).toBe('1.1')
    expect(result.manifest.profile.resourcePacks).toEqual(packs)

    const after = await contents(dir)
    expect(changedFiles(before, after)).toEqual(['METADATA/history.json', 'collection.json'])
    const written = JSON.parse(await readFile(path.join(dir, 'collection.json'), 'utf8')) as CollectionManifest
    expect(written).toEqual(result.manifest)
    // Only the format and the packs changed: the rest of the profile, in the same key order.
    expect(Object.keys(written.profile)).toEqual(Object.keys(originalManifest.profile))
    expect({ ...written, formatVersion: '1.0', profile: { ...written.profile, resourcePacks: [] } }).toEqual(
      originalManifest,
    )
    const history = HistorySchema.parse(JSON.parse(await readFile(path.join(dir, 'METADATA', 'history.json'), 'utf8')))
    expect(history.operations.at(-1)).toMatchObject({
      operation: 'environment',
      revision: 0,
      summaryCode: 'environment',
      summaryParams: { packs: 2, added: 2, removed: 0, moved: 0 },
    })
    const lines = history.operations.length

    const journals = await closedJournals(dir)
    const again = await setCollectionResourcePacks(
      root,
      'packed',
      packs.map((pack) => ({ ...pack })),
    )
    expect(again).toMatchObject({ changed: false, journal: null })
    expect(await closedJournals(dir)).toEqual(journals)
    expect(await contents(dir)).toEqual(after)

    // Back to the game alone: collection.json is 1.0 again, byte for byte the original one.
    const back = await setCollectionResourcePacks(root, 'packed', [], { now: () => AT })
    expect(back.changed).toBe(true)
    expect(await readFile(path.join(dir, 'collection.json'), 'utf8')).toBe(original)
    const lastLines = HistorySchema.parse(
      JSON.parse(await readFile(path.join(dir, 'METADATA', 'history.json'), 'utf8')),
    ).operations
    expect(lastLines).toHaveLength(lines + 1)
    expect(lastLines.at(-1)?.summaryParams).toEqual({ packs: 0, added: 0, removed: 2, moved: 0 })
  })

  it('keeps 1.1 for a collection of several sizes when its packs are removed', async () => {
    const root = await tempLibrary()
    await createCollection(root, {
      id: 'sized',
      name: 'Sized',
      kind: 'custom',
      minecraftVersion: '1.21.4',
      profile: { ...structuredClone(DEFAULT_COLLECTION_PROFILE), sizes: [256, 512] },
    })
    await setCollectionResourcePacks(root, 'sized', [ref('a')])
    const result = await setCollectionResourcePacks(root, 'sized', [])
    expect(result.manifest.formatVersion).toBe('1.1')
    expect(result.manifest.profile.sizes).toEqual([256, 512])
  })

  it('refuses a frozen collection and writes nothing', async () => {
    const root = await tempLibrary()
    await addCollection(root, 'old', 'Old')
    const dir = await folderOf(root, 'old')
    // A first integration, then the freeze (a custom collection frozen by choice).
    const manifest = JSON.parse(await readFile(path.join(dir, 'collection.json'), 'utf8')) as CollectionManifest
    await runTransaction(dir, {
      operation: 'integration',
      toRevision: 1,
      steps: [
        {
          op: 'write',
          to: 'collection.json',
          data: `${JSON.stringify(
            {
              ...manifest,
              revision: 1,
              lastGeneration: { at: '2026-12-01T10:00:00Z', session: null, report: 'REPORTS/first.json' },
            },
            null,
            2,
          )}\n`,
        },
      ],
    })
    await freezeCollection(root, 'old')
    const before = await contents(dir)
    const error = await setCollectionResourcePacks(root, 'old', [ref('a')]).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(FrozenCollectionError)
    expect((error as LibraryError).code).toBe('frozen')
    expect(await contents(dir)).toEqual(before)
  })

  it('runs the check of the caller under the lock, and writes nothing when it refuses', async () => {
    const root = await tempLibrary()
    await addCollection(root, 'checked', 'Checked')
    const dir = await folderOf(root, 'checked')
    const before = await contents(dir)
    let held = false
    const refusal = new Error('refused by the caller')
    const error = await setCollectionResourcePacks(root, 'checked', [ref('a')], {
      check: (collection) => {
        held = collection.lock !== null && collection.dir === dir
        return Promise.reject(refusal)
      },
    }).catch((caught: unknown) => caught)
    expect(error).toBe(refusal)
    expect(held).toBe(true)
    expect(await contents(dir)).toEqual(before)
  })

  it('refuses a list the contract refuses (a pack twice) as an invalid manifest', async () => {
    const root = await tempLibrary()
    await addCollection(root, 'twice', 'Twice')
    const error = await setCollectionResourcePacks(root, 'twice', [ref('a'), ref('a', true)]).catch(
      (caught: unknown) => caught,
    )
    expect(error).toBeInstanceOf(LibraryError)
    expect((error as LibraryError).code).toBe('invalid-manifest')
  })
})

describe('the profile of a new collection', () => {
  // Independent review of wave U6A (F4): the engine's `collections.create` takes a whole profile and
  // checks it with validateProfile, which let a list of packs through without the approval, the
  // checks and the history line of `environment.set` (I-6, D-216).
  const context = { minecraftVersion: '1.21.4', supportedVersions: ['1.21.4'] }

  it('refuses resource packs: they are chosen afterwards, on the Environment screen', () => {
    const profile = { ...structuredClone(DEFAULT_COLLECTION_PROFILE), resourcePacks: [ref('a')] }
    expect(profileErrors(validateProfile(profile, context))).toEqual([
      { severity: 'error', field: 'resourcePacks', message: expect.stringMatching(/environment/i) as unknown },
    ])
    expect(validateProfile(structuredClone(DEFAULT_COLLECTION_PROFILE), context)).toEqual([])
  })
})
