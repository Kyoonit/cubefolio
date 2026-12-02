// Closing the window while operations run (docs/UI_DESIGN.md, section 7): the question of
// `app.closeRequested`, answered `keep-running` (cancel) or `stop-and-close` (confirm). The
// operations are named; what stopping leaves as it is is said every time.
import { useTranslation } from 'react-i18next'
import { ConfirmDialog } from '../components/ConfirmDialog.tsx'
import { useAppState } from '../state/appStateContext.ts'
import { useStore } from '../state/useStore.ts'
import { errorMessage } from './errors.ts'
import { operationTitle } from './operationText.ts'
import { useNameOf } from './useNameOf.ts'

export function CloseGuard() {
  const app = useAppState()
  const { t, i18n } = useTranslation('shell')
  const { request, answering, error } = useStore(app.closeRequest)
  const nameOf = useNameOf()
  const operations = request?.operations ?? []
  const generating = operations.some((operation) => operation.kind === 'generate')
  return (
    <ConfirmDialog
      open={request !== null}
      title={t('close.title', { count: operations.length })}
      description={
        error === null
          ? t('close.description')
          : `${t('close.description')} ${t('close.failed', { reason: errorMessage(i18n, error) })}`
      }
      affects={operations.map((operation) => operationTitle(i18n, operation, nameOf))}
      untouched={[t('close.untouched.collections'), ...(generating ? [t('close.untouched.resumable')] : [])]}
      confirmLabel={t('close.confirm')}
      cancelLabel={t('close.keepRunning')}
      tone="danger"
      busy={answering === 'stop-and-close'}
      onConfirm={() => void app.closeRequest.answer('stop-and-close')}
      onCancel={() => {
        if (answering === null) void app.closeRequest.answer('keep-running')
      }}
    />
  )
}
