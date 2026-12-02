// A transparent image on a discreet checkerboard that follows the theme (docs/UI_DESIGN.md,
// section 4). The image keeps its proportions (contain) and is never shown beyond its box. When it
// is enlarged past its source size it is drawn pixelated, so pixels stay crisp; at or below its
// source size it is smoothed. The box shrinks with its container, never overflows it.
import { ImageOff } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { classNames } from './classNames.ts'
import { Icon } from './Icon.tsx'

export interface CheckerImageProps {
  readonly src: string
  /** What the image shows (the element's name); required, as for any image. */
  readonly alt: string
  /** Largest side of the box, in CSS pixels; the box is square and shrinks with its container. */
  readonly size?: number
  /** Filled by the caller when the source size is already known (asset index), else read on load. */
  readonly sourceSize?: { readonly width: number; readonly height: number }
  readonly className?: string
}

interface Size {
  readonly width: number
  readonly height: number
}

/** Whether an image of `source` shown inside a square box of `box` px is enlarged. */
export function isEnlarged(source: Size | null, box: number | null): boolean {
  if (source === null || box === null || source.width <= 0 || source.height <= 0) return false
  return Math.min(box / source.width, box / source.height) > 1
}

export function CheckerImage({ src, alt, size = 128, sourceSize, className }: CheckerImageProps) {
  const frame = useRef<HTMLSpanElement>(null)
  const [loaded, setLoaded] = useState<Size | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [box, setBox] = useState<number | null>(null)

  useEffect(() => {
    const element = frame.current
    if (element === null || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      if (entry !== undefined) setBox(entry.contentRect.width)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const source = sourceSize ?? loaded
  const broken = failed === src
  return (
    <span
      ref={frame}
      className={classNames('mas-checker', className)}
      style={{ maxInlineSize: `${size}px` }}
      data-broken={broken || undefined}
    >
      {broken ? (
        <span className="mas-checker__broken" role="img" aria-label={alt}>
          <Icon icon={ImageOff} size="lg" />
        </span>
      ) : (
        <img
          className="mas-checker__image"
          src={src}
          alt={alt}
          draggable={false}
          decoding="async"
          data-enlarged={isEnlarged(source, box) || undefined}
          onLoad={(event) => {
            const image = event.currentTarget
            setLoaded({ width: image.naturalWidth, height: image.naturalHeight })
          }}
          onError={() => setFailed(src)}
        />
      )}
    </span>
  )
}
