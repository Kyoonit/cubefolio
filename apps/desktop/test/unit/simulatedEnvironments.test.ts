// The simulated engine of the development pages answers the commands of wave U6A as the engine would
// (D-212 to D-218): the environments of the populated world, environment.set with its refusals and
// its history line, the overrides and the view of one element, and the import of a pack.
import {
  IPC_COMMANDS,
  type IpcCommandName,
  type IpcPayload,
  type IpcResult,
  type OperationSnapshot,
} from '@mas/contracts/ipc'
import { readFile } from 'node:fs/promises'
import { afterEach, describe, expect, it } from 'vitest'
import { createSimulatedEngine, type SimulatedEngine } from '../../src/renderer/testing/simulatedEngine.ts'

const ERRORS_JSON = new URL('../../src/renderer/i18n/locales/en/errors.json', import.meta.url)

async function translatedCodes(): Promise<Record<string, unknown>> {
  return (JSON.parse(await readFile(ERRORS_JSON, 'utf8')) as { codes: Record<string, unknown> }).codes
}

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

describe('the environments of the populated world', () => {
  it('shows two packs, one partial and accepted, a list changed since the render, and the conflicts', async () => {
    const sim = start()
    const view = await call(sim, 'environment.get', { collectionId: 'crisp-26.2' })
    expect(view.packs.map((pack) => [pack.ref.name, pack.compatibility?.verdict, pack.ref.allowIncompatible])).toEqual([
      ['Pastel Leaves', 'partial', true],
      ['Crisp Edges 32x', 'compatible', false],
    ])
    expect(view.available.some((pack) => pack.compatibility?.verdict === 'incompatible')).toBe(true)
    expect(view.changedSinceRender).toBe(true)
    expect(view.renderedWith?.at(-1)?.id).toBe('minecraft')
    expect(view.conflicts?.some((row) => row.source !== 'minecraft' && row.wins > 0)).toBe(true)
    expect(sim.defects).toEqual([])
  })

  it('gives the limits of 1.6.4 and 1.5.2, the locks, and an unknown format before installation', async () => {
    const sim = start()
    expect((await call(sim, 'environment.get', { collectionId: 'classic-1.6.4' })).packLimit).toBe('one-pack')
    const beta = await call(sim, 'environment.get', { collectionId: 'beta-1.5.2' })
    expect(beta.packLimit).toBe('texture-packs')
    expect(beta.versionFormat).toBeNull()
    expect((await call(sim, 'environment.get', { collectionId: 'vanilla-1.8.9' })).locked).toBe('frozen')
    expect((await call(sim, 'environment.get', { collectionId: 'plants-1.21.11' })).locked).toBe('staged')
    expect((await call(sim, 'environment.get', { collectionId: 'snapshot-preview' })).versionFormat).toBeNull()
    expect(sim.defects).toEqual([])
  })

  it('pages the overrides, filters them by source, and opens one element with its vanilla twin', async () => {
    const sim = start()
    const all = await call(sim, 'environment.overrides', {
      collectionId: 'crisp-26.2',
      source: null,
      offset: 0,
      limit: 5,
    })
    expect(all.total).toBeGreaterThan(5)
    expect(all.items).toHaveLength(5)
    const view = await call(sim, 'environment.get', { collectionId: 'crisp-26.2' })
    const pastel = view.renderedWith?.find((source) => source.name === 'Pastel Leaves')?.id ?? ''
    const filtered = await call(sim, 'environment.overrides', {
      collectionId: 'crisp-26.2',
      source: pastel,
      offset: 0,
      limit: 500,
    })
    expect(filtered.items.every((item) => item.sources.includes(pastel))).toBe(true)
    const first = all.items[0]
    if (first === undefined) throw new Error('no override')
    const asset = await call(sim, 'environment.asset', { collectionId: 'crisp-26.2', key: first.key })
    expect(asset.files.length).toBeGreaterThan(0)
    expect(asset.vanilla?.collectionId).toBe('vanilla-current')
    expect(sim.defects).toEqual([])
  })
})

