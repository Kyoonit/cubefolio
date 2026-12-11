// D-248: failures acknowledged as expected. The owner of a 26.4 collection saw the same 17 failures
// (14 `empty_render`, 3 `unsupported`) in every update, hiding the new ones. A failure the collection
// shows can be acknowledged for its key and its code, through a transaction, never in a frozen
// collection; reports and `mas update show` then tell it apart, still listing it (I-8); an element that
// fails with another code is a new failure again; one that renders no longer uses its acknowledgement,
// which stays (I-5). No image is produced or replaced (I-1).
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { LibraryReportSchema, metadataFilePath, reportFormatVersion } from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import { fakeEntry } from '../../src/session/testing/index.ts'
import { freezeCollection } from '../../src/library/collection.ts'
import {
  expectFailures,
  knownFailures,
  readExpectedFailures,
  unexpectFailures,
} from '../../src/workflows/expectedFailures.ts'
import { readShownPreview, updateShowOutput } from '../../src/workflows/outputs.ts'
import { previewCollection } from '../../src/workflows/preview.ts'
import {
  addCollection,
  collectionDir,
  ENTRIES,
  ENV,
  filesOf,
  gameAccess,
  previewAndIntegrate,
  readJson,
  type WorkflowFixture,
  workflowFixture,
} from './workflowFixture.ts'

const AIR = 'inventory/minecraft:air'
const BUBBLES = 'inventory/minecraft:bubble_column'
const WITH_FAILURES = [
  ...ENTRIES,
  fakeEntry({ kind: 'item', id: 'minecraft:air', order: 20 }),
  fakeEntry({ kind: 'item', id: 'minecraft:bubble_column', order: 21 }),
]
/** The options of a change: the fixture's clock. */
const AT = ENV.now === undefined ? {} : { now: ENV.now }
const BOTH_FAIL = { [AIR]: 'empty_render', [BUBBLES]: 'unsupported' } as const

/** A collection generated and integrated with air drawing nothing and the bubble column unsupported. */
async function generated(): Promise<{ fixture: WorkflowFixture; dir: string }> {
  const fixture = await workflowFixture()
  await addCollection(fixture, 'vanilla')
  await previewAndIntegrate(fixture, 'vanilla', gameAccess(fixture, { entries: WITH_FAILURES, failures: BOTH_FAIL }))
  return { fixture, dir: await collectionDir(fixture, 'vanilla') }
}

async function lastReport(dir: string, kind: string) {
  const history = await readJson<{ operations: { operation: string; report: string | null }[] }>(
    dir,
    metadataFilePath('history'),
  )
  const line = history.operations.findLast((operation) => operation.operation === kind)
  if (line?.report === null || line?.report === undefined) throw new Error(`no ${kind} report`)
  return LibraryReportSchema.parse(JSON.parse(await readFile(path.join(dir, ...line.report.split('/')), 'utf8')))
}

