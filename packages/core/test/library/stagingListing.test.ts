// Wave U7, D-241: the listing of a library is fast and says exactly what it said before. The
// outputs of listStagedVersions and listCollections are pinned on a library that holds every case
// of the staging area (pending, integrated with and without images left, discarded, images without
// a plan, unreadable and invalid plans, several versions, names that are not versions, a link), and
// the quick answers (listWaitingVersions, hasPendingStaging) are checked against the full reading.
import { mkdir, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { PlanStatus } from '@mas/contracts'
import { beforeAll, describe, expect, it } from 'vitest'
import { listCollections } from '../../src/library/library.ts'
import { hasPendingStaging, listStagedVersions, listWaitingVersions } from '../../src/library/staging.ts'
import { isPendingStaging } from '../../src/workflows/context.ts'
import { planOf } from '../workflows/environmentFixture.ts'
import { addCollection, folderOf, tempLibrary } from './libraryFixture.ts'

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])

async function put(dir: string, relative: string, data: string | Uint8Array = PNG): Promise<void> {
  const file = path.join(dir, ...relative.split('/'))
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, data)
}

function planText(id: string, version: string, status: PlanStatus, change?: (plan: Record<string, unknown>) => void) {
  const plan = { ...planOf(id, status), fromVersion: version, toVersion: version } as Record<string, unknown>
  change?.(plan)
  return `${JSON.stringify(plan, null, 2)}\n`
}

const plan = (version: string) => `UPDATED/${version}/update-plan.json`

/** Every case of the staging area, one collection each. */
const CASES: Record<string, (dir: string, id: string) => Promise<void>> = {
  quiet: async () => {},
  pending: async (dir, id) => {
    await put(dir, 'NEW/1.21.4/blocks/stone.png')
    await put(dir, 'NEW/1.21.4/blocks/deep/dirt.png')
    await put(dir, 'NEW/1.21.4/items/apple.png')
    await put(dir, 'NEW/1.21.4/notes.txt', 'not an image')
    await put(dir, plan('1.21.4'), planText(id, '1.21.4', 'staged'))
    await put(dir, 'UPDATED/1.21.4/items/bow.png')
    await put(dir, 'UPDATED/1.21.4/items/z/arrow.png')
    await put(dir, 'UPDATED/1.21.4/DIFF/items/bow.png')
    await put(dir, 'UPDATED/1.21.4/DIFF/items/z/arrow.png')
    await put(dir, 'UPDATED/1.21.4/fingerprints.json', '{}')
  },
  planned: async (dir, id) => put(dir, plan('1.21.4'), planText(id, '1.21.4', 'planned')),
  rendering: async (dir, id) => {
    await put(dir, plan('1.21.4'), planText(id, '1.21.4', 'rendering'))
    await put(dir, 'NEW/1.21.4/a.png')
  },
  'integrated-clean': async (dir, id) => {
    await put(dir, plan('1.21.4'), planText(id, '1.21.4', 'integrated'))
    await put(dir, 'UPDATED/1.21.4/DIFF/items/bow.png')
    await put(dir, 'UPDATED/1.21.4/fingerprints.json', '{}')
  },
  'integrated-left': async (dir, id) => {
    await put(dir, plan('1.21.4'), planText(id, '1.21.4', 'integrated'))
    await put(dir, 'NEW/1.21.4/blocks/rejected.png')
  },
  'integrated-left-updated': async (dir, id) => {
    await put(dir, plan('1.21.4'), planText(id, '1.21.4', 'integrated'))
    await put(dir, 'UPDATED/1.21.4/items/undecided.png')
  },
  discarded: async (dir, id) => put(dir, plan('1.21.4'), planText(id, '1.21.4', 'discarded')),
  loose: async (dir) => put(dir, 'NEW/1.21.4/blocks/loose.png'),
  'empty-version': async (dir) => {
    await mkdir(path.join(dir, 'NEW', '1.21.4'), { recursive: true })
  },
  'only-json': async (dir) => put(dir, 'UPDATED/1.21.4/fingerprints.json', '{}'),
  'bad-json': async (dir) => put(dir, plan('1.21.4'), '{ not json'),
  'not-an-object': async (dir) => put(dir, plan('1.21.4'), '["integrated"]'),
  'invalid-integrated': async (dir, id) =>
    put(
      dir,
      plan('1.21.4'),
      planText(id, '1.21.4', 'integrated', (p) => delete p['counts']),
    ),
  'invalid-discarded-clean': async (dir, id) =>
    put(
      dir,
      plan('1.21.4'),
      planText(id, '1.21.4', 'discarded', (p) => (p['mode'] = 'nonsense')),
    ),
  'invalid-staged': async (dir, id) =>
    put(
      dir,
      plan('1.21.4'),
      planText(id, '1.21.4', 'staged', (p) => delete p['entries']),
    ),
  'unknown-status': async (dir, id) =>
    put(
      dir,
      plan('1.21.4'),
      planText(id, '1.21.4', 'staged', (p) => (p['status'] = 'archived')),
    ),
  'newer-format': async (dir, id) =>
    put(
      dir,
      plan('1.21.4'),
      planText(id, '1.21.4', 'integrated', (p) => (p['formatVersion'] = '9.0')),
    ),
  'plan-is-folder': async (dir) => {
    await mkdir(path.join(dir, 'UPDATED', '1.21.4', 'update-plan.json'), { recursive: true })
  },
  'two-versions': async (dir, id) => {
    await put(dir, plan('1.21.3'), planText(id, '1.21.3', 'integrated'))
    await put(dir, plan('1.21.4'), planText(id, '1.21.4', 'planned'))
    await put(dir, 'NEW/1.21.4/x.png')
  },
  'not-version-names': async (dir) => put(dir, 'NEW/not a version!/x.png'),
  // A file whose name passes for a version: its folder cannot be read (ENOTDIR), as before U7.
  'stray-file': async (dir) => put(dir, 'NEW/stray.png'),
  linked: async (dir) => {
    await put(dir, 'NEW/1.21.4/blocks/stone.png')
    const target = path.join(dir, 'LIBRARY')
    await mkdir(target, { recursive: true })
    await symlink(target, path.join(dir, 'NEW', '1.21.4', 'linked'), 'junction')
  },
}

