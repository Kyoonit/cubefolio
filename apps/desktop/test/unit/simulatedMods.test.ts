// The simulated engine of the development pages answers the commands of wave U6B as the engine would
// (D-219 to D-227), so that the Mods part of the Environment screen shows every state: no support, the
// list with its checks at each level, an import with refusals, the acceptance of a first launch, the
// classes of the elements and the diagnostics.
import { type FabricModRecord, modIdOf, modSourceId, type ModRef } from '@mas/contracts'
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
  COPPER_GOLEMS,
  COPPER_PIPES,
  FAST_FRAMES,
  GLOW_LIB,
  loaderOffersOf,
  modChecksOf,
  modRefOf,
  neoforgeFamilyOf,
  QUARREL_TWEAKS,
  rangeContains,
  RUBY_TOOLS,
  XENON_DEMO,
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
    expect(view.mods.map((mod) => (mod.record === null ? null : modIdOf(mod.record)))).toEqual([
      'fabric-api',
      'rubytools',
    ])
    // Only namespaces that hold elements: asset folders and the namespaces of its elements (U6B R).
    expect(view.mods[0]?.namespaces).not.toContain('fabric-resource-loader-v0')
    expect(view.mods[1]?.namespaces).toEqual(['rubytools'])
    expect(view.mods[1]?.elements).toMatchObject({ 'in-files': 4, registered: 1, generated: 1, 'not-renderable': 1 })
    expect(view.modChecks).toEqual({ launchable: true, checks: [] })
    expect(view.availableMods.map(modIdOf)).toContain('copperpipes')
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
    const alone = (fabric: Partial<FabricModRecord['fabric']>): FabricModRecord => ({
      ...RUBY_TOOLS,
      assetNamespaces: [],
      fabric: { ...RUBY_TOOLS.fabric, depends: { minecraft: ['>=26.1'] }, ...fabric },
    })
    const needs = (depends: Record<string, string[]>): FabricModRecord => alone({ depends })
    const codes = (record: FabricModRecord, loader: string): [string, string | null, string | null][] =>
      modChecksOf(
        {
          supported: true,
          family: 'fabric-26',
          loader: { kind: 'fabric', version: loader },
          java: 25,
          modLoader: 'fabric',
          loaders: [{ kind: 'fabric', family: 'fabric-26', version: loader }],
        },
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
    const pipes = saved.mods.find((mod) => mod.record !== null && modIdOf(mod.record) === 'copperpipes')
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
  it('keeps a new Fabric jar and a new NeoForge jar, finds a jar kept already, refuses Forge and two loaders', async () => {
    const sim = start()
    const { paths } = await call(sim, 'dialog.chooseMods', {})
    const operation = await ended(sim, (await call(sim, 'mods.import', { paths })).operationId)
    expect(operation.state).toBe('succeeded')
    if (operation.kind !== 'mod-import' || operation.result === null) throw new Error('no result')
    expect(operation.result.imported.map((item) => [modIdOf(item.mod), item.mod.loader, item.alreadyPresent])).toEqual([
      ['lantern-lights', 'fabric', false],
      ['backpacks', 'neoforge', false],
      ['fabric-api', 'fabric', true],
    ])
    expect(operation.result.imported[0]?.mod.approvedAt).toBeNull()
    // D-230: a NeoForge record is mas.mod 1.1, a Fabric record stays 1.0.
    expect(operation.result.imported.map((item) => item.mod.formatVersion)).toEqual(['1.0', '1.1', '1.0'])
    expect(operation.result.refused).toMatchObject([
      { code: 'loader-not-supported', loader: 'forge', modId: 'ironchests' },
      { code: 'several-loaders', modId: 'waystones' },
    ])
    const list = await call(sim, 'mods.list', {})
    expect(modIdOf(list.mods[0]!)).toBe('lantern-lights')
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
    expect(crisp.text).toContain('Ruby Tools 2.3.0 (rubytools, fabric)')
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

describe('NeoForge mods in the simulated engine (wave U6C, D-228 to D-231)', () => {
  it('offers NeoForge on the versions of D-228 that have usable agents, in their families', () => {
    expect(loaderOffersOf('1.21.11')).toEqual([
      { kind: 'fabric', family: 'fabric-1.21.5-1.21.11', version: '0.17.3' },
      { kind: 'neoforge', family: 'neoforge-1.21.5-1.21.11', version: '21.11.48' },
    ])
    expect(loaderOffersOf('26.2').map((offer) => [offer.kind, offer.version])).toEqual([
      ['fabric', '0.17.3'],
      ['neoforge', '26.2.0.95'],
    ])
    expect(loaderOffersOf('1.16.5').map((offer) => offer.kind)).toEqual(['fabric'])
    // 1.21.10 has a NeoForge release, but no usable agent in the simulated catalog.
    expect(loaderOffersOf('1.21.10')).toEqual([])
    expect(['1.20.6', '1.21', '1.21.1', '1.21.3', '1.21.4', '1.21.5', '26.3'].map(neoforgeFamilyOf)).toEqual([
      'neoforge-1.20.5-1.21.1',
      'neoforge-1.20.5-1.21.1',
      'neoforge-1.20.5-1.21.1',
      'neoforge-1.21.2-1.21.4',
      'neoforge-1.21.2-1.21.4',
      'neoforge-1.21.5-1.21.11',
      'neoforge-26',
    ])
  })

  it('reads Maven version ranges as maven-artifact does for the cases of the demonstration', () => {
    expect(rangeContains('[1.21.1,1.22)', '1.21.11')).toBe(true)
    expect(rangeContains('[1.21.1,1.22)', '1.22')).toBe(false)
    expect(rangeContains('(,1.0]', '1.0')).toBe(true)
    expect(rangeContains('(1.0,)', '1.0')).toBe(false)
    expect(rangeContains('[1.0]', '1.0')).toBe(true)
    expect(rangeContains('[1,2),[3,4)', '3.5')).toBe(true)
    // A bare version is a recommendation: any version matches.
    expect(rangeContains('2.0', '1.0')).toBe(true)
    // '' has no restriction and matches none; a blank one (FML's default) matches any (contract, review U6C).
    expect(rangeContains('', '9')).toBe(false)
    expect(rangeContains(' ', '9')).toBe(true)
  })

  it('gives a NeoForge collection of 1.21.11, its loader, its mods and no problem', async () => {
    const sim = start()
    const view = await call(sim, 'environment.get', { collectionId: 'golems-1.21.11' })
    expect(view.modSupport).toMatchObject({
      supported: true,
      modLoader: 'neoforge',
      family: 'neoforge-1.21.5-1.21.11',
      loader: { kind: 'neoforge', version: '21.11.48' },
    })
    expect(view.modSupport.loaders.map((offer) => offer.kind)).toEqual(['fabric', 'neoforge'])
    expect(view.mods.map((mod) => (mod.record === null ? null : modIdOf(mod.record)))).toEqual([
      'coppergolems',
      'glowlib',
    ])
    expect(view.modChecks).toEqual({ launchable: true, checks: [] })
    const detail = await call(sim, 'collections.get', { id: 'golems-1.21.11' })
    expect(detail.show.collection.profile.modLoader).toBe('neoforge')
    const diagnostics = await call(sim, 'environment.diagnostics', { collectionId: 'golems-1.21.11' })
    expect(diagnostics.text).toContain('Copper Golems 2.0.1 (coppergolems, neoforge)')
    expect(diagnostics.text).toContain('glowlib [3.0,4.0) required BOTH')
    expect(sim.defects).toEqual([])
  })

  it('checks NeoForge mods with NeoForge rules: loader versions, incompatible, discouraged, cycle', async () => {
    const sim = start()
    const view = await call(sim, 'environment.get', { collectionId: 'golems-1.21.11' })
    const checks = await call(sim, 'environment.modChecks', {
      collectionId: 'golems-1.21.11',
      mods: [...refsOf(view), modRefOf(QUARREL_TWEAKS)],
    })
    expect(checks.checks.map((check) => [check.level, check.code, check.subject])).toEqual([
      ['error', 'not-approved', null],
      ['error', 'loader-version', 'javafml'],
      ['error', 'loader-version', 'neoforge'],
      ['error', 'incompatible', 'golemcore'],
      ['error', 'dependency-cycle', null],
      ['warning', 'discouraged', 'coppergolems'],
    ])
    expect(checks.checks[2]).toMatchObject({ expected: '[26.2,)', found: '21.11.48' })
    expect(checks.checks[4]?.found).toBe('coppergolems → quarreltweaks → glowlib → coppergolems')
    // A renderer replacement through its own id (D-232).
    const xenon = await call(sim, 'environment.modChecks', {
      collectionId: 'golems-1.21.11',
      mods: [modRefOf(XENON_DEMO)],
    })
    expect(xenon.checks.map((check) => [check.code, check.subject])).toEqual([
      ['not-approved', null],
      ['renderer-replaced', 'xenon'],
    ])
    expect(sim.defects).toEqual([])
  })

  it('says wrong-loader for a mod of the other loader, and refuses to save mods of both loaders', async () => {
    const sim = start()
    const crisp = await call(sim, 'environment.get', { collectionId: 'crisp-26.2' })
    const mixed = [...refsOf(crisp), modRefOf(GLOW_LIB)]
    const checks = await call(sim, 'environment.modChecks', { collectionId: 'crisp-26.2', mods: mixed })
    expect(checks.checks.map((check) => [check.code, check.subject, check.expected])).toEqual([
      ['wrong-loader', 'neoforge', 'fabric'],
    ])
    const refusal = await refused(sim, 'environment.set', {
      collectionId: 'crisp-26.2',
      resourcePacks: crisp.packs.map((pack) => pack.ref),
      mods: mixed,
      confirm: true,
    })
    expect(refusal.code).toBe('wrong-loader')
    expect(sim.defects).toEqual([])
  })

  it('writes modLoader neoforge only with NeoForge mods, and takes it away with them', async () => {
    const sim = start()
    const saved = await call(sim, 'environment.set', {
      collectionId: 'icons-26.3',
      resourcePacks: [],
      mods: [modRefOf(GLOW_LIB), modRefOf(COPPER_GOLEMS)],
      confirm: true,
    })
    expect(saved.modSupport).toMatchObject({ modLoader: 'neoforge', loader: { version: '26.3.0.119' } })
    expect((await call(sim, 'collections.get', { id: 'icons-26.3' })).show.collection.profile.modLoader).toBe(
      'neoforge',
    )
    const emptied = await call(sim, 'environment.set', {
      collectionId: 'icons-26.3',
      resourcePacks: [],
      mods: [],
      confirm: true,
    })
    expect(emptied.modSupport.modLoader).toBe('fabric')
    const profile = (await call(sim, 'collections.get', { id: 'icons-26.3' })).show.collection.profile
    expect([profile.mods, profile.modLoader]).toEqual([undefined, undefined])
    // Fabric mods never write it.
    await call(sim, 'environment.set', {
      collectionId: 'icons-26.3',
      resourcePacks: [],
      mods: [modRefOf(RUBY_TOOLS)],
      confirm: true,
    })
    expect((await call(sim, 'collections.get', { id: 'icons-26.3' })).show.collection.profile.modLoader).toBeUndefined()
    expect(sim.defects).toEqual([])
  })
})
