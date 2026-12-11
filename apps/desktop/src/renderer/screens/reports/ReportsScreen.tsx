// Reports (F-409, F-509; wave 08, section 6.6): the history of the operations of every collection,
// newest first, filtered by collection, type, date and result and read fifty a page; a report opens
// in the window, its standalone page in the browser. Reports that could not be read are listed
// apart. The library verification is launched here, and its result read with its suggestions.
import { REPORT_KINDS, type ReportKind } from '@mas/contracts'
import { REPORT_RESULTS, type ReportEntry, type ReportResult } from '@mas/contracts/ipc'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { breakable } from '../../components/BreakableText.tsx'
import { Button } from '../../components/Button.tsx'
import { DataList } from '../../components/DataList.tsx'
import { EmptyState } from '../../components/EmptyState.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { FilterChips, type FilterChip } from '../../components/FilterChips.tsx'
import { Pagination } from '../../components/Pagination.tsx'
import { ScreenHeader } from '../../components/ScreenHeader.tsx'
import { Select } from '../../components/Select.tsx'
import { Skeleton, SkeletonGroup } from '../../components/Skeleton.tsx'
import { StatusBadge } from '../../components/StatusBadge.tsx'
import { type ReportsPreset, type RouteOf, useNavigation } from '../../navigation/navigation.ts'
import { formatDateTime } from '../../shell/format.ts'
import { useAppState } from '../../state/appStateContext.ts'
import { type ReportsFilters, selectHasReportFilters, selectPageCount } from '../../state/reportsStore.ts'
import { useStore } from '../../state/useStore.ts'
import { errorProps } from '../collections/errorProps.ts'
import { formatList, formatNumber } from '../collections/format.ts'
import { Section } from '../collections/PageParts.tsx'
import '../collections/screens.css'
import { LibraryVerifyPanel } from './LibraryVerifyPanel.tsx'
import { choiceOf, entrySummary, periodFrom, periodOf, PERIODS, resultBadge, type Period } from './reportsLogic.ts'
import './reports.css'

export type ReportsScreenProps = Omit<RouteOf<'reports'>, 'screen'>

const FILTER_NAMES = [
  'collectionId',
  'kinds',
  'from',
  'to',
  'results',
] as const satisfies readonly (keyof ReportsFilters)[]

/** The filters a preset sets; the others are removed. */
function presetPatch(preset: ReportsPreset) {
  return {
    collectionId: preset.collectionId,
    kinds: preset.kinds,
    results: preset.results,
    from: undefined,
    to: undefined,
  }
}

