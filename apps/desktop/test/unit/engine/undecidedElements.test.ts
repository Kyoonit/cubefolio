// D-246: an update previewed in Updates and integrated without deciding left its modified elements on
// the old version's images, and nothing said so afterwards (the owner's 26.4 collection: jukebox and
// desert pyramid map stayed 26.3 images through four integrations). Updates now reads what accepting
// the undecided elements would integrate, and the detail of a collection names the elements whose
// image is older than its version.
import { describe, expect, test } from 'vitest'
import { TEST_CHANGES } from '../../../src/engine/testing/testBackend.ts'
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

describe('the undecided elements of an update (D-246)', () => {
  test('the integration summary says what accepting the undecided elements would integrate', async () => {
    const engine = await previewedUpdate()
    const decided = await engine.call('updates.integrationSummary', { id: 'blocks' })
    expect(decided.counts).toMatchObject({ added: 0, replaced: 0, pending: 3 })
    const all = await engine.call('updates.integrationSummary', { id: 'blocks', acceptPending: true })
    expect(all.counts).toMatchObject({ added: 1, replaced: 2, pending: 0 })
    // Nothing is written: the plan still waits with its elements undecided.
    const plan = (await engine.call('collections.get', { id: 'blocks' })).staged?.plan
    expect(plan?.counts).toMatchObject({ pending: 3, accepted: 0 })
  })

  test('a rejected element stays out of what accepting the undecided would integrate', async () => {
    const engine = await previewedUpdate()
    const [diamond] = TEST_CHANGES.redrawn
    await engine.call('updates.decide', { id: 'blocks', selection: { keys: [diamond] }, decision: 'rejected' })
    const all = await engine.call('updates.integrationSummary', { id: 'blocks', acceptPending: true })
    expect(all.counts).toMatchObject({ added: 1, replaced: 1, rejected: 1, pending: 0 })
  })

  test('the elements left on an older image are named by the detail of the collection', async () => {
    const engine = await previewedUpdate()
    expect((await engine.call('collections.get', { id: 'blocks' })).counts?.behind).toEqual({ count: 0, keys: [] })
    // Integrated from Updates with nothing decided: the version moves, the redrawn images stay 26.2.
    const integrated = await engine.finished(
      (await engine.call('collections.integrate', { id: 'blocks', confirm: true })).operationId,
    )
    expect(integrated.state).toBe('succeeded')
    const detail = await engine.call('collections.get', { id: 'blocks' })
    expect(detail.show.collection.minecraftVersion).toBe('26.3')
    expect(detail.counts?.behind).toEqual({ count: 2, keys: [...TEST_CHANGES.redrawn].sort() })
  })
})
