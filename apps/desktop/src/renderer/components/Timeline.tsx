// An element through the versions (docs/UI_DESIGN.md, section 6, Explorer, history): one thumbnail
// per version, oldest first, and an explicit "absent" cell for a version without the element. The
// entries wrap onto more lines: the timeline never scrolls sideways. With `onSelect`, each entry is
// a button and the chosen one is pressed (to compare it with the current one, for example); an
// absent entry has nothing to show, so it stays a plain cell (docs/UI_DESIGN.md, section 5, rule 4).
import { useTranslation } from 'react-i18next'
import { classNames } from './classNames.ts'
import { Thumbnail, type ThumbnailBadge, type ThumbnailSize } from './Thumbnail.tsx'

export interface TimelineEntry {
  readonly id: string
  /** The version, as shown ("26.1"). */
  readonly version: string
  /** The image in that version; null when the element is absent from it. */
  readonly src: string | null
  readonly badge?: ThumbnailBadge | undefined
}

export interface TimelineProps {
  /** Names the list ("History of Oak planks"). */
  readonly label: string
  readonly entries: readonly TimelineEntry[]
  readonly size?: ThumbnailSize
  readonly selectedId?: string | null
  readonly onSelect?: (id: string) => void
}

export function Timeline({ label, entries, size = 'sm', selectedId = null, onSelect }: TimelineProps) {
  const { t } = useTranslation('components')
  return (
    <ol className={classNames('mas-timeline', `mas-timeline--${size}`)} aria-label={label}>
      {entries.map((entry) => {
        const absent = entry.src === null
        const selected = entry.id === selectedId
        const thumbnail = (
          <Thumbnail
            name={entry.version}
            src={entry.src}
            size={size}
            lines={1}
            selected={selected}
            badges={entry.badge === undefined ? [] : [entry.badge]}
            missingLabel={t('timeline.absent')}
          />
        )
        return (
          <li key={entry.id} className="mas-timeline__entry" data-absent={absent || undefined}>
            {onSelect === undefined || absent ? (
              thumbnail
            ) : (
              <button
                type="button"
                className="mas-timeline__button"
                aria-pressed={selected}
                aria-label={entry.version}
                onClick={() => onSelect(entry.id)}
              >
                {thumbnail}
              </button>
            )}
          </li>
        )
      })}
    </ol>
  )
}
