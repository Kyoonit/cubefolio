// In-memory search over the index of one collection (wave 08, the explorer): names in English, the
// only language of the interface (D-134), identifiers with or without their namespace, insensitive to case and to
// accents, one simple typo per word (Damerau-Levenshtein distance 1, words of 4 characters or more,
// through a dictionary of the words of the collection), the filters of the explorer and their
// facets, one item per group of variants, three sorts and pages. Pure: built from LIBRARY/index.json
// and METADATA/history.json as the caller read them; nothing here touches the disk.
import {
  ASSET_CATEGORIES,
  ASSET_STATUSES,
  ASSET_TYPES,
  type AssetIndex,
  type AssetRecord,
  ENTITY_GROUPS,
  type History,
  RENDER_TYPES,
} from '@mas/contracts'
import {
  type ExplorerFacets,
  type ExplorerFilters,
  type ExplorerItem,
  type ExplorerSearchRequestSchema,
  LAST_UPDATE_MARKS,
  type LastUpdateMark,
  NAME_LANGUAGES,
  type NameLanguage,
} from '@mas/contracts/ipc'
import type { z } from 'zod'

/** What a search asks, as the window sends it, without the collection (the index is of one). */
export type SearchQuery = Omit<z.output<typeof ExplorerSearchRequestSchema>, 'collectionId'>

export interface SearchResult {
  /** Items (or groups) matching, over every page. */
  readonly total: number
  readonly offset: number
  readonly items: ExplorerItem[]
  readonly facets: ExplorerFacets
  /** Words of the text matched through one corrected typo, with the known word taken for each. */
  readonly corrected: { typed: string; matched: string }[]
}

export interface AssetSearchIndex {
  readonly collectionId: string
  readonly minecraftVersion: string
  /** Revision of the index searched (index.json, collection.revision). */
  readonly revision: number
  /** Elements of the index. */
  readonly size: number
  /**
   * Counts over every element of the collection, text and filters not applied: the choices of the
   * filters do not move while the user narrows the grid (the contract's ExplorerFacets). Computed
   * once, when the index is built.
   */
  readonly facets: ExplorerFacets
  search(query: SearchQuery): SearchResult
  record(key: string): AssetRecord | undefined
  /** The grid item of one element; null when the index does not list the key. */
  item(key: string, language: NameLanguage): ExplorerItem | null
  /** Every element of a group (ExplorerItem.group), in index order; empty for an unknown group. */
  groupItems(group: string, language: NameLanguage): ExplorerItem[]
  /** End of the first integration of `version` (history.json); null when unknown. */
  addedAt(version: string | null): string | null
  /** The first element (index order) whose PNG has this SHA-256. */
  recordBySha256(sha256: string): AssetRecord | undefined
}

/** Words shorter than this are never corrected: too many neighbours. */
export const MIN_TYPO_WORD_LENGTH = 4

/** The language code of each name language, as the profile and index.json write it. */
const LANGUAGE_CODES: Readonly<Record<NameLanguage, string>> = { en: 'en_us' }

/**
 * The name of an element in `language`. English, the only name language since D-134, is the record's
 * own name; the other names of index.json (`names`) stay in the index and in the exports.
 */
export function nameIn(record: Pick<AssetRecord, 'name' | 'names'>, language: NameLanguage): string {
  const code = LANGUAGE_CODES[language]
  return code === 'en_us' ? record.name : (record.names[code] ?? record.name)
}

/** The key without its `#variant`: shared by the variants of one element (the camera is kept). */
export function assetGroupOf(record: Pick<AssetRecord, 'render' | 'id' | 'entity'>): string {
  const camera = record.entity?.camera ?? 'default'
  return `${record.render}/${record.id}${camera === 'default' ? '' : `@${camera}`}`
}

const MARKS = /\p{M}+/gu
const LIGATURES: Readonly<Record<string, string>> = { œ: 'oe', æ: 'ae', ß: 'ss' }
const SEPARATORS = /[^\p{L}\p{N}]+/u

