// The window side of D-243 (deleting a collection): when the action is offered and why not, the lines
// of its confirmation dialog, the notice once it is done, and the simulated engine that plays it on the
// development pages (a frozen collection deleted, a refusal of Windows, confirm required).
import {
  IPC_COMMANDS,
  type CollectionDetail,
  type IpcCommandName,
  type IpcPayload,
  type IpcResult,
  type OperationSnapshot,
} from '@mas/contracts/ipc'
import { readFileSync } from 'node:fs'
import i18next from 'i18next'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { unavailableReason, visibleActions } from '../../src/renderer/screens/collections/availability.ts'
import { deletionLines } from '../../src/renderer/screens/collections/deleteLogic.ts'
import { describeNotification } from '../../src/renderer/shell/notifications.ts'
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

const locale = (name: string): Record<string, unknown> =>
  JSON.parse(
    readFileSync(new URL(`../../src/renderer/i18n/locales/en/${name}.json`, import.meta.url), 'utf8'),
  ) as Record<string, unknown>

const i18n = i18next.createInstance()
beforeAll(async () => {
  await i18n.init({
    lng: 'en',
    resources: { en: { collections: locale('collections'), shell: locale('shell') } },
    interpolation: { escapeValue: false },
  })
})

const running = { id: 'op-1', kind: 'generate', collectionId: 'a' } as unknown as OperationSnapshot

describe('the delete action', () => {
  it('is shown and offered for a frozen collection, and says an operation that runs', async () => {
    const sim = start()
    const frozen = await call(sim, 'collections.get', { id: 'vanilla-1.8.9' })
    expect(frozen.show.collection.frozen).toBe(true)
    expect(visibleActions(frozen)).toContain('delete')
    const context = { running: null, licensed: true, supported: true }
    expect(unavailableReason('delete', frozen, context)).toBeNull()
    expect(unavailableReason('delete', frozen, { ...context, running })).toEqual({
      kind: 'key',
      key: 'running',
      values: {},
    })
    const cut: CollectionDetail = {
      ...frozen,
      show: { ...frozen.show, transactionOpen: true },
      unavailable: { delete: 'a transaction was cut' },
    }
    expect(unavailableReason('delete', cut, context)).toMatchObject({ kind: 'key', key: 'recovering' })
  })

  it('lists what goes to the Recycle Bin and what stays, a historical collection named as such', async () => {
    const sim = start()
    const frozen = await call(sim, 'collections.get', { id: 'vanilla-1.8.9' })
    const t = i18n.getFixedT('en', 'collections')
    const lines = deletionLines(t, {
      name: frozen.show.collection.name,
      kind: frozen.show.collection.kind,
      frozen: true,
      version: frozen.show.collection.minecraftVersion,
      folder: frozen.show.dir,
      elements: frozen.counts?.total ?? null,
    })
    expect(lines.title).toBe('Delete the collection "Vanilla 1.8.9"?')
    expect(lines.affects.join('\n')).toContain('Recycle Bin')
    expect(lines.affects.join('\n')).toContain(frozen.show.dir)
    expect(lines.affects.join('\n')).toContain('historical collection')
    expect(lines.untouched.join('\n')).toContain('Exports already written')
    expect(lines.untouched.join('\n')).toContain('does not list it again')
    for (const line of [lines.title, lines.description, ...lines.affects, ...lines.untouched]) {
      expect(line).not.toMatch(/\{\{|collections:/)
    }
  })

  it('ends with a notice that names the collection and the Recycle Bin', () => {
    const view = describeNotification(
      i18n,
      {
        id: 'n1',
        at: '2026-12-06T10:00:00Z',
        tone: 'success',
        content: { type: 'collection-deleted', name: 'Vanilla 1.8.9', folder: 'recycle-bin' },
      },
      () => null,
    )
    expect(view.title).toBe('Vanilla 1.8.9 deleted')
    expect(view.message).toContain('Recycle Bin')
    expect(view.action).toEqual({ kind: 'open', route: { screen: 'collections' } })
  })
})

describe('the simulated engine', () => {
  it('deletes a frozen collection: gone from the list, its detail not found', async () => {
    const sim = start()
    const deleted = await call(sim, 'collections.delete', { id: 'vanilla-1.8.9', confirm: true })
    expect(deleted).toMatchObject({ deleted: true, folder: 'recycle-bin', collection: { id: 'vanilla-1.8.9' } })
    const list = await call(sim, 'collections.list', {})
    expect(list.listing.collections.map((item) => item.id)).not.toContain('vanilla-1.8.9')
    expect((await refused(sim, 'collections.get', { id: 'vanilla-1.8.9' })).code).toBe('not-found')
  })

  it('refuses without confirm, and plays a refusal of Windows with nothing changed', async () => {
    const sim = start()
    expect((await refused(sim, 'collections.delete', { id: 'icons-26.3' } as never)).code).toMatch(
      /invalid-request|not-confirmed/,
    )
    const error = await refused(sim, 'collections.delete', { id: 'snapshot-preview', confirm: true })
    expect(error.code).toBe('not-recycled')
    const list = await call(sim, 'collections.list', {})
    expect(list.listing.collections.map((item) => item.id)).toContain('snapshot-preview')
  })
})
