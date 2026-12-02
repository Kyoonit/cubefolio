// Every collection and where it stands for its updates (F-400): up to date, a newer release out
// (read by watch.check, which changes nothing), a preview waiting for its review, frozen, never
// generated. Each line leads to the collection's own Updates page.
import { CalendarSync, FolderPlus, RefreshCw } from 'lucide-react'
import { useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button.tsx'
import { DataList, type DataColumn } from '../../components/DataList.tsx'
import { EmptyState } from '../../components/EmptyState.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { ScreenHeader } from '../../components/ScreenHeader.tsx'
import { Skeleton, SkeletonGroup } from '../../components/Skeleton.tsx'
import { StatusBadge } from '../../components/StatusBadge.tsx'
import { useNavigation } from '../../navigation/navigation.ts'
import { useAppState } from '../../state/appStateContext.ts'
import { useStore } from '../../state/useStore.ts'
import { runningFor } from '../collections/availability.ts'
import { detailProps, errorProps } from '../collections/errorProps.ts'
import { formatDate, formatNumber } from '../collections/format.ts'
import { Banner, Section, StatTile, Tiles } from '../collections/PageParts.tsx'
import { useEngineQuery } from '../collections/useEngineQuery.ts'
import { stateLine, updateCounts, updateStateOf, updateStateView, type UpdateState } from './updatesLogic.ts'
import './updates.css'

interface OverviewRow {
  readonly id: string
  readonly name: string
  readonly state: UpdateState
}

export function UpdatesOverview() {
  const { t, i18n } = useTranslation('updates')
  const language = i18n.language
  const app = useAppState()
  const navigation = useNavigation()
  const list = useStore(app.collections, (state) => state.list)
  const rows = useStore(app.collections, (state) => state.rows)
  const active = useStore(app.operations, (state) => state.active)
  const watch = useEngineQuery('watch.check', {}, ['library.changed'])

  useEffect(() => {
    if (app.collections.getState().list.status === 'idle') void app.collections.loadList()
    if (app.operations.getState().listStatus === 'idle') void app.operations.load()
  }, [app])

  const lines = useMemo<OverviewRow[]>(
    () =>
      rows.map((row) => ({
        id: row.id,
        name: row.collection.name ?? row.id,
        state: updateStateOf(row, watch.data, runningFor(active, row.id)),
      })),
    [rows, watch.data, active],
  )
  const counts = updateCounts(lines.map((row) => row.state))

  const checking = watch.status === 'loading'
  const checkAgain = (
    <Button variant="secondary" icon={RefreshCw} loading={checking} onClick={watch.reload}>
      {t('overview.checkAgain')}
    </Button>
  )
  const checked =
    watch.data === null
      ? null
      : t(`overview.checked.${watch.data.source}`, { date: formatDate(language, watch.data.checkedAt, true) })

  const header = (
    <ScreenHeader
      title={t('common:sections.updates')}
      description={t('overview.description')}
      {...(checked === null ? {} : { meta: <span className="mas-page__muted">{checked}</span> })}
      actions={checkAgain}
    />
  )

  if (list.data === null) {
    return (
      <div className="mas-page">
        {header}
        {list.status === 'error' && list.error !== null ? (
          <ErrorState
            title={t('overview.listError.title')}
            description={t('overview.listError.description')}
            untouched={t('overview.listError.untouched')}
            code={list.error.code}
            {...detailProps(i18n, list.error)}
            action={<Button onClick={() => void app.collections.loadList()}>{t('common:actions.retry')}</Button>}
          />
        ) : (
          <SkeletonGroup label={t('overview.loading')}>
            <Skeleton variant="block" />
            <Skeleton lines={4} />
          </SkeletonGroup>
        )}
      </div>
    )
  }

  if (lines.length === 0) {
    return (
      <div className="mas-page">
        {header}
        <EmptyState
          icon={CalendarSync}
          title={t('overview.empty.title')}
          description={t('overview.empty.description')}
          action={
            <Button
              variant="primary"
              icon={FolderPlus}
              onClick={() => navigation.navigate({ screen: 'collection-new' })}
            >
              {t('overview.empty.action')}
            </Button>
          }
        />
      </div>
    )
  }

  const columns: DataColumn<OverviewRow>[] = [
    { id: 'name', header: t('overview.columns.name'), primary: true, cell: (row) => row.name },
    {
      id: 'version',
      header: t('overview.columns.version'),
      mono: true,
      cell: (row) => row.state.version ?? t('overview.unreadableVersion'),
    },
    {
      id: 'state',
      header: t('overview.columns.state'),
      cell: (row) => {
        const view = updateStateView(row.state.kind)
        const sentence = stateLine(row.state)
        return (
          <span className="mas-updates-state">
            <StatusBadge status={view.badge}>{t(view.key)}</StatusBadge>
            <span className="mas-page__muted">{t(sentence.key, sentence.values)}</span>
          </span>
        )
      },
    },
  ]

  const latest = watch.data
  return (
    <div className="mas-page">
      {header}
      {watch.status === 'error' && watch.error !== null ? (
        <ErrorState
          size="inline"
          title={t('overview.watchError.title')}
          {...errorProps(i18n, watch.error)}
          untouched={t('overview.watchError.untouched')}
          action={<Button onClick={watch.reload}>{t('common:actions.retry')}</Button>}
        />
      ) : null}
      {latest !== null && latest.source === 'cache' ? (
        <Banner tone="info" heading={t('overview.cache.title')}>
          <p className="mas-page__text">{t('overview.cache.body')}</p>
        </Banner>
      ) : null}
      {latest !== null && !latest.latestSupported && counts.behind > 0 ? (
        <Banner tone="warning" heading={t('overview.unsupported.title', { version: latest.latestRelease })}>
          <p className="mas-page__text">{t('overview.unsupported.body', { version: latest.latestRelease })}</p>
        </Banner>
      ) : null}
      <Section
        heading={t('overview.summary.heading')}
        {...(latest === null ? {} : { sub: t('overview.summary.latest', { version: latest.latestRelease }) })}
      >
        <Tiles>
          <StatTile label={t('overview.summary.waiting')} value={formatNumber(language, counts.waiting)} />
          <StatTile label={t('overview.summary.behind')} value={formatNumber(language, counts.behind)} />
          <StatTile label={t('overview.summary.upToDate')} value={formatNumber(language, counts.upToDate)} />
          <StatTile label={t('overview.summary.frozen')} value={formatNumber(language, counts.frozen)} />
        </Tiles>
      </Section>
      <Section heading={t('overview.list.heading')} sub={t('overview.list.sub')}>
        <DataList
          caption={t('overview.list.caption')}
          columns={columns}
          rows={lines}
          rowKey={(row) => row.id}
          onOpen={(row) => navigation.navigate({ screen: 'updates', collectionId: row.id })}
          stackBelow="md"
        />
      </Section>
    </div>
  )
}
