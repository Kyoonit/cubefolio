// The dashboard (F-502, wave 08 section 6.7): the one main action the state calls for (D-75), the
// active collection, the counters of the library, the updates waiting (F-516: a newer stable
// release, images in a staging area), the latest versions of Minecraft and whether they can be
// rendered, and the last operations. Every counter and indicator leads to the screen it counts,
// filtered (dashboardLinks.ts); a counter at zero leads nowhere.
import { type AssetType, type VersionsList, type WatchCheckOutput } from '@mas/contracts'
import { type IpcError, type OperationSnapshot, type OperationState } from '@mas/contracts/ipc'
import { ArrowRight, FolderOpen, FolderPlus, Play, Plus, RotateCcw, Settings } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { BreakableText, breakable } from '../../components/BreakableText.tsx'
import { Button } from '../../components/Button.tsx'
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx'
import { DataList, type DataColumn } from '../../components/DataList.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { Notification } from '../../components/Notification.tsx'
import { ProgressBar } from '../../components/ProgressBar.tsx'
import { PropertyList } from '../../components/PropertyList.tsx'
import { ScreenHeader } from '../../components/ScreenHeader.tsx'
import { Skeleton, SkeletonGroup } from '../../components/Skeleton.tsx'
import { StatusBadge, type StatusKind } from '../../components/StatusBadge.tsx'
import { useNavigation, type Route } from '../../navigation/navigation.ts'
import { useAppState } from '../../state/appStateContext.ts'
import { selectDetail, type CollectionRow } from '../../state/collectionsStore.ts'
import { selectResumable } from '../../state/operationsStore.ts'
import { selectLicenseAttested } from '../../state/settingsStore.ts'
import { useStore } from '../../state/useStore.ts'
import { runningFor } from '../collections/availability.ts'
import { statusView } from '../collections/collectionStatus.ts'
import { formatDate, formatNumber } from '../collections/format.ts'
import { progressView } from '../collections/generationLogic.ts'
import { Banner, Card, Section, StatTile, Tiles } from '../collections/PageParts.tsx'
import '../collections/screens.css'
import { useEngineQuery, type EngineQuery } from '../collections/useEngineQuery.ts'
import { errorProps } from '../collections/errorProps.ts'
import { launchEnvironmentLines } from '../collections/profileText.ts'
import { useCollectionEnvironment } from '../collections/useCollectionEnvironment.ts'
import { errorMessage } from '../../shell/errors.ts'
import { useFolderOpener } from '../settings/SettingsParts.tsx'
import {
  explorerRoute,
  lastUpdateCounts,
  lastUpdateRoute,
  mainActionRoute,
  operationRoute,
  problemsRoute,
  typeRoute,
  updateIndicators,
  updatesRoute,
  type UpdateIndicator,
} from './dashboardLinks.ts'
import {
  chooseMainAction,
  latestVersions,
  libraryCounters,
  pickActiveCollection,
  recentOperations,
  watchStatusOf,
  type MainAction,
} from './dashboardLogic.ts'
import './dashboard.css'

const STATE_BADGE: Readonly<Record<OperationState, StatusKind>> = {
  running: 'running',
  succeeded: 'ok',
  failed: 'error',
  cancelled: 'cancelled',
  interrupted: 'paused',
}

const TYPES: readonly AssetType[] = ['block', 'item', 'entity']

