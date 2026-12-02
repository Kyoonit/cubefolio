// One image at full resolution on the transparency checkerboard (docs/UI_DESIGN.md, section 6,
// Explorer, detail): it fits its stage, then zooms with the wheel (at the pointer), the buttons or a
// value, and moves with a drag. Moving is a transform of the image inside a stage that clips it:
// nothing scrolls. Enlarged past its own size, the image is drawn pixelated. Loading, missing and
// unreadable images are said over the stage, never left as an empty box.
import { ImageOff, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { classNames } from './classNames.ts'
import { Icon } from './Icon.tsx'
import { Spinner } from './Spinner.tsx'
import { stageProps, stageTransform, useZoomPan } from './useZoomPan.ts'
import { ZoomControls } from './ZoomControls.tsx'
import { type Size } from './zoomLogic.ts'

export interface ImageViewerProps {
  /** The image; null when there is none (removed element, absent version). */
  readonly src: string | null
  /** What the image shows (the element's name). */
  readonly alt: string
  /** What the viewer says when `src` is null; "No image" by default. */
  readonly missingLabel?: string | undefined
  readonly className?: string
}

export function ImageViewer(props: ImageViewerProps) {
  // A new image starts fitted, with its own load state.
  return <ImageViewerBody key={props.src ?? ''} {...props} />
}

function ImageViewerBody({ src, alt, missingLabel, className }: ImageViewerProps) {
  const { t } = useTranslation('components')
  const [natural, setNatural] = useState<Size | null>(null)
  const [failed, setFailed] = useState(false)
  const status = src === null ? 'missing' : failed ? 'error' : natural === null ? 'loading' : 'ready'
  const zoom = useZoomPan(status === 'ready' ? natural : null)
  const { surfaceRef } = zoom
  const placed = status === 'ready' && natural !== null && zoom.stage !== null
  return (
    <div className={classNames('mas-viewer', className)} ref={surfaceRef}>
      <ZoomControls zoom={zoom} disabled={status !== 'ready'} />
      <div className="mas-viewer__frame">
        <div className="mas-zoom-stage mas-checkerboard" {...stageProps(zoom, status === 'ready', true)}>
          {src === null || failed ? null : (
            <img
              className="mas-zoom-stage__layer"
              src={src}
              alt={alt}
              draggable={false}
              decoding="async"
              hidden={!placed}
              data-enlarged={zoom.view.scale > 1 || undefined}
              style={
                placed
                  ? {
                      inlineSize: `${natural.width}px`,
                      blockSize: `${natural.height}px`,
                      transform: stageTransform(zoom.view),
                    }
                  : undefined
              }
              onLoad={(event) => {
                const image = event.currentTarget
                setNatural({ width: image.naturalWidth, height: image.naturalHeight })
              }}
              onError={() => setFailed(true)}
            />
          )}
        </div>
        {status === 'ready' ? null : (
          <p className="mas-viewer__status" role="status" data-status={status}>
            {status === 'loading' ? (
              <Spinner size="md" />
            ) : (
              <Icon icon={status === 'error' ? TriangleAlert : ImageOff} size="lg" />
            )}
            <span>
              {status === 'loading'
                ? t('viewer.loading')
                : status === 'error'
                  ? t('viewer.error')
                  : (missingLabel ?? t('viewer.missing'))}
            </span>
          </p>
        )}
      </div>
    </div>
  )
}
