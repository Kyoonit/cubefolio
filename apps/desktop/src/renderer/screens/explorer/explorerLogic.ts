// The explorer without React (wave 08, sections 6.1 and 6.2): which collection is shown, what a
// preset of the route changes in the query, the words of the filter chips, the choices of the
// filters with their counts, the "did you mean" text, where the selected element is in the pages
// read, the sections of the entity gallery, the badges of a cell, why "regenerate" is refused, the
// rows of "in the other versions" and the entries of an element's history. Pure: the screens and
// the tests agree.
import { ENTITY_GROUPS, type ExplorerThumbSize } from '@mas/contracts'
import {
  type AcrossVersions,
  type ExplorerAsset,
  type ExplorerFacets,
  type ExplorerFilters,
  type ExplorerItem,
  type ExplorerProvenance,
  type ExplorerSearch,
  type OperationSnapshot,
} from '@mas/contracts/ipc'
import { type TFunction } from 'i18next'
import { type ThumbnailBadge, type ThumbnailSize } from '../../components/Thumbnail.tsx'
import { type ExplorerPreset } from '../../navigation/navigation.ts'
import { type CollectionRow } from '../../state/collectionsStore.ts'
import {
  DEFAULT_PAGE_SIZE,
  INITIAL_QUERY,
  LIST_FILTERS,
  selectFilterChips,
  type ExplorerQuery,
  type ExplorerStoreState,
  type FilterChip,
  type ListFilterName,
} from '../../state/explorerStore.ts'
import { formatDate, formatNumber } from '../collections/format.ts'
import { pickActiveCollection } from '../dashboard/dashboardLogic.ts'

export type EntityGroup = (typeof ENTITY_GROUPS)[number]

// ---------------------------------------------------------------------------------------------
// Thumbnail sizes (the preference `explorerThumbSize` of settings.json)

const SIZE_OF_PREFERENCE: Readonly<Record<ExplorerThumbSize, ThumbnailSize>> = {
  small: 'sm',
  medium: 'md',
  large: 'lg',
}

export function thumbSizeOf(preference: ExplorerThumbSize | undefined): ThumbnailSize {
  return SIZE_OF_PREFERENCE[preference ?? 'medium']
}

export function preferenceOfSize(size: ThumbnailSize): ExplorerThumbSize {
  return size === 'sm' ? 'small' : size === 'lg' ? 'large' : 'medium'
}

// ---------------------------------------------------------------------------------------------
// The collection shown, and what the route changes in the query

/**
 * The collection the explorer shows: the one of the route; else the one explored last, if it is
 * still listed; else the dashboard's active one (the first current collection, else the one
 * generated last, else the first). No setting names a current collection (wave 07).
 */
export function resolveCollectionId(
  rows: readonly CollectionRow[],
  routeId: string | null,
  exploredId: string | null,
): string | null {
  if (routeId !== null) return routeId
  if (exploredId !== null && rows.some((row) => row.id === exploredId)) return exploredId
  return pickActiveCollection(rows)?.id ?? null
}

/** What changes whether the sheet is shown in the page (under the 64 em threshold). */
export type SheetShownEvent =
  /** An element opened: double click, Enter, "Go to the sheet". */
  | { readonly kind: 'open' }
  /** "Back to the element" (close: false), or the closing of the sheet (close: true). */
  | { readonly kind: 'back'; readonly close: boolean }
  /** The selection went from `previous` to `next`. */
  | { readonly kind: 'selection'; readonly previous: string | null; readonly next: string | null }

/**
 * Whether the sheet is shown in the page after `event` (beside the content, the inspector shows it
 * whatever this says). Opening an element shows it, closing hides it, "Back to the element" leaves
 * it; the selection cleared (Escape, the element gone) hides it, another element selected leaves it.
 * A click that only selects never shows it: the inspector would come after the whole grid.
 */
