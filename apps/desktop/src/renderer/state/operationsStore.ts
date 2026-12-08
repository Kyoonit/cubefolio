// Long operations of the engine (generate, integrate, discard, verify, cache-clean, imports of packs and
// mods): started by a command that answers an `op-…` id, then followed through `operation.updated`, each
// event carrying the full snapshot. Snapshots may arrive out of order (an event and an `operations.list` answer
// crossing): an older one never replaces a newer one, and a finished operation never runs again.
import {
  type CacheSelection,
  type IpcError,
  type IpcPayload,
  type OperationSnapshot,
  type OperationStarted,
} from '@mas/contracts/ipc'
import { type IpcOutcome } from '../ipc/ipcClient.ts'
import { type EngineStoreState } from './engineStore.ts'
import { createStore, latestOnly, request, type LoadStatus, type ReadableStore, type StoreContext } from './store.ts'

export interface OperationsStoreState {
  readonly byId: Readonly<Record<string, OperationSnapshot>>
  /** Running operations, oldest first. */
  readonly active: readonly OperationSnapshot[]
  /** Finished operations, latest first, at most RECENT_LIMIT. */
  readonly recent: readonly OperationSnapshot[]
  /** Reading of `operations.list`. */
  readonly listStatus: LoadStatus
  readonly listError: IpcError | null
  /** Cancellations asked and not yet seen to end the operation. */
  readonly cancelling: Readonly<Record<string, true>>
  /** Why an operation could not be cancelled, by operation id. */
  readonly cancelErrors: Readonly<Record<string, IpcError>>
  /** The last operation that could not start, and why. */
  readonly startError: { readonly command: string; readonly error: IpcError } | null
}

export const RECENT_LIMIT = 20
/** Finished operations kept in `byId` (the oldest are forgotten beyond). */
export const KEPT_FINISHED = 100

export interface OperationsStore extends ReadableStore<OperationsStoreState> {
  load(): Promise<void>
  generate(collectionId: string): Promise<IpcOutcome<OperationStarted>>
  /**
   * After the confirmation dialog. `acceptPending` (the collection page, D-245) accepts first what
   * nobody decided on; without it (Updates) only the decided elements are integrated.
   */
  integrateConfirmed(
    collectionId: string,
    options?: { readonly acceptPending: true },
  ): Promise<IpcOutcome<OperationStarted>>
  /** After the confirmation dialog. */
  discardConfirmed(collectionId: string): Promise<IpcOutcome<OperationStarted>>
  verifyCollection(collectionId: string): Promise<IpcOutcome<OperationStarted>>
  verifyLibrary(): Promise<IpcOutcome<OperationStarted>>
  /** After the confirmation dialog. */
  cleanCacheConfirmed(selection: CacheSelection): Promise<IpcOutcome<OperationStarted>>
  /** Exports a collection (wave 09); `replace` only after the confirmation that the previous export is moved aside. */
  exportRun(payload: IpcPayload<'exports.run'>): Promise<IpcOutcome<OperationStarted>>
  /** Keeps a resource pack, a ZIP or a folder the system picker named (wave U6A, D-210). */
  importPack(payload: IpcPayload<'packs.import'>): Promise<IpcOutcome<OperationStarted>>
  /** Keeps Fabric mod jars, chosen in the system picker or dropped on the window (wave U6B, D-220). */
  importMods(payload: IpcPayload<'mods.import'>): Promise<IpcOutcome<OperationStarted>>
  cancel(operationId: string): Promise<IpcOutcome<{ cancelled: boolean }>>
  /** The engine stopped under the running operations: they are marked interrupted at once. */
  markInterrupted(status: NonNullable<EngineStoreState['status']>): void
  dispose(): void
}

const time = (iso: string): number => Date.parse(iso)

/** Whether `next` replaces `current`: a finish always wins over running, otherwise the latest wins. */
export function shouldReplace(current: OperationSnapshot | undefined, next: OperationSnapshot): boolean {
  if (current === undefined) return true
  const currentDone = current.state !== 'running'
  const nextDone = next.state !== 'running'
  if (currentDone && !nextDone) return false
  if (!currentDone && nextDone) return true
  return time(next.updatedAt) >= time(current.updatedAt)
}

/** Recomputes the lists of a new `byId`, and forgets the oldest finished operations. */
function withSnapshots(state: OperationsStoreState, byId: Record<string, OperationSnapshot>): OperationsStoreState {
  const all = Object.values(byId)
  const active = all.filter((item) => item.state === 'running').sort((a, b) => time(a.startedAt) - time(b.startedAt))
  const finished = all
    .filter((item) => item.state !== 'running')
    .sort((a, b) => time(b.finishedAt ?? b.updatedAt) - time(a.finishedAt ?? a.updatedAt))
  for (const old of finished.slice(KEPT_FINISHED)) delete byId[old.id]
  const cancelling = { ...state.cancelling }
  for (const id of Object.keys(cancelling)) if (byId[id]?.state !== 'running') delete cancelling[id]
  return { ...state, byId, active, recent: finished.slice(0, RECENT_LIMIT), cancelling }
}