/** Lower case, without accents or ligatures: `Œil d'Araignée` → `oeil d'araignee`. */
export function foldText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(MARKS, '')
    .replace(/[œæß]/g, (character) => LIGATURES[character] ?? character)
}

/** The words of a text, folded; separators are anything but letters and digits. */
export function searchWords(text: string): string[] {
  return foldText(text)
    .split(SEPARATORS)
    .filter((word) => word.length > 0)
}

/**
 * True when `b` is at most one edit away from `a` (Damerau-Levenshtein, restricted to one edit):
 * one letter added, removed, replaced, or two neighbours swapped.
 */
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

/** Versions compared segment by segment, numbers as numbers: 1.8 < 1.21 < 1.21.4 < 26.3. */
export function compareVersionNames(a: string, b: string): number {
  const pa = a.split(/[^A-Za-z0-9]+/)
  const pb = b.split(/[^A-Za-z0-9]+/)
  for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
    const sa = pa[i] ?? ''
    const sb = pb[i] ?? ''
    if (sa === sb) continue
    const numeric = /^\d+$/.test(sa) && /^\d+$/.test(sb)
    if (numeric) return Number(sa) - Number(sb)
    return sa < sb ? -1 : 1
  }
  return pa.length - pb.length
}

/** The end of the first integration of each version (history.json), by version. */
export function integrationDates(history: History | null): Map<string, string> {
  const dates = new Map<string, string>()
  for (const operation of history?.operations ?? []) {
    if (operation.operation !== 'integration') continue
    const known = dates.get(operation.minecraftVersion)
    if (known === undefined || Date.parse(operation.at) < Date.parse(known)) {
      dates.set(operation.minecraftVersion, operation.at)
    }
  }
  return dates
}

/** The facets of a collection without index (state `not-generated`). */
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
  }
}

/** A language's dictionary: its words, their element counts, and the lookups of a correction. */
interface Dictionary {
  /** Every word, framed by line feeds: `text.includes(w)` tells that some word contains `w`. */
  readonly text: string
  readonly counts: ReadonlyMap<string, number>
  readonly byLength: ReadonlyMap<number, readonly string[]>
}

function dictionaryOf(haystacks: readonly string[]): Dictionary {
  const counts = new Map<string, number>()
  for (const haystack of haystacks) {
    for (const word of new Set(haystack.split(' '))) {
      if (word !== '') counts.set(word, (counts.get(word) ?? 0) + 1)
    }
  }
  const byLength = new Map<number, string[]>()
  for (const word of counts.keys()) {
    const list = byLength.get(word.length)
    if (list === undefined) byLength.set(word.length, [word])
    else list.push(word)
  }
  return { text: `\n${[...counts.keys()].join('\n')}\n`, counts, byLength }
}

/** Known words one edit away from `typed`, the most frequent first, then by code units. */
function corrections(dictionary: Dictionary, typed: string): string[] {
  const found: string[] = []
  for (let length = typed.length - 1; length <= typed.length + 1; length++) {
    for (const word of dictionary.byLength.get(length) ?? []) if (withinOneEdit(typed, word)) found.push(word)
  }
  return found.sort(
    (a, b) => (dictionary.counts.get(b) ?? 0) - (dictionary.counts.get(a) ?? 0) || (a < b ? -1 : a > b ? 1 : 0),
  )
}

