// The live render feed (wave U3, D-157): the latest images the game rendered, newest first, in a grid
// that wraps (never a strip that scrolls). A tile enters when a tile with a new `seq` arrives in a
// snapshot of the engine; the new tiles of one snapshot enter one after the other at the measured
// throughput, within the snapshot interval (feedLogic.ts). Opacity and transform only, through a
// CSS delay: nothing is measured, nothing is timed here. Nothing moves when the client does not
// render or when less motion is wanted; the tiles are then shown in place.
import { type StudioSnapshot } from '@mas/contracts/ipc'
import { useState, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import { Thumbnail } from '../../components/Thumbnail.tsx'
import { APP_LANGUAGE } from '../../i18n/resources.ts'
import { useAppState } from '../../state/appStateContext.ts'
import { formatList } from '../collections/format.ts'
import { EMPTY_FEED, feedMotion, feedSources, nextFeed, type FeedState } from './feedLogic.ts'
import { elementLabel } from './studioLogic.ts'

export interface RenderFeedProps {
  readonly snapshot: StudioSnapshot
  /** Less motion is wanted (setting or system). */
  readonly reduceMotion: boolean
}

interface FeedInput {
  readonly sessionId: string | null
  readonly recent: StudioSnapshot['recent']
  readonly motion: boolean
  readonly rate: number | null
}

export function RenderFeed({ snapshot, reduceMotion }: RenderFeedProps) {
  const { t } = useTranslation('studio')
  const app = useAppState()
  const motion = feedMotion(snapshot.state, reduceMotion)
  const rate = snapshot.progress?.ratePerSecond ?? null
  const { sessionId, recent } = snapshot
  // The feed is state derived from the snapshots seen (React's "previous props" pattern): it is
  // computed again during the render in which a new snapshot arrives, never by a timer.
  const [seen, setSeen] = useState<FeedInput>(() => ({ sessionId, recent, motion, rate }))
  const [feed, setFeed] = useState<FeedState>(() =>
    nextFeed(EMPTY_FEED, { sessionId, recent }, { motion, ratePerSecond: rate }),
  )
  if (seen.sessionId !== sessionId || seen.recent !== recent || seen.motion !== motion || seen.rate !== rate) {
    setSeen({ sessionId, recent, motion, rate })
    setFeed(nextFeed(feed, { sessionId, recent }, { motion, ratePerSecond: rate }))
  }

  const sources = feedSources(recent)

  return (
    <div className="mas-studio-feed">
      {sources.length === 0 ? null : (
        <p className="mas-studio-feed__source">
          <span className="mas-studio-feed__source-label">{t('feed.source')}</span>{' '}
          <span>
            {formatList(
              APP_LANGUAGE,
              sources.map((source) => t(`source.${source}`)),
            )}
          </span>
        </p>
      )}
      {feed.tiles.length === 0 ? (
        <p className="mas-page__muted">{t('recent.none')}</p>
      ) : (
        <ul className="mas-studio-feed__grid" data-motion={motion || undefined} aria-label={t('recent.title')}>
          {feed.tiles.map((tile) => (
            <li
              key={tile.id}
              className="mas-studio-feed__tile"
              data-entering={tile.enterDelayMs === null ? undefined : true}
              data-seq={tile.seq}
              style={
                tile.enterDelayMs === null
                  ? undefined
                  : ({ '--mas-feed-delay': `${String(tile.enterDelayMs)}ms` } as CSSProperties)
              }
            >
              <Thumbnail
                name={elementLabel(tile.key)}
                src={app.images.sessionImage(tile.sessionId, tile.file)}
                size="sm"
                lines={1}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
