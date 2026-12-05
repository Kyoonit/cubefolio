// The simulated engine of the development pages answers the commands of wave U6B as the engine would
// (D-219 to D-227), so that the Mods part of the Environment screen shows every state: no support, the
// list with its checks at each level, an import with refusals, the acceptance of a first launch, the
// classes of the elements and the diagnostics.
import { modSourceId, type ModRecord, type ModRef } from '@mas/contracts'
import {
  IPC_COMMANDS,
  type IpcCommandName,
  type IpcPayload,
  type IpcResult,
  type OperationSnapshot,
} from '@mas/contracts/ipc'
import { afterEach, describe, expect, it } from 'vitest'
import { createSimulatedEngine, type SimulatedEngine } from '../../src/renderer/testing/simulatedEngine.ts'
import {
  COPPER_PIPES,
  FAST_FRAMES,
  modChecksOf,
  modRefOf,
  RUBY_TOOLS,
} from '../../src/renderer/testing/simulatedMods.ts'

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

const refsOf = (view: IpcResult<'environment.get'>): ModRef[] => view.mods.map((mod) => mod.ref)

describe('the mods of the populated world', () => {
  it('gives Crisp 26.2 two accepted mods, sorted by id, drawn as sources, with their element classes', async () => {
    const sim = start()
    const view = await call(sim, 'environment.get', { collectionId: 'crisp-26.2' })
    expect(view.modSupport).toMatchObject({
      supported: true,
      family: 'fabric-26',
      loader: { kind: 'fabric' },
      java: 25,
    })
    expect(view.mods.map((mod) => mod.record?.fabric.id)).toEqual(['fabric-api', 'rubytools'])
    // Only namespaces that hold elements: asset folders and the namespaces of its elements (U6B R).
    expect(view.mods[0]?.namespaces).not.toContain('fabric-resource-loader-v0')
    expect(view.mods[1]?.namespaces).toEqual(['rubytools'])
    expect(view.mods[1]?.elements).toMatchObject({ 'in-files': 4, registered: 1, generated: 1, 'not-renderable': 1 })
    expect(view.modChecks).toEqual({ launchable: true, checks: [] })
    expect(view.availableMods.map((record) => record.fabric.id)).toContain('copperpipes')
    const mods = view.renderedWith?.filter((source) => source.kind === 'mod').map((source) => source.name)
    expect(mods).toEqual(expect.arrayContaining(['Fabric API', 'Ruby Tools']))
    expect(view.renderedWith?.at(-1)?.id).toBe('minecraft')
    expect(sim.defects).toEqual([])
  })

  it('says which versions take no mod: Ornithe before 1.15, a version without agent', async () => {
    const sim = start()
    const legacy = await call(sim, 'environment.get', { collectionId: 'vanilla-1.8.9' })
    expect(legacy.modSupport).toMatchObject({ supported: false, loader: { kind: 'ornithe' } })
    const snapshot = await call(sim, 'environment.get', { collectionId: 'snapshot-preview' })
    expect(snapshot.modSupport.supported).toBe(false)
    expect(sim.defects).toEqual([])
  })
})

