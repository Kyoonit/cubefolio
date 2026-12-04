// The failure cell of the Updates lists: the reason in the user's language, then the engine's code
// and message in mono, as its detail.
import { useTranslation } from 'react-i18next'
import { breakable } from '../../components/BreakableText.tsx'
import { failureText } from './failureText.ts'

export function FailureReason({ code, message }: { readonly code: string; readonly message: string }) {
  const { i18n } = useTranslation('updates')
  const text = failureText(i18n, { code, message })
  return (
    <span className="mas-cell-stack">
      <span>{text.reason}</span>
      <span className="mas-page__muted mas-page__mono">{breakable(text.code)}</span>
      <span className="mas-page__muted mas-page__mono">{breakable(text.message)}</span>
    </span>
  )
}
