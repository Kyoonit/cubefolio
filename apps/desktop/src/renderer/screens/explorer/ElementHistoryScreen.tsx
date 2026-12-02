// The history of an element (F-514): its image in every collection of the library, in the order of
// the versions, with its absences; choosing two points opens their comparison. An element with
// several renders (icon, block view, cameras) shows one history per render, chosen above.
import { ArrowLeft } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button.tsx'
import { EmptyState } from '../../components/EmptyState.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { ScreenHeader } from '../../components/ScreenHeader.tsx'
import { SegmentedControl } from '../../components/SegmentedControl.tsx'
import { Skeleton, SkeletonGroup } from '../../components/Skeleton.tsx'
import { StatusBadge } from '../../components/StatusBadge.tsx'
import { ThumbnailSkeleton } from '../../components/Thumbnail.tsx'
import { Timeline } from '../../components/Timeline.tsx'
import { useNavigation, type RouteOf } from '../../navigation/navigation.ts'
import { useAppState } from '../../state/appStateContext.ts'
import { useStore } from '../../state/useStore.ts'
import { errorProps } from '../collections/errorProps.ts'
import { Section } from '../collections/PageParts.tsx'
import { useEngineQuery } from '../collections/useEngineQuery.ts'
import { historyEntries, historyKeys, pickHistory, renderOfKey, type HistoryEntry } from './explorerLogic.ts'
import { useThumbnails, useWantThumbnails } from './useThumbnails.ts'
import './explorer.css'

export type ElementHistoryScreenProps = Omit<RouteOf<'element-history'>, 'screen'>

