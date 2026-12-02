// The notes of a finished export in the user's language (audit UI-02): the engine writes each
// warning in English and, since 29/11/2026, as a code and values in the same order (warningDetails,
// EXPORT_WARNING_CODES). The window says the code; a warning without a code, with a code it does not
// know or with unexpected values is the engine's sentence, shown as such.
import { type ExportRunOutput, type ExportWarning, isBuiltInExportProfileName } from '@mas/contracts'
import { type i18n as I18n } from 'i18next'

export type ExportWarningLine =
  | { readonly kind: 'text'; readonly text: string }
  /** The engine's sentence, as it is. */
  | { readonly kind: 'engine'; readonly message: string }

/** The name of a profile as the window shows it: a built-in one has a translated label. */
const profileName = (i18n: I18n, name: string): string =>
  isBuiltInExportProfileName(name) ? i18n.t(`exports:profiles.builtIn.${name}.label`) : name

function says(i18n: I18n, detail: ExportWarning | undefined): string | null {
  if (detail?.code !== 'left-out') return null
  const { count, profile } = detail.params
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) return null
  if (typeof profile !== 'string' || profile.length === 0) return null
  return i18n.t('exports:result.warning.left-out', { count, profile: profileName(i18n, profile) })
}

export function exportWarnings(
  i18n: I18n,
  run: Pick<ExportRunOutput, 'warnings' | 'warningDetails'>,
): ExportWarningLine[] {
  // The details describe the warnings one to one, or not at all (an older engine).
  const details = run.warningDetails?.length === run.warnings.length ? run.warningDetails : []
  return run.warnings.map((message, position) => {
    const text = says(i18n, details[position])
    return text === null ? { kind: 'engine', message } : { kind: 'text', text }
  })
}
