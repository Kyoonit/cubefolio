// What the context bar says of the library folder: its state as a badge (colour, icon and words).
import { type StatusKind } from '../components/StatusBadge.tsx'
import { type LibraryStoreState } from '../state/libraryStore.ts'

export interface LibraryBadge {
  readonly status: StatusKind
  /** Key in the shell namespace. */
  readonly key: string
  /** Collections of a ready library. */
  readonly count?: number
}

export function libraryBadgeOf(library: LibraryStoreState): LibraryBadge {
  const status = library.status.data
  if (status === null) {
    return library.status.status === 'error'
      ? { status: 'error', key: 'context.state.unknown' }
      : { status: 'idle', key: 'context.state.reading' }
  }
  switch (status.state) {
    case 'ready':
      return { status: 'ok', key: 'context.state.ready', count: status.collections ?? 0 }
    case 'not-initialized':
      return { status: 'warning', key: 'context.state.notInitialized' }
    case 'missing':
      return { status: 'error', key: 'context.state.missing' }
    case 'unreadable':
      return { status: 'error', key: 'context.state.unreadable' }
  }
}
