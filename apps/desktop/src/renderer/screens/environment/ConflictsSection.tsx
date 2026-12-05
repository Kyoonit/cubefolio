// The conflict view of a collection drawn with packs (wave U6A, D-218): the sources of the integrated
// images with their counts, then the elements a pack changes, a page at a time, filtered by source.
// An element opens its own page (sources, files, vanilla compared). The limits are said plainly:
// OptiFine-only features are not drawn by the game alone, and an image whose files the resource graph
// cannot name has no known winner.
import { type EnvironmentOverrides, type EnvironmentView } from '@mas/contracts'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { breakable } from '../../components/BreakableText.tsx'
import { DataList, type DataColumn } from '../../components/DataList.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { Pagination } from '../../components/Pagination.tsx'
import { Select } from '../../components/Select.tsx'
import { Skeleton } from '../../components/Skeleton.tsx'
import { useNavigation } from '../../navigation/navigation.ts'
import { detailProps } from '../collections/errorProps.ts'
import { formatList, formatNumber } from '../collections/format.ts'
import { Banner, Section } from '../collections/PageParts.tsx'
import { useEngineQuery } from '../collections/useEngineQuery.ts'
import { packSources, sourceName } from './environmentLogic.ts'

/** Elements per page: a page fits the screen without an inner scroll. */
export const OVERRIDES_PAGE = 20
const ALL = 'all'

type SourceRow = NonNullable<EnvironmentView['conflicts']>[number]
type OverrideRow = EnvironmentOverrides['items'][number]

/** The word under a source's name; the kind list is open (docs/ASSET_FORMAT.md, B.1): an unknown kind reads as a pack. */
function sourceKindKey(kind: string | undefined): string {
  if (kind === 'game') return 'conflicts.game'
  return kind === 'mod' ? 'conflicts.mod' : 'conflicts.pack'
}

export function ConflictLimits() {
  const { t } = useTranslation('environment')
  return (
    <Banner tone="info" heading={t('conflicts.limits.title')}>
      <p>{t('conflicts.limits.optifine')}</p>
      <p>{t('conflicts.limits.unknown')}</p>
    </Banner>
  )
}

export function ConflictsSection({ view }: { readonly view: EnvironmentView }) {
  const { t } = useTranslation('environment')
  const conflicts = view.conflicts
  if (conflicts === null || view.renderedWith === null) {
    return (
      <Section heading={t('conflicts.title')} sub={t('conflicts.sub')}>
        <p className="mas-page__muted">{t('conflicts.none')}</p>
        <ConflictLimits />
      </Section>
    )
  }
  return <Conflicts view={view} conflicts={conflicts} sources={view.renderedWith} />
}

function Conflicts({
  view,
  conflicts,
  sources,
}: {
  readonly view: EnvironmentView
  readonly conflicts: readonly SourceRow[]
  readonly sources: NonNullable<EnvironmentView['renderedWith']>
}) {
  const { t, i18n } = useTranslation('environment')
  const language = i18n.language
  const navigation = useNavigation()
  const [source, setSource] = useState<string>(ALL)
  const [page, setPage] = useState(1)
  const overrides = useEngineQuery('environment.overrides', {
    collectionId: view.collectionId,
    source: source === ALL ? null : source,
    offset: (page - 1) * OVERRIDES_PAGE,
    limit: OVERRIDES_PAGE,
  })
  const name = (id: string): string => sourceName(sources, id)

  const sourceColumns: DataColumn<SourceRow>[] = [
    {
      id: 'source',
      header: t('conflicts.source'),
      primary: true,
      cell: (row) => (
        <span className="mas-cell-stack">
          <span>{name(row.source)}</span>
          <span className="mas-page__muted">
            {t(sourceKindKey(sources.find((item) => item.id === row.source)?.kind))}
          </span>
        </span>
      ),
    },
    { id: 'wins', header: t('conflicts.wins'), numeric: true, cell: (row) => formatNumber(language, row.wins) },
    { id: 'files', header: t('conflicts.files'), numeric: true, cell: (row) => formatNumber(language, row.files) },
    {
      id: 'overrides',
      header: t('conflicts.overrides'),
      numeric: true,
      cell: (row) => formatNumber(language, row.overrides),
    },
  ]

  const itemColumns: DataColumn<OverrideRow>[] = [
    { id: 'element', header: t('conflicts.element'), primary: true, mono: true, cell: (row) => breakable(row.key) },
    {
      id: 'winner',
      header: t('conflicts.winner'),
      cell: (row) => (row.winner === null ? t('conflicts.noWinner') : name(row.winner)),
    },
    {
      id: 'holders',
      header: t('conflicts.holders'),
      cell: (row) => formatList(language, row.sources.map(name)),
    },
  ]

  const data = overrides.data
  const pageCount = data === null ? 1 : Math.max(1, Math.ceil(data.total / OVERRIDES_PAGE))
  const options = [
    { value: ALL, label: t('conflicts.allSources') },
    ...packSources(sources).map((item) => ({ value: item.id, label: item.name })),
  ]

  return (
    <Section heading={t('conflicts.title')} sub={t('conflicts.sub')}>
      <DataList
        caption={t('conflicts.caption')}
        columns={sourceColumns}
        rows={conflicts}
        rowKey={(row) => row.source}
        stackBelow="md"
      />
      <div className="mas-env-overrides">
        <h3 className="mas-env-subtitle">{t('conflicts.overridden')}</h3>
        <div className="mas-env-filter">
          <Select
            label={t('conflicts.filter')}
            value={source}
            options={options}
            onChange={(value) => {
              setSource(value)
              setPage(1)
            }}
          />
        </div>
        {data !== null ? (
          <p className="mas-page__muted">{t('conflicts.overriddenSub', { count: data.total })}</p>
        ) : null}
        {overrides.status === 'error' && overrides.error !== null ? (
          <ErrorState
            size="inline"
            title={t('conflicts.failed')}
            description={t('error.description')}
            {...detailProps(i18n, overrides.error)}
          />
        ) : data === null ? (
          <Skeleton lines={4} />
        ) : data.items.length === 0 ? (
          <p className="mas-page__muted">{t('conflicts.empty')}</p>
        ) : (
          <DataList
            caption={t('conflicts.elements')}
            columns={itemColumns}
            rows={data.items}
            rowKey={(row) => row.key}
            onOpen={(row) =>
              navigation.navigate({ screen: 'environment-asset', collectionId: view.collectionId, key: row.key })
            }
            stackBelow="md"
          />
        )}
        {pageCount > 1 ? (
          <Pagination
            page={page}
            pageCount={pageCount}
            onChange={setPage}
            label={t('conflicts.pages')}
            totalItems={data?.total ?? 0}
            pageSize={OVERRIDES_PAGE}
          />
        ) : null}
      </div>
      <ConflictLimits />
    </Section>
  )
}
