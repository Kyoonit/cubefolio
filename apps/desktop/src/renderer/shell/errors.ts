// What the window says of an error (docs/UI_DESIGN.md, section 5, rule 6). The engine keeps the
// codes of the contract and of core (`library-missing`, `stale-preview`, `locked`…); the window
// translates the ones it knows (errors namespace, `codes.<code>`) and shows the engine's message
// for any other, so that an unknown code is never hidden behind a vague sentence.
import { type IpcError } from '@mas/contracts/ipc'
import { type i18n as I18n } from 'i18next'

/** The translation key of an error code. */
export function errorKey(code: string): string {
  return `errors:codes.${code}`
}

/** Whether the window has its own words for this code. */
export function isTranslatedError(i18n: I18n, code: string): boolean {
  return i18n.exists(errorKey(code))
}

/** The sentence shown for an error: its translation, or the engine's message for an unknown code. */
export function errorMessage(i18n: I18n, error: IpcError): string {
  return isTranslatedError(i18n, error.code) ? i18n.t(errorKey(error.code)) : error.message
}

/**
 * The technical detail behind the disclosure: the engine's message (when the sentence shown is a
 * translation) and its detail (path, cause), one per line; undefined when there is nothing more.
 */
export function errorDetail(i18n: I18n, error: IpcError): string | undefined {
  const lines = [isTranslatedError(i18n, error.code) ? error.message : null, error.detail ?? null].filter(
    (line): line is string => line !== null && line !== '',
  )
  return lines.length === 0 ? undefined : lines.join('\n')
}
