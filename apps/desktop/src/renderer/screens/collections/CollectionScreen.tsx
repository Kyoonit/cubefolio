// The detail of a collection (F-501): its facts, counts and profile, its actions (each disabled
// with its reason), the operation running on it followed live, the staged images to integrate or
// discard, and its history. A frozen collection says so; a collection already filled says, honestly,
// that its update goes through the command line in this wave. Wave U3: its sizes (in the profile)
// and the exports kept in step with it. Wave U6A: its resource packs, and the way to its Environment.
import { type CollectionDetail, type FolderTarget, type IpcError } from '@mas/contracts/ipc'
import {
  ArrowLeft,
  Copy as Duplicate,
  Download,
  FolderOpen,
  Layers,
  Pencil,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-react'
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { breakable } from '../../components/BreakableText.tsx'
import { Button } from '../../components/Button.tsx'
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx'
import { DataList, type DataColumn } from '../../components/DataList.tsx'
import { EmptyState } from '../../components/EmptyState.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { PropertyList } from '../../components/PropertyList.tsx'
import { ScreenHeader } from '../../components/ScreenHeader.tsx'
import { Skeleton, SkeletonGroup } from '../../components/Skeleton.tsx'
import { StatusBadge } from '../../components/StatusBadge.tsx'
import { useNavigation } from '../../navigation/navigation.ts'
import { useAppState } from '../../state/appStateContext.ts'
import { selectDetail, selectRow } from '../../state/collectionsStore.ts'
import { selectExportOf, selectOperationsOf } from '../../state/operationsStore.ts'
import { selectLicenseAttested } from '../../state/settingsStore.ts'
import { shallowEqual, useStore } from '../../state/useStore.ts'
import { ExportPanel } from '../exports/ExportPanel.tsx'
import {
  runningFor,
  unavailableReason,
  visibleActions,
  type CollectionAction,
  type UnavailableReason,
} from './availability.ts'
import { statusView } from './collectionStatus.ts'
import { DuplicateForm, RenameForm } from './CollectionForms.tsx'
import { DeleteCollectionButton, DeleteRefusal } from './DeleteCollection.tsx'
import { detailProps, errorProps } from './errorProps.ts'
import { formatDate, formatNumber } from './format.ts'
import { latestGeneration, stagedSummary } from './generationLogic.ts'
import { environmentChangesFor, historySentence, historyText } from './historyText.ts'
import { KeptOutputsSection } from './KeptOutputsSection.tsx'
import { OperationPanel } from './OperationPanel.tsx'
import { Banner, ReasonList, Section, StatTile, Tiles } from './PageParts.tsx'
import { launchEnvironmentLines, modsText, packsText, profileProperties } from './profileText.ts'
import { reasonText } from './reasonText.ts'
import { BehindNotice } from './BehindNotice.tsx'
import { StagedPanel } from './StagedPanel.tsx'
import './screens.css'
import { useEngineQuery } from './useEngineQuery.ts'

type HistoryEntry = CollectionDetail['show']['history']['recent'][number]
type Form = 'rename' | 'duplicate' | 'export' | null

const ACTION_ICON = { generate: Play, verify: ShieldCheck, rename: Pencil, duplicate: Duplicate } as const

export function CollectionScreen({ id }: { readonly id: string }) {
  const { t, i18n } = useTranslation('collections')
  const language = i18n.language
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
  const startError = useStore(app.operations, (state) => state.startError)
  const licensed = useStore(app.settings, selectLicenseAttested)
  const versions = useEngineQuery('versions.list', {})
  // An export of this collection still running when the page opens again is shown with its progress.
  const [form, setForm] = useState<Form>(() =>
    selectExportOf(app.operations.getState(), id) === null ? null : 'export',
  )
  const [folderError, setFolderError] = useState<IpcError | null>(null)
  const [starting, setStarting] = useState<CollectionAction | null>(null)
  const [refusedAction, setRefusedAction] = useState<CollectionAction | null>(null)
  // A generation runs the game and renders every element: it is confirmed first (UI_DESIGN, 5.5).
  const [confirmingGenerate, setConfirmingGenerate] = useState(false)
  // D-243: the refusal of the last deletion asked, shown under the header.
  const [deleteError, setDeleteError] = useState<IpcError | null>(null)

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
    // The detail says what the operation changed once it ends (its availability above all).
    if (previousRunning.current !== null && runningId === null) void app.collections.loadDetail(id)
    previousRunning.current = runningId
  }, [app, id, runningId])

  const openFolder = async (target: FolderTarget) => {
    setFolderError(null)
    const outcome = await app.client.call(
      'shell.openFolder',
      target === 'collection' ? { target, collectionId: id } : { target },
    )
    if (!outcome.ok) setFolderError(outcome.error)
    else if (!outcome.value.opened) setFolderError({ code: 'not-opened', message: t('detail.folderNotOpened') })
  }

  const startAction = async (action: 'generate' | 'verify') => {
    setStarting(action)
    const outcome =
      action === 'generate' ? await app.operations.generate(id) : await app.operations.verifyCollection(id)
    setStarting(null)
    setRefusedAction(outcome.ok ? null : action)
  }

  const confirmGenerate = async () => {
    await startAction('generate')
    setConfirmingGenerate(false)
  }

  const back = (
    <Button variant="quiet" size="sm" icon={ArrowLeft} onClick={() => navigation.navigate({ screen: 'collections' })}>
      {t('detail.backToList')}
    </Button>
  )

  const data = detail.data
  if (data === null) {
    const title = row?.collection.name ?? id
    // A collection that cannot be read: a sentence of the window, the engine's words in the detail.
    const problem = row?.collection.problem ?? null
    const unreadable = (error: IpcError): { readonly detail?: string } => {
      const parts = [problem, detailProps(i18n, error).detail].filter(
        (part): part is string => part !== null && part !== undefined,
      )
      return parts.length === 0 ? {} : { detail: parts.join('\n\n') }
    }
    return (
      <div className="mas-page">
        <div>{back}</div>
        <ScreenHeader title={title} description={<span className="mas-page__mono">{breakable(id)}</span>} />
        {deleteError === null ? null : <DeleteRefusal error={deleteError} />}
        {detail.status === 'error' && detail.error !== null ? (
          <ErrorState
            title={problem === null ? t('detail.error.title') : t('detail.error.unreadable')}
            description={problem === null ? t('detail.error.description') : t('detail.error.unreadableDescription')}
            untouched={t('detail.error.untouched')}
            code={detail.error.code}
            {...unreadable(detail.error)}
            action={
              <>
                <Button onClick={() => void app.collections.loadDetail(id)}>{t('common:actions.retry')}</Button>
                <Button variant="quiet" icon={FolderOpen} onClick={() => void openFolder('collection')}>
                  {t('detail.actions.folder')}
                </Button>
                {row === null ? null : (
                  <DeleteCollectionButton
                    id={id}
                    subject={{
                      name: title,
                      kind: row.collection.kind,
                      frozen: row.collection.frozen,
                      version: row.collection.minecraftVersion,
                      folder: row.collection.path,
                      elements: null,
                    }}
                    disabled={runningFor(active, id) !== null}
                    onRefused={setDeleteError}
                  />
                )}
              </>
            }
          />
        ) : (
          <SkeletonGroup label={t('detail.loading')}>
            <Skeleton variant="block" />
            <Skeleton lines={5} />
          </SkeletonGroup>
        )}
      </div>
    )
  }

  const manifest = data.show.collection
  const supported =
    versions.data?.versions.find((version) => version.id === manifest.minecraftVersion)?.supported ?? null
  const context = { running, licensed, supported }
  const reasonOf = (action: CollectionAction): UnavailableReason | null => unavailableReason(action, data, context)
  const shown = visibleActions(data)
  const headerActions = shown.filter(
    (action): action is 'generate' | 'verify' | 'rename' | 'duplicate' =>
      action !== 'integrate' && action !== 'discard' && action !== 'delete',
  )
  const reasons = [...headerActions, ...shown.filter((action) => action === 'delete')].flatMap((action) => {
    const reason = reasonOf(action)
    return reason === null ? [] : [{ id: action, action: t(`detail.actions.${action}`), reason: reasonText(t, reason) }]
  })
  const status = statusView(data.facts.status)
  const summary = stagedSummary(data)
  const lastGeneration = latestGeneration(operations)
  const failedGeneration =
    lastGeneration !== null && lastGeneration.state !== 'running' && lastGeneration.state !== 'succeeded'
      ? lastGeneration
      : null
  // Images an integration left in the staging area (rejected elements) are no preview that waits.
  const filled =
    manifest.revision > 0 &&
    !manifest.frozen &&
    (data.show.staged.length === 0 || data.staged?.plan?.status === 'integrated')
  const elements = data.counts?.total ?? data.facts.elements
  const history: HistoryEntry[] = [...data.show.history.recent].reverse()
  // The kept outputs are read again when an operation of the collection ends (an export, an integration).
  const endedOperations = operations
    .filter((operation) => operation.state !== 'running')
    .map((operation) => operation.id)
    .join(' ')
  const refused =
    refusedAction !== null && startError !== null && startError.command === `collections.${refusedAction}`
      ? startError.error
      : null

  const onAction = (action: 'generate' | 'verify' | 'rename' | 'duplicate') => {
    if (action === 'rename' || action === 'duplicate') setForm(form === action ? null : action)
    else if (action === 'generate') setConfirmingGenerate(true)
    else void startAction(action)
  }

  const summaryOf = (entry: HistoryEntry): ReactNode => {
    const text = historyText(entry)
    if (text.kind === 'lines') return historySentence(t, language, text)
    // A line this window cannot say in words: the engine's sentence, in English, named as such.
    return (
      <span className="mas-cell-stack">
        <span className="mas-page__muted">{t('detail.history.engineDetail')}</span>
        <span className="mas-page__mono">{breakable(text.message)}</span>
      </span>
    )
  }

  const historyColumns: DataColumn<HistoryEntry>[] = [
    {
      id: 'at',
      header: t('detail.history.date'),
      primary: true,
      cell: (entry) => formatDate(language, entry.at, true),
    },
    {
      id: 'operation',
      header: t('detail.history.operation'),
      cell: (entry) => t(`historyOperation.${entry.operation}`),
    },
    { id: 'revision', header: t('detail.history.revision'), numeric: true, cell: (entry) => entry.revision },
    { id: 'version', header: t('detail.history.version'), mono: true, cell: (entry) => entry.minecraftVersion },
    {
      id: 'summary',
      header: t('detail.history.summary'),
      cell: (entry) => {
        const summary = summaryOf(entry)
        // Wave U7 (D-239): under a rendering line, what changed in the packs and mods since the previous one.
        const changes = environmentChangesFor(data.show.history.environmentChanges, entry)
        if (changes.length === 0) return summary
        return (
          <span className="mas-cell-stack">
            <span>{summary}</span>
            <span className="mas-page__muted">{t('detail.history.environmentChanges')}</span>
            <ul className="mas-history-changes">
              {changes.map((change, index) => (
                // Two changes can share their second and revision (a script): the place is the key.
                <li key={index}>
                  {t('detail.history.environmentDate', { date: formatDate(language, change.at, true) })}{' '}
                  {summaryOf(change)}
                </li>
              ))}
            </ul>
          </span>
        )
      },
    },
  ]

  return (
    <div className="mas-page">
      <div>{back}</div>
      <ScreenHeader
        title={manifest.name}
        description={t('detail.subtitle', {
          id: manifest.id,
          kind: t(`kind.${manifest.kind}`),
          version: manifest.minecraftVersion,
          revision: manifest.revision,
        })}
        meta={<StatusBadge status={status.badge}>{t(status.key)}</StatusBadge>}
        actions={
          <>
            {headerActions.map((action) => (
              <Button
                key={action}
                variant={action === 'generate' && reasonOf('generate') === null ? 'primary' : 'secondary'}
                icon={ACTION_ICON[action]}
                disabled={reasonOf(action) !== null || starting !== null}
                loading={starting === action}
                onClick={() => onAction(action)}
              >
                {t(`detail.actions.${action}`)}
              </Button>
            ))}
            {manifest.revision === 0 ? null : (
              <Button icon={Download} onClick={() => setForm(form === 'export' ? null : 'export')}>
                {t('exports:action')}
              </Button>
            )}
            <Button icon={Layers} onClick={() => navigation.navigate({ screen: 'environment', collectionId: id })}>
              {t('detail.actions.environment')}
            </Button>
            <Button icon={FolderOpen} onClick={() => void openFolder('collection')}>
              {t('detail.actions.folder')}
            </Button>
            <DeleteCollectionButton
              id={id}
              subject={{
                name: manifest.name,
                kind: manifest.kind,
                frozen: manifest.frozen,
                version: manifest.minecraftVersion,
                folder: data.show.dir,
                elements: data.counts?.total ?? null,
              }}
              disabled={reasonOf('delete') !== null || starting !== null}
              onRefused={setDeleteError}
            />
          </>
        }
      />
      <ReasonList items={reasons} />
      {deleteError === null ? null : <DeleteRefusal error={deleteError} />}
      {folderError === null ? null : (
        <ErrorState size="inline" title={t('detail.folderFailed')} {...errorProps(i18n, folderError)} />
      )}
      {refused === null ? null : (
        <ErrorState
          size="inline"
          title={t('detail.startRefused', { action: t(`detail.actions.${refusedAction ?? 'generate'}`) })}
          untouched={t('detail.error.untouched')}
          {...errorProps(i18n, refused)}
        />
      )}
      {form === 'rename' ? <RenameForm id={id} name={manifest.name} onDone={() => setForm(null)} /> : null}
      {form === 'duplicate' ? <DuplicateForm id={id} name={manifest.name} onDone={() => setForm(null)} /> : null}
      {form === 'export' ? (
        <ExportPanel
          collectionId={id}
          collectionName={manifest.name}
          scopes={[{ id: 'collection', label: t('exports:panel.scope.collection'), scope: { kind: 'collection' } }]}
          sourceSize={manifest.profile.render.size}
          onClose={() => setForm(null)}
        />
      ) : null}

      {data.facts.status === 'recovering' || data.show.transactionOpen ? (
        <Banner tone="warning" heading={t('detail.recovering.title')}>
          <p>{t('detail.recovering.body')}</p>
        </Banner>
      ) : null}
      {manifest.frozen ? (
        <Banner tone="frozen" heading={t('detail.frozen.title')}>
          <p>{t('detail.frozen.body', { version: manifest.minecraftVersion })}</p>
        </Banner>
      ) : null}

      {running === null ? null : <OperationPanel operation={running} name={manifest.name} />}

      {summary === null || running !== null ? null : (
        <StagedPanel
          detail={data}
          summary={summary}
          integrateReason={reasonOf('integrate')}
          discardReason={reasonOf('discard')}
        />
      )}

      {failedGeneration === null || running !== null || summary !== null || manifest.revision > 0 ? null : (
        <ErrorState
          title={t(`detail.lastGeneration.${failedGeneration.state}`)}
          description={t('detail.lastGeneration.noReason')}
          untouched={t('detail.lastGeneration.untouched')}
          {...(failedGeneration.error === null ? {} : errorProps(i18n, failedGeneration.error))}
          action={
            <>
              <Button
                variant="primary"
                icon={Play}
                disabled={reasonOf('generate') !== null || starting !== null}
                onClick={() => setConfirmingGenerate(true)}
              >
                {t('detail.lastGeneration.resume')}
              </Button>
              <Button variant="quiet" icon={FolderOpen} onClick={() => void openFolder('logs')}>
                {t('detail.actions.logs')}
              </Button>
            </>
          }
        />
      )}

      {filled && running === null ? (
        <Banner
          tone="info"
          heading={t('detail.filled.title', {
            name: manifest.name,
            count: elements ?? 0,
            version: manifest.minecraftVersion,
          })}
          actions={
            <>
              <Button
                size="sm"
                icon={RefreshCw}
                onClick={() => navigation.navigate({ screen: 'updates', collectionId: id })}
              >
                {t('detail.filled.update')}
              </Button>
              <Button
                size="sm"
                variant="quiet"
                icon={Search}
                onClick={() => navigation.navigate({ screen: 'explorer', collectionId: id })}
              >
                {t('detail.filled.explore')}
              </Button>
            </>
          }
        >
          <p>{t('detail.filled.body')}</p>
        </Banner>
      ) : null}

      {filled && running === null ? <BehindNotice detail={data} /> : null}

      {data.facts.status === 'empty' && running === null && failedGeneration === null && summary === null ? (
        <EmptyState
          title={t('detail.empty.title')}
          description={t('detail.empty.description', { version: manifest.minecraftVersion })}
        />
      ) : null}

      <div className="mas-page__columns">
        {data.counts === null ? null : (
          <Section heading={t('detail.content.title')} sub={t('detail.content.sub')}>
            <Tiles>
              <StatTile label={t('detail.content.total')} value={formatNumber(language, data.counts.total)} />
              {(['block', 'item', 'entity'] as const).map((type) => (
                <StatTile
                  key={type}
                  label={t(`assetType.${type}`)}
                  value={formatNumber(language, data.counts?.byType[type] ?? 0)}
                />
              ))}
            </Tiles>
          </Section>
        )}
        <Section heading={t('detail.profile.title')}>
          <PropertyList
            items={[
              { id: 'kind', label: t('detail.profile.kind'), value: t(`kindDescription.${manifest.kind}`) },
              { id: 'created', label: t('detail.profile.created'), value: formatDate(language, manifest.createdAt) },
              ...(data.facts.lastGeneratedAt === null
                ? []
                : [
                    {
                      id: 'generated',
                      label: t('detail.profile.generated'),
                      value: formatDate(language, data.facts.lastGeneratedAt, true),
                    },
                  ]),
              ...profileProperties(t, language, manifest.profile),
              { id: 'packs', label: t('detail.profile.packs'), value: packsText(t, language, manifest.profile) },
              // Wave U6B (review R): the mods, named as the packs are.
              { id: 'mods', label: t('detail.profile.mods'), value: modsText(t, language, manifest.profile) },
              { id: 'folder', label: t('detail.profile.folder'), value: data.show.dir, mono: true },
            ]}
          />
        </Section>
      </div>

      {manifest.revision === 0 ? null : <KeptOutputsSection collectionId={id} refreshKey={endedOperations} />}

      <Section heading={t('detail.history.title')} sub={t('detail.history.count', { count: data.show.history.total })}>
        {history.length === 0 ? (
          <p className="mas-page__muted">{t('detail.history.empty')}</p>
        ) : (
          <DataList
            caption={t('detail.history.title')}
            columns={historyColumns}
            rows={history}
            rowKey={(entry) => `${entry.at}-${entry.operation}-${entry.revision}`}
            stackBelow="lg"
          />
        )}
      </Section>

      <ConfirmDialog
        open={confirmingGenerate}
        title={t('studio:launch.confirm.titleFirst', { name: manifest.name })}
        description={t('studio:launch.confirm.description', { version: manifest.minecraftVersion })}
        affects={[
          t('studio:launch.confirm.prepare', { version: manifest.minecraftVersion }),
          ...launchEnvironmentLines(t, language, manifest.profile),
          t('studio:launch.confirm.renderAll'),
          t('studio:launch.confirm.staged'),
        ]}
        untouched={[t('studio:launch.confirm.library'), t('studio:launch.confirm.minecraft')]}
        confirmLabel={t('studio:launch.startFirst')}
        cancelLabel={t('common:actions.cancel')}
        busy={starting === 'generate'}
        onConfirm={() => void confirmGenerate()}
        onCancel={() => setConfirmingGenerate(false)}
      />
    </div>
  )
}
