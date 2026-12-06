// The sheet of the selected element (F-505), in the inspector: its image at full size, what the
// index knows of it (identifiers, variant, category, creative tabs, stack size, dimensions, versions,
// historical data, fingerprints), its earlier images, its variants, and real actions: copy its
// identifier or key, open its file or its folder, regenerate it (confirmed; refused with the reason
// on a frozen collection), compare it with a variant, see it in the other versions.
// Split in two (D-140): the preview (name, image, badges, main actions) is the inspector's pinned
// block, kept in view beside the grid with its image capped by the window height; the details follow
// in the page flow under it. Under the content, ExplorerScreen shows the same sheet in the page.
import { type ExplorerAsset, type ImageArea, type IpcError } from '@mas/contracts/ipc'
import {
  ClipboardCopy,
  ExternalLink,
  FolderOpen,
  GitCompareArrows,
  LayoutGrid,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react'
import { type RefObject, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BreakableProse, breakable } from '../../components/BreakableText.tsx'
import { Button } from '../../components/Button.tsx'
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { ImageViewer } from '../../components/ImageViewer.tsx'
import { Pagination } from '../../components/Pagination.tsx'
import { PropertyList, type Property } from '../../components/PropertyList.tsx'
import { Skeleton, SkeletonGroup } from '../../components/Skeleton.tsx'
import { StatusBadge } from '../../components/StatusBadge.tsx'
import { Inspector, InspectorSection } from '../../layout/Inspector.tsx'
import { useNavigation } from '../../navigation/navigation.ts'
import { useAppState } from '../../state/appStateContext.ts'
import { type ExplorerSheet, type SheetRegeneration } from '../../state/explorerStore.ts'
import { selectRunningOf } from '../../state/operationsStore.ts'
import { selectLicenseAttested } from '../../state/settingsStore.ts'
import { useStore } from '../../state/useStore.ts'
import { errorProps } from '../collections/errorProps.ts'
import { formatDate, formatList, formatNumber } from '../collections/format.ts'
import { Banner } from '../collections/PageParts.tsx'
import { archivedImage, provenanceRows, regenerateBlock, selectedItemOf, variantText } from './explorerLogic.ts'
import { ItemThumbnail } from './ItemThumbnail.tsx'
import { OtherVersions } from './OtherVersions.tsx'
import { useThumbnails, useWantThumbnails } from './useThumbnails.ts'

/**
 * A hash (64 hexadecimal digits, one token with no place to break), shown as code, which may wrap
 * anywhere: a word never does, but a fingerprint is not a word (docs/UI_DESIGN.md, rule 3).
 */
function Hash({ value }: { readonly value: string }) {
  return <code className="mas-explorer-hash">{value}</code>
}

/** Variants shown per page of the sheet. */
const VARIANTS_PER_PAGE = 24

type Copied = 'id' | 'key' | 'failed' | null

/**
 * The inspector of the explorer: the sheet of the selection, or what to do to get one. `onClose`
 * replaces the clearing of the selection (the sheet shown in the page goes back to the grid).
 */
export function ExplorerInspector({
  onShowGroup,
  onClose,
}: {
  readonly onShowGroup: (group: string) => void
  readonly onClose?: () => void
}) {
  const { t, i18n } = useTranslation('explorer')
  const app = useAppState()
  const selectedKey = useStore(app.explorer, (state) => state.selectedKey)
  const asset = useStore(app.explorer, (state) => state.asset)
  const chosen = useStore(app.explorer, selectedItemOf)
  if (selectedKey === null) {
    return (
      <Inspector title={t('sheet.title')}>
        <p className="mas-page__muted">{t('sheet.none')}</p>
      </Inspector>
    )
  }
  const close = onClose ?? (() => void app.explorer.select(null))
  if (asset.data === null || asset.data.record.key !== selectedKey) {
    // A new selection shows at once: its name from the grid while its card is read (D-140).
    return (
      <Inspector
        title={chosen?.name ?? t('sheet.title')}
        onClose={close}
        pinned={
          asset.status === 'error' ? undefined : (
            <SkeletonGroup label={t('sheet.loading')}>
              <Skeleton variant="block" />
            </SkeletonGroup>
          )
        }
      >
        {asset.status === 'error' && asset.error !== null ? (
          <ErrorState
            size="inline"
            title={t('sheet.failed')}
            {...errorProps(i18n, asset.error)}
            action={
              <Button size="sm" variant="secondary" onClick={() => void app.explorer.select(selectedKey)}>
                {t('common:actions.retry')}
              </Button>
            }
          />
        ) : (
          // Said once, by the group of the preview.
          <div aria-hidden="true">
            <Skeleton lines={6} />
          </div>
        )}
      </Inspector>
    )
  }
  return <AssetSheet key={selectedKey} asset={asset.data} onShowGroup={onShowGroup} onClose={close} />
}

/**
 * The sheet, split in two (D-140): the preview (image, badges, main actions), pinned beside the grid
 * on a wide window, then the details, in the page flow under it.
 */
function AssetSheet({
  asset,
  onShowGroup,
  onClose,
}: {
  readonly asset: ExplorerAsset
  readonly onShowGroup: (group: string) => void
  readonly onClose: () => void
}) {
  const { t, i18n } = useTranslation('explorer')
  const language = i18n.language
  const app = useAppState()
  const navigation = useNavigation()
  const { record, collection } = asset
  const [copied, setCopied] = useState<Copied>(null)
  const [fileError, setFileError] = useState<IpcError | null>(null)
  const pinRef = useImageRoom()
  // In the store, not here: the sheet in the page and the one of the inspector share it (AUD-C-07).
  const { regeneration, verify: verifyState } = useStore(app.explorer, (state) => state.sheet)
  const setSheet = (patch: Partial<ExplorerSheet>) => app.explorer.updateSheet(record.key, patch)
  const setRegeneration = (next: SheetRegeneration) => setSheet({ regeneration: next })
  const running = useStore(app.operations, (state) => selectRunningOf(state, collection.id))
  const staged = useStore(
    app.collections,
    (state) => state.rows.find((row) => row.id === collection.id)?.facts?.status === 'staged',
  )
  const licensed = useStore(app.settings, selectLicenseAttested)
  const block = regenerateBlock(asset, { running, staged, licensed })
  const src = asset.fileExists ? app.images.collectionImage(collection.id, 'LIBRARY', record.path) : null

  const copy = async (what: 'id' | 'key') => {
    try {
      await navigator.clipboard.writeText(what === 'id' ? record.id : record.key)
      setCopied(what)
    } catch {
      setCopied('failed')
    }
  }

  const openImage = async (area: ImageArea, path: string, action: 'open' | 'reveal') => {
    setFileError(null)
    const outcome = await app.client.call('shell.openImage', { collectionId: collection.id, area, path, action })
    if (!outcome.ok) setFileError(outcome.error)
    else if (!outcome.value.opened) setFileError({ code: 'not-opened', message: t('sheet.notOpened') })
  }

  const regenerate = async () => {
    setRegeneration({ state: 'starting' })
    const outcome = await app.client.call('collections.regenerate', { id: collection.id, keys: [record.key] })
    setRegeneration(outcome.ok ? { state: 'started' } : { state: 'refused', error: outcome.error })
  }

  const verifyLibrary = async () => {
    setSheet({ verify: 'starting' })
    const outcome = await app.operations.verifyLibrary()
    setSheet({ verify: outcome.ok ? 'started' : 'idle' })
    if (!outcome.ok) setFileError(outcome.error)
  }

  const versionLine = (version: string | null) => version ?? t('sheet.unknown')
  const element: Property[] = [
    { id: 'id', label: t('sheet.fields.id'), value: record.id, mono: true },
    { id: 'key', label: t('sheet.fields.key'), value: record.key, mono: true },
    {
      id: 'variant',
      label: t('sheet.fields.variant'),
      value: variantText(t, record.variant),
      mono: record.variant !== null,
    },
    ...(asset.name === record.names.en_us
      ? []
      : [{ id: 'english', label: t('sheet.fields.english'), value: record.names.en_us }]),
    { id: 'type', label: t('sheet.fields.type'), value: t(`values.types.${record.type}`) },
    { id: 'render', label: t('sheet.fields.render'), value: t(`values.renders.${record.render}`) },
    { id: 'category', label: t('sheet.fields.category'), value: t(`values.categories.${record.category}`) },
    {
      id: 'tabs',
      label: t('sheet.fields.tabs'),
      value:
        record.creative === null
          ? t('sheet.notApplicable')
          : record.creative.tabs.length === 0
            ? t('sheet.noTab')
            : formatList(language, record.creative.tabs),
    },
    {
      id: 'stack',
      label: t('sheet.fields.stack'),
      value: record.maxStackSize === null ? t('sheet.notApplicable') : formatNumber(language, record.maxStackSize),
      numeric: record.maxStackSize !== null,
    },
    {
      id: 'size',
      label: t('sheet.fields.size'),
      value: t('sheet.pixels', { width: record.width, height: record.height }),
      numeric: true,
    },
    ...(record.entity === null
      ? []
      : [
          { id: 'group', label: t('sheet.fields.entityGroup'), value: t(`values.entityGroups.${record.entity.group}`) },
          { id: 'camera', label: t('sheet.fields.camera'), value: t(`collections:camera.${record.entity.camera}`) },
        ]),
  ]
  const versions: Property[] = [
    {
      id: 'collection',
      label: t('sheet.fields.collection'),
      value: t('sheet.collectionLine', { name: collection.name, version: collection.minecraftVersion }),
    },
    { id: 'rendered', label: t('sheet.fields.renderedWith'), value: record.renderedWith, mono: true },
    { id: 'verified', label: t('sheet.fields.verifiedWith'), value: record.verifiedWith, mono: true },
    {
      id: 'added',
      label: t('sheet.fields.addedIn'),
      value:
        asset.addedAt === null
          ? versionLine(record.addedIn)
          : t('sheet.addedLine', { version: versionLine(record.addedIn), date: formatDate(language, asset.addedAt) }),
    },
    { id: 'updated', label: t('sheet.fields.updatedIn'), value: record.updatedIn ?? t('sheet.never') },
    ...(record.removedIn === null
      ? []
      : [{ id: 'removed', label: t('sheet.fields.removedIn'), value: record.removedIn, mono: true }]),
  ]
  // Wave U7 (D-237): where the image comes from. A reason from the resource graph names paths without
  // spaces: they break at their separators only.
  const provenance: Property[] = provenanceRows(t, language, asset.provenance).map((row) => ({
    id: row.id,
    label: row.label,
    value: row.id === 'reason' ? <BreakableProse text={row.value} /> : row.value,
    ...(row.mono === true ? { mono: true } : {}),
  }))
  const legacy: Property[] =
    record.legacy === null
      ? []
      : [
          { id: 'numeric', label: t('sheet.fields.numericId'), value: String(record.legacy.numericId), mono: true },
          { id: 'meta', label: t('sheet.fields.meta'), value: String(record.legacy.meta), mono: true },
          { id: 'unlocalized', label: t('sheet.fields.unlocalized'), value: record.legacy.unlocalizedName, mono: true },
        ]
  const fingerprints: Property[] = [
    { id: 'sha', label: t('sheet.fields.sha256'), value: <Hash value={record.sha256} /> },
    { id: 'pixels', label: t('sheet.fields.pixelHash'), value: <Hash value={record.pixelHash} /> },
    {
      id: 'source',
      label: t('sheet.fields.fingerprint'),
      value: asset.fingerprint === null ? t('sheet.noFingerprint') : <Hash value={asset.fingerprint} />,
    },
  ]
  const group = asset.variants.find((variant) => variant.key === record.key)?.group ?? null

  const badges =
    record.status === 'removed' || collection.frozen ? (
      <div className="mas-explorer-sheet__badges">
        {record.status === 'removed' ? (
          <StatusBadge status="removed">
            {t('sheet.removed', { version: record.removedIn ?? collection.minecraftVersion })}
          </StatusBadge>
        ) : null}
        {collection.frozen ? <StatusBadge status="frozen">{t('sheet.frozen')}</StatusBadge> : null}
      </div>
    ) : null
  const copiedText =
    copied === 'id'
      ? t('sheet.copiedId')
      : copied === 'key'
        ? t('sheet.copiedKey')
        : copied === 'failed'
          ? t('sheet.copyFailed')
          : null

  const preview = (
    <div className="mas-explorer-preview">
      <ImageViewer src={src} alt={asset.name} missingLabel={t('sheet.fileMissing')} />
      {badges}
      <div className="mas-page__actions">
        <Button size="sm" variant="secondary" icon={ClipboardCopy} onClick={() => void copy('id')}>
          {t('sheet.copyId')}
        </Button>
        <Button size="sm" variant="secondary" icon={ClipboardCopy} onClick={() => void copy('key')}>
          {t('sheet.copyKey')}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          icon={ExternalLink}
          disabled={!asset.fileExists}
          onClick={() => void openImage('LIBRARY', record.path, 'open')}
        >
          {t('sheet.openFile')}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          icon={FolderOpen}
          disabled={!asset.fileExists}
          onClick={() => void openImage('LIBRARY', record.path, 'reveal')}
        >
          {t('sheet.openFolder')}
        </Button>
        {/* Always there, so that it is announced; empty, it takes no line of the preview. */}
        <p className="mas-page__muted mas-explorer-preview__status" role="status">
          {copiedText}
        </p>
      </div>
      {fileError === null ? null : (
        <ErrorState size="inline" title={t('sheet.fileFailed')} {...errorProps(i18n, fileError)} />
      )}
    </div>
  )

  return (
    <Inspector title={asset.name} onClose={onClose} pinned={preview} pinRef={pinRef}>
      <div className="mas-explorer-sheet">
        {asset.fileExists ? null : (
          <Banner
            tone="warning"
            heading={t('sheet.missingHeading')}
            actions={
              <Button
                size="sm"
                variant="secondary"
                icon={ShieldCheck}
                loading={verifyState === 'starting'}
                disabled={verifyState === 'started'}
                onClick={() => void verifyLibrary()}
              >
                {t('missing.verify')}
              </Button>
            }
          >
            <p>{t('sheet.missingBody')}</p>
            {verifyState === 'started' ? <p role="status">{t('missing.started')}</p> : null}
          </Banner>
        )}

        <InspectorSection title={t('sheet.sections.element')}>
          <PropertyList items={element} />
        </InspectorSection>
        <InspectorSection title={t('sheet.sections.versions')}>
          <PropertyList items={versions} />
        </InspectorSection>
        <InspectorSection title={t('sheet.sections.provenance')}>
          <PropertyList items={provenance} />
        </InspectorSection>
        {legacy.length === 0 ? null : (
          <InspectorSection title={t('sheet.sections.legacy')}>
            <PropertyList items={legacy} />
          </InspectorSection>
        )}
        <InspectorSection title={t('sheet.sections.fingerprints')}>
          <PropertyList items={fingerprints} />
        </InspectorSection>

        {asset.archived.length === 0 ? null : (
          <InspectorSection title={t('sheet.sections.archived')}>
            <ul className="mas-explorer-sheet__archived">
              {asset.archived.map((entry) => {
                const image = archivedImage(entry.path)
                return (
                  <li key={entry.path}>
                    <span>{t('sheet.archivedIn', { version: entry.version })}</span>
                    {image === null ? null : (
                      <Button
                        size="sm"
                        variant="quiet"
                        icon={ExternalLink}
                        onClick={() => void openImage(image.area, image.path, 'open')}
                      >
                        {t('sheet.openArchived')}
                      </Button>
                    )}
                  </li>
                )
              })}
            </ul>
          </InspectorSection>
        )}

        {asset.variants.length > 1 ? (
          <Variants asset={asset} onShowGroup={group === null ? null : () => onShowGroup(group)} />
        ) : null}

        <InspectorSection title={t('sheet.sections.regenerate')}>
          {block === null ? (
            <p className="mas-page__muted">{t('sheet.regenerate.explain', { version: collection.minecraftVersion })}</p>
          ) : (
            <p className="mas-page__muted">
              {t(`sheet.regenerate.blocked.${block}`)}
              {block === 'other' && asset.regenerateUnavailable !== null ? (
                <>
                  {' '}
                  <span className="mas-page__mono">{breakable(asset.regenerateUnavailable)}</span>
                </>
              ) : null}
            </p>
          )}
          <div className="mas-page__actions">
            <Button
              size="sm"
              variant="secondary"
              icon={RefreshCw}
              disabled={block !== null || regeneration.state === 'started'}
              loading={regeneration.state === 'starting'}
              onClick={() => setRegeneration({ state: 'confirming' })}
            >
              {t('sheet.regenerate.action')}
            </Button>
          </div>
          {regeneration.state === 'started' ? (
            <Banner
              tone="info"
              heading={t('sheet.regenerate.startedHeading')}
              actions={
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    navigation.navigate({
                      screen: 'update-review',
                      collectionId: collection.id,
                      elementKey: record.key,
                    })
                  }
                >
                  {t('sheet.regenerate.review')}
                </Button>
              }
            >
              <p>{t('sheet.regenerate.startedBody')}</p>
            </Banner>
          ) : null}
          {regeneration.state === 'refused' ? (
            <ErrorState size="inline" title={t('sheet.regenerate.refused')} {...errorProps(i18n, regeneration.error)} />
          ) : null}
        </InspectorSection>

        <OtherVersions asset={asset} />

        <ConfirmDialog
          open={regeneration.state === 'confirming' || regeneration.state === 'starting'}
          title={t('sheet.regenerate.confirmTitle', { name: asset.name })}
          description={t('sheet.regenerate.confirmBody', { version: collection.minecraftVersion })}
          affects={[t('sheet.regenerate.affects.render'), t('sheet.regenerate.affects.staging')]}
          untouched={[t('sheet.regenerate.untouched.image'), t('sheet.regenerate.untouched.others')]}
          confirmLabel={t('sheet.regenerate.confirm')}
          busy={regeneration.state === 'starting'}
          onConfirm={() => void regenerate()}
          onCancel={() => setRegeneration({ state: 'idle' })}
        />
      </div>
    </Inspector>
  )
}

