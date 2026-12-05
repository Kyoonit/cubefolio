// The explorer's filters of wave U7 (D-240) and the source of an element (D-237): the namespace of the
// identifier, the kind of the winning source (`code` without a file; for an index 1.0, `game` unless the
// resource graph names no file), the winning source (the Pack filter), the mod (the namespace's owner,
// D-226, or the mod whose file wins), the version rendered with; their facets over every element, the
// filters not applied; and the filters before the wave unchanged.
import { GAME_SOURCE_ID, modSourceId, packSourceId } from '@mas/contracts'
import type { ExplorerFilters } from '@mas/contracts/ipc'
import { ExplorerFacetsSchema } from '@mas/contracts/ipc'
import { describe, expect, it } from 'vitest'
import { buildSearchIndex, emptyExplorerFacets, idNamespace, type SearchQuery } from '../../src/library/search.ts'
import { historyOf, indexOf, MOD_GEMS, MOD_TOOLS, PACK_LOW, PACK_TOP, SOURCES } from './searchFixture.ts'

const TOP = packSourceId(PACK_TOP)
const LOW = packSourceId(PACK_LOW)
const GEMS = modSourceId(MOD_GEMS)
const TOOLS = modSourceId(MOD_TOOLS)

const query = (filters: ExplorerFilters = {}, text = ''): SearchQuery => ({
  text,
  language: 'en',
  filters,
  group: false,
  sort: 'game',
  offset: 0,
  limit: 1000,
})

/** An index 1.1 with packs and mods: every kind of source and an element drawn by code. */
const modded = indexOf(
  [
    { id: 'minecraft:apple', source: GAME_SOURCE_ID, renderedWith: '1.21.4' },
    { id: 'minecraft:stone', source: TOP, renderedWith: '1.21.3' },
    { id: 'minecraft:dirt', source: LOW, renderedWith: '1.21.3' },
    { id: 'minecraft:pig', source: null, entity: true },
    { id: 'u7_gems:ruby', source: GEMS },
    { id: 'u7_gems:sapphire', source: TOP },
    // A gems element whose file the tools mod wins: both mods name it.
    { id: 'u7_gems:shard', source: TOOLS },
    { id: 'u7_tools:hammer', source: TOOLS, renderedWith: '1.21.2' },
    // A namespace no mod owns, drawn with the game's files.
    { id: 'stray:thing', source: GAME_SOURCE_ID },
  ],
  { sources: SOURCES },
)
const owners = new Map([
  ['u7_gems', MOD_GEMS],
  ['u7_tools', MOD_TOOLS],
])
const search = buildSearchIndex(modded, historyOf(['1.21.4']), { namespaceOwners: owners })
const keysOf = (filters: ExplorerFilters, text = '') => search.search(query(filters, text)).items.map((item) => item.id)

describe('the filters of wave U7 (D-240)', () => {
  it('filters by namespace', () => {
    expect(keysOf({ namespaces: ['u7_gems'] })).toEqual(['u7_gems:ruby', 'u7_gems:sapphire', 'u7_gems:shard'])
    expect(keysOf({ namespaces: ['stray', 'u7_tools'] })).toEqual(['stray:thing', 'u7_tools:hammer'])
  })

  it('filters by the kind of the winning source, `code` for an element drawn by code', () => {
    expect(keysOf({ sourceKinds: ['code'] })).toEqual(['minecraft:pig'])
    expect(keysOf({ sourceKinds: ['resource-pack'] })).toEqual([
      'minecraft:dirt',
      'minecraft:stone',
      'u7_gems:sapphire',
    ])
    expect(keysOf({ sourceKinds: ['mod', 'game'] })).toEqual([
      'minecraft:apple',
      'stray:thing',
      'u7_gems:ruby',
      'u7_gems:shard',
      'u7_tools:hammer',
    ])
  })

  it('filters by the winning source (the Pack filter)', () => {
    expect(keysOf({ sources: [TOP] })).toEqual(['minecraft:stone', 'u7_gems:sapphire'])
    expect(keysOf({ sources: [LOW, GAME_SOURCE_ID] })).toEqual(['minecraft:apple', 'minecraft:dirt', 'stray:thing'])
  })

  it("filters by mod: the namespace's owner or the mod whose file wins", () => {
    expect(keysOf({ mods: [MOD_GEMS] })).toEqual(['u7_gems:ruby', 'u7_gems:sapphire', 'u7_gems:shard'])
    expect(keysOf({ mods: [MOD_TOOLS] })).toEqual(['u7_gems:shard', 'u7_tools:hammer'])
  })

  it('filters by the version rendered with', () => {
    expect(keysOf({ renderedWith: ['1.21.3'] })).toEqual(['minecraft:dirt', 'minecraft:stone'])
  })

  it('combines with the other filters and the text (AND), values of one filter in OR', () => {
    expect(keysOf({ namespaces: ['u7_gems'], sourceKinds: ['resource-pack'] })).toEqual(['u7_gems:sapphire'])
    expect(keysOf({ mods: [MOD_GEMS, MOD_TOOLS], types: ['item'] }, 'shard')).toEqual(['u7_gems:shard'])
    expect(keysOf({ sourceKinds: ['code'], types: ['item'] })).toEqual([])
  })

  it('counts each over every element, the filters not applied, in a stable order', () => {
    const facets = search.search(query({ namespaces: ['stray'] }, 'thing')).facets
    expect(ExplorerFacetsSchema.parse(facets)).toEqual(facets)
    expect(facets.namespaces).toEqual([
      { value: 'minecraft', count: 4 },
      { value: 'stray', count: 1 },
      { value: 'u7_gems', count: 3 },
      { value: 'u7_tools', count: 1 },
    ])
    expect(facets.sourceKinds).toEqual([
      { value: 'game', count: 2 },
      { value: 'resource-pack', count: 3 },
      { value: 'mod', count: 3 },
      { value: 'code', count: 1 },
    ])
    expect(facets.sources).toEqual([
      { value: TOP, count: 2 },
      { value: LOW, count: 1 },
      { value: GEMS, count: 1 },
      { value: TOOLS, count: 2 },
      { value: GAME_SOURCE_ID, count: 2 },
    ])
    expect(facets.mods).toEqual([
      { value: MOD_GEMS, count: 3 },
      { value: MOD_TOOLS, count: 2 },
    ])
    expect(facets.renderedWith).toEqual([
      { value: '1.21.2', count: 1 },
      { value: '1.21.3', count: 2 },
      { value: '1.21.4', count: 6 },
    ])
  })

  it('gives the source of one element (D-237)', () => {
    expect(search.sources).toEqual(SOURCES)
    expect(search.sourceOf('inventory/u7_gems:sapphire')).toEqual({
      namespace: 'u7_gems',
      sourceKind: 'resource-pack',
      source: SOURCES[0],
      owner: MOD_GEMS,
    })
    expect(search.sourceOf('entity/minecraft:pig')).toEqual({
      namespace: 'minecraft',
      sourceKind: 'code',
      source: null,
      owner: null,
    })
    expect(search.sourceOf('inventory/minecraft:nothing')).toBeNull()
  })
})

