// Exporting a collection or a part of it (wave 09), in the page under its header (no modal window):
// what to export, the profile, the destination (a folder and a name, the ZIP choice), then the
// summary the engine computes without writing anything (exports.plan). A previous export at the
// destination is replaced only after a confirmation that says it is moved aside, never deleted.
// The export runs as an operation: its progress is here and in the activity band, and its result
// offers to open the folder. An export only reads the collection: it runs beside the others.
// Wave U3: the sizes (the profile's, the collection's own several sizes, or a choice among
// SIZE_PRESETS, each written to its `<N>px/` folder, D-154), and, for the whole collection, keeping
// the export in step with it after each integration (D-155).
import { exportProfileSizes, MAX_SIZES, type ExportPlan, type ExportSize } from '@mas/contracts'
import { type ExportRequestScope, type IpcError, type IpcPayload, type OperationSnapshot } from '@mas/contracts/ipc'
import { CircleAlert, CircleX, Download, FolderOpen, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button.tsx'
import { Checkbox } from '../../components/Checkbox.tsx'
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { Icon } from '../../components/Icon.tsx'
import { ProgressBar } from '../../components/ProgressBar.tsx'
import { Select } from '../../components/Select.tsx'
import { Skeleton, SkeletonGroup } from '../../components/Skeleton.tsx'
import { TextField } from '../../components/TextField.tsx'
import { useAppState } from '../../state/appStateContext.ts'
import { isCancelling, selectExportOf, selectOperation } from '../../state/operationsStore.ts'
import { useStore } from '../../state/useStore.ts'
import { ChoiceGroup } from '../collections/ChoiceGroup.tsx'
import { errorProps } from '../collections/errorProps.ts'
import { formatNumber } from '../collections/format.ts'
import { progressView } from '../collections/generationLogic.ts'
import { Card } from '../collections/PageParts.tsx'
import { useEngineQuery } from '../collections/useEngineQuery.ts'
import {
  defaultExportName,
  exportDestinationOf,
  exportFolderProblem,
  exportNameProblem,
  planReadiness,
  preferredProfile,
  profileFacts,
  profileTitle,
  sizesConflict,
  sizesFact,
  type ListedProfile,
  type TextOf,
} from './exportLogic.ts'
import { ExportResult } from './ExportResult.tsx'
import { ExportSummary } from './ExportSummary.tsx'
import { SizeChecks } from './SizeChecks.tsx'
import {
  exportSizeOptions,
  exportSizesOverride,
  initialExportChoice,
  toggleExportSize,
  type ExportSizeMode,
} from './sizeLogic.ts'
import './exports.css'

export interface ExportScopeChoice {
  readonly id: string
  /** Already in the user's words ("The selected element"). */
  readonly label: string
  readonly scope: ExportRequestScope
}

export interface ExportPanelProps {
  readonly collectionId: string
  readonly collectionName: string
  /** What can be exported from where the panel is opened; the first one is chosen. */
  readonly scopes: readonly ExportScopeChoice[]
  /** Side of the collection's images, to propose a profile that does not enlarge them. */
  readonly sourceSize: number | null
  readonly onClose: () => void
}

/** The folder of the last export, kept while the window is open (settings.json has no field for it). */
let lastFolder = ''

type PlanState =
  | { readonly key: string; readonly plan: ExportPlan; readonly error: null }
  | { readonly key: string; readonly plan: null; readonly error: IpcError }

/** exports.plan for the request, a quarter of a second after it last changed; older answers are dropped. */
function usePlan(request: IpcPayload<'exports.plan'> | null, round: number) {
  const { client } = useAppState()
  const key = request === null ? null : `${String(round)} ${JSON.stringify(request)}`
  const [state, setState] = useState<PlanState | null>(null)
  useEffect(() => {
    if (key === null) return
    let live = true
    const timer = setTimeout(() => {
      const payload = JSON.parse(key.slice(key.indexOf(' ') + 1)) as IpcPayload<'exports.plan'>
      void client.call('exports.plan', payload).then((outcome) => {
        if (!live) return
        setState(outcome.ok ? { key, plan: outcome.value, error: null } : { key, plan: null, error: outcome.error })
      })
    }, 250)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [client, key])
  if (key === null) return { status: 'idle' as const }
  if (state === null || state.key !== key) return { status: 'loading' as const }
  return state.error === null
    ? { status: 'ready' as const, plan: state.plan }
    : { status: 'error' as const, error: state.error }
}

export function ExportPanel({ collectionId, collectionName, scopes, sourceSize, onClose }: ExportPanelProps) {
  const { t, i18n } = useTranslation('exports')
  const say = (item: TextOf) => t(item.key, item.values)
  const app = useAppState()
  const profiles = useEngineQuery('exports.profiles', {})
  const [scopeId, setScopeId] = useState(scopes[0]?.id ?? '')
  const [chosenProfile, setChosenProfile] = useState<string | null>(null)
  const [folder, setFolder] = useState(lastFolder)
  const [name, setName] = useState<string | null>(null)
  const [zip, setZip] = useState<boolean | null>(null)
  const [choosing, setChoosing] = useState(false)
  const [chooseError, setChooseError] = useState<IpcError | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState<IpcError | null>(null)
  const [round, setRound] = useState(0)
  const [sizeMode, setSizeMode] = useState<ExportSizeMode>('profile')
  const [chosenSizes, setChosenSizes] = useState<ExportSize[] | null>(null)
  const [keep, setKeep] = useState(false)
  const [keptRequested, setKeptRequested] = useState(false)
  // The collection's own sizes (mas.collection 1.1), from its detail read by the screen that opened the panel.
  const collectionSizes = useStore(
    app.collections,
    (state) => state.details[collectionId]?.data?.show.collection.profile.sizes,
  )
  // An export of this collection already running (the page was left and opened again) is followed.
  const [operationId, setOperationId] = useState<string | null>(
    () => selectExportOf(app.operations.getState(), collectionId)?.id ?? null,
  )
  const operation = useStore(app.operations, (state) =>
    operationId === null ? null : selectOperation(state, operationId),
  )

  const listed: readonly ListedProfile[] = profiles.data?.profiles ?? []
  const profile =
    listed.find((item) => item.profile.name === chosenProfile) ?? preferredProfile(listed, sourceSize) ?? null
  const scope = scopes.find((choice) => choice.id === scopeId) ?? scopes[0] ?? null
  const shownName = name ?? (profile === null ? '' : defaultExportName(collectionId, profile.profile.name))
  const useZip = zip ?? profile?.profile.zip ?? false
  const destination = exportDestinationOf(folder, shownName)
  // Sizes (wave U3, D-154): the profile's, the collection's own sizes when it has several, or a choice.
  const sizeOptionsShown = exportSizeOptions(sourceSize)
  const shownMode: ExportSizeMode = sizeMode === 'collection' && collectionSizes === undefined ? 'profile' : sizeMode
  const shownChoice =
    chosenSizes ?? (profile === null ? [] : initialExportChoice(exportProfileSizes(profile.profile), sizeOptionsShown))
  const override = exportSizesOverride(shownMode, shownChoice, collectionSizes ?? null)
  const conflict = profile === null || override === null ? null : sizesConflict(profile.profile, override)
  const sizesProblem: TextOf | null =
    override === null
      ? { key: shownChoice.length === 0 ? 'panel.sizes.none' : 'panel.sizes.tooMany', values: { max: MAX_SIZES } }
      : conflict
  const keepOffered = scope?.scope.kind === 'collection'
  const request =
    profile === null || scope === null || destination === null || override === null || conflict !== null
      ? null
      : {
          collectionId,
          profile: profile.profile.name,
          scope: scope.scope,
          destination,
          zip: useZip,
          ...(override === undefined ? {} : { sizes: override }),
        }
  const plan = usePlan(operationId === null ? request : null, round)
  const folderProblem = folder.trim() === '' ? null : exportFolderProblem(folder)
  const nameProblem = exportNameProblem(shownName)

  const changeFolder = (value: string) => {
    lastFolder = value
    setFolder(value)
  }
  const chooseFolder = async () => {
    setChoosing(true)
    setChooseError(null)
    const outcome = await app.client.call('dialog.chooseFolder', { purpose: 'export' })
    setChoosing(false)
    if (!outcome.ok) setChooseError(outcome.error)
    else if (outcome.value.path !== null) changeFolder(outcome.value.path)
  }
  const changeProfile = (value: string) => {
    setChosenProfile(value)
    setZip(null)
    setChosenSizes(null)
  }

  const run = async (replace: boolean) => {
    if (request === null) return
    setStarting(true)
    setStartError(null)
    const keepInStep = keepOffered && keep
    const outcome = await app.operations.exportRun({ ...request, replace, ...(keepInStep ? { keepInStep } : {}) })
    setStarting(false)
    setConfirming(false)
    if (outcome.ok) {
      setKeptRequested(keepInStep)
      setOperationId(outcome.value.operationId)
    } else setStartError(outcome.error)
  }
  const again = () => {
    setOperationId(null)
    setRound((value) => value + 1)
  }

  const header = (
    <div className="mas-card__row mas-export-panel__head">
      <h2 className="mas-card__title">{t('panel.title', { name: collectionName })}</h2>
      <Button variant="quiet" size="sm" icon={X} onClick={onClose}>
        {t('panel.close')}
      </Button>
    </div>
  )

  if (operation !== null) {
    return (
      <Card tone="accent">
        <div className="mas-export-panel">
          {header}
          {operation.state === 'running' ? (
            <ExportProgress operation={operation} />
          ) : (
            <ExportResult operation={operation} onAgain={again} keptInStep={keptRequested} />
          )}
        </div>
      </Card>
    )
  }

  let body
  if (profiles.data === null) {
    body =
      profiles.status === 'error' && profiles.error !== null ? (
        <ErrorState
          size="inline"
          title={t('panel.profile.failed')}
          {...errorProps(i18n, profiles.error)}
          action={<Button onClick={profiles.reload}>{t('common:actions.retry')}</Button>}
        />
      ) : (
        <SkeletonGroup label={t('panel.profile.loading')}>
          <Skeleton lines={3} />
        </SkeletonGroup>
      )
  } else {
    const readiness = plan.status === 'ready' ? planReadiness(plan.plan) : null
    body = (
      <form
        className="mas-inline-form"
        onSubmit={(event) => {
          event.preventDefault()
          if (readiness === 'replace') setConfirming(true)
          else if (readiness === 'ready') void run(false)
        }}
      >
        <div className="mas-inline-form__fields">
          {scopes.length > 1 ? (
            <Select
              label={t('panel.scope.label')}
              value={scope?.id ?? ''}
              options={scopes.map((choice) => ({ value: choice.id, label: choice.label }))}
              onChange={setScopeId}
            />
          ) : null}
          <Select
            label={t('panel.profile.label')}
            value={profile?.profile.name ?? ''}
            options={listed.map((item) => ({ value: item.profile.name, label: say(profileTitle(item)) }))}
            onChange={changeProfile}
            hint={profile === null ? t('panel.profile.hint') : profileFacts(profile.profile).map(say).join(' · ')}
          />
        </div>
        {scopes.length === 1 && scope !== null ? (
          <p className="mas-page__muted">{t('panel.scope.only', { scope: scope.label })}</p>
        ) : null}
        <div className="mas-export-sizes">
          <ChoiceGroup<ExportSizeMode>
            legend={t('panel.sizes.legend')}
            value={shownMode}
            options={[
              {
                value: 'profile',
                label: t('panel.sizes.profile'),
                ...(profile === null ? {} : { description: say(sizesFact(exportProfileSizes(profile.profile))) }),
              },
              ...(collectionSizes === undefined
                ? []
                : [
                    {
                      value: 'collection' as const,
                      label: t('panel.sizes.collection'),
                      description: t('panel.sizes.collectionHint', { sizes: say(sizesFact(collectionSizes)) }),
                    },
                  ]),
              { value: 'choose', label: t('panel.sizes.choose'), description: t('panel.sizes.chooseHint') },
            ]}
            onChange={setSizeMode}
          />
          {shownMode === 'choose' ? (
            <SizeChecks<ExportSize>
              legend={t('panel.sizes.chosen')}
              options={sizeOptionsShown.map((option) => ({
                value: option.value,
                label:
                  option.value === 'source'
                    ? t('panel.sizes.sourceUnknown')
                    : t('describe.size', { size: option.value }),
                disabled: option.disabled,
                ...(option.disabled
                  ? { description: t('panel.sizes.tooLarge') }
                  : option.source && option.value !== 'source'
                    ? { description: t('panel.sizes.sourceHint') }
                    : {}),
              }))}
              chosen={shownChoice}
              onToggle={(size, on) => setChosenSizes(toggleExportSize(shownChoice, size, on))}
              {...(sizesProblem === null ? {} : { error: say(sizesProblem) })}
            />
          ) : sizesProblem === null ? null : (
            <p className="mas-field__error">
              <Icon icon={CircleAlert} size="sm" />
              <span>{say(sizesProblem)}</span>
            </p>
          )}
        </div>
        <TextField
          label={t('panel.parent.label')}
          value={folder}
          onChange={changeFolder}
          hint={t('panel.parent.hint')}
          {...(folderProblem === null ? {} : { error: say(folderProblem) })}
          placeholder={t('panel.parent.placeholder')}
          mono
          required
        />
        <div className="mas-page__actions">
          <Button icon={FolderOpen} loading={choosing} onClick={() => void chooseFolder()}>
            {t('panel.parent.choose')}
          </Button>
        </div>
        {chooseError === null ? null : (
          <ErrorState size="inline" title={t('panel.parent.failed')} {...errorProps(i18n, chooseError)} />
        )}
        <div className="mas-inline-form__fields">
          <TextField
            label={t('panel.folderName.label')}
            value={shownName}
            onChange={setName}
            hint={useZip ? t('panel.folderName.hintZip') : t('panel.folderName.hint')}
            {...(nameProblem === null ? {} : { error: say(nameProblem) })}
            mono
            required
          />
          <Checkbox
            label={t('panel.zip.label')}
            checked={useZip}
            onChange={setZip}
            description={t('panel.zip.description', {
              value: profile?.profile.zip === true ? t('panel.zip.yes') : t('panel.zip.no'),
            })}
          />
        </div>
        {keepOffered ? (
          <Checkbox
            label={t('panel.keep.label')}
            description={t('panel.keep.description')}
            checked={keep}
            onChange={setKeep}
          />
        ) : null}
        <section className="mas-export-panel__summary" aria-labelledby={`export-summary-${collectionId}`}>
          <h3 className="mas-export-panel__subtitle" id={`export-summary-${collectionId}`}>
            {t('summary.title')}
          </h3>
          {plan.status === 'idle' ? (
            <p className="mas-page__muted">{sizesProblem === null ? t('summary.waiting') : say(sizesProblem)}</p>
          ) : null}
          {plan.status === 'loading' ? (
            <SkeletonGroup label={t('summary.planning')}>
              <Skeleton lines={2} />
            </SkeletonGroup>
          ) : null}
          {plan.status === 'error' ? (
            <ErrorState size="inline" title={t('summary.failed')} {...errorProps(i18n, plan.error)} />
          ) : null}
          {plan.status === 'ready' ? <ExportSummary plan={plan.plan} /> : null}
        </section>
        {startError === null ? null : (
          <ErrorState
            size="inline"
            title={t('panel.startFailed')}
            untouched={t('result.untouched')}
            {...errorProps(i18n, startError)}
          />
        )}
        <div className="mas-page__actions">
          <Button
            variant="primary"
            type="submit"
            icon={Download}
            loading={starting}
            disabled={readiness === null || readiness === 'blocked' || starting}
          >
            {readiness === 'replace' ? t('panel.replace') : t('panel.submit')}
          </Button>
          <Button variant="quiet" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
        </div>
        {plan.status === 'ready' ? (
          <ConfirmDialog
            open={confirming}
            title={t('confirm.title')}
            description={t('confirm.description', { path: plan.plan.destination.path })}
            affects={[t('confirm.moved'), t('confirm.written')]}
            untouched={[
              t('confirm.untouchedPrevious'),
              t('confirm.untouchedCollection'),
              t('collections:impact.minecraft'),
            ]}
            confirmLabel={t('confirm.confirm')}
            tone="danger"
            busy={starting}
            onConfirm={() => void run(true)}
            onCancel={() => setConfirming(false)}
          />
        ) : null}
      </form>
    )
  }

  return (
    <Card>
      <div className="mas-export-panel">
        {header}
        <p className="mas-page__text">{t('panel.description')}</p>
        {body}
      </div>
    </Card>
  )
}

/** The export running: its progress, and its cancellation after a confirmation. */
export function ExportProgress({ operation }: { readonly operation: OperationSnapshot }) {
  const { t, i18n } = useTranslation('exports')
  const language = i18n.language
  const app = useAppState()
  const cancelling = useStore(app.operations, (state) => isCancelling(state, operation.id))
  const cancelError = useStore(app.operations, (state) => state.cancelErrors[operation.id] ?? null)
  const [asking, setAsking] = useState(false)
  const progress = progressView(operation)
  const valueText =
    progress === null
      ? undefined
      : progress.total === null
        ? t('progress.count', { count: progress.done })
        : t('progress.of', {
            done: formatNumber(language, progress.done),
            total: t('progress.count', { count: progress.total }),
          })

  const confirmCancel = async () => {
    await app.operations.cancel(operation.id)
    setAsking(false)
  }

  return (
    <div className="mas-export-panel">
      <ProgressBar
        label={cancelling ? t('progress.stopping') : t(`collections:stage.${operation.stage}`)}
        value={progress?.value ?? null}
        max={progress?.max ?? 1}
        {...(valueText === undefined ? {} : { valueText })}
      />
      <p className="mas-page__muted">{t('progress.beside')}</p>
      {cancelError === null ? null : (
        <ErrorState size="inline" title={t('progress.cancelFailed')} {...errorProps(i18n, cancelError)} />
      )}
      <div className="mas-page__actions">
        <Button icon={CircleX} disabled={cancelling} loading={cancelling} onClick={() => setAsking(true)}>
          {t('progress.cancel')}
        </Button>
      </div>
      <ConfirmDialog
        open={asking}
        title={t('progress.confirm.title')}
        description={t('progress.confirm.description')}
        affects={[t('progress.confirm.stops')]}
        untouched={[
          t('progress.confirm.collection'),
          t('progress.confirm.previous'),
          t('collections:impact.minecraft'),
        ]}
        confirmLabel={t('progress.cancel')}
        cancelLabel={t('progress.confirm.keep')}
        tone="danger"
        busy={cancelling}
        onConfirm={() => void confirmCancel()}
        onCancel={() => setAsking(false)}
      />
    </div>
  )
}