export function ReportsScreen({ preset }: ReportsScreenProps) {
  const { t, i18n } = useTranslation('reports')
  const language = i18n.language
  const app = useAppState()
  const navigation = useNavigation()
  const filters = useStore(app.reports, (state) => state.filters)
  const list = useStore(app.reports, (state) => state.list)
  const page = useStore(app.reports, (state) => state.page)
  const pageSize = useStore(app.reports, (state) => state.pageSize)
  const pageCount = useStore(app.reports, selectPageCount)
  const filtered = useStore(app.reports, selectHasReportFilters)
  const collections = useStore(app.collections, (state) => state.rows)
  const presetKey = preset === undefined ? null : JSON.stringify(preset)

  useEffect(() => {
    if (presetKey === null) void app.reports.load()
    else void app.reports.setFilters(presetPatch(JSON.parse(presetKey) as ReportsPreset))
    if (app.collections.getState().list.status === 'idle') void app.collections.loadList()
    if (app.operations.getState().listStatus === 'idle') void app.operations.load()
  }, [app, presetKey])

  const nameOf = (id: string): string =>
    collections.find((row) => row.id === id)?.collection.name ??
    list.data?.entries.find((entry) => entry.collectionId === id)?.collectionName ??
    id
  const kindLabel = (kind: ReportKind): string => t(`collections:historyOperation.${kind}`)
  const resultLabel = (result: ReportResult): string => t(`result.${result}`)

  const collectionValue = filters.collectionId ?? ''
  const kindValue = choiceOf(filters.kinds)
  const resultValue = choiceOf(filters.results)
  const period = periodOf(filters.from, new Date())

  const chips: FilterChip[] = [
    ...(filters.collectionId === undefined
      ? []
      : [{ id: 'collectionId', label: t('filters.collection'), value: nameOf(filters.collectionId) }]),
    ...(filters.kinds === undefined
      ? []
      : [{ id: 'kinds', label: t('filters.kind'), value: formatList(language, filters.kinds.map(kindLabel)) }]),
    ...(filters.from === undefined
      ? []
      : [{ id: 'from', label: t('filters.from'), value: formatDateTime(filters.from, language) }]),
    ...(filters.to === undefined
      ? []
      : [{ id: 'to', label: t('filters.to'), value: formatDateTime(filters.to, language) }]),
    ...(filters.results === undefined
      ? []
      : [{ id: 'results', label: t('filters.result'), value: formatList(language, filters.results.map(resultLabel)) }]),
  ]

  const removeChip = (id: string) => {
    const name = FILTER_NAMES.find((item) => item === id)
    if (name === undefined) return
    const patch: Partial<Record<keyof ReportsFilters, undefined>> = {}
    patch[name] = undefined
    void app.reports.setFilters(patch)
  }

  const header = <ScreenHeader title={t('common:sections.reports')} description={t('subtitle')} />

  const filterBar = (
    <div className="mas-reports-filters">
      <Select
        label={t('filters.collection')}
        value={collectionValue}
        options={[
          { value: '', label: t('filters.allCollections') },
          ...collections.map((row) => ({ value: row.id, label: row.collection.name ?? row.id })),
          ...(filters.collectionId !== undefined && !collections.some((row) => row.id === filters.collectionId)
            ? [{ value: filters.collectionId, label: nameOf(filters.collectionId) }]
            : []),
        ]}
        onChange={(value) => void app.reports.setFilters({ collectionId: value === '' ? undefined : value })}
      />
      <Select<ReportKind | '' | 'several'>
        label={t('filters.kind')}
        value={kindValue}
        options={[
          { value: '', label: t('filters.allKinds') },
          ...(kindValue === 'several'
            ? [{ value: 'several' as const, label: t('filters.several'), disabled: true }]
            : []),
          ...REPORT_KINDS.map((kind) => ({ value: kind, label: kindLabel(kind) })),
        ]}
        onChange={(value) => {
          if (value !== 'several') void app.reports.setFilters({ kinds: value === '' ? undefined : [value] })
        }}
      />
      <Select<Period | 'since'>
        label={t('filters.period.label')}
        value={period}
        options={[
          ...PERIODS.map((value) => ({ value, label: t(`filters.period.${value}`) })),
          ...(period === 'since' && filters.from !== undefined
            ? [
                {
                  value: 'since' as const,
                  label: t('filters.period.since', { date: formatDateTime(filters.from, language) }),
                  disabled: true,
                },
              ]
            : []),
        ]}
        onChange={(value) => {
          if (value !== 'since') void app.reports.setFilters({ from: periodFrom(value, new Date()), to: undefined })
        }}
      />
      <Select<ReportResult | '' | 'several'>
        label={t('filters.result')}
        value={resultValue}
        options={[
          { value: '', label: t('filters.allResults') },
          ...(resultValue === 'several'
            ? [{ value: 'several' as const, label: t('filters.several'), disabled: true }]
            : []),
          ...REPORT_RESULTS.map((result) => ({ value: result, label: resultLabel(result) })),
        ]}
        onChange={(value) => {
          if (value !== 'several') void app.reports.setFilters({ results: value === '' ? undefined : [value] })
        }}
      />
    </div>
  )

  const data = list.data
  const open = (entry: ReportEntry) =>
    navigation.navigate({ screen: 'report', collectionId: entry.collectionId, reportId: entry.reportId })

  return (
    <div className="mas-page">
      {header}
      <Section heading={t('list.title')} sub={data === null ? null : t('list.count', { count: data.total })}>
        {filterBar}
        {chips.length === 0 ? null : (
          <FilterChips
            chips={chips}
            onRemove={removeChip}
            onClearAll={() => void app.reports.clearFilters()}
            label={t('filters.active')}
          />
        )}
        {data === null ? (
          list.status === 'error' && list.error !== null ? (
            <ErrorState
              title={t('list.failed')}
              untouched={t('list.untouched')}
              {...errorProps(i18n, list.error)}
              action={<Button onClick={() => void app.reports.load()}>{t('common:actions.retry')}</Button>}
            />
          ) : (
            <SkeletonGroup label={t('list.loading')}>
              <Skeleton lines={8} />
            </SkeletonGroup>
          )
        ) : (
          <>
            {list.status === 'error' && list.error !== null ? (
              <ErrorState size="inline" title={t('list.stale')} {...errorProps(i18n, list.error)} />
            ) : null}
            {data.entries.length === 0 ? (
              filtered ? (
                <EmptyState
                  title={t('empty.filtered.title')}
                  description={t('empty.filtered.body')}
                  action={<Button onClick={() => void app.reports.clearFilters()}>{t('empty.filtered.action')}</Button>}
                />
              ) : (
                <EmptyState
                  title={t('empty.none.title')}
                  description={t('empty.none.body')}
                  action={
                    <Button variant="primary" onClick={() => navigation.navigate({ screen: 'collections' })}>
                      {t('empty.none.action')}
                    </Button>
                  }
                />
              )
            ) : (
              <>
                <DataList<ReportEntry>
                  caption={t('list.caption')}
                  columns={[
                    {
                      id: 'kind',
                      header: t('list.columns.kind'),
                      primary: true,
                      cell: (entry) => kindLabel(entry.kind),
                    },
                    { id: 'collection', header: t('list.columns.collection'), cell: (entry) => entry.collectionName },
                    {
                      id: 'versions',
                      header: t('list.columns.versions'),
                      mono: true,
                      cell: (entry) =>
                        entry.versions.from === null || entry.versions.from === entry.versions.to
                          ? entry.versions.to
                          : t('list.versionChange', { from: entry.versions.from, to: entry.versions.to }),
                    },
                    {
                      id: 'finished',
                      header: t('list.columns.finished'),
                      cell: (entry) => formatDateTime(entry.finishedAt, language),
                    },
                    {
                      id: 'result',
                      header: t('list.columns.result'),
                      cell: (entry) => (
                        <StatusBadge status={resultBadge(entry.result)}>{resultLabel(entry.result)}</StatusBadge>
                      ),
                    },
                    {
                      id: 'summary',
                      header: t('list.columns.summary'),
                      cell: (entry) => {
                        const summary = entrySummary(entry)
                        if (summary.kind === 'findings') return t('list.findings', { count: summary.count })
                        if (summary.kind === 'none') return t('list.noCounts')
                        return t(summary.expected > 0 ? 'list.countsExpected' : 'list.counts', {
                          added: formatNumber(language, summary.new),
                          updated: formatNumber(language, summary.updated),
                          removed: formatNumber(language, summary.removed),
                          failed: formatNumber(language, summary.failed),
                          expected: formatNumber(language, summary.expected),
                        })
                      },
                    },
                  ]}
                  rows={data.entries}
                  rowKey={(entry) => `${entry.collectionId}/${entry.reportId}`}
                  onOpen={open}
                  stackBelow="lg"
                />
                <Pagination
                  page={page + 1}
                  pageCount={pageCount}
                  onChange={(next) => void app.reports.goToPage(next - 1)}
                  label={t('list.pages')}
                  totalItems={data.total}
                  pageSize={pageSize}
                />
              </>
            )}
          </>
        )}
      </Section>

      {data === null || data.unreadable.length === 0 ? null : (
        <Section heading={t('unreadable.title')} sub={t('unreadable.sub', { count: data.unreadable.length })}>
          <ul className="mas-reports-unreadable">
            {data.unreadable.map((item) => (
              <li key={`${item.collectionId}/${item.reportId ?? ''}`} className="mas-reports-unreadable__item">
                <span className="mas-reports-unreadable__name">
                  {item.reportId === null
                    ? t('unreadable.collection', { name: nameOf(item.collectionId) })
                    : t('unreadable.report', { name: nameOf(item.collectionId) })}
                </span>
                {item.reportId === null ? null : <span className="mas-page__mono">{breakable(item.reportId)}</span>}
                <span className="mas-reports-unreadable__message">{breakable(item.message)}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <LibraryVerifyPanel />
    </div>
  )
}
