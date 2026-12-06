// The check of asset changes running, or the last one that ended (wave U4, D-159): what was asked,
// its progress in versions and its cancellation; then what it compared, the verdicts with their
// versions, what it downloaded, and every version it could not compare with the engine's reason.
// A failure is never left out. Each result is kept as soon as its version is compared, so a
// cancelled or interrupted check keeps what it compared. An ended check can be put away.
import { X } from 'lucide-react'
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { BreakableText } from '../../components/BreakableText.tsx'
import { Button } from '../../components/Button.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { ProgressBar } from '../../components/ProgressBar.tsx'
import { StatusBadge, type StatusKind } from '../../components/StatusBadge.tsx'
import { formatBytes } from '../../shell/format.ts'
import { progressText, stageLabel } from '../../shell/operationText.ts'
import { useAppState } from '../../state/appStateContext.ts'
import { isCancelling } from '../../state/operationsStore.ts'
import { useStore } from '../../state/useStore.ts'
import { type ScanAsked } from '../../state/versionsStore.ts'
import { errorProps } from '../collections/errorProps.ts'
import { EngineText } from './EngineText.tsx'
import { changesBadge, resultsByClass, type ScanSnapshot } from './versionsLogic.ts'
import './versions.css'

export interface ScanPanelProps {
  readonly scan: ScanSnapshot
  /** What was asked, when this window started the check; null for a check started elsewhere. */
  readonly asked: ScanAsked | null
  /** The order of the versions in the list (newest first), to list the results the same way. */
  readonly order: ReadonlyMap<string, number>
}

export function ScanPanel({ scan, asked, order }: ScanPanelProps) {
  const { t, i18n } = useTranslation('versions')
  const app = useAppState()
  const id = useId()
  const cancelling = useStore(app.operations, (state) => isCancelling(state, scan.id))
  const result = scan.state === 'succeeded' ? scan.result : null
  const running = scan.state === 'running'

  const what =
    asked === null
      ? null
      : asked.series !== null
        ? t('scan.askedSeries', { series: asked.series, count: asked.versions.length })
        : asked.versions.length === 1
          ? t('scan.askedVersion', { version: asked.versions[0] ?? '' })
          : t('scan.askedVersions', { count: asked.versions.length })

  return (
    <section className="mas-versions-scan" aria-labelledby={id}>
      <div className="mas-versions-scan__head">
        <h3 className="mas-versions-scan__title" id={id}>
          {t('scan.title')}
        </h3>
        <StatusBadge status={scanStatus(scan)}>{t(`common:status.${scan.state}`)}</StatusBadge>
        {what === null ? null : (
          <span className="mas-versions-scan__what">
            <BreakableText text={what} />
          </span>
        )}
      </div>

      {running ? (
        <>
          <ProgressBar
            label={stageLabel(i18n, scan)}
            value={scan.progress === null || scan.progress.total === null ? null : scan.progress.done}
            max={Math.max(1, scan.progress?.total ?? 1)}
            {...(scan.progress === null ? {} : { valueText: progressText(i18n, scan.progress) })}
          />
          <p className="mas-page__muted">{t('scan.kept')}</p>
          <div className="mas-page__actions">
            <Button
              size="sm"
              variant="quiet"
              icon={X}
              disabled={cancelling}
              loading={cancelling}
              onClick={() => void app.operations.cancel(scan.id)}
            >
              {cancelling ? t('scan.cancelling') : t('scan.cancel')}
            </Button>
          </div>
        </>
      ) : null}

      {result === null ? null : (
        <>
          <p className="mas-page__text">
            {t('scan.compared', { count: result.results.length })}{' '}
            {result.downloadedFiles === 0
              ? t('scan.nothingDownloaded')
              : t('scan.downloaded', {
                  count: result.downloadedFiles,
                  size: formatBytes(result.downloadedBytes, i18n.language),
                })}
          </p>
          {result.results.length === 0 ? null : (
            <ul className="mas-versions-scan__classes" aria-label={t('scan.byClass')}>
              {resultsByClass(result, order).map(({ change, versions }) => (
                <li key={change} className="mas-versions-scan__class">
                  <StatusBadge status={changesBadge(change)}>{t(`changes.class.${change}`)}</StatusBadge>
                  <span className="mas-versions-scan__versions">
                    {versions.map((summary, index) => (
                      <span key={summary.version}>
                        {index === 0 ? null : ', '}
                        <BreakableText text={summary.version} mono />
                      </span>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {result.failed.length === 0 ? null : (
            <div className="mas-versions-scan__failed">
              <p className="mas-page__text">{t('scan.failedCount', { count: result.failed.length })}</p>
              <ul className="mas-versions-scan__list" aria-label={t('scan.failedList')}>
                {result.failed.map((item) => (
                  <li key={item.version}>
                    <BreakableText className="mas-versions-scan__version" text={item.version} mono />
                    <span className="mas-versions-scan__message">
                      <EngineText text={item.message} />
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}

      {scan.state === 'cancelled' ? <p className="mas-page__muted">{t('scan.cancelled')}</p> : null}
      {scan.error === null ? null : (
        <ErrorState
          size="inline"
          title={t('scan.unfinished')}
          untouched={t('scan.unfinishedKept')}
          {...errorProps(i18n, scan.error)}
        />
      )}

      {running ? null : (
        <div className="mas-page__actions">
          <Button size="sm" variant="quiet" onClick={() => app.versions.dismissScan(scan.id)}>
            {t('scan.dismiss')}
          </Button>
        </div>
      )}
    </section>
  )
}

function scanStatus(scan: ScanSnapshot): StatusKind {
  switch (scan.state) {
    case 'running':
      return 'running'
    case 'succeeded':
      return scan.result !== null && scan.result.failed.length > 0 ? 'warning' : 'ok'
    case 'cancelled':
      return 'cancelled'
    case 'interrupted':
      return 'warning'
    case 'failed':
      return 'error'
  }
}
