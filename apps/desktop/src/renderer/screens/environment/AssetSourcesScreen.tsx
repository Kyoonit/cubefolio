// The conflict view of one element (wave U6A, D-218): its final image, the base source, the packs
// that override it and the winner; each file it depends on with the sources that hold it, top first
// (the first wins); and the same element drawn by the game alone, side by side in the comparator,
// with the count of pixels that differ. Images come through the window's image protocol.
import { type AssetSourcesView, type EnvironmentView } from '@mas/contracts'
import { ArrowLeft, Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { breakable } from '../../components/BreakableText.tsx'
import { Button } from '../../components/Button.tsx'
import { CheckerImage } from '../../components/CheckerImage.tsx'
import { DataList, type DataColumn } from '../../components/DataList.tsx'
import { EmptyState } from '../../components/EmptyState.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { ImageComparator } from '../../components/ImageComparator.tsx'
import { PropertyList } from '../../components/PropertyList.tsx'
import { ScreenHeader } from '../../components/ScreenHeader.tsx'
import { Skeleton, SkeletonGroup } from '../../components/Skeleton.tsx'
import { useNavigation } from '../../navigation/navigation.ts'
import { useAppState } from '../../state/appStateContext.ts'
import { detailProps } from '../collections/errorProps.ts'
import { formatList } from '../collections/format.ts'
import { Section } from '../collections/PageParts.tsx'
import '../collections/screens.css'
import { useEngineQuery } from '../collections/useEngineQuery.ts'
import { ConflictLimits } from './ConflictsSection.tsx'
import { assetFacts, differenceLine, envText, sourceName } from './environmentLogic.ts'
import './environment.css'

type FileRow = AssetSourcesView['files'][number]

export function AssetSourcesScreen({
  collectionId,
  assetKey,
}: {
  readonly collectionId: string
  readonly assetKey: string
}) {
  const { t, i18n } = useTranslation('environment')
  const navigation = useNavigation()
  const query = useEngineQuery('environment.asset', { collectionId, key: assetKey })
  const environment = useEngineQuery('environment.get', { collectionId })

  const back = (
    <Button
      variant="quiet"
      size="sm"
      icon={ArrowLeft}
      onClick={() => navigation.navigate({ screen: 'environment', collectionId })}
    >
      {t('asset.back')}
    </Button>
  )
  const title = <span className="mas-page__mono">{breakable(assetKey)}</span>

  const view = query.data
  if (view === null) {
    return (
      <div className="mas-page">
        <div>{back}</div>
        <ScreenHeader title={title} />
        {query.status === 'error' && query.error !== null ? (
          <ErrorState
            title={t('asset.error.title')}
            description={t('asset.error.description')}
            untouched={t('asset.error.untouched')}
            code={query.error.code}
            {...detailProps(i18n, query.error)}
            action={<Button onClick={query.reload}>{t('common:actions.retry')}</Button>}
          />
        ) : (
          <SkeletonGroup label={t('asset.loading')}>
            <Skeleton variant="block" />
            <Skeleton lines={4} />
          </SkeletonGroup>
        )}
      </div>
    )
  }

  return <AssetSources view={view} environment={environment.data} back={back} title={title} />
}

function AssetSources({
  view,
  environment,
  back,
  title,
}: {
  readonly view: AssetSourcesView
  readonly environment: EnvironmentView | null
  readonly back: React.ReactNode
  readonly title: React.ReactNode
}) {
  const { t, i18n } = useTranslation('environment')
  const app = useAppState()
  const navigation = useNavigation()
  const facts = assetFacts(view)
  const name = environment?.name ?? view.collectionId
  const version = environment?.minecraftVersion ?? ''
  const finalSrc = view.path === null ? null : app.images.collectionImage(view.collectionId, 'LIBRARY', view.path)
  const vanilla = view.vanilla

  const fileColumns: DataColumn<FileRow>[] = [
    { id: 'file', header: t('asset.files.file'), primary: true, mono: true, cell: (row) => breakable(row.path) },
    {
      id: 'providers',
      header: t('asset.files.providers'),
      cell: (row) =>
        formatList(
          i18n.language,
          row.providers.map((id, index) => {
            const source = sourceName(view.sources, id)
            return index === 0 ? t('asset.files.wins', { name: source }) : source
          }),
        ),
    },
  ]

  return (
    <div className="mas-page">
      <div>{back}</div>
      <ScreenHeader title={title} description={t('asset.subtitle', { name, version })} />

      <div className="mas-page__columns">
        <Section heading={t('asset.final')} sub={t('asset.finalSub')}>
          {finalSrc === null ? (
            <p className="mas-page__muted">{t('asset.noImage')}</p>
          ) : (
            <div className="mas-env-final">
              <CheckerImage src={finalSrc} alt={view.key} size={160} />
            </div>
          )}
        </Section>
        <Section heading={t('asset.facts.winner')}>
          <PropertyList
            items={[
              { id: 'base', label: t('asset.facts.base'), value: facts.base ?? t('asset.facts.none') },
              {
                id: 'overriding',
                label: t('asset.facts.overriding'),
                value:
                  facts.overriding.length === 0 ? t('asset.facts.none') : formatList(i18n.language, facts.overriding),
              },
              {
                id: 'winner',
                label: t('asset.facts.winner'),
                value:
                  facts.winner ??
                  (view.reason === null ? t('asset.facts.noWinner') : `${t('asset.facts.noWinner')}: ${view.reason}`),
              },
            ]}
          />
        </Section>
      </div>

      <Section heading={t('asset.files.title')} sub={t('asset.files.sub')}>
        {view.files.length === 0 ? (
          <p className="mas-page__muted">{t('asset.files.none')}</p>
        ) : (
          <DataList
            caption={t('asset.files.caption')}
            columns={fileColumns}
            rows={view.files}
            rowKey={(row) => row.path}
            stackBelow="md"
          />
        )}
      </Section>

      <Section
        heading={t('asset.vanilla.title')}
        {...(vanilla === null ? {} : { sub: t('asset.vanilla.sub', { name: vanilla.name, version }) })}
      >
        {vanilla === null ? (
          <EmptyState
            title={t('asset.vanilla.none', { version })}
            action={
              <Button icon={Plus} onClick={() => navigation.navigate({ screen: 'collection-new' })}>
                {t('asset.vanilla.create')}
              </Button>
            }
          />
        ) : (
          <>
            <p className="mas-page__text">{envText(t, differenceLine(vanilla, i18n.language))}</p>
            <ImageComparator
              shortcuts
              name={view.key}
              before={{
                src: app.images.collectionImage(vanilla.collectionId, 'LIBRARY', vanilla.path),
                label: t('asset.vanilla.before', { name: vanilla.name }),
                version,
                sha256: vanilla.sha256,
                bytes: vanilla.bytes ?? undefined,
              }}
              after={{
                src: finalSrc,
                label: t('asset.vanilla.after', { name }),
                version,
                sha256: view.sha256 ?? undefined,
                bytes: view.bytes ?? undefined,
              }}
              initialMode="side"
            />
          </>
        )}
      </Section>

      <ConflictLimits />
    </div>
  )
}
