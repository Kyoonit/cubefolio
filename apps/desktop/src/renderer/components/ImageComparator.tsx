// Two images of one element compared (docs/UI_DESIGN.md, section 6, Updates and Explorer): side by
// side, one over the other with a slider, blinking from one to the other, or as a coloured map of
// what differs. One zoom for all the stages: they move together. The count of pixels that differ is
// always said, with the metadata of both images and, when given, why they differ.
//
// Sizes that differ are shown at the same size (each image fits the larger frame) and the note says
// so; the difference is counted at the smaller size, the larger image reduced to it (nearest pixel).
//
// The images on screen are loaded as any image. The analysis loads them again with
// `crossOrigin="anonymous"` to read their pixels (imagePixels.ts); if that is refused, the count is
// said to be unavailable: never guessed.
import {
  Blend,
  Columns2,
  Diff,
  FolderOpen,
  ImageOff,
  Pause,
  Play,
  SquareSplitHorizontal,
  TriangleAlert,
} from 'lucide-react'
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formatBytes } from '../shell/format.ts'
import { prefersReducedMotion } from '../styles/motion.ts'
import { Button } from './Button.tsx'
import { classNames } from './classNames.ts'
import { Icon } from './Icon.tsx'
import {
  compareImages,
  DEFAULT_PALETTE,
  parseCssColour,
  shortHash,
  type DiffPalette,
  type ImageDifference,
  type PixelImage,
} from './imageDiff.ts'
import { loadPixels } from './imagePixels.ts'
import { PropertyList, type Property } from './PropertyList.tsx'
import { SegmentedControl } from './SegmentedControl.tsx'
import { useShortcuts, type ShortcutHandler } from './shortcuts.ts'
import { Spinner } from './Spinner.tsx'
import { stageProps, stageTransform, useZoomPan, type ZoomPan } from './useZoomPan.ts'
import { ZoomControls } from './ZoomControls.tsx'
import { type Size } from './zoomLogic.ts'

export type CompareMode = 'side' | 'overlay' | 'blink' | 'difference'

export const COMPARE_MODES: readonly CompareMode[] = ['side', 'overlay', 'blink', 'difference']

const MODE_ICON = { side: Columns2, overlay: SquareSplitHorizontal, blink: Blend, difference: Diff } as const

/** Intervals offered to the blink mode, in milliseconds. */
export const BLINK_INTERVALS = ['250', '500', '1000'] as const
type BlinkInterval = (typeof BLINK_INTERVALS)[number]

export interface ComparedImage {
  /** The image; null when this side has none (an element added or removed). */
  readonly src: string | null
  /** Names the side ("Before", "Collection 26.1"). */
  readonly label: string
  readonly version?: string | undefined
  /** Weight of the file, in bytes. */
  readonly bytes?: number | undefined
  /** SHA-256 of the file (hexadecimal); shown short. */
  readonly sha256?: string | undefined
  /** Opens the file in the system (shown as a button when given). */
  readonly onOpenFile?: (() => void) | undefined
}

export interface ImageComparatorProps {
  readonly before: ComparedImage
  readonly after: ComparedImage
  /** The element compared (text alternative of both images). */
  readonly name: string
  /** Why the two differ, when known. */
  readonly reason?: string | undefined
  readonly initialMode?: CompareMode
  readonly className?: string
  /**
   * Whether the keys of the comparator are listened to on the whole window (one comparator per
   * screen): 1 to 4 change the mode, + and - zoom, 0 fits the image again (COMPARATOR_KEYS).
   */
  readonly shortcuts?: boolean
}

/** The keys of the comparator: the modes in their order, then the zoom (shell/shortcutList.ts lists them). */
export const COMPARATOR_KEYS = { modes: ['1', '2', '3', '4'], zoomIn: '+', zoomOut: '-', fit: '0' } as const

/**
 * The same keys on a French keyboard (AZERTY) without Shift: the digit row gives "&", "é", "\"",
 * "'" and "à" for 1 to 4 and 0 ("-" is already the key of 6, "+" comes with Shift as elsewhere).
 */