export function DashboardScreen() {
  const { t, i18n } = useTranslation('dashboard')
  const language = i18n.language
  const app = useAppState()
  const navigation = useNavigation()
  const library = useStore(app.library, (state) => state.status)
  const libraryPending = useStore(app.library, (state) => state.pending)
  const libraryError = useStore(app.library, (state) => state.actionError)
  const listStatus = useStore(app.collections, (state) => state.list.status)
  const rows = useStore(app.collections, (state) => state.rows)
  const activeOperations = useStore(app.operations, (state) => state.active)
  const recent = useStore(app.operations, (state) => state.recent)
  const resumable = useStore(app.operations, selectResumable)
  const licensed = useStore(app.settings, selectLicenseAttested)
  const watch = useEngineQuery('watch.check', {}, ['library.changed'])
  const versions = useEngineQuery('versions.list', {})
  const [startError, setStartError] = useState<IpcError | null>(null)
  const [starting, setStarting] = useState(false)
  // The collection whose generation waits for the confirmation (UI-07: it runs the game).
  const [asking, setAsking] = useState<string | null>(null)

  const active = pickActiveCollection(rows)
  const activeId = active?.id ?? null
  const detail = useStore(app.collections, (state) => (activeId === null ? null : selectDetail(state, activeId)))

  useEffect(() => {
    if (app.collections.getState().list.status === 'idle') void app.collections.loadList()
    if (app.operations.getState().listStatus === 'idle') void app.operations.load()
  }, [app])
  useEffect(() => {
    if (activeId === null) return undefined
    void app.collections.loadDetail(activeId)
    return () => app.collections.forgetDetail(activeId)
  }, [app, activeId])

  const running = activeId === null ? null : runningFor(activeOperations, activeId)
  const action = chooseMainAction({
    library,
    listRead: listStatus === 'ready',
    rows,
    active,
    resumable,
    running,
    watch: watch.data,
  })
  const counters = libraryCounters(rows)
  const nameOf = (id: string | null) =>
    id === null ? t('operations.library') : (rows.find((row) => row.id === id)?.collection.name ?? id)
  const go = (route: Route) => navigation.navigate(route)
  const open = (id: string) => go({ screen: 'collection', id })

  const generate = async (id: string) => {
    setStarting(true)
    setStartError(null)
    const outcome = await app.operations.generate(id)
    setStarting(false)
    if (outcome.ok) open(id)
    else setStartError(outcome.error)
  }
  const confirmGenerate = async () => {
    if (asking === null) return
    await generate(asking)
    setAsking(null)
  }
  const askedVersion = rows.find((row) => row.id === asking)?.collection.minecraftVersion ?? ''
  // Wave U6B (review R): the packs and mods the game starts with, read once a collection is asked.
  const askedEnvironment = useCollectionEnvironment(asking)

  const stagedRows = rows.filter((row) => row.facts?.status === 'staged')
  const problemRows = rows.filter((row) => row.facts?.status === 'problem' || row.facts?.status === 'recovering')
  const elements = rows.reduce((sum, row) => sum + (row.facts?.elements ?? 0), 0)
  const openList = () => go({ screen: 'collections' })
  const libraryReady = library.data?.state === 'ready'

  const activeCounts = detail?.data?.counts ?? null
  const operations = recentOperations(activeOperations, recent)
  const operationColumns: DataColumn<OperationSnapshot>[] = [
    {
      id: 'operation',
      header: t('operations.columns.operation'),
      primary: true,
      cell: (operation) => (
        <span className="mas-cell-stack">
          <span>{t(`collections:operationKind.${operation.kind}`)}</span>
          <span className="mas-page__muted">
            {operation.kind === 'scan' ? t('operations.versions') : nameOf(operation.collectionId)}
          </span>
        </span>
      ),
    },
    {
      id: 'state',
      header: t('operations.columns.state'),
      cell: (operation) => (
        <StatusBadge status={STATE_BADGE[operation.state]}>{t(`common:status.${operation.state}`)}</StatusBadge>
      ),
    },
    {
      id: 'at',
      header: t('operations.columns.at'),
      cell: (operation) => formatDate(language, operation.finishedAt ?? operation.startedAt, true),
    },
  ]

  return (
    <div className="mas-page">
      <ScreenHeader title={t('title')} description={t('description')} />

      {libraryReady && library.data !== null && library.data.problem !== null ? (
        <Notification tone="warning" title={t('libraryProblem')} message={breakable(library.data.problem)} />
      ) : null}

      <MainActionCard
        action={action}
        nameOf={nameOf}
        open={open}
        go={go}
        generate={setAsking}
        starting={starting}
        startError={startError}
        libraryPending={libraryPending}
        libraryError={libraryError}
        generateReason={(id) => {
          const row = rows.find((item) => item.id === id)
          const version = row?.collection.minecraftVersion ?? null
          const supported = versions.data?.versions.find((item) => item.id === version)?.supported ?? null
          if (supported === false) return t('collections:unavailable.unsupported', { version: version ?? '' })
          if (!licensed) return t('collections:unavailable.license')
          return null
        }}
      />
      <ConfirmDialog
        open={asking !== null}
        title={t('studio:launch.confirm.titleFirst', { name: asking === null ? '' : nameOf(asking) })}
        description={t('studio:launch.confirm.description', { version: askedVersion })}
        affects={[
          t('studio:launch.confirm.prepare', { version: askedVersion }),
          ...(askedEnvironment === null ? [] : launchEnvironmentLines(t, language, askedEnvironment)),
          t('studio:launch.confirm.renderAll'),
          t('studio:launch.confirm.staged'),
        ]}
        untouched={[t('studio:launch.confirm.library'), t('studio:launch.confirm.minecraft')]}
        confirmLabel={t('studio:launch.startFirst')}
        cancelLabel={t('common:actions.cancel')}
        busy={starting}
        onConfirm={() => void confirmGenerate()}
        onCancel={() => setAsking(null)}
      />

      {libraryReady && active !== null ? (
        <Section
          heading={t('active.title', { name: active.collection.name })}
          sub={t('active.sub', {
            id: active.id,
            kind: t(`collections:kind.${active.collection.kind}`),
            version: active.collection.minecraftVersion ?? t('collections:list.unknown'),
          })}
          actions={
            <Button size="sm" trailingIcon={ArrowRight} onClick={() => open(active.id)}>
              {t('active.open')}
            </Button>
          }
        >
          {active.facts === null ? null : (
            <div className="mas-page__actions">
              <StatusBadge status={statusView(active.facts.status, watchStatusOf(watch.data, active.id)).badge}>
                {t(`collections:${statusView(active.facts.status, watchStatusOf(watch.data, active.id)).key}`)}
              </StatusBadge>
              {active.facts.lastGeneratedAt === null ? null : (
                <span className="mas-page__muted">
                  {t('active.generated', { date: formatDate(language, active.facts.lastGeneratedAt, true) })}
                </span>
              )}
            </div>
          )}
          {activeCounts === null ? (
            <p className="mas-page__muted">{t('active.noImages')}</p>
          ) : (
            <ActiveTiles collectionId={active.id} total={activeCounts.total} byType={activeCounts.byType} go={go} />
          )}
        </Section>
      ) : null}

      {libraryReady ? (
        <Section heading={t('library.title')} sub={<BreakableText text={library.data?.path ?? ''} />}>
          <Tiles>
            <StatTile
              label={t('library.collections')}
              value={formatNumber(language, counters.collections)}
              onOpen={openList}
            />
            <StatTile
              label={t('library.staged')}
              value={formatNumber(language, counters.staged)}
              hint={t('library.stagedHint')}
              {...(counters.staged > 0 ? { onOpen: () => go(updatesRoute(stagedRows.map((row) => row.id))) } : {})}
            />
            <StatTile
              label={t('library.problems')}
              value={formatNumber(language, counters.problems)}
              {...(counters.problems > 0 ? { onOpen: () => go(problemsRoute(problemRows)) } : {})}
            />
            <StatTile
              label={t('library.images')}
              value={formatNumber(language, elements)}
              hint={t('library.imagesHint')}
              {...(rows.length > 0 ? { onOpen: openList } : {})}
            />
          </Tiles>
        </Section>
      ) : null}

      {libraryReady && rows.length > 0 ? (
        <UpdatesSection watch={watch} rows={rows} nameOf={nameOf} go={go} activeId={activeId} />
      ) : null}

      <div className="mas-page__columns">
        <Section
          heading={t('minecraft.title')}
          sub={t('minecraft.sub')}
          actions={
            <Button size="sm" trailingIcon={ArrowRight} onClick={() => go({ screen: 'versions' })}>
              {t('minecraft.open')}
            </Button>
          }
        >
          <MinecraftVersions query={versions} />
        </Section>
        <Section
          heading={t('operations.title')}
          actions={
            <Button size="sm" trailingIcon={ArrowRight} onClick={() => go({ screen: 'reports' })}>
              {t('operations.open')}
            </Button>
          }
        >
          {operations.length === 0 ? (
            <p className="mas-page__muted">{t('operations.empty')}</p>
          ) : (
            <DataList
              caption={t('operations.title')}
              columns={operationColumns}
              rows={operations}
              rowKey={(operation) => operation.id}
              onOpen={(operation) => {
                const route = operationRoute(operation)
                if (route !== null) go(route)
              }}
              stackBelow="lg"
            />
          )}
        </Section>
      </div>
    </div>
  )
}

