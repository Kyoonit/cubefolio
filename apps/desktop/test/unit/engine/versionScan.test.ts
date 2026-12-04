// `versions.scan` in the real engine over the test backend (wave U4, D-159): synthetic jars, nothing
// downloaded. Its refusals (attestation, unknown version, another scan, a version in use, the cache
// being cleaned), its result and progress, and what `versions.list` shows afterwards.
import type { OperationSnapshot } from '@mas/contracts/ipc'
import { expect, test } from 'vitest'
import { startTestEngine, type TestEngine } from './engineHarness.ts'

const ALL = ['26.3', '26.2', '1.8.9']

const scan = (engine: TestEngine, versions: string[], series: string | null = null) =>
  engine.call('versions.scan', { versions, series })

const refused = (engine: TestEngine, versions: string[]) => engine.refusal('versions.scan', { versions, series: null })

const row = async (engine: TestEngine, id: string) =>
  (await engine.call('versions.list', {})).versions.find((version) => version.id === id)

const cancelled = async (engine: TestEngine, operationId: string): Promise<OperationSnapshot> => {
  await engine.call('operations.cancel', { operationId })
  return engine.finished(operationId)
}

test('downloads nothing before the attestation, and refuses an unknown version or another series', async () => {
  const engine = await startTestEngine()
  expect((await refused(engine, ['26.3'])).code).toBe('license-required')
  await engine.call('license.attest', { accept: true })
  expect((await refused(engine, ['26.3', '99.9'])).code).toBe('unknown-version')
  const outside = await engine.refusal('versions.scan', { versions: ['26.3', '1.8.9'], series: '26.3' })
  expect(outside).toMatchObject({ code: 'invalid-request', message: 'Minecraft 1.8.9 is not of the series 26.3' })
  expect(engine.operations).toEqual([])
})

test('compares versions, says what failed, and versions.list shows series, support and changes', async () => {
  const engine = await startTestEngine()
  await engine.call('license.attest', { accept: true })
  expect(await row(engine, '26.3')).toMatchObject({
    series: '26.3',
    supported: true,
    support: { status: 'supported', reason: null },
    previous: '26.2',
    changes: null,
  })
  expect(await row(engine, '1.8.9')).toMatchObject({
    series: '1.8',
    supported: false,
    support: { status: 'not-yet', reason: 'no-agent', coverage: [] },
    previous: null,
  })
  // The version a check compares each one with, by the engine's rule: the window never computes it.
  expect((await row(engine, '26.2'))?.previous).toBe('1.8.9')

  const { operationId } = await scan(engine, ALL)
  const done = await engine.finished(operationId)
  if (done.kind !== 'scan' || done.result === null) throw new Error(`scan ${done.state}: ${done.error?.message}`)
  expect(done.collectionId).toBeNull()
  expect(done.progress).toEqual({ done: 3, total: 3, unit: 'versions' })
  // Fetching is shown as `preparing`, reading and comparing as `comparing`, counted in versions.
  const seen = engine.operations.filter((snapshot) => snapshot.id === operationId && snapshot.state === 'running')
  expect(new Set(seen.map((snapshot) => snapshot.stage))).toEqual(new Set(['preparing', 'comparing']))
  expect(seen.flatMap((snapshot) => snapshot.progress?.unit ?? [])).toContain('versions')
  expect(seen.every((snapshot) => snapshot.progress === null || snapshot.progress.unit === 'versions')).toBe(true)
  expect(done.result.series).toBeNull()
  expect(done.result.failed.map((failure) => failure.version)).toEqual(['1.8.9'])
  expect(done.result.results.map((result) => [result.version, result.against, result.class])).toEqual([
    ['26.2', '1.8.9', 'unchanged'],
    ['26.3', '26.2', 'modified'],
  ])

  expect((await row(engine, '26.3'))?.changes).toMatchObject({
    against: '26.2',
    class: 'modified',
    visual: { added: 0, modified: 1, removed: 0 },
  })
  expect((await row(engine, '1.8.9'))?.changes).toBeNull()
  // Compared is not installed.
  expect((await row(engine, '26.3'))?.install).toBe('absent')
})

test('one comparison at a time, and its versions are held until it ends', { timeout: 60_000 }, async () => {
  const engine = await startTestEngine({ prepareDelayMs: 10_000 })
  await engine.newCollection('held')
  const { operationId } = await scan(engine, ['26.3'], '26.3')

  // 26.3 is compared with 26.2: both are held, whichever is asked for.
  const second = await refused(engine, ['1.8.9'])
  expect(second.code).toBe('busy')
  expect(second.message).toContain('already being compared')
  for (const version of ['26.3', '26.2']) {
    const install = await engine.refusal('versions.install', { version })
    expect(install).toMatchObject({ code: 'busy' })
    expect(install.message).toContain('(scan)')
  }
  expect((await engine.refusal('collections.generate', { id: 'held' })).code).toBe('busy')
  expect((await engine.refusal('cache.clean', { selection: { parts: ['catalog'] }, confirm: true })).code).toBe('busy')

  expect((await cancelled(engine, operationId)).state).toBe('cancelled')
  const next = await scan(engine, ['26.3'])
  expect((await cancelled(engine, next.operationId)).state).toBe('cancelled')
})

test('refuses a version that an installation uses', { timeout: 60_000 }, async () => {
  const engine = await startTestEngine({ prepareDelayMs: 10_000 })
  await engine.call('license.attest', { accept: true })
  const { operationId } = await engine.call('versions.install', { version: '26.2' })
  // 26.3 is compared with 26.2, which is being installed.
  const error = await refused(engine, ['26.3'])
  expect(error.code).toBe('busy')
  expect(error.message).toContain('(install)')
  await cancelled(engine, operationId)
})
