// Demonstration page of the visual system (development only, wave 07, section 6.4): every component
// in every state, dark and light, 100 % and 150 % text, inside a specimen box of
// a chosen width (280 to 900 px), and the whole window frame. Synthetic data only.
//
// Options come from the address so that a browser test can set them: ?theme=dark|light|system
// &text=100|150 &w=280…900 (specimen width, none = full) &view=components|frame
// &inspector=0|1 (frame view).
import {
  BUILT_IN_EXPORT_PROFILES,
  ExportPlanSchema,
  ExportProfileSchema,
  type ExportPlan,
  type ExportSize,
  type KeptOutput,
} from '@mas/contracts'
import {
  Copy,
  FolderOpen,
  Keyboard,
  LayoutGrid,
  List,
  Play,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Wand2,
} from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PRODUCT } from '../../shared/product.ts'
import { Button, IconButton } from '../components/Button.tsx'
import { CheckerImage } from '../components/CheckerImage.tsx'
import { Checkbox } from '../components/Checkbox.tsx'
import { ConfirmDialog } from '../components/ConfirmDialog.tsx'
import { DataList, type DataColumn } from '../components/DataList.tsx'
import { EmptyState } from '../components/EmptyState.tsx'
import { ErrorState } from '../components/ErrorState.tsx'
import { Notification, NotificationStack } from '../components/Notification.tsx'
import { ProgressBar } from '../components/ProgressBar.tsx'
import { PropertyList } from '../components/PropertyList.tsx'
import { ScreenHeader } from '../components/ScreenHeader.tsx'
import { Select } from '../components/Select.tsx'
import { Skeleton, SkeletonGroup } from '../components/Skeleton.tsx'
import { StatusBadge, type StatusKind } from '../components/StatusBadge.tsx'
import { Switch } from '../components/Switch.tsx'
import { TextField } from '../components/TextField.tsx'
import { WizardSteps } from '../components/WizardSteps.tsx'
import { FilterChips, type FilterChip } from '../components/FilterChips.tsx'
import { ImageComparator, type ComparedImage } from '../components/ImageComparator.tsx'
import { ImageViewer } from '../components/ImageViewer.tsx'
import { Pagination } from '../components/Pagination.tsx'
import { SegmentedControl } from '../components/SegmentedControl.tsx'
import { useShortcuts } from '../components/shortcuts.ts'
import { ShortcutsHelp, ShortcutsList, type ShortcutGroup } from '../components/ShortcutsHelp.tsx'
import {
  Thumbnail,
  THUMBNAIL_PIXELS,
  THUMBNAIL_SIZES,
  ThumbnailSkeleton,
  type ThumbnailBadge,
  type ThumbnailSize,
} from '../components/Thumbnail.tsx'
import { Timeline, type TimelineEntry } from '../components/Timeline.tsx'
import { VirtualGrid } from '../components/VirtualGrid.tsx'
import { ActivityBand, type ActivityItem } from '../layout/ActivityBand.tsx'
import { ContextBar, ContextItem } from '../layout/ContextBar.tsx'
import { Frame } from '../layout/Frame.tsx'
import { Inspector, InspectorSection } from '../layout/Inspector.tsx'
import { Rail } from '../layout/Rail.tsx'
import { type SectionId } from '../layout/sections.ts'
import { TitleBar } from '../layout/TitleBar.tsx'
import { applyTheme } from '../styles/theme.ts'
import { EnvironmentSpecimen } from './EnvironmentSpecimen.tsx'
import { ModsSpecimen } from './ModsSpecimen.tsx'
import {
  comparisonImages,
  dataUrlBytes,
  dataUrlSha256,
  pixelShape,
  ringShape,
  shapeVariants,
  smoothShape,
} from './syntheticImages.ts'
import { ChoiceGroup } from '../screens/collections/ChoiceGroup.tsx'
import { formatNumber } from '../screens/collections/format.ts'
import { KeptOutputItem } from '../screens/collections/KeptOutputsSection.tsx'
import { ExportSummary, SizeFolders } from '../screens/exports/ExportSummary.tsx'
import { SizeChecks } from '../screens/exports/SizeChecks.tsx'
import {
  exportSizeOptions,
  sizeOptions,
  sizeRatio,
  toggleExportSize,
  toggleSize,
  unevenSizes,
  type ExportSizeMode,
} from '../screens/exports/sizeLogic.ts'
import { InstallFailurePanel } from '../screens/settings/updates/InstallFailurePanel.tsx'
import { ReleaseNotesView } from '../screens/settings/updates/ReleaseNotesView.tsx'
import { UpdateIndicatorButton } from '../shell/UpdateIndicator.tsx'
import { SIM_INSTALLER_LINES, simReleaseNotes } from '../testing/simulatedAppUpdate.ts'
import { ProfileRow } from '../screens/exports/ExportProfilesSection.tsx'
import { draftOf, takenProfileNames, type ListedProfile } from '../screens/exports/exportLogic.ts'
import { ProfileForm } from '../screens/exports/ProfileForm.tsx'

type Theme = 'dark' | 'light' | 'system'
type View = 'components' | 'frame'

export interface DemoOptions {
  readonly theme: Theme
  readonly text: '100' | '150'
  readonly width: string
  readonly view: View
  readonly inspector: boolean
}

const WIDTHS = ['none', '280', '320', '360', '420', '480', '560', '640', '720', '800', '900'] as const

export function readDemoOptions(search: string): DemoOptions {
  const query = new URLSearchParams(search)
  const pick = <T extends string>(name: string, allowed: readonly T[], fallback: T): T => {
    const value = query.get(name)
    return allowed.find((item) => item === value) ?? fallback
  }
  return {
    theme: pick('theme', ['dark', 'light', 'system'], 'system'),
    text: pick('text', ['100', '150'], '100'),
    width: pick('w', WIDTHS, 'none'),
    view: pick('view', ['components', 'frame'], 'components'),
    inspector: query.get('inspector') !== '0',
  }
}

function writeDemoOptions(options: DemoOptions): void {
  const query = new URLSearchParams({
    theme: options.theme,
    text: options.text,
    w: options.width,
    view: options.view,
    inspector: options.inspector ? '1' : '0',
  })
  window.history.replaceState(null, '', `?${query.toString()}`)
}

export function ComponentsDemo({ initial }: { readonly initial: DemoOptions }) {
  const [options, setOptions] = useState(initial)

  useEffect(() => {
    applyTheme(options.theme)
    document.documentElement.style.fontSize = options.text === '150' ? '150%' : ''
    writeDemoOptions(options)
  }, [options])

  const update = (change: Partial<DemoOptions>): void => setOptions((current) => ({ ...current, ...change }))
  const controls = <DemoControls options={options} onChange={update} />
  return options.view === 'frame' ? (
    <FrameDemo controls={controls} inspector={options.inspector} />
  ) : (
    <div className="mx-auto grid max-w-[75rem] grid-cols-1 gap-8 p-6" data-demo-page="components">
      {controls}
      <Specimens width={options.width} />
    </div>
  )
}

