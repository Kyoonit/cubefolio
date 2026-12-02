// The thumbnail queue of the window (thumbnailQueue.ts), one per client so that a screen opened
// again does not ask again what it already knows; its answers about a collection are dropped when
// the library says that collection changed, its failures when the engine is ready again
// (engine.status, the event the engine store follows). `useThumbnails` gives the address (or the absence) of
// each thumbnail, redrawn at most once per animation frame (batchedSubscribe); `useWantThumbnails`
// says which ones a part of the screen shows.
import { type IpcClient } from '../../ipc/ipcClient.ts'
import { useCallback, useEffect, useId, useSyncExternalStore } from 'react'
import { useAppState } from '../../state/appStateContext.ts'
import { batchedSubscribe, ThumbnailQueue, type ThumbnailRef, type ThumbnailState } from './thumbnailQueue.ts'

const queues = new WeakMap<IpcClient, ThumbnailQueue>()
const framed = new WeakMap<ThumbnailQueue, (listener: () => void) => () => void>()

/** The subscription of the screens to a queue: one redraw per animation frame at most. */
function framedSubscribe(queue: ThumbnailQueue): (listener: () => void) => () => void {
  let subscribe = framed.get(queue)
  if (subscribe === undefined) {
    subscribe = batchedSubscribe(queue.subscribe)
    framed.set(queue, subscribe)
  }
  return subscribe
}

export function thumbnailQueueOf(client: IpcClient): ThumbnailQueue {
  let queue = queues.get(client)
  if (queue === undefined) {
    const created = new ThumbnailQueue(async (ref) => {
      const outcome = await client.call('thumbnails.ensure', ref)
      return outcome.ok ? outcome.value.state : 'failed'
    })
    client.on('library.changed', ({ collectionIds }) => created.forget(collectionIds))
    client.on('library.recovered', ({ collectionId }) => created.forget([collectionId]))
    // The engine ready again (started, restarted after a crash): what failed meanwhile is asked again.
    let engineReady = false
    client.on('engine.status', ({ state }) => {
      if (state === 'ready' && !engineReady) created.retryFailed()
      engineReady = state === 'ready'
    })
    queues.set(client, created)
    queue = created
  }
  return queue
}

/** What a cell draws: a skeleton while asked, the thumbnail, or why there is none. */
export type ThumbnailView =
  | { readonly kind: 'pending' }
  | { readonly kind: 'ready'; readonly src: string | null }
  | { readonly kind: 'missing' }
  | { readonly kind: 'unavailable' }

export interface Thumbnails {
  readonly queue: ThumbnailQueue
  readonly viewOf: (ref: ThumbnailRef) => ThumbnailView
}

export function viewOfState(state: ThumbnailState | undefined, src: () => string | null): ThumbnailView {
  switch (state) {
    case undefined:
    case 'pending':
      return { kind: 'pending' }
    case 'ready':
      return { kind: 'ready', src: src() }
    case 'missing-source':
      return { kind: 'missing' }
    // `stale`: no element has this image any more (the index changed): the grid reads again.
    case 'stale':
    case 'failed':
      return { kind: 'unavailable' }
  }
}

export function useThumbnails(): Thumbnails {
  const app = useAppState()
  const queue = thumbnailQueueOf(app.client)
  // The answers of one frame re-render the parts that read the queue once.
  const revision = useSyncExternalStore(framedSubscribe(queue), queue.getRevision, queue.getRevision)
  const viewOf = useCallback(
    (ref: ThumbnailRef): ThumbnailView =>
      viewOfState(revision >= 0 ? queue.stateOf(ref) : undefined, () =>
        app.images.thumbnail(ref.collectionId, ref.sha256),
      ),
    [app.images, queue, revision],
  )
  return { queue, viewOf }
}

/** Says which thumbnails this part of the screen shows; released when it goes. */
export function useWantThumbnails(refs: readonly ThumbnailRef[], name: string): void {
  const app = useAppState()
  const queue = thumbnailQueueOf(app.client)
  const id = useId()
  const consumer = `${name}${id}`
  const key = refs.map((ref) => `${ref.collectionId}/${ref.sha256}`).join(' ')
  useEffect(() => {
    queue.want(
      consumer,
      key === ''
        ? []
        : key.split(' ').map((part) => {
            const slash = part.indexOf('/')
            return { collectionId: part.slice(0, slash), sha256: part.slice(slash + 1) }
          }),
    )
  }, [queue, consumer, key])
  useEffect(() => () => queue.release(consumer), [queue, consumer])
}