describe('environment.modChecks', () => {
  it('gives an error, a warning and a note for Copper Pipes, errors first', async () => {
    const sim = start()
    const view = await call(sim, 'environment.get', { collectionId: 'crisp-26.2' })
    const checks = await call(sim, 'environment.modChecks', {
      collectionId: 'crisp-26.2',
      mods: [...refsOf(view), modRefOf(COPPER_PIPES)],
    })
    expect(checks.launchable).toBe(false)
    expect(checks.checks.map((check) => [check.level, check.code, check.subject])).toEqual([
      ['error', 'not-approved', null],
      ['error', 'missing-dependency', 'gearlib'],
      ['warning', 'missing-recommended', 'rubytools'],
      ['info', 'missing-suggested', 'pipeviewer'],
    ])
    expect(checks.checks[2]).toMatchObject({ expected: '>=3.0.0', found: '2.3.0', effect: 'may-differ' })
    expect(sim.defects).toEqual([])
  })

  it('knows the MixinExtras Fabric Loader 0.20.1 nests, as the core does (BUILTIN_MOD_IDS, U6B review P3-5)', () => {
    // Ruby Tools alone, without its assets (no resource-loader warning) and needing only what is asked.
    const alone = (fabric: Partial<ModRecord['fabric']>): ModRecord => ({
      ...RUBY_TOOLS,
      assetNamespaces: [],
      fabric: { ...RUBY_TOOLS.fabric, depends: { minecraft: ['>=26.1'] }, ...fabric },
    })
    const needs = (depends: Record<string, string[]>): ModRecord => alone({ depends })
    const codes = (record: ModRecord, loader: string): [string, string | null, string | null][] =>
      modChecksOf(
        { supported: true, family: 'fabric-26', loader: { kind: 'fabric', version: loader }, java: 25 },
        '26.2',
        [modRefOf(record)],
        new Map([[record.sha256, record]]),
      ).checks.map((check) => [check.code, check.subject, check.found])
    expect(codes(needs({ mixinextras: ['>=0.5.0'] }), '0.20.1')).toEqual([])
    expect(codes(needs({ com_github_llamalad7_mixinextras: ['>=0.6.0'] }), '0.20.1')).toEqual([
      ['dependency-version', 'com_github_llamalad7_mixinextras', '0.5.5'],
    ])
    // A loader whose nested mods the checks do not know: MixinExtras is missing, as in the core.
    expect(codes(needs({ mixinextras: ['*'] }), '0.17.3')).toEqual([['missing-dependency', 'mixinextras', null]])
    // A mod with the id of a nested mod is not a duplicate of a built-in: Fabric chooses one of them.
    expect(codes(alone({ id: 'mixinextras', depends: {} }), '0.20.1')).toEqual([])
  })

  it('refuses a renderer replacement, and asks for a version that takes mods', async () => {
    const sim = start()
    const frames = await call(sim, 'environment.modChecks', {
      collectionId: 'crisp-26.2',
      mods: [modRefOf(FAST_FRAMES)],
    })
    expect(frames.checks.map((check) => check.code)).toEqual(['not-approved', 'renderer-replaced'])
    expect(frames.checks[1]?.subject).toBe('sodium')
    const legacy = await call(sim, 'environment.modChecks', {
      collectionId: 'vanilla-1.8.9',
      mods: [modRefOf(FAST_FRAMES)],
    })
    expect(legacy.checks.map((check) => check.code)).toEqual(['mods-not-supported'])
    expect(await call(sim, 'environment.modChecks', { collectionId: 'crisp-26.2', mods: [] })).toEqual({
      launchable: true,
      checks: [],
    })
    expect(sim.defects).toEqual([])
  })
})

describe('environment.set with mods', () => {
  it('accepts the mods of the new list, writes them by SHA-256, and says the images are older', async () => {
    const sim = start()
    const view = await call(sim, 'environment.get', { collectionId: 'crisp-26.2' })
    const saved = await call(sim, 'environment.set', {
      collectionId: 'crisp-26.2',
      resourcePacks: view.packs.map((pack) => pack.ref),
      mods: [...refsOf(view), modRefOf(COPPER_PIPES)],
      confirm: true,
    })
    const pipes = saved.mods.find((mod) => mod.record?.fabric.id === 'copperpipes')
    expect(pipes?.record?.approvedAt).not.toBeNull()
    expect(pipes?.elements).toBeNull()
    expect(saved.modChecks.checks.some((check) => check.code === 'not-approved')).toBe(false)
    expect(saved.changedSinceRender).toBe(true)
    const detail = await call(sim, 'collections.get', { id: 'crisp-26.2' })
    const mods = detail.show.collection.profile.mods?.map((ref) => ref.sha256) ?? []
    expect(mods).toEqual([...mods].sort())
    expect(detail.show.history.recent.at(-1)?.summaryParams).toMatchObject({ mods: 3, modsAdded: 1, modsRemoved: 0 })
    // Without mods, collection.json keeps no `mods` (1.1).
    const none = await call(sim, 'environment.set', {
      collectionId: 'crisp-26.2',
      resourcePacks: view.packs.map((pack) => pack.ref),
      mods: [],
      confirm: true,
    })
    expect(none.mods).toEqual([])
    expect((await call(sim, 'collections.get', { id: 'crisp-26.2' })).show.collection.profile.mods).toBeUndefined()
    expect(sim.defects).toEqual([])
  })

  it('refuses mods on a version without Fabric Loader, and a mod no longer kept', async () => {
    const sim = start()
    expect(
      (
        await refused(sim, 'environment.set', {
          collectionId: 'classic-1.6.4',
          resourcePacks: [],
          mods: [modRefOf(COPPER_PIPES)],
          confirm: true,
        })
      ).code,
    ).toBe('mods-not-supported')
    const lost = { sha256: 'f'.repeat(64), name: 'Lost mod' }
    expect(
      (
        await refused(sim, 'environment.set', {
          collectionId: 'icons-26.3',
          resourcePacks: [],
          mods: [lost],
          confirm: true,
        })
      ).code,
    ).toBe('mod-missing')
  })
})

