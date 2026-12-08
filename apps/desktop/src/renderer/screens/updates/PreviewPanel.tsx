// What a collection with nothing waiting can do (F-401): a newer release is out, it is up to date,
// it keeps its version, or the latest release could not be read. A preview renders with the game,
// compares and stages in NEW/ and UPDATED/ only; it is confirmed first, and its progress shows in
// the activity band and in the studio.
import { type WatchCheckOutput } from '@mas/contracts'
import { type CollectionDetail } from '@mas/contracts/ipc'
import { type TFunction } from 'i18next'
import { CircleCheck, Play, RefreshCw, Settings } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button.tsx'
import { Checkbox } from '../../components/Checkbox.tsx'
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx'
import { EmptyState } from '../../components/EmptyState.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { useNavigation } from '../../navigation/navigation.ts'
import { useAppState } from '../../state/appStateContext.ts'
import { selectLicenseAttested } from '../../state/settingsStore.ts'
import { useStore } from '../../state/useStore.ts'
import { errorProps } from '../collections/errorProps.ts'
import { Banner, Card } from '../collections/PageParts.tsx'
import { useEngineQuery, type EngineQuery } from '../collections/useEngineQuery.ts'
import { launchEnvironmentLines } from '../collections/profileText.ts'
import { previewBlock, previewTarget, targetSupported, type PreviewTarget } from './updatesLogic.ts'
import { useStartOperation } from './useStartOperation.ts'
import './updates.css'

export interface PreviewPanelProps {
  readonly detail: CollectionDetail
  readonly name: string
  readonly watch: EngineQuery<WatchCheckOutput>
  readonly kind: 'behind' | 'up-to-date' | 'keeps-version' | 'unknown'
}

