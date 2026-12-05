// `versions.compare` in the real engine over the test backend (wave U7, D-236): synthetic jars, nothing
// downloaded. Its refusals (same version, attestation, unknown version, another comparison, the cache
// being cleaned), its result with the image facts, and its progress.
import { expect, test } from 'vitest'
import { startTestEngine } from './engineHarness.ts'

test('refuses a version compared with itself, before the attestation, and an unknown version', async () => {
  const engine = await startTestEngine()
  const same = await engine.refusal('versions.compare', { older: '26.3', newer: '26.3' })
  expect(same).toMatchObject({ code: 'invalid-request' })
  expect(same.message).toContain('cannot be compared with itself')
  expect((await engine.refusal('versions.compare', { older: '26.2', newer: '26.3' })).code).toBe('license-required')
  await engine.call('license.attest', { accept: true })
  expect((await engine.refusal('versions.compare', { older: '26.2', newer: '99.9' })).code).toBe('unknown-version')
  expect(engine.operations).toEqual([])
})

test('compares two versions with the facts of each PNG, counted in versions then files', async () => {
  const engine = await startTestEngine()
  await engine.call('license.attest', { accept: true })
  const { operationId } = await engine.call('versions.compare', { older: '26.2', newer: '26.3' })
  const done = await engine.finished(operationId)
  if (done.kind !== 'compare' || done.result === null) throw new Error(`compare ${done.state}: ${done.error?.message}`)
  expect(done.collectionId).toBeNull()
  expect(done.result.summary).toMatchObject({ version: '26.3', against: '26.2', class: 'modified' })
  expect(done.result.files).toMatchObject([
    {
      path: 'assets/minecraft/textures/item/diamond.png',
      change: 'modified',
      image: { dimensions: 'same', problem: null },
    },
  ])
  expect(done.result.files).toHaveLength(1)
  const seen = engine.operations.filter((snapshot) => snapshot.id === operationId && snapshot.state === 'running')
  expect(new Set(seen.map((snapshot) => snapshot.stage))).toEqual(new Set(['preparing', 'comparing']))
  const units = new Set(seen.flatMap((snapshot) => snapshot.progress?.unit ?? []))
  expect(units).toEqual(new Set(['versions', 'files']))
  // Keeps nothing: versions.list shows no change for 26.3.
  const row = (await engine.call('versions.list', {})).versions.find((version) => version.id === '26.3')
  expect(row?.changes).toBeNull()
})

test('one comparison at a time, scan included, and its versions are held', { timeout: 60_000 }, async () => {
  const engine = await startTestEngine({ prepareDelayMs: 10_000 })
  await engine.call('license.attest', { accept: true })
  const { operationId } = await engine.call('versions.compare', { older: '26.2', newer: '26.3' })
  const second = await engine.refusal('versions.compare', { older: '1.8.9', newer: '26.2' })
  expect(second.code).toBe('busy')
  const scan = await engine.refusal('versions.scan', { versions: ['1.8.9'], series: null })
  expect(scan).toMatchObject({ code: 'busy' })
  expect(scan.message).toContain('already being compared')
  const install = await engine.refusal('versions.install', { version: '26.3' })
  expect(install.message).toContain('(compare)')
  expect((await engine.refusal('cache.clean', { selection: { parts: ['catalog'] }, confirm: true })).code).toBe('busy')
  await engine.call('operations.cancel', { operationId })
  expect((await engine.finished(operationId)).state).toBe('cancelled')
})

test('refuses a version that an installation uses', { timeout: 60_000 }, async () => {
  const engine = await startTestEngine({ prepareDelayMs: 10_000 })
  await engine.call('license.attest', { accept: true })
  const { operationId } = await engine.call('versions.install', { version: '26.2' })
  const error = await engine.refusal('versions.compare', { older: '26.2', newer: '26.3' })
  expect(error).toMatchObject({ code: 'busy' })
  expect(error.message).toContain('(install)')
  await engine.call('operations.cancel', { operationId })
  await engine.finished(operationId)
})
