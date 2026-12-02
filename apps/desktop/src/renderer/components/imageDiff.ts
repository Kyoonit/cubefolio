// Pixel comparison of two images (the comparator's "difference" mode and its counter). Pure: the
// inputs are ImageData-like objects (width, height, RGBA bytes), so it runs in Node for the tests and
// in the window on what a canvas read. Two images of different sizes are compared at the smaller
// size: each one is resized there by nearest neighbour (no smoothing, no invented colour), and the
// result says which ones were scaled.
//
// A pixel is "added" when it is transparent before and visible after, "removed" the other way
// round, "changed" when both are visible and one channel differs by more than the threshold. Two
// fully transparent pixels are the same whatever their colour channels hold.

export interface PixelImage {
  readonly width: number
  readonly height: number
  /** RGBA, 4 bytes per pixel, row by row (ImageData.data). */
  readonly data: ArrayLike<number>
}

export interface Rgb {
  readonly r: number
  readonly g: number
  readonly b: number
}

/** The colours of the difference image; the comparator passes the theme's (new, removed, changed). */
export interface DiffPalette {
  readonly added: Rgb
  readonly removed: Rgb
  readonly changed: Rgb
}

export const DEFAULT_PALETTE: DiffPalette = {
  added: { r: 76, g: 154, b: 255 },
  removed: { r: 242, g: 112, b: 106 },
  changed: { r: 240, g: 180, b: 41 },
}

export const PIXEL_SAME = 0
export const PIXEL_ADDED = 1
export const PIXEL_REMOVED = 2
export const PIXEL_CHANGED = 3

export interface CompareOptions {
  /** Largest difference of one channel (0 to 255) still counted as equal; 0 by default. */
  readonly threshold?: number
  readonly palette?: DiffPalette
  /** Opacity (0 to 1) of the unchanged pixels drawn in grey behind the differences; 0.3 by default. */
  readonly context?: number
}

export interface ImageDifference {
  /** Size at which the images were compared: the smaller width and the smaller height. */
  readonly width: number
  readonly height: number
  /** Which images were resized to that size. */
  readonly scaled: { readonly before: boolean; readonly after: boolean }
  readonly total: number
  readonly different: number
  readonly added: number
  readonly removed: number
  readonly changed: number
  /** One value per pixel: PIXEL_SAME, PIXEL_ADDED, PIXEL_REMOVED or PIXEL_CHANGED. */
  readonly kinds: Uint8Array
  /** The difference image, RGBA, at the compared size. */
  readonly image: Uint8ClampedArray
}

function assertImage(image: PixelImage, name: string): void {
  if (!Number.isInteger(image.width) || !Number.isInteger(image.height) || image.width <= 0 || image.height <= 0)
    throw new RangeError(`${name}: invalid size ${image.width} × ${image.height}`)
  if (image.data.length !== image.width * image.height * 4)
    throw new RangeError(`${name}: ${image.data.length} bytes for ${image.width} × ${image.height} pixels`)
}

/** The image resized to `width` × `height` by nearest neighbour (the same object when it fits). */
export function resizeNearest(image: PixelImage, width: number, height: number): PixelImage {
  assertImage(image, 'image')
  if (image.width === width && image.height === height) return image
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y += 1) {
    const sourceY = Math.min(image.height - 1, Math.floor(((y + 0.5) * image.height) / height))
    for (let x = 0; x < width; x += 1) {
      const sourceX = Math.min(image.width - 1, Math.floor(((x + 0.5) * image.width) / width))
      const from = (sourceY * image.width + sourceX) * 4
      const to = (y * width + x) * 4
      for (let channel = 0; channel < 4; channel += 1) data[to + channel] = image.data[from + channel] ?? 0
    }
  }
  return { width, height, data }
}