export function sheetShownAfter(shown: boolean, event: SheetShownEvent): boolean {
  switch (event.kind) {
    case 'open':
      return true
    case 'back':
      return event.close ? false : shown
    case 'selection':
      return event.previous !== null && event.next === null ? false : shown
  }
}

/** Elements read per page in the entity gallery: every entity in one or two reads. */
export const GALLERY_PAGE_SIZE = 1000

/**
 * The change of the query when the screen opens: the collection, then what the preset asks
 * (text, filters, the entity gallery). Without a preset, the query the user left stays, back to
 * the explorer's page size; another collection lists every element again (groupOf).
 */
export function presetPatch(
  collectionId: string,
  preset: ExplorerPreset | undefined,
  current: ExplorerQuery,
): Partial<ExplorerQuery> {
  const patch: { -readonly [K in keyof ExplorerQuery]?: ExplorerQuery[K] } = { collectionId }
  if (current.collectionId !== collectionId) patch.groupOf = null
  if (preset?.text !== undefined) patch.text = preset.text
  if (preset?.entities === true) {
    patch.filters = { ...(preset.filters ?? {}), types: ['entity'] }
    patch.group = true
    patch.groupOf = null
    patch.pageSize = GALLERY_PAGE_SIZE
  } else {
    if (preset?.filters !== undefined) {
      patch.filters = preset.filters
      patch.groupOf = null
    }
    patch.pageSize = DEFAULT_PAGE_SIZE
  }
  return patch
}

/** The filters kept when leaving the entity gallery for the whole explorer (its type filter goes). */
export function filtersLeavingGallery(filters: ExplorerFilters): ExplorerFilters {
  const rest: Record<string, unknown> = { ...filters }
  delete rest['types']
  return rest
}

// ---------------------------------------------------------------------------------------------
// Filters: chips and choices

/** Filters whose values the window translates (the others are versions, dates or the game's words). */
const TRANSLATED_FILTERS = new Set([
  'types',
  'renders',
  'categories',
  'statuses',
  'lastUpdate',
  'entityGroups',
  'sourceKinds',
])

/**
 * Wave U7 (D-240): the names of the values the Pack and Mod filters take (a source id, the SHA-256 of a
 * mod's jar), from the latest answer of the engine (`ExplorerSearch.sources`, `.mods`).
 */
export interface FilterNames {
  readonly sources: ReadonlyMap<string, string>
  readonly mods: ReadonlyMap<string, string>
}

export const NO_FILTER_NAMES: FilterNames = { sources: new Map(), mods: new Map() }

export function filterNamesOf(
  sources: readonly { readonly id: string; readonly name: string }[],
  mods: readonly { readonly sha256: string; readonly name: string }[],
): FilterNames {
  return {
    sources: new Map(sources.map((source) => [source.id, source.name])),
    mods: new Map(mods.map((mod) => [mod.sha256, mod.name])),
  }
}

export function chipId(chip: FilterChip): string {
  return `${chip.name}=${chip.value}`
}

const FILTER_NAMES: readonly (keyof ExplorerFilters)[] = [...LIST_FILTERS, 'addedFrom', 'addedTo', 'variants']

export function chipOfId(id: string): FilterChip | null {
  const at = id.indexOf('=')
  if (at <= 0) return null
  const name = id.slice(0, at)
  if (!(FILTER_NAMES as readonly string[]).includes(name)) return null
  return { name: name as keyof ExplorerFilters, value: id.slice(at + 1) }
}

/** The value of a filter as the user reads it. */
export function filterValueText(
  t: TFunction,
  language: string,
  name: keyof ExplorerFilters,
  value: string,
  names: FilterNames = NO_FILTER_NAMES,
): string {
  if (TRANSLATED_FILTERS.has(name) || name === 'variants') return t(`explorer:values.${name}.${value}`)
  if (name === 'addedFrom' || name === 'addedTo') return formatDate(language, value)
  if (name === 'sources') return names.sources.get(value) ?? value
  if (name === 'mods') return names.mods.get(value) ?? t('explorer:filters.unknownMod', { sha: value.slice(0, 12) })
  return value
}