interface ActiveTilesProps {
  readonly collectionId: string
  readonly total: number
  readonly byType: Readonly<Record<string, number>>
  readonly go: (route: Route) => void
}

/**
 * The counters of the active collection, each opening its explorer filtered; what the latest
 * integration added and changed is read from the facets of the explorer (one item asked), again
 * whenever the library changes.
 */
function ActiveTiles({ collectionId, total, byType, go }: ActiveTilesProps) {
  const { t, i18n } = useTranslation('dashboard')
  const language = i18n.language
  const search = useEngineQuery(
    'explorer.search',
    {
      collectionId,
      text: '',
      language: 'en',
      filters: {},
      group: false,
      sort: 'game',
      offset: 0,
      limit: 1,
    },
    ['library.changed'],
  )
  const changes = search.data?.state === 'ready' ? lastUpdateCounts(search.data.facets) : null
  return (
    <>
      <Tiles>
        <StatTile
          label={t('active.total')}
          value={formatNumber(language, total)}
          {...(total > 0 ? { onOpen: () => go(explorerRoute(collectionId)) } : {})}
        />
        {TYPES.map((type) => {
          const count = byType[type] ?? 0
          return (
            <StatTile
              key={type}
              label={t(`collections:assetType.${type}`)}
              value={formatNumber(language, count)}
              {...(type === 'entity' ? { hint: t('active.entitiesHint') } : {})}
              {...(count > 0 ? { onOpen: () => go(typeRoute(collectionId, type)) } : {})}
            />
          )
        })}
        {changes === null ? null : (
          <>
            <StatTile
              label={t('active.new')}
              value={formatNumber(language, changes.new)}
              hint={t('active.lastUpdateHint')}
              {...(changes.new > 0 ? { onOpen: () => go(lastUpdateRoute(collectionId, ['new'])) } : {})}
            />
            <StatTile
              label={t('active.updated')}
              value={formatNumber(language, changes.updated)}
              hint={t('active.lastUpdateHint')}
              {...(changes.updated > 0 ? { onOpen: () => go(lastUpdateRoute(collectionId, ['updated'])) } : {})}
            />
          </>
        )}
      </Tiles>
      {search.data === null && search.status === 'error' ? (
        <div className="mas-page__actions">
          <span className="mas-page__muted">{t('active.changesError')}</span>
          <Button size="sm" variant="quiet" icon={RotateCcw} onClick={search.reload}>
            {t('common:actions.retry')}
          </Button>
        </div>
      ) : null}
    </>
  )
}

