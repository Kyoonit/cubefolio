// Closing the window while operations run (wave 07, section 6.3; docs/UI_DESIGN.md, section 7):
// the close is held and the window asks (`app.closeRequested`); `stop-and-close` stops the engine
// cleanly, game sessions included, then closes; `keep-running` leaves everything as it is. When the
// page cannot answer (crashed, hung, destroyed), a native dialog asks instead (audit #4).
import type { OperationSnapshot } from '@mas/contracts/ipc'

export type CloseAnswer = 'keep-running' | 'stop-and-close'

export interface CloseGuardOptions {
  readonly runningOperations: () => readonly OperationSnapshot[]
  /** Whether the page can receive `app.closeRequested` and answer it: not crashed, hung or destroyed. */
  readonly pageAlive: () => boolean
  /** Sends `app.closeRequested` to the window. */
  readonly askWindow: (operations: readonly OperationSnapshot[]) => void
  /** Asks with a native dialog, when the page cannot. */
  readonly askNatively: (operations: readonly OperationSnapshot[]) => Promise<CloseAnswer>
  /** Stops the engine (and so its game sessions); resolves once its process is gone. */
  readonly stopEngine: () => Promise<void>
  /** Closes the window for good (the close event comes back and is let through). */
  readonly closeWindow: () => void
  readonly log?: (message: string, detail?: unknown) => void
}

export interface CloseGuard {
  /** The window's `close` event: returns true when the close must be prevented. */
  readonly onClose: () => boolean
  readonly answer: (answer: CloseAnswer) => Promise<void>
}

export function createCloseGuard(options: CloseGuardOptions): CloseGuard {
  let allowed = false
  let stopping: Promise<void> | null = null
  let askingNatively = false

  const answer = (choice: CloseAnswer): Promise<void> => {
    if (choice === 'keep-running') return Promise.resolve()
    stopping ??= options
      .stopEngine()
      .catch((error: unknown) => options.log?.('the engine could not be stopped cleanly before closing', error))
      .then(() => {
        allowed = true
        options.closeWindow()
      })
    return stopping
  }

  return {
    onClose() {
      if (allowed) return false
      if (stopping !== null) return true
      const running = options.runningOperations()
      if (running.length === 0) return false
      if (options.pageAlive()) {
        options.askWindow(running)
        return true
      }
      // A dead page would never answer: the question is asked once, natively, until it is answered.
      if (!askingNatively) {
        askingNatively = true
        options.askNatively(running).then(
          (choice) => {
            askingNatively = false
            void answer(choice)
          },
          (error: unknown) => {
            askingNatively = false
            options.log?.('the close could not be asked with a native dialog: it stays held', error)
          },
        )
      }
      return true
    },
    answer,
  }
}
