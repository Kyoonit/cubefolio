// Closing the window while operations run (docs/UI_DESIGN.md, section 7): the main process sends
// `app.closeRequested` with those operations, the window asks the user, then answers
// `app.answerClose`: keep running, or stop the operations cleanly and close.
import { type CLOSE_ANSWERS, type IpcError, type IpcEventPayload, type IpcResult } from '@mas/contracts/ipc'
import { type IpcOutcome } from '../ipc/ipcClient.ts'
import { createStore, request, type ReadableStore, type StoreContext } from './store.ts'

export type CloseAnswer = (typeof CLOSE_ANSWERS)[number]
export type CloseRequest = IpcEventPayload<'app.closeRequested'>

export interface CloseStoreState {
  /** The question to ask; null when the window is not being closed. */
  readonly request: CloseRequest | null
  /** The answer on its way, if any. */
  readonly answering: CloseAnswer | null
  /** The answer could not be sent: the question stays, the user can answer again. */
  readonly error: IpcError | null
}

export interface CloseStore extends ReadableStore<CloseStoreState> {
  answer(answer: CloseAnswer): Promise<IpcOutcome<IpcResult<'app.answerClose'>>>
  dispose(): void
}

export function createCloseStore(context: StoreContext): CloseStore {
  const store = createStore<CloseStoreState>({ request: null, answering: null, error: null })
  const off = context.client.on('app.closeRequested', (event) =>
    store.setState((state) => ({ ...state, request: event, error: null })),
  )
  return {
    getState: store.getState,
    subscribe: store.subscribe,
    async answer(answer) {
      store.setState((state) => ({ ...state, answering: answer, error: null }))
      const outcome = await request(context, 'app.answerClose', { answer })
      store.setState((state) =>
        outcome.ok
          ? { request: null, answering: null, error: null }
          : { ...state, answering: null, error: outcome.error },
      )
      return outcome
    },
    dispose: off,
  }
}
