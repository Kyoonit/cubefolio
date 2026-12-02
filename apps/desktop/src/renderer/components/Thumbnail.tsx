// One cell of an image grid (the explorer, the studio's latest renders, a timeline): the thumbnail
// on the transparency checkerboard, its name on one or two lines, and its state badges (new,
// changed, removed: colour and icon together, the label written from the medium size, kept for
// assistive technologies at the small one). A small image enlarged into its box is drawn pixelated.
// An image that does not exist, or cannot be loaded, is said so in the cell: never an empty box.
// Spans only, so a cell can sit inside a button. Fixed size: the grid relies on it.
import { ImageOff, Minus, PenLine, Plus, type LucideIcon } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isEnlarged } from './CheckerImage.tsx'
import { classNames } from './classNames.ts'
import { Icon } from './Icon.tsx'
import { VisuallyHidden } from './VisuallyHidden.tsx'

export type ThumbnailSize = 'sm' | 'md' | 'lg'

/** Side of the image box of each size, in CSS pixels (thumbnails are computed at 128 px). */
export const THUMBNAIL_PIXELS: Readonly<Record<ThumbnailSize, number>> = { sm: 64, md: 96, lg: 128 }

export const THUMBNAIL_SIZES: readonly ThumbnailSize[] = ['sm', 'md', 'lg']

export type ThumbnailBadge = 'new' | 'changed' | 'removed'

const BADGE_ICON: Readonly<Record<ThumbnailBadge, LucideIcon>> = { new: Plus, changed: PenLine, removed: Minus }

export interface ThumbnailProps {
  /** The element's name: shown under the image and used as its text alternative. */
  readonly name: string
  /** The image; null when there is none (removed element, failed render, absent version). */
  readonly src: string | null
  readonly size?: ThumbnailSize
  readonly badges?: readonly ThumbnailBadge[]
  /** Size of the source image when already known, else read on load. */
  readonly sourceSize?: { readonly width: number; readonly height: number } | undefined
  readonly selected?: boolean
  /** Lines given to the name before it is cut with an ellipsis (the full name stays as a tooltip). */
  readonly lines?: 1 | 2
  /** What the cell says when `src` is null; "No image" by default. */
  readonly missingLabel?: string | undefined
  readonly className?: string
}

export function Thumbnail({
  name,
  src,
  size = 'md',
  badges = [],
  sourceSize,
  selected = false,
  lines = 2,
  missingLabel,
  className,
}: ThumbnailProps) {
  const { t } = useTranslation('components')
  const [loaded, setLoaded] = useState<{ src: string; width: number; height: number } | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const broken = src !== null && failed === src
  const known = sourceSize ?? (loaded !== null && loaded.src === src ? loaded : null)
  const missingText = src === null ? (missingLabel ?? t('thumbnail.missing')) : t('thumbnail.unavailable')
  return (
    <span
      className={classNames('mas-thumb', `mas-thumb--${size}`, className)}
      data-selected={selected || undefined}
      data-lines={lines}
      title={name}
    >
      <span className="mas-thumb__frame mas-checkerboard">
        {src === null || broken ? (
          <span className="mas-thumb__missing" data-reason={src === null ? 'missing' : 'unavailable'}>
            <Icon icon={ImageOff} size={size === 'sm' ? 'md' : 'lg'} />
            {size === 'sm' ? (
              <VisuallyHidden>{missingText}</VisuallyHidden>
            ) : (
              <span className="mas-thumb__missing-text">{missingText}</span>
            )}
          </span>
        ) : (
          <img
            className="mas-thumb__image"
            src={src}
            alt={name}
            draggable={false}
            loading="lazy"
            decoding="async"
            data-enlarged={isEnlarged(known, THUMBNAIL_PIXELS[size]) || undefined}
            onLoad={(event) => {
              const image = event.currentTarget
              setLoaded({ src, width: image.naturalWidth, height: image.naturalHeight })
            }}
            onError={() => setFailed(src)}
          />
        )}
        {badges.length === 0 ? null : (
          <span className="mas-thumb__badges">
            {badges.map((badge) => (
              <span
                key={badge}
                className={classNames('mas-badge', `mas-badge--${badge}`, size === 'sm' && 'mas-thumb__badge--icon')}
                title={size === 'sm' ? t(`thumbnail.${badge}`) : undefined}
              >
                <Icon icon={BADGE_ICON[badge]} size="sm" />
                {size === 'sm' ? (
                  <VisuallyHidden>{t(`thumbnail.${badge}`)}</VisuallyHidden>
                ) : (
                  <span className="mas-badge__label">{t(`thumbnail.${badge}`)}</span>
                )}
              </span>
            ))}
          </span>
        )}
      </span>
      <span className="mas-thumb__name">{name}</span>
    </span>
  )
}

/** The cell while its element is being fetched: the same size, shapes only, "Loading" said once. */
export function ThumbnailSkeleton({ size = 'md' }: { readonly size?: ThumbnailSize }) {
  const { t } = useTranslation('components')
  return (
    <span className={classNames('mas-thumb', `mas-thumb--${size}`, 'mas-thumb--loading')} aria-busy="true">
      <span className="mas-thumb__frame mas-skeleton" aria-hidden="true" />
      <span className="mas-thumb__name-skeleton mas-skeleton" aria-hidden="true" />
      <VisuallyHidden>{t('thumbnail.loading')}</VisuallyHidden>
    </span>
  )
}