describe('mods.import', () => {
  it('keeps a new jar, finds a jar kept already, and refuses a NeoForge mod with its loader and id', async () => {
    const sim = start()
    const { paths } = await call(sim, 'dialog.chooseMods', {})
    const operation = await ended(sim, (await call(sim, 'mods.import', { paths })).operationId)
    expect(operation.state).toBe('succeeded')
    if (operation.kind !== 'mod-import' || operation.result === null) throw new Error('no result')
    expect(operation.result.imported.map((item) => [item.mod.fabric.id, item.alreadyPresent])).toEqual([
      ['lantern-lights', false],
      ['fabric-api', true],
    ])
    expect(operation.result.imported[0]?.mod.approvedAt).toBeNull()
    expect(operation.result.refused).toMatchObject([
      { code: 'loader-not-supported', loader: 'neoforge', modId: 'backpacks' },
    ])
    const list = await call(sim, 'mods.list', {})
    expect(list.mods[0]?.fabric.id).toBe('lantern-lights')
    expect(sim.pathForFile({ name: 'ruby.jar' })).toBe('D:\\Demo\\Dropped\\ruby.jar')
    expect(sim.pathForFile(null)).toBe('')
    expect(sim.defects).toEqual([])
  })
})

describe('environment.elements and environment.diagnostics', () => {
  it('pages the elements, filters them by namespace and class, and counts before the class filter', async () => {
    const sim = start()
    const ruby = await call(sim, 'environment.elements', {
      collectionId: 'crisp-26.2',
      namespace: 'rubytools',
      origin: null,
      offset: 0,
      limit: 3,
    })
    expect(ruby.total).toBe(8)
    expect(ruby.items).toHaveLength(3)
    expect(ruby.counts).toMatchObject({ 'in-files': 4, environment: 1, registered: 1 })
    const failed = await call(sim, 'environment.elements', {
      collectionId: 'crisp-26.2',
      namespace: 'rubytools',
      origin: 'not-renderable',
      offset: 0,
      limit: 50,
    })
    expect(failed.items).toMatchObject([{ failureCode: 'render_timeout', path: null }])
    expect(failed.counts).toEqual(ruby.counts)
    const all = await call(sim, 'environment.elements', {
      collectionId: 'crisp-26.2',
      namespace: null,
      origin: null,
      offset: 0,
      limit: 500,
    })
    expect(all.items.some((item) => item.namespace === 'minecraft')).toBe(true)
    const drawnBy = all.items.find((item) => item.key === 'blockstate/rubytools:ruby_ore')
    expect(drawnBy?.winner).toBe(modSourceId(drawnBy?.mod ?? ''))
    expect(sim.defects).toEqual([])
  })

  it('gives the text to copy and the logs folder, none before the first launch', async () => {
    const sim = start()
    const crisp = await call(sim, 'environment.diagnostics', { collectionId: 'crisp-26.2' })
    expect(crisp.text).toContain('Ruby Tools 2.3.0 (rubytools)')
    expect(crisp.text).not.toMatch(/C:\\Users/)
    expect(crisp.logFolder).toMatch(/\\logs$/)
    expect((await call(sim, 'environment.diagnostics', { collectionId: 'icons-26.3' })).logFolder).toBeNull()
    expect((await call(sim, 'paths.folder', { target: 'environment-logs', collectionId: 'crisp-26.2' })).path).toBe(
      crisp.logFolder,
    )
    expect(
      (await refused(sim, 'shell.openFolder', { target: 'environment-logs', collectionId: 'icons-26.3' })).code,
    ).toBe('not-found')
    expect(sim.defects).toEqual([])
  })
})
