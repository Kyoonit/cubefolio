// The grid of the explorer (F-504) and the entity gallery (F-515). Only the cells in the page are
// drawn (VirtualGrid), only their pages are read (`ensureRange`) and only their thumbnails asked
// (useWantThumbnails). The arrows move the selection, Enter opens a folded group or the sheet.
// A thumbnail whose file is missing says so and offers to verify the library.
import { type ExplorerItem, type IpcError } from '@mas/contracts/ipc'
import { ShieldCheck } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { ThumbnailSkeleton, type ThumbnailSize } from '../../components/Thumbnail.tsx'
import { VirtualGrid } from '../../components/VirtualGrid.tsx'
import { SkeletonGroup } from '../../components/Skeleton.tsx'
import { useAppState } from '../../state/appStateContext.ts'
import { selectItemAt, selectTotal, type ExplorerStoreState } from '../../state/explorerStore.ts'
import { useStore } from '../../state/useStore.ts'
import { errorProps } from '../collections/errorProps.ts'
import { Banner, Section } from '../collections/PageParts.tsx'
import { allItems, gallerySections, indexOfKey, type GallerySection } from './explorerLogic.ts'
import { ItemThumbnail } from './ItemThumbnail.tsx'
import { type ThumbnailRef } from './thumbnailQueue.ts'
import { useThumbnails, useWantThumbnails, type Thumbnails } from './useThumbnails.ts'

/** Enter on a cell: a folded group shows its variants, an element its sheet. */
export type OpenItem = (item: ExplorerItem) => void

const SKELETON_CELLS = 12

export function GridSkeleton({ size }: { readonly size: ThumbnailSize }) {
  const { t } = useTranslation('explorer')
  return (
    <SkeletonGroup label={t('grid.loading')}>
      <div className={`mas-explorer-skeleton mas-explorer-skeleton--${size}`}>
        {Array.from({ length: SKELETON_CELLS }, (_, index) => (
          <ThumbnailSkeleton key={index} size={size} />
        ))}
      </div>
    </SkeletonGroup>
  )
}

/** The thumbnails of the cells shown, and the warning of those whose file is missing. */
function useCellThumbnails(refs: readonly ThumbnailRef[], consumer: string): Thumbnails & { missing: boolean } {
  useWantThumbnails(refs, consumer)
  const thumbnails = useThumbnails()
  const missing = refs.some((ref) => thumbnails.viewOf(ref).kind === 'missing')
  return { ...thumbnails, missing }
}

/** Some images of the page are missing from the disk: the library is verified (an operation). */
export function MissingFilesBanner() {
  const { t, i18n } = useTranslation('explorer')
  const app = useAppState()
  const [state, setState] = useState<'idle' | 'starting' | 'started'>('idle')
  const [refusal, setRefusal] = useState<IpcError | null>(null)
  const verify = async () => {
    setState('starting')
    setRefusal(null)
    const outcome = await app.operations.verifyLibrary()
    setState(outcome.ok ? 'started' : 'idle')
    setRefusal(outcome.ok ? null : outcome.error)
  }
  return (
    <Banner
      tone="warning"
      heading={t('missing.heading')}
      actions={
        <Button
          variant="secondary"
          size="sm"
          icon={ShieldCheck}
          loading={state === 'starting'}
          disabled={state === 'started'}
          onClick={() => void verify()}
        >
          {t('missing.verify')}
        </Button>
      }
    >
      <p>{t('missing.body')}</p>
      {state === 'started' ? <p role="status">{t('missing.started')}</p> : null}
      {refusal === null ? null : (
        <ErrorState size="inline" title={t('missing.refused')} {...errorProps(i18n, refusal)} />
      )}
    </Banner>
  )
}

/** The thumbnails of the cells in the page. */
function visibleRefs(state: ExplorerStoreState, start: number, end: number): ThumbnailRef[] {
  const collectionId = state.query.collectionId
  if (collectionId === null) return []
  const refs: ThumbnailRef[] = []
  const last = Math.min(end, selectTotal(state))
  for (let index = Math.max(0, start); index < last; index += 1) {
    const item = selectItemAt(state, index)
    if (item !== null) refs.push({ collectionId, sha256: item.sha256 })
  }
  return refs
}

/**
 * A thumbnail answered `stale` (no element has that image any more): the index changed and the
 * window does not know it yet; the grid reads it again, once per revision.
 */
function useStaleRefresh(refs: readonly ThumbnailRef[], thumbnails: Thumbnails, revision: number | null): void {
  const app = useAppState()
  const refreshedFor = useRef<number | null>(null)
  const stale = refs.some((ref) => thumbnails.queue.stateOf(ref) === 'stale')
  useEffect(() => {
    if (!stale || revision === null || refreshedFor.current === revision) return
    refreshedFor.current = revision
    void app.explorer.refresh()
  }, [app, stale, revision])
}