/** Compares two images pixel by pixel, at the smaller of their sizes. */
export function compareImages(before: PixelImage, after: PixelImage, options: CompareOptions = {}): ImageDifference {
  assertImage(before, 'before')
  assertImage(after, 'after')
  const threshold = Math.max(0, Math.min(255, options.threshold ?? 0))
  const palette = options.palette ?? DEFAULT_PALETTE
  const context = Math.max(0, Math.min(1, options.context ?? 0.3))
  const width = Math.min(before.width, after.width)
  const height = Math.min(before.height, after.height)
  const a = resizeNearest(before, width, height)
  const b = resizeNearest(after, width, height)
  const total = width * height
  const kinds = new Uint8Array(total)
  const image = new Uint8ClampedArray(total * 4)
  let added = 0
  let removed = 0
  let changed = 0
  const paint = (offset: number, colour: Rgb): void => {
    image[offset] = colour.r
    image[offset + 1] = colour.g
    image[offset + 2] = colour.b
    image[offset + 3] = 255
  }
  for (let pixel = 0; pixel < total; pixel += 1) {
    const offset = pixel * 4
    const alphaA = a.data[offset + 3] ?? 0
    const alphaB = b.data[offset + 3] ?? 0
    const visibleA = alphaA > threshold
    const visibleB = alphaB > threshold
    let kind = PIXEL_SAME
    if (!visibleA && visibleB) kind = PIXEL_ADDED
    else if (visibleA && !visibleB) kind = PIXEL_REMOVED
    else if (visibleA && visibleB) {
      for (let channel = 0; channel < 4; channel += 1) {
        if (Math.abs((a.data[offset + channel] ?? 0) - (b.data[offset + channel] ?? 0)) > threshold) {
          kind = PIXEL_CHANGED
          break
        }
      }
    }
    kinds[pixel] = kind
    if (kind === PIXEL_ADDED) {
      added += 1
      paint(offset, palette.added)
    } else if (kind === PIXEL_REMOVED) {
      removed += 1
      paint(offset, palette.removed)
    } else if (kind === PIXEL_CHANGED) {
      changed += 1
      paint(offset, palette.changed)
    } else {
      // Unchanged: the image after, in grey and faint, so the differences keep their place in it.
      const r = b.data[offset] ?? 0
      const g = b.data[offset + 1] ?? 0
      const blue = b.data[offset + 2] ?? 0
      const grey = Math.round(0.299 * r + 0.587 * g + 0.114 * blue)
      image[offset] = grey
      image[offset + 1] = grey
      image[offset + 2] = grey
      image[offset + 3] = Math.round(alphaB * context)
    }
  }
  return {
    width,
    height,
    scaled: { before: a !== before, after: b !== after },
    total,
    different: added + removed + changed,
    added,
    removed,
    changed,
    kinds,
    image,
  }
}

/** A CSS colour as the browser computes it (`rgb(76, 154, 255)`, `#4c9aff`), or null. */
export function parseCssColour(value: string): Rgb | null {
  const text = value.trim()
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text)
  if (hex !== null) {
    const digits = hex[1] ?? ''
    const full =
      digits.length === 3
        ? digits
            .split('')
            .map((digit) => digit + digit)
            .join('')
        : digits
    return {
      r: Number.parseInt(full.slice(0, 2), 16),
      g: Number.parseInt(full.slice(2, 4), 16),
      b: Number.parseInt(full.slice(4, 6), 16),
    }
  }
  const rgb = /^rgba?\(\s*(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)/i.exec(text)
  if (rgb !== null) {
    const channel = (part: string | undefined): number => Math.max(0, Math.min(255, Math.round(Number(part))))
    return { r: channel(rgb[1]), g: channel(rgb[2]), b: channel(rgb[3]) }
  }
  return null
}

/** The first characters of a fingerprint, as the interface shows it (`3f2a9c01d4e7`). */
export function shortHash(sha256: string, length = 12): string {
  return sha256.trim().toLowerCase().slice(0, length)
}
