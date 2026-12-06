// The facts the comparator of two versions shows for one PNG (wave U7, D-236): its width, its height
// and how it uses transparency, read from its decoded pixels. Pure: bytes in, facts out. A file too
// large to decode safely is refused from its header, before any pixel is inflated.
import type { ImageAlphaKind, ImageFacts } from '@mas/contracts'
import { decodePngAnyDepth, PngError, type RgbaImage } from './png.ts'

/** Largest PNG file whose facts are read: the largest texture of 26.x is under 1 MiB. */
export const MAX_FACTS_FILE_BYTES = 16 * 1024 * 1024
/** Largest width × height whose facts are read (64 MiB of RGBA, decoded one file at a time). */
export const MAX_FACTS_PIXELS = 1 << 24

/**
 * `opaque`: every alpha is 255; `cutout`: every alpha is 0 or 255 and some are 0; `translucent`: some
 * alpha lies strictly between 0 and 255.
 */
export function alphaKindOf(image: RgbaImage): ImageAlphaKind {
  const { data } = image
  let cut = false
  for (let i = 3; i < data.length; i += 4) {
    const alpha = data[i] as number
    if (alpha === 255) continue
    if (alpha !== 0) return 'translucent'
    cut = true
  }
  return cut ? 'cutout' : 'opaque'
}

/** Width and height from the IHDR chunk, unchecked beyond its place; null when the bytes have none. */
export function pngHeaderSize(bytes: Uint8Array): { width: number; height: number } | null {
  // Signature (8), length (4), "IHDR" (4), width (4), height (4).
  if (bytes.length < 24) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const type = String.fromCharCode(bytes[12] as number, bytes[13] as number, bytes[14] as number, bytes[15] as number)
  if (type !== 'IHDR') return null
  return { width: view.getUint32(16), height: view.getUint32(20) }
}

/**
 * The facts of a PNG file. Throws a PngError that says why when the file is too large to read here or
 * is not a valid PNG (damage, unknown critical chunk). Every bit depth, colour type and Adam7
 * interlacing is read (decodePngAnyDepth): the game's own files use them (1-bit font pages of 1.7.10).
 */
export function imageFactsOf(bytes: Uint8Array): ImageFacts {
  if (bytes.length > MAX_FACTS_FILE_BYTES) {
    throw new PngError(`The file holds ${bytes.length} bytes, more than the ${MAX_FACTS_FILE_BYTES} read here.`)
  }
  const size = pngHeaderSize(bytes)
  if (size !== null && size.width * size.height > MAX_FACTS_PIXELS) {
    throw new PngError(`The image is ${size.width}×${size.height}, more than the ${MAX_FACTS_PIXELS} pixels read here.`)
  }
  const image = decodePngAnyDepth(bytes)
  return { width: image.width, height: image.height, alpha: alphaKindOf(image) }
}
