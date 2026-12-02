// The verification of the whole library from the Reports screen (`library.verify`): it reads every
// collection, repairs nothing and writes one report per collection. Its result is read here with
// the actions it suggests; the contract asks no confirmation, the verification changing nothing.
import { type IpcError } from '@mas/contracts/ipc'
import { ArrowRight, ShieldCheck, X } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { ProgressBar } from '../../components/ProgressBar.tsx'
import { StatusBadge } from '../../components/StatusBadge.tsx'
import { useNavigation } from '../../navigation/navigation.ts'
import { formatDateTime } from '../../shell/format.ts'
import { progressText } from '../../shell/operationText.ts'
import { useAppState } from '../../state/appStateContext.ts'
import { isCancelling } from '../../state/operationsStore.ts'
import { useStore } from '../../state/useStore.ts'
import { errorProps } from '../collections/errorProps.ts'
import { formatNumber } from '../collections/format.ts'
import { Banner, Section } from '../collections/PageParts.tsx'
import { findingGroups, latestVerify, verifyBlock } from './reportsLogic.ts'
import './reports.css'

export function LibraryVerifyPanel() {
  const { t, i18n } = useTranslation('reports')
  const language = i18n.language
  const app = useAppState()
  const navigation = useNavigation()
  const active = useStore(app.operations, (state) => state.active)
  const recent = useStore(app.operations, (state) => state.recent)
  const collections = useStore(app.collections, (state) => state.rows)
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState<IpcError | null>(null)
  const verify = latestVerify(active, recent)
  const cancelling = useStore(app.operations, (state) => (verify === null ? false : isCancelling(state, verify.id)))
  const block = verifyBlock(active)
  const nameOf = (id: string): string => collections.find((row) => row.id === id)?.collection.name ?? id

  const start = async () => {
    setStarting(true)
    setError(null)
    const outcome = await app.operations.verifyLibrary()
    setStarting(false)
    if (!outcome.ok) setError(outcome.error)
  }

  const result = verify?.state === 'succeeded' ? verify.result : null

  return (
    <Section heading={t('verify.title')} sub={t('verify.sub')}>
      <div className="mas-page__actions">
        <Button
          icon={ShieldCheck}
          disabled={block !== null || starting}
          loading={starting || block === 'running'}
          onClick={() => void start()}
        >
          {block === 'running' ? t('verify.running') : t('verify.start')}
        </Button>
        {verify?.state === 'running' ? (
          <Button
            size="sm"
            variant="quiet"
            icon={X}
            disabled={cancelling}
            loading={cancelling}
            onClick={() => void app.operations.cancel(verify.id)}
          >
            {t('verify.cancel')}
          </Button>
        ) : null}
      </div>
      {block === 'busy' ? <p className="mas-page__muted">{t('verify.busy')}</p> : null}
      {error === null ? null : (
        <ErrorState
          size="inline"
          title={t('verify.refused')}
          untouched={t('verify.untouched')}
          {...errorProps(i18n, error)}
        />
      )}

      {verify === null ? (
        <p className="mas-page__muted">{t('verify.never')}</p>
      ) : verify.state === 'running' ? (
        <ProgressBar
          label={t('verify.progress')}
          value={verify.progress === null || verify.progress.total === null ? null : verify.progress.done}
          max={Math.max(1, verify.progress?.total ?? 1)}
          {...(verify.progress === null ? {} : { valueText: progressText(i18n, verify.progress) })}
        />
      ) : verify.state === 'cancelled' ? (
        <p className="mas-page__muted">{t('verify.cancelled')}</p>
      ) : result === null ? (
        verify.error === null ? null : (
          <ErrorState
            size="inline"
            title={t('verify.failed')}
            untouched={t('verify.untouched')}
            {...errorProps(i18n, verify.error)}
          />
        )
      ) : (
        <div className="mas-reports-verify">
          <p className="mas-page__muted">
            {t('verify.finishedAt', { date: formatDateTime(verify.finishedAt ?? verify.updatedAt, language) })}
          </p>
          {result.ok ? (
            <Banner tone="info" heading={t('verify.ok.title')}>
              <p>{t('verify.ok.body', { count: result.collections.length })}</p>
            </Banner>
          ) : (
            <Banner tone="warning" heading={t('verify.findings', { count: result.findings })}>
              <p>{t('verify.nothingRepaired')}</p>
            </Banner>
          )}
          {result.collections.length === 0 ? null : (
            <ul className="mas-reports-verify__list">
              {result.collections.map((item) => {
                const groups = findingGroups(item.findings)
                return (
                  <li key={item.collectionId} className="mas-reports-verify__item">
                    <div className="mas-reports-verify__head">
                      <span className="mas-reports-verify__name">{nameOf(item.collectionId)}</span>
                      <StatusBadge status={item.error !== null ? 'error' : item.findings.length > 0 ? 'warning' : 'ok'}>
                        {item.error !== null
                          ? t('verify.notVerified')
                          : item.findings.length > 0
                            ? t('verify.collectionFindings', { count: item.findings.length })
                            : t('verify.clean')}
                      </StatusBadge>
                    </div>
                    {item.checkedAssets === null || item.checkedFiles === null ? null : (
                      <p className="mas-page__muted">
                        {t('verify.checked', {
                          assets: formatNumber(language, item.checkedAssets),
                          files: formatNumber(language, item.checkedFiles),
                        })}
                      </p>
                    )}
                    {item.error === null ? null : <p className="mas-page__text">{item.error}</p>}
                    {groups.length === 0 ? null : (
                      <ul className="mas-reports-verify__codes">
                        {groups.map((group) => (
                          <li key={group.code}>
                            <StatusBadge status="warning">
                              {t('verify.codeCount', {
                                code: t(`verification.code.${group.code}`),
                                count: group.count,
                              })}
                            </StatusBadge>
                          </li>
                        ))}
                      </ul>
                    )}
                    {item.actions.length === 0 ? null : (
                      <div className="mas-reports-verify__actions">
                        <p className="mas-reports-verify__label">{t('verify.suggested')}</p>
                        <ul className="mas-reports-verify__suggestions">
                          {item.actions.map((action) => (
                            <li key={action} className="mas-page__mono">
                              {action}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {item.reportError === null ? null : (
                      <p className="mas-page__muted">{t('verify.reportError', { message: item.reportError })}</p>
                    )}
                    {item.report === null ? null : (
                      <div className="mas-page__actions">
                        <Button
                          size="sm"
                          variant="quiet"
                          trailingIcon={ArrowRight}
                          onClick={() => {
                            if (item.report !== null) {
                              navigation.navigate({
                                screen: 'report',
                                collectionId: item.collectionId,
                                reportId: item.report.id,
                              })
                            }
                          }}
                        >
                          {t('verify.openReport')}
                        </Button>
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
          {result.orphans.length === 0 ? null : (
            <div className="mas-reports-verify__orphans">
              <p className="mas-reports-verify__label">{t('verify.orphans', { count: result.orphans.length })}</p>
              <p className="mas-page__muted">{t('verify.orphansHint')}</p>
              <ul className="mas-reports-verify__suggestions">
                {result.orphans.map((path) => (
                  <li key={path} className="mas-page__mono">
                    {path}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Section>
  )
}
