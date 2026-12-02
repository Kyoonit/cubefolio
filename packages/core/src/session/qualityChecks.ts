// The engine's checks of every image an agent announced as rendered (docs/RENDERING_GUIDE.md,
// section 11; wave 03, section 6.5). A failed check makes the job `failed` with source `quality`;
// the session moves the image to rejected/ for diagnosis, never into a collection.
import { readFile } from 'node:fs/promises'
import {
  MISSING_TEXTURE_LIMIT,
  QUALITY_CHECKS,
  paddingPixels,
  type QualityCheck,
  type RenderSettings,
  type RenderType,
} from '@mas/contracts'
import { decodePng, imageStats, pixelHash, PngError, type ImageStats, type RgbaImage } from '../imaging/index.ts'

export interface QualityInput {
  readonly render: RenderType
  /** The requested canvas size: the image must be size × size. */
  readonly size: number
  /** What the agent's `rendered` answer announced, or null to check the file alone. */
  readonly announced: { readonly width: number; readonly height: number; readonly pixelHash: string } | null
  /**
   * Entity portraits: the requested padding in pixels. The content must stay inside it
   * (`outside_margin`), one pixel of tolerance for the antialiased edge. Absent: not checked.
   */
  readonly padding?: number
}

/** Pixels the content of a portrait may reach into its margin: the antialiased edge. */
export const MARGIN_TOLERANCE = 1

/**
 * The checks of one image of a session with its settings: the size, what the agent announced, and
 * for an entity portrait the padding in final pixels (so that `outside_margin` runs).
 */
export function qualityInputFor(
  render: RenderType,
  settings: Pick<RenderSettings, 'size' | 'padding'>,
  announced: QualityInput['announced'],
): QualityInput {
  const input: QualityInput = { render, size: settings.size, announced }
  return render === 'entity' ? { ...input, padding: paddingPixels(settings.size, settings.padding.entity) } : input
}

export interface QualityResult {
  /** Failed checks, in the order of QUALITY_CHECKS; empty when the image passed. */
  readonly failed: readonly QualityCheck[]
  /** Measures of the image, or null when it could not be read. */
  readonly stats: ImageStats | null
  /** The pixel hash recomputed from the file, or null when it could not be read. */
  readonly pixelHash: string | null
  /** One English sentence per problem found. */
  readonly messages: readonly string[]
}

/** Checks a rendered PNG file's bytes; null means the file does not exist (`missing_file`). */
export function checkRenderedImage(bytes: Uint8Array | null, input: QualityInput): QualityResult {
  if (bytes === null) {
    return { failed: ['missing_file'], stats: null, pixelHash: null, messages: ['The rendered file does not exist.'] }
  }
  let image: RgbaImage
  try {
    image = decodePng(bytes)
  } catch (error) {
    if (!(error instanceof PngError)) throw error
    return {
      failed: ['unreadable_png'],
      stats: null,
      pixelHash: null,
      messages: [`The rendered file is not a readable PNG: ${error.message}`],
    }
  }

  const hash = pixelHash(image)
  const stats = imageStats(image)
  const found = new Set<QualityCheck>()
  const messages: string[] = []
  const fail = (check: QualityCheck, message: string): void => {
    found.add(check)
    messages.push(message)
  }

  const { width, height } = image
  const { size, announced } = input
  if (width !== size || height !== size) {
    fail('dimensions', `The image is ${width}×${height} pixels, the request asked for ${size}×${size}.`)
  }
  if (announced !== null && (announced.width !== width || announced.height !== height)) {
    fail(
      'dimensions',
      `The image is ${width}×${height} pixels, the agent announced ${announced.width}×${announced.height}.`,
    )
  }
  if (announced !== null && announced.pixelHash !== hash) {
    fail('pixel_hash_mismatch', `The pixel hash of the file is ${hash}, the agent announced ${announced.pixelHash}.`)
  }
  if (stats.contentPixels === 0) {
    fail('empty', 'The image is fully transparent.')
  }
  if (input.render !== 'inventory' && stats.touchesBorder) {
    fail('clipped', 'The content touches the edge of the image, so the view is probably cut off.')
  }
  const box = stats.contentBox
  if (input.render === 'entity' && input.padding !== undefined && box !== null && !stats.touchesBorder) {
    const inner = input.padding - MARGIN_TOLERANCE
    const outer = size - input.padding + MARGIN_TOLERANCE
    if (box.x < inner || box.y < inner || box.x + box.w > outer || box.y + box.h > outer) {
      fail(
        'outside_margin',
        `The content (${box.x}, ${box.y}, ${box.w}×${box.h}) reaches into the margin of ${input.padding} pixels.`,
      )
    }
  }
  if (stats.missingTextureRatio > MISSING_TEXTURE_LIMIT) {
    fail(
      'missing_texture',
      `${percent(stats.missingTextureRatio)} of the content is the missing-texture checkerboard ` +
        `(limit ${percent(MISSING_TEXTURE_LIMIT)}).`,
    )
  }
  // Lost transparency shows as a fully opaque canvas. A translucent sprite that fills its slot
  // (a stained glass pane icon) has no alpha-0 pixel yet is right, so only an image where every
  // pixel is opaque fails.
  if (stats.transparentPixels === 0 && fullyOpaque(image)) {
    fail('no_transparency', 'Every pixel of the image is opaque: the transparency was lost.')
  }

  return { failed: QUALITY_CHECKS.filter((check) => found.has(check)), stats, pixelHash: hash, messages }
}

function fullyOpaque(image: RgbaImage): boolean {
  const { data } = image
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] !== 255) return false
  }
  return true
}

/**
 * Reads and checks a rendered PNG file. A path where no file exists (absent, or a folder) gives
 * `missing_file`; any other read error (permissions, disk) is thrown, as it is not the image's fault.
 */
export async function checkRenderedFile(path: string, input: QualityInput): Promise<QualityResult> {
  let bytes: Uint8Array | null
  try {
    bytes = await readFile(path)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'ENOENT' && code !== 'ENOTDIR' && code !== 'EISDIR') throw error
    bytes = null
  }
  const result = checkRenderedImage(bytes, input)
  if (bytes !== null) return result
  return { ...result, messages: [`No rendered file at ${path}.`] }
}

function percent(ratio: number): string {
  return `${(ratio * 100).toFixed(1)}%`
}
