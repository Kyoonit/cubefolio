// D-249: decide by difference, on the real engine over the fake agent. The window receives every
// modified element of the plan with its share of differing pixels (`collections.get` → `staged`); it
// orders them, selects the pending ones within a threshold and sends their keys through the existing
// `updates.decide`, which saves them in the plan and nothing else. 26.3 redraws the diamond whole and
// only a corner of the healing potion, so the two modified elements differ by different shares.
import { describe, expect, test } from 'vitest'
import { TEST_CHANGES } from '../../../src/engine/testing/testBackend.ts'
import { differenceOf, orderByDifference, pendingWithin } from '../../../src/renderer/state/byDifference.ts'
import { startTestEngine, type TestEngine } from './engineHarness.ts'

async function previewedUpdate(): Promise<TestEngine> {
  const engine = await startTestEngine()
  await engine.newCollection('blocks', { version: '26.2', kind: 'current' })
  await engine.generateAndIntegrate('blocks')
  const preview = await engine.finished(
    (await engine.call('updates.preview', { id: 'blocks', version: '26.3' })).operationId,
  )
  expect(preview.state).toBe('succeeded')
  return engine
}

async function planOf(engine: TestEngine) {
  const plan = (await engine.call('collections.get', { id: 'blocks' })).staged?.plan
  if (plan === null || plan === undefined) throw new Error('no plan waits')
  return plan
}

const [DIAMOND, POTION] = TEST_CHANGES.redrawn

describe('a decision by difference on the engine (D-249)', () => {
  test('the window reads each modified element with its share, and orders them by it', async () => {
    const engine = await previewedUpdate()
    const plan = await planOf(engine)
    const modified = plan.entries.filter((entry) => entry.class === 'updated')
    expect(new Map(modified.map((entry) => [entry.key, differenceOf(entry)]))).toEqual(
      new Map([
        [DIAMOND, 25],
        [POTION, 0.391],
      ]),
    )
    expect(orderByDifference(modified, 'ascending').map((entry) => entry.key)).toEqual([POTION, DIAMOND])
    expect(orderByDifference(modified, 'descending').map((entry) => entry.key)).toEqual([DIAMOND, POTION])
  })

  test('the pending ones within the threshold are decided in the plan, the others stay pending, and undone', async () => {
    const engine = await previewedUpdate()
    const before = await engine.call('collections.get', { id: 'blocks' })
    const within = pendingWithin((await planOf(engine)).entries, 0.5)
    expect(within).toEqual([POTION])
    const decided = await engine.call('updates.decide', {
      id: 'blocks',
      selection: { keys: within },
      decision: 'accepted',
    })
    expect(decided.selected).toEqual([POTION])
    const plan = await planOf(engine)
    const decisions = new Map(plan.entries.map((entry) => [entry.key, entry.decision]))
    expect(decisions.get(POTION)).toBe('accepted')
    expect(decisions.get(DIAMOND)).toBe('pending')
    expect(decisions.get(TEST_CHANGES.added[0])).toBe('pending')
    // Nothing is written to the collection (I-6): its revision and version stay.
    const after = await engine.call('collections.get', { id: 'blocks' })
    expect(after.show.collection.revision).toBe(before.show.collection.revision)
    expect(after.show.collection.minecraftVersion).toBe('26.2')
    expect((await engine.call('updates.integrationSummary', { id: 'blocks' })).counts).toMatchObject({
      replaced: 1,
      pending: 2,
    })
    // Within 5 % there is nothing pending left; the diamond (25 %) is never within.
    expect(pendingWithin(plan.entries, 5)).toEqual([])
    // The undo sends back the decision each had before: pending.
    await engine.call('updates.decide', { id: 'blocks', selection: { keys: within }, decision: 'pending' })
    expect((await planOf(engine)).counts).toMatchObject({ pending: 3, accepted: 0 })
  })
})
