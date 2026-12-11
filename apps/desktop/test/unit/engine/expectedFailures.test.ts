// D-248: every update of the owner's 26.4 collection listed the same 17 failures (14 `empty_render`,
// 3 `unsupported`), hiding the new ones. The real engine over the fake agent, whose game lists four
// elements that fail (TEST_FAILURES): the failures of the last integration are acknowledged as
// expected, the next preview tells them apart (still failures, still in the report), an element
// failing with another code is new again, one that renders no longer uses its acknowledgement, the
// Rendering Studio groups them apart, and "No longer expected" takes one back.
import { describe, expect, test } from 'vitest'
import { TEST_FAILURES } from '../../../src/engine/testing/testBackend.ts'
import { startTestEngine, type TestEngine } from './engineHarness.ts'

const { air, bubbleColumn, structureVoid, light } = TEST_FAILURES

async function generated(kind: 'current' | 'historical' = 'current'): Promise<TestEngine> {
  const engine = await startTestEngine({ failures: true })
  await engine.newCollection('blocks', { version: '26.2', kind })
  await engine.generateAndIntegrate('blocks')
  return engine
}

async function lastIntegrationFailures(engine: TestEngine) {
  const detail = await engine.call('collections.get', { id: 'blocks' })
  const reportId = detail.show.collection.lastGeneration?.report.replace(/^REPORTS\//, '').replace(/\.json$/, '')
  if (reportId === undefined) throw new Error('no integration report')
  return (await engine.call('reports.get', { collectionId: 'blocks', reportId })).report.lists.failed
}

describe('failures acknowledged as expected (D-248)', () => {
  test('the failures of the last integration are acknowledged for their code, and the detail lists them', async () => {
    const engine = await generated()
    expect((await engine.call('collections.get', { id: 'blocks' })).expectedFailures).toEqual([])
    const failures = await lastIntegrationFailures(engine)
    expect(failures.map((failure) => [failure.key, failure.code])).toEqual([
      [air, 'empty_render'],
      [bubbleColumn, 'unsupported'],
      [light, 'empty_render'],
      [structureVoid, 'empty_render'],
    ])
    // The group of one code: every empty_render failure, then the bubble column alone.
    const emptyRenders = failures.filter((failure) => failure.code === 'empty_render')
    const change = await engine.call('collections.expectFailures', {
      id: 'blocks',
      failures: emptyRenders.map(({ key, code }) => ({ key, code })),
      confirm: true,
    })
    expect(change.changed).toBe(3)
    await engine.call('collections.expectFailures', {
      id: 'blocks',
      failures: [{ key: bubbleColumn, code: 'unsupported' }],
      confirm: true,
    })
    const detail = await engine.call('collections.get', { id: 'blocks' })
    expect(detail.expectedFailures.map((failure) => [failure.key, failure.code, failure.minecraftVersion])).toEqual([
      [air, 'empty_render', '26.2'],
      [light, 'empty_render', '26.2'],
      [structureVoid, 'empty_render', '26.2'],
      [bubbleColumn, 'unsupported', '26.2'],
    ])
    expect(engine.changed.at(-1)).toEqual(['blocks'])
    // Nothing else moved: same revision, same index.
    expect(detail.show.collection.revision).toBe(1)
  })

  test('the next preview tells the expected failures apart; another code is new; a render no longer uses it', async () => {
    const engine = await generated()
    await engine.call('collections.expectFailures', {
      id: 'blocks',
      failures: [
        { key: air, code: 'empty_render' },
        { key: bubbleColumn, code: 'unsupported' },
        { key: structureVoid, code: 'empty_render' },
        { key: light, code: 'empty_render' },
      ],
      confirm: true,
    })
    const preview = await engine.finished(
      (await engine.call('updates.preview', { id: 'blocks', version: '26.3' })).operationId,
    )
    expect(preview.state).toBe('succeeded')
    const plan = (await engine.call('collections.get', { id: 'blocks' })).staged?.plan
    expect(plan?.counts.failed).toBe(3)
    const failed = plan?.entries.filter((entry) => entry.class === 'failed') ?? []
    expect(failed.map((entry) => [entry.key, entry.failure?.code, entry.expected === true])).toEqual([
      [air, 'empty_render', true],
      [bubbleColumn, 'unsupported', true],
      [light, 'game_error', false],
    ])
    expect(plan?.noLongerExpected).toEqual([structureVoid])

    // The report of the preview: a result of new failures (the light), with 2 expected.
    const reports = await engine.call('reports.list', {
      collectionId: 'blocks',
      kinds: ['preview'],
      offset: 0,
      limit: 5,
    })
    expect(reports.entries[0]).toMatchObject({ result: 'failures', expectedFailures: 2 })

    // The Rendering Studio groups them apart: the new one first.
    const errors = engine.studio.at(-1)?.errors ?? []
    expect(errors.map((group) => [group.code, group.expected, group.count])).toEqual([
      ['game_error', false, 1],
      ['empty_render', true, 1],
      ['unsupported', true, 1],
    ])
  })

  test('a report whose failures are all expected has the result "expected"', async () => {
    const engine = await generated()
    const failures = await lastIntegrationFailures(engine)
    await engine.call('collections.expectFailures', {
      id: 'blocks',
      failures: failures.map(({ key, code }) => ({ key, code })),
      confirm: true,
    })
    const regenerated = await engine.finished(
      (await engine.call('collections.regenerate', { id: 'blocks', keys: [air, bubbleColumn] })).operationId,
    )
    expect(regenerated.state).toBe('succeeded')
    const reports = await engine.call('reports.list', {
      collectionId: 'blocks',
      kinds: ['regeneration'],
      offset: 0,
      limit: 5,
    })
    expect(reports.entries[0]).toMatchObject({ result: 'expected', expectedFailures: 2 })
  })

  test('"No longer expected" takes one back; a failure the collection does not show is refused', async () => {
    const engine = await generated()
    await engine.call('collections.expectFailures', {
      id: 'blocks',
      failures: [{ key: air, code: 'empty_render' }],
      confirm: true,
    })
    const refused = await engine.refusal('collections.expectFailures', {
      id: 'blocks',
      failures: [{ key: air, code: 'unsupported' }],
      confirm: true,
    })
    expect(refused.code).toBe('not-found')
    const undone = await engine.call('collections.unexpectFailures', { id: 'blocks', keys: [air], confirm: true })
    expect(undone).toMatchObject({ changed: 1, failures: [] })
    expect((await engine.call('collections.get', { id: 'blocks' })).expectedFailures).toEqual([])
  })

  test('a frozen historical collection refuses it, as its other metadata', async () => {
    const engine = await generated('historical')
    expect((await engine.call('collections.get', { id: 'blocks' })).show.collection.frozen).toBe(true)
    const refused = await engine.refusal('collections.expectFailures', {
      id: 'blocks',
      failures: [{ key: air, code: 'empty_render' }],
      confirm: true,
    })
    expect(refused.code).toBe('frozen')
  })
})
