// Comparison of an image in place with a new render of the same element (wave 06, section 6.5):
// identical by pixel hash, otherwise equivalent under the thresholds of the profile, otherwise
// different; with the count of differing pixels and an image of the differences for the waiting
// area. Pure JavaScript on the decoders of this folder, no native image library (D-65).
import { compareImages } from './compare.ts'
import { decodePng, encodePng, pixelHash, type RgbaImage } from './png.ts'

/** When two renders count as the same image (the tolerance of a library profile). */
export interface ComparisonThresholds {
  /** A pixel differs when one channel (R, G, B or A) differs by more than this, 0 to 255. */
  readonly maxChannelDelta: number
  /** Equivalent while the differing pixels are at most this share of the image, in percent, 0 to 100. */
  readonly maxDifferentPixelsPercent: number
}

/**
 * `identical`: same pixel hash. `equivalent`: the differing pixels stay within
 * maxDifferentPixelsPercent. `different`: beyond it. `incomparable`: other dimensions, or a file
 * that is not a readable PNG (`reason` says which).
 */
export const IMAGE_COMPARISON_RESULTS = ['identical', 'equivalent', 'different', 'incomparable'] as const
export type ImageComparisonResult = (typeof IMAGE_COMPARISON_RESULTS)[number]

/** One side of a comparison; null when its file is not a readable PNG. */
export interface ComparedImage {
  readonly width: number
  readonly height: number
  readonly pixelHash: string
}

export interface ImageComparison {
  readonly result: ImageComparisonResult
  /** Why the images could not be compared (`incomparable`); null otherwise. */
  readonly reason: string | null
  /** Pixels where a channel differs by more than maxChannelDelta; null when incomparable. */
  readonly differentPixels: number | null
  /** differentPixels over the pixels of the image, in percent; null when incomparable. */
  readonly differentPercent: number | null
  /** Largest difference of one channel over the image, 0 to 255; null when incomparable. */
  readonly maxDelta: number | null
  readonly oldImage: ComparedImage | null
  readonly newImage: ComparedImage | null
  /**
   * A PNG of the old image's size: the old image faded on white, every differing pixel in
   * DIFF_HIGHLIGHT; null when identical or incomparable.
   */
  readonly diffPng: Buffer | null
}

/** Colour of a differing pixel in the image of differences: opaque pure red. */
export const DIFF_HIGHLIGHT = [255, 0, 0, 255] as const
/** Share of its contrast the old image keeps under the differences: faded, still recognisable. */
export const DIFF_FADE = 0.25

function checkThresholds(thresholds: ComparisonThresholds): void {
  const { maxChannelDelta, maxDifferentPixelsPercent } = thresholds
  if (!(maxChannelDelta >= 0 && maxChannelDelta <= 255)) {
    throw new RangeError(`maxChannelDelta must lie between 0 and 255, not ${maxChannelDelta}`)
  }
  if (!(maxDifferentPixelsPercent >= 0 && maxDifferentPixelsPercent <= 100)) {
    throw new RangeError(`maxDifferentPixelsPercent must lie between 0 and 100, not ${maxDifferentPixelsPercent}`)
  }
}

function read(bytes: Uint8Array): { image: RgbaImage; error: null } | { image: null; error: string } {
  try {
    return { image: decodePng(bytes), error: null }
  } catch (error) {
    return { image: null, error: error instanceof Error ? error.message : String(error) }
  }
}

function describe(image: RgbaImage): ComparedImage {
  return { width: image.width, height: image.height, pixelHash: pixelHash(image) }
}

/**
 * The largest difference of one channel at the pixel starting at byte i, as compareImages counts
 * it: a pixel transparent in both images never differs.
 */
function pixelDelta(a: Uint8Array, b: Uint8Array, i: number): number {
  const alphaA = a[i + 3]!
  const alphaB = b[i + 3]!
  if (alphaA === 0 && alphaB === 0) return 0
  let delta = Math.abs(alphaA - alphaB)
  for (let c = i; c < i + 3; c++) delta = Math.max(delta, Math.abs(a[c]! - b[c]!))
  return delta
}

/** The image of differences (ImageComparison.diffPng) of two images of the same size. */
export function differenceImage(oldImage: RgbaImage, newImage: RgbaImage, maxChannelDelta: number): RgbaImage {
  const { width, height } = oldImage
  const before = oldImage.data
  const after = newImage.data
  const out = new Uint8Array(before.length)
  for (let i = 0; i < before.length; i += 4) {
    if (pixelDelta(before, after, i) > maxChannelDelta) {
      out.set(DIFF_HIGHLIGHT, i)
      continue
    }
    // The old pixel over white, then brought towards white: 255 − (255 − c) × DIFF_FADE.
    const alpha = before[i + 3]! / 255
    for (let c = 0; c < 3; c++) {
      const onWhite = before[i + c]! * alpha + 255 * (1 - alpha)
      out[i + c] = Math.round(255 - (255 - onWhite) * DIFF_FADE)
    }
    out[i + 3] = 255
  }
  return { width, height, data: out }
}

/**
 * Compares the PNG in place (old) with a new render (new). Same pixel hash: identical. Other
 * dimensions or an unreadable file: incomparable, with the reason. Otherwise the pixels where one
 * channel differs by more than maxChannelDelta are counted (compareImages: a pixel transparent in
 * both never differs); at most maxDifferentPixelsPercent of the image: equivalent, beyond:
 * different. Thresholds out of range throw a RangeError.
 */
export function compareImageBuffers(
  oldPng: Uint8Array,
  newPng: Uint8Array,
  thresholds: ComparisonThresholds,
): ImageComparison {
  checkThresholds(thresholds)
  const before = read(oldPng)
  const after = read(newPng)
  const oldImage = before.image === null ? null : describe(before.image)
  const newImage = after.image === null ? null : describe(after.image)
  const incomparable = (reason: string): ImageComparison => ({
    result: 'incomparable',
    reason,
    differentPixels: null,
    differentPercent: null,
    maxDelta: null,
    oldImage,
    newImage,
    diffPng: null,
  })
  if (before.image === null || after.image === null) {
    const reasons = [
      ...(before.error === null ? [] : [`the old image is not a readable PNG (${before.error})`]),
      ...(after.error === null ? [] : [`the new image is not a readable PNG (${after.error})`]),
    ]
    return incomparable(reasons.join('; '))
  }
  if (before.image.width !== after.image.width || before.image.height !== after.image.height) {
    return incomparable(
      `the dimensions differ: ${before.image.width}×${before.image.height} px before, ${after.image.width}×${after.image.height} px now`,
    )
  }
  if (oldImage?.pixelHash === newImage?.pixelHash) {
    return {
      result: 'identical',
      reason: null,
      differentPixels: 0,
      differentPercent: 0,
      maxDelta: 0,
      oldImage,
      newImage,
      diffPng: null,
    }
  }
  const difference = compareImages(before.image, after.image, thresholds.maxChannelDelta)
  const pixels = before.image.width * before.image.height
  const equivalent = difference.differingPixels * 100 <= thresholds.maxDifferentPixelsPercent * pixels
  const diff = encodePng(differenceImage(before.image, after.image, thresholds.maxChannelDelta))
  return {
    result: equivalent ? 'equivalent' : 'different',
    reason: null,
    differentPixels: difference.differingPixels,
    differentPercent: (difference.differingPixels * 100) / pixels,
    maxDelta: difference.maxDelta,
    oldImage,
    newImage,
    diffPng: Buffer.from(diff.buffer, diff.byteOffset, diff.byteLength),
  }
}
