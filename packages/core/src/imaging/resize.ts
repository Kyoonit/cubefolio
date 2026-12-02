// Reduction of an image to a maximal side (wave 08, the thumbnails of the explorer), in plain
// JavaScript (D-65: no native image library). Area averaging: each target pixel is the mean of the
// source area it covers, partial pixels weighted by the part covered. The mean is taken on
// premultiplied alpha, so the colour of transparent pixels never bleeds into the edges of a shape.
import { assertRgbaImage, type RgbaImage } from './png.ts'

/** One target column (or row): the source pixels it covers and the weight of each, summing to 1. */
interface Span {
  readonly first: number
  readonly weights: Float64Array
}

function spans(source: number, target: number): Span[] {
  const scale = source / target
  const result: Span[] = []
  for (let t = 0; t < target; t++) {
    const left = t * scale
    const right = Math.min(source, (t + 1) * scale)
    const first = Math.floor(left)
    const last = Math.min(source, Math.ceil(right))
    const weights = new Float64Array(last - first)
    let total = 0
    for (let s = first; s < last; s++) {
      const weight = Math.min(s + 1, right) - Math.max(s, left)
      weights[s - first] = weight
      total += weight
    }
    for (let i = 0; i < weights.length; i++) weights[i] = (weights[i] ?? 0) / total
    result.push({ first, weights })
  }
  return result
}

/** The size of `width` × `height` reduced to fit `maxSide`, ratio kept, each side at least 1. */
export function fittedSize(width: number, height: number, maxSide: number): { width: number; height: number } {
  if (width <= maxSide && height <= maxSide) return { width, height }
  const scale = maxSide / Math.max(width, height)
  return {
    width: Math.max(1, Math.min(maxSide, Math.round(width * scale))),
    height: Math.max(1, Math.min(maxSide, Math.round(height * scale))),
  }
}

/**
 * `image` reduced so that its longer side is `maxSide`, by area averaging on premultiplied alpha;
 * an image whose sides are both `maxSide` or less is returned as it is (the same object). Throws a
 * RangeError for an invalid image or a `maxSide` that is not a positive integer.
 */
export function resizeToFit(image: RgbaImage, maxSide: number): RgbaImage {
  assertRgbaImage(image)
  if (!Number.isInteger(maxSide) || maxSide < 1) {
    throw new RangeError(`The largest side must be a positive integer, not ${String(maxSide)}.`)
  }
  const { width, height, data } = image
  const size = fittedSize(width, height, maxSide)
  if (size.width === width && size.height === height) return image

  // Horizontal pass: rows of the source, columns of the target, premultiplied (r·a, g·a, b·a, a).
  const columns = spans(width, size.width)
  const rows = spans(height, size.height)
  const middle = new Float64Array(size.width * height * 4)
  for (let y = 0; y < height; y++) {
    const sourceRow = y * width * 4
    const middleRow = y * size.width * 4
    for (let x = 0; x < size.width; x++) {
      const span = columns[x]
      if (span === undefined) continue
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      for (let i = 0; i < span.weights.length; i++) {
        const weight = span.weights[i] ?? 0
        const at = sourceRow + (span.first + i) * 4
        const alpha = (data[at + 3] ?? 0) * weight
        r += (data[at] ?? 0) * alpha
        g += (data[at + 1] ?? 0) * alpha
        b += (data[at + 2] ?? 0) * alpha
        a += alpha
      }
      const out = middleRow + x * 4
      middle[out] = r
      middle[out + 1] = g
      middle[out + 2] = b
      middle[out + 3] = a
    }
  }

  // Vertical pass, then back to straight alpha.
  const result = new Uint8Array(size.width * size.height * 4)
  for (let y = 0; y < size.height; y++) {
    const span = rows[y]
    if (span === undefined) continue
    for (let x = 0; x < size.width; x++) {
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      for (let i = 0; i < span.weights.length; i++) {
        const weight = span.weights[i] ?? 0
        const at = ((span.first + i) * size.width + x) * 4
        r += (middle[at] ?? 0) * weight
        g += (middle[at + 1] ?? 0) * weight
        b += (middle[at + 2] ?? 0) * weight
        a += (middle[at + 3] ?? 0) * weight
      }
      const out = (y * size.width + x) * 4
      const alpha = Math.round(a)
      if (alpha <= 0) continue // fully transparent: stays (0, 0, 0, 0)
      result[out] = Math.min(255, Math.round(r / a))
      result[out + 1] = Math.min(255, Math.round(g / a))
      result[out + 2] = Math.min(255, Math.round(b / a))
      result[out + 3] = Math.min(255, alpha)
    }
  }
  return { width: size.width, height: size.height, data: result }
}
