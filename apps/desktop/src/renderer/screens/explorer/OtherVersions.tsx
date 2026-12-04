// "In the other versions" (K7, F-306): the same element in each collection of the library, in the
// order of the versions: its image there, its absence, or the identifier a known mapping gives it,
// with the comparison one click away and the full history of the element.
import { type AcrossVersions, type ExplorerAsset } from '@mas/contracts/ipc'
import { GitCompareArrows, History, Search } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { breakable } from '../../components/BreakableText.tsx'
import { Button } from '../../components/Button.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { Pagination } from '../../components/Pagination.tsx'
import { Skeleton, SkeletonGroup } from '../../components/Skeleton.tsx'
import { StatusBadge } from '../../components/StatusBadge.tsx'
import { Thumbnail, ThumbnailSkeleton } from '../../components/Thumbnail.tsx'
import { InspectorSection } from '../../layout/Inspector.tsx'
import { useNavigation } from '../../navigation/navigation.ts'
import { useAppState } from '../../state/appStateContext.ts'
import { type Loadable } from '../../state/store.ts'
import { useStore } from '../../state/useStore.ts'
import { errorProps } from '../collections/errorProps.ts'
import { acrossRows, type AcrossRow } from './explorerLogic.ts'
import { useThumbnails, useWantThumbnails } from './useThumbnails.ts'

/** Rows of a page of the list: the inspector stays short, the page scrolls. */
const ROWS_PER_PAGE = 8

function rowState(row: AcrossRow, current: boolean): string {
  if (current) return 'current'
  if (row.element !== null) return row.element.status === 'removed' ? 'removed' : 'found'
  if (row.mapping !== null) return 'mapped'
  return row.state === 'found' ? 'absent' : row.state
}

export function OtherVersions({ asset }: { readonly asset: ExplorerAsset }) {
  const { t, i18n } = useTranslation('explorer')
  const app = useAppState()
  const across: Loadable<AcrossVersions> = useStore(app.explorer, (state) => state.across)
  return (
    <InspectorSection title={t('across.title')}>
      {across.data === null && across.status === 'error' && across.error !== null ? (
        <ErrorState
          size="inline"
          title={t('across.failed')}
          {...errorProps(i18n, across.error)}
          action={
            <Button size="sm" variant="secondary" onClick={() => void app.explorer.loadAcross()}>
              {t('common:actions.retry')}
            </Button>
          }
        />
      ) : across.data === null ? (
        <SkeletonGroup label={t('across.loading')}>
          <Skeleton lines={3} />
        </SkeletonGroup>
      ) : (
        <AcrossList asset={asset} across={across.data} />
      )}
    </InspectorSection>
  )
}

function AcrossList({ asset, across }: { readonly asset: ExplorerAsset; readonly across: AcrossVersions }) {
  const { t } = useTranslation('explorer')
  const navigation = useNavigation()
  const [page, setPage] = useState(1)
  const { record, collection } = asset
  const rows = acrossRows(across, record.key)
  const pageCount = Math.max(1, Math.ceil(rows.length / ROWS_PER_PAGE))
  const shown = rows.slice((Math.min(page, pageCount) - 1) * ROWS_PER_PAGE, Math.min(page, pageCount) * ROWS_PER_PAGE)
  const refs = shown.flatMap((row) =>
    row.element === null ? [] : [{ collectionId: row.collectionId, sha256: row.element.sha256 }],
  )
  useWantThumbnails(refs, 'across')
  const { viewOf } = useThumbnails()

  const compareWith = (row: AcrossRow, key: string) =>
    navigation.navigate({
      screen: 'compare',
      left: { collectionId: collection.id, key: record.key },
      right: { collectionId: row.collectionId, key },
    })

  return (
    <div className="mas-explorer-across">
      {rows.length <= 1 ? <p className="mas-page__muted">{t('across.alone')}</p> : null}
      <ul className="mas-explorer-across__list">
        {shown.map((row) => {
          const current = row.collectionId === collection.id
          const state = rowState(row, current)
          const view =
            row.element === null ? null : viewOf({ collectionId: row.collectionId, sha256: row.element.sha256 })
          const otherKey = row.element?.key ?? row.mapping?.keys[0] ?? null
          return (
            <li key={row.collectionId} className="mas-explorer-across__row" data-state={state}>
              <span className="mas-explorer-across__image">
                {view === null || view.kind !== 'pending' ? (
                  <Thumbnail
                    name={row.version ?? row.name}
                    src={view?.kind === 'ready' ? view.src : null}
                    size="sm"
                    lines={1}
                    missingLabel={row.element === null ? t('across.absentShort') : t('grid.unavailable')}
                  />
                ) : (
                  <ThumbnailSkeleton size="sm" />
                )}
              </span>
              <span className="mas-explorer-across__text">
                <span className="mas-page__strong">{row.name}</span>
                <span className="mas-page__muted">
                  {row.version === null ? t('across.noVersion') : t('across.version', { version: row.version })}
                </span>
              </span>
              {/* A sibling of the text, in the row's 'state' area (inside the text it made a column). */}
              <span className="mas-explorer-across__state">
                {state === 'current' ? <StatusBadge status="info">{t('across.states.current')}</StatusBadge> : null}
                {state === 'removed' ? (
                  <StatusBadge status="removed">
                    {t('across.removedIn', { version: row.element?.removedIn ?? row.version ?? '' })}
                  </StatusBadge>
                ) : null}
                {state === 'found' || state === 'current' ? (
                  <span className="mas-page__muted">{row.element?.name ?? ''}</span>
                ) : null}
                {state === 'mapped' && row.mapping !== null ? (
                  <span className="mas-page__muted">{t('across.states.mapped', { id: row.mapping.other })}</span>
                ) : null}
                {state === 'absent' || state === 'not-generated' || state === 'unreadable' ? (
                  <span className="mas-page__muted">{t(`across.states.${state}`)}</span>
                ) : null}
                {state === 'unreadable' ? (
                  <span className="mas-page__mono mas-page__muted">{breakable(row.message)}</span>
                ) : null}
              </span>
              <span className="mas-explorer-across__actions">
                {otherKey !== null && !(current && otherKey === record.key) ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={GitCompareArrows}
                    onClick={() => compareWith(row, otherKey)}
                  >
                    {t('across.compare')}
                  </Button>
                ) : null}
                {otherKey !== null && !current ? (
                  <Button
                    size="sm"
                    variant="quiet"
                    icon={Search}
                    onClick={() =>
                      navigation.navigate({
                        screen: 'explorer',
                        collectionId: row.collectionId,
                        preset: { key: otherKey },
                      })
                    }
                  >
                    {t('across.open')}
                  </Button>
                ) : null}
              </span>
            </li>
          )
        })}
      </ul>
      {pageCount > 1 ? (
        <Pagination
          page={Math.min(page, pageCount)}
          pageCount={pageCount}
          onChange={setPage}
          label={t('across.pages')}
          totalItems={rows.length}
          pageSize={ROWS_PER_PAGE}
        />
      ) : null}
      <div className="mas-page__actions">
        <Button
          size="sm"
          variant="secondary"
          icon={History}
          onClick={() => navigation.navigate({ screen: 'element-history', id: record.id, variant: record.variant })}
        >
          {t('across.history')}
        </Button>
      </div>
    </div>
  )
}
