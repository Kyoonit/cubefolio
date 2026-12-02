// The confirmation of "Install and restart" (audit UI-08, docs/UI_DESIGN.md, section 5, rule 5):
// the window closes as soon as the installation starts, so it is said first, with what stays as it
// is. Shared by Settings › Updates and the notice that proposes the installation.
import { useTranslation } from 'react-i18next'
import { ConfirmDialog } from '../components/ConfirmDialog.tsx'
import { useAppState } from '../state/appStateContext.ts'
import { useStore } from '../state/useStore.ts'

export interface InstallConfirmProps {
  readonly open: boolean
  /** Called once the installation was asked for (it may still be refused: the store says why). */
  readonly onInstalled: () => void
  readonly onCancel: () => void
}

export function InstallConfirm({ open, onInstalled, onCancel }: InstallConfirmProps) {
  const app = useAppState()
  const { t } = useTranslation('shell')
  const version = useStore(app.appUpdate, (state) => state.state.data?.available?.version ?? null)
  const pending = useStore(app.appUpdate, (state) => state.pending)
  return (
    <ConfirmDialog
      open={open}
      title={version === null ? t('installConfirm.titleUnknown') : t('installConfirm.title', { version })}
      description={t('installConfirm.description')}
      affects={[t('installConfirm.affects.closes'), t('installConfirm.affects.replaces')]}
      untouched={[t('installConfirm.untouched.library'), t('installConfirm.untouched.settings')]}
      confirmLabel={t('installConfirm.confirm')}
      cancelLabel={t('common:actions.cancel')}
      busy={pending === 'install-now'}
      onConfirm={() => void app.appUpdate.install('now').then(onInstalled)}
      onCancel={onCancel}
    />
  )
}
