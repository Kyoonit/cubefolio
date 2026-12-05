// Wave U7 (D-237, D-239, D-240) in the window: the provenance filters of the explorer (offered only when
// they can narrow, names of packs and mods in the choices and chips), the Provenance block of the sheet,
// the environment changes under a rendering line of a collection's history, and the simulated engine
// that serves them on the development pages (Crisp 26.2: two packs, two mods).
import { type HistoryEntry } from '@mas/contracts'
import {
  IPC_COMMANDS,
  type ExplorerFacets,
  type ExplorerProvenance,
  type IpcCommandName,
  type IpcPayload,
  type IpcResult,
} from '@mas/contracts/ipc'
import { type TFunction } from 'i18next'
import { afterEach, describe, expect, it } from 'vitest'
import { environmentChangesFor } from '../../src/renderer/screens/collections/historyText.ts'
import {
  chipViews,
  facetChoices,
  filterNamesOf,
  packIdsOf,
  provenanceFilterOffered,
  provenanceRows,
} from '../../src/renderer/screens/explorer/explorerLogic.ts'
import { createSimulatedEngine, type SimulatedEngine } from '../../src/renderer/testing/simulatedEngine.ts'
import { emptyExplorerFacets } from '../../src/renderer/testing/simulatedSearch.ts'
import { environmentChangesOf } from '../../src/renderer/testing/simulatedWorld.ts'

/** Keys and values as text: what the window would ask the translation files. */
const t = ((key: string, values?: Record<string, unknown>) =>
  values === undefined ? key : `${key}${JSON.stringify(values)}`) as unknown as TFunction

const PACK = `pack-${'a'.repeat(12)}`
const MOD_SHA = 'b'.repeat(64)

function facets(patch: Partial<ExplorerFacets>): ExplorerFacets {
  return { ...emptyExplorerFacets(), total: 100, ...patch }
}

describe('provenance filters (D-240)', () => {
  it('offers a filter only when it can narrow, and always while a value is chosen', () => {
    const packs = new Set([PACK])
    const vanilla = facets({ namespaces: [{ value: 'minecraft', count: 100 }] })
    expect(provenanceFilterOffered(vanilla, 'namespaces', [], packs)).toBe(false)
    expect(provenanceFilterOffered(vanilla, 'namespaces', ['minecraft'], packs)).toBe(true)
    const modded = facets({
      namespaces: [
        { value: 'minecraft', count: 90 },
        { value: 'rubytools', count: 10 },
      ],
    })
    expect(provenanceFilterOffered(modded, 'namespaces', [], packs)).toBe(true)
    // One mod that only some elements belong to narrows; none offers nothing.
    expect(provenanceFilterOffered(facets({ mods: [{ value: MOD_SHA, count: 7 }] }), 'mods', [], packs)).toBe(true)
    expect(provenanceFilterOffered(facets({}), 'mods', [], packs)).toBe(false)
  })

  it('takes the resource packs among the sources for the Pack filter', () => {
    const sources = facets({
      sources: [
        { value: PACK, count: 12 },
        { value: 'minecraft', count: 80 },
        { value: 'mod-bbbbbbbbbbbb', count: 8 },
      ],
    })
    const packIds = packIdsOf([
      { id: PACK, kind: 'resource-pack' },
      { id: 'mod-bbbbbbbbbbbb', kind: 'mod' },
      { id: 'minecraft', kind: 'game' },
    ])
    expect(facetChoices(sources, 'sources', [], packIds).map((choice) => choice.value)).toEqual([PACK])
    expect(provenanceFilterOffered(sources, 'sources', [], packIds)).toBe(true)
    expect(provenanceFilterOffered(sources, 'sources', [], new Set())).toBe(false)
  })

  it('names packs and mods in the chips, and translates the source kinds', () => {
    const names = filterNamesOf([{ id: PACK, name: 'Crisp Edges 32x' }], [{ sha256: MOD_SHA, name: 'Ruby Tools' }])
    const chips = chipViews(
      t,
      'en',
      [
        { name: 'sources', value: PACK },
        { name: 'mods', value: MOD_SHA },
        { name: 'sourceKinds', value: 'code' },
        { name: 'namespaces', value: 'rubytools' },
      ],
      names,
    )
    expect(chips.map((chip) => chip.value)).toEqual([
      'Crisp Edges 32x',
      'Ruby Tools',
      'explorer:values.sourceKinds.code',
      'rubytools',
    ])
    expect(chips.map((chip) => chip.label)).toEqual([
      'explorer:filters.names.sources',
      'explorer:filters.names.mods',
      'explorer:filters.names.sourceKinds',
      'explorer:filters.names.namespaces',
    ])
  })
})