export function createOperationsStore(context: StoreContext): OperationsStore {
  const store = createStore<OperationsStoreState>({
    byId: {},
    active: [],
    recent: [],
    listStatus: 'idle',
    listError: null,
    cancelling: {},
    cancelErrors: {},
    startError: null,
  })
  const begin = latestOnly()

  function merge(snapshots: readonly OperationSnapshot[]): void {
    store.setState((state) => {
      const byId = { ...state.byId }
      let changed = false
      for (const snapshot of snapshots) {
        if (!shouldReplace(byId[snapshot.id], snapshot)) continue
        byId[snapshot.id] = snapshot
        changed = true
      }
      return changed ? withSnapshots(state, byId) : state
    })
  }

  function started(command: string, outcome: IpcOutcome<OperationStarted>): IpcOutcome<OperationStarted> {
    store.setState((state) => ({ ...state, startError: outcome.ok ? null : { command, error: outcome.error } }))
    return outcome
  }

  const off = context.client.on('operation.updated', (snapshot) => merge([snapshot]))

  return {
    getState: store.getState,
    subscribe: store.subscribe,
    async load() {
      const isLatest = begin()
      store.setState((state) => ({ ...state, listStatus: 'loading', listError: null }))
      const outcome = await request(context, 'operations.list', {})
      if (!isLatest()) return
      if (outcome.ok) merge(outcome.value.operations)
      store.setState((state) => ({
        ...state,
        listStatus: outcome.ok ? 'ready' : 'error',
        listError: outcome.ok ? null : outcome.error,
      }))
    },
    async generate(collectionId) {
      return started('collections.generate', await request(context, 'collections.generate', { id: collectionId }))
    },
    async importPack(payload) {
      return started('packs.import', await request(context, 'packs.import', payload))
    },
    async importMods(payload) {
      return started('mods.import', await request(context, 'mods.import', payload))
    },
    async verifyCollection(collectionId) {
      return started('collections.verify', await request(context, 'collections.verify', { id: collectionId }))
    },
    async integrateConfirmed(collectionId, options) {
      const command = 'collections.integrate'
      return started(command, await request(context, command, { id: collectionId, confirm: true, ...options }))
    },
    async discardConfirmed(collectionId) {
      const command = 'collections.discard'
      return started(command, await request(context, command, { id: collectionId, confirm: true }))
    },
    async verifyLibrary() {
      return started('library.verify', await request(context, 'library.verify', {}))
    },
    async cleanCacheConfirmed(selection) {
      return started('cache.clean', await request(context, 'cache.clean', { selection, confirm: true }))
    },
    async exportRun(payload) {
      return started('exports.run', await request(context, 'exports.run', payload))
    },
    async cancel(operationId) {
      store.setState((state) => {
        const cancelErrors = { ...state.cancelErrors }
        delete cancelErrors[operationId]
        return { ...state, cancelling: { ...state.cancelling, [operationId]: true }, cancelErrors }
      })
      const outcome = await request(context, 'operations.cancel', { operationId })
      store.setState((state) => {
        const stillRunning = state.byId[operationId]?.state === 'running'
        if (outcome.ok && outcome.value.cancelled && stillRunning) return state // the snapshot will end it
        const cancelling = { ...state.cancelling }
        delete cancelling[operationId]
        const cancelErrors = outcome.ok ? state.cancelErrors : { ...state.cancelErrors, [operationId]: outcome.error }
        return { ...state, cancelling, cancelErrors }
      })
      return outcome
    },
    markInterrupted(status) {
      const at = status.since
      const error = {
        code: 'engine-crashed',
        message: status.lastError?.message ?? 'the engine stopped while the operation ran',
        ...(status.lastError?.detail === undefined ? {} : { detail: status.lastError.detail }),
      }
      merge(
        store.getState().active.map((operation) => ({
          ...operation,
          state: 'interrupted',
          updatedAt: at,
          finishedAt: at,
          error,
          result: null,
        })),
      )
    },
    dispose: off,
  }
}

// ---- selectors

export function selectOperation(state: OperationsStoreState, id: string): OperationSnapshot | null {
  return state.byId[id] ?? null
}

/** The operations of one collection, latest first (a new array: read it with shallowEqual). */
export function selectOperationsOf(state: OperationsStoreState, collectionId: string): OperationSnapshot[] {
  return [...state.active, ...state.recent]
    .filter((operation) => operation.collectionId === collectionId)
    .sort((a, b) => time(b.startedAt) - time(a.startedAt))
}

/**
 * The running operation of a collection, if any (one at a time per collection). An export runs beside
 * the others and keeps nothing busy (wave 09): it is not one of them (selectExportOf).
 */
export function selectRunningOf(state: OperationsStoreState, collectionId: string): OperationSnapshot | null {
  return (
    state.active.find((operation) => operation.collectionId === collectionId && operation.kind !== 'export') ?? null
  )
}

/** The running export of a collection, if any (one at a time per collection). */
export function selectExportOf(state: OperationsStoreState, collectionId: string): OperationSnapshot | null {
  return (
    state.active.find((operation) => operation.collectionId === collectionId && operation.kind === 'export') ?? null
  )
}

export function isCancelling(state: OperationsStoreState, operationId: string): boolean {
  return state.cancelling[operationId] === true
}

/** The latest interrupted generation of a collection that nothing replaced since: it can be resumed. */
export function selectResumable(state: OperationsStoreState): OperationSnapshot | null {
  const latest = new Map<string, OperationSnapshot>()
  for (const operation of [...state.recent].reverse()) {
    if (operation.collectionId !== null && operation.kind === 'generate') latest.set(operation.collectionId, operation)
  }
  for (const operation of state.active) {
    if (operation.collectionId !== null && operation.kind !== 'export') latest.delete(operation.collectionId)
  }
  return [...latest.values()].find((operation) => operation.state === 'interrupted') ?? null
}