function DemoControls({
  options,
  onChange,
}: {
  readonly options: DemoOptions
  readonly onChange: (change: Partial<DemoOptions>) => void
}) {
  const { t } = useTranslation(['demo', 'common'])
  return (
    <header className="grid grid-cols-1 gap-4 border-b border-line pb-6" data-demo-controls>
      <div className="grid gap-1">
        <h1 className="m-0 text-xl font-strong">{t('demo:title')}</h1>
        <p className="m-0 text-muted">{t('demo:intro')}</p>
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,11rem),1fr))] gap-4">
        <Select
          label={t('demo:controls.theme')}
          value={options.theme}
          options={(['system', 'dark', 'light'] as const).map((value) => ({
            value,
            label: t(`common:themes.${value}`),
          }))}
          onChange={(theme) => onChange({ theme })}
        />
        <Select
          label={t('demo:controls.text')}
          value={options.text}
          options={(['100', '150'] as const).map((value) => ({ value, label: t('demo:controls.percent', { value }) }))}
          onChange={(text) => onChange({ text })}
        />
        <Select
          label={t('demo:controls.width')}
          value={options.width}
          options={WIDTHS.map((value) => ({
            value,
            label: value === 'none' ? t('demo:controls.fullWidth') : t('demo:controls.pixels', { value }),
          }))}
          onChange={(width) => onChange({ width })}
        />
        <Select
          label={t('demo:controls.view')}
          value={options.view}
          options={[
            { value: 'components' as const, label: t('demo:controls.viewComponents') },
            { value: 'frame' as const, label: t('demo:controls.viewFrame') },
          ]}
          onChange={(view) => onChange({ view })}
        />
      </div>
    </header>
  )
}

function Specimen({
  id,
  title,
  width,
  children,
}: {
  readonly id: string
  readonly title: string
  readonly width: string
  readonly children: ReactNode
}) {
  return (
    <section className="grid grid-cols-1 gap-3" data-demo-section={id}>
      <h2 className="m-0 text-sm font-strong text-muted">{title}</h2>
      <div
        className="grid grid-cols-1 gap-4 rounded-surface border border-line bg-surface p-4"
        data-demo-specimen={id}
        style={width === 'none' ? undefined : { maxInlineSize: `${width}px` }}
      >
        {children}
      </div>
    </section>
  )
}

const Row = ({ children }: { readonly children: ReactNode }) => (
  <div className="flex flex-wrap items-center gap-2">{children}</div>
)

function Specimens({ width }: { readonly width: string }) {
  const { t } = useTranslation(['demo', 'common'])
  return (
    <div className="grid grid-cols-1 gap-10">
      <Specimen id="button" title={t('sections.button')} width={width}>
        <ButtonSpecimen />
      </Specimen>
      <Specimen id="fields" title={t('sections.fields')} width={width}>
        <FieldSpecimen />
      </Specimen>
      <Specimen id="choices" title={t('sections.choices')} width={width}>
        <ChoiceSpecimen />
      </Specimen>
      <Specimen id="dialog" title={t('sections.dialog')} width={width}>
        <DialogSpecimen />
      </Specimen>
      <Specimen id="notification" title={t('sections.notification')} width={width}>
        <NotificationSpecimen />
      </Specimen>
      <Specimen id="badge" title={t('sections.badge')} width={width}>
        <BadgeSpecimen />
      </Specimen>
      <Specimen id="progress" title={t('sections.progress')} width={width}>
        <ProgressSpecimen />
      </Specimen>
      <Specimen id="skeleton" title={t('sections.skeleton')} width={width}>
        <SkeletonGroup>
          <Skeleton lines={3} />
          <div className="grid grid-cols-3 gap-3">
            <Skeleton variant="thumb" />
            <Skeleton variant="thumb" />
            <Skeleton variant="thumb" />
          </div>
          <Skeleton variant="block" />
        </SkeletonGroup>
      </Specimen>
      <Specimen id="states" title={t('sections.states')} width={width}>
        <StateSpecimen />
      </Specimen>
      <Specimen id="datalist" title={t('sections.datalist')} width={width}>
        <DataListSpecimen />
      </Specimen>
      <Specimen id="image" title={t('sections.image')} width={width}>
        <ImageSpecimen />
      </Specimen>
      <Specimen id="header" title={t('sections.header')} width={width}>
        <ScreenHeader
          title={t('header.title')}
          description={t('header.description')}
          meta={
            <>
              <StatusBadge status="ok">{t('common:status.upToDate')}</StatusBadge>
              <StatusBadge status="changed">{t('header.pending', { count: 12 })}</StatusBadge>
            </>
          }
          actions={
            <>
              <Button variant="secondary" icon={RefreshCw}>
                {t('actions.verify')}
              </Button>
              <Button variant="primary" icon={Plus}>
                {t('actions.create')}
              </Button>
            </>
          }
        />
      </Specimen>
      <Specimen id="wizard" title={t('sections.wizard')} width={width}>
        <WizardSpecimen />
      </Specimen>
      <Specimen id="properties" title={t('sections.properties')} width={width}>
        <PropertyList items={properties(t)} />
      </Specimen>
      <Specimen id="segmented" title={t('sections.segmented')} width={width}>
        <SegmentedSpecimen />
      </Specimen>
      <Specimen id="chips" title={t('sections.chips')} width={width}>
        <ChipsSpecimen />
      </Specimen>
      <Specimen id="pagination" title={t('sections.pagination')} width={width}>
        <PaginationSpecimen />
      </Specimen>
      <Specimen id="thumbnails" title={t('sections.thumbnails')} width={width}>
        <ThumbnailsSpecimen />
      </Specimen>
      <Specimen id="timeline" title={t('sections.timeline')} width={width}>
        <TimelineSpecimen />
      </Specimen>
      <Specimen id="viewer" title={t('sections.viewer')} width={width}>
        <ViewerSpecimen />
      </Specimen>
      <Specimen id="comparator" title={t('sections.comparator')} width={width}>
        <ComparatorSpecimen />
      </Specimen>
      <Specimen id="shortcuts" title={t('sections.shortcuts')} width={width}>
        <ShortcutsSpecimen />
      </Specimen>
      <Specimen id="exports" title={t('sections.exports')} width={width}>
        <ExportsSpecimen />
      </Specimen>
      <Specimen id="sizes" title={t('collections:wizard.render.sizes')} width={width}>
        <SizesSpecimen />
      </Specimen>
      <Specimen id="environment" title={t('environment:packs.title')} width={width}>
        <EnvironmentSpecimen />
      </Specimen>
      <Specimen id="mods" title={t('environment:mods.title')} width={width}>
        <ModsSpecimen />
      </Specimen>
      <Specimen id="grid" title={t('sections.grid')} width={width}>
        <GridSpecimen />
      </Specimen>
      <Specimen id="layout" title={t('sections.layout')} width={width}>
        <LayoutSpecimen />
      </Specimen>
      <Specimen id="app-update" title={t('sections.appUpdate')} width={width}>
        <AppUpdateSpecimen />
      </Specimen>
    </div>
  )
}

type T = ReturnType<typeof useTranslation>['t']

function ButtonSpecimen() {
  const { t } = useTranslation('demo')
  const [pressed, setPressed] = useState(false)
  return (
    <>
      <Row>
        <Button variant="primary" icon={Play}>
          {t('actions.generate')}
        </Button>
        <Button variant="secondary">{t('actions.verify')}</Button>
        <Button variant="quiet" icon={FolderOpen}>
          {t('actions.openFolder')}
        </Button>
        <Button variant="danger" icon={Trash2}>
          {t('actions.clean')}
        </Button>
      </Row>
      <Row>
        <Button variant="primary" disabled>
          {t('actions.generate')}
        </Button>
        <Button variant="secondary" disabled>
          {t('actions.verify')}
        </Button>
        <Button variant="quiet" disabled>
          {t('actions.openFolder')}
        </Button>
        <Button variant="danger" disabled>
          {t('actions.clean')}
        </Button>
      </Row>
      <Row>
        <Button variant="primary" loading>
          {t('actions.generate')}
        </Button>
        <Button variant="secondary" loading>
          {t('actions.verify')}
        </Button>
        <Button variant="danger" loading>
          {t('actions.clean')}
        </Button>
      </Row>
      <Row>
        <Button variant="primary" size="sm" icon={Plus}>
          {t('actions.create')}
        </Button>
        <Button variant="secondary" size="sm">
          {t('actions.verify')}
        </Button>
        <IconButton icon={Copy} label={t('actions.copyId')} />
        <IconButton icon={Search} label={t('actions.search')} variant="secondary" />
        <IconButton
          icon={Wand2}
          label={t('actions.toggleTool')}
          pressed={pressed}
          onClick={() => setPressed((value) => !value)}
        />
        <IconButton icon={RefreshCw} label={t('actions.verify')} size="sm" loading />
      </Row>
      <Row>
        <Button variant="secondary">{t('actions.long')}</Button>
      </Row>
    </>
  )
}

