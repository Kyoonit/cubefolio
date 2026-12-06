// The simulated engine of the development pages behaves as the note of wave U3 says (D-153 to D-155):
// a collection of several sizes in the populated world, the plan and export.json of an export of
// several sizes (one size stays mas.export 1.0), the kept outputs recorded once an export with
// keepInStep succeeded, refused for a part of the collection, listed and forgotten.
import { ExportManifestSchema, type ExportPlan, type ExportRunOutput, type KeptOutput } from '@mas/contracts'
import {
  IPC_COMMANDS,
  type IpcCommandName,
  type IpcPayload,
  type IpcResult,
  type OperationSnapshot,
  type StudioSnapshot,
} from '@mas/contracts/ipc'
import { afterEach, describe, expect, it } from 'vitest'
import { createSimulatedEngine, type SimulatedEngine } from '../../src/renderer/testing/simulatedEngine.ts'

let engine: SimulatedEngine | null = null

afterEach(() => {
  engine?.dispose()
  engine = null
})

function start(): SimulatedEngine {
  engine = createSimulatedEngine({ scenario: 'populated', stepMs: 1 })
  return engine
}

async function call<C extends IpcCommandName>(sim: SimulatedEngine, command: C, payload: IpcPayload<C>) {
  const envelope = await sim.invoke(command, payload)
  if (!envelope.ok) throw new Error(`${command}: ${envelope.error.code} ${envelope.error.message}`)
  return IPC_COMMANDS[command].result.parse(envelope.result) as IpcResult<C>
}

async function refused<C extends IpcCommandName>(sim: SimulatedEngine, command: C, payload: IpcPayload<C>) {
  const envelope = await sim.invoke(command, payload)
  if (envelope.ok) throw new Error(`${command} was not refused`)
  return envelope.error
}

/** Resolves with the operation once it ended. */
function ended(sim: SimulatedEngine, operationId: string): Promise<OperationSnapshot> {
  return new Promise((resolve) => {
    const off = sim.on('operation.updated', (payload) => {
      const snapshot = payload as OperationSnapshot
      if (snapshot.id === operationId && snapshot.state !== 'running') {
        off()
        resolve(snapshot)
      }
    })
  })
}

const DESTINATION = 'D:\\Demo\\Out\\vanilla-1.8.9-sizes'
// vanilla-1.8.9: 512 px, every image present (vanilla-current misses one, so its exports are refused).
const base = {
  collectionId: 'vanilla-1.8.9',
  profile: 'web',
  scope: { kind: 'collection' as const },
  destination: DESTINATION,
}

