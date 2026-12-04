// The Rendering Studio (F-507, F-511; wave 08, section 6.4): what the game client does now, in plain
// words, followed live through `studio.updated`: its state, its version, agent, graphics backend and
// capabilities, the stages of the run (wave U3), the progress by render type and by category with
// the rate and the time left, the live feed of the latest renders (RenderFeed), the failures grouped by cause (relaunched on request), the last lines of the
// journal (the full journal has its own page), the launch of a render, the clean stop of the
// session and the resume of an interrupted one. The rest of the window stays usable meanwhile.
import { type IpcError } from '@mas/contracts/ipc'
import { ArrowRight, CircleStop, Play, RotateCcw, ScrollText } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button.tsx'
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { ProgressBar } from '../../components/ProgressBar.tsx'
import { PropertyList } from '../../components/PropertyList.tsx'
import { ScreenHeader } from '../../components/ScreenHeader.tsx'
import { Skeleton, SkeletonGroup } from '../../components/Skeleton.tsx'
import { StatusBadge } from '../../components/StatusBadge.tsx'
import { useNavigation } from '../../navigation/navigation.ts'
import { formatDateTime } from '../../shell/format.ts'
import { useAppState } from '../../state/appStateContext.ts'
import { isCancelling, selectResumable } from '../../state/operationsStore.ts'
import { selectLicenseAttested } from '../../state/settingsStore.ts'
import { useStore } from '../../state/useStore.ts'
import { errorProps } from '../collections/errorProps.ts'
import { formatDuration, formatNumber } from '../collections/format.ts'
import { Banner, Section } from '../collections/PageParts.tsx'
import '../collections/screens.css'
import { useEngineQuery } from '../collections/useEngineQuery.ts'
import { FailurePanel } from './FailurePanel.tsx'
import { stageViews } from './feedLogic.ts'
import { LaunchPanel } from './LaunchPanel.tsx'
import { LogLines } from './LogLines.tsx'
import { RenderFeed } from './RenderFeed.tsx'
import {
  capabilityViews,
  categoryParts,
  closedByHand,
  EMPTY_CHOICE,
  initialCollection,
  isGameRunning,
  overallView,
  renderParts,
  resumeAction,
  roundedRate,
  stateBadge,
  stoppableOperation,
  type LaunchChoice,
  type LaunchContext,
  type PartView,
  type ResumeAction,
} from './studioLogic.ts'
import { useReduceMotion } from './useReduceMotion.ts'
import './studio.css'