let root = ''
const dirs: Record<string, string> = {}

beforeAll(async () => {
  root = await tempLibrary()
  for (const [id, build] of Object.entries(CASES)) {
    await addCollection(root, id, id)
    dirs[id] = await folderOf(root, id)
    await build(dirs[id], id)
  }
})

async function stagedOrError(dir: string) {
  try {
    return await listStagedVersions(dir)
  } catch (error) {
    return error as Error
  }
}

/** What waitingVersions of library.ts said before wave U7, from the full reading. */
async function waitingTheSlowWay(dir: string): Promise<string[]> {
  const waiting: string[] = []
  for (const staged of await listStagedVersions(dir)) {
    const closed = staged.plan !== null && (staged.plan.status === 'integrated' || staged.plan.status === 'discarded')
    if (!closed || staged.newImages + staged.updatedImages > 0) waiting.push(staged.minecraftVersion)
  }
  return waiting
}

async function outcome<T>(promise: Promise<T>): Promise<{ value: T } | { error: string }> {
  try {
    return { value: await promise }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

describe('listStagedVersions (pinned)', () => {
  it('counts the images of every area, apart from the difference images and the other files', async () => {
    expect(await listStagedVersions(dirs['pending'] ?? '')).toEqual([
      {
        minecraftVersion: '1.21.4',
        areas: ['NEW', 'UPDATED'],
        newImages: 3,
        updatedImages: 2,
        diffImages: 2,
        plan: {
          status: 'staged',
          mode: 'regeneration',
          fromVersion: '1.21.4',
          createdAt: '2026-12-05T09:00:00Z',
          updatedAt: '2026-12-05T09:00:00Z',
        },
        planProblem: null,
      },
    ])
  })

  it('lists the versions in order, ignores the names that are not versions, says why a plan is unreadable', async () => {
    const two = await listStagedVersions(dirs['two-versions'] ?? '')
    expect(two.map((v) => [v.minecraftVersion, v.areas, v.newImages, v.plan?.status ?? null])).toEqual([
      ['1.21.3', ['UPDATED'], 0, 'integrated'],
      ['1.21.4', ['NEW', 'UPDATED'], 1, 'planned'],
    ])
    expect(await listStagedVersions(dirs['not-version-names'] ?? '')).toEqual([])
    expect(await listStagedVersions(dirs['quiet'] ?? '')).toEqual([])
    const [bad] = await listStagedVersions(dirs['bad-json'] ?? '')
    expect(bad?.plan).toBeNull()
    expect(bad?.planProblem).toMatch(/JSON/)
    const [empty] = await listStagedVersions(dirs['empty-version'] ?? '')
    expect(empty).toEqual({
      minecraftVersion: '1.21.4',
      areas: ['NEW'],
      newImages: 0,
      updatedImages: 0,
      diffImages: 0,
      plan: null,
      planProblem: null,
    })
  })

  it('refuses a link in the staging area, naming it', async () => {
    const error = await stagedOrError(dirs['linked'] ?? '')
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toBe(
      `${path.join(dirs['linked'] ?? '', 'NEW', '1.21.4', 'linked')} is a link: a collection holds none`,
    )
  })
})

describe('listCollections (pinned)', () => {
  it('gives the versions that wait, collection by collection', async () => {
    const listing = await listCollections(root)
    expect(listing.orphans).toEqual([])
    expect(listing.journalProblem).toBeNull()
    expect(Object.fromEntries(listing.collections.map((c) => [c.id, c.staged]))).toEqual({
      quiet: [],
      pending: ['1.21.4'],
      planned: ['1.21.4'],
      rendering: ['1.21.4'],
      'integrated-clean': [],
      'integrated-left': ['1.21.4'],
      'integrated-left-updated': ['1.21.4'],
      discarded: [],
      loose: ['1.21.4'],
      'empty-version': ['1.21.4'],
      'only-json': ['1.21.4'],
      'bad-json': ['1.21.4'],
      'not-an-object': ['1.21.4'],
      'invalid-integrated': ['1.21.4'],
      'invalid-discarded-clean': ['1.21.4'],
      'invalid-staged': ['1.21.4'],
      'unknown-status': ['1.21.4'],
      'newer-format': ['1.21.4'],
      'plan-is-folder': ['1.21.4'],
      'two-versions': ['1.21.4'],
      'not-version-names': [],
      'stray-file': [],
      linked: [],
    })
    const problems = listing.collections.filter((c) => c.problem !== null)
    expect(problems.map((c) => [c.id, c.problem, c.name, c.revision])).toEqual([
      [
        'stray-file',
        `ENOTDIR: not a directory, scandir '${path.join(dirs['stray-file'] ?? '', 'NEW', 'stray.png')}'`,
        null,
        null,
      ],
      [
        'linked',
        `${path.join(dirs['linked'] ?? '', 'NEW', '1.21.4', 'linked')} is a link: a collection holds none`,
        null,
        null,
      ],
    ])
    for (const c of listing.collections.filter((c) => c.problem === null)) {
      expect(c).toEqual({
        id: c.id,
        path: `collections/${c.id}`,
        kind: 'custom',
        name: c.id,
        frozen: false,
        minecraftVersion: '1.21.4',
        revision: 0,
        transactionOpen: false,
        staged: c.staged,
        problem: null,
      })
    }
  })

  it('without the staging areas, says the same thing with every staged list empty', async () => {
    const full = await listCollections(root)
    const light = await listCollections(root, { stagingArea: false })
    expect(light).toEqual({
      ...full,
      collections: full.collections.map((c) =>
        c.id === 'linked' || c.id === 'stray-file'
          ? light.collections.find((l) => l.id === c.id)
          : { ...c, staged: [] },
      ),
    })
    // The two whose staging area cannot be read are fine when it is not read.
    expect(light.collections.filter((c) => c.problem !== null)).toEqual([])
  })

  it('keeps the order of library.json and lists orphan folders', async () => {
    await mkdir(path.join(root, 'collections', 'zz-orphan'), { recursive: true })
    await writeFile(path.join(root, 'collections', 'a-file.txt'), 'kept')
    const listing = await listCollections(root)
    expect(listing.collections.map((c) => c.id)).toEqual(Object.keys(CASES))
    expect(listing.orphans).toEqual(['collections/zz-orphan'])
  })
})

describe('quick answers agree with the full reading', () => {
  it('listWaitingVersions is what waitingVersions said, error included', async () => {
    for (const [id, dir] of Object.entries(dirs)) {
      expect({ id, outcome: await outcome(listWaitingVersions(dir)) }).toEqual({
        id,
        outcome: await outcome(waitingTheSlowWay(dir)),
      })
    }
  })

  it('hasPendingStaging is listStagedVersions(dir).some(isPendingStaging), error included', async () => {
    const pending: string[] = []
    for (const [id, dir] of Object.entries(dirs)) {
      const quick = await outcome(hasPendingStaging(dir))
      expect({ id, outcome: quick }).toEqual({
        id,
        outcome: await outcome(listStagedVersions(dir).then((staged) => staged.some(isPendingStaging))),
      })
      if ('value' in quick && quick.value) pending.push(id)
    }
    expect(pending).toEqual([
      'pending',
      'planned',
      'rendering',
      'loose',
      'bad-json',
      'not-an-object',
      'invalid-integrated',
      'invalid-discarded-clean',
      'invalid-staged',
      'unknown-status',
      'newer-format',
      'plan-is-folder',
      'two-versions',
    ])
  })
})
