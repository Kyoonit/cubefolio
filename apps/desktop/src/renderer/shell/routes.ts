// The route state of the window (navigation/navigation.ts): where it is and where `back` returns.
// Pure, so the rules are tested without React: navigating to the route shown changes nothing, the
// history is bounded, `back` without history returns to the dashboard.
import { SECTION_IDS, type SectionId } from '../layout/sections.ts'
import { routeKey, type Route } from '../navigation/navigation.ts'

export interface RouteState {
  readonly route: Route
  /** Routes left, oldest first. */
  readonly history: readonly Route[]
}

export type RouteAction = { readonly type: 'navigate'; readonly route: Route } | { readonly type: 'back' }

export const HISTORY_LIMIT = 30

const DASHBOARD: Route = { screen: 'dashboard' }

export const INITIAL_ROUTE_STATE: RouteState = { route: DASHBOARD, history: [] }

/** The sections whose screens are delivered (rule: no button that does nothing): all eight since wave 08. */
export const AVAILABLE_SECTIONS = SECTION_IDS

/** Two routes are the same when they show the same screen with the same fields. */
export function sameRoute(a: Route, b: Route): boolean {
  return a.screen === b.screen && routeKey(a) === routeKey(b)
}

export function routeReducer(state: RouteState, action: RouteAction): RouteState {
  switch (action.type) {
    case 'navigate':
      if (sameRoute(state.route, action.route)) return state
      return { route: action.route, history: [...state.history, state.route].slice(-HISTORY_LIMIT) }
    case 'back': {
      const previous = state.history.at(-1)
      if (previous === undefined) return sameRoute(state.route, DASHBOARD) ? state : { route: DASHBOARD, history: [] }
      return { route: previous, history: state.history.slice(0, -1) }
    }
  }
}

/** The route a rail button opens. */
export function routeOfSection(section: SectionId): Route {
  switch (section) {
    case 'dashboard':
      return { screen: 'dashboard' }
    case 'collections':
      return { screen: 'collections' }
    case 'settings':
      return { screen: 'settings' }
    case 'explorer':
      return { screen: 'explorer', collectionId: null }
    case 'versions':
      return { screen: 'versions' }
    case 'rendering':
      return { screen: 'studio' }
    case 'updates':
      return { screen: 'updates', collectionId: null }
    case 'reports':
      return { screen: 'reports' }
  }
}