describe('Provenance block of the sheet (D-237)', () => {
  const base: ExplorerProvenance = {
    namespace: 'minecraft',
    sourceKind: 'code',
    source: null,
    mod: null,
    pack: null,
    origin: null,
    originReason: null,
    imageDate: null,
  }

  it('says "drawn by code", the game namespace, an unknown class and date', () => {
    const rows = provenanceRows(t, 'en', base)
    expect(rows.map((row) => row.id)).toEqual(['namespace', 'source', 'mod', 'origin', 'imageDate'])
    expect(rows.find((row) => row.id === 'source')?.value).toBe('explorer:sheet.provenance.drawnByCode')
    expect(rows.find((row) => row.id === 'mod')?.value).toBe('explorer:sheet.provenance.gameNamespace')
    expect(rows.find((row) => row.id === 'origin')?.value).toBe('explorer:sheet.provenance.noOrigin')
  })

  it('names the overriding pack, the owning mod, the class and the reason', () => {
    const rows = provenanceRows(t, 'en', {
      ...base,
      namespace: 'rubytools',
      sourceKind: 'resource-pack',
      source: { id: PACK, kind: 'resource-pack', name: 'Crisp Edges 32x', sha256: 'a'.repeat(64) },
      mod: { sha256: MOD_SHA, name: 'Ruby Tools', modId: 'rubytools' },
      pack: { sha256: 'a'.repeat(64), name: 'Crisp Edges 32x' },
      origin: 'environment',
      originReason: 'Its image uses a file a resource pack of the environment holds.',
      imageDate: '2026-11-21T10:40:00Z',
    })
    expect(rows.map((row) => row.id)).toEqual(['namespace', 'source', 'mod', 'pack', 'origin', 'reason', 'imageDate'])
    expect(rows.find((row) => row.id === 'pack')?.value).toBe('Crisp Edges 32x')
    expect(rows.find((row) => row.id === 'source')?.value).toContain('Crisp Edges 32x')
    expect(rows.find((row) => row.id === 'mod')?.value).toContain('rubytools')
    expect(rows.find((row) => row.id === 'origin')?.value).toContain('explorer:origins.environment.label')
  })
})

describe('environment changes in the history (D-239)', () => {
  const line = (at: string, operation: HistoryEntry['operation'], code?: string): HistoryEntry => ({
    at,
    operation,
    revision: 0,
    minecraftVersion: '26.2',
    report: null,
    summary: `${operation} line`,
    ...(code === undefined ? {} : { summaryCode: code }),
  })

  const history = [
    line('2026-11-21T10:00:00Z', 'create'),
    line('2026-11-21T10:05:00Z', 'environment', 'environment'),
    line('2026-11-21T10:06:00Z', 'environment', 'environment'),
    line('2026-11-21T10:30:00Z', 'generation', 'generation'),
    line('2026-11-21T10:40:00Z', 'integration', 'integration'),
    line('2026-11-22T10:30:00Z', 'preview', 'preview'),
    line('2026-11-23T08:00:00Z', 'environment', 'environment'),
  ]

  it('gives, for each rendering line, the environment lines since the previous one', () => {
    const changes = environmentChangesOf(history, 10)
    expect(changes).toHaveLength(1)
    expect(changes[0]?.at).toBe('2026-11-21T10:30:00Z')
    expect(changes[0]?.changes.map((change) => change.at)).toEqual(['2026-11-21T10:05:00Z', '2026-11-21T10:06:00Z'])
    // The generation is out of the recent lines: its changes are not given.
    expect(environmentChangesOf(history, 3)).toEqual([])
  })

  it('shows them under the rendering line only', () => {
    const changes = environmentChangesOf(history, 10)
    expect(environmentChangesFor(changes, history[3] as HistoryEntry)).toHaveLength(2)
    expect(environmentChangesFor(changes, history[4] as HistoryEntry)).toEqual([])
    expect(environmentChangesFor(changes, history[5] as HistoryEntry)).toEqual([])
  })
})

