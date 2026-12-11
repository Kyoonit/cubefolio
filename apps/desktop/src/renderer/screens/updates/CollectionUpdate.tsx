// The updates of one collection (F-401 to F-409): its state, then what fits it. A frozen collection
// says why nothing updates; a collection never generated leads to its generation; an operation
// running is followed live (with the studio for the game); a waiting preview shows its plan, its
// integration and its discard, and says when it is stale or cut; with nothing waiting, the preview
// it can run, and the latest integration with its failures to render again.
import { type UpdateIntegrateOutput, type WatchCheckOutput } from '@mas/contracts'
import { type CollectionDetail, type OperationSnapshot } from '@mas/contracts/ipc'
import { ArrowLeft, Clapperboard, FolderOpen, Play, RefreshCw, Search } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { breakable } from '../../components/BreakableText.tsx'
import { Button } from '../../components/Button.tsx'
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx'
import { EmptyState } from '../../components/EmptyState.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { ScreenHeader } from '../../components/ScreenHeader.tsx'
import { Skeleton, SkeletonGroup } from '../../components/Skeleton.tsx'
import { StatusBadge } from '../../components/StatusBadge.tsx'
import { useNavigation } from '../../navigation/navigation.ts'
import { useAppState } from '../../state/appStateContext.ts'
import { selectDetail, selectRow } from '../../state/collectionsStore.ts'
import { selectOperationsOf } from '../../state/operationsStore.ts'
import { selectLicenseAttested } from '../../state/settingsStore.ts'
import { shallowEqual, useStore } from '../../state/useStore.ts'
import { runningFor, unavailableReason } from '../collections/availability.ts'
import { detailProps, errorProps } from '../collections/errorProps.ts'
import { OperationPanel } from '../collections/OperationPanel.tsx'
import { Banner } from '../collections/PageParts.tsx'
import { reasonText } from '../collections/reasonText.ts'
import { useEngineQuery, type EngineQuery } from '../collections/useEngineQuery.ts'
import { DiscardAction } from './DiscardAction.tsx'
import { IntegrationPanel } from './IntegrationPanel.tsx'
import { LastIntegration } from './LastIntegration.tsx'
import { PlanSection } from './PlanSection.tsx'
import { PreviewPanel } from './PreviewPanel.tsx'
import {
  collectionPhase,
  latestFinished,
  latestIntegrationReport,
  leftoverOf,
  runsTheGame,
  updateStateOf,
  updateStateView,
  type CollectionPhase,
} from './updatesLogic.ts'
import { useStartOperation } from './useStartOperation.ts'
import './updates.css'

type StagedPhase = Extract<CollectionPhase, { readonly kind: 'staged' }>

