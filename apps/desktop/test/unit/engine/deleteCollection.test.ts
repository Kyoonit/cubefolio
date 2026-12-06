// `collections.delete` (D-243) in the engine: confirmed only, the folder sent to the Recycle Bin (a
// fake one under the test's own folder: never the machine's), the collection gone from the list, the
// exports kept in step with it no longer kept (their files untouched), `unavailable.delete` while an
// operation holds the collection, and Windows' refusal reported with nothing changed.
import { mkdir, rename } from 'node:fs/promises'
import path from 'node:path'
import { type KeptOutput } from '@mas/contracts'
import { realPathOf, type Recycler } from '@mas/core'
import { afterEach, describe, expect, it } from 'vitest'
import { startTestEngine, type TestEngine } from './engineHarness.ts'

let engine: TestEngine | null = null
afterEach(() => {
  engine = null
})

function binFor(received: string[], where: () => string): Recycler {
  return async (target) => {
    received.push(target)
    const bin = path.join(where(), 'bin')
    await mkdir(bin, { recursive: true })
    await rename(target, path.join(bin, path.basename(target)))
    return { recycled: true }
  }
}

async function started(recycle?: Recycler, backend = {}): Promise<TestEngine> {
  engine = await startTestEngine(backend, recycle === undefined ? {} : { recycle })
  return engine
}

describe('collections.delete', () => {
  it('sends the folder to the Recycle Bin, removes the collection and stops its kept outputs', async () => {
    const received: string[] = []
    let root = ''
    const test = await started(binFor(received, () => root))
    root = test.root
    await test.newCollection('keep')
    await test.newCollection('doomed')
    const detail = await test.call('collections.get', { id: 'doomed' })
    expect(detail.unavailable.delete).toBeUndefined()
    const dir = detail.show.dir

    // An export kept in step with it, and one with the other collection.
    const settings = await test.readSettings()
    const library = await realPathOf(test.dirs.library)
    const line = (collectionId: string): KeptOutput => ({
      library,
      collectionId,
      profile: 'launcher',
      destination: path.join(test.root, `export-${collectionId}`),
      zip: false,
      since: '2026-12-06T10:00:00Z',
      lastRun: null,
    })
    await test.writeSettings({ ...settings, exports: { keptOutputs: [line('doomed'), line('keep')] } })

    const deleted = await test.call('collections.delete', { id: 'doomed', confirm: true })
    expect(deleted).toMatchObject({
      deleted: true,
      folder: 'recycle-bin',
      collection: { id: 'doomed', name: 'doomed', kind: 'custom', dir },
      keptOutputsStopped: 1,
      warnings: [],
    })
    expect(received).toEqual([dir])
    const list = await test.call('collections.list', {})
    expect(list.listing.collections.map((item) => item.id)).toEqual(['keep'])
    expect(test.changed.some((ids) => ids.includes('doomed'))).toBe(true)
    expect((await test.readSettings()).exports?.keptOutputs?.map((output) => output.collectionId)).toEqual(['keep'])
    expect((await test.refusal('collections.get', { id: 'doomed' })).code).toBe('not-found')
  })

  it('is refused without confirm: true, and nothing changes', async () => {
    const received: string[] = []
    const test = await started(binFor(received, () => test.root))
    await test.newCollection('a')
    const error = await test.refusal('collections.delete', { id: 'a' } as never)
    expect(error.code).toBe('not-confirmed')
    expect(received).toEqual([])
    expect((await test.call('collections.list', {})).listing.collections).toHaveLength(1)
  })

  it('says why Windows did not take the folder, and nothing changes', async () => {
    const test = await started(() =>
      Promise.resolve({ recycled: false, reason: 'not-local-drive', detail: 'D:\\ is a removable drive' }),
    )
    await test.newCollection('a')
    const error = await test.refusal('collections.delete', { id: 'a', confirm: true })
    expect(error.code).toBe('not-recycled')
    expect(error.message).toContain('removable drive')
    expect((await test.call('collections.list', {})).listing.collections).toHaveLength(1)
  })

  it('is not offered, and refused, while an operation runs on the collection', async () => {
    const received: string[] = []
    const test = await started(
      binFor(received, () => test.root),
      { renderDelayMs: 400 },
    )
    await test.newCollection('a')
    const { operationId } = await test.call('collections.generate', { id: 'a' })
    const detail = await test.call('collections.get', { id: 'a' })
    expect(detail.unavailable.delete).toContain('an operation (generate) runs on this collection')
    const error = await test.refusal('collections.delete', { id: 'a', confirm: true })
    expect(error.code).toBe('busy')
    expect(received).toEqual([])
    await test.call('operations.cancel', { operationId })
    await test.finished(operationId)
  })
})