function FieldSpecimen() {
  const { t } = useTranslation('demo')
  const [name, setName] = useState(t('fields.nameValue'))
  const [search, setSearch] = useState('')
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))] gap-4">
      <TextField label={t('fields.name')} value={name} onChange={setName} hint={t('fields.nameHint')} />
      <TextField
        label={t('fields.search')}
        type="search"
        value={search}
        onChange={setSearch}
        placeholder={t('fields.searchPlaceholder')}
      />
      <TextField label={t('fields.name')} value="" onChange={() => undefined} error={t('fields.nameError')} required />
      <TextField label={t('fields.folder')} value={t('fields.folderValue')} onChange={() => undefined} mono readOnly />
      <TextField label={t('fields.disabled')} value={t('fields.nameValue')} onChange={() => undefined} disabled />
      <VersionSelect />
    </div>
  )
}

function VersionSelect() {
  const { t } = useTranslation('demo')
  const [version, setVersion] = useState<'v3' | 'v2' | 'v1'>('v3')
  return (
    <>
      <Select
        label={t('fields.version')}
        value={version}
        onChange={setVersion}
        hint={t('fields.versionHint')}
        options={[
          { value: 'v3', label: t('fields.versionLatest') },
          { value: 'v2', label: t('fields.versionOlder') },
          { value: 'v1', label: t('fields.versionUnsupported'), disabled: true },
        ]}
      />
      <Select
        label={t('fields.version')}
        value={version}
        onChange={setVersion}
        error={t('fields.versionError')}
        options={[
          { value: 'v3', label: t('fields.versionLatest') },
          { value: 'v2', label: t('fields.versionOlder') },
        ]}
      />
    </>
  )
}

function ChoiceSpecimen() {
  const { t } = useTranslation('demo')
  const [blocks, setBlocks] = useState(true)
  const [items, setItems] = useState(false)
  const [mirror, setMirror] = useState(true)
  const [auto, setAuto] = useState(false)
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))] gap-6">
      <div className="grid content-start gap-3">
        <Checkbox label={t('choices.blocks')} checked={blocks} onChange={setBlocks} />
        <Checkbox
          label={t('choices.items')}
          checked={items}
          onChange={setItems}
          description={t('choices.itemsDescription')}
        />
        <Checkbox label={t('choices.variants')} checked={false} indeterminate onChange={() => undefined} />
        <Checkbox label={t('choices.entities')} checked={false} onChange={() => undefined} disabled />
      </div>
      <div className="grid content-start gap-4">
        <Switch label={t('choices.mirror')} checked={mirror} onChange={setMirror} />
        <Switch
          label={t('choices.auto')}
          checked={auto}
          onChange={setAuto}
          description={t('choices.autoDescription')}
        />
        <Switch label={t('choices.locked')} checked onChange={() => undefined} disabled />
      </div>
    </div>
  )
}

function DialogSpecimen() {
  const { t } = useTranslation('demo')
  const [open, setOpen] = useState<'none' | 'default' | 'danger'>('none')
  const [busy, setBusy] = useState(false)
  const confirm = (): void => {
    setBusy(true)
    window.setTimeout(() => {
      setBusy(false)
      setOpen('none')
    }, 1200)
  }
  return (
    <>
      <Row>
        <Button variant="secondary" onClick={() => setOpen('default')}>
          {t('dialog.openDefault')}
        </Button>
        <Button variant="danger" onClick={() => setOpen('danger')}>
          {t('dialog.openDanger')}
        </Button>
      </Row>
      <ConfirmDialog
        open={open === 'default'}
        title={t('dialog.integrateTitle')}
        description={t('dialog.integrateDescription')}
        affects={[t('dialog.integrateAffects1'), t('dialog.integrateAffects2')]}
        untouched={[t('dialog.integrateUntouched1'), t('dialog.integrateUntouched2')]}
        confirmLabel={t('dialog.integrateConfirm')}
        busy={busy}
        onConfirm={confirm}
        onCancel={() => setOpen('none')}
      />
      <ConfirmDialog
        open={open === 'danger'}
        tone="danger"
        title={t('dialog.cleanTitle')}
        description={t('dialog.cleanDescription')}
        affects={[t('dialog.cleanAffects1')]}
        untouched={[t('dialog.cleanUntouched1'), t('dialog.cleanUntouched2')]}
        confirmLabel={t('dialog.cleanConfirm')}
        busy={busy}
        onConfirm={confirm}
        onCancel={() => setOpen('none')}
      />
    </>
  )
}

function NotificationSpecimen() {
  const { t } = useTranslation('demo')
  const [stack, setStack] = useState<number[]>([])
  return (
    <>
      <Notification tone="info" title={t('notes.infoTitle')} message={t('notes.infoMessage')} />
      <Notification
        tone="success"
        title={t('notes.successTitle')}
        message={t('notes.successMessage')}
        action={{ label: t('notes.successAction'), onClick: () => undefined }}
        onDismiss={() => undefined}
      />
      <Notification tone="warning" title={t('notes.warningTitle')} onDismiss={() => undefined} />
      <Notification
        tone="error"
        title={t('notes.errorTitle')}
        message={t('notes.errorMessage')}
        onDismiss={() => undefined}
      />
      <Row>
        <Button variant="secondary" onClick={() => setStack((current) => [...current, current.length + 1])}>
          {t('notes.push')}
        </Button>
      </Row>
      {stack.length === 0 ? null : (
        <NotificationStack>
          {stack.map((n) => (
            <Notification
              key={n}
              tone="success"
              title={t('notes.stackTitle', { n })}
              onDismiss={() => setStack((current) => current.filter((item) => item !== n))}
            />
          ))}
        </NotificationStack>
      )}
    </>
  )
}

function BadgeSpecimen() {
  const { t } = useTranslation(['demo', 'common'])
  const badges: readonly [StatusKind, string][] = [
    ['new', t('common:status.new')],
    ['changed', t('common:status.changed')],
    ['removed', t('common:status.removed')],
    ['ok', t('common:status.upToDate')],
    ['running', t('common:status.running')],
    ['paused', t('common:status.interrupted')],
    ['warning', t('demo:badges.behind')],
    ['error', t('common:status.failed')],
    ['frozen', t('common:status.frozen')],
    ['cancelled', t('common:status.cancelled')],
    ['idle', t('demo:badges.idle')],
    ['info', t('demo:badges.staged')],
  ]
  return (
    <Row>
      {badges.map(([status, label]) => (
        <StatusBadge key={status} status={status}>
          {label}
        </StatusBadge>
      ))}
    </Row>
  )
}

