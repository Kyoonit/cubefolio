// One element as a cell of the explorer: its thumbnail once the engine has it (a skeleton before),
// its badges (new, changed, removed), an explicit tile when its file is missing, and how many
// variants are folded under it. Memoised (sameItemCell): while the grid scrolls, only the cells
// that enter the page, or whose thumbnail changed, are drawn again (D-90, wave 11).
import { type ExplorerItem } from '@mas/contracts/ipc'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { Thumbnail, ThumbnailSkeleton, type ThumbnailSize } from '../../components/Thumbnail.tsx'
import { VisuallyHidden } from '../../components/VisuallyHidden.tsx'
import { badgesOf, countFormat, sameItemCell } from './explorerLogic.ts'
import { type ThumbnailView } from './useThumbnails.ts'

export interface ItemThumbnailProps {
  /** null while its page is read. */
  readonly item: ExplorerItem | null
  readonly view: ThumbnailView
  readonly size: ThumbnailSize
  readonly selected?: boolean
  /** The "+N" of a folded group (not in the list of the variants themselves). */
  readonly showVariants?: boolean
}

function ItemThumbnailCell({ item, view, size, selected = false, showVariants = true }: ItemThumbnailProps) {
  const { t, i18n } = useTranslation('explorer')
  if (item === null || view.kind === 'pending') return <ThumbnailSkeleton size={size} />
  const src = view.kind === 'ready' ? view.src : null
  const missingLabel =
    view.kind === 'missing'
      ? t('grid.fileMissing')
      : view.kind === 'unavailable' || src === null
        ? t('grid.unavailable')
        : undefined
  const others = item.groupSize - 1
  return (
    <>
      <Thumbnail
        name={item.name}
        src={src}
        size={size}
        badges={badgesOf(item)}
        sourceSize={{ width: item.width, height: item.height }}
        selected={selected}
        missingLabel={missingLabel}
      />
      {showVariants && others > 0 ? (
        <span className="mas-explorer-cell__variants" title={t('grid.variants', { count: item.groupSize })}>
          <span aria-hidden="true">{`+${countFormat(i18n.language).format(others)}`}</span>
          <VisuallyHidden>{t('grid.variants', { count: item.groupSize })}</VisuallyHidden>
        </span>
      ) : null}
    </>
  )
}

export const ItemThumbnail = memo(ItemThumbnailCell, sameItemCell)