interface UpdatesSectionProps {
  readonly watch: EngineQuery<WatchCheckOutput>
  readonly rows: readonly CollectionRow[]
  readonly nameOf: (id: string | null) => string
  readonly go: (route: Route) => void
  readonly activeId: string | null
}

/**
 * The updates waiting: a newer stable release than a followed collection holds (F-516, read by
 * watch.check, which changes nothing), a preview of it waiting, images in a staging area. Each
 * indicator opens Updates on its collection; the button of the part opens Updates on all.
 */
function UpdatesSection({ watch, rows, nameOf, go, activeId }: UpdatesSectionProps) {
  const { t, i18n } = useTranslation('dashboard')
  const indicators = updateIndicators(watch.data, rows)
  const ordered = [
    ...indicators.filter((item) => item.collectionId === activeId),
    ...indicators.filter((item) => item.collectionId !== activeId),
  ]
  const checked =
    watch.data === null
      ? undefined
      : t(`updates.checked.${watch.data.source}`, { date: formatDate(i18n.language, watch.data.checkedAt, true) })
  return (
    <Section
      heading={t('updates.title')}
      {...(checked === undefined ? {} : { sub: checked })}
      actions={
        <Button size="sm" trailingIcon={ArrowRight} onClick={() => go({ screen: 'updates', collectionId: null })}>
          {t('updates.open')}
        </Button>
      }
    >
      {watch.data === null && watch.status === 'error' && watch.error !== null ? (
        <ErrorState
          size="inline"
          title={t('updates.error')}
          {...errorProps(i18n, watch.error)}
          action={<Button onClick={watch.reload}>{t('common:actions.retry')}</Button>}
        />
      ) : null}
      {watch.data === null && watch.status !== 'error' ? (
        <SkeletonGroup label={t('updates.loading')}>
          <Skeleton lines={2} />
        </SkeletonGroup>
      ) : null}
      {watch.data !== null && ordered.length === 0 ? <p className="mas-page__muted">{t('updates.none')}</p> : null}
      {ordered.length === 0 ? null : (
        <div className="mas-dashboard-indicators">
          {ordered.map((indicator) => (
            <IndicatorBanner
              key={`${indicator.kind}-${indicator.collectionId}`}
              indicator={indicator}
              name={nameOf(indicator.collectionId)}
              go={go}
            />
          ))}
        </div>
      )}
      {watch.data === null || watch.data.warning === null ? null : (
        <p className="mas-page__muted">{watch.data.warning}</p>
      )}
    </Section>
  )
}