describe('failures acknowledged as expected (D-248)', () => {
  it('lists the failures the collection shows, from its last integration', async () => {
    const { dir } = await generated()
    expect(
      (await knownFailures(dir)).map(({ key, code, minecraftVersion }) => ({ key, code, minecraftVersion })),
    ).toEqual([
      { key: AIR, code: 'empty_render', minecraftVersion: '1.21.4' },
      { key: BUBBLES, code: 'unsupported', minecraftVersion: '1.21.4' },
    ])
  })

  it('acknowledges one failure through a transaction, with its code, its version and its date, and nothing else', async () => {
    const { fixture, dir } = await generated()
    const before = await filesOf(dir)
    const change = await expectFailures(fixture.root, 'vanilla', [{ key: AIR, code: 'empty_render' }], AT)
    expect(change.changed).toBe(1)
    expect(change.journal).not.toBeNull()
    expect(change.failures).toEqual([
      { key: AIR, code: 'empty_render', minecraftVersion: '1.21.4', at: '2026-12-05T10:00:00Z' },
    ])
    expect((await readExpectedFailures(dir))?.failures).toEqual(change.failures)
    // Only METADATA/ changed: the acknowledgements and the journal of the transaction (I-1: no image).
    const after = await filesOf(dir)
    const changed = Object.keys(after).filter((file) => after[file] !== before[file])
    expect(changed.every((file) => file.startsWith('METADATA/'))).toBe(true)
    expect(changed).toContain('METADATA/expected-failures.json')
    expect(Object.keys(before).every((file) => file in after)).toBe(true)
    // The same acknowledgement again writes nothing.
    expect((await expectFailures(fixture.root, 'vanilla', [{ key: AIR, code: 'empty_render' }], AT)).changed).toBe(0)
  })

  it('refuses a failure the collection does not show, or with another code: nothing is written', async () => {
    const { fixture, dir } = await generated()
    await expect(
      expectFailures(fixture.root, 'vanilla', [{ key: AIR, code: 'unsupported' }], AT),
    ).rejects.toMatchObject({ code: 'not-found' })
    await expect(
      expectFailures(fixture.root, 'vanilla', [{ key: 'inventory/minecraft:stone', code: 'empty_render' }], AT),
    ).rejects.toMatchObject({ code: 'not-found' })
    expect(await readExpectedFailures(dir)).toBeNull()
  })

  it('is refused in a frozen collection, as its other metadata', async () => {
    const { fixture } = await generated()
    await freezeCollection(fixture.root, 'vanilla')
    await expect(
      expectFailures(fixture.root, 'vanilla', [{ key: AIR, code: 'empty_render' }], AT),
    ).rejects.toMatchObject({ name: 'FrozenCollectionError' })
  })

  it('tells the next preview: the report and `mas update show` mark it, still a failure, and the other one stays new', async () => {
    const { fixture, dir } = await generated()
    await expectFailures(fixture.root, 'vanilla', [{ key: AIR, code: 'empty_render' }], AT)
    const preview = await previewCollection(
      {
        library: fixture.root,
        collection: 'vanilla',
        game: gameAccess(fixture, { entries: WITH_FAILURES, failures: BOTH_FAIL }),
      },
      ENV,
    )
    expect(preview.counts.failed).toBe(2)
    const report = await lastReport(dir, 'preview')
    expect(report.formatVersion).toBe('1.1')
    expect(reportFormatVersion(report)).toBe('1.1')
    expect(report.counts?.failed).toBe(2)
    expect(report.lists.failed).toEqual([
      { key: AIR, code: 'empty_render', message: 'empty_render on purpose by the test', expected: true },
      { key: BUBBLES, code: 'unsupported', message: 'unsupported on purpose by the test' },
    ])
    const html = await readFile(path.join(dir, 'REPORTS', `${report.id}.html`), 'utf8')
    expect(html).toContain('Expected failures, acknowledged (1)')
    const show = await updateShowOutput(
      fixture.root,
      'vanilla',
      dir,
      await readShownPreview(dir, 'vanilla', null),
      null,
    )
    const failed = show.plan?.entries.filter((entry) => entry.class === 'failed') ?? []
    expect(failed.map((entry) => [entry.key, entry.expected ?? false])).toEqual([
      [AIR, true],
      [BUBBLES, false],
    ])
    // The waiting preview's failures can be acknowledged too, and taken back.
    expect((await knownFailures(dir)).filter((failure) => failure.key === BUBBLES)).toHaveLength(1)
    await expectFailures(fixture.root, 'vanilla', [{ key: BUBBLES, code: 'unsupported' }], AT)
    const undone = await unexpectFailures(fixture.root, 'vanilla', [AIR], AT)
    expect(undone.changed).toBe(1)
    expect(undone.failures.map((failure) => failure.key)).toEqual([BUBBLES])
    await expect(unexpectFailures(fixture.root, 'vanilla', [AIR], AT)).rejects.toMatchObject({ code: 'not-found' })
  })

  it('an element failing with another code is a new failure; one that renders no longer uses its acknowledgement, kept', async () => {
    const { fixture, dir } = await generated()
    await expectFailures(
      fixture.root,
      'vanilla',
      [
        { key: AIR, code: 'empty_render' },
        { key: BUBBLES, code: 'unsupported' },
      ],
      AT,
    )
    // Air now fails with game_error; the bubble column renders.
    await previewCollection(
      {
        library: fixture.root,
        collection: 'vanilla',
        game: gameAccess(fixture, { entries: WITH_FAILURES, failures: { [AIR]: 'game_error' } }),
      },
      ENV,
    )
    const report = await lastReport(dir, 'preview')
    expect(report.lists.failed).toEqual([
      { key: AIR, code: 'game_error', message: 'game_error on purpose by the test' },
    ])
    expect(report.lists.noLongerExpected).toEqual([BUBBLES])
    const show = await updateShowOutput(
      fixture.root,
      'vanilla',
      dir,
      await readShownPreview(dir, 'vanilla', null),
      null,
    )
    expect(show.plan?.noLongerExpected).toEqual([BUBBLES])
    expect((await readExpectedFailures(dir))?.failures.map((failure) => failure.key)).toEqual([AIR, BUBBLES])
  })
})