export const COMPARATOR_KEY_ALIASES = { modes: ['&', 'é', '"', "'"], fit: 'à' } as const

export function ImageComparator(props: ImageComparatorProps) {
  const [mode, setMode] = useState<CompareMode>(props.initialMode ?? 'side')
  // A new pair starts fitted, with its own loads and count; the mode stays.
  return (
    <ComparatorBody
      key={`${props.before.src ?? ''}\n${props.after.src ?? ''}`}
      {...props}
      mode={mode}
      onMode={setMode}
    />
  )
}

type Load =
  { readonly state: 'loading' } | { readonly state: 'ready'; readonly size: Size } | { readonly state: 'error' }

const MISSING: Load = { state: 'error' }
const LOADING: Load = { state: 'loading' }

/** The size of the image at `src`, read apart from the images drawn (every mode needs it). */
function useImageSize(src: string | null): Load | null {
  const [load, setLoad] = useState<Load>(LOADING)
  useEffect(() => {
    if (src === null) return
    let live = true
    const image = new Image()
    image.decoding = 'async'
    image.src = src
    image
      .decode()
      .then(() => {
        if (live) setLoad({ state: 'ready', size: { width: image.naturalWidth, height: image.naturalHeight } })
      })
      .catch(() => {
        if (live) setLoad(MISSING)
      })
    return () => {
      live = false
    }
  }, [src])
  return src === null ? null : load
}

type Analysis = { readonly state: 'ready'; readonly difference: ImageDifference } | { readonly state: 'unreadable' }

function transparent(size: PixelImage): PixelImage {
  return { width: size.width, height: size.height, data: new Uint8ClampedArray(size.width * size.height * 4) }
}

/** The palette of the difference map: the colours of the theme for new, removed and changed. */
function themePalette(element: Element | null): DiffPalette {
  if (element === null) return DEFAULT_PALETTE
  const style = getComputedStyle(element)
  return {
    added: parseCssColour(style.getPropertyValue('--mas-new')) ?? DEFAULT_PALETTE.added,
    removed: parseCssColour(style.getPropertyValue('--mas-removed')) ?? DEFAULT_PALETTE.removed,
    changed: parseCssColour(style.getPropertyValue('--mas-changed')) ?? DEFAULT_PALETTE.changed,
  }
}

interface BodyProps extends ImageComparatorProps {
  readonly mode: CompareMode
  readonly onMode: (mode: CompareMode) => void
}

