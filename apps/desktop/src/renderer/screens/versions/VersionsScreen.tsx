// Versions of Minecraft (F-506, F-211; wave 08, section 6.5): the stable releases (the snapshots on
// request), each with its capture agent family or why it is not supported, whether it is in the
// data folder, the space it takes and the collections that use it; install, verify and remove from
// the cache. The latest stable release is set apart with the gap of each current collection.
// The catalog holds several hundred versions: they are shown twenty a page, never in a scrolling frame.
import { type IpcError } from '@mas/contracts/ipc'
import { ArrowRight, Plus, RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button.tsx'
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx'
import { EmptyState } from '../../components/EmptyState.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { Pagination } from '../../components/Pagination.tsx'
import { ScreenHeader } from '../../components/ScreenHeader.tsx'
import { SegmentedControl } from '../../components/SegmentedControl.tsx'
import { Skeleton, SkeletonGroup } from '../../components/Skeleton.tsx'
import { StatusBadge } from '../../components/StatusBadge.tsx'
import { Switch } from '../../components/Switch.tsx'
import { useNavigation } from '../../navigation/navigation.ts'
import { formatBytes, formatDateTime } from '../../shell/format.ts'
import { useAppState } from '../../state/appStateContext.ts'
import { selectLicenseAttested } from '../../state/settingsStore.ts'
import { useStore } from '../../state/useStore.ts'
import { type VersionRow } from '../../state/versionsStore.ts'
import { errorProps } from '../collections/errorProps.ts'
import { Banner, Section } from '../collections/PageParts.tsx'
import '../collections/screens.css'
import { isGameRunning } from '../studio/studioLogic.ts'
import { VersionCard } from './VersionCard.tsx'
import {
  filterVersions,
  gapBadge,
  pageCountOf,
  pageOf,
  VERSION_FILTERS,
  VERSIONS_PAGE_SIZE,
  versionsInUse,
  type VersionFilter,
  type VersionsContext,
} from './versionsLogic.ts'
import './versions.css'

export function VersionsScreen() {
  const { t, i18n } = useTranslation('versions')
  const language = i18n.language
  const app = useAppState()
  const navigation = useNavigation()
  const catalog = useStore(app.versions, (state) => state.catalog)
  const cache = useStore(app.versions, (state) => state.cache)
  const watch = useStore(app.versions, (state) => state.watch)
  const rows = useStore(app.versions, (state) => state.rows)
  const latest = useStore(app.versions, (state) => state.latest)
  const showSnapshots = useStore(app.versions, (state) => state.showSnapshots)
  const installs = useStore(app.versions, (state) => state.installs)
  const collections = useStore(app.collections, (state) => state.rows)
  const active = useStore(app.operations, (state) => state.active)
  const licensed = useStore(app.settings, selectLicenseAttested)
  const clientVersion = useStore(app.studio, (state) => {
    const snapshot = state.snapshot.data
    return snapshot !== null && isGameRunning(snapshot.state) ? snapshot.version : null
  })
  const [filter, setFilter] = useState<VersionFilter>('all')
  const [page, setPage] = useState(1)
  const [refreshing, setRefreshing] = useState(false)
  const [savingSnapshots, setSavingSnapshots] = useState(false)
  const [snapshotsError, setSnapshotsError] = useState<IpcError | null>(null)
  const [asking, setAsking] = useState<VersionRow | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [removals, setRemovals] = useState<Readonly<Record<string, string>>>({})
  const [removeErrors, setRemoveErrors] = useState<Readonly<Record<string, IpcError>>>({})

  useEffect(() => {
    void app.versions.load()
  }, [app])

  const context: VersionsContext = {
    licensed,
    active,
    inUse: versionsInUse({ active, collections, installs, clientVersion }),
    instanceLocked: cache.data?.instances.some((instance) => instance.locked) ?? false,
  }
  const nameOf = (id: string): string => collections.find((row) => row.id === id)?.collection.name ?? id

  const refresh = async () => {
    setRefreshing(true)
    await app.versions.load({ refresh: true })
    setRefreshing(false)
  }

  const toggleSnapshots = async (on: boolean) => {
    setSavingSnapshots(true)
    setSnapshotsError(null)
    const outcome = await app.settings.updateDesktop({ showSnapshots: on })
    setSavingSnapshots(false)
    if (!outcome.ok) setSnapshotsError(outcome.error)
    setPage(1)
  }

  const remove = async (row: VersionRow) => {
    setConfirming(true)
    const outcome = await app.operations.cleanCacheConfirmed({ versions: [row.id] })
    setConfirming(false)
    setAsking(null)
    if (outcome.ok) {
      setRemovals((current) => ({ ...current, [row.id]: outcome.value.operationId }))
      setRemoveErrors((current) =>
        Object.fromEntries(Object.entries(current).filter(([version]) => version !== row.id)),
      )
    } else {
      setRemoveErrors((current) => ({ ...current, [row.id]: outcome.error }))
    }
  }

  const header = (
    <ScreenHeader
      title={t('common:sections.versions')}
      description={t('subtitle')}
      {...(cache.data === null
        ? {}
        : { meta: t('header.cache', { size: formatBytes(cache.data.status.totalBytes, language) }) })}
      actions={
        <Button icon={RefreshCw} loading={refreshing} disabled={refreshing} onClick={() => void refresh()}>
          {t('actions.refresh')}
        </Button>
      }
    />
  )

  const list = catalog.data
  if (list === null) {
    return (
      <div className="mas-page">
        {header}
        {catalog.status === 'error' && catalog.error !== null ? (
          <ErrorState
            title={t('catalog.failed')}
            untouched={t('catalog.untouched')}
            {...errorProps(i18n, catalog.error)}
            action={<Button onClick={() => void app.versions.load()}>{t('common:actions.retry')}</Button>}
          />
        ) : (
          <SkeletonGroup label={t('catalog.loading')}>
            <Skeleton variant="block" />
            <Skeleton lines={8} />
          </SkeletonGroup>
        )}
      </div>
    )
  }

  const filtered = filterVersions(rows, filter)
  const shown = pageOf(filtered, page, VERSIONS_PAGE_SIZE)
  const pageCount = pageCountOf(filtered.length, VERSIONS_PAGE_SIZE)

  return (
    <div className="mas-page">
      {header}
      {catalog.status === 'error' && catalog.error !== null ? (
        <ErrorState size="inline" title={t('catalog.stale')} {...errorProps(i18n, catalog.error)} />
      ) : null}
      {list.catalog.warning === null ? null : (
        <Banner tone="warning" heading={t('catalog.offline.title')}>
          <p>{t('catalog.offline.body', { date: formatDateTime(list.catalog.fetchedAt, language) })}</p>
        </Banner>
      )}
      {cache.status === 'error' && cache.error !== null ? (
        <ErrorState size="inline" title={t('cache.failed')} {...errorProps(i18n, cache.error)} />
      ) : null}

      <Section heading={t('latest.title')} sub={t('latest.sub')}>
        {latest === null ? (
          watch.status === 'error' && watch.error !== null ? (
            <>
              <ErrorState size="inline" title={t('latest.failed')} {...errorProps(i18n, watch.error)} />
              <p className="mas-page__text">{t('latest.fromCatalog', { version: list.catalog.latest.release })}</p>
            </>
          ) : (
            <SkeletonGroup label={t('latest.loading')}>
              <Skeleton lines={3} />
            </SkeletonGroup>
          )
        ) : (
          <div className="mas-versions-latest">
            <div className="mas-versions-latest__head">
              <p className="mas-versions-latest__version mas-mono">{latest.version}</p>
              <StatusBadge status={latest.supported ? 'ok' : 'warning'}>
                {latest.supported ? t('badge.supported') : t('badge.unsupported')}
              </StatusBadge>
            </div>
            <p className="mas-page__muted">
              {t(`latest.checked.${latest.source}`, { date: formatDateTime(latest.checkedAt, language) })}
            </p>
            {latest.supported ? null : <p className="mas-page__text">{t('latest.notSupported')}</p>}
            <p className="mas-page__muted">{t('latest.snapshot', { version: list.catalog.latest.snapshot })}</p>
            {latest.current.length === 0 ? (
              <div className="mas-versions-latest__none">
                <p className="mas-page__muted">{t('latest.noCurrent')}</p>
                <div className="mas-page__actions">
                  <Button size="sm" icon={Plus} onClick={() => navigation.navigate({ screen: 'collection-new' })}>
                    {t('latest.create')}
                  </Button>
                </div>
              </div>
            ) : (
              <ul className="mas-versions-gaps" aria-label={t('latest.current')}>
                {latest.current.map((gap) => (
                  <li key={gap.collectionId} className="mas-versions-gaps__item">
                    <div className="mas-versions-gaps__head">
                      <span className="mas-versions-gaps__name">{nameOf(gap.collectionId)}</span>
                      <span className="mas-mono mas-versions-gaps__version">{gap.version}</span>
                      <StatusBadge status={gapBadge(gap.status)}>{t(`gap.status.${gap.status}`)}</StatusBadge>
                    </div>
                    {gap.status === 'behind' ? (
                      <p className="mas-page__muted">
                        {gap.releasesBehind === null
                          ? t('gap.behindUnknown', { latest: latest.version })
                          : t('gap.behind', { count: gap.releasesBehind, latest: latest.version })}
                      </p>
                    ) : null}
                    {gap.previewPending ? <p className="mas-page__muted">{t('gap.previewPending')}</p> : null}
                    {gap.status === 'behind' || gap.previewPending ? (
                      <div className="mas-page__actions">
                        <Button
                          size="sm"
                          variant="quiet"
                          icon={ArrowRight}
                          onClick={() => navigation.navigate({ screen: 'updates', collectionId: gap.collectionId })}
                        >
                          {gap.previewPending ? t('gap.review') : t('gap.prepare')}
                        </Button>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </Section>

      <Section heading={t('list.title')} sub={t('list.count', { count: filtered.length })}>
        <div className="mas-versions-toolbar">
          <SegmentedControl
            label={t('filter.label')}
            value={filter}
            options={VERSION_FILTERS.map((value) => ({ value, label: t(`filter.${value}`) }))}
            onChange={(value) => {
              setFilter(value)
              setPage(1)
            }}
          />
          <Switch
            label={t('snapshots.label')}
            description={t('snapshots.description')}
            checked={showSnapshots}
            disabled={savingSnapshots}
            onChange={(on) => void toggleSnapshots(on)}
          />
        </div>
        {snapshotsError === null ? null : (
          <ErrorState size="inline" title={t('snapshots.failed')} {...errorProps(i18n, snapshotsError)} />
        )}
        {filtered.length === 0 ? (
          <EmptyState
            title={t(`list.empty.${filter}.title`)}
            description={t(`list.empty.${filter}.body`)}
            action={
              filter === 'all' ? (
                <Button icon={RefreshCw} loading={refreshing} disabled={refreshing} onClick={() => void refresh()}>
                  {t('actions.refresh')}
                </Button>
              ) : (
                <Button
                  onClick={() => {
                    setFilter('all')
                    setPage(1)
                  }}
                >
                  {t('list.showAll')}
                </Button>
              )
            }
          />
        ) : (
          <>
            <ul className="mas-versions-list" aria-label={t('list.title')}>
              {shown.items.map((row) => (
                <VersionCard
                  key={row.id}
                  row={row}
                  context={context}
                  onRemove={setAsking}
                  removalId={removals[row.id] ?? null}
                  removeError={removeErrors[row.id] ?? null}
                />
              ))}
            </ul>
            <Pagination
              page={shown.page}
              pageCount={pageCount}
              onChange={setPage}
              label={t('list.pages')}
              totalItems={filtered.length}
              pageSize={VERSIONS_PAGE_SIZE}
            />
          </>
        )}
      </Section>

      <ConfirmDialog
        open={asking !== null}
        title={t('remove.confirm.title', { version: asking?.id ?? '' })}
        description={t('remove.confirm.description')}
        affects={[
          t('remove.confirm.files', {
            version: asking?.id ?? '',
            size: asking?.bytes === null || asking === null ? '' : formatBytes(asking.bytes, language),
          }),
          t('remove.confirm.again'),
        ]}
        untouched={[t('remove.confirm.collections'), t('remove.confirm.shared'), t('remove.confirm.minecraft')]}
        confirmLabel={t('actions.remove')}
        cancelLabel={t('common:actions.cancel')}
        tone="danger"
        busy={confirming}
        onConfirm={() => {
          if (asking !== null) void remove(asking)
        }}
        onCancel={() => setAsking(null)}
      />
    </div>
  )
}