export function StudioScreen() {
  const { t, i18n } = useTranslation('studio')
  const language = i18n.language
  const app = useAppState()
  const navigation = useNavigation()
  const snapshotState = useStore(app.studio, (state) => state.snapshot)
  const rows = useStore(app.collections, (state) => state.rows)
  const listStatus = useStore(app.collections, (state) => state.list.status)
  const active = useStore(app.operations, (state) => state.active)
  const interrupted = useStore(app.operations, selectResumable)
  const licensed = useStore(app.settings, selectLicenseAttested)
  const reduceMotion = useReduceMotion()
  const versions = useEngineQuery('versions.list', {})
  const [choice, setChoice] = useState<LaunchChoice>(EMPTY_CHOICE)
  const [stopping, setStopping] = useState(false)
  const [resumeError, setResumeError] = useState<IpcError | null>(null)
  const [resuming, setResuming] = useState(false)
  const launchRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    void app.studio.load()
    if (app.collections.getState().list.status === 'idle') void app.collections.loadList()
    if (app.operations.getState().listStatus === 'idle') void app.operations.load()
  }, [app])

  const snapshot = snapshotState.data
  const lastRun = snapshot?.operation?.collectionId ?? null
  // The launch form starts on the collection of the last run once the collections are known.
  const chosen = choice.collectionId ?? initialCollection(rows, lastRun)
  const launchChoice = chosen === choice.collectionId ? choice : { ...choice, collectionId: chosen }
  const chosenRow = rows.find((row) => row.id === launchChoice.collectionId) ?? null
  const supportedOf = (version: string | null): boolean | null =>
    version === null ? null : (versions.data?.versions.find((item) => item.id === version)?.supported ?? null)

  const gameRunning = snapshot !== null && isGameRunning(snapshot.state)
  const context = (version: string | null): LaunchContext => ({
    gameRunning,
    active,
    licensed,
    supported: supportedOf(version),
  })
  const stoppable = stoppableOperation(snapshot, active)
  const cancelling = useStore(app.operations, (state) =>
    stoppable === null ? false : isCancelling(state, stoppable.id),
  )
  const cancelError = useStore(app.operations, (state) =>
    stoppable === null ? null : (state.cancelErrors[stoppable.id] ?? null),
  )
  const resume = resumeAction(snapshot, interrupted)
  const nameOf = (id: string): string => rows.find((row) => row.id === id)?.collection.name ?? id

  const onResume = async (action: ResumeAction) => {
    setResumeError(null)
    if (action.kind === 'updates') {
      navigation.navigate({ screen: 'updates', collectionId: action.collectionId })
      return
    }
    if (action.kind === 'choose') {
      setChoice({ ...EMPTY_CHOICE, collectionId: action.collectionId, mode: 'renders' })
      launchRef.current?.scrollIntoView({ block: 'start' })
      return
    }
    setResuming(true)
    const outcome = await app.operations.generate(action.collectionId)
    setResuming(false)
    if (!outcome.ok) setResumeError(outcome.error)
  }

  const header = (
    <ScreenHeader
      title={t('common:sections.rendering')}
      description={t('subtitle')}
      {...(snapshot === null
        ? {}
        : {
            meta: <StatusBadge status={stateBadge(snapshot.state)}>{t(`state.${snapshot.state}.title`)}</StatusBadge>,
          })}
      actions={
        <>
          {stoppable === null ? null : (
            <Button
              variant="danger"
              icon={CircleStop}
              disabled={cancelling}
              loading={cancelling}
              onClick={() => setStopping(true)}
            >
              {cancelling ? t('stop.stopping') : t('stop.action')}
            </Button>
          )}
          <Button
            icon={ScrollText}
            onClick={() => navigation.navigate({ screen: 'studio-log', sessionId: snapshot?.sessionId ?? null })}
          >
            {t('log.open')}
          </Button>
        </>
      }
    />
  )

  if (snapshot === null) {
    return (
      <div className="mas-page">
        {header}
        {snapshotState.status === 'error' && snapshotState.error !== null ? (
          <ErrorState
            title={t('error.title')}
            untouched={t('error.untouched')}
            {...errorProps(i18n, snapshotState.error)}
            action={<Button onClick={() => void app.studio.load()}>{t('common:actions.retry')}</Button>}
          />
        ) : (
          <SkeletonGroup label={t('loading')}>
            <Skeleton variant="block" />
            <Skeleton lines={6} />
          </SkeletonGroup>
        )}
      </div>
    )
  }

  const overall = overallView(snapshot.progress)
  const byRender = renderParts(snapshot.progress)
  const byCategory = categoryParts(snapshot.progress)
  const stages = stageViews(snapshot.stages)
  const capabilities = capabilityViews(snapshot.capabilities)
  const handClosed = closedByHand(snapshot)
  const runRow = lastRun === null ? null : (rows.find((row) => row.id === lastRun) ?? null)
  const partText = (part: PartView): string =>
    part.total === null
      ? t('progress.doneOnly', { done: formatNumber(language, part.done) })
      : t('progress.doneOf', { done: formatNumber(language, part.done), total: formatNumber(language, part.total) })

  const launch = (
    <div ref={launchRef} className="mas-studio-anchor">
      <LaunchPanel
        rows={rows}
        choice={launchChoice}
        onChange={setChoice}
        context={context(chosenRow?.collection.minecraftVersion ?? null)}
        loading={listStatus === 'idle' || listStatus === 'loading'}
      />
    </div>
  )

  const resumeButton =
    resume === null ? null : (
      <Button
        variant="primary"
        icon={resume.kind === 'updates' ? ArrowRight : resume.kind === 'choose' ? Play : RotateCcw}
        loading={resuming}
        disabled={resuming || (resume.kind === 'generate' && !licensed)}
        onClick={() => void onResume(resume)}
      >
        {t(`resume.action.${resume.kind}`)}
      </Button>
    )

  return (
    <div className="mas-page">
      {header}
      {snapshotState.status === 'error' && snapshotState.error !== null ? (
        <ErrorState size="inline" title={t('error.stale')} {...errorProps(i18n, snapshotState.error)} />
      ) : null}

      {gameRunning ? (
        <Banner tone="warning" heading={t('reminder.title')}>
          <p>{t('reminder.body')}</p>
        </Banner>
      ) : null}

      {handClosed ? (
        <Banner
          tone="warning"
          heading={t('closed.title')}
          {...(resumeButton === null ? {} : { actions: resumeButton })}
        >
          <p>{t('closed.body')}</p>
          {resume === null ? (
            <p>{t('closed.noResume')}</p>
          ) : (
            <p>{t(`resume.body.${resume.kind}`, { name: nameOf(resume.collectionId) })}</p>
          )}
        </Banner>
      ) : resume === null ? null : (
        <Banner
          tone="info"
          heading={t('resume.title', { name: nameOf(resume.collectionId) })}
          {...(resumeButton === null ? {} : { actions: resumeButton })}
        >
          <p>{t(`resume.body.${resume.kind}`, { name: nameOf(resume.collectionId) })}</p>
          {resume.kind === 'generate' && !licensed ? <p>{t('blocked.license')}</p> : null}
        </Banner>
      )}
      {resumeError === null ? null : (
        <ErrorState
          size="inline"
          title={t('resume.refused')}
          untouched={t('launch.refusedUntouched')}
          {...errorProps(i18n, resumeError)}
        />
      )}

      {snapshot.state === 'error' && snapshot.lastError !== null && !handClosed ? (
        <ErrorState
          size="inline"
          title={t('lastError.title')}
          untouched={t('lastError.untouched')}
          {...errorProps(i18n, snapshot.lastError)}
        />
      ) : null}

      {gameRunning ? null : launch}

      <div className="mas-page__columns">
        <Section heading={t('client.title')}>
          <div className="mas-studio-state" data-state={snapshot.state}>
            <p className="mas-studio-state__title">{t(`state.${snapshot.state}.title`)}</p>
            <p className="mas-page__text">{t(`state.${snapshot.state}.body`)}</p>
          </div>
          <PropertyList
            items={[
              {
                id: 'version',
                label: t('client.version'),
                value: snapshot.version ?? t('client.none'),
                mono: snapshot.version !== null,
              },
              ...(snapshot.operation === null
                ? []
                : [
                    {
                      id: 'operation',
                      label: t('client.operation'),
                      value: t('client.operationValue', {
                        kind: t(`collections:operationKind.${snapshot.operation.kind}`),
                        name: nameOf(snapshot.operation.collectionId),
                      }),
                    },
                  ]),
              {
                id: 'agent',
                label: t('client.agent'),
                value:
                  snapshot.agent === null
                    ? t('client.notYet')
                    : t('client.agentValue', {
                        family: snapshot.agent.family,
                        version: snapshot.agent.version,
                        revision: snapshot.agent.renderRevision,
                      }),
              },
              {
                id: 'gpu',
                label: t('client.gpu'),
                value:
                  snapshot.gpu === null
                    ? t('client.notYet')
                    : t('client.gpuValue', {
                        backend: t(`client.backend.${snapshot.gpu.backend}`),
                        renderer: snapshot.gpu.renderer === '' ? t('client.unknownRenderer') : snapshot.gpu.renderer,
                      }),
              },
              ...(snapshot.startedAt === null
                ? []
                : [{ id: 'started', label: t('client.started'), value: formatDateTime(snapshot.startedAt, language) }]),
              ...(snapshot.sessionId === null
                ? []
                : [{ id: 'session', label: t('client.session'), value: snapshot.sessionId, mono: true }]),
            ]}
          />
          {snapshot.capabilities === null ? null : (
            <div className="mas-studio-caps">
              <p className="mas-studio-caps__title">{t('client.capabilities')}</p>
              <ul className="mas-studio-caps__list">
                {capabilities.map((item) => (
                  <li key={item.flag}>
                    <StatusBadge status={item.available ? 'ok' : 'idle'}>
                      {t(`capability.${item.flag}`)} · {item.available ? t('capability.yes') : t('capability.no')}
                    </StatusBadge>
                  </li>
                ))}
                <li>
                  <StatusBadge status="info">
                    {t('capability.maxCanvas', { size: snapshot.capabilities.maxCanvas })}
                  </StatusBadge>
                </li>
              </ul>
            </div>
          )}
        </Section>

        <Section heading={t('progress.title')} {...(gameRunning ? {} : { sub: t('progress.lastRun') })}>
          {stages.length === 0 ? null : (
            <ol className="mas-studio-stages" aria-label={t('stages.title')}>
              {stages.map((item) => (
                <li
                  key={item.stage}
                  className="mas-studio-stages__item"
                  data-stage={item.stage}
                  data-state={item.state}
                >
                  <span className="mas-studio-stages__name">{t(`stages.${item.stage}`)}</span>
                  <StatusBadge status={item.badge}>{t(`stages.state.${item.state}`)}</StatusBadge>
                </li>
              ))}
            </ol>
          )}
          {overall === null ? (
            <p className="mas-page__muted">{t('progress.none')}</p>
          ) : (
            <>
              <ProgressBar
                label={t('progress.overall')}
                value={overall.total === null ? null : overall.done}
                max={Math.max(1, overall.total ?? 1)}
                valueText={partText(overall)}
                tone={gameRunning ? 'accent' : 'neutral'}
              />
              <dl className="mas-facts">
                <div className="mas-facts__pair">
                  <dt className="mas-facts__label">{t('progress.planned')}</dt>
                  <dd className="mas-facts__value mas-num">
                    {overall.total === null ? t('progress.unknown') : formatNumber(language, overall.total)}
                  </dd>
                </div>
                <div className="mas-facts__pair">
                  <dt className="mas-facts__label">{t('progress.done')}</dt>
                  <dd className="mas-facts__value mas-num">{formatNumber(language, overall.done)}</dd>
                </div>
                <div className="mas-facts__pair">
                  <dt className="mas-facts__label">{t('progress.remaining')}</dt>
                  <dd className="mas-facts__value mas-num">
                    {overall.remaining === null ? t('progress.unknown') : formatNumber(language, overall.remaining)}
                  </dd>
                </div>
                <div className="mas-facts__pair">
                  <dt className="mas-facts__label">{t('progress.rendered')}</dt>
                  <dd className="mas-facts__value mas-num">{formatNumber(language, overall.rendered)}</dd>
                </div>
                <div className="mas-facts__pair">
                  <dt className="mas-facts__label">{t('progress.failed')}</dt>
                  <dd className="mas-facts__value mas-num">{formatNumber(language, overall.failed)}</dd>
                </div>
                <div className="mas-facts__pair">
                  <dt className="mas-facts__label">{t('progress.rate')}</dt>
                  <dd className="mas-facts__value mas-num">
                    {overall.ratePerSecond === null
                      ? t('progress.unknown')
                      : t('progress.rateValue', { rate: formatNumber(language, roundedRate(overall.ratePerSecond)) })}
                  </dd>
                </div>
                <div className="mas-facts__pair">
                  <dt className="mas-facts__label">{t('progress.eta')}</dt>
                  <dd className="mas-facts__value mas-num">
                    {overall.etaMs === null || !gameRunning
                      ? t('progress.unknown')
                      : formatDuration(language, overall.etaMs)}
                  </dd>
                </div>
              </dl>
              {byRender.length === 0 ? null : (
                <div className="mas-studio-parts">
                  <p className="mas-studio-parts__title">{t('progress.byRender')}</p>
                  {byRender.map((part) => (
                    <ProgressBar
                      key={part.render}
                      label={t(`collections:view.${part.render}.label`)}
                      value={part.total === null ? null : part.done}
                      max={Math.max(1, part.total ?? 1)}
                      valueText={partText(part)}
                      tone="neutral"
                    />
                  ))}
                </div>
              )}
              {byCategory.length === 0 ? null : (
                <div className="mas-studio-parts">
                  <p className="mas-studio-parts__title">{t('progress.byCategory')}</p>
                  {byCategory.map((part) => (
                    <ProgressBar
                      key={part.category}
                      label={t(`collections:category.${part.category}`)}
                      value={part.total === null ? null : part.done}
                      max={Math.max(1, part.total ?? 1)}
                      valueText={partText(part)}
                      tone="neutral"
                    />
                  ))}
                </div>
              )}
            </>
          )}
        </Section>
      </div>

      <Section heading={t('recent.title')} sub={t('recent.sub')}>
        <RenderFeed snapshot={snapshot} reduceMotion={reduceMotion} />
      </Section>

      <FailurePanel snapshot={snapshot} row={runRow} context={context(runRow?.collection.minecraftVersion ?? null)} />

      <Section
        heading={t('log.title')}
        sub={t('log.sub')}
        actions={
          <Button
            size="sm"
            variant="quiet"
            icon={ScrollText}
            onClick={() => navigation.navigate({ screen: 'studio-log', sessionId: snapshot.sessionId })}
          >
            {t('log.open')}
          </Button>
        }
      >
        {snapshot.logTail.length === 0 ? (
          <p className="mas-page__muted">{t('log.none')}</p>
        ) : (
          <LogLines lines={snapshot.logTail} label={t('log.title')} />
        )}
      </Section>

      {gameRunning ? launch : null}

      {stoppable === null ? null : (
        <ConfirmDialog
          open={stopping}
          title={t('stop.confirm.title', { name: nameOf(stoppable.collectionId ?? '') })}
          description={t('stop.confirm.description')}
          affects={[t('stop.confirm.closes'), t('stop.confirm.stops')]}
          untouched={[t('stop.confirm.kept'), t('launch.confirm.library'), t('launch.confirm.minecraft')]}
          confirmLabel={t('stop.action')}
          cancelLabel={t('stop.confirm.keep')}
          tone="danger"
          busy={cancelling}
          onConfirm={() => {
            void app.operations.cancel(stoppable.id).then(() => setStopping(false))
          }}
          onCancel={() => setStopping(false)}
        />
      )}
      {cancelError === null ? null : (
        <ErrorState size="inline" title={t('stop.failed')} {...errorProps(i18n, cancelError)} />
      )}
    </div>
  )
}
