// The environment of a collection (wave U6A, docs/MAJOR_UPDATE_PLAN.md section 6 "U6"): its game
// version and what it allows (D-212 to D-214), the priority list of its resource packs and the packs
// kept, its mods (Fabric, wave U6B, D-219 to D-225; NeoForge, wave U6C, D-228 to D-231, with the loader
// the collection launches), its rendering settings, the conflicts of its
// integrated images (D-218), the classes of their elements (D-226) and the diagnostics (D-227). The
// lists are edited here and saved only after a confirmation that says what changes (I-6, D-216), with
// the warning before a mod's first launch (D-225); a frozen, staged or busy collection says why it
// cannot change and what to do.
import {
  type EnvironmentView,
  type ModChecks as ModChecksValue,
  type ModImport,
  type ModRecord,
  type ResourcePackRecord,
} from '@mas/contracts'
import { type IpcError } from '@mas/contracts/ipc'
import { ArrowLeft, Save, Settings, Undo2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button.tsx'
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { PropertyList } from '../../components/PropertyList.tsx'
import { ScreenHeader } from '../../components/ScreenHeader.tsx'
import { Skeleton, SkeletonGroup } from '../../components/Skeleton.tsx'
import { useNavigation } from '../../navigation/navigation.ts'
import { useAppState } from '../../state/appStateContext.ts'
import { selectRunningOf } from '../../state/operationsStore.ts'
import { useStore } from '../../state/useStore.ts'
import { formatBytes } from '../../shell/format.ts'
import { detailProps, errorProps } from '../collections/errorProps.ts'
import { formatList } from '../collections/format.ts'
import { Banner, Section } from '../collections/PageParts.tsx'
import { collectionSizesText, renderText } from '../collections/profileText.ts'
import '../collections/screens.css'
import { useEngineQuery } from '../collections/useEngineQuery.ts'
import { ConflictsSection } from './ConflictsSection.tsx'
import { DiagnosticsSection } from './DiagnosticsSection.tsx'
import { ElementClasses } from './ElementClasses.tsx'
import {
  acceptPack,
  addBlock,
  addPack,
  availableOf,
  canAdd,
  confirmationOf,
  effectiveLock,
  type EnvironmentPack,
  type EnvLine,
  envText,
  limitLine,
  movePack,
  refsOf,
  removePack,
  sameRefs,
  savedLine,
  saveProblems,
  versionFormatLine,
} from './environmentLogic.ts'
import './environment.css'
import { FirstLaunchWarning } from './ModChecks.tsx'
import { type DraftChecks, ModsSection } from './ModsSection.tsx'
import {
  addMods,
  BLOCKED_IMPORT,
  type EnvironmentMod,
  type ImportOutcome,
  importedToAdd,
  launchLine,
  modAddBlock,
  modRefsOf,
  modSaveProblems,
  modsRequest,
  removeMod,
  sameModSet,
} from './modsLogic.ts'
import { PackImport } from './PackImport.tsx'
import { KeptPacks, PackList } from './PackList.tsx'

/** How long the checks of a changed list of mods wait for the next change (D-222: they run after each). */
export const MOD_CHECKS_DELAY_MS = 300

/** The checks of the draft of mods, keyed by its SHA-256 list. */
interface ReadChecks {
  readonly key: string
  readonly value: ModChecksValue | null
  readonly error: IpcError | null
}

const keyOfMods = (mods: readonly EnvironmentMod[]): string =>
  modRefsOf(mods)
    .map((ref) => ref.sha256)
    .join(',')

export function EnvironmentScreen({ collectionId }: { readonly collectionId: string }) {
  const { t, i18n } = useTranslation('environment')
  const app = useAppState()
  const navigation = useNavigation()
  const query = useEngineQuery('environment.get', { collectionId }, ['library.changed'])
  const selectRunning = useCallback(
    (state: Parameters<typeof selectRunningOf>[0]) => selectRunningOf(state, collectionId),
    [collectionId],
  )
  const running = useStore(app.operations, selectRunning)
  // The view environment.set answered, shown until the environment is read again (`over`: the read it replaces).
  const [saved, setSaved] = useState<{ readonly view: EnvironmentView; readonly over: EnvironmentView | null } | null>(
    null,
  )
  const [draft, setDraft] = useState<readonly EnvironmentPack[] | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<IpcError | null>(null)
  // What the banner says once a list is saved: every element rendered again, or nothing (an acceptance).
  const [justSaved, setJustSaved] = useState<EnvLine | null>(null)
  // Wave U6B: the set of mods as changed (null: as saved), and the checks of that set once read.
  const [modDraft, setModDraft] = useState<readonly EnvironmentMod[] | null>(null)
  const [readChecks, setReadChecks] = useState<ReadChecks | null>(null)
  const [saveFrom, setSaveFrom] = useState<'packs' | 'mods'>('packs')

  useEffect(() => {
    if (app.operations.getState().listStatus === 'idle') void app.operations.load()
  }, [app])

  // The checks run again after each change of the list (D-222), once the changes pause.
  useEffect(() => {
    if (modDraft === null) return
    let live = true
    const key = keyOfMods(modDraft)
    const timer = setTimeout(() => {
      void app.client.call('environment.modChecks', { collectionId, mods: modRefsOf(modDraft) }).then((outcome) => {
        if (!live) return
        setReadChecks({ key, value: outcome.ok ? outcome.value : null, error: outcome.ok ? null : outcome.error })
      })
    }, MOD_CHECKS_DELAY_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [app, collectionId, modDraft])

  const reload = query.reload
  const onKept = useCallback(() => reload(), [reload])

  const back = (
    <Button
      variant="quiet"
      size="sm"
      icon={ArrowLeft}
      onClick={() => navigation.navigate({ screen: 'collection', id: collectionId })}
    >
      {t('back')}
    </Button>
  )

  const view = saved !== null && saved.over === query.data ? saved.view : query.data
  if (view === null) {
    return (
      <div className="mas-page">
        <div>{back}</div>
        <ScreenHeader title={t('title', { name: collectionId })} />
        {query.status === 'error' && query.error !== null ? (
          <ErrorState
            title={t('error.title')}
            description={t('error.description')}
            untouched={t('error.untouched')}
            code={query.error.code}
            {...detailProps(i18n, query.error)}
            action={<Button onClick={reload}>{t('common:actions.retry')}</Button>}
          />
        ) : (
          <SkeletonGroup label={t('loading')}>
            <Skeleton variant="block" />
            <Skeleton lines={5} />
          </SkeletonGroup>
        )}
      </div>
    )
  }

  const version = view.minecraftVersion
  const lock = effectiveLock(view.locked, running !== null)
  const packs = draft ?? view.packs
  const available = availableOf(view, packs)
  const block = addBlock(view, packs, lock)
  const problems = saveProblems(view, packs)
  const changed = draft !== null
  const mods = modDraft ?? view.mods
  const modProblems = modSaveProblems(view, mods)
  const draftKey = modDraft === null ? null : keyOfMods(modDraft)
  const modChecks: DraftChecks =
    draftKey === null
      ? { value: view.modChecks, checking: false, error: null }
      : readChecks?.key === draftKey
        ? { value: readChecks.value, checking: false, error: readChecks.error }
        : { value: null, checking: true, error: null }
  const sentMods = modsRequest(view, modDraft)
  const confirmation = confirmationOf(view, packs, { draft: modDraft, checks: modChecks.value?.checks ?? null })
  // One environment.set carries the packs and the mods: either list's problem holds both.
  const blocked = problems.length > 0 || modProblems.length > 0 || lock !== null || modChecks.checking

  const edit = (next: readonly EnvironmentPack[]) => {
    setDraft(sameRefs(refsOf(next), refsOf(view.packs)) ? null : next)
    setSaveError(null)
    setJustSaved(null)
  }

  const editMods = (next: readonly EnvironmentMod[]) => {
    setModDraft(sameModSet(modRefsOf(next), modRefsOf(view.mods)) ? null : next)
    setSaveError(null)
    setJustSaved(null)
  }

  // A refusal of environment.set is said where the save was asked: under the packs or under the mods.
  const openConfirmation = (from: 'packs' | 'mods') => {
    setSaveFrom(from)
    setConfirming(true)
  }
  const saveRefused =
    saveError === null ? null : (
      <ErrorState
        size="inline"
        title={t('save.refused')}
        untouched={t('save.untouched')}
        {...errorProps(i18n, saveError)}
      />
    )

  // The mods kept by an import join the list when it can change (D-220); they stay kept otherwise. Wave
  // U6C (D-231): only those of the list's loader join it, one loader per collection.
  const onImported = (result: ModImport): ImportOutcome => {
    reload()
    const records: ModRecord[] = result.imported.map((item) => item.mod)
    if (records.length === 0) return { added: false, blocked: false, otherLoader: 0, notOffered: 0 }
    const block = modAddBlock(view, mods, lock)
    // A version that takes no mod: none joins, each for its loader (not a list that cannot change).
    if (block === 'not-supported') return { ...BLOCKED_IMPORT, blocked: false, notOffered: records.length }
    if (block !== null) return BLOCKED_IMPORT
    const { add, otherLoader, notOffered } = importedToAdd(view, mods, records)
    if (add.length > 0) editMods(addMods(mods, add))
    return { added: add.length > 0, blocked: false, otherLoader, notOffered }
  }

  const addKept = (record: ResourcePackRecord) => {
    const pack = availableOf(view, packs).find((item) => item.record.sha256 === record.sha256)
    if (pack !== undefined && canAdd(pack)) edit(addPack(packs, pack))
  }

  const save = async () => {
    setSaving(true)
    // `mods` only when the list changed or waits for its acceptance (D-225): absent, the engine keeps it.
    const outcome = await app.client.call('environment.set', {
      collectionId,
      resourcePacks: refsOf(packs),
      ...(sentMods === undefined ? {} : { mods: sentMods }),
      confirm: true,
    })
    setSaving(false)
    setConfirming(false)
    if (outcome.ok) {
      setSaved({ view: outcome.value, over: query.data })
      setDraft(null)
      setModDraft(null)
      setSaveError(null)
      setJustSaved(savedLine(view, refsOf(packs), sentMods))
    } else {
      setSaveError(outcome.error)
    }
  }

  const renderedWith = view.renderedWith
  const renderedLine =
    renderedWith !== null
      ? t('rendered.with', {
          sources: formatList(
            i18n.language,
            renderedWith.map((source) => source.name),
          ),
        })
      : view.revision === 0
        ? t('rendered.none')
        : t('rendered.game')

  return (
    <div className="mas-page">
      <div>{back}</div>
      <ScreenHeader title={t('title', { name: view.name })} description={t('subtitle', { version })} />

      <LockBanner view={view} lock={lock} collectionId={collectionId} />
      {view.changedSinceRender ? (
        <Banner tone="warning" heading={t('rendered.changed.title')}>
          <p>{t('rendered.changed.body')}</p>
        </Banner>
      ) : null}
      {justSaved === null ? null : (
        <Banner tone="info" heading={t('save.saved')}>
          <p>{envText(t, justSaved)}</p>
        </Banner>
      )}

      <Section heading={t('version.title')} sub={t('version.sub')}>
        <PropertyList
          items={[
            { id: 'version', label: t('version.label.version'), value: version, mono: true },
            { id: 'kind', label: t('version.label.kind'), value: t(`collections:kind.${view.kind}`) },
            { id: 'format', label: t('version.label.format'), value: envText(t, versionFormatLine(view)) },
            { id: 'packs', label: t('version.label.packs'), value: envText(t, limitLine(view)) },
            // Wave U6C (D-231): the game alone, Fabric Loader with Fabric mods, or NeoForge with NeoForge mods.
            { id: 'launch', label: t('version.label.launch'), value: envText(t, launchLine(view)) },
          ]}
        />
        <div className="mas-page__actions">
          <Button size="sm" variant="quiet" onClick={() => navigation.navigate({ screen: 'versions' })}>
            {t('version.open')}
          </Button>
        </div>
      </Section>

      <Section heading={t('packs.title')} sub={t('packs.sub')}>
        <p className="mas-page__text">{renderedLine}</p>
        {packs.length === 0 ? (
          <p className="mas-page__muted">{t('packs.empty')}</p>
        ) : (
          <PackList
            packs={packs}
            version={version}
            locked={lock !== null}
            onMove={(index, delta) => edit(movePack(packs, index, delta))}
            onRemove={(sha256) => edit(removePack(packs, sha256))}
            onAccept={(sha256, allow) => edit(acceptPack(packs, sha256, allow))}
          />
        )}
        {problems.length === 0 ? null : (
          <div className="mas-env-problems">
            <p className="mas-page__strong">{t(changed ? 'save.problems' : 'save.problemsSaved')}</p>
            <ul className="mas-env-problems__list">
              {problems.map((problem, index) => (
                <li key={`${problem.key}-${index}`}>{envText(t, problem)}</li>
              ))}
            </ul>
          </div>
        )}
        {changed ? (
          <div className="mas-env-savebar">
            <p className="mas-page__strong">{t('save.changed')}</p>
            <div className="mas-page__actions">
              <Button variant="primary" icon={Save} disabled={blocked} onClick={() => openConfirmation('packs')}>
                {t('save.save')}
              </Button>
              <Button variant="quiet" icon={Undo2} onClick={() => edit(view.packs)}>
                {t('save.undo')}
              </Button>
            </div>
          </div>
        ) : null}
        {saveFrom === 'packs' ? saveRefused : null}

        <h3 className="mas-env-subtitle">{t('kept.title')}</h3>
        <p className="mas-page__muted">{t('kept.sub')}</p>
        {available.length === 0 ? (
          <p className="mas-page__muted">{t('kept.empty')}</p>
        ) : (
          <KeptPacks packs={available} version={version} block={block} onAdd={(pack) => edit(addPack(packs, pack))} />
        )}
        <PackImport onKept={onKept} onAdd={block === null ? addKept : null} />
      </Section>

      <ModsSection
        view={view}
        mods={mods}
        changed={modDraft !== null}
        lock={lock}
        checks={modChecks}
        blockedByPacks={problems.length > 0}
        onRemove={(sha256) => editMods(removeMod(mods, sha256))}
        onAdd={(record) => editMods(addMods(mods, [record]))}
        onUndo={() => editMods(view.mods)}
        onSave={() => openConfirmation('mods')}
        onImported={onImported}
        saveError={saveFrom === 'mods' ? saveRefused : null}
      />

      <Section heading={t('rendering.title')} sub={t('rendering.sub')}>
        <PropertyList
          items={[
            {
              id: 'render',
              label: t('rendering.render'),
              value: renderText(t, i18n.language, view.rendering.render),
            },
            {
              id: 'sizes',
              label: t('rendering.sizes'),
              value: collectionSizesText(t, i18n.language, {
                render: view.rendering.render,
                ...(view.rendering.sizes === null ? {} : { sizes: view.rendering.sizes }),
              }),
            },
            {
              id: 'instance',
              label: t('rendering.instance'),
              value:
                view.instance === null
                  ? t('rendering.noInstance')
                  : t('rendering.instanceValue', {
                      id: view.instance.id,
                      size: formatBytes(view.instance.bytes, i18n.language),
                    }),
            },
          ]}
        />
        <p className="mas-page__muted">{t('rendering.where')}</p>
        <div className="mas-page__actions">
          <Button
            size="sm"
            variant="quiet"
            icon={Settings}
            onClick={() => navigation.navigate({ screen: 'settings', section: 'rendering' })}
          >
            {t('rendering.open')}
          </Button>
        </div>
      </Section>

      <ConflictsSection view={view} />

      <ElementClasses view={view} />

      <DiagnosticsSection view={view} />

      <ConfirmDialog
        open={confirming}
        title={envText(t, confirmation.title)}
        description={
          <>
            {envText(t, confirmation.description)}
            {/* D-225: inside the description, which the dialog announces. */}
            {confirmation.warning === null ? null : <FirstLaunchWarning lines={confirmation.warning} />}
          </>
        }
        affects={confirmation.affects.map((line) => envText(t, line))}
        untouched={confirmation.untouched.map((line) => envText(t, line))}
        confirmLabel={t(
          confirmation.warning !== null
            ? 'confirm.confirmAccept'
            : sentMods === undefined
              ? 'confirm.confirm'
              : 'confirm.confirmEnvironment',
        )}
        cancelLabel={t('common:actions.cancel')}
        busy={saving}
        onConfirm={() => void save()}
        onCancel={() => setConfirming(false)}
      />
    </div>
  )
}

/** Why the list cannot change now, and what to do about it. */
function LockBanner({
  view,
  lock,
  collectionId,
}: {
  readonly view: EnvironmentView
  readonly lock: EnvironmentView['locked']
  readonly collectionId: string
}) {
  const { t } = useTranslation('environment')
  const navigation = useNavigation()
  if (lock === null) return null
  const action =
    lock === 'staged'
      ? () => navigation.navigate({ screen: 'updates', collectionId })
      : () => navigation.navigate({ screen: 'collection', id: collectionId })
  return (
    <Banner
      tone={lock === 'frozen' ? 'frozen' : lock === 'staged' ? 'warning' : 'info'}
      heading={t(`lock.${lock}.title`)}
      actions={
        <Button size="sm" onClick={action}>
          {t(`lock.${lock}.action`)}
        </Button>
      }
    >
      <p>{t(`lock.${lock}.body`, { version: view.minecraftVersion })}</p>
    </Banner>
  )
}