function ComparatorBody({ before, after, name, reason, mode, onMode, className, shortcuts }: BodyProps) {
  const { t, i18n } = useTranslation('components')
  const root = useRef<HTMLElement>(null)
  const beforeLoad = useImageSize(before.src)
  const afterLoad = useImageSize(after.src)
  const [analysis, setAnalysis] = useState<Analysis | null>(null)

  const beforeSize = beforeLoad?.state === 'ready' ? beforeLoad.size : null
  const afterSize = afterLoad?.state === 'ready' ? afterLoad.size : null
  const frame: Size | null =
    beforeSize !== null && afterSize !== null
      ? { width: Math.max(beforeSize.width, afterSize.width), height: Math.max(beforeSize.height, afterSize.height) }
      : (beforeSize ?? afterSize)
  const loading = beforeLoad?.state === 'loading' || afterLoad?.state === 'loading'
  const ready = frame !== null && !loading
  const zoom = useZoomPan(ready ? frame : null)
  const { surfaceRef } = zoom
  const keys: Record<string, ShortcutHandler> = {
    [COMPARATOR_KEYS.zoomIn]: zoom.zoomIn,
    [COMPARATOR_KEYS.zoomOut]: zoom.zoomOut,
    [COMPARATOR_KEYS.fit]: zoom.recentre,
    [COMPARATOR_KEY_ALIASES.fit]: zoom.recentre,
  }
  COMPARE_MODES.forEach((value, index) => {
    for (const key of [COMPARATOR_KEYS.modes[index], COMPARATOR_KEY_ALIASES.modes[index]]) {
      if (key !== undefined) keys[key] = () => onMode(value)
    }
  })
  useShortcuts(keys, { enabled: shortcuts === true && ready })
  const setRoot = useCallback(
    (element: HTMLElement | null) => {
      root.current = element
      surfaceRef(element)
    },
    [surfaceRef],
  )

  // The analysis: both images' pixels, compared at the smaller size. A side without image counts
  // as transparent (everything on the other side is then added or removed).
  useEffect(() => {
    if (before.src === null && after.src === null) return
    const controller = new AbortController()
    const read = (src: string | null) => (src === null ? null : loadPixels(src, controller.signal))
    Promise.all([read(before.src), read(after.src)])
      .then(([first, second]) => {
        if (controller.signal.aborted) return
        const left = first ?? (second === null ? null : transparent(second))
        const right = second ?? (first === null ? null : transparent(first))
        if (left === null || right === null) return
        const difference = compareImages(left, right, { palette: themePalette(root.current) })
        setAnalysis({ state: 'ready', difference })
      })
      .catch(() => {
        if (!controller.signal.aborted) setAnalysis({ state: 'unreadable' })
      })
    return () => controller.abort()
  }, [before.src, after.src])

  const difference = analysis?.state === 'ready' ? analysis.difference : null
  const number = new Intl.NumberFormat(i18n.language)
  const dimensions = (size: Size) =>
    t('compare.dimensionsValue', { width: number.format(size.width), height: number.format(size.height) })
  const scaled =
    beforeSize !== null &&
    afterSize !== null &&
    (beforeSize.width !== afterSize.width || beforeSize.height !== afterSize.height)

  const modeOptions = COMPARE_MODES.map((value) => ({
    value,
    label: t(`compare.modes.${value}`),
    icon: MODE_ICON[value],
  }))

  return (
    <section
      ref={setRoot}
      className={classNames('mas-compare', className)}
      aria-label={t('compare.label', { name })}
      data-mode={mode}
    >
      <div className="mas-compare__toolbar">
        <SegmentedControl label={t('compare.mode')} value={mode} options={modeOptions} onChange={onMode} size="sm" />
        <ZoomControls zoom={zoom} disabled={!ready} />
      </div>
      {reason === undefined || reason === '' ? null : (
        <p className="mas-compare__reason">
          <span className="mas-compare__reason-label">{t('compare.reason')}</span> <span>{reason}</span>
        </p>
      )}
      {mode === 'side' ? (
        <div className="mas-compare__panes">
          <Pane image={before} load={beforeLoad} name={name} frame={frame} zoom={zoom} ready={ready} measured />
          <Pane image={after} load={afterLoad} name={name} frame={frame} zoom={zoom} ready={ready} measured={false} />
        </div>
      ) : mode === 'overlay' ? (
        <Overlay before={before} after={after} name={name} frame={frame} zoom={zoom} ready={ready} />
      ) : mode === 'blink' ? (
        <Blink before={before} after={after} name={name} frame={frame} zoom={zoom} ready={ready} />
      ) : (
        <DifferenceMap analysis={analysis} frame={frame} zoom={zoom} ready={ready} name={name} />
      )}
      <p className="mas-compare__count mas-num" data-compare-count={difference?.different}>
        {analysis === null ? (
          t('compare.counting')
        ) : analysis.state === 'unreadable' ? (
          t('compare.unreadable')
        ) : analysis.difference.different === 0 ? (
          t('compare.identical', { total: number.format(analysis.difference.total) })
        ) : (
          <>
            <span className="mas-compare__count-total">
              {t('compare.count', {
                count: analysis.difference.different,
                total: number.format(analysis.difference.total),
              })}
            </span>{' '}
            <span>
              {t('compare.breakdown', {
                added: number.format(analysis.difference.added),
                removed: number.format(analysis.difference.removed),
                changed: number.format(analysis.difference.changed),
              })}
            </span>
          </>
        )}
      </p>
      {scaled ? (
        <p className="mas-compare__note" data-compare-scaled="">
          {t('compare.scaled', {
            before: dimensions(beforeSize),
            after: dimensions(afterSize),
            size: dimensions(
              difference ?? {
                width: Math.min(beforeSize.width, afterSize.width),
                height: Math.min(beforeSize.height, afterSize.height),
              },
            ),
          })}
        </p>
      ) : null}
      <div className="mas-compare__meta">
        <Metadata image={before} load={beforeLoad} dimensions={dimensions} language={i18n.language} />
        <Metadata image={after} load={afterLoad} dimensions={dimensions} language={i18n.language} />
      </div>
    </section>
  )
}

