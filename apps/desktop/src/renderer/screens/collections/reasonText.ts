// The words of a reason or of a line of the screens' logic, in the user's language.
import { type TFunction } from 'i18next'
import { type UnavailableReason } from './availability.ts'
import { type Line } from './generationLogic.ts'

/** A known cause in the user's language; an unknown one in the engine's words. */
export function reasonText(t: TFunction, reason: UnavailableReason): string {
  return reason.kind === 'key' ? t(`collections:unavailable.${reason.key}`, reason.values) : reason.message
}

export function lineText(t: TFunction, line: Line): string {
  return t(`collections:${line.key}`, line.values)
}

/** The `error` prop of a field: present only when the field has an error. */
export function errorOf(t: TFunction, line: Line | undefined): { readonly error?: string } {
  return line === undefined ? {} : { error: lineText(t, line) }
}
