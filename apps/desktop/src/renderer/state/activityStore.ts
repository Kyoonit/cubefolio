// The activity band (docs/UI_DESIGN.md, section 2): running and finished operations, journals the
// engine replayed or undid, engine incidents, and the IPC errors the stores met. Operations come
// from the operations store; the rest is recorded here. Entries are data, the band translates them.
import { type EngineStatus, type IpcError, type OperationSnapshot } from '@mas/contracts/ipc'
import { isEngineStop, type EngineStoreState } from './engineStore.ts'
import { type LibraryStoreState, type RecoveryNotice } from './libraryStore.ts'
import { type OperationsStoreState } from './operationsStore.ts'
import { createStore, isoNow, type ReadableStore, type StoreContext } from './store.ts'

export type ActivityEntry =
  | { readonly kind: 'operation'; readonly id: string; readonly at: string; readonly operation: OperationSnapshot }
  | { readonly kind: 'recovery'; readonly id: string; readonly at: string; readonly recovery: RecoveryNotice }
  | {
      readonly kind: 'engine'
      readonly id: string
      readonly at: string
      /** `crashed`, or `ready` again after a crash. */
      readonly status: EngineStatus
    }
  | {
      readonly kind: 'error'
      readonly id: string
      readonly at: string
      /** The command or event that failed. */
      readonly source: string
      readonly error: IpcError
      /** The same error met again in a row is counted, not repeated. */
      readonly count: number
    }

export interface ActivityStoreState {
  /** Latest first. */
  readonly entries: readonly ActivityEntry[]
  readonly running: number
  readonly errors: number
}

/** Entries other than operations kept (the oldest are forgotten beyond). */
export const ACTIVITY_LIMIT = 50

export interface ActivityStore extends ReadableStore<ActivityStoreState> {
  reportError(source: string, error: IpcError): void
  /** Hides an entry; a running operation cannot be hidden. */
  dismiss(id: string): void
  /** Hides every entry that is not a running operation. */
  clear(): void
  dispose(): void
}

interface Sources {
  readonly operations: ReadableStore<OperationsStoreState>
  readonly library: ReadableStore<LibraryStoreState>
  readonly engine: ReadableStore<EngineStoreState>
}

type OwnEntry = Exclude<ActivityEntry, { kind: 'operation' }>

export function createActivityStore(context: StoreContext, sources: Sources): ActivityStore {
  let own: OwnEntry[] = []
  const hidden = new Set<string>()
  let sequence = 0
  const nextId = (prefix: string): string => {
    sequence += 1
    return `${prefix}-${sequence}`
  }

  function build(): ActivityStoreState {
    const operations = sources.operations.getState()
    const operationEntries: ActivityEntry[] = [...operations.active, ...operations.recent]
      .filter((operation) => operation.state === 'running' || !hidden.has(`operation:${operation.id}`))
      .map((operation) => ({ kind: 'operation', id: `operation:${operation.id}`, at: operation.updatedAt, operation }))
    const entries = [...operationEntries, ...own].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    return {
      entries,
      running: operations.active.length,
      errors: own.filter((entry) => entry.kind === 'error').length,
    }
  }

  const store = createStore<ActivityStoreState>(build())
  const rebuild = (): void => store.setState(build())
  const record = (entry: OwnEntry): void => {
    own = [entry, ...own].slice(0, ACTIVITY_LIMIT)
    rebuild()
  }

  const offOperations = sources.operations.subscribe(rebuild)

  let seenRecoveries = new Set(sources.library.getState().recoveries.map((notice) => notice.id))
  const offLibrary = sources.library.subscribe(() => {
    const recoveries = sources.library.getState().recoveries
    for (const notice of [...recoveries].reverse()) {
      if (!seenRecoveries.has(notice.id))
        record({ kind: 'recovery', id: notice.id, at: notice.receivedAt, recovery: notice })
    }
    seenRecoveries = new Set(recoveries.map((notice) => notice.id))
  })

  let lastEngineState = sources.engine.getState().status?.state ?? null
  const offEngine = sources.engine.subscribe(() => {
    const status = sources.engine.getState().status
    if (status === null || status.state === lastEngineState) return
    const previous = lastEngineState
    lastEngineState = status.state
    const wasDown = previous === 'crashed' || previous === 'restarting' || previous === 'stopped'
    if (isEngineStop(previous, status.state) || (status.state === 'ready' && wasDown)) {
      record({ kind: 'engine', id: nextId('engine'), at: status.since, status })
    }
  })

  return {
    getState: store.getState,
    subscribe: store.subscribe,
    reportError(source, error) {
      const [first] = own
      if (first?.kind === 'error' && first.source === source && first.error.code === error.code) {
        own = [{ ...first, at: isoNow(context), error, count: first.count + 1 }, ...own.slice(1)]
        rebuild()
        return
      }
      record({ kind: 'error', id: nextId('error'), at: isoNow(context), source, error, count: 1 })
    },
    dismiss(id) {
      const before = own.length
      own = own.filter((entry) => entry.id !== id)
      if (own.length === before) {
        const operation = store.getState().entries.find((entry) => entry.id === id)
        if (operation?.kind !== 'operation' || operation.operation.state === 'running') return
        hidden.add(id)
      }
      rebuild()
    },
    clear() {
      own = []
      for (const entry of store.getState().entries) {
        if (entry.kind === 'operation' && entry.operation.state !== 'running') hidden.add(entry.id)
      }
      rebuild()
    },
    dispose() {
      offOperations()
      offLibrary()
      offEngine()
    },
  }
}