interface LayerProps {
  readonly src: string
  readonly alt: string
  readonly frame: Size
  readonly zoom: ZoomPan
  /** Size of this image, to draw it pixelated when it is enlarged. */
  readonly natural: Size | null
  readonly hidden?: boolean
}

/** One image placed in its stage: it fills the frame (contain), the frame follows the zoom. */
function Layer({ src, alt, frame, zoom, natural, hidden = false }: LayerProps) {
  const fill = natural === null ? 1 : Math.min(frame.width / natural.width, frame.height / natural.height)
  return (
    <img
      className="mas-zoom-stage__layer mas-zoom-stage__layer--contain"
      src={src}
      alt={alt}
      draggable={false}
      decoding="async"
      hidden={hidden}
      data-enlarged={zoom.view.scale * fill > 1 || undefined}
      style={{ inlineSize: `${frame.width}px`, blockSize: `${frame.height}px`, transform: stageTransform(zoom.view) }}
    />
  )
}

/** What a stage says over itself while it has nothing to show. */
function StageStatus({ load, missing }: { readonly load: Load | null; readonly missing: string }) {
  const { t } = useTranslation('components')
  if (load?.state === 'ready') return null
  const status = load === null ? 'missing' : load.state === 'loading' ? 'loading' : 'error'
  return (
    <p className="mas-viewer__status" role="status" data-status={status}>
      {status === 'loading' ? (
        <Spinner size="md" />
      ) : (
        <Icon icon={status === 'error' ? TriangleAlert : ImageOff} size="lg" />
      )}
      <span>{status === 'loading' ? t('viewer.loading') : status === 'error' ? t('viewer.error') : missing}</span>
    </p>
  )
}

interface PaneProps {
  readonly image: ComparedImage
  readonly load: Load | null
  readonly name: string
  readonly frame: Size | null
  readonly zoom: ZoomPan
  readonly ready: boolean
  readonly measured: boolean
}

function Pane({ image, load, name, frame, zoom, ready, measured }: PaneProps) {
  const { t } = useTranslation('components')
  const placed = ready && frame !== null && zoom.stage !== null && image.src !== null && load?.state === 'ready'
  return (
    <figure className="mas-compare__pane">
      <figcaption className="mas-compare__caption">{image.label}</figcaption>
      <div className="mas-viewer__frame">
        <div className="mas-zoom-stage mas-checkerboard" {...stageProps(zoom, ready, measured)}>
          {placed ? (
            <Layer
              src={image.src}
              alt={t('compare.imageAlt', { name, side: image.label })}
              frame={frame}
              zoom={zoom}
              natural={load.size}
            />
          ) : null}
        </div>
        <StageStatus load={load} missing={t('compare.absent', { side: image.label })} />
      </div>
    </figure>
  )
}

interface SingleStageProps {
  readonly before: ComparedImage
  readonly after: ComparedImage
  readonly name: string
  readonly frame: Size | null
  readonly zoom: ZoomPan
  readonly ready: boolean
}

/** The labels of the two sides over a single stage: the before on the left, the after on the right. */
function Sides({
  before,
  after,
  shown,
}: {
  readonly before: string
  readonly after: string
  readonly shown?: 'before' | 'after'
}) {
  return (
    <p className="mas-compare__sides">
      <span data-shown={shown === undefined || shown === 'before' ? '' : undefined}>{before}</span>
      <span data-shown={shown === undefined || shown === 'after' ? '' : undefined}>{after}</span>
    </p>
  )
}

