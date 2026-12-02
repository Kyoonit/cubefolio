// Two images of one element, full page (F-306, K7): two collections, or two variants of one
// collection, in the comparator (side by side, slider, blink, difference; 1 to 4 change the mode,
// + - 0 the zoom), with the metadata of both and their files one click away.
import { type ExplorerAsset, type IpcError } from '@mas/contracts/ipc'
import { ArrowLeft, FolderOpen, Search } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { ImageComparator, type ComparedImage } from '../../components/ImageComparator.tsx'
import { PropertyList } from '../../components/PropertyList.tsx'
import { ScreenHeader } from '../../components/ScreenHeader.tsx'
import { Skeleton, SkeletonGroup } from '../../components/Skeleton.tsx'
import { useNavigation, type ElementRef, type RouteOf } from '../../navigation/navigation.ts'
import { useAppState } from '../../state/appStateContext.ts'
import { useStore } from '../../state/useStore.ts'
import { errorProps } from '../collections/errorProps.ts'
import { Section } from '../collections/PageParts.tsx'
import { useEngineQuery } from '../collections/useEngineQuery.ts'
import { variantText } from './explorerLogic.ts'
import './explorer.css'

export type CompareScreenProps = Omit<RouteOf<'compare'>, 'screen'>

export function CompareScreen({ left, right }: CompareScreenProps) {
  const { t, i18n } = useTranslation('explorer')
  const app = useAppState()
  const navigation = useNavigation()
  const language = useStore(app.explorer, (state) => state.query.language)
  const before = useEngineQuery('explorer.asset', { collectionId: left.collectionId, key: left.key, language }, [
    'library.changed',
  ])
  const after = useEngineQuery('explorer.asset', { collectionId: right.collectionId, key: right.key, language }, [
    'library.changed',
  ])
  const [fileError, setFileError] = useState<IpcError | null>(null)

  const open = async (asset: ExplorerAsset, action: 'open' | 'reveal') => {
    setFileError(null)
    const outcome = await app.client.call('shell.openImage', {
      collectionId: asset.collection.id,
      area: 'LIBRARY',
      path: asset.record.path,
      action,
    })
    if (!outcome.ok) setFileError(outcome.error)
    else if (!outcome.value.opened) setFileError({ code: 'not-opened', message: t('sheet.notOpened') })
  }

  const side = (asset: ExplorerAsset): ComparedImage => ({
    src: asset.fileExists ? app.images.collectionImage(asset.collection.id, 'LIBRARY', asset.record.path) : null,
    label: t('compare.side', { collection: asset.collection.name, variant: variantText(t, asset.record.variant) }),
    version: asset.collection.minecraftVersion,
    sha256: asset.record.sha256,
    ...(asset.fileExists ? { onOpenFile: () => void open(asset, 'open') } : {}),
  })

  const header = (title: string) => (
    <ScreenHeader
      title={title}
      description={t('compare.description')}
      actions={
        <Button variant="secondary" icon={ArrowLeft} onClick={() => navigation.back()}>
          {t('common:actions.back')}
        </Button>
      }
    />
  )

  const failed = [before, after].find((query) => query.data === null && query.status === 'error')
  if (failed !== undefined && failed.error !== null) {
    return (
      <div className="mas-page mas-explorer">
        {header(t('compare.title'))}
        <ErrorState
          title={t('compare.failed')}
          {...errorProps(i18n, failed.error)}
          action={
            <Button
              variant="secondary"
              onClick={() => {
                before.reload()
                after.reload()
              }}
            >
              {t('common:actions.retry')}
            </Button>
          }
        />
      </div>
    )
  }
  if (before.data === null || after.data === null) {
    return (
      <div className="mas-page mas-explorer">
        {header(t('compare.title'))}
        <SkeletonGroup label={t('compare.loading')}>
          <Skeleton variant="block" />
          <Skeleton lines={4} />
        </SkeletonGroup>
      </div>
    )
  }
  const a = before.data
  const b = after.data
  const sameCollection = a.collection.id === b.collection.id
  return (
    <div className="mas-page mas-explorer">
      {header(t('compare.titleOf', { name: a.name }))}
      <div className="mas-explorer-compare">
        <ImageComparator
          shortcuts
          before={side(a)}
          after={side(b)}
          name={a.name}
          reason={
            sameCollection
              ? t('compare.reasonVariants', {
                  left: variantText(t, a.record.variant),
                  right: variantText(t, b.record.variant),
                })
              : t('compare.reasonVersions', {
                  left: a.collection.minecraftVersion,
                  right: b.collection.minecraftVersion,
                })
          }
        />
      </div>
      {fileError === null ? null : (
        <ErrorState size="inline" title={t('sheet.fileFailed')} {...errorProps(i18n, fileError)} />
      )}
      <div className="mas-page__columns">
        <SideFacts title={t('compare.before')} asset={a} reference={left} onReveal={() => void open(a, 'reveal')} />
        <SideFacts title={t('compare.after')} asset={b} reference={right} onReveal={() => void open(b, 'reveal')} />
      </div>
    </div>
  )
}

function SideFacts({
  title,
  asset,
  reference,
  onReveal,
}: {
  readonly title: string
  readonly asset: ExplorerAsset
  readonly reference: ElementRef
  readonly onReveal: () => void
}) {
  const { t } = useTranslation('explorer')
  const navigation = useNavigation()
  const { record, collection } = asset
  return (
    <Section heading={title} sub={asset.name}>
      <PropertyList
        items={[
          {
            id: 'collection',
            label: t('sheet.fields.collection'),
            value: t('sheet.collectionLine', { name: collection.name, version: collection.minecraftVersion }),
          },
          { id: 'key', label: t('sheet.fields.key'), value: record.key, mono: true },
          { id: 'variant', label: t('sheet.fields.variant'), value: variantText(t, record.variant) },
          {
            id: 'size',
            label: t('sheet.fields.size'),
            value: t('sheet.pixels', { width: record.width, height: record.height }),
          },
          { id: 'rendered', label: t('sheet.fields.renderedWith'), value: record.renderedWith, mono: true },
          { id: 'status', label: t('sheet.fields.status'), value: t(`values.statuses.${record.status}`) },
          { id: 'sha', label: t('sheet.fields.sha256'), value: record.sha256, mono: true },
          ...(asset.fileExists ? [] : [{ id: 'file', label: t('sheet.fields.file'), value: t('sheet.fileMissing') }]),
        ]}
      />
      <div className="mas-page__actions">
        <Button size="sm" variant="secondary" icon={FolderOpen} disabled={!asset.fileExists} onClick={onReveal}>
          {t('sheet.openFolder')}
        </Button>
        <Button
          size="sm"
          variant="quiet"
          icon={Search}
          onClick={() =>
            navigation.navigate({
              screen: 'explorer',
              collectionId: reference.collectionId,
              preset: { key: reference.key },
            })
          }
        >
          {t('compare.openInExplorer')}
        </Button>
      </div>
    </Section>
  )
}
