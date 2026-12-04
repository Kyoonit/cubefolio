// The collections of the library (F-501): every status with its badge and its facts, an empty
// state that offers a first collection, and the creation of a new one.
import { FolderPlus, Plus } from 'lucide-react'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { breakable } from '../../components/BreakableText.tsx'
import { Button } from '../../components/Button.tsx'
import { DataList, type DataColumn } from '../../components/DataList.tsx'
import { EmptyState } from '../../components/EmptyState.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { ScreenHeader } from '../../components/ScreenHeader.tsx'
import { Skeleton, SkeletonGroup } from '../../components/Skeleton.tsx'
import { StatusBadge } from '../../components/StatusBadge.tsx'
import { useNavigation } from '../../navigation/navigation.ts'
import { useAppState } from '../../state/appStateContext.ts'
import { countByStatus, type CollectionRow } from '../../state/collectionsStore.ts'
import { useStore } from '../../state/useStore.ts'
import { STATUS_ORDER, statusView, type WatchStatus } from './collectionStatus.ts'
import { formatDate, formatNumber } from './format.ts'
import { detailProps } from './errorProps.ts'
import './screens.css'
import { useEngineQuery } from './useEngineQuery.ts'

export function CollectionsScreen() {
  const { t, i18n } = useTranslation('collections')
  const app = useAppState()
  const navigation = useNavigation()
  const list = useStore(app.collections, (state) => state.list)
  const rows = useStore(app.collections, (state) => state.rows)
  const watch = useEngineQuery('watch.check', {}, ['library.changed'])
  const language = i18n.language

  useEffect(() => {
    if (app.collections.getState().list.status === 'idle') void app.collections.loadList()
  }, [app.collections])

  const watchOf = (id: string): WatchStatus | null =>
    watch.data?.collections.find((item) => item.id === id)?.status ?? null
  const create = () => navigation.navigate({ screen: 'collection-new' })
  const createButton = (
    <Button variant="primary" icon={Plus} onClick={create}>
      {t('list.create')}
    </Button>
  )

  const counts = countByStatus(rows)
  const header = (
    <ScreenHeader
      title={t('list.title')}
      description={list.data === null ? t('list.description') : t('list.count', { count: rows.length })}
      meta={
        rows.length === 0 ? undefined : (
          <>
            {STATUS_ORDER.filter((status) => counts[status] > 0).map((status) => (
              <StatusBadge key={status} status={statusView(status).badge}>
                {t('list.statusCount', { count: counts[status], status: t(statusView(status).key) })}
              </StatusBadge>
            ))}
          </>
        )
      }
      actions={rows.length === 0 ? undefined : createButton}
    />
  )

  if (list.data === null) {
    return (
      <div className="mas-page">
        {header}
        {list.status === 'error' && list.error !== null ? (
          <ErrorState
            title={t('list.error.title')}
            description={t('list.error.description')}
            untouched={t('list.error.untouched')}
            code={list.error.code}
            {...detailProps(i18n, list.error)}
            action={<Button onClick={() => void app.collections.loadList()}>{t('common:actions.retry')}</Button>}
          />
        ) : (
          <SkeletonGroup label={t('list.loading')}>
            <Skeleton variant="block" />
            <Skeleton lines={4} />
          </SkeletonGroup>
        )}
      </div>
    )
  }

  if (rows.length === 0) {
    return (
      <div className="mas-page">
        {header}
        <EmptyState
          icon={FolderPlus}
          title={t('list.empty.title')}
          description={t('list.empty.description')}
          action={
            <Button variant="primary" icon={Plus} onClick={create}>
              {t('list.empty.action')}
            </Button>
          }
        />
      </div>
    )
  }

  const fact = (row: CollectionRow): string => {
    const { collection, facts } = row
    switch (facts?.status ?? (collection.problem === null ? 'ready' : 'problem')) {
      case 'problem':
        return t('list.fact.problem')
      case 'recovering':
        return t('list.fact.recovering')
      case 'staged':
        return t('list.fact.staged', { versions: collection.staged.join(', ') })
      case 'empty':
        return t('list.fact.empty')
      case 'frozen':
        return t('list.fact.frozen', { revision: collection.revision ?? 0 })
      case 'ready': {
        if (watchOf(row.id) === 'behind' && watch.data !== null) {
          return t('list.fact.behind', { version: watch.data.latestRelease })
        }
        const at = facts?.lastGeneratedAt ?? null
        return at === null ? t('list.fact.ready') : t('list.fact.generated', { date: formatDate(language, at) })
      }
    }
  }

  const columns: DataColumn<CollectionRow>[] = [
    {
      id: 'name',
      header: t('list.columns.name'),
      primary: true,
      cell: (row) => (
        <span className="mas-cell-stack">
          <span>{row.collection.name ?? row.id}</span>
          <span className="mas-page__muted mas-page__mono">{breakable(row.id)}</span>
        </span>
      ),
    },
    {
      id: 'status',
      header: t('list.columns.status'),
      cell: (row) => {
        const view = statusView(row.facts?.status ?? 'problem', watchOf(row.id))
        return (
          <span className="mas-cell-stack">
            <span>
              <StatusBadge status={view.badge}>{t(view.key)}</StatusBadge>
            </span>
            <span className="mas-page__muted">{fact(row)}</span>
            {row.collection.problem === null ? null : (
              <span className="mas-page__muted mas-page__mono">
                {breakable(t('list.fact.engineDetail', { detail: row.collection.problem }))}
              </span>
            )}
          </span>
        )
      },
    },
    {
      id: 'version',
      header: t('list.columns.version'),
      mono: true,
      cell: (row) => row.collection.minecraftVersion ?? t('list.unknown'),
    },
    { id: 'kind', header: t('list.columns.kind'), cell: (row) => t(`kind.${row.collection.kind}`) },
    {
      id: 'images',
      header: t('list.columns.images'),
      numeric: true,
      cell: (row) => {
        const elements = row.facts?.elements ?? null
        return elements === null ? t('list.none') : formatNumber(language, elements)
      },
    },
  ]

  return (
    <div className="mas-page">
      {header}
      {list.status === 'error' && list.error !== null ? (
        <ErrorState
          size="inline"
          title={t('list.stale.title')}
          description={t('list.stale.description')}
          code={list.error.code}
          {...detailProps(i18n, list.error)}
          action={<Button onClick={() => void app.collections.loadList()}>{t('common:actions.retry')}</Button>}
        />
      ) : null}
      <DataList
        caption={t('list.caption')}
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
        onOpen={(row) => navigation.navigate({ screen: 'collection', id: row.id })}
        stackBelow="lg"
      />
    </div>
  )
}
