// Versions of Minecraft (F-506, F-211; wave 08, section 6.5; wave U4, D-158 to D-160): every version
// of the catalog, filtered by kind (all, stable, snapshots: the saved "show the snapshots" preference
// gives the first value) and by availability, grouped by series and dated, twenty a page, never in
// a scrolling frame. Each version carries its support status and why, its asset changes or their
// check, what of it is in the data folder, the space it takes and the collections that use it;
// install, verify, remove from the cache. A check of asset changes, of one version or of a whole
// series, is confirmed first with what it compares, what it may download and what it does not
// touch; its progress and outcome are shown above the list. The latest stable release is set apart
// with the gap of each current collection.
import { type IpcError } from '@mas/contracts/ipc'
import { ArrowRight, GitCompareArrows, Plus, RefreshCw, Settings } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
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
import { ScanPanel } from './ScanPanel.tsx'
import { SeriesSection } from './SeriesSection.tsx'
import { SupportBadge, SupportNote } from './SupportStatus.tsx'
import { VersionCard } from './VersionCard.tsx'
import {
  currentScan,
  defaultKindFilter,
  filterByKind,
  filterVersions,
  gapBadge,
  groupBySeries,
  pageCountOf,
  pageOfSeries,
  previousVersions,
  SCAN_BYTES_PER_VERSION,
  scanBlock,
  scanFailure,
  seriesPlan,
  VERSION_FILTERS,
  VERSION_KIND_FILTERS,
  versionPlan,
  VERSIONS_PAGE_SIZE,
  versionsInUse,
  type ScanPlan,
  type VersionFilter,
  type VersionKindFilter,
  type VersionsContext,
} from './versionsLogic.ts'
import './versions.css'

/** Where a check was asked, to show the engine's refusal there: a version id, or a series. */
const planKey = (plan: ScanPlan): string =>
  plan.series === null ? `version ${plan.versions[0] ?? ''}` : `series ${plan.series}`