export function CollectionUpdate({ id }: { readonly id: string }) {
  const { t, i18n } = useTranslation('updates')
  const app = useAppState()
  const navigation = useNavigation()
  const selectThisDetail = useCallback((state: Parameters<typeof selectDetail>[0]) => selectDetail(state, id), [id])
  const selectThisRow = useCallback((state: Parameters<typeof selectRow>[0]) => selectRow(state, id), [id])
  const selectThisOperations = useCallback(
    (state: Parameters<typeof selectOperationsOf>[0]) => selectOperationsOf(state, id),
    [id],
  )
  const detail = useStore(app.collections, selectThisDetail)
  const row = useStore(app.collections, selectThisRow)
  const operations = useStore(app.operations, selectThisOperations, shallowEqual)
  const active = useStore(app.operations, (state) => state.active)
  const watch = useEngineQuery('watch.check', {}, ['library.changed'])

  useEffect(() => {
    void app.collections.loadDetail(id)
    if (app.collections.getState().list.status === 'idle') void app.collections.loadList()
    if (app.operations.getState().listStatus === 'idle') void app.operations.load()
    return () => app.collections.forgetDetail(id)
  }, [app, id])

  const running = runningFor(active, id)
  const runningId = running?.id ?? null
  const previousRunning = useRef<string | null>(null)
  useEffect(() => {
    // What the operation changed shows once it ends: the plan it staged, the revision it wrote.
    if (previousRunning.current !== null && runningId === null) void app.collections.loadDetail(id)
    previousRunning.current = runningId
  }, [app, id, runningId])

  const back = (
    <Button
      variant="quiet"
      size="sm"
      icon={ArrowLeft}
      onClick={() => navigation.navigate({ screen: 'updates', collectionId: null })}
    >
      {t('collection.back')}
    </Button>
  )
  const name = detail.data?.show.collection.name ?? row?.collection.name ?? id
  const state = row === null ? null : updateStateOf(row, watch.data, running)
  const view = state === null ? null : updateStateView(state.kind)
  const header = (
    <ScreenHeader
      title={name}
      description={<span className="mas-page__mono">{breakable(id)}</span>}
      {...(view === null ? {} : { meta: <StatusBadge status={view.badge}>{t(view.key)}</StatusBadge> })}
      actions={
        <Button variant="quiet" icon={FolderOpen} onClick={() => navigation.navigate({ screen: 'collection', id })}>
          {t('collection.open')}
        </Button>
      }
    />
  )

  const data = detail.data
  if (data === null) {
    return (
      <div className="mas-page">
        <div>{back}</div>
        {header}
        {detail.status === 'error' && detail.error !== null ? (
          <ErrorState
            title={t('collection.error.title')}
            description={row?.collection.problem ?? t('collection.error.description')}
            untouched={t('collection.error.untouched')}
            code={detail.error.code}
            {...detailProps(i18n, detail.error)}
            action={<Button onClick={() => void app.collections.loadDetail(id)}>{t('common:actions.retry')}</Button>}
          />
        ) : (
          <SkeletonGroup label={t('collection.loading')}>
            <Skeleton variant="block" />
            <Skeleton lines={5} />
          </SkeletonGroup>
        )}
      </div>
    )
  }

  const phase = collectionPhase(data, watch.data, running)
  return (
    <div className="mas-page">
      <div>{back}</div>
      {header}
      <PhaseBody phase={phase} detail={data} name={name} watch={watch} />
      <Outcome operations={operations} phase={phase} detail={data} />
    </div>
  )
}

interface PhaseBodyProps {
  readonly phase: CollectionPhase
  readonly detail: CollectionDetail
  readonly name: string
  readonly watch: EngineQuery<WatchCheckOutput>
}

function PhaseBody({ phase, detail, name, watch }: PhaseBodyProps) {
  const { t } = useTranslation('updates')
  const app = useAppState()
  const navigation = useNavigation()
  const id = detail.show.collection.id
  const version = detail.show.collection.minecraftVersion
  const openCollection = (
    <Button variant="secondary" icon={FolderOpen} onClick={() => navigation.navigate({ screen: 'collection', id })}>
      {t('collection.open')}
    </Button>
  )

  switch (phase.kind) {
    case 'problem':
      return (
        <ErrorState
          title={t('phase.problem.title')}
          description={t('phase.problem.body')}
          untouched={t('collection.error.untouched')}
          action={openCollection}
        />
      )
    case 'recovering':
      return (
        <Banner
          tone="warning"
          heading={t('phase.recovering.title')}
          actions={
            <Button variant="secondary" icon={RefreshCw} onClick={() => void app.collections.loadDetail(id)}>
              {t('phase.recovering.action')}
            </Button>
          }
        >
          <p className="mas-page__text">{t('phase.recovering.body')}</p>
        </Banner>
      )
    case 'running':
      return <RunningPanel operation={phase.operation} name={name} />
    case 'frozen':
      return (
        <Banner
          tone="frozen"
          heading={t('phase.frozen.title', { version })}
          actions={
            <>
              <Button
                variant="secondary"
                icon={Search}
                onClick={() => navigation.navigate({ screen: 'explorer', collectionId: id })}
              >
                {t('phase.frozen.explorer')}
              </Button>
              {openCollection}
            </>
          }
        >
          <p className="mas-page__text">{t('phase.frozen.body', { version })}</p>
          <p className="mas-page__text">{t('phase.frozen.newer')}</p>
        </Banner>
      )
    case 'never-generated':
      return (
        <EmptyState
          icon={Play}
          title={t('phase.never.title')}
          description={t('phase.never.body', { version })}
          action={openCollection}
        />
      )
    case 'staged':
      return <StagedUpdate phase={phase} detail={detail} name={name} />
    case 'idle':
      return (
        <>
          <LeftoverNotice detail={detail} name={name} />
          <PreviewPanel detail={detail} name={name} watch={watch} kind={phase.watch} />
        </>
      )
  }
}

