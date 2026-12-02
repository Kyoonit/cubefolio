// Measures of one image, for the engine's quality checks (docs/RENDERING_GUIDE.md, section 11)
// and the visual expectations (tests/visual). One pass over the pixels.
import { assertRgbaImage, type RgbaImage } from './png.ts'

/** Smallest rectangle holding every pixel with alpha > 0, in pixels from the top left corner. */
export interface ContentBox {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

export interface ImageStats {
  readonly width: number
  readonly height: number
  /** Pixels with alpha > 0; null when there is none. */
  readonly contentBox: ContentBox | null
  /** Pixels with alpha > 0. */
  readonly contentPixels: number
  /** Pixels with alpha = 0. */
  readonly transparentPixels: number
  /** contentPixels / (width × height). */
  readonly contentCoverage: number
  /** contentBox.w / contentBox.h, or null without content. */
  readonly aspect: number | null
  /** Mean of alpha / 255 over the pixels with alpha > 0, or null without content. */
  readonly meanAlphaOfContent: number | null
  /** Degrees in [0, 360) (see DOMINANT_HUE), or null when the content is not coloured enough. */
  readonly dominantHue: number | null
  /** A pixel with alpha > 0 lies on the outer row or column of the image. */
  readonly touchesBorder: boolean
  /** Share of the content that is the game's missing-texture checkerboard (see MISSING_TEXTURE_PIXEL). */
  readonly missingTextureRatio: number
}

/**
 * dominantHue, over the pixels with alpha > 0, in HSV: a pixel is chromatic when S ≥ 0.25 and
 * V ≥ 0.2, and weighs alpha / 255. When the chromatic weight is under 10 % of the content weight
 * the hue is null. Otherwise the chromatic pixels fall in 36 bins of 10°; the heaviest bin p wins
 * (the lowest index on a tie) and the result is the weighted circular mean of the hues of the bins
 * p − 1 to p + 1 (wrapping around 0°), in [0, 360).
 */
export const DOMINANT_HUE = { minSaturation: 0.25, minValue: 0.2, minChromaticShare: 0.1, bins: 36 } as const

/**
 * missingTextureRatio (the same definition as agents/common, D-41): a "magenta" pixel has alpha ≥ 128,
 * G ≤ 16, |R − B| ≤ 16 and R ≥ 60 (the checkerboard's #F800F8, even darkened by the lighting); a
 * "black" pixel has alpha ≥ 128 and R, G, B ≤ 16. The checkerboard is half magenta, half black, so the
 * ratio is min(1, 2 × min(magenta, black) / pixels with alpha > 0), 0 without content: a real magenta
 * texture (bubble coral, magenta wool) has no black half and does not count.
 */
export const MISSING_TEXTURE_PIXEL = {
  minAlpha: 128,
  maxGreen: 16,
  maxRedBlueGap: 16,
  minRed: 60,
  maxBlack: 16,
} as const

const BINS = DOMINANT_HUE.bins
const DEG = Math.PI / 180

export function imageStats(image: RgbaImage): ImageStats {
  assertRgbaImage(image)
  const { width, height, data } = image
  let minX = width
  let maxX = -1
  let minY = -1
  let maxY = -1
  let content = 0
  let alphaSum = 0
  let magenta = 0
  let black = 0
  let chromaticAlpha = 0
  let touchesBorder = false
  const binAlpha = new Float64Array(BINS)
  const binCos = new Float64Array(BINS)
  const binSin = new Float64Array(BINS)
  // Neighbouring pixels often share a colour (upscaled textures): the hue of the last one is kept.
  let lastRgb = -1
  let lastBin = 0
  let lastCos = 0
  let lastSin = 0

  let i = 0
  for (let y = 0; y < height; y++) {
    let rowFirst = -1
    let rowLast = -1
    for (let x = 0; x < width; x++, i += 4) {
      const a = data[i + 3]!
      if (a === 0) continue
      content++
      alphaSum += a
      if (rowFirst < 0) rowFirst = x
      rowLast = x
      const r = data[i]!
      const g = data[i + 1]!
      const b = data[i + 2]!
      if (a >= 128 && g <= 16) {
        if (r >= 60 && (r > b ? r - b : b - r) <= 16) magenta++
        else if (r <= 16 && b <= 16) black++
      }
      const max = r > g ? (r > b ? r : b) : g > b ? g : b
      // V = max / 255 ≥ 0.2 exactly when max ≥ 51.
      if (max < 51) continue
      const min = r < g ? (r < b ? r : b) : g < b ? g : b
      const delta = max - min
      // S = delta / max ≥ 0.25 exactly when 4 × delta ≥ max.
      if (delta * 4 < max) continue
      chromaticAlpha += a
      const rgb = (r << 16) | (g << 8) | b
      if (rgb !== lastRgb) {
        lastRgb = rgb
        let hue: number
        if (max === r) {
          hue = (60 * (g - b)) / delta
          if (hue < 0) hue += 360
        } else if (max === g) {
          hue = (60 * (b - r)) / delta + 120
        } else {
          hue = (60 * (r - g)) / delta + 240
        }
        lastBin = Math.min(BINS - 1, Math.floor(hue / 10))
        lastCos = Math.cos(hue * DEG)
        lastSin = Math.sin(hue * DEG)
      }
      binAlpha[lastBin] = binAlpha[lastBin]! + a
      binCos[lastBin] = binCos[lastBin]! + a * lastCos
      binSin[lastBin] = binSin[lastBin]! + a * lastSin
    }
    if (rowFirst >= 0) {
      if (rowFirst < minX) minX = rowFirst
      if (rowLast > maxX) maxX = rowLast
      if (minY < 0) minY = y
      maxY = y
      if (y === 0 || y === height - 1 || rowFirst === 0 || rowLast === width - 1) touchesBorder = true
    }
  }

  const total = width * height
  const contentBox = content === 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 }
  return {
    width,
    height,
    contentBox,
    contentPixels: content,
    transparentPixels: total - content,
    contentCoverage: content / total,
    aspect: contentBox === null ? null : contentBox.w / contentBox.h,
    meanAlphaOfContent: content === 0 ? null : alphaSum / (255 * content),
    // chromatic weight < 10 % of the content weight, in exact integers.
    dominantHue: content === 0 || chromaticAlpha * 10 < alphaSum ? null : meanHue(binAlpha, binCos, binSin),
    touchesBorder,
    missingTextureRatio: content === 0 ? 0 : Math.min(1, (2 * Math.min(magenta, black)) / content),
  }
}

function meanHue(binAlpha: Float64Array, binCos: Float64Array, binSin: Float64Array): number {
  let peak = 0
  for (let k = 1; k < BINS; k++) if (binAlpha[k]! > binAlpha[peak]!) peak = k
  let c = 0
  let s = 0
  for (let k = peak - 1; k <= peak + 1; k++) {
    const bin = (k + BINS) % BINS
    c += binCos[bin]!
    s += binSin[bin]!
  }
  let hue = Math.atan2(s, c) / DEG
  if (hue < 0) hue += 360
  return hue >= 360 ? hue - 360 : hue
}
