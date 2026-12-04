// A failed installation (wave U2): the installer was started, and at the next start the installed
// version had not changed. Says which version did not install, that the one installed still works
// and that the library, the collections and the settings were not touched, then what the installer
// wrote about the attempt (or that it wrote nothing). The page grows with the lines: no inner scroll.
// Pure: the caller says what the three buttons ask for.
import { type UpdateInstallFailure } from '@mas/contracts/ipc'
import { ExternalLink, FileText, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { PRODUCT } from '../../../../shared/product.ts'
import { Button } from '../../../components/Button.tsx'
import { StatusBadge } from '../../../components/StatusBadge.tsx'
import { formatDateTime } from '../../../shell/format.ts'

export interface InstallFailurePanelProps {
  readonly failure: UpdateInstallFailure
  /** "Dismiss" was sent and not yet answered. */
  readonly dismissing: boolean
  readonly onOpenLog: () => void
  readonly onOpenReleasePage: () => void
  readonly onDismiss: () => void
}

export function InstallFailurePanel({
  failure,
  dismissing,
  onOpenLog,
  onOpenReleasePage,
  onDismiss,
}: InstallFailurePanelProps) {
  const { t, i18n } = useTranslation('settings')
  const lines = failure.installerLines
  return (
    <div className="mas-updates__failure" data-testid="updates-install-failure">
      <p className="mas-updates__line">
        <StatusBadge status="warning">{t('updates.failure.badge')}</StatusBadge>
        <span className="mas-updates__headline">{t('updates.failure.title', { version: failure.version })}</span>
      </p>
      <p className="mas-panel__text">
        {t(`updates.failure.started.${failure.via}`, { time: formatDateTime(failure.startedAt, i18n.language) })}
      </p>
      <p className="mas-panel__text">
        {t('updates.failure.still', { product: PRODUCT.name, version: failure.installedVersion })}
      </p>
      <p className="mas-panel__text">{t('updates.failure.untouched')}</p>
      {lines.length > 0 ? (
        <>
          <p className="mas-updates__notes-title">{t('updates.failure.lines')}</p>
          <pre className="mas-updates__log" data-testid="updates-installer-lines">
            {lines.join('\n')}
          </pre>
        </>
      ) : (
        <p className="mas-panel__text">
          {t(failure.installerLog ? 'updates.failure.noLines' : 'updates.failure.noLog')}
        </p>
      )}
      <div className="mas-panel__actions">
        {failure.installerLog ? (
          <Button icon={FileText} onClick={onOpenLog}>
            {t('updates.failure.openLog')}
          </Button>
        ) : null}
        <Button icon={ExternalLink} onClick={onOpenReleasePage}>
          {t('updates.releasePage')}
        </Button>
        <Button variant="quiet" icon={X} loading={dismissing} onClick={onDismiss}>
          {t('updates.failure.dismiss')}
        </Button>
      </div>
    </div>
  )
}
