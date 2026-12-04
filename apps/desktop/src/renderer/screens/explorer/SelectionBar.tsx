// Under 64 em the inspector would come after the whole grid: the selected element is then said by a
// compact bar pinned under the context bar (D-140): its thumbnail, its name and the way to its sheet,
// which follows in the page above the grid. Shown at once on a new selection, from what the grid
// knows of the element (selectedItemOf); the bar's height is given to the page
// (--mas-explorer-pinbar-height) so that the keyboard and the jumps to the sheet stop clear of it.
import { FileText } from 'lucide-react'
import { useLayoutEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button.tsx'
import { CheckerImage } from '../../components/CheckerImage.tsx'
import { useAppState } from '../../state/appStateContext.ts'
import { useStore } from '../../state/useStore.ts'
import { selectedItemOf } from './explorerLogic.ts'
import { useThumbnails, useWantThumbnails } from './useThumbnails.ts'

/** Side of the thumbnail of the bar, in CSS pixels. */
const BAR_IMAGE = 40

export function SelectionBar({
  collectionId,
  onShowSheet,
}: {
  readonly collectionId: string
  readonly onShowSheet: () => void
}) {
  const { t } = useTranslation('explorer')
  const app = useAppState()
  const item = useStore(app.explorer, selectedItemOf)
  const card = useStore(app.explorer, (state) =>
    state.asset.data !== null && state.asset.data.record.key === state.selectedKey ? state.asset.data : null,
  )
  const ref = item === null ? null : { collectionId, sha256: item.sha256 }
  useWantThumbnails(ref === null ? [] : [ref], 'selection-bar')
  const { viewOf } = useThumbnails()
  const view = ref === null ? null : viewOf(ref)
  const src = view?.kind === 'ready' ? view.src : null
  const name = item?.name ?? card?.name ?? t('sheet.loading')

  const bar = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const element = bar.current
    const page = element?.closest<HTMLElement>('.mas-explorer') ?? null
    if (element === null || page === null) return undefined
    const publish = (): void =>
      page.style.setProperty('--mas-explorer-pinbar-height', `${element.getBoundingClientRect().height}px`)
    publish()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(publish)
    observer?.observe(element)
    return () => {
      observer?.disconnect()
      page.style.removeProperty('--mas-explorer-pinbar-height')
    }
  }, [])

  return (
    <div className="mas-explorer-pinbar" ref={bar} role="group" aria-label={t('selection.label')}>
      <span className="mas-explorer-pinbar__image mas-checkerboard">
        {src === null ? null : (
          <CheckerImage
            src={src}
            alt=""
            size={BAR_IMAGE}
            {...(item === null ? {} : { sourceSize: { width: item.width, height: item.height } })}
          />
        )}
      </span>
      <p className="mas-explorer-pinbar__name">{name}</p>
      <Button variant="secondary" size="sm" icon={FileText} onClick={onShowSheet}>
        {t('results.toSheet')}
      </Button>
    </div>
  )
}