const without = <V,>(record: Readonly<Record<string, V>>, key: string): Record<string, V> =>
  Object.fromEntries(Object.entries(record).filter(([name]) => name !== key))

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
  const scans = useStore(app.versions, (state) => state.scans)
  const compares = useStore(app.versions, (state) => state.compares)
  const dismissedScan = useStore(app.versions, (state) => state.dismissedScan)
  const collections = useStore(app.collections, (state) => state.rows)
  const active = useStore(app.operations, (state) => state.active)
  const recent = useStore(app.operations, (state) => state.recent)
  const licensed = useStore(app.settings, selectLicenseAttested)
  const clientVersion = useStore(app.studio, (state) => {
    const snapshot = state.snapshot.data
    return snapshot !== null && isGameRunning(snapshot.state) ? snapshot.version : null
  })
  /** null until chosen here: the filter follows the saved preference. */
  const [kind, setKind] = useState<VersionKindFilter | null>(null)
  const [filter, setFilter] = useState<VersionFilter>('all')
  const [page, setPage] = useState(1)
  const [refreshing, setRefreshing] = useState(false)
  const [savingSnapshots, setSavingSnapshots] = useState(false)
  const [snapshotsError, setSnapshotsError] = useState<IpcError | null>(null)
  const [asking, setAsking] = useState<VersionRow | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [removals, setRemovals] = useState<Readonly<Record<string, string>>>({})
  const [removeErrors, setRemoveErrors] = useState<Readonly<Record<string, IpcError>>>({})
  const [checking, setChecking] = useState<ScanPlan | null>(null)
  const [startingCheck, setStartingCheck] = useState(false)
  const [checkRefusals, setCheckRefusals] = useState<Readonly<Record<string, IpcError>>>({})

  useEffect(() => {
    void app.versions.load()
  }, [app])

  const previous = useMemo(() => previousVersions(rows), [rows])
  const order = useMemo(() => new Map(rows.map((row, index) => [row.id, index])), [rows])

  const context: VersionsContext = {
    licensed,
    active,
    inUse: versionsInUse({ active, collections, installs, scans, compares, clientVersion }),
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
    if (outcome.ok) setKind(null)
    else setSnapshotsError(outcome.error)
    setPage(1)
  }

  const check = async (plan: ScanPlan) => {
    setStartingCheck(true)
    const outcome = await app.versions.scan({ series: plan.series, versions: plan.versions, involved: plan.involved })
    setStartingCheck(false)
    setChecking(null)
    const key = planKey(plan)
    setCheckRefusals((current) => (outcome.ok ? without(current, key) : { ...current, [key]: outcome.error }))
  }

  const remove = async (row: VersionRow) => {
    setConfirming(true)
    const outcome = await app.operations.cleanCacheConfirmed({ versions: [row.id] })
    setConfirming(false)
    setAsking(null)
    if (outcome.ok) {
      setRemovals((current) => ({ ...current, [row.id]: outcome.value.operationId }))
      setRemoveErrors((current) => without(current, row.id))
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
        <>
          <Button icon={GitCompareArrows} onClick={() => navigation.navigate({ screen: 'versions-compare' })}>
            {t('actions.compare')}
          </Button>
          <Button icon={RefreshCw} loading={refreshing} disabled={refreshing} onClick={() => void refresh()}>
            {t('actions.refresh')}
          </Button>
        </>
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

  const kindShown = kind ?? defaultKindFilter(showSnapshots)
  const filtered = filterVersions(filterByKind(rows, kindShown), filter)
  const shown = pageOfSeries(groupBySeries(filtered), page, VERSIONS_PAGE_SIZE)
  const pageCount = pageCountOf(filtered.length, VERSIONS_PAGE_SIZE)
  const scan = currentScan(active, recent, dismissedScan)
  const latestStatus = latest?.support?.status ?? (latest?.supported === true ? 'supported' : 'not-yet')
  const showEverything = () => {
    setKind('all')
    setFilter('all')
    setPage(1)
  }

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
              <SupportBadge status={latestStatus} />
            </div>
            <p className="mas-page__muted">
              {t(`latest.checked.${latest.source}`, { date: formatDateTime(latest.checkedAt, language) })}
            </p>
            {latest.support !== null && (latestStatus === 'partial' || latestStatus === 'error') ? (
              <SupportNote support={latest.support} family={null} />
            ) : null}
            {latest.supported ? null : (
              <p className="mas-page__text">
                {t(latestStatus === 'error' ? 'latest.agentError' : 'latest.notSupported')}
              </p>
            )}
            {latestStatus === 'not-yet' ? (
              // D-247: new capture agents arrive through the update check, without a new application.
              <div className="mas-page__actions">
                <Button
                  size="sm"
                  variant="quiet"
                  icon={Settings}
                  onClick={() => navigation.navigate({ screen: 'settings', section: 'updates' })}
                >
                  {t('latest.newAgents')}
                </Button>
              </div>
            ) : null}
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
          <div className="mas-versions-filter">
            <p className="mas-versions-filter__label" aria-hidden="true">
              {t('kinds.label')}
            </p>
            <SegmentedControl
              label={t('kinds.label')}
              value={kindShown}
              options={VERSION_KIND_FILTERS.map((value) => ({ value, label: t(`kinds.${value}`) }))}
              onChange={(value) => {
                setKind(value)
                setPage(1)
              }}
            />
          </div>
          <div className="mas-versions-filter">
            <p className="mas-versions-filter__label" aria-hidden="true">
              {t('filter.label')}
            </p>
            <SegmentedControl
              label={t('filter.label')}
              value={filter}
              options={VERSION_FILTERS.map((value) => ({ value, label: t(`filter.${value}`) }))}
              onChange={(value) => {
                setFilter(value)
                setPage(1)
              }}
            />
          </div>
          <div className="mas-versions-toolbar__switch">
            <Switch
              label={t('snapshots.label')}
              description={t('snapshots.description')}
              checked={showSnapshots}
              disabled={savingSnapshots}
              onChange={(on) => void toggleSnapshots(on)}
            />
          </div>
        </div>
        {snapshotsError === null ? null : (
          <ErrorState size="inline" title={t('snapshots.failed')} {...errorProps(i18n, snapshotsError)} />
        )}
        {licensed ? null : (
          <Banner
            tone="info"
            heading={t('list.licence.title')}
            actions={
              <Button size="sm" icon={Settings} onClick={() => navigation.navigate({ screen: 'settings' })}>
                {t('installBlocked.licenseAction')}
              </Button>
            }
          >
            <p>{t('list.licence.body')}</p>
          </Banner>
        )}
        {scan === null ? null : <ScanPanel scan={scan} asked={scans[scan.id] ?? null} order={order} />}
        {filtered.length === 0 ? (
          <EmptyState
            title={t(`list.empty.${filter === 'all' ? kindShown : filter}.title`)}
            description={t(`list.empty.${filter === 'all' ? kindShown : filter}.body`)}
            action={
              filter === 'all' && kindShown === 'all' ? (
                <Button icon={RefreshCw} loading={refreshing} disabled={refreshing} onClick={() => void refresh()}>
                  {t('actions.refresh')}
                </Button>
              ) : (
                <Button onClick={showEverything}>{t('list.showAll')}</Button>
              )
            }
          />
        ) : (
          <>
            {shown.groups.map((group) => (
              <SeriesSection
                key={group.series}
                group={group}
                block={scanBlock(context, seriesPlan(rows, previous, group.series).involved)}
                refusal={checkRefusals[`series ${group.series}`] ?? null}
                onCheck={(series) => setChecking(seriesPlan(rows, previous, series))}
              >
                {group.rows.map((row) => (
                  <VersionCard
                    key={row.id}
                    row={row}
                    context={context}
                    onRemove={setAsking}
                    removalId={removals[row.id] ?? null}
                    removeError={removeErrors[row.id] ?? null}
                    checkBlock={scanBlock(context, versionPlan(rows, previous, row.id).involved)}
                    onCheck={(version) => setChecking(versionPlan(rows, previous, version.id))}
                    checkFailure={scanFailure(scan, row.id)}
                    checkRefusal={checkRefusals[`version ${row.id}`] ?? null}
                  />
                ))}
              </SeriesSection>
            ))}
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

      <ScanConfirmation
        plan={checking}
        busy={startingCheck}
        onConfirm={(plan) => void check(plan)}
        onCancel={() => setChecking(null)}
      />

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

/**
 * The confirmation of a check of asset changes (D-160): what is compared with what, how much may be
 * downloaded from Mojang (only what is missing), and what is not touched.
 */
function ScanConfirmation({
  plan,
  busy,
  onConfirm,
  onCancel,
}: {
  readonly plan: ScanPlan | null
  readonly busy: boolean
  readonly onConfirm: (plan: ScanPlan) => void
  readonly onCancel: () => void
}) {
  const { t, i18n } = useTranslation('versions')
  const affects: string[] = []
  if (plan !== null) {
    const [newest] = plan.pairs
    const oldest = plan.pairs.at(-1)
    if (plan.series === null) {
      if (newest !== undefined) {
        affects.push(
          newest.against === null
            ? t('check.confirm.versionAlone', { version: newest.version })
            : t('check.confirm.version', { version: newest.version, against: newest.against }),
        )
      }
    } else {
      affects.push(t('check.confirm.series', { count: plan.versions.length, series: plan.series }))
      if (oldest !== undefined) {
        affects.push(
          oldest.against === null
            ? t('check.confirm.oldestAlone', { version: oldest.version })
            : t('check.confirm.oldest', { version: oldest.version, against: oldest.against }),
        )
      }
      if (plan.left > 0) affects.push(t('check.confirm.left', { count: plan.left }))
    }
    affects.push(
      plan.missing.length === 0
        ? t('check.confirm.downloadNone')
        : t('check.confirm.download', {
            count: plan.missing.length,
            each: formatBytes(SCAN_BYTES_PER_VERSION, i18n.language),
            size: formatBytes(plan.missing.length * SCAN_BYTES_PER_VERSION, i18n.language),
          }),
      t('check.confirm.results'),
    )
  }
  return (
    <ConfirmDialog
      open={plan !== null}
      title={
        plan === null
          ? ''
          : plan.series === null
            ? t('check.confirm.titleVersion', { version: plan.versions[0] ?? '' })
            : t('check.confirm.titleSeries', { series: plan.series })
      }
      description={t('check.confirm.description')}
      affects={affects}
      untouched={[t('check.confirm.collections'), t('check.confirm.render'), t('check.confirm.minecraft')]}
      confirmLabel={t('check.confirm.start')}
      cancelLabel={t('common:actions.cancel')}
      busy={busy}
      onConfirm={() => {
        if (plan !== null) onConfirm(plan)
      }}
      onCancel={onCancel}
    />
  )
}