export function ElementHistoryScreen({ id, variant }: ElementHistoryScreenProps) {
  const { t, i18n } = useTranslation('explorer')
  const app = useAppState()
  const navigation = useNavigation()
  const language = useStore(app.explorer, (state) => state.query.language)
  const across = useEngineQuery('explorer.across', { id, variant, language }, ['library.changed'])
  const [chosenKey, setChosenKey] = useState<string | null>(null)
  const [picked, setPicked] = useState<string | null>(null)

  const header = (
    <ScreenHeader
      title={t('history.title', { id: variant === null ? id : `${id}#${variant}` })}
      description={t('history.description')}
      actions={
        <Button variant="secondary" icon={ArrowLeft} onClick={() => navigation.back()}>
          {t('common:actions.back')}
        </Button>
      }
    />
  )

  if (across.data === null) {
    return (
      <div className="mas-page mas-explorer">
        {header}
        {across.status === 'error' && across.error !== null ? (
          <ErrorState
            title={t('history.failed')}
            {...errorProps(i18n, across.error)}
            action={
              <Button variant="secondary" onClick={across.reload}>
                {t('common:actions.retry')}
              </Button>
            }
          />
        ) : (
          <SkeletonGroup label={t('history.loading')}>
            <Skeleton variant="block" />
          </SkeletonGroup>
        )}
      </div>
    )
  }

  const keys = historyKeys(across.data)
  if (keys.length === 0) {
    return (
      <div className="mas-page mas-explorer">
        {header}
        <EmptyState
          title={t('history.none.title')}
          description={t('history.none.body', { count: across.data.collections.length })}
          action={
            <Button variant="secondary" onClick={() => navigation.navigate({ screen: 'explorer', collectionId: null })}>
              {t('history.none.action')}
            </Button>
          }
        />
      </div>
    )
  }
  const key = chosenKey !== null && keys.includes(chosenKey) ? chosenKey : (keys[0] ?? '')
  const entries = historyEntries(across.data, key)

  const choose = (collectionId: string) => {
    const pick = pickHistory(entries, picked, collectionId)
    if (pick.kind === 'first') {
      setPicked(pick.picked)
      return
    }
    setPicked(null)
    navigation.navigate({
      screen: 'compare',
      left: { collectionId: pick.left, key },
      right: { collectionId: pick.right, key },
    })
  }

  return (
    <div className="mas-page mas-explorer">
      {header}
      {keys.length > 1 ? (
        <SegmentedControl
          label={t('history.renders')}
          value={key}
          options={keys.map((candidate) => ({
            value: candidate,
            label: candidate.includes('@')
              ? t('history.renderCamera', {
                  render: t(`values.renders.${renderOfKey(candidate)}`),
                  camera: candidate.slice(candidate.indexOf('@') + 1),
                })
              : t(`values.renders.${renderOfKey(candidate)}`),
          }))}
          onChange={(value) => {
            setChosenKey(value)
            setPicked(null)
          }}
        />
      ) : null}
      <HistoryTimeline entries={entries} name={key} picked={picked} onSelect={choose} />
      <p className="mas-page__muted" role="status">
        {picked === null
          ? t('history.pickFirst')
          : t('history.pickSecond', { version: entries.find((entry) => entry.collectionId === picked)?.version ?? '' })}
      </p>
      <Section heading={t('history.collections')}>
        <ul className="mas-explorer-history__list">
          {entries.map((entry) => (
            <li key={entry.collectionId} className="mas-explorer-history__row">
              <span className="mas-page__strong">{entry.collectionName}</span>
              <span className="mas-page__muted">{t('across.version', { version: entry.version })}</span>
              <HistoryState entry={entry} />
            </li>
          ))}
        </ul>
        {across.data.mappings.length === 0 ? null : (
          <ul className="mas-explorer-history__mappings">
            {across.data.mappings.map((mapping) => (
              <li key={`${mapping.from}>${mapping.to}`} className="mas-page__muted">
                {t('history.mapping', {
                  from: mapping.from,
                  to: mapping.to,
                  source: t(`history.sources.${mapping.source}`),
                })}
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  )
}

function HistoryState({ entry }: { readonly entry: HistoryEntry }) {
  const { t } = useTranslation('explorer')
  if (entry.element !== null) {
    if (entry.badge === 'removed') {
      return <StatusBadge status="removed">{t('history.states.removed')}</StatusBadge>
    }
    if (entry.badge === 'new') return <StatusBadge status="new">{t('history.states.back')}</StatusBadge>
    if (entry.badge === 'changed') return <StatusBadge status="changed">{t('history.states.changed')}</StatusBadge>
    return <span className="mas-page__muted">{t('history.states.found')}</span>
  }
  if (entry.state === 'not-generated' || entry.state === 'unreadable') {
    return <span className="mas-page__muted">{t(`across.states.${entry.state}`)}</span>
  }
  return <span className="mas-page__muted">{t('across.states.absent')}</span>
}

function HistoryTimeline({
  entries,
  name,
  picked,
  onSelect,
}: {
  readonly entries: readonly HistoryEntry[]
  readonly name: string
  readonly picked: string | null
  readonly onSelect: (collectionId: string) => void
}) {
  const { t } = useTranslation('explorer')
  const refs = entries.flatMap((entry) =>
    entry.element === null ? [] : [{ collectionId: entry.collectionId, sha256: entry.element.sha256 }],
  )
  useWantThumbnails(refs, 'history')
  const { viewOf } = useThumbnails()
  // The timeline says "absent" for an entry without image: it waits for every thumbnail asked.
  if (refs.some((ref) => viewOf(ref).kind === 'pending')) {
    return (
      <SkeletonGroup label={t('history.loading')}>
        <div className="mas-explorer-skeleton mas-explorer-skeleton--md">
          {entries.map((entry) => (
            <ThumbnailSkeleton key={entry.collectionId} size="md" />
          ))}
        </div>
      </SkeletonGroup>
    )
  }
  return (
    <Timeline
      label={t('history.timeline', { name })}
      size="md"
      selectedId={picked}
      onSelect={onSelect}
      entries={entries.map((entry) => {
        const view =
          entry.element === null ? null : viewOf({ collectionId: entry.collectionId, sha256: entry.element.sha256 })
        return {
          id: entry.collectionId,
          version: entry.version,
          src: view?.kind === 'ready' ? view.src : null,
          badge: entry.badge,
        }
      })}
    />
  )
}
