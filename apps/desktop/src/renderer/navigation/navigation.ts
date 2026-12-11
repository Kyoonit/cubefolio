// Where the window is, and how a screen goes elsewhere (waves 07 and 08). The shell (App.tsx) holds
// the route and provides it; a screen reads it and navigates through useNavigation(). No address
// bar and no history beyond `back`: the window is an application, not a site. A route may carry
// what a screen opens with (a filter of the explorer, a collection of Updates): the dashboard and
// the other screens lead to a filtered screen this way.
import type { ExplorerFilters, ReportResult } from '@mas/contracts/ipc'
import type { ReportKind } from '@mas/contracts'
import { createContext, useContext } from 'react'
import type { SectionId } from '../layout/sections.ts'
import type { DifferenceOrder } from '../state/byDifference.ts'

/** What the explorer opens with; everything optional, the store keeps what the user changes. */
export interface ExplorerPreset {
  readonly text?: string
  readonly filters?: ExplorerFilters
  /** The entity gallery (F-515): entities only, by group, variants folded. */
  readonly entities?: boolean
  /** An element to select and show in the inspector. */
  readonly key?: string
}

/** One image of an element in a collection, for the comparison. */
export interface ElementRef {
  readonly collectionId: string
  readonly key: string
}

/** What the list of reports opens with. */
export interface ReportsPreset {
  readonly collectionId?: string
  readonly kinds?: readonly ReportKind[]
  readonly results?: readonly ReportResult[]
}

/** The sections of Settings, in their order on the page (each one is `#settings-<id>`). */
export const SETTINGS_SECTIONS = [
  'library',
  'rendering',
  'game',
  'license',
  'cache',
  'exports',
  'updates',
  'appearance',
  'folders',
  'about',
] as const
export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]

/** Brings a section of Settings to the top of the page (its scroll margin keeps it under the bars). */
export function scrollToSection(id: SettingsSectionId): void {
  document.getElementById(`settings-${id}`)?.scrollIntoView({ block: 'start' })
}

export type Route =
  | { readonly screen: 'dashboard' }
  | { readonly screen: 'collections' }
  | { readonly screen: 'collection-new' }
  | { readonly screen: 'collection'; readonly id: string }
  /** The resource packs of a collection, their compatibility and their conflicts (wave U6A). */
  | { readonly screen: 'environment'; readonly collectionId: string }
  /** The sources of one element of a collection drawn with packs, and its vanilla twin (wave U6A, D-218). */
  | { readonly screen: 'environment-asset'; readonly collectionId: string; readonly key: string }
  /** Settings; with a section, the page opens on it (the title bar's update indicator, wave U2). */
  | { readonly screen: 'settings'; readonly section?: SettingsSectionId }
  /** The explorer of a collection; null opens the current collection (or the first one). */
  | { readonly screen: 'explorer'; readonly collectionId: string | null; readonly preset?: ExplorerPreset }
  /** Two images of the same element (two collections, or two variants) in the comparator. */
  | { readonly screen: 'compare'; readonly left: ElementRef; readonly right: ElementRef }
  /** The images of one element across every collection, in the order of the versions (F-514). */
  | { readonly screen: 'element-history'; readonly id: string; readonly variant: string | null }
  | { readonly screen: 'versions' }
  /**
   * The comparator of any two versions or snapshots (wave U7, D-236): it opens on the latest release and
   * the release before it (nothing starts before the confirmation).
   */
  | { readonly screen: 'versions-compare' }
  | { readonly screen: 'studio' }
  /** The full journal of a game session, on its own page; null: the latest session. */
  | { readonly screen: 'studio-log'; readonly sessionId: string | null }
  /** Updates of the collections; with a collection, its state, its plan and its actions. */
  | { readonly screen: 'updates'; readonly collectionId: string | null }
  /**
   * The review of the staged elements of a collection, with the comparator; with an order (D-249), the
   * one the plan's list was shown in.
   */
  | {
      readonly screen: 'update-review'
      readonly collectionId: string
      readonly elementKey?: string
      readonly order?: DifferenceOrder
    }
  | { readonly screen: 'reports'; readonly preset?: ReportsPreset }
  | { readonly screen: 'report'; readonly collectionId: string; readonly reportId: string }

export type RouteOf<S extends Route['screen']> = Extract<Route, { readonly screen: S }>

export interface Navigation {
  readonly route: Route
  navigate(route: Route): void
  /** The previous route, or the dashboard when there is none. */
  back(): void
}

export const NavigationContext = createContext<Navigation | null>(null)

export function useNavigation(): Navigation {
  const navigation = useContext(NavigationContext)
  if (navigation === null) throw new Error('useNavigation needs a NavigationContext provider (App.tsx)')
  return navigation
}

/** The section of the rail a route belongs to. */
export function sectionOf(route: Route): SectionId {
  switch (route.screen) {
    case 'dashboard':
      return 'dashboard'
    case 'collections':
    case 'collection-new':
    case 'collection':
    case 'environment':
    case 'environment-asset':
      return 'collections'
    case 'settings':
      return 'settings'
    case 'explorer':
    case 'compare':
    case 'element-history':
      return 'explorer'
    case 'versions':
    case 'versions-compare':
      return 'versions'
    case 'studio':
    case 'studio-log':
      return 'rendering'
    case 'updates':
    case 'update-review':
      return 'updates'
    case 'reports':
    case 'report':
      return 'reports'
  }
}

/** A text that is the same for two equal routes, whatever the order of their fields. */
export function routeKey(route: Route): string {
  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical)
    if (value !== null && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value)
          .filter(([, item]) => item !== undefined)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([key, item]) => [key, canonical(item)]),
      )
    }
    return value
  }
  return JSON.stringify(canonical(route))
}
