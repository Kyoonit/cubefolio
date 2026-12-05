// The environment of a collection (wave U6A, docs/MAJOR_UPDATE_PLAN.md section 6 "U6"): its game
// version and what it allows (D-212 to D-214), the priority list of its resource packs and the packs
// kept, a word on mods (wave U6B), its rendering settings, then the conflicts of its integrated images
// (D-218). The list is edited here and saved only after a confirmation that says what changes (I-6,
// D-216); a frozen, staged or busy collection says why it cannot change and what to do.
import { type EnvironmentView, type ResourcePackRecord } from '@mas/contracts'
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
import { PackImport } from './PackImport.tsx'
import { KeptPacks, PackList } from './PackList.tsx'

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

  useEffect(() => {
    if (app.operations.getState().listStatus === 'idle') void app.operations.load()
  }, [app])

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
  const confirmation = confirmationOf(view, packs)

  const edit = (next: readonly EnvironmentPack[]) => {
    setDraft(sameRefs(refsOf(next), refsOf(view.packs)) ? null : next)
    setSaveError(null)
    setJustSaved(null)
  }

  const addKept = (record: ResourcePackRecord) => {
    const pack = availableOf(view, packs).find((item) => item.record.sha256 === record.sha256)
    if (pack !== undefined && canAdd(pack)) edit(addPack(packs, pack))
  }

  const save = async () => {
    setSaving(true)
    const outcome = await app.client.call('environment.set', {
      collectionId,
      resourcePacks: refsOf(packs),
      confirm: true,
    })
    setSaving(false)
    setConfirming(false)
    if (outcome.ok) {
      setSaved({ view: outcome.value, over: query.data })
      setDraft(null)
      setSaveError(null)
      setJustSaved(savedLine(view, refsOf(packs)))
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
              <Button
                variant="primary"
                icon={Save}
                disabled={problems.length > 0 || lock !== null}
                onClick={() => setConfirming(true)}
              >
                {t('save.save')}
              </Button>
              <Button variant="quiet" icon={Undo2} onClick={() => edit(view.packs)}>
                {t('save.undo')}
              </Button>
            </div>
          </div>
        ) : null}
        {saveError === null ? null : (
          <ErrorState
            size="inline"
            title={t('save.refused')}
            untouched={t('save.untouched')}
            {...errorProps(i18n, saveError)}
          />
        )}

        <h3 className="mas-env-subtitle">{t('kept.title')}</h3>
        <p className="mas-page__muted">{t('kept.sub')}</p>
        {available.length === 0 ? (
          <p className="mas-page__muted">{t('kept.empty')}</p>
        ) : (
          <KeptPacks packs={available} version={version} block={block} onAdd={(pack) => edit(addPack(packs, pack))} />
        )}
        <PackImport onKept={onKept} onAdd={block === null ? addKept : null} />
      </Section>

      <Section heading={t('mods.title')}>
        <p className="mas-page__text">{t('mods.body')}</p>
      </Section>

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

      <ConfirmDialog
        open={confirming}
        title={envText(t, confirmation.title)}
        description={envText(t, confirmation.description)}
        affects={confirmation.affects.map((line) => envText(t, line))}
        untouched={confirmation.untouched.map((line) => envText(t, line))}
        confirmLabel={t('confirm.confirm')}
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