function ProgressSpecimen() {
  const { t, i18n } = useTranslation('demo')
  const number = new Intl.NumberFormat(i18n.language)
  return (
    <>
      <ProgressBar label={t('progress.queued')} value={0} />
      <ProgressBar
        label={t('progress.rendering')}
        value={1204}
        max={3310}
        valueText={t('progress.count', { done: number.format(1204), total: number.format(3310) })}
      />
      <ProgressBar label={t('progress.done')} value={1} />
      <ProgressBar label={t('progress.preparing')} value={null} />
      <ProgressBar label={t('progress.failed')} value={0.62} tone="danger" />
      <ProgressBar label={t('progress.compact')} value={0.3} compact />
    </>
  )
}

function StateSpecimen() {
  const { t } = useTranslation(['demo', 'common'])
  return (
    <>
      <EmptyState
        title={t('states.emptyTitle')}
        description={t('states.emptyDescription')}
        action={
          <Button variant="primary" icon={Plus}>
            {t('actions.create')}
          </Button>
        }
      />
      <EmptyState title={t('states.noResults')} icon={Search} />
      <ErrorState
        title={t('states.errorTitle')}
        description={t('states.errorDescription')}
        untouched={t('states.errorUntouched')}
        code="library-missing"
        detail={t('states.errorDetail')}
        action={
          <Button variant="secondary" icon={RefreshCw}>
            {t('common:actions.retry')}
          </Button>
        }
      />
      <ErrorState size="inline" title={t('states.inlineTitle')} description={t('states.inlineDescription')} />
    </>
  )
}

interface DemoCollection {
  readonly id: string
  readonly name: string
  readonly version: string
  readonly elements: number
  readonly status: StatusKind
  readonly statusLabel: string
}

function demoCollections(t: T): DemoCollection[] {
  return [
    {
      id: 'col-shapes-a',
      name: t('rows.a'),
      version: '26.3',
      elements: 1482,
      status: 'ok',
      statusLabel: t('common:status.upToDate'),
    },
    {
      id: 'col-shapes-b',
      name: t('rows.b'),
      version: '26.2',
      elements: 3310,
      status: 'warning',
      statusLabel: t('badges.behind'),
    },
    {
      id: 'col-a-very-long-identifier-that-must-wrap-0123456789',
      name: t('rows.c'),
      version: '1.8.9',
      elements: 12,
      status: 'frozen',
      statusLabel: t('common:status.frozen'),
    },
    {
      id: 'col-shapes-d',
      name: t('rows.d'),
      version: '26.3',
      elements: 0,
      status: 'info',
      statusLabel: t('badges.staged'),
    },
  ]
}

function DataListSpecimen() {
  const { t, i18n } = useTranslation(['demo', 'common'])
  const [selected, setSelected] = useState<string | null>('col-shapes-b')
  const number = new Intl.NumberFormat(i18n.language)
  const rows = demoCollections(t)
  const columns: DataColumn<DemoCollection>[] = [
    { id: 'name', header: t('columns.name'), cell: (row) => row.name, primary: true },
    { id: 'version', header: t('columns.version'), cell: (row) => row.version, mono: true },
    { id: 'elements', header: t('columns.elements'), cell: (row) => number.format(row.elements), numeric: true },
    { id: 'id', header: t('columns.id'), cell: (row) => row.id, mono: true },
    {
      id: 'status',
      header: t('columns.status'),
      cell: (row) => <StatusBadge status={row.status}>{row.statusLabel}</StatusBadge>,
    },
  ]
  return (
    <>
      <DataList
        caption={t('datalist.caption')}
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
        onOpen={(row) => setSelected(row.id)}
        selectedKey={selected}
        stackBelow="lg"
      />
      <DataList
        caption={t('datalist.captionShort')}
        columns={columns.filter((column) => column.id !== 'id')}
        rows={rows.slice(0, 2)}
        rowKey={(row) => row.id}
        stackBelow="sm"
      />
    </>
  )
}

function ImageSpecimen() {
  const { t } = useTranslation('demo')
  const [images] = useState(() => ({ pixel: pixelShape(), smooth: smoothShape(), ring: ringShape() }))
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,8rem),1fr))] gap-4">
      <figure className="m-0 grid gap-2">
        <CheckerImage src={images.pixel} alt={t('images.pixel')} size={128} />
        <figcaption className="text-xs text-muted">{t('images.pixelCaption')}</figcaption>
      </figure>
      <figure className="m-0 grid gap-2">
        <CheckerImage src={images.smooth} alt={t('images.smooth')} size={128} />
        <figcaption className="text-xs text-muted">{t('images.smoothCaption')}</figcaption>
      </figure>
      <figure className="m-0 grid gap-2">
        <CheckerImage src={images.ring} alt={t('images.ring')} size={64} />
        <figcaption className="text-xs text-muted">{t('images.ringCaption')}</figcaption>
      </figure>
      <figure className="m-0 grid gap-2">
        <CheckerImage src="missing-image.png" alt={t('images.broken')} size={128} />
        <figcaption className="text-xs text-muted">{t('images.brokenCaption')}</figcaption>
      </figure>
    </div>
  )
}

function WizardSpecimen() {
  const { t } = useTranslation('demo')
  const [current, setCurrent] = useState(1)
  const steps = [
    { id: 'version', label: t('wizard.version') },
    { id: 'content', label: t('wizard.content') },
    { id: 'render', label: t('wizard.render') },
  ]
  return (
    <>
      <WizardSteps steps={steps} current={current} onSelect={setCurrent} label={t('wizard.label')} />
      <WizardSteps steps={steps} current={2} label={t('wizard.label')} />
      <Row>
        <Button variant="secondary" disabled={current === 0} onClick={() => setCurrent((value) => value - 1)}>
          {t('common:actions.back')}
        </Button>
        <Button variant="primary" disabled={current === 2} onClick={() => setCurrent((value) => value + 1)}>
          {t('common:actions.next')}
        </Button>
      </Row>
    </>
  )
}

function properties(t: T) {
  return [
    { id: 'id', label: t('columns.id'), value: 'shape:diamond_small', mono: true },
    { id: 'kind', label: t('props.kind'), value: t('props.kindValue') },
    { id: 'size', label: t('props.size'), value: t('props.sizeValue'), numeric: true },
    { id: 'version', label: t('columns.version'), value: '26.3', mono: true },
    { id: 'path', label: t('props.path'), value: 'blocks/shape/diamond_small_with_a_long_file_name.png', mono: true },
  ]
}

function activityItems(t: T, number: Intl.NumberFormat, onOpen?: () => void): ActivityItem[] {
  const open = onOpen === undefined ? {} : { onOpen }
  return [
    {
      id: 'op-1',
      title: t('activity.generate'),
      state: 'running',
      stateLabel: t('common:status.running'),
      stage: t('activity.rendering'),
      progress: {
        done: 1204,
        total: 3310,
        text: t('progress.count', { done: number.format(1204), total: number.format(3310) }),
      },
      ...open,
    },
    {
      id: 'op-2',
      title: t('activity.verify'),
      state: 'running',
      stateLabel: t('common:status.running'),
      stage: t('activity.preparing'),
      progress: { done: 0, total: null, text: t('activity.unknownTotal') },
    },
    {
      id: 'op-3',
      title: t('activity.integrate'),
      state: 'failed',
      stateLabel: t('common:status.failed'),
      stage: t('activity.integrating'),
      progress: null,
      error: t('activity.error'),
      ...open,
    },
    {
      id: 'op-4',
      title: t('activity.clean'),
      state: 'succeeded',
      stateLabel: t('common:status.succeeded'),
      stage: t('activity.cleaning'),
      progress: null,
    },
  ]
}

