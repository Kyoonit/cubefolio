// Short notices shown over the screens: an operation that ended, a journal the engine replayed, the
// engine that crashed or came back. They hold data, not text: the component translates them
// (no hard-coded string, docs/UI_DESIGN.md, section 5).
import { type EngineStatus, type IpcError, type OperationSnapshot } from '@mas/contracts/ipc'
import { type RecoveryNotice } from './libraryStore.ts'
import { createStore, isoNow, type ReadableStore, type StoreContext } from './store.ts'

export type NotificationTone = 'info' | 'success' | 'warning' | 'error'

export type NotificationContent =
  | { readonly type: 'operation-finished'; readonly operation: OperationSnapshot }
  | { readonly type: 'recovered'; readonly recovery: RecoveryNotice }
  | { readonly type: 'engine-crashed'; readonly status: EngineStatus }
  | { readonly type: 'engine-restarted'; readonly status: EngineStatus }
  | { readonly type: 'error'; readonly source: string; readonly error: IpcError }
  /** A newer version of the application is published (once per version). */
  | { readonly type: 'update-available'; readonly version: string; readonly prerelease: boolean }
  /** The operations that delayed the installation are over: install now? */
  | { readonly type: 'update-install-proposed'; readonly version: string }
  /** Wave U2: the last installation did not finish (once per failure). */
  | { readonly type: 'update-install-failed'; readonly version: string; readonly installedVersion: string }
  /** D-243: a collection was deleted; its folder went to the Recycle Bin (or was already missing). */
  | { readonly type: 'collection-deleted'; readonly name: string; readonly folder: 'recycle-bin' | 'missing' }

export interface AppNotification {
  readonly id: string
  readonly at: string
  readonly tone: NotificationTone
  readonly content: NotificationContent
}

export interface NotificationsStoreState {
  /** Latest first, at most NOTIFICATION_LIMIT. */
  readonly items: readonly AppNotification[]
}

export const NOTIFICATION_LIMIT = 5

export interface NotificationsStore extends ReadableStore<NotificationsStoreState> {
  /** Adds a notice; returns its id. */
  notify(tone: NotificationTone, content: NotificationContent): string
  dismiss(id: string): void
  clear(): void
}

/** The tone of an operation that ended; a check that could not compare every version is a warning. */
export function toneOfOperation(operation: OperationSnapshot): NotificationTone {
  switch (operation.state) {
    case 'succeeded':
      return operation.kind === 'scan' && (operation.result?.failed.length ?? 0) > 0 ? 'warning' : 'success'
    case 'cancelled':
      return 'info'
    case 'interrupted':
      return 'warning'
    case 'failed':
    case 'running':
      return 'error'
  }
}

export function createNotificationsStore(context: StoreContext): NotificationsStore {
  const store = createStore<NotificationsStoreState>({ items: [] })
  let sequence = 0
  return {
    getState: store.getState,
    subscribe: store.subscribe,
    notify(tone, content) {
      sequence += 1
      const notification: AppNotification = { id: `notification-${sequence}`, at: isoNow(context), tone, content }
      store.setState((state) => ({ items: [notification, ...state.items].slice(0, NOTIFICATION_LIMIT) }))
      return notification.id
    },
    dismiss(id) {
      store.setState((state) =>
        state.items.some((item) => item.id === id) ? { items: state.items.filter((item) => item.id !== id) } : state,
      )
    },
    clear() {
      store.setState((state) => (state.items.length === 0 ? state : { items: [] }))
    },
  }
}
