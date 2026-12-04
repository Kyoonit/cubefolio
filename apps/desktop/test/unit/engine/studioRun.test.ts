// The studio of the real engine over the fake agent (wave U3, D-157, audit A-8): progress by render
// type and by category counts the jobs each run really renders, for a first generation, an update
// preview and a regeneration; tiles carry seq, render, category and source; every snapshot sent
// matches the contract (the engine refuses to send one that does not).
import { readUpdatePlan } from '@mas/core'
import type { StudioSnapshot } from '@mas/contracts/ipc'
import { expect, test } from 'vitest'
import { startTestEngine, type TestEngine } from './engineHarness.ts'

const sum = (parts: readonly { total: number | null }[] | undefined) =>
  (parts ?? []).reduce((total, part) => total + (part.total ?? 0), 0)

/** The last snapshot sent for a successful operation, once the run ended. */
async function settled(engine: TestEngine, operationId: string): Promise<StudioSnapshot> {
  await engine.until(
    () => {
      const last = engine.studio.at(-1)
      return last?.operation?.id === operationId && last.stages?.check === 'done'
    },
    5000,
    'the last studio snapshot',
  )
  return engine.studio.at(-1) as StudioSnapshot
}

/** Every snapshot sent while the operation rendered with a known progress. */
const renderingSnapshots = (engine: TestEngine, operationId: string) =>
  engine.studio.filter((s) => s.operation?.id === operationId && s.state === 'rendering' && s.progress !== null)

test(
  'a first generation counts its jobs by render type and by category, and its tiles say what they are',
  { timeout: 60_000 },
  async () => {
    const engine = await startTestEngine({ renderDelayMs: 40 })
    await engine.newCollection('blocks')
    const { operationId } = await engine.call('collections.generate', { id: 'blocks' })
    const done = await engine.finished(operationId)
    expect(done.state).toBe('succeeded')
    const last = await settled(engine, operationId)
    const progress = last.progress
    expect(progress?.total).toBeGreaterThan(0)
    expect(sum(progress?.byRender)).toBe(progress?.total)
    expect(sum(progress?.byCategory)).toBe(progress?.total)
    expect(progress?.byRender.every((part) => part.done === part.total)).toBe(true)
    // While it rendered too, never empty.
    const during = renderingSnapshots(engine, operationId).filter((s) => (s.progress?.done ?? 0) > 0)
    expect(during.length).toBeGreaterThan(0)
    for (const snapshot of during) expect(sum(snapshot.progress?.byRender)).toBe(progress?.total)

    expect(last.recent.length).toBe(progress?.total)
    const seqs = last.recent.map((tile) => tile.seq)
    expect(seqs).toEqual([...seqs].sort((a, b) => b - a))
    expect(new Set(seqs).size).toBe(seqs.length)
    for (const tile of last.recent) {
      expect(tile.source).toBe('vanilla')
      expect(tile.category).not.toBeNull()
    }
    expect(last.stages).toEqual({ render: 'done', check: 'done', integrate: 'pending', export: 'none' })
    expect(engine.logs.filter((line) => line.includes('studio.updated'))).toEqual([])
  },
)

test(
  'an update preview counts the elements its plan renders, not its whole enumeration',
  { timeout: 60_000 },
  async () => {
    const engine = await startTestEngine()
    await engine.newCollection('current', { kind: 'current' })
    await engine.generateAndIntegrate('current')
    const { operationId } = await engine.call('updates.preview', { id: 'current', version: '26.3' })
    expect((await engine.finished(operationId)).state).toBe('succeeded')
    const last = await settled(engine, operationId)
    const { path: dir } = await engine.call('paths.folder', { target: 'collection', collectionId: 'current' })
    const plan = await readUpdatePlan(dir, '26.3')
    const toRender = plan?.entries.filter((entry) => entry.toRender) ?? []
    expect(toRender.length).toBeGreaterThan(0)
    expect(sum(last.progress?.byRender)).toBe(toRender.length)
    expect(sum(last.progress?.byCategory)).toBe(toRender.length)
    for (const part of last.progress?.byRender ?? []) {
      expect(part.total).toBe(toRender.filter((entry) => entry.render === part.render).length)
    }
    expect(last.stages?.render).toBe('done')
    expect(last.stages?.check).toBe('done')
  },
)

test('a regeneration of one element counts that one element', { timeout: 60_000 }, async () => {
  const engine = await startTestEngine()
  await engine.newCollection('regen')
  await engine.generateAndIntegrate('regen')
  const { operationId } = await engine.call('collections.regenerate', {
    id: 'regen',
    keys: ['inventory/minecraft:stone'],
  })
  expect((await engine.finished(operationId)).state).toBe('succeeded')
  const last = await settled(engine, operationId)
  expect(last.progress?.byRender).toEqual([{ render: 'inventory', done: 1, total: 1 }])
  expect(sum(last.progress?.byCategory)).toBe(1)
  expect(last.recent.map((tile) => tile.key)).toEqual(['inventory/minecraft:stone'])
  expect(last.recent[0]?.seq).toBe(1)
})

test(
  'integrating the shown run moves the integrate stage, then export says whether kept outputs follow',
  { timeout: 60_000 },
  async () => {
    const engine = await startTestEngine()
    await engine.newCollection('flow')
    const generated = await engine.finished((await engine.call('collections.generate', { id: 'flow' })).operationId)
    expect(generated.state).toBe('succeeded')
    const integrated = await engine.finished(
      (await engine.call('collections.integrate', { id: 'flow', confirm: true })).operationId,
    )
    expect(integrated.state).toBe('succeeded')
    await engine.until(
      () => engine.studio.at(-1)?.stages?.export === 'none' && engine.studio.at(-1)?.stages?.integrate === 'done',
      5000,
      'integrate done, export none',
    )
    const states = engine.studio.map((s) => s.stages?.integrate)
    expect(states).toContain('pending')
  },
)