function LayoutSpecimen() {
  const { t, i18n } = useTranslation(['demo', 'common'])
  const [section, setSection] = useState<SectionId>('collections')
  const [images] = useState(() => ({ pixel: pixelShape() }))
  const number = new Intl.NumberFormat(i18n.language)
  return (
    <>
      <div className="h-9 rounded-control border border-line">
        <TitleBar title={PRODUCT.name} />
      </div>
      <div className="flex flex-wrap items-start gap-4">
        <div className="w-24 rounded-control border border-line">
          <Rail available={['dashboard', 'collections', 'settings']} current={section} onNavigate={setSection} />
        </div>
        <div className="grid min-w-0 flex-1 basis-60 gap-4">
          <ContextBar>
            <ContextItem label={t('context.collection')}>{t('rows.a')}</ContextItem>
            <ContextItem label={t('context.version')} mono>
              26.3
            </ContextItem>
            <ContextItem label={t('context.sync')}>
              <StatusBadge status="ok">{t('common:status.upToDate')}</StatusBadge>
            </ContextItem>
          </ContextBar>
          <ActivityBand items={activityItems(t, number, () => undefined)} />
        </div>
      </div>
      <div className="rounded-surface border border-line bg-bg">
        <Inspector title={t('images.pixel')} onClose={() => undefined}>
          <CheckerImage src={images.pixel} alt={t('images.pixel')} size={192} />
          <InspectorSection title={t('props.title')}>
            <PropertyList items={properties(t)} />
          </InspectorSection>
          <Row>
            <Button variant="secondary" size="sm" icon={Copy}>
              {t('actions.copyId')}
            </Button>
            <Button variant="quiet" size="sm" icon={FolderOpen}>
              {t('actions.openFolder')}
            </Button>
          </Row>
        </Inspector>
      </div>
    </>
  )
}

function FrameDemo({ controls, inspector }: { readonly controls: ReactNode; readonly inspector: boolean }) {
  const { t, i18n } = useTranslation(['demo', 'common'])
  const [section, setSection] = useState<SectionId>('collections')
  const [selected, setSelected] = useState<string | null>('col-shapes-a')
  const [images] = useState(() => ({ pixel: pixelShape() }))
  const number = new Intl.NumberFormat(i18n.language)
  const rows = Array.from({ length: 6 }, (_, page) =>
    demoCollections(t).map((row) => ({ ...row, id: `${row.id}-${page}` })),
  ).flat()
  return (
    <Frame
      titleBar={<TitleBar title={PRODUCT.name} />}
      rail={<Rail available={['dashboard', 'collections', 'settings']} current={section} onNavigate={setSection} />}
      contextBar={
        <ContextBar>
          <ContextItem label={t('context.collection')}>{t('rows.a')}</ContextItem>
          <ContextItem label={t('context.version')} mono>
            26.3
          </ContextItem>
          <ContextItem label={t('context.sync')}>
            <StatusBadge status="ok">{t('common:status.upToDate')}</StatusBadge>
          </ContextItem>
        </ContextBar>
      }
      inspector={
        inspector && selected !== null ? (
          <Inspector title={t('images.pixel')} onClose={() => setSelected(null)}>
            <CheckerImage src={images.pixel} alt={t('images.pixel')} size={192} />
            <InspectorSection title={t('props.title')}>
              <PropertyList items={properties(t)} />
            </InspectorSection>
          </Inspector>
        ) : undefined
      }
      activity={<ActivityBand items={activityItems(t, number, () => setSection('collections'))} />}
    >
      <div className="grid grid-cols-1 gap-8" data-demo-page="frame">
        {controls}
        <ScreenHeader
          title={t(`common:sections.${section}`)}
          description={t('header.description')}
          actions={
            <Button variant="primary" icon={Plus}>
              {t('actions.create')}
            </Button>
          }
        />
        <DataList
          caption={t('datalist.caption')}
          columns={[
            { id: 'name', header: t('columns.name'), cell: (row) => row.name, primary: true },
            { id: 'version', header: t('columns.version'), cell: (row) => row.version, mono: true },
            {
              id: 'elements',
              header: t('columns.elements'),
              cell: (row) => number.format(row.elements),
              numeric: true,
            },
            {
              id: 'status',
              header: t('columns.status'),
              cell: (row) => <StatusBadge status={row.status}>{row.statusLabel}</StatusBadge>,
            },
          ]}
          rows={rows}
          rowKey={(row) => row.id}
          onOpen={(row) => setSelected(row.id)}
          selectedKey={selected}
        />
      </div>
    </Frame>
  )
}

// ---------------------------------------------------------------- wave 08 components
// Two choices come from the address so that the browser tests can open them directly:
// ?grid=0|60|5000|20000 (elements of the grid) and ?compare=changed|sizes|added|identical.

const GRID_COUNTS = ['0', '60', '5000', '20000'] as const
const COMPARE_SCENARIOS = ['changed', 'sizes', 'added', 'identical'] as const
/** Elements "fetched" at once by the grid specimen (a page of data). */
const GRID_PAGE = 60

function readParam<V extends string>(name: string, allowed: readonly V[], fallback: V): V {
  const value = new URLSearchParams(window.location.search).get(name)
  return allowed.find((item) => item === value) ?? fallback
}

/** A box of a thumbnail's width, as a grid cell gives it. */
function ThumbCell({ size, children }: { readonly size: ThumbnailSize; readonly children: ReactNode }) {
  return (
    <div
      style={{ inlineSize: `calc(${THUMBNAIL_PIXELS[size]}px + 2 * var(--mas-space-2) + 2px)`, maxInlineSize: '100%' }}
    >
      {children}
    </div>
  )
}

function SegmentedSpecimen() {
  const { t } = useTranslation('demo')
  const [size, setSize] = useState<ThumbnailSize>('md')
  const [view, setView] = useState<'grid' | 'list'>('grid')
  return (
    <>
      <Row>
        <SegmentedControl
          label={t('segmented.size')}
          value={size}
          options={THUMBNAIL_SIZES.map((value) => ({ value, label: t(`segmented.sizes.${value}`) }))}
          onChange={setSize}
        />
      </Row>
      <Row>
        <SegmentedControl
          label={t('segmented.view')}
          iconOnly
          value={view}
          options={[
            { value: 'grid' as const, label: t('segmented.grid'), icon: LayoutGrid },
            { value: 'list' as const, label: t('segmented.list'), icon: List },
          ]}
          onChange={setView}
        />
        <SegmentedControl
          label={t('segmented.disabled')}
          size="sm"
          disabled
          value="on"
          options={[
            { value: 'on' as const, label: t('segmented.on') },
            { value: 'off' as const, label: t('segmented.off') },
          ]}
          onChange={() => undefined}
        />
      </Row>
    </>
  )
}

function demoChips(t: T): FilterChip[] {
  return [
    { id: 'type', label: t('chips.type'), value: t('chips.block') },
    { id: 'status', label: t('chips.status'), value: t('chips.changed') },
    { id: 'version', label: t('chips.version'), value: t('chips.versionValue') },
    { id: 'search', label: t('chips.search'), value: t('chips.searchValue') },
  ]
}

function ChipsSpecimen() {
  const { t } = useTranslation('demo')
  const [removed, setRemoved] = useState<readonly string[]>([])
  const all = demoChips(t)
  const chips = all.filter((chip) => !removed.includes(chip.id))
  return (
    <>
      <FilterChips
        chips={chips}
        label={t('chips.label')}
        onRemove={(id) => setRemoved((current) => [...current, id])}
        onClearAll={() => setRemoved(all.map((chip) => chip.id))}
      />
      {chips.length === 0 ? <p className="m-0 text-sm text-muted">{t('chips.none')}</p> : null}
      {removed.length === 0 ? null : (
        <Row>
          <Button size="sm" variant="secondary" onClick={() => setRemoved([])}>
            {t('chips.restore')}
          </Button>
        </Row>
      )}
      <FilterChips chips={all.slice(2, 3)} label={t('chips.label')} onRemove={() => undefined} />
    </>
  )
}