export function ExplorerGrid({
  size,
  label,
  onOpenItem,
}: {
  readonly size: ThumbnailSize
  readonly label: string
  readonly onOpenItem: OpenItem
}) {
  const app = useAppState()
  const state = useStore(app.explorer, (current) => current)
  const [range, setRange] = useState<readonly [number, number]>([0, 0])
  // The keyboard reached a cell whose page is not read yet: it is selected once read.
  const [pending, setPending] = useState<{ readonly index: number; readonly fromKey: string | null } | null>(null)
  const total = selectTotal(state)
  const collectionId = state.query.collectionId ?? ''
  const refs = visibleRefs(state, range[0], range[1])
  const thumbnails = useCellThumbnails(refs, 'grid')
  useStaleRefresh(refs, thumbnails, state.results.data?.revision ?? null)

  const selectedKey = state.selectedKey
  const pendingLive = pending !== null && pending.fromKey === selectedKey ? pending : null
  const activeIndex = pendingLive?.index ?? indexOfKey(state, selectedKey)

  useEffect(() => {
    if (pendingLive === null) return
    const item = selectItemAt(state, pendingLive.index)
    if (item !== null) void app.explorer.select(item.key)
  }, [app, pendingLive, state])

  const choose = (index: number) => {
    const item = selectItemAt(state, index)
    if (item !== null) {
      void app.explorer.select(item.key)
      return
    }
    setPending({ index, fromKey: selectedKey })
    void app.explorer.ensureRange(index, index + 1)
  }

  return (
    <>
      {thumbnails.missing ? <MissingFilesBanner /> : null}
      <VirtualGrid
        className="mas-explorer-grid"
        count={total}
        cellSize={size}
        label={label}
        busy={state.results.status === 'loading'}
        itemKey={(index) => selectItemAt(state, index)?.key ?? `pending-${String(index)}`}
        onRangeChange={(start, end) => {
          setRange([start, end])
          void app.explorer.ensureRange(start, end)
        }}
        activeIndex={activeIndex}
        onActiveChange={choose}
        onOpen={(index) => {
          const item = selectItemAt(state, index)
          if (item !== null) onOpenItem(item)
        }}
        renderItem={(index) => {
          const item = selectItemAt(state, index)
          return (
            <ItemThumbnail
              item={item}
              size={size}
              selected={index === activeIndex}
              view={item === null ? { kind: 'pending' } : thumbnails.viewOf({ collectionId, sha256: item.sha256 })}
            />
          )
        }}
      />
    </>
  )
}

function GallerySectionGrid({
  section,
  collectionId,
  size,
  selectedKey,
  onOpenItem,
}: {
  readonly section: GallerySection
  readonly collectionId: string
  readonly size: ThumbnailSize
  readonly selectedKey: string | null
  readonly onOpenItem: OpenItem
}) {
  const { t } = useTranslation('explorer')
  const app = useAppState()
  const [range, setRange] = useState<readonly [number, number]>([0, 0])
  const { items, group } = section
  const refs = items.slice(range[0], range[1]).map((item) => ({ collectionId, sha256: item.sha256 }))
  const thumbnails = useCellThumbnails(refs, `gallery-${group}`)
  const active = items.findIndex((item) => item.key === selectedKey)
  const name = t(`values.entityGroups.${group}`)
  return (
    <Section heading={name} sub={t('gallery.count', { count: items.length })}>
      {thumbnails.missing ? <MissingFilesBanner /> : null}
      <VirtualGrid
        className="mas-explorer-grid"
        count={items.length}
        cellSize={size}
        label={t('gallery.groupLabel', { group: name })}
        itemKey={(index) => items[index]?.key ?? index}
        onRangeChange={(start, end) => setRange([start, end])}
        activeIndex={active < 0 ? null : active}
        onActiveChange={(index) => {
          const item = items[index]
          if (item !== undefined) void app.explorer.select(item.key)
        }}
        onOpen={(index) => {
          const item = items[index]
          if (item !== undefined) onOpenItem(item)
        }}
        renderItem={(index) => {
          const item = items[index] ?? null
          return (
            <ItemThumbnail
              item={item}
              size={size}
              selected={index === active}
              view={item === null ? { kind: 'pending' } : thumbnails.viewOf({ collectionId, sha256: item.sha256 })}
            />
          )
        }}
      />
    </Section>
  )
}

/** The entities by group, variants folded: every entity is read (few hundreds at most). */
export function EntityGallery({ size, onOpenItem }: { readonly size: ThumbnailSize; readonly onOpenItem: OpenItem }) {
  const app = useAppState()
  const state = useStore(app.explorer, (current) => current)
  const total = selectTotal(state)
  const ready = state.results.status === 'ready'
  const revision = state.results.data?.revision ?? null
  useEffect(() => {
    if (ready && total > 0) void app.explorer.ensureRange(0, total)
  }, [app, ready, total, revision])
  const items = allItems(state, total)
  if (items === null) return <GridSkeleton size={size} />
  const collectionId = state.query.collectionId ?? ''
  return (
    <div className="mas-explorer-gallery">
      {gallerySections(items).map((section) => (
        <GallerySectionGrid
          key={section.group}
          section={section}
          collectionId={collectionId}
          size={size}
          selectedKey={state.selectedKey}
          onOpenItem={onOpenItem}
        />
      ))}
    </div>
  )
}
