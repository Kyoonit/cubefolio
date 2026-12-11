// One report opened in the window (wave 08, section 6.6): its summary, its counts, its alerts, its
// lists of elements, its failures, its control sample, the anomalies of a verification with their
// suggestion, and the categories changed by hand. Its standalone HTML page opens in the browser.
import { ArrowLeft, ArrowRight, ExternalLink } from 'lucide-react'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { breakable } from '../../components/BreakableText.tsx'
import { Button } from '../../components/Button.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { PropertyList } from '../../components/PropertyList.tsx'
import { ScreenHeader } from '../../components/ScreenHeader.tsx'
import { Skeleton, SkeletonGroup } from '../../components/Skeleton.tsx'
import { StatusBadge } from '../../components/StatusBadge.tsx'
import { type RouteOf, useNavigation } from '../../navigation/navigation.ts'
import { errorKey, isTranslatedError } from '../../shell/errors.ts'
import { formatDateTime } from '../../shell/format.ts'
import { useAppState } from '../../state/appStateContext.ts'
import { useStore } from '../../state/useStore.ts'
import { errorProps } from '../collections/errorProps.ts'
import { formatDuration, formatNumber } from '../collections/format.ts'
import { Banner, Section, StatTile, Tiles } from '../collections/PageParts.tsx'
import '../collections/screens.css'
import { KeyList } from './KeyList.tsx'
import {
  COUNT_FIELDS,
  durationParts,
  findingGroups,
  isKnownAlert,
  KEY_LISTS,
  reportResult,
  resultBadge,
} from './reportsLogic.ts'
import './reports.css'

export type ReportScreenProps = Omit<RouteOf<'report'>, 'screen'>

