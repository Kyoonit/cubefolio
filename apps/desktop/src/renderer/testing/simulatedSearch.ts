// The Explorer of the simulated engine: search, filters, facets and pages over the synthetic index
// of a collection, with the rules of packages/core/src/library/search.ts (the window may not
// import @mas/core, so they are written again here, on the same data): names in English (D-134),
// identifiers, one typo per word, filters in AND and their values in OR, groups of
// variants, three sorts. Each index is prepared once, then a search only filters and cuts a page.
import {
  ASSET_CATEGORIES,
  ASSET_STATUSES,
  ASSET_TYPES,
  ENTITY_GROUPS,
  RENDER_TYPES,
  type AssetRecord,
} from '@mas/contracts'
import {
  EXPLORER_SOURCE_KINDS,
  LAST_UPDATE_MARKS,
  NAME_LANGUAGES,
  type AcrossVersions,
  type ExplorerAsset,
  type ExplorerFacets,
  type ExplorerFilters,
  type ExplorerItem,
  type ExplorerProvenance,
  type ExplorerSearch,
  type IpcPayload,
  type LastUpdateMark,
  type NameLanguage,
} from '@mas/contracts/ipc'
import { naturalSpecs } from './simulatedCatalog.ts'
import { fingerprintOf, type SimIndex } from './simulatedIndex.ts'
import { explorerViewOf, type ExplorerView, type SimProvenance } from './simulatedProvenance.ts'
import {
  addedDatesOf,
  catalogEntryOf,
  collectionDir,
  indexOf,
  join,
  under,
  type SimCollection,
  type SimLibrary,
} from './simulatedWorld.ts'

export const MIN_TYPO_WORD_LENGTH = 4

/** The name shown: English, the only language of the window (D-134). */
export function nameIn(record: Pick<AssetRecord, 'name'>): string {
  return record.name
}

/** The key without its `#variant`: shared by the variants of one element (the camera is kept). */
export function assetGroupOf(record: Pick<AssetRecord, 'render' | 'id' | 'entity'>): string {
  const camera = record.entity?.camera ?? 'default'
  return `${record.render}/${record.id}${camera === 'default' ? '' : `@${camera}`}`
}

const MARKS = /\p{M}+/gu
const LIGATURES: Readonly<Record<string, string>> = { œ: 'oe', æ: 'ae', ß: 'ss' }
const SEPARATORS = /[^\p{L}\p{N}]+/u

export function foldText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(MARKS, '')
    .replace(/[œæß]/g, (character) => LIGATURES[character] ?? character)
}

export function searchWords(text: string): string[] {
  return foldText(text)
    .split(SEPARATORS)
    .filter((word) => word.length > 0)
}

/** One letter added, removed, replaced, or two neighbours swapped (Damerau, one edit). */
export function withinOneEdit(a: string, b: string): boolean {
  if (a === b) return true
  const la = a.length
  const lb = b.length
  if (Math.abs(la - lb) > 1) return false
  let i = 0
  while (i < la && i < lb && a[i] === b[i]) i++
  if (la === lb) {
    if (a.slice(i + 1) === b.slice(i + 1)) return true
    return i + 1 < la && a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2)
  }
  return la > lb ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1)
}

export function compareVersionNames(a: string, b: string): number {
  const pa = a.split(/[^A-Za-z0-9]+/)
  const pb = b.split(/[^A-Za-z0-9]+/)
  for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
    const sa = pa[i] ?? ''
    const sb = pb[i] ?? ''
    if (sa === sb) continue
    if (/^\d+$/.test(sa) && /^\d+$/.test(sb)) return Number(sa) - Number(sb)
    return sa < sb ? -1 : 1
  }
  return pa.length - pb.length
}

export function emptyExplorerFacets(): ExplorerFacets {
  return {
    total: 0,
    types: [],
    renders: [],
    categories: [],
    tabs: [],
    addedIn: [],
    statuses: [],
    entityGroups: [],
    lastUpdate: [],
    variants: { with: 0, without: 0 },
    addedDates: null,
    namespaces: [],
    sourceKinds: [],
    sources: [],
    mods: [],
    renderedWith: [],
  }
}

