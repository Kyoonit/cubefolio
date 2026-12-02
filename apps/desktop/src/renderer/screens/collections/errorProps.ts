// The props an ErrorState takes from an engine error: the translated sentence, the code and the
// technical detail (the engine's message and detail), never the raw English message as the sentence.
import { type IpcError } from '@mas/contracts/ipc'
import { type i18n as I18n } from 'i18next'
import { errorDetail, errorMessage } from '../../shell/errors.ts'

export function errorProps(
  i18n: I18n,
  error: IpcError,
): { readonly description: string; readonly code: string; readonly detail?: string } {
  const detail = errorDetail(i18n, error)
  return { description: errorMessage(i18n, error), code: error.code, ...(detail === undefined ? {} : { detail }) }
}

/** Only the technical detail, for an ErrorState whose sentence is its own (a list that failed to load). */
export function detailProps(i18n: I18n, error: IpcError): { readonly detail?: string } {
  const detail = errorDetail(i18n, error)
  return detail === undefined ? {} : { detail }
}