function IndicatorBanner({
  indicator,
  name,
  go,
}: {
  readonly indicator: UpdateIndicator
  readonly name: string
  readonly go: (route: Route) => void
}) {
  const { t } = useTranslation('dashboard')
  const key =
    indicator.kind === 'new-version' ? 'newVersion' : indicator.kind === 'preview-pending' ? 'preview' : 'staged'
  const values = indicator.kind === 'staged' ? { name } : { name, latest: indicator.latest, current: indicator.current }
  return (
    <Banner
      tone="info"
      heading={t(`updates.${key}.title`, values)}
      actions={
        <Button size="sm" trailingIcon={ArrowRight} onClick={() => go(updatesRoute([indicator.collectionId]))}>
          {t(`updates.${key}.action`)}
        </Button>
      }
    >
      <p>{t(`updates.${key}.body`, values)}</p>
      {indicator.kind === 'new-version' && !indicator.supported ? (
        <p>{t('updates.newVersion.unsupported', values)}</p>
      ) : null}
    </Banner>
  )
}

function MinecraftVersions({ query }: { readonly query: EngineQuery<VersionsList> }) {
  const { t, i18n } = useTranslation('dashboard')
  if (query.data === null) {
    return query.status === 'error' && query.error !== null ? (
      <ErrorState
        size="inline"
        title={t('minecraft.error')}
        {...errorProps(i18n, query.error)}
        action={<Button onClick={query.reload}>{t('common:actions.retry')}</Button>}
      />
    ) : (
      <SkeletonGroup label={t('minecraft.loading')}>
        <Skeleton lines={3} />
      </SkeletonGroup>
    )
  }
  const latest = latestVersions(query.data)
  const badge = (supported: boolean) =>
    supported ? (
      <StatusBadge status="ok">{t('minecraft.supported')}</StatusBadge>
    ) : (
      <StatusBadge status="warning">{t('minecraft.unsupported')}</StatusBadge>
    )
  const value = (id: string, supported: boolean): ReactNode => (
    <span className="mas-page__actions">
      <span className="mas-page__mono">{breakable(id)}</span>
      {badge(supported)}
    </span>
  )
  return (
    <>
      <PropertyList
        items={[
          { id: 'release', label: t('minecraft.release'), value: value(latest.release.id, latest.release.supported) },
          ...(latest.snapshot === null
            ? []
            : [
                {
                  id: 'snapshot',
                  label: t('minecraft.snapshot'),
                  value: value(latest.snapshot.id, latest.snapshot.supported),
                },
              ]),
          {
            id: 'catalog',
            label: t('minecraft.catalog'),
            value: t(`minecraft.source.${latest.source}`, { date: formatDate(i18n.language, latest.fetchedAt, true) }),
          },
        ]}
      />
      {latest.release.supported ? null : <p className="mas-page__muted">{t('minecraft.unsupportedHint')}</p>}
      {latest.warning === null ? null : <p className="mas-page__muted">{latest.warning}</p>}
    </>
  )
}