/**
 * The pinned preview measures what it holds besides its image (head, actions, an error) and gives it
 * to its CSS (--mas-explorer-pin-rest): the image takes what the window leaves, so that the block
 * always fits between the context bar and the activity band (explorer.css).
 */
function useImageRoom(): RefObject<HTMLDivElement | null> {
  const pin = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const block = pin.current
    if (block === null) return undefined
    const measure = (): void => {
      const stage = block.querySelector('.mas-zoom-stage')
      if (!(stage instanceof HTMLElement)) return
      const rest = Math.ceil(block.getBoundingClientRect().height - stage.getBoundingClientRect().height)
      const value = `${Math.max(0, rest)}px`
      if (block.style.getPropertyValue('--mas-explorer-pin-rest') !== value) {
        block.style.setProperty('--mas-explorer-pin-rest', value)
      }
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(block)
    return () => observer.disconnect()
  }, [])
  return pin
}

function Variants({
  asset,
  onShowGroup,
}: {
  readonly asset: ExplorerAsset
  readonly onShowGroup: (() => void) | null
}) {
  const { t } = useTranslation('explorer')
  const app = useAppState()
  const navigation = useNavigation()
  const { collection, record, variants } = asset
  const { variantsPage: page, comparing } = useStore(app.explorer, (state) => state.sheet)
  const setPage = (next: number) => app.explorer.updateSheet(record.key, { variantsPage: next })
  const pageCount = Math.max(1, Math.ceil(variants.length / VARIANTS_PER_PAGE))
  const current = Math.min(page, pageCount)
  const shown = variants.slice((current - 1) * VARIANTS_PER_PAGE, current * VARIANTS_PER_PAGE)
  useWantThumbnails(
    shown.map((variant) => ({ collectionId: collection.id, sha256: variant.sha256 })),
    'variants',
  )
  const { viewOf } = useThumbnails()

  const choose = (key: string) => {
    if (!comparing) {
      void app.explorer.select(key)
      return
    }
    if (key === record.key) return
    navigation.navigate({
      screen: 'compare',
      left: { collectionId: collection.id, key: record.key },
      right: { collectionId: collection.id, key },
    })
  }

  return (
    <InspectorSection
      title={t('sheet.variants.title', {
        count: variants.length,
      })}
    >
      <p className="mas-page__muted" role="status">
        {comparing ? t('sheet.variants.pick') : t('sheet.variants.explain')}
      </p>
      <ul className="mas-explorer-variants">
        {shown.map((variant) => {
          const own = variant.key === record.key
          return (
            <li key={variant.key}>
              <button
                type="button"
                className="mas-explorer-variants__button"
                aria-pressed={own}
                aria-label={t('sheet.variants.choose', { variant: variantText(t, variant.variant) })}
                disabled={comparing && own}
                onClick={() => choose(variant.key)}
              >
                <ItemThumbnail
                  item={{ ...variant, name: variantText(t, variant.variant) }}
                  view={viewOf({ collectionId: collection.id, sha256: variant.sha256 })}
                  size="sm"
                  selected={own}
                  showVariants={false}
                />
              </button>
            </li>
          )
        })}
      </ul>
      {pageCount > 1 ? (
        <Pagination
          page={current}
          pageCount={pageCount}
          onChange={setPage}
          label={t('sheet.variants.pages')}
          totalItems={variants.length}
          pageSize={VARIANTS_PER_PAGE}
        />
      ) : null}
      <div className="mas-page__actions">
        <Button
          size="sm"
          variant={comparing ? 'primary' : 'secondary'}
          icon={GitCompareArrows}
          onClick={() => app.explorer.updateSheet(record.key, { comparing: !comparing })}
        >
          {comparing ? t('sheet.variants.stopCompare') : t('sheet.variants.compare')}
        </Button>
        {onShowGroup === null ? null : (
          <Button size="sm" variant="quiet" icon={LayoutGrid} onClick={onShowGroup}>
            {t('sheet.showGroup')}
          </Button>
        )}
      </div>
    </InspectorSection>
  )
}