export function ReportScreen({ collectionId, reportId }: ReportScreenProps) {
  const { t, i18n } = useTranslation('reports')
  const language = i18n.language
  const app = useAppState()
  const navigation = useNavigation()
  const report = useStore(app.reports, (state) => state.report)
  const openingHtml = useStore(app.reports, (state) => state.openingHtml)
  const htmlError = useStore(app.reports, (state) => state.htmlError)

  useEffect(() => {
    void app.reports.open({ collectionId, reportId })
    return () => app.reports.close()
  }, [app, collectionId, reportId])

  const back = (
    <div>
      <Button variant="quiet" size="sm" icon={ArrowLeft} onClick={() => navigation.navigate({ screen: 'reports' })}>
        {t('report.back')}
      </Button>
    </div>
  )
  const detail =
    report.data !== null && report.data.collectionId === collectionId && report.data.report.id === reportId
      ? report.data
      : null

  if (detail === null) {
    return (
      <div className="mas-page">
        {back}
        <ScreenHeader
          title={t('report.loadingTitle')}
          description={<span className="mas-page__mono">{breakable(reportId)}</span>}
        />
        {report.status === 'error' && report.error !== null ? (
          <ErrorState
            title={t('report.failed')}
            untouched={t('report.untouched')}
            {...errorProps(i18n, report.error)}
            action={
              <Button onClick={() => void app.reports.open({ collectionId, reportId })}>
                {t('common:actions.retry')}
              </Button>
            }
          />
        ) : (
          <SkeletonGroup label={t('report.loading')}>
            <Skeleton variant="block" />
            <Skeleton lines={8} />
          </SkeletonGroup>
        )}
      </div>
    )
  }

  const data = detail.report
  const result = reportResult(data)
  const kind = t(`collections:historyOperation.${data.kind}`)
  const codeLabel = (code: string): string => (isTranslatedError(i18n, code) ? i18n.t(errorKey(code)) : code)
  // D-248: the new failures, then those acknowledged as expected when the report was written, apart.
  const newFailures = data.lists.failed.filter((failure) => failure.expected !== true)
  const expectedFailures = data.lists.failed.filter((failure) => failure.expected === true)
  const groupsOf = (failures: readonly { readonly code: string }[]) => {
    const groups = new Map<string, number>()
    for (const failure of failures) groups.set(failure.code, (groups.get(failure.code) ?? 0) + 1)
    return [...groups.entries()]
  }
  const failureEntry = (failure: { readonly key: string; readonly code: string; readonly message: string }) => (
    <div className="mas-reports-entry">
      <span className="mas-page__mono">{breakable(failure.key)}</span>
      <span className="mas-reports-entry__code">{codeLabel(failure.code)}</span>
      <span className="mas-reports-entry__message">{failure.message}</span>
    </div>
  )
  const noLongerExpected = data.lists.noLongerExpected ?? []

  return (
    <div className="mas-page">
      {back}
      <ScreenHeader
        title={t('report.title', { kind, name: data.collection.name })}
        description={
          data.versions.from === null || data.versions.from === data.versions.to
            ? t('report.version', { version: data.versions.to, date: formatDateTime(data.finishedAt, language) })
            : t('report.versionChange', {
                from: data.versions.from,
                to: data.versions.to,
                date: formatDateTime(data.finishedAt, language),
              })
        }
        meta={<StatusBadge status={resultBadge(result)}>{t(`result.${result}`)}</StatusBadge>}
        actions={
          <Button
            icon={ExternalLink}
            disabled={!detail.files.htmlExists || openingHtml}
            loading={openingHtml}
            onClick={() => void app.reports.openHtml({ collectionId, reportId })}
          >
            {t('report.openHtml')}
          </Button>
        }
      />
      {detail.files.htmlExists ? null : <p className="mas-page__muted">{t('report.noHtml')}</p>}
      {htmlError === null ? null : (
        <ErrorState size="inline" title={t('report.htmlFailed')} {...errorProps(i18n, htmlError)} />
      )}
      {report.status === 'error' && report.error !== null ? (
        <ErrorState size="inline" title={t('report.stale')} {...errorProps(i18n, report.error)} />
      ) : null}

      {data.alerts.map((alert, index) => (
        <Banner
          key={`${alert.code}-${String(index)}`}
          tone="warning"
          heading={isKnownAlert(alert.code) ? t(`alert.${alert.code}`) : t('alert.other', { code: alert.code })}
        >
          <p>{alert.message}</p>
        </Banner>
      ))}

      <div className="mas-page__columns">
        <Section
          heading={t('report.summary')}
          actions={
            <Button
              size="sm"
              variant="quiet"
              trailingIcon={ArrowRight}
              onClick={() => navigation.navigate({ screen: 'collection', id: collectionId })}
            >
              {t('report.openCollection')}
            </Button>
          }
        >
          <PropertyList
            items={[
              { id: 'kind', label: t('report.fields.kind'), value: kind },
              {
                id: 'collection',
                label: t('report.fields.collection'),
                value: t('report.collectionValue', {
                  name: data.collection.name,
                  kind: t(`collections:kind.${data.collection.kind}`),
                }),
              },
              {
                id: 'revision',
                label: t('report.fields.revision'),
                value: formatNumber(language, data.collection.revision),
                numeric: true,
              },
              {
                id: 'versions',
                label: t('report.fields.versions'),
                value:
                  data.versions.from === null
                    ? data.versions.to
                    : t('report.versionsValue', { from: data.versions.from, to: data.versions.to }),
                mono: true,
              },
              { id: 'started', label: t('report.fields.started'), value: formatDateTime(data.startedAt, language) },
              { id: 'finished', label: t('report.fields.finished'), value: formatDateTime(data.finishedAt, language) },
              {
                id: 'duration',
                label: t('report.fields.duration'),
                value: formatDuration(language, data.durations.totalMs),
              },
              ...durationParts(data.durations).map((part) => ({
                id: part.part,
                label: t(`report.durations.${part.part}`),
                value: formatDuration(language, part.ms),
              })),
              {
                id: 'generator',
                label: t('report.fields.generator'),
                value: t('report.generatorValue', { name: data.generator.name, version: data.generator.version }),
              },
              ...(data.plan === null
                ? []
                : [{ id: 'plan', label: t('report.fields.plan'), value: data.plan, mono: true }]),
              ...(data.journal === null
                ? []
                : [{ id: 'journal', label: t('report.fields.journal'), value: data.journal, mono: true }]),
              { id: 'id', label: t('report.fields.id'), value: data.id, mono: true },
              { id: 'file', label: t('report.fields.file'), value: detail.files.json, mono: true },
            ]}
          />
        </Section>

        {data.counts === null ? null : (
          <Section heading={t('report.counts')}>
            <Tiles>
              {COUNT_FIELDS.map((field) => (
                <StatTile
                  key={field}
                  label={t(`count.${field}`)}
                  value={formatNumber(language, data.counts?.[field] ?? 0)}
                />
              ))}
            </Tiles>
          </Section>
        )}
      </div>

      {newFailures.length === 0 ? null : (
        <Section heading={t('report.failures')} sub={t('report.failuresSub', { count: newFailures.length })}>
          <ul className="mas-reports-codes">
            {groupsOf(newFailures).map(([code, count]) => (
              <li key={code}>
                <StatusBadge status="error">{t('report.codeCount', { code: codeLabel(code), count })}</StatusBadge>
              </li>
            ))}
          </ul>
          <KeyList
            items={newFailures}
            itemKey={(failure) => failure.key}
            label={t('report.failures')}
            layout="rows"
            render={failureEntry}
          />
        </Section>
      )}

      {expectedFailures.length === 0 ? null : (
        <Section
          heading={t('report.expectedFailures', { count: expectedFailures.length })}
          sub={t('report.expectedFailuresSub')}
        >
          <ul className="mas-reports-codes">
            {groupsOf(expectedFailures).map(([code, count]) => (
              <li key={code}>
                <StatusBadge status="info">{t('report.codeCount', { code: codeLabel(code), count })}</StatusBadge>
              </li>
            ))}
          </ul>
          <KeyList
            items={expectedFailures}
            itemKey={(failure) => failure.key}
            label={t('report.expectedFailuresLabel')}
            layout="rows"
            render={failureEntry}
          />
        </Section>
      )}

      {noLongerExpected.length === 0 ? null : (
        <Section
          heading={t('report.noLongerExpected', { count: noLongerExpected.length })}
          sub={t('report.noLongerExpectedSub')}
        >
          <KeyList
            items={noLongerExpected}
            itemKey={(key) => key}
            label={t('report.noLongerExpectedLabel')}
            layout="rows"
            render={(key) => <span className="mas-page__mono">{breakable(key)}</span>}
          />
        </Section>
      )}

      {KEY_LISTS.map((name) =>
        data.lists[name].length === 0 ? null : (
          <Section
            key={name}
            heading={t(`lists.${name}`)}
            sub={t('report.listCount', { count: data.lists[name].length })}
          >
            <KeyList
              items={data.lists[name]}
              itemKey={(key) => key}
              label={t(`lists.${name}`)}
              render={(key) => <span className="mas-page__mono">{breakable(key)}</span>}
            />
          </Section>
        ),
      )}

      {data.controlSample === null ? null : (
        <Section heading={t('report.sample.title')} sub={t('report.sample.sub')}>
          <PropertyList
            items={[
              {
                id: 'percent',
                label: t('report.sample.percent'),
                value: t('report.sample.percentValue', { percent: data.controlSample.percent }),
                numeric: true,
              },
              {
                id: 'sampled',
                label: t('report.sample.sampled'),
                value: formatNumber(language, data.controlSample.sampled),
                numeric: true,
              },
              {
                id: 'mismatches',
                label: t('report.sample.mismatches'),
                value: formatNumber(language, data.controlSample.mismatches.length),
                numeric: true,
              },
              { id: 'seed', label: t('report.sample.seed'), value: data.controlSample.seed, mono: true },
            ]}
          />
          {data.controlSample.mismatches.length === 0 ? (
            <p className="mas-page__muted">{t('report.sample.none')}</p>
          ) : (
            <KeyList
              items={data.controlSample.mismatches}
              itemKey={(key) => key}
              label={t('report.sample.mismatches')}
              render={(key) => <span className="mas-page__mono">{breakable(key)}</span>}
            />
          )}
        </Section>
      )}

      {data.verification === null ? null : (
        <Section
          heading={t('report.verification.title')}
          sub={t('report.verification.sub', {
            assets: formatNumber(language, data.verification.checkedAssets),
            files: formatNumber(language, data.verification.checkedFiles),
          })}
        >
          {data.verification.findings.length === 0 ? (
            <p className="mas-page__muted">{t('report.verification.none')}</p>
          ) : (
            <>
              <ul className="mas-reports-codes">
                {findingGroups(data.verification.findings).map((group) => (
                  <li key={group.code}>
                    <StatusBadge status="warning">
                      {t('report.codeCount', { code: t(`verification.code.${group.code}`), count: group.count })}
                    </StatusBadge>
                  </li>
                ))}
              </ul>
              <p className="mas-page__muted">{t('report.verification.nothingRepaired')}</p>
              <KeyList
                items={data.verification.findings}
                itemKey={(finding) => `${finding.code}/${finding.key ?? ''}/${finding.path ?? ''}/${finding.message}`}
                label={t('report.verification.title')}
                layout="rows"
                render={(finding) => (
                  <div className="mas-reports-entry">
                    <span className="mas-reports-entry__code">{t(`verification.code.${finding.code}`)}</span>
                    {finding.key === null ? null : <span className="mas-page__mono">{breakable(finding.key)}</span>}
                    {finding.path === null ? null : <span className="mas-page__mono">{breakable(finding.path)}</span>}
                    <span className="mas-reports-entry__message">{finding.message}</span>
                    {finding.suggestion === null ? null : (
                      <span className="mas-reports-entry__suggestion">
                        {t('report.verification.suggestion')}{' '}
                        <span className="mas-page__mono">{breakable(finding.suggestion)}</span>
                      </span>
                    )}
                  </div>
                )}
              />
            </>
          )}
        </Section>
      )}

      {data.categoryOverrides.length === 0 ? null : (
        <Section
          heading={t('report.overrides.title')}
          sub={t('report.listCount', { count: data.categoryOverrides.length })}
        >
          <KeyList
            items={data.categoryOverrides}
            itemKey={(override) => `${override.key}/${override.at}`}
            label={t('report.overrides.title')}
            layout="rows"
            render={(override) => (
              <div className="mas-reports-entry">
                <span className="mas-page__mono">{breakable(override.key)}</span>
                <span className="mas-reports-entry__code">
                  {t('report.overrides.change', {
                    from: t(`collections:category.${override.from}`),
                    to: t(`collections:category.${override.to}`),
                  })}
                </span>
                {override.note === null ? null : <span className="mas-reports-entry__message">{override.note}</span>}
                <span className="mas-reports-entry__message">{formatDateTime(override.at, language)}</span>
              </div>
            )}
          />
        </Section>
      )}
    </div>
  )
}