describe('simulated engine (Crisp 26.2)', () => {
  let engine: SimulatedEngine | null = null
  afterEach(() => {
    engine?.dispose()
    engine = null
  })

  async function call<C extends IpcCommandName>(command: C, payload: IpcPayload<C>) {
    engine ??= createSimulatedEngine({ scenario: 'populated', stepMs: 1 })
    const envelope = await engine.invoke(command, payload)
    if (!envelope.ok) throw new Error(`${command}: ${envelope.error.code} ${envelope.error.message}`)
    return IPC_COMMANDS[command].result.parse(envelope.result) as IpcResult<C>
  }

  const search = (filters: IpcPayload<'explorer.search'>['filters']) =>
    call('explorer.search', {
      collectionId: 'crisp-26.2',
      text: '',
      language: 'en',
      filters,
      group: false,
      sort: 'game',
      offset: 0,
      limit: 1000,
    })

  it('counts namespaces, kinds of source, packs and mods, and names them', async () => {
    const result = await search({})
    const values = (facet: { value: string }[]) => facet.map((item) => item.value)
    expect(values(result.facets.namespaces)).toEqual(['minecraft', 'rubytools'])
    expect(values(result.facets.sourceKinds)).toEqual(expect.arrayContaining(['game', 'resource-pack', 'mod', 'code']))
    expect(result.sources.map((source) => source.kind)).toEqual([
      'resource-pack',
      'resource-pack',
      'mod',
      'mod',
      'game',
    ])
    expect(result.mods.map((mod) => mod.name)).toEqual(['Fabric API', 'Ruby Tools'])
    expect(result.facets.renderedWith).toEqual([{ value: '26.2', count: result.facets.total }])
  })

  it('narrows by namespace, source kind, pack and mod', async () => {
    const all = await search({})
    const ruby = await search({ namespaces: ['rubytools'] })
    expect(ruby.total).toBe(all.facets.namespaces.find((item) => item.value === 'rubytools')?.count)
    expect(ruby.items.every((item) => item.id.startsWith('rubytools:'))).toBe(true)
    const code = await search({ sourceKinds: ['code'] })
    expect(code.total).toBe(all.facets.sourceKinds.find((item) => item.value === 'code')?.count)
    const pack = all.sources.find((source) => source.kind === 'resource-pack' && /Crisp/.test(source.name))
    const packed = await search({ sources: [pack?.id ?? ''] })
    expect(packed.total).toBeGreaterThan(0)
    const rubyMod = all.mods.find((mod) => mod.name === 'Ruby Tools')
    const byMod = await search({ mods: [rubyMod?.sha256 ?? ''] })
    expect(byMod.total).toBe(ruby.total)
    // AND between filters.
    const both = await search({ namespaces: ['rubytools'], sourceKinds: ['code'] })
    expect(both.items.every((item) => item.id.startsWith('rubytools:'))).toBe(true)
    expect(both.total).toBeLessThan(ruby.total)
  })

  it('gives the provenance of an element in its sheet', async () => {
    const packed = (await search({ sourceKinds: ['resource-pack'] })).items[0]
    expect(packed).toBeDefined()
    const asset = await call('explorer.asset', { collectionId: 'crisp-26.2', key: packed?.key ?? '', language: 'en' })
    expect(asset.provenance.sourceKind).toBe('resource-pack')
    expect(asset.provenance.pack).not.toBeNull()
    expect(asset.provenance.origin).toBe('environment')
    expect(asset.provenance.imageDate).toBe('2026-11-21T10:40:00Z')
    const ruby = await call('explorer.asset', {
      collectionId: 'crisp-26.2',
      key: 'inventory/rubytools:ruby',
      language: 'en',
    })
    expect(ruby.provenance.mod?.modId).toBe('rubytools')
    expect(ruby.provenance.sourceKind).toBe('mod')
  })

  it('gives the environment changes under the first generation', async () => {
    const detail = await call('collections.get', { id: 'crisp-26.2' })
    const changes = detail.show.history.environmentChanges
    expect(changes).toHaveLength(1)
    expect(changes[0]?.changes).toHaveLength(2)
  })

  it('a collection of the game alone names no source and no mod', async () => {
    const result = await call('explorer.search', {
      collectionId: 'vanilla-1.8.9',
      text: '',
      language: 'en',
      filters: {},
      group: false,
      sort: 'game',
      offset: 0,
      limit: 1,
    })
    expect(result.sources).toEqual([])
    expect(result.mods).toEqual([])
    expect(result.facets.sources).toEqual([])
    expect(result.facets.namespaces.map((item) => item.value)).toEqual(['minecraft'])
  })
})