export function PreviewPanel({ detail, name, watch, kind }: PreviewPanelProps) {
  const { t, i18n } = useTranslation('updates')
  const app = useAppState()
  const navigation = useNavigation()
  const manifest = detail.show.collection
  const licensed = useStore(app.settings, selectLicenseAttested)
  const versions = useEngineQuery('versions.list', {})
  const start = useStartOperation(manifest.id)
  const [full, setFull] = useState(false)
  const [asking, setAsking] = useState(false)

  const target = previewTarget(detail, watch.data)
  const supported = targetSupported(
    target,
    watch.data,
    (version) => versions.data?.versions.find((item) => item.id === version)?.supported ?? null,
  )
  const block = previewBlock(supported, licensed)
  const version = manifest.minecraftVersion
  const latest = watch.data?.latestRelease ?? null

  const confirm = async () => {
    await start.preview({ version: target.version, full })
    setAsking(false)
  }

  const previewLabel = previewButtonLabel(t, target)
  const previewButton = (
    <Button
      variant={kind === 'behind' ? 'primary' : 'secondary'}
      icon={Play}
      disabled={block !== null}
      loading={start.starting}
      onClick={() => {
        start.clearError()
        setAsking(true)
      }}
    >
      {previewLabel}
    </Button>
  )
  const fullChoice = (
    <Checkbox
      label={t('preview.full.label')}
      description={t('preview.full.description')}
      checked={full}
      onChange={setFull}
    />
  )
  const checkAgain = (
    <Button variant="quiet" icon={RefreshCw} loading={watch.status === 'loading'} onClick={watch.reload}>
      {t('overview.checkAgain')}
    </Button>
  )

  const blocked =
    block === 'license' ? (
      <Banner
        tone="warning"
        heading={t('preview.blocked.license.title')}
        actions={
          <Button variant="secondary" icon={Settings} onClick={() => navigation.navigate({ screen: 'settings' })}>
            {t('preview.blocked.license.action')}
          </Button>
        }
      >
        <p className="mas-page__text">{t('preview.blocked.license.body')}</p>
      </Banner>
    ) : block === 'unsupported' ? (
      <Banner tone="warning" heading={t('preview.blocked.unsupported.title', { version: target.version ?? '' })}>
        <p className="mas-page__text">{t('preview.blocked.unsupported.body', { version: target.version ?? '' })}</p>
      </Banner>
    ) : null

  const refused =
    start.error === null ? null : (
      <ErrorState
        size="inline"
        title={t('preview.refused')}
        {...errorProps(i18n, start.error)}
        untouched={t('preview.untouched')}
      />
    )

  const dialog = (
    <ConfirmDialog
      open={asking}
      title={t('preview.confirm.title', { name })}
      description={
        target.version === null
          ? t('preview.confirm.descriptionLatest')
          : target.mode === 'again'
            ? t('preview.confirm.descriptionAgain', { version: target.version })
            : t('preview.confirm.description', { from: version, version: target.version })
      }
      affects={[
        target.version === null
          ? t('preview.confirm.rendersLatest')
          : t('preview.confirm.renders', { version: target.version }),
        // Wave U6B (review R): the packs and mods the game starts with.
        ...launchEnvironmentLines(t, i18n.language, manifest.profile),
        full ? t('preview.confirm.full') : t('preview.confirm.changed'),
        t('preview.confirm.staged'),
      ]}
      untouched={[t('preview.confirm.library'), t('preview.confirm.otherCollections'), t('preview.confirm.minecraft')]}
      confirmLabel={previewLabel}
      busy={start.starting}
      onConfirm={() => void confirm()}
      onCancel={() => {
        setAsking(false)
        start.clearError()
      }}
    />
  )

  // D-246: the elements an update left on an older image keep the collection from being up to date.
  const behind = detail.counts?.behind.count ?? 0
  if (kind === 'up-to-date') {
    return (
      <>
        <EmptyState
          icon={CircleCheck}
          title={behind > 0 ? t('preview.upToDate.titleBehind', { count: behind }) : t('preview.upToDate.title')}
          description={
            behind > 0
              ? t('preview.upToDate.descriptionBehind', { name, version, count: behind })
              : t('preview.upToDate.description', { name, version })
          }
          action={
            <>
              {checkAgain}
              {previewButton}
            </>
          }
        />
        {blocked}
        {refused}
        {dialog}
      </>
    )
  }

  const heading =
    kind === 'behind' && latest !== null
      ? t('preview.behind.title', { version: latest })
      : kind === 'keeps-version'
        ? t('preview.keeps.title', { kind: t(`collections:kind.${manifest.kind}`), version })
        : t('preview.unknown.title')
  const body =
    kind === 'behind' && latest !== null
      ? t('preview.behind.body', { name, version, latest })
      : kind === 'keeps-version'
        ? t('preview.keeps.body', { name, version })
        : t('preview.unknown.body', { name, version })

  return (
    <>
      <Card {...(kind === 'behind' ? { tone: 'accent' as const } : {})}>
        <div className="mas-updates-stack">
          <p className="mas-card__title">{heading}</p>
          <p className="mas-page__text">{body}</p>
          <p className="mas-page__muted">{t('preview.nothingChanges')}</p>
          {kind === 'unknown' && watch.status === 'error' && watch.error !== null ? (
            <ErrorState
              size="inline"
              title={t('overview.watchError.title')}
              {...errorProps(i18n, watch.error)}
              untouched={t('overview.watchError.untouched')}
            />
          ) : null}
          {fullChoice}
          <div className="mas-page__actions">
            {previewButton}
            {kind === 'unknown' || kind === 'behind' ? checkAgain : null}
          </div>
        </div>
      </Card>
      {blocked}
      {refused}
      {dialog}
    </>
  )
}

function previewButtonLabel(t: TFunction, target: PreviewTarget): string {
  if (target.version === null) return t('preview.action.latest')
  return target.mode === 'again'
    ? t('preview.action.again', { version: target.version })
    : t('preview.action.update', { version: target.version })
}
