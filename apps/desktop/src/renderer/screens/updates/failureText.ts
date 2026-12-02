// Why an element failed, in the user's language (audit UI-02): the engine writes a code and an
// English message; the window says the reason of the code (updates:failureReason.<code>) and keeps
// the code and the message as the engine's detail. A code it does not know is named as the engine's.
import { type i18n as I18n } from 'i18next'

export interface FailureText {
  /** The window has words for this code. */
  readonly known: boolean
  readonly reason: string
  readonly code: string
  readonly message: string
}

export function failureText(i18n: I18n, failure: { readonly code: string; readonly message: string }): FailureText {
  const key = `updates:failureReason.${failure.code}`
  const known = i18n.exists(key)
  return {
    known,
    reason: known ? i18n.t(key) : i18n.t('updates:failureUnknown'),
    code: failure.code,
    message: failure.message,
  }
}
