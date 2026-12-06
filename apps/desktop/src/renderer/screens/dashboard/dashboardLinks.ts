// Where each counter and indicator of the dashboard leads (wave 08, section 6.7), without React: the
// filtered explorer (a type, the entity gallery, what the last update brought), Updates with the
// collection concerned, the reports of an operation, the studio while the game renders, Versions.
// Also the update indicators (F-516): a newer stable release than a followed collection holds, and
// the images waiting in a staging area; reading them changes nothing.
import { type AssetType, type WatchCheckOutput } from '@mas/contracts'
import { type ExplorerFacets, type LastUpdateMark, type OperationSnapshot } from '@mas/contracts/ipc'
import { type Route, type RouteOf } from '../../navigation/navigation.ts'
import { type CollectionRow } from '../../state/collectionsStore.ts'
import { type MainAction } from './dashboardLogic.ts'

/** The explorer of a collection, as it opens (no filter). */
export function explorerRoute(collectionId: string): RouteOf<'explorer'> {
  return { screen: 'explorer', collectionId }
}

/** A type of element: blocks and items filtered by type, entities in their gallery (F-515). */
export function typeRoute(collectionId: string, type: AssetType): RouteOf<'explorer'> {
  if (type === 'entity') return { screen: 'explorer', collectionId, preset: { entities: true } }
  return { screen: 'explorer', collectionId, preset: { filters: { types: [type] } } }
}

/** What the latest integration added or changed (one mark, or both). */
export function lastUpdateRoute(collectionId: string, marks: readonly LastUpdateMark[]): RouteOf<'explorer'> {
  return { screen: 'explorer', collectionId, preset: { filters: { lastUpdate: [...marks] } } }
}

/** Updates of one collection, or of all when there are several (or none). */
export function updatesRoute(collectionIds: readonly string[]): RouteOf<'updates'> {
  return { screen: 'updates', collectionId: collectionIds.length === 1 ? (collectionIds[0] ?? null) : null }
}

/** The collections with a problem: the page of the one, or the list of all. */
export function problemsRoute(rows: readonly CollectionRow[]): Route {
  const only = rows.length === 1 ? rows[0] : undefined
  return only === undefined ? { screen: 'collections' } : { screen: 'collection', id: only.id }
}

export interface LastUpdateCounts {
  readonly new: number
  readonly updated: number
}

/** What the latest integration added and changed, read from the facets of the explorer. */
export function lastUpdateCounts(facets: ExplorerFacets): LastUpdateCounts {
  const count = (mark: LastUpdateMark): number => facets.lastUpdate.find((facet) => facet.value === mark)?.count ?? 0
  return { new: count('new'), updated: count('updated') }
}

/** The report kind an operation writes, when it writes one. */
const REPORT_KIND = {
  generate: 'generation',
  preview: 'preview',
  regenerate: 'regeneration',
  integrate: 'integration',
  discard: 'discard',
  verify: 'verification',
} as const satisfies Partial<Record<OperationSnapshot['kind'], string>>

const GAME_KINDS: ReadonlySet<OperationSnapshot['kind']> = new Set(['generate', 'preview', 'regenerate'])

/**
 * A line of the last operations: while the game renders, the studio; once done, its reports; a
 * version installed or checked, or the cache cleaned, Versions; two versions compared, the comparator; otherwise (failed, cancelled, interrupted, or
 * running without the game) the collection's page, which says why and what to do.
 */
export function operationRoute(operation: OperationSnapshot): Route | null {
  const { kind, state, collectionId } = operation
  if (state === 'running' && GAME_KINDS.has(kind)) return { screen: 'studio' }
  if (kind === 'install' || kind === 'cache-clean' || kind === 'scan') return { screen: 'versions' }
  // Wave U7 (D-236): a comparison of two versions keeps nothing but its operation: the comparator shows it.
  if (kind === 'compare') return { screen: 'versions-compare' }
  // An export writes no report: its collection's page.
  if (kind === 'export') return collectionId === null ? null : { screen: 'collection', id: collectionId }
  // A pack or mod import writes no report and belongs to no collection: packs and mods are added from a
  // collection's Environment screen, reached from Collections (waves U6A, U6B).
  if (kind === 'pack-import' || kind === 'mod-import') return { screen: 'collections' }
  if (state === 'succeeded') {
    const report = REPORT_KIND[kind]
    return { screen: 'reports', preset: { ...(collectionId === null ? {} : { collectionId }), kinds: [report] } }
  }
  return collectionId === null ? null : { screen: 'collection', id: collectionId }
}

/**
 * Where the button of the main action leads: images waiting and a newer release go to Updates, a
 * generation of the game to the studio, the others to the collection's page (or nowhere: the card
 * has its own buttons).
 */
export function mainActionRoute(action: MainAction): Route | null {
  switch (action.kind) {
    case 'staged':
    case 'new-version':
      return { screen: 'updates', collectionId: action.collectionId }
    case 'running':
      return GAME_KINDS.has(action.operation.kind)
        ? { screen: 'studio' }
        : { screen: 'collection', id: action.collectionId }
    case 'problem':
    case 'recovering':
    case 'ready':
    case 'never-generated':
      return { screen: 'collection', id: action.collectionId }
    case 'interrupted':
      return action.operation.collectionId === null ? null : { screen: 'collection', id: action.operation.collectionId }
    case 'loading':
    case 'library-error':
    case 'library-missing':
    case 'library-not-initialized':
    case 'library-unreadable':
    case 'no-collections':
      return null
  }
}

export type UpdateIndicator =
  /** F-516: a newer stable release than the collection holds; `supported`: a capture agent covers it. */
  | {
      readonly kind: 'new-version'
      readonly collectionId: string
      readonly latest: string
      readonly current: string
      readonly supported: boolean
    }
  /** A preview of the latest release waits in the staging area. */
  | {
      readonly kind: 'preview-pending'
      readonly collectionId: string
      readonly latest: string
      readonly current: string
    }
  /** Images wait in the staging area (a generation, a preview or a regeneration). */
  | { readonly kind: 'staged'; readonly collectionId: string }

/**
 * The indicators of the dashboard, in the order of the collections: for a followed collection
 * behind the latest release, a new version (or its preview waiting); then every other collection
 * with images waiting. Nothing when watch.check is not read: the staging areas alone are said.
 */
export function updateIndicators(watch: WatchCheckOutput | null, rows: readonly CollectionRow[]): UpdateIndicator[] {
  const indicators: UpdateIndicator[] = []
  const covered = new Set<string>()
  for (const item of watch?.collections ?? []) {
    if (item.status !== 'behind' || watch === null) continue
    covered.add(item.id)
    const versions = { collectionId: item.id, latest: watch.latestRelease, current: item.minecraftVersion }
    indicators.push(
      item.previewPending
        ? { kind: 'preview-pending', ...versions }
        : { kind: 'new-version', ...versions, supported: watch.latestSupported },
    )
  }
  for (const row of rows) {
    if (row.facts?.status === 'staged' && !covered.has(row.id)) {
      indicators.push({ kind: 'staged', collectionId: row.id })
    }
  }
  return indicators
}
