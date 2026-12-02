// The rules of the first-run wizard (wave 07, section 6.6), without React: its steps, when the
// licence step may be left (D-06: nothing is downloaded nor launched before the attestation, and
// the wizard cannot be skipped), and what ending it does to the library folder.
import { type LibraryStatus } from '@mas/contracts/ipc'

export const FIRST_RUN_STEPS = ['license', 'library'] as const

/** The licence step is left once the attestation exists, or once the box is ticked (then sent). */
export function canLeaveLicense(attested: boolean, ticked: boolean): boolean {
  return attested || ticked
}

/**
 * What ending the wizard does with the library folder: `init` creates the library there (the folder
 * too when it does not exist), `open` keeps the library found, `wait` while its state is unknown,
 * `choose` when the folder holds something that is not a library (another folder is needed).
 */
export type LibraryFinish = 'init' | 'open' | 'wait' | 'choose'

export function libraryFinishOf(status: LibraryStatus | null): LibraryFinish {
  if (status === null) return 'wait'
  switch (status.state) {
    case 'missing':
    case 'not-initialized':
      return 'init'
    case 'ready':
      return 'open'
    case 'unreadable':
      return 'choose'
  }
}

/** The words of the folder's state on the library step (key in the firstRun namespace). */
export function libraryStateKey(status: LibraryStatus | null): string {
  if (status === null) return 'library.state.reading'
  switch (status.state) {
    case 'missing':
      return 'library.state.missing'
    case 'not-initialized':
      return 'library.state.notInitialized'
    case 'ready':
      return 'library.state.ready'
    case 'unreadable':
      return 'library.state.unreadable'
  }
}
