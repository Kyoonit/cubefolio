// React's view of a store. The selection is cached per state, so a selector that builds a new
// array or object (a filter, a count) does not re-render forever: with `isEqual` (shallowEqual for
// arrays and flat objects), a selection equal to the previous one keeps the previous reference.
import { useCallback, useRef, useSyncExternalStore } from 'react'
import { type ReadableStore } from './store.ts'

const identity = <T>(value: T): T => value

export function useStore<S>(store: ReadableStore<S>): S
export function useStore<S, T>(
  store: ReadableStore<S>,
  selector: (state: S) => T,
  isEqual?: (previous: T, next: T) => boolean,
): T
export function useStore<S, T>(
  store: ReadableStore<S>,
  selector: (state: S) => T = identity as (state: S) => T,
  isEqual: (previous: T, next: T) => boolean = Object.is,
): T {
  const cache = useRef<{ readonly state: S; readonly selector: (state: S) => T; readonly value: T } | null>(null)
  const getSnapshot = useCallback((): T => {
    const state = store.getState()
    const cached = cache.current
    if (cached !== null && cached.state === state && cached.selector === selector) return cached.value
    const value = selector(state)
    const kept = cached !== null && isEqual(cached.value, value) ? cached.value : value
    cache.current = { state, selector, value: kept }
    return kept
  }, [store, selector, isEqual])
  return useSyncExternalStore(store.subscribe, getSnapshot, getSnapshot)
}

/** Equal arrays (same items, same order) or flat objects (same keys, same values). */
export function shallowEqual<T>(a: T, b: T): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const keysA = Object.keys(a)
  const keysB = Object.keys(b)
  if (keysA.length !== keysB.length) return false
  return keysA.every(
    (key) =>
      Object.hasOwn(b, key) && Object.is((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]),
  )
}