function PaginationSpecimen() {
  const { t } = useTranslation('demo')
  const [page, setPage] = useState(1)
  const [short, setShort] = useState(2)
  return (
    <>
      <Pagination
        page={page}
        pageCount={20}
        onChange={setPage}
        label={t('pagination.label')}
        totalItems={392}
        pageSize={20}
      />
      <Pagination page={short} pageCount={3} onChange={setShort} label={t('pagination.label')} />
      <Pagination
        page={1}
        pageCount={1}
        onChange={() => undefined}
        label={t('pagination.label')}
        totalItems={7}
        pageSize={20}
      />
    </>
  )
}

function ThumbnailsSpecimen() {
  const { t } = useTranslation('demo')
  const [images] = useState(() => ({ pixel: pixelShape(), smooth: smoothShape(), ring: ringShape() }))
  return (
    <div className="flex flex-wrap items-start gap-2">
      <ThumbCell size="md">
        <Thumbnail name={t('thumbs.pixel')} src={images.pixel} badges={['new']} />
      </ThumbCell>
      <ThumbCell size="md">
        <Thumbnail name={t('thumbs.smooth')} src={images.smooth} badges={['changed']} />
      </ThumbCell>
      <ThumbCell size="md">
        <Thumbnail name={t('thumbs.ring')} src={images.ring} selected />
      </ThumbCell>
      <ThumbCell size="md">
        <Thumbnail name={t('thumbs.removed')} src={null} badges={['removed']} />
      </ThumbCell>
      <ThumbCell size="md">
        <Thumbnail name={t('thumbs.broken')} src="missing-image.png" />
      </ThumbCell>
      <ThumbCell size="md">
        <Thumbnail name={t('thumbs.long')} src={images.pixel} />
      </ThumbCell>
      <ThumbCell size="md">
        <ThumbnailSkeleton size="md" />
      </ThumbCell>
      <ThumbCell size="sm">
        <Thumbnail name={t('thumbs.small')} src={images.pixel} size="sm" badges={['new', 'changed', 'removed']} />
      </ThumbCell>
      <ThumbCell size="sm">
        <Thumbnail name={t('thumbs.removed')} src={null} size="sm" lines={1} />
      </ThumbCell>
      <ThumbCell size="lg">
        <Thumbnail name={t('thumbs.large')} src={images.ring} size="lg" badges={['new']} />
      </ThumbCell>
    </div>
  )
}

function badgesOf(index: number): ThumbnailBadge[] {
  if (index % 29 === 7) return ['removed']
  if (index % 17 === 3) return ['new']
  if (index % 23 === 5) return ['changed']
  return []
}

function GridSpecimen() {
  const { t, i18n } = useTranslation('demo')
  const [count, setCount] = useState(() => readParam('grid', GRID_COUNTS, '60'))
  const [size, setSize] = useState<ThumbnailSize>('md')
  const [active, setActive] = useState<number | null>(null)
  const [opened, setOpened] = useState<number | null>(null)
  const [loaded, setLoaded] = useState<ReadonlySet<number>>(() => new Set())
  const [shapes] = useState(shapeVariants)
  const requested = useRef(new Set<number>())
  const number = new Intl.NumberFormat(i18n.language)
  const name = (index: number) => t('grid.item', { number: number.format(index + 1) })
  // The screen fetches the pages of the elements in the window; the grid draws loading cells meanwhile.
  const onRange = (start: number, end: number): void => {
    if (end <= start) return
    for (let page = Math.floor(start / GRID_PAGE); page <= Math.floor((end - 1) / GRID_PAGE); page += 1) {
      if (requested.current.has(page)) continue
      requested.current.add(page)
      const fetched = page
      window.setTimeout(() => setLoaded((current) => new Set(current).add(fetched)), 150)
    }
  }
  return (
    <>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,11rem),1fr))] items-end gap-4">
        <Select
          label={t('grid.count')}
          value={count}
          options={GRID_COUNTS.map((value) => ({
            value,
            label: value === '0' ? t('grid.countNone') : t('grid.countValue', { value: number.format(Number(value)) }),
          }))}
          onChange={(value) => {
            setCount(value)
            setActive(null)
          }}
        />
        <div>
          <SegmentedControl
            label={t('grid.size')}
            value={size}
            options={THUMBNAIL_SIZES.map((value) => ({ value, label: t(`segmented.sizes.${value}`) }))}
            onChange={setSize}
          />
        </div>
      </div>
      <p className="m-0 text-sm text-muted">
        {opened === null ? t('grid.hint') : t('grid.opened', { name: name(opened) })}
      </p>
      <VirtualGrid
        count={Number(count)}
        cellSize={size}
        label={t('grid.label')}
        activeIndex={active}
        onActiveChange={setActive}
        onOpen={setOpened}
        onRangeChange={onRange}
        empty={<EmptyState title={t('grid.emptyTitle')} description={t('grid.emptyDescription')} />}
        renderItem={(index) => {
          if (!loaded.has(Math.floor(index / GRID_PAGE))) return <ThumbnailSkeleton size={size} />
          const badges = badgesOf(index)
          return (
            <Thumbnail
              name={name(index)}
              src={badges.includes('removed') ? null : (shapes[index % shapes.length] ?? null)}
              size={size}
              badges={badges}
            />
          )
        }}
      />
    </>
  )
}

function TimelineSpecimen() {
  const { t } = useTranslation('demo')
  const [images] = useState(() => ({ pixel: pixelShape(), smooth: smoothShape(), ring: ringShape() }))
  const [selected, setSelected] = useState<string | null>('v4')
  const entries: TimelineEntry[] = [
    { id: 'v1', version: '1.8', src: null },
    { id: 'v2', version: '1.12', src: images.pixel, badge: 'new' },
    { id: 'v3', version: '1.16', src: images.pixel },
    { id: 'v4', version: '1.20', src: images.smooth, badge: 'changed' },
    { id: 'v5', version: '26.1', src: images.ring, badge: 'changed' },
    { id: 'v6', version: '26.2', src: null, badge: 'removed' },
  ]
  return (
    <>
      <Timeline label={t('timeline.label')} entries={entries} selectedId={selected} onSelect={setSelected} />
      <Timeline label={t('timeline.label')} entries={entries} size="md" />
    </>
  )
}

type ViewerChoice = 'pixel' | 'smooth' | 'missing' | 'broken'

function ViewerSpecimen() {
  const { t } = useTranslation('demo')
  const [images] = useState(() => ({ pixel: pixelShape(), smooth: smoothShape() }))
  const [choice, setChoice] = useState<ViewerChoice>('pixel')
  const sources: Readonly<Record<ViewerChoice, string | null>> = {
    pixel: images.pixel,
    smooth: images.smooth,
    missing: null,
    broken: 'missing-image.png',
  }
  return (
    <>
      <Row>
        <SegmentedControl
          label={t('viewer.choice')}
          size="sm"
          value={choice}
          options={(['pixel', 'smooth', 'missing', 'broken'] as const).map((value) => ({
            value,
            label: t(`viewer.${value}`),
          }))}
          onChange={setChoice}
        />
      </Row>
      <ImageViewer src={sources[choice]} alt={t(`viewer.${choice}`)} />
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-4">
        <ImageViewer src={null} alt={t('viewer.missing')} missingLabel={t('viewer.missingLabel')} />
        <ImageViewer src="missing-image.png" alt={t('viewer.broken')} />
      </div>
    </>
  )
}