describe('environment.set', () => {
  it('is refused without its confirmation, for a frozen or staged collection and for a pack not accepted', async () => {
    const sim = start()
    const view = await call(sim, 'environment.get', { collectionId: 'crisp-26.2' })
    const refs = view.packs.map((pack) => pack.ref)
    expect(
      (
        await refused(sim, 'environment.set', {
          collectionId: 'crisp-26.2',
          resourcePacks: refs,
          confirm: false as never,
        })
      ).code,
    ).toBe('not-confirmed')
    expect(
      (await refused(sim, 'environment.set', { collectionId: 'vanilla-1.8.9', resourcePacks: [], confirm: true })).code,
    ).toBe('frozen')
    expect(
      (await refused(sim, 'environment.set', { collectionId: 'plants-1.21.11', resourcePacks: [], confirm: true }))
        .code,
    ).toBe('staging-not-empty')
    const notAccepted = refs.map((ref) => ({ ...ref, allowIncompatible: false }))
    expect(
      (await refused(sim, 'environment.set', { collectionId: 'crisp-26.2', resourcePacks: notAccepted, confirm: true }))
        .code,
    ).toBe('pack-not-accepted')
    const classic = await call(sim, 'environment.get', { collectionId: 'classic-1.6.4' })
    const two = [...classic.packs.map((pack) => pack.ref), { ...refs[1]!, allowIncompatible: false }]
    expect(
      (await refused(sim, 'environment.set', { collectionId: 'classic-1.6.4', resourcePacks: two, confirm: true }))
        .code,
    ).toBe('too-many-packs')
  })

  it('is refused with `locked` while an operation works on the collection, as the engine says', async () => {
    const sim = start()
    const view = await call(sim, 'environment.get', { collectionId: 'crisp-26.2' })
    await call(sim, 'collections.verify', { id: 'crisp-26.2' })
    expect((await call(sim, 'environment.get', { collectionId: 'crisp-26.2' })).locked).toBe('busy')
    const error = await refused(sim, 'environment.set', {
      collectionId: 'crisp-26.2',
      resourcePacks: view.packs.map((pack) => pack.ref),
      confirm: true,
    })
    // The engine: core LibraryError `locked` (lot B2), the code `mas` prints for a held collection too.
    expect(error.code).toBe('locked')
    expect(typeof (await translatedCodes())[error.code]).toBe('string')
  })

  it('keeps an acceptance on a compatible pack, and an acceptance alone moves no pack', async () => {
    const sim = start()
    const view = await call(sim, 'environment.get', { collectionId: 'crisp-26.2' })
    const ahead = view.packs.map((pack) => ({ ...pack.ref, allowIncompatible: true }))
    const saved = await call(sim, 'environment.set', {
      collectionId: 'crisp-26.2',
      resourcePacks: ahead,
      confirm: true,
    })
    expect(saved.packs.map((pack) => [pack.ref.name, pack.ref.allowIncompatible, pack.compatibility?.verdict])).toEqual(
      [
        ['Pastel Leaves', true, 'partial'],
        ['Crisp Edges 32x', true, 'compatible'],
      ],
    )
    const detail = await call(sim, 'collections.get', { id: 'crisp-26.2' })
    expect(detail.show.history.recent.at(-1)?.summaryParams).toEqual({ packs: 2, added: 0, removed: 0, moved: 0 })
    expect(sim.defects).toEqual([])
  })

  it('writes the list and a history line `environment`', async () => {
    const sim = start()
    const view = await call(sim, 'environment.get', { collectionId: 'crisp-26.2' })
    const reversed = [...view.packs.map((pack) => pack.ref)].reverse()
    const saved = await call(sim, 'environment.set', {
      collectionId: 'crisp-26.2',
      resourcePacks: reversed,
      confirm: true,
    })
    expect(saved.packs.map((pack) => pack.ref.name)).toEqual(['Crisp Edges 32x', 'Pastel Leaves'])
    expect(saved.changedSinceRender).toBe(false)
    const detail = await call(sim, 'collections.get', { id: 'crisp-26.2' })
    const last = detail.show.history.recent.at(-1)
    expect(last?.summaryCode).toBe('environment')
    expect(last?.summaryParams).toEqual({ packs: 2, added: 0, removed: 0, moved: 1 })
    expect(sim.defects).toEqual([])
  })
})

describe('packs.import', () => {
  it('keeps a ZIP once, then says it was kept already', async () => {
    const sim = start()
    const { path } = await call(sim, 'dialog.choosePack', { origin: 'zip' })
    const first = await ended(sim, (await call(sim, 'packs.import', { path: path ?? '', origin: 'zip' })).operationId)
    expect(first.state).toBe('succeeded')
    expect(first.kind === 'pack-import' && first.result?.alreadyPresent).toBe(false)
    const again = await ended(sim, (await call(sim, 'packs.import', { path: path ?? '', origin: 'zip' })).operationId)
    expect(again.kind === 'pack-import' && again.result?.alreadyPresent).toBe(true)
    const list = await call(sim, 'packs.list', {})
    expect(list.packs[0]?.name).toBe('Soft Light 1.4')
    expect(sim.defects).toEqual([])
  })

  it('refuses a folder without pack.mcmeta with the code of the pack store, and its input', async () => {
    const sim = start()
    const { path } = await call(sim, 'dialog.choosePack', { origin: 'folder' })
    const operation = await ended(
      sim,
      (await call(sim, 'packs.import', { path: path ?? '', origin: 'folder' })).operationId,
    )
    expect(operation.state).toBe('failed')
    expect(operation.error?.message).toContain('pack.mcmeta')
    // The real refusal (core PackImportError, lot A), which errors.json translates; its detail names the input.
    expect(operation.error?.code).toBe('no-pack-mcmeta')
    expect(typeof (await translatedCodes())[operation.error?.code ?? '']).toBe('string')
    expect(operation.error?.detail).toBe(`input: ${path ?? ''}`)
    expect(sim.defects).toEqual([])
  })
})
