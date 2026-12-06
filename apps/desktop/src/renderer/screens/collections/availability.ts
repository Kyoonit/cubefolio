// Why an action of a collection is not offered, in the user's language. The engine decides
// (`collections.get` → `unavailable`, in English, apps/desktop/src/engine/collectionCommands.ts);
// the window finds the known cause again, in the engine's order of precedence, and falls back to the
// engine's own words for a cause it does not know. A running operation is read live from the
// operations store: the detail is read again only when the library changes.
import { type CollectionDetail, type OperationSnapshot } from '@mas/contracts/ipc'

export type CollectionAction = keyof CollectionDetail['unavailable']

export const COLLECTION_ACTIONS: readonly CollectionAction[] = [
  'generate',
  'verify',
  'rename',
  'duplicate',
  'integrate',
  'discard',
  'delete',
]

const WRITE_ACTIONS: ReadonlySet<CollectionAction> = new Set([
  'generate',
  'rename',
  'duplicate',
  'integrate',
  'discard',
])
const FROZEN_ACTIONS: ReadonlySet<CollectionAction> = new Set(['generate', 'rename', 'integrate', 'discard'])

export type ReasonKey =
  | 'running'
  | 'libraryVerify'
  | 'problem'
  | 'recovering'
  | 'frozen'
  | 'staged'
  | 'generated'
  | 'unsupported'
  | 'license'
  | 'nothingStaged'
  | 'previewUnreadable'
  | 'previewOtherRevision'
  | 'previewInterrupted'
  | 'previewIntegrated'

export type UnavailableReason =
  /** Key under `collections:unavailable.`, with its values. */
  | { readonly kind: 'key'; readonly key: ReasonKey; readonly values: Readonly<Record<string, string | number>> }
  /** A cause the window does not know: the engine's words, as they are. */
  | { readonly kind: 'engine'; readonly message: string }

export interface AvailabilityContext {
  /** The operation running on this collection, or a verification of the whole library. */
  readonly running: OperationSnapshot | null
  readonly licensed: boolean
  /** Whether a capture agent is built for the collection's version; null while versions.list is unknown. */
  readonly supported: boolean | null
}

const key = (name: ReasonKey, values: Record<string, string | number> = {}): UnavailableReason => ({
  kind: 'key',
  key: name,
  values,
})

/** The images of the staging area can be integrated as they are (the engine offers integrate). */
export function isIntegrable(detail: CollectionDetail): boolean {
  return detail.staged?.plan?.status === 'staged' && detail.unavailable.integrate === undefined
}

/** Why `action` is not offered; null when it is. */
export function unavailableReason(
  action: CollectionAction,
  detail: CollectionDetail,
  context: AvailabilityContext,
): UnavailableReason | null {
  if (context.running !== null) {
    return context.running.collectionId === null ? key('libraryVerify') : key('running')
  }
  const engine = detail.unavailable[action]
  if (engine === undefined) return null
  const manifest = detail.show.collection
  const status = detail.facts.status
  if (WRITE_ACTIONS.has(action) && status === 'problem') return key('problem')
  // D-243: a cut transaction is settled before a deletion too (a frozen or unreadable collection can be deleted).
  if ((WRITE_ACTIONS.has(action) || action === 'delete') && (status === 'recovering' || detail.show.transactionOpen))
    return key('recovering')
  if (manifest.frozen && FROZEN_ACTIONS.has(action)) return key('frozen')
  if (action === 'generate') {
    if (detail.staged?.plan?.status === 'staged') return key('staged')
    if (manifest.revision > 0) return key('generated', { id: manifest.id, revision: manifest.revision })
    if (context.supported === false) return key('unsupported', { version: manifest.minecraftVersion })
    if (context.supported === true && !context.licensed) return key('license')
  }
  if (action === 'integrate' || action === 'discard') {
    if (detail.show.staged.length === 0) return key('nothingStaged')
    if (action === 'integrate') {
      const plan = detail.staged?.plan ?? null
      if (plan === null) return key('previewUnreadable')
      if (plan.status === 'integrated') return key('previewIntegrated')
      return plan.status === 'staged' ? key('previewOtherRevision') : key('previewInterrupted')
    }
  }
  return { kind: 'engine', message: engine }
}

/**
 * The actions the detail shows at all. A frozen collection never offers to generate or rename it
 * (its banner says why); a collection never generated has nothing to verify; integrate and discard
 * appear with the staged images only. Delete is always shown (D-243), a frozen collection included.
 */
export function visibleActions(detail: CollectionDetail): CollectionAction[] {
  const frozen = detail.show.collection.frozen
  const empty = detail.facts.status === 'empty' || detail.show.collection.revision === 0
  const staged = detail.show.staged.length > 0
  return COLLECTION_ACTIONS.filter((action) => {
    if (frozen && (action === 'generate' || action === 'rename')) return false
    if (empty && action === 'verify') return false
    if ((action === 'integrate' || action === 'discard') && !staged) return false
    return true
  })
}

/**
 * The operation that keeps a collection busy: its own, or a verification of the whole library. An
 * export only reads the collection and runs beside the others (wave 09): it keeps nothing busy.
 */
export function runningFor(active: readonly OperationSnapshot[], collectionId: string): OperationSnapshot | null {
  return (
    active.find((operation) => operation.collectionId === collectionId && operation.kind !== 'export') ??
    active.find((operation) => operation.kind === 'verify' && operation.collectionId === null) ??
    null
  )
}
