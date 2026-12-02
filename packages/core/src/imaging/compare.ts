// Comparison of two images: pixel differences (reproducibility, "differs from") and silhouette
// overlap ("same silhouette as"), for the visual expectations and the reference gallery.
import { assertRgbaImage, type RgbaImage } from './png.ts'

export interface ImageDifference {
  /** Same width and height; when false the other fields describe a total difference. */
  readonly comparable: boolean
  /** Pixels where a channel differs by more than the threshold. */
  readonly differingPixels: number
  /** differingPixels / pixels. */
  readonly ratio: number
  /** Largest difference of one channel over the compared pixels, 0 to 255. */
  readonly maxDelta: number
}

export interface DifferenceTolerance {
  /** A pixel differs when a channel differs by more than this. */
  readonly threshold: number
}

/** Two renders of the same thing are the same image: at most 0.1 % of pixels differ by more than 3. */
export const REPRODUCIBILITY: DifferenceTolerance & { readonly maxRatio: number } = { threshold: 3, maxRatio: 0.001 }
/** Two images differ when at least 1 % of pixels differ by more than 8. */
export const DIFFERS: DifferenceTolerance & { readonly minRatio: number } = { threshold: 8, minRatio: 0.01 }
/** Two silhouettes are the same when their intersection over union is at least this. */
export const SAME_SILHOUETTE_MIN_IOU = 0.98
/** Alpha from which a pixel belongs to the silhouette. */
export const SILHOUETTE_ALPHA_CUT = 128

/**
 * Counts the pixels where a channel (R, G, B or A) of a and b differs by more than threshold
 * (default 3). A pixel transparent in both images (alpha 0) never differs: its colour is invisible.
 * Images of different dimensions are not comparable: every pixel of the larger one counts as
 * differing, ratio 1 and maxDelta 255.
 */
export function compareImages(
  a: RgbaImage,
  b: RgbaImage,
  threshold: number = REPRODUCIBILITY.threshold,
): ImageDifference {
  assertRgbaImage(a)
  assertRgbaImage(b)
  if (!(threshold >= 0)) throw new RangeError(`Invalid difference threshold ${threshold}.`)
  if (a.width !== b.width || a.height !== b.height) {
    return {
      comparable: false,
      differingPixels: Math.max(a.width * a.height, b.width * b.height),
      ratio: 1,
      maxDelta: 255,
    }
  }
  const da = a.data
  const db = b.data
  let differing = 0
  let maxDelta = 0
  for (let i = 0; i < da.length; i += 4) {
    const alphaA = da[i + 3]!
    const alphaB = db[i + 3]!
    if (alphaA === 0 && alphaB === 0) continue
    let delta = alphaA > alphaB ? alphaA - alphaB : alphaB - alphaA
    for (let c = i; c < i + 3; c++) {
      const x = da[c]!
      const y = db[c]!
      const d = x > y ? x - y : y - x
      if (d > delta) delta = d
    }
    if (delta > maxDelta) maxDelta = delta
    if (delta > threshold) differing++
  }
  return { comparable: true, differingPixels: differing, ratio: differing / (a.width * a.height), maxDelta }
}

/**
 * Intersection over union of the silhouettes (pixels with alpha ≥ alphaCut, default 128) of two
 * images of the same dimensions; 1 when both silhouettes are empty. Different dimensions throw a
 * RangeError: the silhouettes cannot be aligned.
 */
export function silhouetteIoU(a: RgbaImage, b: RgbaImage, alphaCut: number = SILHOUETTE_ALPHA_CUT): number {
  assertRgbaImage(a)
  assertRgbaImage(b)
  if (a.width !== b.width || a.height !== b.height) {
    throw new RangeError(`Cannot compare silhouettes of ${a.width}×${a.height} and ${b.width}×${b.height} images.`)
  }
  const da = a.data
  const db = b.data
  let intersection = 0
  let union = 0
  for (let i = 3; i < da.length; i += 4) {
    const inA = da[i]! >= alphaCut
    const inB = db[i]! >= alphaCut
    if (inA || inB) {
      union++
      if (inA && inB) intersection++
    }
  }
  return union === 0 ? 1 : intersection / union
}