interface Dictionary {
  /** Every word, framed by line feeds: `text.includes(w)` tells that some word contains `w`. */
  readonly text: string
  readonly counts: ReadonlyMap<string, number>
  readonly byLength: ReadonlyMap<number, readonly string[]>
}

function dictionaryOf(haystacks: readonly string[]): Dictionary {
  const counts = new Map<string, number>()
  for (const haystack of haystacks) {
    for (const word of new Set(haystack.split(' '))) if (word !== '') counts.set(word, (counts.get(word) ?? 0) + 1)
  }
  const byLength = new Map<number, string[]>()
  for (const word of counts.keys()) {
    const list = byLength.get(word.length)
    if (list === undefined) byLength.set(word.length, [word])
    else list.push(word)
  }
  return { text: `\n${[...counts.keys()].join('\n')}\n`, counts, byLength }
}

function corrections(dictionary: Dictionary, typed: string): string[] {
  const found: string[] = []
  for (let length = typed.length - 1; length <= typed.length + 1; length++) {
    for (const word of dictionary.byLength.get(length) ?? []) if (withinOneEdit(typed, word)) found.push(word)
  }
  return found.sort(
    (a, b) => (dictionary.counts.get(b) ?? 0) - (dictionary.counts.get(a) ?? 0) || (a < b ? -1 : a > b ? 1 : 0),
  )
}