type CompareScenario = (typeof COMPARE_SCENARIOS)[number]

function ComparatorSpecimen() {
  const { t } = useTranslation('demo')
  const [images] = useState(comparisonImages)
  const [scenario, setScenario] = useState<CompareScenario>(() => readParam('compare', COMPARE_SCENARIOS, 'changed'))
  const [hashes, setHashes] = useState<Readonly<Record<string, string>>>({})
  const [opened, setOpened] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    const urls = [images.base, images.before, images.after, images.larger]
    Promise.all(urls.map(dataUrlSha256))
      .then((list) => {
        if (live) setHashes(Object.fromEntries(urls.map((url, index) => [url, list[index] ?? ''])))
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [images])
  const pairs: Readonly<Record<CompareScenario, readonly [string | null, string | null]>> = {
    changed: [images.before, images.after],
    sizes: [images.base, images.larger],
    added: [null, images.after],
    identical: [images.base, images.base],
  }
  const [beforeSrc, afterSrc] = pairs[scenario]
  const side = (src: string | null, label: string, version: string): ComparedImage => ({
    src,
    label,
    version,
    bytes: src === null ? undefined : dataUrlBytes(src),
    sha256: src === null ? undefined : hashes[src],
    onOpenFile: () => setOpened(label),
  })
  return (
    <>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,14rem),1fr))] gap-4">
        <Select
          label={t('compare.scenario')}
          value={scenario}
          options={COMPARE_SCENARIOS.map((value) => ({ value, label: t(`compare.scenarios.${value}`) }))}
          onChange={setScenario}
        />
      </div>
      <ImageComparator
        before={side(beforeSrc, t('compare.before'), '26.1')}
        after={side(afterSrc, t('compare.after'), '26.2')}
        name={t('compare.name')}
        reason={scenario === 'changed' || scenario === 'sizes' ? t(`compare.reasons.${scenario}`) : undefined}
      />
      {opened === null ? null : <p className="m-0 text-sm text-muted">{t('compare.opened', { side: opened })}</p>}
    </>
  )
}

function shortcutGroups(t: T): ShortcutGroup[] {
  return [
    {
      id: 'grid',
      title: t('shortcuts.grid'),
      shortcuts: [
        { id: 'move', keys: ['arrowleft', 'arrowright', 'arrowup', 'arrowdown'], description: t('shortcuts.move') },
        { id: 'page', keys: ['pageup', 'pagedown'], description: t('shortcuts.page') },
        { id: 'ends', keys: ['home', 'end'], description: t('shortcuts.ends') },
        { id: 'open', keys: 'enter', description: t('shortcuts.open') },
      ],
    },
    {
      id: 'general',
      title: t('shortcuts.general'),
      shortcuts: [
        { id: 'search', keys: 'mod+f', description: t('shortcuts.search') },
        { id: 'select', keys: 'mod+shift+a', description: t('shortcuts.selectAll') },
        { id: 'close', keys: 'escape', description: t('shortcuts.close') },
        { id: 'help', keys: ['?', 'f1'], description: t('shortcuts.help') },
      ],
    },
    {
      id: 'compare',
      title: t('shortcuts.compare'),
      shortcuts: [
        { id: 'modes', keys: ['1', '2', '3', '4'], description: t('shortcuts.modes') },
        { id: 'blink', keys: 'space', description: t('shortcuts.blink') },
      ],
    },
  ]
}

function ShortcutsSpecimen() {
  const { t } = useTranslation('demo')
  const [open, setOpen] = useState(false)
  useShortcuts({ '?': () => setOpen(true), f1: () => setOpen(true) }, { enabled: !open })
  const groups = shortcutGroups(t)
  return (
    <>
      <ShortcutsList groups={groups} />
      <Row>
        <Button variant="secondary" icon={Keyboard} onClick={() => setOpen(true)}>
          {t('shortcuts.show')}
        </Button>
      </Row>
      <ShortcutsHelp open={open} onClose={() => setOpen(false)} groups={groups} />
    </>
  )
}

// ---- exports (wave 09): the summary of a plan in its three states, the rows of the profiles and the
// profile form. Synthetic plans; the engine is never called.

const DEMO_PROFILES: readonly ListedProfile[] = [
  ...BUILT_IN_EXPORT_PROFILES.slice(0, 2).map((profile) => ({ builtIn: true, profile })),
  {
    builtIn: false,
    profile: ExportProfileSchema.parse({
      name: 'shop-icons',
      label: 'Icons of the Shopping District',
      size: 64,
      formats: ['png', 'json', 'sprites'],
      sprites: { tile: 64, columns: 16 },
      languages: ['fr_fr', 'de_de'],
    }),
  },
  {
    builtIn: false,
    // Wave U3: a personal profile of several sizes, the source size among them.
    profile: ExportProfileSchema.parse({
      name: 'every-size',
      label: 'Every size for the site',
      size: 'source',
      sizes: ['source', 16, 32, 48, 64, 128, 256],
      formats: ['png', 'json', 'csv', 'catalogue'],
    }),
  },
]

function demoPlan(overrides: Partial<ExportPlan>): ExportPlan {
  return ExportPlanSchema.parse({
    schema: 1,
    library: 'D:\\Cubefolio\\Library',
    collectionId: 'vanilla-26-3',
    revision: 4,
    profile: { name: 'launcher', size: 256 },
    size: 256,
    assets: 1_874,
    files: 1_876,
    estimatedBytes: 61_440_000,
    sizes: null,
    destination: {
      path: 'D:\\Exports\\Hemisphere launcher\\assets of the interface\\vanilla-26-3-launcher',
      state: 'missing',
    },
    problems: [],
    ...overrides,
  })
}

const DEMO_PLANS: readonly ExportPlan[] = [
  demoPlan({}),
  // Wave U3: an export of several sizes, one folder per size.
  demoPlan({
    profile: ExportProfileSchema.parse({ name: 'web', size: 'source', sizes: [16, 32, 48, 64, 128, 256, 512] }),
    size: 512,
    sizes: [16, 32, 48, 64, 128, 256, 512],
    files: 13_130,
    destination: { path: 'D:\\Exports\\Site of the server\\every size\\vanilla-26-3-web', state: 'empty' },
  }),
  demoPlan({ destination: { path: 'D:\\Exports\\vanilla-26-3-launcher', state: 'previous-export' } }),
  demoPlan({
    profile: ExportProfileSchema.parse({ name: 'herald', size: 512 }),
    size: 512,
    destination: { path: 'D:\\Exports\\vanilla-26-3-herald', state: 'not-empty' },
    problems: [
      {
        code: 'upscale',
        message: 'images of 256 px cannot be exported at 512 px',
        keys: [
          'inventory/minecraft:acacia_button',
          'inventory/minecraft:acacia_door',
          'inventory/minecraft:acacia_fence_gate',
          'inventory/minecraft:acacia_hanging_sign',
          'inventory/minecraft:acacia_leaves',
          'inventory/minecraft:acacia_log',
        ],
        count: 1_874,
      },
      { code: 'destination-not-empty', message: 'the destination holds other files', keys: [], count: 0 },
    ],
  }),
]

