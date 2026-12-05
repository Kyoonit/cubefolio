// The Explorer (F-504, F-505, F-515): the elements of one collection as a grid of thumbnails, with
// an instant search, filters combined as chips, a sort and three sizes; the variants folded under
// their element; the entity gallery; the sheet of the selected element in the inspector. Every
// state is said: no collection, never generated, empty, nothing found, an error, an operation
// running (the explorer stays usable; the new images appear once integrated).
import { ArrowDown, Download, PawPrint, Plus, RotateCcw, Search, X } from 'lucide-react'
import { type ReactNode, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { breakable } from '../../components/BreakableText.tsx'
import { Button } from '../../components/Button.tsx'
import { EmptyState } from '../../components/EmptyState.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { ProgressBar } from '../../components/ProgressBar.tsx'
import { ScreenHeader } from '../../components/ScreenHeader.tsx'
import { Select } from '../../components/Select.tsx'
import { Skeleton, SkeletonGroup } from '../../components/Skeleton.tsx'
import { StatusBadge } from '../../components/StatusBadge.tsx'
import { type ThumbnailSize } from '../../components/Thumbnail.tsx'
import { useInspectorBeside } from '../../layout/inspectorPlacement.ts'
import { useNavigation, type RouteOf } from '../../navigation/navigation.ts'
import { ScreenInspector } from '../../shell/ScreenInspector.tsx'
import { useAppState } from '../../state/appStateContext.ts'
import { selectNotGenerated, selectTotal } from '../../state/explorerStore.ts'
import { selectRunningOf } from '../../state/operationsStore.ts'
import { useStore } from '../../state/useStore.ts'
import { scrollBehavior } from '../../styles/motion.ts'
import { errorProps } from '../collections/errorProps.ts'
import { formatNumber } from '../collections/format.ts'
import { Banner } from '../collections/PageParts.tsx'
import { ExportPanel, type ExportScopeChoice } from '../exports/ExportPanel.tsx'
import { ExplorerInspector } from './AssetSheet.tsx'
import { ExplorerBar, FilterBar, FiltersPanel, ViewControls } from './ExplorerControls.tsx'
import { EntityGallery, ExplorerGrid, GridSkeleton, type OpenItem } from './ExplorerGrid.tsx'
import {
  filtersLeavingGallery,
  preferenceOfSize,
  presetPatch,
  resolveCollectionId,
  runningWork,
  sheetShownAfter,
  thumbSizeOf,
} from './explorerLogic.ts'
import { SelectionBar } from './SelectionBar.tsx'
import '../collections/screens.css'
import './explorer.css'

export type ExplorerScreenProps = Omit<RouteOf<'explorer'>, 'screen'>

/** Brings the sheet into view: in the page above the grid, or in the inspector beside it. */
function scrollToSheet(): void {
  const sheet =
    document.querySelector('.mas-explorer-inline') ?? document.querySelector('.mas-frame__inspector .mas-inspector')
  sheet?.scrollIntoView({ block: 'start', behavior: scrollBehavior() })
}

/** Brings the selected element of the grid back into view, and gives it the keyboard. */
function scrollToCell(): void {
  const cell = document.querySelector<HTMLElement>('.mas-explorer-grid [aria-selected="true"]')
  if (cell === null) return
  cell.focus({ preventScroll: true })
  cell.scrollIntoView({ block: 'center', behavior: scrollBehavior() })
}

export function ExplorerScreen({ collectionId: routeId, preset }: ExplorerScreenProps) {
  const { t, i18n } = useTranslation('explorer')
  const language = i18n.language
  const app = useAppState()
  const navigation = useNavigation()
  const gallery = preset?.entities === true
  const list = useStore(app.collections, (state) => state.list)
  const rows = useStore(app.collections, (state) => state.rows)
  const explored = useStore(app.explorer, (state) => state.query.collectionId)
  const listRead = list.data !== null
  const collectionId = routeId ?? (listRead ? resolveCollectionId(rows, null, explored) : null)
  const [initialText] = useState(() => preset?.text ?? app.explorer.getState().query.text)

  useEffect(() => {
    if (app.collections.getState().list.status === 'idle') void app.collections.loadList()
    if (app.operations.getState().listStatus === 'idle') void app.operations.load()
  }, [app])

  // The route's collection and preset are applied once, when the collection is known.
  const applied = useRef<string | null>(null)
  useEffect(() => {
    if (collectionId === null || applied.current === collectionId) return
    applied.current = collectionId
    void app.explorer.setQuery(presetPatch(collectionId, preset, app.explorer.getState().query))
    if (preset?.key !== undefined) void app.explorer.select(preset.key)
  }, [app, collectionId, preset])

  const header = (
    <ScreenHeader
      title={gallery ? t('gallery.title') : t('common:sections.explorer')}
      description={gallery ? t('gallery.description') : t('description')}
    />
  )

  if (collectionId === null) {
    let body
    if (list.status === 'error' && list.error !== null) {
      body = (
        <ErrorState
          title={t('states.listFailed')}
          {...errorProps(i18n, list.error)}
          action={
            <Button variant="secondary" onClick={() => void app.collections.loadList()}>
              {t('common:actions.retry')}
            </Button>
          }
        />
      )
    } else if (!listRead) {
      body = (
        <SkeletonGroup label={t('grid.loading')}>
          <Skeleton variant="block" />
        </SkeletonGroup>
      )
    } else {
      body = (
        <EmptyState
          title={t('states.noCollection.title')}
          description={t('states.noCollection.body')}
          action={
            <Button variant="primary" icon={Plus} onClick={() => navigation.navigate({ screen: 'collection-new' })}>
              {t('states.noCollection.action')}
            </Button>
          }
        />
      )
    }
    return (
      <div className="mas-page mas-explorer">
        {header}
        {body}
      </div>
    )
  }

  return (
    <ExplorerBody
      key={collectionId}
      collectionId={collectionId}
      gallery={gallery}
      header={header}
      initialText={initialText}
      language={language}
      openOnStart={preset?.key !== undefined}
    />
  )
}

function ExplorerBody({
  collectionId,
  gallery,
  header,
  initialText,
  language,
  openOnStart,
}: {
  readonly collectionId: string
  readonly gallery: boolean
  readonly header: ReactNode
  readonly initialText: string
  readonly language: string
  /** The route names an element: its sheet is shown even under the content. */
  readonly openOnStart: boolean
}) {
  const { t, i18n } = useTranslation('explorer')
  const app = useAppState()
  const navigation = useNavigation()
  const rows = useStore(app.collections, (state) => state.rows)
  const query = useStore(app.explorer, (state) => state.query)
  const results = useStore(app.explorer, (state) => state.results)
  const total = useStore(app.explorer, selectTotal)
  const notGenerated = useStore(app.explorer, selectNotGenerated)
  const selectedKey = useStore(app.explorer, (state) => state.selectedKey)
  const running = useStore(app.operations, (state) => selectRunningOf(state, collectionId))
  const preference = useStore(app.settings, (state) => state.view.data?.settings.desktop?.explorerThumbSize)
  const [chosenSize, setChosenSize] = useState<ThumbnailSize | null>(null)
  const [exporting, setExporting] = useState(false)
  // The size of the collection's images, so that the export proposes a profile that does not
  // enlarge them: from the detail of the collection, read while the export panel is open.
  const sourceSize = useStore(
    app.collections,
    (state) => state.details[collectionId]?.data?.show.collection.profile.render.size ?? null,
  )
  useEffect(() => {
    if (!exporting) return undefined
    void app.collections.loadDetail(collectionId)
    return () => app.collections.forgetDetail(collectionId)
  }, [app, collectionId, exporting])
  const toggleExport = () => setExporting(!exporting)
  const size = chosenSize ?? thumbSizeOf(preference)
  const row = rows.find((candidate) => candidate.id === collectionId) ?? null
  const summary = results.data !== null && results.data.collectionId === collectionId ? results.data : null
  const queryApplied = query.collectionId === collectionId

  const changeSize = (next: ThumbnailSize) => {
    setChosenSize(next)
    void app.settings.updateDesktop({ explorerThumbSize: preferenceOfSize(next) })
  }

  // Under the content (narrow workspace, large text), the inspector would come after the whole
  // grid, tens of thousands of pixels down: a compact bar pinned under the context bar says the
  // selection (SelectionBar, D-140), and the sheet is shown in the page, just above the grid, once
  // an element is opened (double click, Enter, "Go to the sheet"); a click only selects. Closing
  // it, or "Back to the element", brings the element of the grid back into view.
  const beside = useInspectorBeside()
  const [sheetShown, changeSheetShown] = useReducer(sheetShownAfter, openOnStart)
  const [scrollRequest, setScrollRequest] = useState<{ readonly to: 'sheet' | 'cell'; readonly id: number } | null>(
    null,
  )
  const requestScroll = (to: 'sheet' | 'cell') => setScrollRequest((current) => ({ to, id: (current?.id ?? 0) + 1 }))
  // After the render that shows or hides the sheet, so that the page has its new height.
  useLayoutEffect(() => {
    if (scrollRequest === null) return
    if (scrollRequest.to === 'sheet') scrollToSheet()
    else scrollToCell()
  }, [scrollRequest])
  const previousKey = useRef(selectedKey)
  useEffect(() => {
    changeSheetShown({ kind: 'selection', previous: previousKey.current, next: selectedKey })
    previousKey.current = selectedKey
  }, [selectedKey])
  const showSheet = () => {
    changeSheetShown({ kind: 'open' })
    requestScroll('sheet')
  }
  const backToGrid = (close: boolean) => {
    changeSheetShown({ kind: 'back', close })
    requestScroll('cell')
  }

  const showGroup = (group: string) => void app.explorer.setQuery({ groupOf: group })
  const openItem: OpenItem = (item) => {
    if (item.groupSize > 1 && query.group && query.groupOf === null) {
      showGroup(item.group)
      return
    }
    void app.explorer.select(item.key)
    showSheet()
  }

  const collectionOptions = rows.map((candidate) => ({
    value: candidate.id,
    label: t('toolbar.collectionOption', {
      name: candidate.collection.name,
      version: candidate.collection.minecraftVersion ?? t('toolbar.noVersion'),
    }),
  }))
  if (!collectionOptions.some((option) => option.value === collectionId)) {
    collectionOptions.unshift({ value: collectionId, label: collectionId })
  }

  const work = running === null ? null : runningWork(running)
  const progress = running?.progress ?? null
  const hasText = query.text.trim() !== ''
  const filtersSet = Object.keys(gallery ? filtersLeavingGallery(query.filters) : query.filters).length > 0

  let content
  if (!queryApplied || (summary === null && results.status !== 'error')) {
    content = <GridSkeleton size={size} />
  } else if (summary === null && results.error !== null) {
    content = (
      <ErrorState
        title={t('states.searchFailed')}
        {...errorProps(i18n, results.error)}
        action={
          <Button variant="secondary" icon={RotateCcw} onClick={() => void app.explorer.refresh()}>
            {t('common:actions.retry')}
          </Button>
        }
      />
    )
  } else if (notGenerated) {
    content = (
      <EmptyState
        title={t('states.notGenerated.title')}
        description={t('states.notGenerated.body')}
        action={
          <Button variant="primary" onClick={() => navigation.navigate({ screen: 'collection', id: collectionId })}>
            {t('states.openCollection')}
          </Button>
        }
      />
    )
  } else if (summary !== null && summary.facets.total === 0) {
    content = (
      <EmptyState
        title={t('states.empty.title')}
        description={t('states.empty.body')}
        action={
          <Button variant="primary" onClick={() => navigation.navigate({ screen: 'collection', id: collectionId })}>
            {t('states.openCollection')}
          </Button>
        }
      />
    )
  } else if (total === 0 && results.status === 'ready') {
    content = (
      <EmptyState
        icon={Search}
        title={gallery ? t('states.noEntity.title') : t('states.noResult.title')}
        description={hasText ? t('states.noResult.withText', { text: query.text }) : t('states.noResult.body')}
        action={
          <div className="mas-page__actions">
            {hasText ? (
              <Button variant="secondary" icon={X} onClick={() => void app.explorer.setQuery({ text: '' })}>
                {t('states.noResult.clearText')}
              </Button>
            ) : null}
            {filtersSet ? (
              <Button
                variant="secondary"
                icon={X}
                onClick={() => void app.explorer.setQuery({ filters: gallery ? { types: ['entity'] } : {} })}
              >
                {t('states.noResult.clearFilters')}
              </Button>
            ) : null}
          </div>
        }
      />
    )
  } else if (gallery) {
    content = <EntityGallery size={size} onOpenItem={openItem} />
  } else {
    content = (
      <ExplorerGrid
        size={size}
        label={t('grid.label', { name: row?.collection.name ?? collectionId })}
        onOpenItem={openItem}
      />
    )
  }

  const showControls = queryApplied && summary !== null && !notGenerated && summary.facets.total > 0
  // The selected element, then every element of the search (the engine turns it into keys).
  const exportScopes: ExportScopeChoice[] = [
    ...(selectedKey === null
      ? []
      : [
          {
            id: 'selected',
            label: t('exports:panel.scope.selected'),
            scope: { kind: 'keys' as const, keys: [selectedKey] },
          },
        ]),
    {
      id: 'results',
      label:
        query.group && query.groupOf === null
          ? t('exports:panel.scope.resultsAll')
          : t('exports:panel.scope.results', { count: total }),
      scope: { kind: 'explorer', text: query.text, language: query.language, filters: query.filters },
    },
  ]

  return (
    <>
      <div className="mas-page mas-explorer">
        {header}
        <ExplorerBar
          initialText={initialText}
          collection={
            <>
              <Select
                label={t('toolbar.collection')}
                value={collectionId}
                options={collectionOptions}
                onChange={(id) =>
                  navigation.navigate({
                    screen: 'explorer',
                    collectionId: id,
                    ...(gallery ? { preset: { entities: true } } : {}),
                  })
                }
              />
              {row?.facts?.status === 'frozen' ? (
                <StatusBadge status="frozen">{t('toolbar.frozen')}</StatusBadge>
              ) : null}
            </>
          }
          mode={
            gallery ? (
              <Button
                variant="secondary"
                onClick={() =>
                  navigation.navigate({
                    screen: 'explorer',
                    collectionId,
                    preset: { filters: filtersLeavingGallery(query.filters) },
                  })
                }
              >
                {t('gallery.leave')}
              </Button>
            ) : (
              <Button
                variant="secondary"
                icon={PawPrint}
                onClick={() => navigation.navigate({ screen: 'explorer', collectionId, preset: { entities: true } })}
              >
                {t('gallery.open')}
              </Button>
            )
          }
        />

        {work === null || running === null ? null : (
          <Banner tone="info" heading={t(`running.${work}.heading`)}>
            <p>{t(`running.${work}.body`)}</p>
            <ProgressBar
              compact
              label={t(`collections:operationKind.${running.kind}`)}
              value={progress === null || progress.total === null ? null : progress.done}
              {...(progress === null
                ? {}
                : progress.total === null
                  ? { valueText: formatNumber(language, progress.done) }
                  : {
                      max: progress.total,
                      valueText: t('running.count', {
                        done: formatNumber(language, progress.done),
                        total: formatNumber(language, progress.total),
                      }),
                    })}
            />
          </Banner>
        )}

        {showControls && summary !== null ? (
          <>
            <FiltersPanel
              facets={summary.facets}
              filters={query.filters}
              gallery={gallery}
              sources={summary.sources}
              mods={summary.mods}
            />
            <FilterBar gallery={gallery} />
            <ViewControls size={size} onSize={changeSize} gallery={gallery} />
            {query.groupOf === null ? null : (
              <Banner
                tone="info"
                heading={t('group.heading')}
                actions={
                  <Button variant="secondary" size="sm" onClick={() => void app.explorer.setQuery({ groupOf: null })}>
                    {t('group.leave')}
                  </Button>
                }
              >
                <p className="mas-page__mono">{breakable(query.groupOf)}</p>
              </Banner>
            )}
            {results.status === 'error' && results.error !== null ? (
              <ErrorState
                size="inline"
                title={t('states.searchFailed')}
                {...errorProps(i18n, results.error)}
                action={
                  <Button variant="secondary" size="sm" icon={RotateCcw} onClick={() => void app.explorer.refresh()}>
                    {t('common:actions.retry')}
                  </Button>
                }
              />
            ) : null}
            <div className="mas-explorer-status">
              <p className="mas-page__muted" role="status">
                {t(query.group && query.groupOf === null ? 'results.countGrouped' : 'results.count', {
                  count: total,
                })}
              </p>
              <div className="mas-page__actions">
                <Button variant="secondary" size="sm" icon={Download} onClick={toggleExport}>
                  {t('exports:action')}
                </Button>
              </div>
            </div>
            {exporting ? (
              <ExportPanel
                collectionId={collectionId}
                collectionName={row?.collection.name ?? collectionId}
                scopes={exportScopes}
                sourceSize={sourceSize}
                onClose={() => setExporting(false)}
              />
            ) : null}
          </>
        ) : null}

        {showControls && !beside && selectedKey !== null ? (
          <SelectionBar collectionId={collectionId} onShowSheet={showSheet} />
        ) : null}

        {showControls && !beside && selectedKey !== null && sheetShown ? (
          <div className="mas-explorer-inline">
            <div className="mas-page__actions">
              <Button variant="quiet" size="sm" icon={ArrowDown} onClick={() => backToGrid(false)}>
                {t('results.toGrid')}
              </Button>
            </div>
            <ExplorerInspector onShowGroup={showGroup} onClose={() => backToGrid(true)} />
          </div>
        ) : null}

        {content}
      </div>
      {showControls && beside ? (
        <ScreenInspector>
          <ExplorerInspector onShowGroup={showGroup} />
        </ScreenInspector>
      ) : null}
    </>
  )
}