export interface ChipView {
  readonly id: string
  readonly label: string
  readonly value: string
}

export function chipViews(
  t: TFunction,
  language: string,
  chips: readonly FilterChip[],
  names: FilterNames = NO_FILTER_NAMES,
): ChipView[] {
  return chips.map((chip) => ({
    id: chipId(chip),
    label: t(`explorer:filters.names.${chip.name}`),
    value: filterValueText(t, language, chip.name, chip.value, names),
  }))
}

/** The list filters offered as a choice, in the order of the filter bar. */
export const CHOICE_FILTERS = [
  'types',
  'categories',
  'renders',
  'tabs',
  'addedIn',
  'lastUpdate',
  'statuses',
  'entityGroups',
] as const satisfies readonly ListFilterName[]

/**
 * Wave U7 (D-240): the filters of where an image comes from, after the others: Namespace, Source (its
 * kind), Pack (a resource pack among the sources), Mod, Version rendered with. Each is offered only
 * when it can narrow the collection (provenanceFilterOffered).
 */
export const PROVENANCE_FILTERS = [
  'namespaces',
  'sourceKinds',
  'sources',
  'mods',
  'renderedWith',
] as const satisfies readonly ListFilterName[]

export type ChoiceFilter = (typeof CHOICE_FILTERS)[number] | (typeof PROVENANCE_FILTERS)[number]

export interface FacetChoice {
  readonly value: string
  readonly count: number
}

/**
 * The values a filter can still take, with the number of elements of each (over the whole
 * collection, as the engine counts them): the values already chosen and those of no element are
 * left out. The Pack filter takes the resource packs among the sources only (`packIds`).
 */
export function facetChoices(
  facets: ExplorerFacets,
  name: ChoiceFilter,
  chosen: readonly string[],
  packIds: ReadonlySet<string> | null = null,
): FacetChoice[] {
  return facets[name].filter(
    (facet) =>
      facet.count > 0 && !chosen.includes(facet.value) && (name !== 'sources' || packIds?.has(facet.value) === true),
  )
}

/**
 * Whether a provenance filter is offered: always while one of its values is chosen (its chips stay);
 * else only when it can narrow the collection, that is when its values (packs only for Pack) are two
 * or more, or one that not every element has. A collection of the game alone thus offers neither Pack
 * nor Mod, and a single namespace offers no Namespace filter.
 */
export function provenanceFilterOffered(
  facets: ExplorerFacets,
  name: (typeof PROVENANCE_FILTERS)[number],
  chosen: readonly string[],
  packIds: ReadonlySet<string>,
): boolean {
  if (chosen.length > 0) return true
  const values = facetChoices(facets, name, [], packIds)
  if (values.length >= 2) return true
  const only = values[0]
  return only !== undefined && only.count < facets.total
}

/** The ids of the resource packs among the sources (the values of the Pack filter). */
export function packIdsOf(sources: readonly { readonly id: string; readonly kind: string }[]): ReadonlySet<string> {
  return new Set(sources.filter((source) => source.kind === 'resource-pack').map((source) => source.id))
}

/** "Block (1,234)". */
export function choiceLabel(
  t: TFunction,
  language: string,
  name: ChoiceFilter,
  choice: FacetChoice,
  names: FilterNames = NO_FILTER_NAMES,
): string {
  return t('explorer:filters.choice', {
    value: filterValueText(t, language, name, choice.value, names),
    number: formatNumber(language, choice.count),
  })
}

/** The chips of filters (as selectFilterChips gives them for the store's query). */
export function filterChipsOf(filters: ExplorerFilters): FilterChip[] {
  // The selector reads the query's filters only.
  return selectFilterChips({ query: { ...INITIAL_QUERY, filters } } as ExplorerStoreState)
}

