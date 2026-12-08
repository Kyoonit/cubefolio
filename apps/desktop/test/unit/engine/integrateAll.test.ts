// The collection page integrates the waiting images "all together" (StagedPanel, D-245). An update
// previewed from Updates leaves its new and updated elements pending; `collections.integrate` with
// `acceptPending` accepts each pending element in the same operation, then integrates: what the
// confirmation promised. Without it, only the decided elements are integrated (the Updates screen,
// whose banner says the pending ones stay out). A rejection is the user's and is never overridden.
// The real engine over the fake agent.
import type { OperationSnapshot } from '@mas/contracts/ipc'
import { describe, expect, test } from 'vitest'
import { TEST_CHANGES } from '../../../src/engine/testing/testBackend.ts'
import {
  integratedImages,
  integrationImpact,
  stagedSummary,
} from '../../../src/renderer/screens/collections/generationLogic.ts'
import { startTestEngine, type TestEngine } from './engineHarness.ts'

interface Counts {
  readonly added: number
  readonly replaced: number
  readonly removed: number
  readonly rejected: number
  readonly pending: number
}

const countsOf = (snapshot: OperationSnapshot): Counts => {
  expect(snapshot.state).toBe('succeeded')
  return (snapshot.result as { counts: Counts }).counts
}

/** A current collection of 26.2, generated and integrated, then its update to 26.3 previewed from Updates. */
async function previewedUpdate(): Promise<TestEngine> {
  const engine = await startTestEngine()
  await engine.newCollection('blocks', { version: '26.2', kind: 'current' })
  await engine.generateAndIntegrate('blocks')
  const preview = await engine.finished(
    (await engine.call('updates.preview', { id: 'blocks', version: '26.3' })).operationId,
  )
  expect(preview.state).toBe('succeeded')
  const plan = (await engine.call('collections.get', { id: 'blocks' })).staged?.plan
  // Left undecided: one new element (the copper lantern) and the two redrawn ones.
  expect(plan?.counts).toMatchObject({ new: 1, updated: 2, pending: 3, accepted: 0, rejected: 0 })
  return engine
}

const integrate = async (engine: TestEngine, acceptPending?: true) =>
  engine.finished(
    (
      await engine.call('collections.integrate', {
        id: 'blocks',
        confirm: true,
        ...(acceptPending === undefined ? {} : { acceptPending }),
      })
    ).operationId,
  )

describe('integrating all that waits, from the collection page (D-245)', () => {
  test('the pending elements of an update previewed in Updates are accepted and integrated', async () => {
    const engine = await previewedUpdate()
    const counts = countsOf(await integrate(engine, true))
    expect(counts).toMatchObject({ added: 1, replaced: 2, removed: 1, rejected: 0, pending: 0 })

    const detail = await engine.call('collections.get', { id: 'blocks' })
    expect(detail.show.collection).toMatchObject({ minecraftVersion: '26.3', revision: 2 })
    // Nothing is left out: no image waits any more, and the collection can be updated again.
    expect(detail.staged?.plan?.counts.pending ?? 0).toBe(0)
    expect((detail.staged?.staged ?? []).every((item) => item.newImages + item.updatedImages === 0)).toBe(true)
  })

  test('a rejected element stays rejected: only the pending ones are accepted', async () => {
    const engine = await previewedUpdate()
    const [diamond] = TEST_CHANGES.redrawn
    await engine.call('updates.decide', { id: 'blocks', selection: { keys: [diamond] }, decision: 'rejected' })
    // The confirmation says what goes in: the rejected image is counted out, and named as kept.
    const detail = await engine.call('collections.get', { id: 'blocks' })
    const summary = stagedSummary(detail)
    expect(summary).toMatchObject({
      newImages: 1,
      updatedImages: 2,
      rejectedNew: 0,
      rejectedUpdated: 1,
      leftOver: false,
    })
    if (summary === null) return
    expect(integratedImages(summary)).toBe(2)
    const impact = integrationImpact(detail, summary)
    expect(impact.affects).toContainEqual({ key: 'impact.updatedImages', values: { count: 1 } })
    expect(impact.untouched).toContainEqual({ key: 'impact.rejected', values: { count: 1 } })
    const counts = countsOf(await integrate(engine, true))
    expect(counts).toMatchObject({ added: 1, replaced: 1, rejected: 1, pending: 0 })
  })

  test('what an integration left out comes back with a new preview of the same version', async () => {
    const engine = await previewedUpdate()
    const [diamond] = TEST_CHANGES.redrawn
    await engine.call('updates.decide', { id: 'blocks', selection: { keys: [diamond] }, decision: 'accepted' })
    expect(countsOf(await integrate(engine))).toMatchObject({ replaced: 1, pending: 2 })
    // The state of the report: the version moved, the plan is integrated, the left-out images still wait.
    const leftOver = await engine.call('collections.get', { id: 'blocks' })
    expect(leftOver.show.collection).toMatchObject({ minecraftVersion: '26.3', revision: 2 })
    expect(leftOver.staged?.plan?.status).toBe('integrated')
    expect(stagedSummary(leftOver)).toMatchObject({ total: 2, leftOver: true })
    await engine.finished((await engine.call('collections.discard', { id: 'blocks', confirm: true })).operationId)
    const again = await engine.finished(
      (await engine.call('updates.preview', { id: 'blocks', version: '26.3' })).operationId,
    )
    expect(again.state).toBe('succeeded')
    const plan = (await engine.call('collections.get', { id: 'blocks' })).staged?.plan
    expect(plan?.counts).toMatchObject({ new: 1, updated: 1, pending: 2 })
    expect(countsOf(await integrate(engine, true))).toMatchObject({ added: 1, replaced: 1, pending: 0 })
  })

  test('without acceptPending only the decided elements are integrated (the Updates screen)', async () => {
    const engine = await previewedUpdate()
    const counts = countsOf(await integrate(engine))
    expect(counts).toMatchObject({ added: 0, replaced: 0, pending: 3 })
  })
})