interface MainActionCardProps {
  readonly action: MainAction
  readonly nameOf: (id: string | null) => string
  readonly open: (id: string) => void
  readonly go: (route: Route) => void
  /** Asks for the confirmation of a generation of this collection. */
  readonly generate: (id: string) => void
  readonly generateReason: (id: string) => string | null
  readonly starting: boolean
  readonly startError: IpcError | null
  readonly libraryPending: string | null
  readonly libraryError: IpcError | null
}

function MainActionCard(props: MainActionCardProps) {
  const { action, nameOf, open, go, generate, generateReason, starting, startError, libraryPending, libraryError } =
    props
  const { t, i18n } = useTranslation('dashboard')
  const app = useAppState()
  const navigation = useNavigation()
  const folders = useFolderOpener()
  const destination = mainActionRoute(action)
  const follow = () => {
    if (destination !== null) go(destination)
  }
  const toSettings = (
    <Button icon={Settings} onClick={() => navigation.navigate({ screen: 'settings' })}>
      {t('main.chooseFolder')}
    </Button>
  )
  const retry = (
    <Button icon={RotateCcw} onClick={() => void app.library.load()}>
      {t('common:actions.retry')}
    </Button>
  )
  const openButton = (id: string, primary = true) => (
    <Button variant={primary ? 'primary' : 'secondary'} trailingIcon={ArrowRight} onClick={() => open(id)}>
      {t('main.openCollection')}
    </Button>
  )
  const refusal = (error: IpcError | null, title: string) =>
    error === null ? null : (
      <ErrorState size="inline" title={title} untouched={t('main.untouched')} {...errorProps(i18n, error)} />
    )

  switch (action.kind) {
    case 'loading':
      return (
        <SkeletonGroup label={t('main.loading')}>
          <Skeleton variant="block" />
        </SkeletonGroup>
      )
    case 'library-error':
      return (
        <ErrorState
          title={t('main.libraryError.title')}
          description={t('main.libraryError.description')}
          untouched={t('main.untouched')}
          action={retry}
        />
      )
    case 'library-missing':
      return (
        <Banner
          tone="warning"
          heading={t('main.missing.title')}
          actions={
            <>
              {retry}
              {toSettings}
            </>
          }
        >
          <p>{t('main.missing.body')}</p>
          <p className="mas-page__mono">
            <BreakableText text={action.path} />
          </p>
        </Banner>
      )
    case 'library-not-initialized':
      return (
        <Card tone="accent">
          <h2 className="mas-card__title">{t('main.notInitialized.title')}</h2>
          <p className="mas-page__text">{t('main.notInitialized.body')}</p>
          <p className="mas-page__mono">
            <BreakableText text={action.path} />
          </p>
          <div className="mas-page__actions">
            <Button
              variant="primary"
              icon={FolderPlus}
              loading={libraryPending === 'init'}
              onClick={() => void app.library.init()}
            >
              {t('main.notInitialized.action')}
            </Button>
            {toSettings}
          </div>
          {refusal(libraryError, t('main.notInitialized.refused'))}
        </Card>
      )
    case 'library-unreadable':
      return (
        <Banner
          tone="warning"
          heading={t('main.unreadable.title')}
          actions={
            <>
              {retry}
              <Button icon={FolderOpen} onClick={() => folders.open('library')}>
                {t('main.openLibrary')}
              </Button>
              {toSettings}
            </>
          }
        >
          <p>{t('main.unreadable.body')}</p>
          {/* The engine says why in English: its words are a detail, below the sentence (UI-02). */}
          {action.problem === null ? null : (
            <p className="mas-page__muted mas-page__mono">
              {t('collections:list.fact.engineDetail', { detail: action.problem })}
            </p>
          )}
          <p className="mas-page__mono">
            <BreakableText text={action.path} />
          </p>
          {folders.error === null ? null : (
            <ErrorState
              size="inline"
              title={t('collections:detail.folderFailed')}
              {...errorProps(i18n, folders.error)}
            />
          )}
        </Banner>
      )
    case 'interrupted': {
      const id = action.operation.collectionId
      return (
        <Card tone="accent">
          <h2 className="mas-card__title">{t('main.interrupted.title', { name: nameOf(id) })}</h2>
          <p className="mas-page__text">
            {action.operation.error === null ? t('main.interrupted.body') : errorMessage(i18n, action.operation.error)}
          </p>
          <p className="mas-page__muted">{t('main.interrupted.hint')}</p>
          {id === null ? null : (
            <div className="mas-page__actions">
              <Button variant="primary" icon={Play} loading={starting} onClick={() => generate(id)}>
                {t('main.interrupted.action')}
              </Button>
              {openButton(id, false)}
            </div>
          )}
          {refusal(startError, t('main.startRefused'))}
        </Card>
      )
    }
    case 'no-collections':
      return (
        <Card tone="accent">
          <h2 className="mas-card__title">{t('main.empty.title')}</h2>
          <p className="mas-page__text">{t('main.empty.body')}</p>
          <div className="mas-page__actions">
            <Button variant="primary" icon={Plus} onClick={() => navigation.navigate({ screen: 'collection-new' })}>
              {t('main.empty.action')}
            </Button>
          </div>
        </Card>
      )
    case 'running': {
      const progress = progressView(action.operation)
      return (
        <Card tone="accent">
          <h2 className="mas-card__title">
            {t('main.running.title', {
              kind: t(`collections:operationKind.${action.operation.kind}`),
              name: nameOf(action.collectionId),
            })}
          </h2>
          <ProgressBar
            label={t(`collections:stage.${action.operation.stage}`)}
            value={progress?.value ?? null}
            max={progress?.max ?? 1}
            compact
          />
          <div className="mas-page__actions">
            <Button variant="primary" trailingIcon={ArrowRight} onClick={follow}>
              {t('main.running.action')}
            </Button>
          </div>
        </Card>
      )
    }
    case 'problem':
    case 'recovering':
    case 'staged':
    case 'new-version':
    case 'ready': {
      const key = action.kind === 'new-version' ? 'newVersion' : action.kind
      const values = {
        name: nameOf(action.collectionId),
        ...(action.kind === 'new-version' ? { latest: action.latest, current: action.current } : {}),
      }
      const body =
        action.kind === 'ready'
          ? t(
              `main.ready.${action.watch === 'up-to-date' ? 'upToDate' : action.watch === 'behind' ? 'behind' : 'unknown'}`,
              values,
            )
          : t(`main.${key}.body`, values)
      return (
        <Card {...(action.kind === 'ready' ? {} : { tone: 'accent' as const })}>
          <h2 className="mas-card__title">{t(`main.${key}.title`, values)}</h2>
          <p className="mas-page__text">{body}</p>
          <div className="mas-page__actions">
            <Button variant="primary" trailingIcon={ArrowRight} onClick={follow}>
              {t(`main.${key}.action`)}
            </Button>
          </div>
        </Card>
      )
    }
    case 'never-generated': {
      const id = action.collectionId
      const reason = generateReason(id)
      return (
        <Card tone="accent">
          <h2 className="mas-card__title">{t('main.neverGenerated.title', { name: nameOf(id) })}</h2>
          <p className="mas-page__text">{t('main.neverGenerated.body')}</p>
          <div className="mas-page__actions">
            <Button
              variant="primary"
              icon={Play}
              loading={starting}
              disabled={reason !== null}
              onClick={() => generate(id)}
            >
              {t('main.neverGenerated.action')}
            </Button>
            {openButton(id, false)}
          </div>
          {reason === null ? null : <p className="mas-page__muted">{reason}</p>}
          {refusal(startError, t('main.startRefused'))}
        </Card>
      )
    }
  }
}