describe('the simulated engine, wave U3', () => {
  it('holds a collection of several sizes and two kept outputs in the populated world', async () => {
    const sim = start()
    const detail = await call(sim, 'collections.get', { id: 'vanilla-current' })
    expect(detail.show.collection.profile.sizes).toEqual([64, 128, 512])
    expect(detail.show.collection.formatVersion).toBe('1.1')
    const other = await call(sim, 'collections.get', { id: 'vanilla-1.8.9' })
    expect(other.show.collection.formatVersion).toBe('1.0')
    const kept = await call(sim, 'exports.kept', { collectionId: 'vanilla-current' })
    expect(kept.outputs.map((output: KeptOutput) => output.lastRun?.ok)).toEqual([true, false])
    expect(sim.defects).toEqual([])
  })

  it('plans an export of several sizes, and one size as before', async () => {
    const sim = start()
    const several: ExportPlan = await call(sim, 'exports.plan', { ...base, sizes: [128, 16, 64] })
    expect(several.sizes).toEqual([16, 64, 128])
    expect(several.size).toBe(128)
    expect(several.profile.sizes).toEqual([128, 16, 64])
    const one: ExportPlan = await call(sim, 'exports.plan', base)
    expect(one.sizes).toBeNull()
    expect(one.size).toBe(128)
    const upscale: ExportPlan = await call(sim, 'exports.plan', { ...base, sizes: [64, 1024] })
    expect(upscale.problems.map((problem) => problem.code)).toContain('upscale')
    const sprites = await refused(sim, 'exports.plan', { ...base, profile: 'sprites-64', sizes: [16, 64] })
    expect(sprites.code).toBe('invalid-profile')
  })

  it('writes export.json 1.1 with one folder per size, 1.0 for one size', async () => {
    const sim = start()
    const started = await call(sim, 'exports.run', { ...base, sizes: [16, 64], replace: false })
    const done = await ended(sim, started.operationId)
    expect(done.state).toBe('succeeded')
    const manifest = ExportManifestSchema.parse((done.result as ExportRunOutput).manifest)
    expect(manifest.formatVersion).toBe('1.1')
    expect(manifest.sizes).toEqual([16, 64])
    expect(manifest.contents.index).toBeNull()
    expect(manifest.contents.sizes?.map((entry) => [entry.folder, entry.index])).toEqual([
      ['16px', '16px/index.json'],
      ['64px', '64px/index.json'],
    ])
    const again = await call(sim, 'exports.run', {
      ...base,
      destination: `${DESTINATION}-one`,
      sizes: [64],
      replace: false,
    })
    const single = ((await ended(sim, again.operationId)).result as ExportRunOutput).manifest
    expect(single.formatVersion).toBe('1.0')
    expect(single).not.toHaveProperty('sizes')
    expect(single.contents).not.toHaveProperty('sizes')
    expect(sim.defects).toEqual([])
  })

  it('keeps an export in step only once it succeeded, for the whole collection only, and forgets it', async () => {
    const sim = start()
    const part = await refused(sim, 'exports.run', {
      ...base,
      scope: { kind: 'categories', categories: ['plants'] },
      replace: false,
      keepInStep: true,
    })
    expect(part.code).toBe('invalid-input')
    const started = await call(sim, 'exports.run', { ...base, sizes: [16, 64], replace: false, keepInStep: true })
    const before = await call(sim, 'exports.kept', { collectionId: 'vanilla-1.8.9' })
    expect(before.outputs.some((output: KeptOutput) => output.destination === DESTINATION)).toBe(false)
    await ended(sim, started.operationId)
    const after = await call(sim, 'exports.kept', { collectionId: 'vanilla-1.8.9' })
    const recorded = after.outputs.find((output: KeptOutput) => output.destination === DESTINATION)
    expect(recorded).toMatchObject({ profile: 'web', sizes: [16, 64], zip: false, lastRun: null })
    expect((await call(sim, 'exports.kept', { collectionId: null })).outputs).toHaveLength(3)
    const unconfirmed = await refused(sim, 'exports.forget', {
      collectionId: 'vanilla-1.8.9',
      destination: DESTINATION,
    } as unknown as IpcPayload<'exports.forget'>)
    expect(unconfirmed.code).toBe('not-confirmed')
    const left = await call(sim, 'exports.forget', {
      collectionId: 'vanilla-1.8.9',
      destination: DESTINATION,
      confirm: true,
    })
    expect(left.outputs.some((output: KeptOutput) => output.destination === DESTINATION)).toBe(false)
    expect(left.outputs).toHaveLength(0)
    expect(sim.defects).toEqual([])
  })

  it('exports the kept outputs again after an integration, and the studio follows both stages', async () => {
    const sim = start()
    const stages: StudioSnapshot['stages'][] = []
    sim.on('studio.updated', (payload) => {
      const snapshot = payload as StudioSnapshot
      if (snapshot.operation?.collectionId === 'vanilla-current') stages.push(snapshot.stages)
    })
    const before = await call(sim, 'exports.kept', { collectionId: 'vanilla-current' })
    const preview = await call(sim, 'updates.preview', { id: 'vanilla-current', version: '26.3' })
    expect((await ended(sim, preview.operationId)).state).toBe('succeeded')
    expect(stages[0]?.export).toBe('pending')
    const integration = await call(sim, 'collections.integrate', { id: 'vanilla-current', confirm: true })
    expect((await ended(sim, integration.operationId)).state).toBe('succeeded')
    // Each kept output is exported again; vanilla-current misses an image, so each run fails, recorded.
    await new Promise<void>((resolve) => {
      const wait = (): void => {
        if (stages.at(-1)?.export === 'failed' || stages.at(-1)?.export === 'done') resolve()
        else setTimeout(wait, 5)
      }
      wait()
    })
    const states = stages.map((item) => `${item?.integrate ?? '-'}/${item?.export ?? '-'}`)
    expect(states).toContain('running/pending')
    expect(states).toContain('done/running')
    expect(states.at(-1)).toBe('done/failed')
    const after = await call(sim, 'exports.kept', { collectionId: 'vanilla-current' })
    expect(after.outputs.map((output: KeptOutput) => output.lastRun?.ok)).toEqual([false, false])
    expect(after.outputs.map((output: KeptOutput) => output.lastRun?.at)).not.toEqual(
      before.outputs.map((output: KeptOutput) => output.lastRun?.at),
    )
    expect(sim.defects).toEqual([])
  })
})