function Overlay({ before, after, name, frame, zoom, ready }: SingleStageProps) {
  const { t } = useTranslation('components')
  const [position, setPosition] = useState(50)
  const placed = ready && frame !== null && zoom.stage !== null
  return (
    <div className="mas-compare__single">
      <Sides before={before.label} after={after.label} />
      <div className="mas-viewer__frame">
        <div className="mas-zoom-stage mas-checkerboard" {...stageProps(zoom, ready, true)}>
          {placed && before.src !== null ? (
            <Layer
              src={before.src}
              alt={t('compare.imageAlt', { name, side: before.label })}
              frame={frame}
              zoom={zoom}
              natural={null}
            />
          ) : null}
          {placed && after.src !== null ? (
            <div className="mas-compare__clip" style={{ clipPath: `inset(0 0 0 ${position}%)` }}>
              <Layer
                src={after.src}
                alt={t('compare.imageAlt', { name, side: after.label })}
                frame={frame}
                zoom={zoom}
                natural={null}
              />
            </div>
          ) : null}
          <span className="mas-compare__divider" style={{ left: `${position}%` }} aria-hidden="true" />
        </div>
        {ready ? null : <StageStatus load={frame === null ? MISSING : LOADING} missing="" />}
      </div>
      <label className="mas-compare__slider">
        <span className="mas-compare__slider-label">{t('compare.divider')}</span>
        <input
          type="range"
          className="mas-compare__range"
          min={0}
          max={100}
          step={1}
          value={position}
          disabled={!ready}
          aria-valuetext={t('compare.dividerValue', { value: position })}
          onChange={(event) => setPosition(Number(event.target.value))}
        />
      </label>
    </div>
  )
}

function Blink({ before, after, name, frame, zoom, ready }: SingleStageProps) {
  const { t, i18n } = useTranslation('components')
  // Blinking is motion: under reduced motion it waits for the user to start it.
  const [playing, setPlaying] = useState(() => !prefersReducedMotion())
  const [blinkInterval, setBlinkInterval] = useState<BlinkInterval>('500')
  const [shown, setShown] = useState<'before' | 'after'>('before')
  useEffect(() => {
    if (!playing || !ready) return
    const timer = window.setInterval(
      () => setShown((side) => (side === 'before' ? 'after' : 'before')),
      Number(blinkInterval),
    )
    return () => window.clearInterval(timer)
  }, [playing, ready, blinkInterval])
  const seconds = new Intl.NumberFormat(i18n.language, { style: 'unit', unit: 'second', unitDisplay: 'short' })
  const placed = ready && frame !== null && zoom.stage !== null
  const current = shown === 'before' ? before : after
  return (
    <div className="mas-compare__single">
      <Sides before={before.label} after={after.label} shown={shown} />
      <div className="mas-viewer__frame">
        <div className="mas-zoom-stage mas-checkerboard" {...stageProps(zoom, ready, true)} data-blink={shown}>
          {placed && before.src !== null ? (
            <Layer
              src={before.src}
              alt={t('compare.imageAlt', { name, side: before.label })}
              frame={frame}
              zoom={zoom}
              natural={null}
              hidden={shown !== 'before'}
            />
          ) : null}
          {placed && after.src !== null ? (
            <Layer
              src={after.src}
              alt={t('compare.imageAlt', { name, side: after.label })}
              frame={frame}
              zoom={zoom}
              natural={null}
              hidden={shown !== 'after'}
            />
          ) : null}
        </div>
        {ready ? null : <StageStatus load={frame === null ? MISSING : LOADING} missing="" />}
      </div>
      <div className="mas-compare__blinkbar">
        <Button
          size="sm"
          variant="secondary"
          icon={playing ? Pause : Play}
          disabled={!ready}
          onClick={() => setPlaying((value) => !value)}
        >
          {playing ? t('compare.pause') : t('compare.play')}
        </Button>
        <SegmentedControl
          label={t('compare.interval')}
          size="sm"
          value={blinkInterval}
          options={BLINK_INTERVALS.map((value) => ({ value, label: seconds.format(Number(value) / 1000) }))}
          onChange={setBlinkInterval}
          disabled={!ready}
        />
        <p className="mas-compare__showing">{t('compare.showing', { side: current.label })}</p>
      </div>
    </div>
  )
}