/** A text that reads as an identifier or a key: `oak_door`, `minecraft:stone`, `potion#healing`. */
const IDENTIFIER_TEXT = /^[a-z0-9_.:/#@-]+$/
const IDENTIFIER_MARK = /[:_/#]/

interface TextMatch {
  /** null: every element matches (no text). */
  readonly test: ((position: number) => boolean) | null
  readonly corrected: { typed: string; matched: string }[]
}

type Filter = (position: number) => boolean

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

/** Ranks of `positions` sorted by `compare`, ties in index order. */
function ranksOf(size: number, compare: (a: number, b: number) => number): Int32Array {
  const order = Array.from({ length: size }, (_, position) => position).sort((a, b) => compare(a, b) || a - b)
  const ranks = new Int32Array(size)
  order.forEach((position, rank) => {
    ranks[position] = rank
  })
  return ranks
}

/**
 * The search index of a collection. Elements keep the order of index.json (`game` sort); the names,
 * words, groups and ranks of each sort are computed once here, so that a search only filters,
 * sorts by precomputed ranks and cuts a page.
 */
export function buildSearchIndex(index: AssetIndex, history: History | null): AssetSearchIndex {
  const records = index.assets
  const size = records.length
  const version = index.collection.minecraftVersion
  const dates = integrationDates(history)

  const byKey = new Map<string, number>()
  const bySha = new Map<string, number>()
  const groups: string[] = new Array<string>(size)
  const members = new Map<string, number[]>()
  const marks: (LastUpdateMark | null)[] = new Array<LastUpdateMark | null>(size)
  const addedAtMs = new Float64Array(size)
  const tabs: (ReadonlySet<string> | null)[] = new Array<ReadonlySet<string> | null>(size)
  const names: Record<NameLanguage, string[]> = { en: new Array<string>(size) }
  const haystacks: Record<NameLanguage, string[]> = { en: new Array<string>(size) }

  records.forEach((record, position) => {
    byKey.set(record.key, position)
    if (!bySha.has(record.sha256)) bySha.set(record.sha256, position)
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

  const dictionaries: Record<NameLanguage, Dictionary> = { en: dictionaryOf(haystacks.en) }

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

  // ---- Facets: the whole collection, once.
  const facetCounts = {
    types: new Map<string, number>(),
    renders: new Map<string, number>(),
    categories: new Map<string, number>(),
    tabs: new Map<string, number>(),
    addedIn: new Map<string, number>(),
    statuses: new Map<string, number>(),
    entityGroups: new Map<string, number>(),
    lastUpdate: new Map<string, number>(),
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
  }

  // ---- Items.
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

  // ---- Filters: values of one filter in OR, filters in AND.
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
    if (filters.variants !== undefined) {
      const wantVariants = filters.variants === 'with'
      checks.push((position) => groupSize(position) >= 2 === wantVariants)
    }
    if (filters.addedFrom !== undefined || filters.addedTo !== undefined) {
      const from = filters.addedFrom === undefined ? Number.NEGATIVE_INFINITY : Date.parse(filters.addedFrom)
      const to = filters.addedTo === undefined ? Number.POSITIVE_INFINITY : Date.parse(filters.addedTo)
      // An element whose date of addition is unknown is outside any date range.
      checks.push((position) => {
        const at = addedAtMs[position] ?? Number.NaN
        return !Number.isNaN(at) && at >= from && at <= to
      })
    }
    return checks
  }

  // ---- Text: an identifier first, then words (with one typo each).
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
      // `oak_door`, `minecraft:oak_door`, `potion#healing`: a part of a key. When no key holds it,
      // the words of the text are searched instead (a typo in an identifier).
      const test = (position: number) => records[position]?.key.includes(trimmed) === true
      for (let position = 0; position < size; position++) if (test(position)) return { test, corrected: [] }
    }
    return wordMatch(text, language)
  }

  const search = (query: SearchQuery): SearchResult => {
    let positions: number[]
    let corrected: { typed: string; matched: string }[] = []
    if (query.groupOf !== undefined) {
      // Expanding a group lists each of its variants: text, filters and grouping do not apply.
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
  }

  return {
    collectionId: index.collection.id,
    minecraftVersion: version,
    revision: index.collection.revision,
    size,
    facets,
    search,
    record: (key) => {
      const position = byKey.get(key)
      return position === undefined ? undefined : records[position]
    },
    item: (key, language) => {
      const position = byKey.get(key)
      return position === undefined ? null : itemAt(position, language)
    },
    groupItems: (group, language) => (members.get(group) ?? []).map((position) => itemAt(position, language)),
    addedAt: (added) => (added === null ? null : (dates.get(added) ?? null)),
    recordBySha256: (sha256) => {
      const position = bySha.get(sha256)
      return position === undefined ? undefined : records[position]
    },
  }
}