/** How many filter values are set (each value of a list counts). */
export function filterCount(filters: ExplorerFilters): number {
  let count = 0
  for (const value of Object.values(filters) as unknown[]) {
    if (Array.isArray(value)) count += value.length
    else if (value !== undefined) count += 1
  }
  return count
}

// ---------------------------------------------------------------------------------------------
// Dates of addition (the date fields give a day; the filter takes the bounds of that day)

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/

function dayParts(day: string): [number, number, number] | null {
  const match = DAY.exec(day)
  if (match === null) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const date = Number(match[3])
  const check = new Date(year, month - 1, date)
  if (check.getFullYear() !== year || check.getMonth() !== month - 1 || check.getDate() !== date) return null
  return [year, month, date]
}

/** The start of a local day (`2026-11-27`) as an ISO date; null for a value that is not a day. */
export function dayStartIso(day: string): string | null {
  const parts = dayParts(day)
  return parts === null ? null : new Date(parts[0], parts[1] - 1, parts[2], 0, 0, 0, 0).toISOString()
}

/** The end of a local day, inclusive, as an ISO date. */
export function dayEndIso(day: string): string | null {
  const parts = dayParts(day)
  return parts === null ? null : new Date(parts[0], parts[1] - 1, parts[2], 23, 59, 59, 999).toISOString()
}