interface DifferenceMapProps {
  readonly analysis: Analysis | null
  readonly frame: Size | null
  readonly zoom: ZoomPan
  readonly ready: boolean
  readonly name: string
}

function DifferenceMap({ analysis, frame, zoom, ready, name }: DifferenceMapProps) {
  const { t } = useTranslation('components')
  const difference = analysis?.state === 'ready' ? analysis.difference : null
  const draw = useCallback(
    (canvas: HTMLCanvasElement | null) => {
      if (canvas === null || difference === null) return
      canvas.width = difference.width
      canvas.height = difference.height
      const context = canvas.getContext('2d')
      if (context === null) return
      const pixels = context.createImageData(difference.width, difference.height)
      pixels.data.set(difference.image)
      context.putImageData(pixels, 0, 0)
    },
    [difference],
  )
  const placed = ready && frame !== null && zoom.stage !== null && difference !== null
  let status: ReactNode = null
  if (!ready) status = <StageStatus load={frame === null ? MISSING : LOADING} missing="" />
  else if (analysis === null) status = <StageStatus load={LOADING} missing="" />
  else if (analysis.state === 'unreadable')
    status = (
      <p className="mas-viewer__status" role="status" data-status="error">
        <Icon icon={TriangleAlert} size="lg" />
        <span>{t('compare.unreadable')}</span>
      </p>
    )
  return (
    <div className="mas-compare__single">
      <div className="mas-viewer__frame">
        <div className="mas-zoom-stage mas-checkerboard" {...stageProps(zoom, ready, true)}>
          {placed ? (
            <canvas
              ref={draw}
              className="mas-zoom-stage__layer mas-zoom-stage__layer--contain"
              role="img"
              aria-label={t('compare.mapAlt', { name })}
              data-enlarged=""
              style={{
                inlineSize: `${frame.width}px`,
                blockSize: `${frame.height}px`,
                transform: stageTransform(zoom.view),
              }}
            />
          ) : null}
        </div>
        {status}
      </div>
      <ul className="mas-compare__legend" aria-label={t('compare.legend.label')}>
        {(['added', 'removed', 'changed', 'same'] as const).map((kind) => (
          <li key={kind} className="mas-compare__legend-item">
            <span className={`mas-compare__swatch mas-compare__swatch--${kind}`} aria-hidden="true" />
            <span>{t(`compare.legend.${kind}`)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

interface MetadataProps {
  readonly image: ComparedImage
  readonly load: Load | null
  readonly dimensions: (size: Size) => string
  readonly language: string
}

function Metadata({ image, load, dimensions, language }: MetadataProps) {
  const { t } = useTranslation('components')
  const unknown = t('compare.unknown')
  const items: Property[] = [
    { id: 'version', label: t('compare.version'), value: image.version ?? unknown },
    {
      id: 'dimensions',
      label: t('compare.dimensions'),
      value: load === null ? t('compare.none') : load.state === 'ready' ? dimensions(load.size) : unknown,
      numeric: true,
    },
    {
      id: 'weight',
      label: t('compare.weight'),
      value: image.bytes === undefined ? unknown : formatBytes(image.bytes, language),
      numeric: true,
    },
    {
      id: 'hash',
      label: t('compare.hash'),
      value: image.sha256 === undefined ? unknown : <span title={image.sha256}>{shortHash(image.sha256)}</span>,
      mono: image.sha256 !== undefined,
    },
  ]
  return (
    <div className="mas-compare__meta-side">
      <p className="mas-compare__meta-title">{image.label}</p>
      <PropertyList items={items} />
      {image.onOpenFile === undefined || image.src === null ? null : (
        <Button size="sm" variant="secondary" icon={FolderOpen} onClick={image.onOpenFile}>
          {t('compare.openFile')}
        </Button>
      )}
    </div>
  )
}