function ExportsSpecimen() {
  const taken = takenProfileNames(DEMO_PROFILES)
  const personal = DEMO_PROFILES[2]
  const several = DEMO_PROFILES[3]
  return (
    <>
      {DEMO_PLANS.map((plan) => (
        <ExportSummary key={plan.destination.state} plan={plan} />
      ))}
      <ul className="mas-export-profiles">
        {DEMO_PROFILES.map((listed) => (
          <ProfileRow
            key={listed.profile.name}
            listed={listed}
            onDuplicate={() => undefined}
            {...(listed.builtIn ? {} : { onEdit: () => undefined, onDelete: () => undefined })}
          />
        ))}
      </ul>
      {personal === undefined ? null : (
        <ProfileForm
          title={personal.profile.label}
          initial={draftOf(personal.profile)}
          replaces={personal.profile.name}
          taken={taken}
          busy={false}
          error={null}
          onSave={() => undefined}
          onCancel={() => undefined}
        />
      )}
      {several === undefined ? null : (
        <ProfileForm
          title={several.profile.label}
          initial={draftOf(several.profile)}
          replaces={several.profile.name}
          taken={taken}
          busy={false}
          error={null}
          onSave={() => undefined}
          onCancel={() => undefined}
        />
      )}
    </>
  )
}

const DEMO_KEPT: readonly KeptOutput[] = [
  {
    library: 'D:\\Cubefolio\\Library',
    collectionId: 'vanilla-26-3',
    profile: 'web',
    sizes: ['source', 64, 128],
    destination: 'D:\\Exports\\Site of the server\\assets kept in step with the collection\\vanilla-26-3-web',
    zip: false,
    since: '2026-11-20T10:00:00Z',
    lastRun: { at: '2026-11-28T09:40:00Z', ok: true, message: null },
  },
  {
    library: 'D:\\Cubefolio\\Library',
    collectionId: 'vanilla-26-3',
    profile: 'launcher',
    destination: 'E:\\Launcher assets\\vanilla-26-3-launcher.zip',
    zip: true,
    since: '2026-11-21T15:30:00Z',
    lastRun: {
      at: '2026-11-28T09:41:00Z',
      ok: false,
      message: 'E:\\Launcher assets\\vanilla-26-3-launcher.zip cannot be written: the drive E: is not connected.',
    },
  },
  {
    library: 'D:\\Cubefolio\\Library',
    collectionId: 'vanilla-26-3',
    profile: 'herald',
    destination: 'D:\\Exports\\vanilla-26-3-herald',
    zip: false,
    since: '2026-12-01T08:00:00Z',
    lastRun: null,
  },
]

/**
 * Wave U3: the sizes of the wizard's render step (several ticked, one uneven ratio), the choice of
 * sizes of the export panel, the exports kept in step, and the "Reduce animations" switch of Settings.
 */
function SizesSpecimen() {
  const { t, i18n } = useTranslation(['collections', 'exports', 'settings'])
  const language = i18n.language
  const [sizes, setSizes] = useState<number[]>([48, 64, 128, 512])
  const [mode, setMode] = useState<ExportSizeMode>('choose')
  const [chosen, setChosen] = useState<ExportSize[]>([64, 128, 256])
  const [reduce, setReduce] = useState(true)
  const master = Math.max(...sizes)
  const px = (size: number) => t('collections:wizard.render.sizeValue', { size: formatNumber(language, size) })
  const uneven = unevenSizes(sizes)
  return (
    <>
      <SizeChecks<number>
        legend={t('collections:wizard.render.sizes')}
        options={sizeOptions(sizes).map((size) => ({
          value: size,
          label: px(size),
          ...(sizes.includes(size)
            ? {
                description:
                  size === master
                    ? t('collections:wizard.render.sizeMaster')
                    : t('collections:wizard.render.sizeDerived'),
              }
            : {}),
        }))}
        chosen={sizes}
        onToggle={(size, on) => setSizes(toggleSize(sizes, size, on))}
        hint={t('collections:wizard.render.sizesHintSeveral', { size: px(master) })}
        {...(uneven.length === 0
          ? {}
          : {
              warning: t('collections:wizard.render.sizesUneven', {
                count: uneven.length,
                sizes: uneven
                  .map((size) =>
                    t('collections:wizard.render.sizeRatio', {
                      size: formatNumber(language, size),
                      ratio: formatNumber(language, sizeRatio(master, size)),
                    }),
                  )
                  .join(', '),
                master: px(master),
              }),
            })}
      />
      <ChoiceGroup<ExportSizeMode>
        legend={t('exports:panel.sizes.legend')}
        value={mode}
        options={[
          {
            value: 'profile',
            label: t('exports:panel.sizes.profile'),
            description: t('exports:describe.size', { size: 256 }),
          },
          {
            value: 'collection',
            label: t('exports:panel.sizes.collection'),
            description: t('exports:panel.sizes.collectionHint', {
              sizes: t('exports:describe.sizes', { sizes: '64, 128, 512' }),
            }),
          },
          { value: 'choose', label: t('exports:panel.sizes.choose'), description: t('exports:panel.sizes.chooseHint') },
        ]}
        onChange={setMode}
      />
      <SizeChecks<ExportSize>
        legend={t('exports:panel.sizes.chosen')}
        options={exportSizeOptions(512).map((option) => ({
          value: option.value,
          label:
            option.value === 'source'
              ? t('exports:panel.sizes.sourceUnknown')
              : t('exports:describe.size', { size: option.value }),
          disabled: option.disabled,
          ...(option.disabled
            ? { description: t('exports:panel.sizes.tooLarge') }
            : option.source
              ? { description: t('exports:panel.sizes.sourceHint') }
              : {}),
        }))}
        chosen={chosen}
        onToggle={(size, on) => setChosen(toggleExportSize(chosen, size, on))}
        error={t('exports:panel.sizes.spritesOne')}
      />
      <Checkbox
        label={t('exports:panel.keep.label')}
        description={t('exports:panel.keep.description')}
        checked
        onChange={() => undefined}
      />
      <SizeFolders sizes={[16, 32, 48, 64, 128, 256, 512, 1024, 2048]} />
      <ul className="mas-kept-outputs">
        {DEMO_KEPT.map((output) => (
          <KeptOutputItem key={output.destination} output={output} onStop={() => undefined} />
        ))}
      </ul>
      <Switch
        label={t('settings:appearance.reduceMotion.label')}
        description={t('settings:appearance.reduceMotion.description')}
        checked={reduce}
        onChange={setReduce}
      />
    </>
  )
}

/**
 * Wave U2: the release notes (several versions, long words, addresses, code, links), a failed
 * installation with and without what the installer wrote, and the title bar's update indicator.
 */
function AppUpdateSpecimen() {
  const nothing = (): void => undefined
  const failure = {
    version: '0.10.0',
    installedVersion: '0.9.0',
    startedAt: '2026-12-04T10:31:02.000Z',
    via: 'now' as const,
    installerLog: true,
    installerLines: SIM_INSTALLER_LINES,
  }
  return (
    <>
      <ReleaseNotesView
        notes={simReleaseNotes('0.10.0', { complete: false, truncated: true })}
        onOpenLink={nothing}
        onOpenReleasePage={nothing}
      />
      <InstallFailurePanel
        failure={failure}
        dismissing={false}
        onOpenLog={nothing}
        onOpenReleasePage={nothing}
        onDismiss={nothing}
      />
      <InstallFailurePanel
        failure={{ ...failure, via: 'on-quit', installerLog: false, installerLines: [] }}
        dismissing
        onOpenLog={nothing}
        onOpenReleasePage={nothing}
        onDismiss={nothing}
      />
      {(['available', 'ready', 'failed'] as const).map((kind) => (
        <div key={kind} className="h-9 rounded-control border border-line">
          <TitleBar title={PRODUCT.name}>
            <UpdateIndicatorButton kind={kind} onClick={nothing} />
          </TitleBar>
        </div>
      ))}
    </>
  )
}