/** The images the last integration left in the staging area (rejected or undecided elements). */
function LeftoverNotice({ detail, name }: { readonly detail: CollectionDetail; readonly name: string }) {
  const { t } = useTranslation('updates')
  const leftover = leftoverOf(detail)
  if (leftover === null) return null
  return (
    <Banner
      tone="info"
      heading={t('phase.leftover.title', { count: leftover.images, version: leftover.version })}
      actions={<DiscardAction detail={detail} name={name} label={t('phase.leftover.discard')} />}
    >
      <p className="mas-page__text">{t('phase.leftover.body')}</p>
    </Banner>
  )
}

function RunningPanel({ operation, name }: { readonly operation: OperationSnapshot; readonly name: string }) {
  const { t } = useTranslation('updates')
  const navigation = useNavigation()
  return (
    <div className="mas-updates-stack">
      <OperationPanel operation={operation} name={name} />
      {runsTheGame(operation) ? (
        <div className="mas-page__actions">
          <p className="mas-page__muted">{t('phase.running.studio')}</p>
          <Button variant="secondary" icon={Clapperboard} onClick={() => navigation.navigate({ screen: 'studio' })}>
            {t('phase.running.studioAction')}
          </Button>
        </div>
      ) : (
        <p className="mas-page__muted">{t('phase.running.band')}</p>
      )}
    </div>
  )
}

function StagedUpdate({
  phase,
  detail,
  name,
}: {
  readonly phase: StagedPhase
  readonly detail: CollectionDetail
  readonly name: string
}) {
  const { t, i18n } = useTranslation('updates')
  const app = useAppState()
  const licensed = useStore(app.settings, selectLicenseAttested)
  const start = useStartOperation(detail.show.collection.id)
  const [resuming, setResuming] = useState(false)
  const { show, version, condition } = phase
  const id = detail.show.collection.id

  if (condition === 'unreadable') {
    const problem = show.staged.find((item) => item.planProblem !== null)?.planProblem ?? null
    return (
      <ErrorState
        title={t('phase.unreadable.title', { version })}
        description={problem ?? t('phase.unreadable.body')}
        untouched={t('phase.unreadable.untouched')}
        action={<DiscardAction detail={detail} name={name} variant="danger" />}
      />
    )
  }

  const integrable = condition === 'ready' || condition === 'stale'
  const latest = show.latestRelease ?? ''
  const integrateReason = unavailableReason('integrate', detail, { running: null, licensed, supported: null })

  return (
    <>
      {condition === 'interrupted' ? (
        <Banner
          tone="warning"
          heading={t('phase.interrupted.title', { version })}
          actions={
            <>
              <Button
                variant="primary"
                icon={Play}
                disabled={!licensed}
                loading={start.starting}
                onClick={() => {
                  start.clearError()
                  setResuming(true)
                }}
              >
                {t('phase.interrupted.resume')}
              </Button>
              <DiscardAction detail={detail} name={name} />
            </>
          }
        >
          <p className="mas-page__text">{t('phase.interrupted.body')}</p>
          {licensed ? null : <p className="mas-page__text">{t('preview.blocked.license.body')}</p>}
        </Banner>
      ) : null}
      {condition === 'other-revision' ? (
        <Banner
          tone="warning"
          heading={t('phase.otherRevision.title', { version })}
          actions={<DiscardAction detail={detail} name={name} variant="danger" />}
        >
          <p className="mas-page__text">
            {integrateReason === null ? t('phase.otherRevision.body') : reasonText(t, integrateReason)}
          </p>
        </Banner>
      ) : null}
      {condition === 'stale' ? (
        <Banner
          tone="warning"
          heading={t('phase.stale.title', { version, latest })}
          actions={<DiscardAction detail={detail} name={name} label={t('phase.stale.discard', { latest })} />}
        >
          <p className="mas-page__text">{t('phase.stale.body', { version, latest })}</p>
          <ul className="mas-updates-lines">
            <li>{t('phase.stale.integrate', { version, latest })}</li>
            <li>{t('phase.stale.discardFirst', { version, latest })}</li>
          </ul>
        </Banner>
      ) : null}
      {start.error === null ? null : (
        <ErrorState
          size="inline"
          title={t('preview.refused')}
          {...errorProps(i18n, start.error)}
          untouched={t('preview.untouched')}
        />
      )}
      <PlanSection
        collectionId={id}
        show={show}
        reviewable={integrable}
        acknowledged={detail.expectedFailures}
        canChangeExpected={!detail.show.collection.frozen}
      />
      {integrable ? <IntegrationPanel detail={detail} show={show} name={name} /> : null}
      <ConfirmDialog
        open={resuming}
        title={t('phase.interrupted.confirm.title', { name })}
        description={t('phase.interrupted.confirm.description', { version })}
        affects={[t('preview.confirm.renders', { version }), t('preview.confirm.staged')]}
        untouched={[
          t('preview.confirm.library'),
          t('preview.confirm.otherCollections'),
          t('preview.confirm.minecraft'),
        ]}
        confirmLabel={t('phase.interrupted.resume')}
        busy={start.starting}
        onConfirm={() => void start.preview({ version, full: show.plan?.full ?? false }).then(() => setResuming(false))}
        onCancel={() => setResuming(false)}
      />
    </>
  )
}