const IDENTIFIER_TEXT = /^[a-z0-9_.:/#@-]+$/
const IDENTIFIER_MARK = /[:_/#]/

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

function countFacet<T extends string>(order: readonly T[], counts: ReadonlyMap<string, number>) {
  return order.flatMap((value) => {
    const count = counts.get(value) ?? 0
    return count > 0 ? [{ value, count }] : []
  })
}

function bump(counts: Map<string, number>, value: string): void {
  counts.set(value, (counts.get(value) ?? 0) + 1)
}

function ranksOf(size: number, compare: (a: number, b: number) => number): Int32Array {
  const order = Array.from({ length: size }, (_, position) => position).sort((a, b) => compare(a, b) || a - b)
  const ranks = new Int32Array(size)
  order.forEach((position, rank) => {
    ranks[position] = rank
  })
  return ranks
}

/** The mods an element belongs to for the Mod filter (D-240): the owner of its namespace, the mod whose files win. */
function modsOfProvenance(provenance: SimProvenance): string[] {
  const mods: string[] = []
  if (provenance.mod !== null) mods.push(provenance.mod.sha256)
  if (provenance.winnerMod !== null && !mods.includes(provenance.winnerMod)) mods.push(provenance.winnerMod)
  return mods
}

type Filter = (position: number) => boolean

interface SearchQuery {
  readonly text: string
  readonly language: NameLanguage
  readonly filters: ExplorerFilters
  readonly group: boolean
  readonly groupOf?: string | undefined
  readonly sort: 'game' | 'name' | 'id'
  readonly offset: number
  readonly limit: number
}

interface SearchIndex {
  readonly facets: ExplorerFacets
  search(query: SearchQuery): Pick<ExplorerSearch, 'total' | 'offset' | 'items' | 'facets' | 'corrected'>
  item(key: string, language: NameLanguage): ExplorerItem | null
  groupItems(group: string, language: NameLanguage): ExplorerItem[]
}

function buildSearchIndex(
  records: readonly AssetRecord[],
  version: string,
  dates: ReadonlyMap<string, string>,
  view: Pick<ExplorerView, 'provenance' | 'sources'>,
): SearchIndex {
  const size = records.length
  const provenanceAt = (position: number): SimProvenance | undefined => {
    const record = records[position]
    return record === undefined ? undefined : view.provenance.get(record.key)
  }
  const byKey = new Map<string, number>()
  const groups: string[] = new Array<string>(size)
  const members = new Map<string, number[]>()
  const marks: (LastUpdateMark | null)[] = new Array<LastUpdateMark | null>(size)
  const addedAtMs = new Float64Array(size)
  const tabs: (ReadonlySet<string> | null)[] = new Array<ReadonlySet<string> | null>(size)
  const names: Record<NameLanguage, string[]> = { en: new Array<string>(size) }
  const haystacks: Record<NameLanguage, string[]> = { en: new Array<string>(size) }

  records.forEach((record, position) => {
    byKey.set(record.key, position)
    const group = assetGroupOf(record)
    groups[position] = group
    const list = members.get(group)
    if (list === undefined) members.set(group, [position])
    else list.push(position)
    marks[position] = record.addedIn === version ? 'new' : record.updatedIn === version ? 'updated' : null
    const at = record.addedIn === null ? undefined : dates.get(record.addedIn)
    addedAtMs[position] = at === undefined ? Number.NaN : Date.parse(at)
    tabs[position] =
      record.creative === null || record.creative.tabs.length === 0 ? null : new Set(record.creative.tabs)
    const common = [...searchWords(record.name), ...searchWords(record.id), ...searchWords(record.variant ?? '')]
    names.en[position] = record.name
    haystacks.en[position] = common.join(' ')
  })

  const dictionaries: Record<NameLanguage, Dictionary> = {
    en: dictionaryOf(haystacks.en),
  }
  const nameRanks = {} as Record<NameLanguage, Int32Array>
  for (const language of NAME_LANGUAGES) {
    const keys = names[language].map(foldText)
    nameRanks[language] = ranksOf(size, (a, b) => compareText(keys[a] ?? '', keys[b] ?? ''))
  }
  const idRanks = ranksOf(size, (a, b) => {
    const ra = records[a]
    const rb = records[b]
    if (ra === undefined || rb === undefined) return 0
    return compareText(ra.id, rb.id) || compareText(ra.variant ?? '', rb.variant ?? '') || compareText(ra.key, rb.key)
  })
  const groupSize = (position: number) => members.get(groups[position] ?? '')?.length ?? 1

  const facetCounts = {
    types: new Map<string, number>(),
    renders: new Map<string, number>(),
    categories: new Map<string, number>(),
    tabs: new Map<string, number>(),
    addedIn: new Map<string, number>(),
    statuses: new Map<string, number>(),
    entityGroups: new Map<string, number>(),
    lastUpdate: new Map<string, number>(),
    namespaces: new Map<string, number>(),
    sourceKinds: new Map<string, number>(),
    sources: new Map<string, number>(),
    mods: new Map<string, number>(),
    renderedWith: new Map<string, number>(),
  }
  const tabOrder: string[] = []
  let withVariants = 0
  let firstAdded = Number.POSITIVE_INFINITY
  let lastAdded = Number.NEGATIVE_INFINITY
  let firstAddedText: string | null = null
  let lastAddedText: string | null = null
  records.forEach((record, position) => {
    bump(facetCounts.types, record.type)
    bump(facetCounts.renders, record.render)
    bump(facetCounts.categories, record.category)
    bump(facetCounts.statuses, record.status)
    if (record.addedIn !== null) bump(facetCounts.addedIn, record.addedIn)
    if (record.entity !== null) bump(facetCounts.entityGroups, record.entity.group)
    const mark = marks[position]
    if (mark !== null && mark !== undefined) bump(facetCounts.lastUpdate, mark)
    for (const tab of tabs[position] ?? []) {
      if (!facetCounts.tabs.has(tab)) tabOrder.push(tab)
      bump(facetCounts.tabs, tab)
    }
    if (groupSize(position) >= 2) withVariants += 1
    bump(facetCounts.renderedWith, record.renderedWith)
    const provenance = provenanceAt(position)
    if (provenance !== undefined) {
      bump(facetCounts.namespaces, provenance.namespace)
      // A kind of a later format (null) is left out of the facet, as the core does.
      if (provenance.sourceKind !== null) bump(facetCounts.sourceKinds, provenance.sourceKind)
      if (provenance.sourceId !== null) bump(facetCounts.sources, provenance.sourceId)
      for (const mod of modsOfProvenance(provenance)) bump(facetCounts.mods, mod)
    }
    const at = addedAtMs[position] ?? Number.NaN
    const text = record.addedIn === null ? undefined : dates.get(record.addedIn)
    if (!Number.isNaN(at) && text !== undefined) {
      if (at < firstAdded) {
        firstAdded = at
        firstAddedText = text
      }
      if (at > lastAdded) {
        lastAdded = at
        lastAddedText = text
      }
    }
  })
  const addedVersions = [...facetCounts.addedIn.keys()].sort((a, b) => {
    const da = dates.get(a)
    const db = dates.get(b)
    if (da !== undefined && db !== undefined && da !== db) return Date.parse(da) - Date.parse(db)
    if (da !== undefined && db === undefined) return -1
    if (da === undefined && db !== undefined) return 1
    return compareVersionNames(a, b)
  })
  const facets: ExplorerFacets = {
    total: size,
    types: countFacet(ASSET_TYPES, facetCounts.types),
    renders: countFacet(RENDER_TYPES, facetCounts.renders),
    categories: countFacet(ASSET_CATEGORIES, facetCounts.categories),
    tabs: countFacet(tabOrder, facetCounts.tabs),
    addedIn: countFacet(addedVersions, facetCounts.addedIn),
    statuses: countFacet(ASSET_STATUSES, facetCounts.statuses),
    entityGroups: countFacet(ENTITY_GROUPS, facetCounts.entityGroups),
    lastUpdate: countFacet(LAST_UPDATE_MARKS, facetCounts.lastUpdate),
    variants: { with: withVariants, without: size - withVariants },
    addedDates:
      firstAddedText === null || lastAddedText === null ? null : { first: firstAddedText, last: lastAddedText },
    namespaces: countFacet(
      [...facetCounts.namespaces.keys()].sort((a, b) =>
        a === 'minecraft' ? -1 : b === 'minecraft' ? 1 : compareText(a, b),
      ),
      facetCounts.namespaces,
    ),
    sourceKinds: countFacet(EXPLORER_SOURCE_KINDS, facetCounts.sourceKinds),
    sources: countFacet(
      view.sources.map((source) => source.id),
      facetCounts.sources,
    ),
    mods: countFacet([...facetCounts.mods.keys()].sort(compareText), facetCounts.mods),
    renderedWith: countFacet([...facetCounts.renderedWith.keys()].sort(compareVersionNames), facetCounts.renderedWith),
  }

  const itemAt = (position: number, language: NameLanguage): ExplorerItem => {
    const record = records[position]
    if (record === undefined) throw new RangeError(`no element at ${position}`)
    return {
      key: record.key,
      id: record.id,
      type: record.type,
      render: record.render,
      category: record.category,
      variant: record.variant,
      name: names[language][position] ?? record.name,
      nameEn: record.name,
      status: record.status,
      width: record.width,
      height: record.height,
      path: record.path,
      sha256: record.sha256,
      lastUpdate: marks[position] ?? null,
      entityGroup: record.entity?.group ?? null,
      group: groups[position] ?? record.key,
      groupSize: groupSize(position),
    }
  }

  const compileFilters = (filters: ExplorerFilters): Filter[] => {
    const checks: Filter[] = []
    const field = <T>(values: readonly T[] | undefined, read: (record: AssetRecord) => T) => {
      if (values === undefined) return
      const allowed = new Set<T>(values)
      checks.push((position) => {
        const record = records[position]
        return record !== undefined && allowed.has(read(record))
      })
    }
    field(filters.types, (record) => record.type)
    field(filters.renders, (record) => record.render)
    field(filters.categories, (record) => record.category)
    field(filters.statuses, (record) => record.status)
    field(filters.addedIn, (record) => record.addedIn)
    if (filters.entityGroups !== undefined) {
      const allowed = new Set<string>(filters.entityGroups)
      checks.push((position) => {
        const group = records[position]?.entity?.group
        return group !== undefined && allowed.has(group)
      })
    }
    if (filters.tabs !== undefined) {
      const wanted = filters.tabs
      checks.push((position) => {
        const own = tabs[position]
        return own !== null && own !== undefined && wanted.some((tab) => own.has(tab))
      })
    }
    if (filters.lastUpdate !== undefined) {
      const allowed = new Set<string>(filters.lastUpdate)
      checks.push((position) => {
        const mark = marks[position]
        return mark !== null && mark !== undefined && allowed.has(mark)
      })
    }
    field(filters.renderedWith, (record) => record.renderedWith)
    const provenanceField = (values: readonly string[] | undefined, read: (provenance: SimProvenance) => string[]) => {
      if (values === undefined) return
      const allowed = new Set<string>(values)
      checks.push((position) => {
        const provenance = provenanceAt(position)
        return provenance !== undefined && read(provenance).some((value) => allowed.has(value))
      })
    }
    provenanceField(filters.namespaces, (provenance) => [provenance.namespace])
    provenanceField(filters.sourceKinds, (provenance) =>
      provenance.sourceKind === null ? [] : [provenance.sourceKind],
    )
    provenanceField(filters.sources, (provenance) => (provenance.sourceId === null ? [] : [provenance.sourceId]))
    provenanceField(filters.mods, modsOfProvenance)
    if (filters.variants !== undefined) {
      const wantVariants = filters.variants === 'with'
      checks.push((position) => groupSize(position) >= 2 === wantVariants)
    }
    if (filters.addedFrom !== undefined || filters.addedTo !== undefined) {
      const from = filters.addedFrom === undefined ? Number.NEGATIVE_INFINITY : Date.parse(filters.addedFrom)
      const to = filters.addedTo === undefined ? Number.POSITIVE_INFINITY : Date.parse(filters.addedTo)
      checks.push((position) => {
        const at = addedAtMs[position] ?? Number.NaN
        return !Number.isNaN(at) && at >= from && at <= to
      })
    }
    return checks
  }

  type TextMatch = { test: Filter | null; corrected: { typed: string; matched: string }[] }

  const wordMatch = (text: string, language: NameLanguage): TextMatch => {
    const typed = [...new Set(searchWords(text))]
    if (typed.length === 0) return { test: null, corrected: [] }
    const dictionary = dictionaries[language]
    const corrected: { typed: string; matched: string }[] = []
    const alternatives = typed.map((word) => {
      if (dictionary.text.includes(word)) return [word]
      if (word.length < MIN_TYPO_WORD_LENGTH) return []
      const known = corrections(dictionary, word)
      for (const matched of known) corrected.push({ typed: word, matched })
      return known
    })
    const stacks = haystacks[language]
    return {
      test: (position) => {
        const haystack = stacks[position] ?? ''
        return alternatives.every((words) => words.some((word) => haystack.includes(word)))
      },
      corrected,
    }
  }

  const textMatch = (text: string, language: NameLanguage): TextMatch => {
    const trimmed = text.trim().toLowerCase()
    if (trimmed === '') return { test: null, corrected: [] }
    if (IDENTIFIER_TEXT.test(trimmed) && IDENTIFIER_MARK.test(trimmed)) {
      const test = (position: number) => records[position]?.key.includes(trimmed) === true
      for (let position = 0; position < size; position++) if (test(position)) return { test, corrected: [] }
    }
    return wordMatch(text, language)
  }

  return {
    facets,
    search(query) {
      let positions: number[]
      let corrected: { typed: string; matched: string }[] = []
      if (query.groupOf !== undefined) {
        positions = [...(members.get(query.groupOf) ?? [])]
      } else {
        const checks = compileFilters(query.filters)
        const match = textMatch(query.text, query.language)
        corrected = match.corrected
        const test = match.test
        positions = []
        const seen = query.group ? new Set<string>() : null
        for (let position = 0; position < size; position++) {
          if (!checks.every((check) => check(position))) continue
          if (test !== null && !test(position)) continue
          if (seen !== null) {
            const group = groups[position] ?? ''
            if (seen.has(group)) continue
            seen.add(group)
          }
          positions.push(position)
        }
      }
      if (query.sort !== 'game') {
        const ranks = query.sort === 'name' ? nameRanks[query.language] : idRanks
        positions.sort((a, b) => (ranks[a] ?? 0) - (ranks[b] ?? 0))
      }
      const page = positions.slice(query.offset, query.offset + query.limit)
      return {
        total: positions.length,
        offset: query.offset,
        items: page.map((position) => itemAt(position, query.language)),
        facets,
        corrected,
      }
    },
    item(key, language) {
      const position = byKey.get(key)
      return position === undefined ? null : itemAt(position, language)
    },
    groupItems: (group, language) => (members.get(group) ?? []).map((position) => itemAt(position, language)),
  }
}

/** Search indexes, one per explorer view, version and history of addition (an integration makes a new one). */
const prepared = new WeakMap<ExplorerView, Map<string, SearchIndex>>()

function searchIndexOf(collection: SimCollection, view: ExplorerView): SearchIndex {
  const dates = addedDatesOf(collection)
  const key = `${collection.minecraftVersion}|${[...dates].map(([version, at]) => `${version}=${at}`).join(',')}`
  let byKey = prepared.get(view)
  if (byKey === undefined) {
    byKey = new Map()
    prepared.set(view, byKey)
  }
  let built = byKey.get(key)
  if (built === undefined) {
    built = buildSearchIndex(view.index.records, collection.minecraftVersion, dates, view)
    byKey.set(key, built)
  }
  return built
}

/**
 * The explorer's view of a collection (wave U7): its index with the demonstration mods' elements, and
 * the provenance of each image; null before the first integration.
 */
export function explorerViewOfCollection(collection: SimCollection): ExplorerView | null {
  const index = indexOf(collection)
  return index === null ? null : explorerViewOf(collection, index)
}

/** The record of an image the explorer shows, by its SHA-256 (the mods' elements included). */
export function explorerRecordBySha(collection: SimCollection, sha256: string): AssetRecord | null {
  return explorerViewOfCollection(collection)?.index.bySha.get(sha256) ?? null
}

/** The record of an image the explorer shows, by its path under LIBRARY/ (the mods' elements included). */
export function explorerRecordByPath(collection: SimCollection, path: string): AssetRecord | null {
  return explorerViewOfCollection(collection)?.index.byPath.get(path) ?? null
}

const now = (): number => (typeof performance === 'undefined' ? Date.now() : performance.now())

export function explorerSearchOf(collection: SimCollection, request: IpcPayload<'explorer.search'>): ExplorerSearch {
  const started = now()
  const view = explorerViewOfCollection(collection)
  if (view === null) {
    return {
      collectionId: collection.id,
      revision: collection.revision,
      state: 'not-generated',
      total: 0,
      offset: request.offset,
      items: [],
      facets: emptyExplorerFacets(),
      corrected: [],
      tookMs: 0,
      sources: [],
      mods: [],
    }
  }
  const result = searchIndexOf(collection, view).search(request)
  return {
    collectionId: collection.id,
    revision: collection.revision,
    state: 'ready',
    ...result,
    tookMs: Math.round(Math.max(0, now() - started) * 100) / 100,
    sources: view.sources.map((source) => ({ ...source })),
    mods: view.mods.map((mod) => ({ ...mod })),
  }
}

/** Why "regenerate this element" is not offered, in the precedence of the real engine; null when it is. */
export function regenerateUnavailableOf(
  collection: SimCollection,
  record: AssetRecord,
  context: { readonly supported: boolean; readonly licensed: boolean; readonly running: string | null },
): string | null {
  if (collection.problem !== null) return collection.problem
  if (collection.transactionOpen) return 'a transaction was cut: it is replayed when the collection is next opened'
  if (collection.frozen) {
    return `the collection is frozen (${collection.kind}, revision ${collection.revision}): it can only be read, verified and duplicated`
  }
  if (collection.revision === 0) return 'the collection was never integrated: generate it first'
  if (collection.staged !== null) return 'images wait in the staging area: integrate or discard them first'
  if (!context.supported) return `no capture agent is built for Minecraft ${collection.minecraftVersion} yet`
  if (!context.licensed) return 'nothing is downloaded nor launched before the licence attestation'
  if (record.status === 'removed') {
    return `the element is not in Minecraft ${collection.minecraftVersion} any more (removed in ${record.removedIn ?? 'an earlier version'})`
  }
  if (context.running !== null) return `an operation (${context.running}) runs on this collection`
  return null
}

export function explorerAssetOf(
  libraryDir: string,
  collection: SimCollection,
  key: string,
  language: NameLanguage,
  context: { readonly supported: boolean; readonly licensed: boolean; readonly running: string | null },
): ExplorerAsset | null {
  const view = explorerViewOfCollection(collection)
  const index = view?.index ?? null
  const record = index?.byKey.get(key)
  if (view === null || index === null || record === undefined) return null
  const search = searchIndexOf(collection, view)
  const spec = index.specs.get(key)
  const dates = addedDatesOf(collection)
  const added = record.addedIn === null ? null : (dates.get(record.addedIn) ?? null)
  const imageVersion = record.updatedIn ?? record.addedIn
  const found = view.provenance.get(key)
  const provenance: ExplorerProvenance =
    found === undefined
      ? {
          namespace: record.id.includes(':') ? record.id.slice(0, record.id.indexOf(':')) : 'minecraft',
          sourceKind: spec?.codeDriven === true || record.render === 'entity' ? 'code' : 'game',
          source: null,
          mod: null,
          pack: null,
          origin: null,
          originReason: null,
          imageDate: null,
        }
      : {
          namespace: found.namespace,
          sourceKind: found.sourceKind,
          source: found.source === null ? null : { ...found.source },
          mod: found.mod === null ? null : { ...found.mod },
          pack: found.pack === null ? null : { ...found.pack },
          origin: found.origin,
          originReason: found.originReason,
          imageDate: imageVersion === null ? null : (dates.get(imageVersion) ?? null),
        }
  return {
    collection: {
      id: collection.id,
      name: collection.name,
      kind: collection.kind,
      minecraftVersion: collection.minecraftVersion,
      revision: collection.revision,
      frozen: collection.frozen,
    },
    record: structuredClone(record),
    name: nameIn(record),
    file: under(join(collectionDir(libraryDir, collection.id), 'LIBRARY'), record.path),
    fileExists: !collection.missing.has(key),
    fingerprint: spec === undefined ? null : fingerprintOf(spec, record.verifiedWith),
    addedAt: added,
    archived: (index.archived.get(key) ?? []).map((item) => ({ ...item })),
    variants: search.groupItems(assetGroupOf(record), language),
    regenerateUnavailable: regenerateUnavailableOf(collection, record, context),
    provenance,
  }
}

// ---------------------------------------------------------------------------------------------
// The same element across the collections

interface MappingLine {
  readonly from: string
  readonly to: string
  readonly fromId: string
  readonly fromVariant: string | null
}

let mappingLines: readonly MappingLine[] | null = null

/** The flattening of 1.13 (METADATA/id-mappings.json): legacy ids with a meta value, and their modern id. */
function mappings(): readonly MappingLine[] {
  mappingLines ??= naturalSpecs().flatMap((spec) =>
    spec.flattensTo === null || spec.render !== 'inventory'
      ? []
      : [
          {
            from: spec.variant === null ? spec.id : `${spec.id}#${spec.variant}`,
            to: spec.flattensTo,
            fromId: spec.id,
            fromVariant: spec.variant,
          },
        ],
  )
  return mappingLines
}

function releaseOf(version: string | null): number | null {
  if (version === null) return null
  const entry = catalogEntryOf(version)
  return entry === undefined ? null : Date.parse(entry.releaseTime)
}

const keysOf = (index: SimIndex | null, id: string, variant: string | null): string[] =>
  (index?.records ?? [])
    .filter((record) => record.id === id && (variant === null || record.variant === variant))
    .map((record) => record.key)

export function acrossVersionsOf(
  libraryDir: string,
  library: SimLibrary,
  request: IpcPayload<'explorer.across'>,
): AcrossVersions {
  const { id, variant } = request
  const readable = library.collections.filter((collection) => collection.problem === null)
  const dated = readable.every((collection) => releaseOf(collection.minecraftVersion) !== null)
  const ordered = [...library.collections].sort((a, b) => {
    const va = a.problem === null ? a.minecraftVersion : null
    const vb = b.problem === null ? b.minecraftVersion : null
    if (va === null || vb === null) return va === null ? (vb === null ? 0 : 1) : -1
    if (dated) return (releaseOf(va) ?? 0) - (releaseOf(vb) ?? 0)
    return compareVersionNames(va, vb)
  })
  const collections = ordered.map((collection): AcrossVersions['collections'][number] => {
    const base = {
      collectionId: collection.id,
      kind: collection.kind,
      transactionOpen: collection.transactionOpen,
    }
    if (collection.problem !== null) {
      return {
        ...base,
        name: null,
        minecraftVersion: null,
        revision: null,
        state: 'unreadable',
        message: collection.problem,
        elements: [],
      }
    }
    const index = indexOf(collection)
    const known = {
      ...base,
      name: collection.name,
      minecraftVersion: collection.minecraftVersion,
      revision: collection.revision,
    }
    if (index === null) {
      return { ...known, state: 'not-generated', message: 'not generated yet', elements: [] }
    }
    const dir = join(collectionDir(libraryDir, collection.id), 'LIBRARY')
    const elements = index.records
      .filter((record) => record.id === id && (variant === null || record.variant === variant))
      .map((record) => ({
        key: record.key,
        path: record.path,
        file: under(dir, record.path),
        render: record.render,
        category: record.category,
        variant: record.variant,
        name: nameIn(record),
        status: record.status,
        renderedWith: record.renderedWith,
        verifiedWith: record.verifiedWith,
        addedIn: record.addedIn,
        updatedIn: record.updatedIn,
        removedIn: record.removedIn,
        sha256: record.sha256,
        width: record.width,
        height: record.height,
      }))
    return elements.length > 0
      ? { ...known, state: 'found', message: `found in ${collection.minecraftVersion}`, elements }
      : { ...known, state: 'absent', message: `absent from this version (${collection.minecraftVersion})`, elements }
  })
  const lines = mappings().filter(
    (line) =>
      (line.fromId === id && (variant === null || line.fromVariant === variant)) ||
      (variant === null && line.to === id),
  )
  const matched = lines.map((line) => {
    const side: 'from' | 'to' = line.fromId === id ? 'from' : 'to'
    const otherId = side === 'from' ? line.to : line.fromId
    const otherVariant = side === 'from' ? null : line.fromVariant
    const listedIn: string[] = []
    const otherFoundIn: AcrossVersions['mappings'][number]['otherFoundIn'] = []
    for (const collection of readable) {
      const index = indexOf(collection)
      if (index === null) continue
      if (keysOf(index, line.fromId, line.fromVariant).length > 0) listedIn.push(collection.id)
      const keys = keysOf(index, otherId, otherVariant)
      if (keys.length > 0)
        otherFoundIn.push({ collectionId: collection.id, minecraftVersion: collection.minecraftVersion, keys })
    }
    return {
      from: line.from,
      to: line.to,
      source: 'flattening' as const,
      note: 'The flattening of Minecraft 1.13 gave the element its own identifier.',
      matched: side,
      other: side === 'from' ? line.to : line.from,
      listedIn,
      otherFoundIn,
    }
  })
  return {
    id,
    variant,
    collections,
    mappings: matched,
    mappingsMessage: matched.length === 0 ? 'no known mapping' : null,
  }
}