/** The local day of an ISO date (`2026-11-27`), for a date field; '' when it cannot be read. */
export function dayOfIso(iso: string | undefined): string {
  if (iso === undefined) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

// ---------------------------------------------------------------------------------------------
// The text searched

/**
 * The text with each word the engine corrected replaced by the word it matched ("did you mean"):
 * whole words only, case ignored. Unchanged when nothing was corrected.
 */
export function correctedText(text: string, corrected: ExplorerSearch['corrected']): string {
  if (corrected.length === 0) return text
  const replacements = new Map(corrected.map(({ typed, matched }) => [typed.toLowerCase(), matched]))
  return text.replace(/[^\s]+/g, (word) => replacements.get(word.toLowerCase()) ?? word)
}

// ---------------------------------------------------------------------------------------------
// The grid

/** The index of an element in the pages read; null when it is not in them. */
export function indexOfKey(state: ExplorerStoreState, key: string | null): number | null {
  if (key === null) return null
  for (const [offset, page] of Object.entries(state.pages)) {
    const items = page.data
    if (items === null) continue
    const index = items.findIndex((item) => item.key === key)
    if (index >= 0) return Number(offset) + index
  }
  return null
}

/**
 * The selected element as the grid knows it (name, thumbnail), so that a new selection shows at once
 * while its card is read (D-140): from the pages read, else from the card's variants; null when
 * neither has it yet.
 */
export function selectedItemOf(state: ExplorerStoreState): ExplorerItem | null {
  const key = state.selectedKey
  if (key === null) return null
  for (const page of Object.values(state.pages)) {
    const found = page.data?.find((item) => item.key === key)
    if (found !== undefined) return found
  }
  return state.asset.data?.variants.find((item) => item.key === key) ?? null
}

/** Every item of the result set in order, or null while a page of it is missing (the gallery). */
export function allItems(state: ExplorerStoreState, total: number): ExplorerItem[] | null {
  const { pageSize } = state.query
  const items: ExplorerItem[] = []
  for (let offset = 0; offset < total; offset += pageSize) {
    const page = state.pages[offset]?.data
    if (page === null || page === undefined) return null
    items.push(...page)
  }
  return items.slice(0, total)
}

/** New, changed at the latest update, removed: the badges of a cell (colour and words). */
export function badgesOf(item: Pick<ExplorerItem, 'status' | 'lastUpdate'>): ThumbnailBadge[] {
  const badges: ThumbnailBadge[] = []
  if (item.lastUpdate === 'new') badges.push('new')
  if (item.lastUpdate === 'updated') badges.push('changed')
  if (item.status === 'removed') badges.push('removed')
  return badges
}

export interface GallerySection {
  readonly group: EntityGroup
  readonly items: readonly ExplorerItem[]
}

/** The entities by group, in the order of the groups (an entity without a group goes to `other`). */
export function gallerySections(items: readonly ExplorerItem[]): GallerySection[] {
  const byGroup = new Map<EntityGroup, ExplorerItem[]>()
  for (const item of items) {
    const group = item.entityGroup ?? 'other'
    const list = byGroup.get(group) ?? []
    list.push(item)
    byGroup.set(group, list)
  }
  return ENTITY_GROUPS.flatMap((group) => {
    const list = byGroup.get(group)
    return list === undefined ? [] : [{ group, items: list }]
  })
}

/** The variant of an element as the user reads it: its key, or "no variant". */
export function variantText(t: TFunction, variant: string | null): string {
  return variant ?? t('explorer:sheet.noVariant')
}

// ---------------------------------------------------------------------------------------------
// The sheet

/** Why "regenerate this element" is not offered, as a key of the explorer namespace. */
export type RegenerateBlock = 'frozen' | 'running' | 'removed' | 'neverIntegrated' | 'staged' | 'license' | 'other'

export interface RegenerateContext {
  /** The operation running on the collection, if any. */
  readonly running: OperationSnapshot | null
  /** Images wait in the staging area of the collection. */
  readonly staged: boolean
  /** The licence attestation is given (D-06). */
  readonly licensed: boolean
}

/**
 * Why the element cannot be regenerated, from what the window knows (frozen collection, an
 * operation running, removed element…) and else from the engine's refusal; null when it can be.
 */
export function regenerateBlock(asset: ExplorerAsset, context: RegenerateContext): RegenerateBlock | null {
  if (asset.collection.frozen) return 'frozen'
  if (context.running !== null) return 'running'
  if (asset.record.status === 'removed') return 'removed'
  if (asset.collection.revision === 0) return 'neverIntegrated'
  if (context.staged) return 'staged'
  if (!context.licensed) return 'license'
  return asset.regenerateUnavailable === null ? null : 'other'
}

/** One line of the Provenance block of the sheet. */
export interface ProvenanceRow {
  readonly id: 'namespace' | 'source' | 'mod' | 'pack' | 'origin' | 'reason' | 'imageDate'
  readonly label: string
  readonly value: string
  readonly mono?: boolean
}

/**
 * Wave U7 (D-237): what the sheet says of where the image comes from: its namespace, its source (name
 * and kind, or "drawn by code"), the mod that owns its namespace, the pack whose file wins, its class
 * (D-226) and why, and the date of the image. The overriding pack and the reason only when known.
 */
export function provenanceRows(t: TFunction, language: string, provenance: ExplorerProvenance): ProvenanceRow[] {
  // A kind of a later format (null) is said as read, under a generic label.
  const kind =
    provenance.sourceKind === null
      ? t('explorer:sheet.provenance.unknownKind', { kind: provenance.source?.kind ?? '?' })
      : t(`explorer:values.sourceKinds.${provenance.sourceKind}`)
  const source =
    provenance.sourceKind === 'code'
      ? t('explorer:sheet.provenance.drawnByCode')
      : provenance.source === null
        ? kind
        : t('explorer:sheet.provenance.sourceLine', { name: provenance.source.name, kind })
  const mod =
    provenance.mod !== null
      ? provenance.mod.modId === null
        ? provenance.mod.name
        : t('explorer:sheet.provenance.modLine', { name: provenance.mod.name, id: provenance.mod.modId })
      : provenance.namespace === 'minecraft'
        ? t('explorer:sheet.provenance.gameNamespace')
        : t('explorer:sheet.provenance.noMod')
  const rows: ProvenanceRow[] = [
    { id: 'namespace', label: t('explorer:sheet.provenance.namespace'), value: provenance.namespace, mono: true },
    { id: 'source', label: t('explorer:sheet.provenance.source'), value: source },
    { id: 'mod', label: t('explorer:sheet.provenance.mod'), value: mod },
  ]
  if (provenance.pack !== null) {
    rows.push({ id: 'pack', label: t('explorer:sheet.provenance.pack'), value: provenance.pack.name })
  }
  rows.push({
    id: 'origin',
    label: t('explorer:sheet.provenance.origin'),
    value:
      provenance.origin === null
        ? t('explorer:sheet.provenance.noOrigin')
        : t('explorer:sheet.provenance.originLine', {
            label: t(`explorer:origins.${provenance.origin}.label`),
            description: t(`explorer:origins.${provenance.origin}.description`),
          }),
  })
  if (provenance.originReason !== null) {
    rows.push({ id: 'reason', label: t('explorer:sheet.provenance.reason'), value: provenance.originReason })
  }
  rows.push({
    id: 'imageDate',
    label: t('explorer:sheet.provenance.imageDate'),
    value: provenance.imageDate === null ? t('explorer:sheet.unknown') : formatDate(language, provenance.imageDate),
  })
  return rows
}

/** An archived image (`ARCHIVE/26.1/inventory/x.png`) as an area and a path inside it. */
export function archivedImage(path: string): { readonly area: 'ARCHIVE'; readonly path: string } | null {
  const prefix = 'ARCHIVE/'
  return path.startsWith(prefix) && path.length > prefix.length
    ? { area: 'ARCHIVE', path: path.slice(prefix.length) }
    : null
}

/** The operations that render or integrate on a collection: the explorer says what they change. */
export type RunningWork = 'render' | 'integrate' | 'verify' | 'other'

export function runningWork(operation: OperationSnapshot): RunningWork {
  switch (operation.kind) {
    case 'generate':
    case 'preview':
    case 'regenerate':
      return 'render'
    case 'integrate':
    case 'discard':
      return 'integrate'
    case 'verify':
      return 'verify'
    default:
      return 'other'
  }
}

// ---------------------------------------------------------------------------------------------
// In the other versions (K7) and the history of an element (F-514)

type AcrossCollection = AcrossVersions['collections'][number]
export type AcrossElement = AcrossCollection['elements'][number]

export interface AcrossMapping {
  /** The identifier the element goes by in that collection. */
  readonly other: string
  /** Its keys there; the first one is compared. */
  readonly keys: readonly string[]
}

export interface AcrossRow {
  readonly collectionId: string
  readonly name: string
  readonly version: string | null
  readonly state: AcrossCollection['state']
  /** The engine's words, for the states the window does not explain itself. */
  readonly message: string
  /** The image of the element there (the same key when there is one, else its first render). */
  readonly element: AcrossElement | null
  /** A known mapping that names it under another identifier there, when it is absent. */
  readonly mapping: AcrossMapping | null
}

export function acrossRows(across: AcrossVersions, key: string | null): AcrossRow[] {
  return across.collections.map((collection) => {
    const element = collection.elements.find((candidate) => candidate.key === key) ?? collection.elements[0] ?? null
    let mapping: AcrossMapping | null = null
    if (element === null) {
      for (const line of across.mappings) {
        const found = line.otherFoundIn.find((place) => place.collectionId === collection.collectionId)
        if (found !== undefined && found.keys.length > 0) {
          mapping = { other: line.other, keys: found.keys }
          break
        }
      }
    }
    return {
      collectionId: collection.collectionId,
      name: collection.name ?? collection.collectionId,
      version: collection.minecraftVersion,
      state: collection.state,
      message: collection.message,
      element,
      mapping,
    }
  })
}

/** The keys of the element across the collections (one per render or camera), first seen first. */
export function historyKeys(across: AcrossVersions): string[] {
  const keys: string[] = []
  for (const collection of across.collections) {
    for (const element of collection.elements) if (!keys.includes(element.key)) keys.push(element.key)
  }
  return keys
}

export interface HistoryEntry {
  readonly collectionId: string
  readonly collectionName: string
  readonly version: string
  readonly state: AcrossCollection['state']
  readonly message: string
  readonly element: AcrossElement | null
  /** New after an absence, changed since the previous version, removed. */
  readonly badge: ThumbnailBadge | undefined
}

/**
 * One entry per collection, in the order the engine gives (oldest version first): the image of the
 * key there, or its absence. The badge compares an entry with the one before it.
 */
export function historyEntries(across: AcrossVersions, key: string): HistoryEntry[] {
  let previous: AcrossElement | null | undefined
  return across.collections.map((collection) => {
    const element = collection.elements.find((candidate) => candidate.key === key) ?? null
    let badge: ThumbnailBadge | undefined
    if (element !== null) {
      if (element.status === 'removed') badge = 'removed'
      else if (previous === null) badge = 'new'
      else if (previous !== undefined && previous.sha256 !== element.sha256) badge = 'changed'
    }
    previous = element
    return {
      collectionId: collection.collectionId,
      collectionName: collection.name ?? collection.collectionId,
      version: collection.minecraftVersion ?? collection.collectionId,
      state: collection.state,
      message: collection.message,
      element,
      badge,
    }
  })
}

/**
 * The comparison chosen on a history: the first point picked, then the second opens the
 * comparison (older version on the left). Picking the first again lets it go.
 */
export type HistoryPick =
  | { readonly kind: 'first'; readonly picked: string | null }
  | { readonly kind: 'compare'; readonly left: string; readonly right: string }

export function pickHistory(entries: readonly HistoryEntry[], picked: string | null, id: string): HistoryPick {
  const target = entries.find((entry) => entry.collectionId === id)
  if (target === undefined || target.element === null) return { kind: 'first', picked }
  if (picked === null) return { kind: 'first', picked: id }
  if (picked === id) return { kind: 'first', picked: null }
  const order = (collectionId: string): number => entries.findIndex((entry) => entry.collectionId === collectionId)
  return order(picked) <= order(id)
    ? { kind: 'compare', left: picked, right: id }
    : { kind: 'compare', left: id, right: picked }
}

// ---------------------------------------------------------------------------------------------
// The comparison page

/** The render of a key (`inventory/minecraft:stone#x@front` → `inventory`). */
export function renderOfKey(key: string): string {
  const slash = key.indexOf('/')
  return slash < 0 ? key : key.slice(0, slash)
}

// ---- Cells of the grid (D-90, wave 11) ----------------------------------------------------------

/** What a cell of the grid is drawn from (the props of ItemThumbnail). */
export interface ItemCellProps {
  readonly item: ExplorerItem | null
  readonly view:
    { readonly kind: 'pending' | 'missing' | 'unavailable' } | { readonly kind: 'ready'; readonly src: string | null }
  readonly size: ThumbnailSize
  readonly selected?: boolean
  readonly showVariants?: boolean
}

/**
 * Whether a cell would draw the same thing: the same element (the object of its page, kept while
 * the page is), the same state and address of its thumbnail, size, selection and "+N". The view is
 * made again at each render of the grid, so it is compared by value.
 */
export function sameItemCell(a: ItemCellProps, b: ItemCellProps): boolean {
  if (a.item !== b.item || a.size !== b.size) return false
  if ((a.selected ?? false) !== (b.selected ?? false)) return false
  if ((a.showVariants ?? true) !== (b.showVariants ?? true)) return false
  if (a.view.kind !== b.view.kind) return false
  return a.view.kind !== 'ready' || b.view.kind !== 'ready' || a.view.src === b.view.src
}

const countFormats = new Map<string, Intl.NumberFormat>()

/** The number format of a language, made once (a cell of the grid asks for it at every draw). */
export function countFormat(language: string): Intl.NumberFormat {
  let format = countFormats.get(language)
  if (format === undefined) {
    format = new Intl.NumberFormat(language)
    countFormats.set(language, format)
  }
  return format
}
