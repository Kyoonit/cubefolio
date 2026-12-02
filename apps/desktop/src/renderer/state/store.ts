// A minimal store: one immutable state, replaced by setState, read by getState, watched by
// subscribe. No library (wave 07, section 7): React reads it through useStore (useSyncExternalStore).
import { type IpcCommandName, type IpcError, type IpcPayload, type IpcResult } from '@mas/contracts/ipc'
import { type IpcClient, type IpcOutcome } from '../ipc/ipcClient.ts'

// Function properties, not methods: they are passed around unbound (useSyncExternalStore).
export interface ReadableStore<S> {
  readonly getState: () => S
  /** The listener runs after every change of the state; returns the unsubscribe. */
  readonly subscribe: (listener: () => void) => () => void
}

export interface Store<S> extends ReadableStore<S> {
  /** Replaces the state; listeners run only when the new state is another object. */
  readonly setState: (next: S | ((previous: S) => S)) => void
}

export function createStore<S>(initial: S): Store<S> {
  let state = initial
  const listeners = new Set<() => void>()
  return {
    getState: () => state,
    setState(next) {
      const value = typeof next === 'function' ? (next as (previous: S) => S)(state) : next
      if (Object.is(value, state)) return
      state = value
      for (const listener of [...listeners]) listener()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

// ---------------------------------------------------------------------------------------------
// What a store reads from the engine

export type LoadStatus = 'idle' | 'loading' | 'ready' | 'error'

/**
 * A value read from the engine. `data` is the last value read: it is kept while the value is read
 * again (`loading`) and after a failed read (`error`), so that a screen can keep showing it.
 */
export interface Loadable<T> {
  readonly status: LoadStatus
  readonly data: T | null
  readonly error: IpcError | null
}

const IDLE: Loadable<never> = Object.freeze({ status: 'idle', data: null, error: null })

export function idle<T>(): Loadable<T> {
  return IDLE
}

export function loading<T>(previous: Loadable<T>): Loadable<T> {
  return { status: 'loading', data: previous.data, error: null }
}

export function loaded<T>(data: T): Loadable<T> {
  return { status: 'ready', data, error: null }
}

export function failed<T>(previous: Loadable<T>, error: IpcError): Loadable<T> {
  return { status: 'error', data: previous.data, error }
}

/**
 * Keeps only the latest of overlapping reads: `begin()` returns a check that stays true until the
 * next `begin()`. A slow answer to an older read never overwrites a newer one.
 */
export function latestOnly(): () => () => boolean {
  let generation = 0
  return () => {
    generation += 1
    const mine = generation
    return () => mine === generation
  }
}

/** Shared by every store: the client, the clock and where IPC errors are reported. */
export interface StoreContext {
  readonly client: IpcClient
  readonly now: () => Date
  /** Told of every IPC error a store met (the activity band lists them). */
  readonly onError?: (source: string, error: IpcError) => void
}

export function isoNow(context: StoreContext): string {
  return context.now().toISOString()
}

/** Sends a command; a failure is reported to `onError` and comes back as an outcome, never thrown. */
export async function request<C extends IpcCommandName>(
  context: StoreContext,
  command: C,
  payload: IpcPayload<C>,
): Promise<IpcOutcome<IpcResult<C>>> {
  const outcome = await context.client.call(command, payload)
  if (!outcome.ok) context.onError?.(command, outcome.error)
  return outcome
}