describe('a source of a kind of a later format (review U7 M-4)', () => {
  const later = { id: 'later-1', kind: 'data-pack', name: 'Later', sha256: 'd'.repeat(64) }
  const index = buildSearchIndex(
    indexOf(
      [
        { id: 'minecraft:apple', source: GAME_SOURCE_ID },
        { id: 'minecraft:melon', source: 'later-1' },
      ],
      { sources: [later, ...SOURCES] },
    ),
    null,
  )

  it('leaves the kind out of the kind facet, never fails, and names the source as read', () => {
    const facets = index.search(query()).facets
    expect(ExplorerFacetsSchema.parse(facets)).toEqual(facets)
    expect(facets.sourceKinds.map((facet) => facet.value)).not.toContain('data-pack')
    expect(facets.sources).toContainEqual({ value: 'later-1', count: 1 })
    expect(index.search(query({ sources: ['later-1'] })).items.map((item) => item.id)).toEqual(['minecraft:melon'])
    expect(index.sourceOf('inventory/minecraft:melon')).toMatchObject({ sourceKind: 'data-pack', source: later })
  })
})

describe('an index 1.0 (the game alone)', () => {
  const vanilla = indexOf([
    { id: 'minecraft:apple' },
    { id: 'minecraft:compass' },
    { id: 'minecraft:pig', entity: true },
  ])

  it('is `game` where the resource graph names files, `code` where it names none; no source', () => {
    const index = buildSearchIndex(vanilla, null, { codeDriven: new Set(['entity/minecraft:pig']) })
    expect(index.sources).toEqual([])
    expect(index.facets.sourceKinds).toEqual([
      { value: 'game', count: 2 },
      { value: 'code', count: 1 },
    ])
    expect(index.facets.sources).toEqual([])
    expect(index.facets.mods).toEqual([])
    expect(index.search(query({ sourceKinds: ['code'] })).items.map((item) => item.id)).toEqual(['minecraft:pig'])
    expect(index.search(query({ sources: [GAME_SOURCE_ID] })).total).toBe(0)
    expect(index.sourceOf('inventory/minecraft:apple')).toEqual({
      namespace: 'minecraft',
      sourceKind: 'game',
      source: null,
      owner: null,
    })
  })

  it('is `game` throughout when no graph was read', () => {
    expect(buildSearchIndex(vanilla, null).facets.sourceKinds).toEqual([{ value: 'game', count: 3 }])
  })
})

describe('what was there before the wave', () => {
  it('keeps the results and facets of the filters before the wave', () => {
    // The same index searched with and without what the engine now passes: identical answers.
    const plain = buildSearchIndex(modded, historyOf(['1.21.4']))
    const filters: ExplorerFilters[] = [
      {},
      { types: ['entity'] },
      { statuses: ['active'], addedIn: ['1.21.4'] },
      { lastUpdate: ['new'] },
      { variants: 'without' },
    ]
    for (const filter of filters) {
      for (const text of ['', 'stone', 'u7_gems:', 'rubby']) {
        const a = plain.search(query(filter, text))
        const b = search.search(query(filter, text))
        expect(b.items).toEqual(a.items)
        expect(b.corrected).toEqual(a.corrected)
      }
    }
    const { namespaces: _n, sourceKinds: _k, sources: _s, mods: _m, renderedWith: _r, ...before } = search.facets
    const {
      namespaces: _n2,
      sourceKinds: _k2,
      sources: _s2,
      mods: _m2,
      renderedWith: _r2,
      ...plainBefore
    } = plain.facets
    expect(before).toEqual(plainBefore)
  })

  it('gives empty facets of the wave to a collection without index', () => {
    expect(ExplorerFacetsSchema.parse(emptyExplorerFacets())).toEqual(emptyExplorerFacets())
  })

  it('reads the namespace of an identifier', () => {
    expect(idNamespace('u7_gems:ruby')).toBe('u7_gems')
    expect(idNamespace('minecraft:stone')).toBe('minecraft')
  })
})