/** What the latest operation of this collection, finished in this window, came to. */
function Outcome({
  operations,
  phase,
  detail,
}: {
  readonly operations: readonly OperationSnapshot[]
  readonly phase: CollectionPhase
  readonly detail: CollectionDetail
}) {
  const { t, i18n } = useTranslation('updates')
  const app = useAppState()
  const licensed = useStore(app.settings, selectLicenseAttested)
  if (phase.kind === 'running') return null
  const latest = latestFinished(operations, ['integrate', 'discard', 'preview', 'regenerate'])
  const failedLatest = latest !== null && latest.state !== 'succeeded' ? latest : null

  let notice = null
  if (failedLatest !== null) {
    notice =
      failedLatest.state === 'cancelled' ? (
        <Banner tone="info" heading={t(`outcome.cancelled.${failedLatest.kind}`)}>
          <p className="mas-page__text">{t(`outcome.cancelledBody.${failedLatest.kind}`)}</p>
        </Banner>
      ) : failedLatest.error === null ? null : (
        <ErrorState
          size="inline"
          title={t(`outcome.failed.${failedLatest.kind}`)}
          {...errorProps(i18n, failedLatest.error)}
          untouched={t(`outcome.untouched.${failedLatest.kind}`)}
        />
      )
  } else if (latest?.kind === 'discard' && phase.kind === 'idle') {
    notice = (
      <Banner tone="info" heading={t('outcome.discarded.title')}>
        <p className="mas-page__text">{t('outcome.discarded.body')}</p>
      </Banner>
    )
  }

  if (phase.kind !== 'idle') return notice
  const result: UpdateIntegrateOutput | null =
    latest?.kind === 'integrate' && latest.state === 'succeeded' ? latest.result : null
  const fromHistory = latestIntegrationReport(detail)
  const reportId = result?.report?.id ?? fromHistory?.reportId ?? null
  if (reportId === null) return notice
  return (
    <>
      {notice}
      <LastIntegration
        key={reportId}
        detail={detail}
        reportId={reportId}
        at={result === null ? (fromHistory?.at ?? '') : (latest?.finishedAt ?? fromHistory?.at ?? '')}
        version={result?.version ?? fromHistory?.version ?? detail.show.collection.minecraftVersion}
        result={result}
        canRegenerate={licensed && !detail.show.collection.frozen}
      />
    </>
  )
}
