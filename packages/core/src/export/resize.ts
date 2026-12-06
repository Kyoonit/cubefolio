// Sizes of an export (D-92): the images are reduced by area averaging on premultiplied alpha
// (imaging's resizeToFit: an integer ratio gives the exact mean of each block, no dark fringe), never
// enlarged, and an image already at the size asked is copied byte for byte. An export of several
// sizes (D-154) derives each of them from the master image, decoded once, never from another size.
import type { AssetImageFacts, ExportSize } from '@mas/contracts'
import { decodePng, encodePng, pixelHash, type RgbaImage } from '../imaging/png.ts'
import { fittedSize, resizeToFit } from '../imaging/resize.ts'
import { measureImage, sha256Hex } from '../library/indexBuilder.ts'

/** Side of the exported images: the size asked, or the collection's size for `source`. */
export function exportSide(size: ExportSize, sourceSide: number): number {
  return size === 'source' ? sourceSide : size
}

/** Longer side of an image: what `size` and the sprite tile are compared with. */
export function imageSide(facts: Pick<AssetImageFacts, 'width' | 'height'>): number {
  return Math.max(facts.width, facts.height)
}

/** True when exporting an image of `facts` at `side` would enlarge it. */
export function wouldUpscale(facts: Pick<AssetImageFacts, 'width' | 'height'>, side: number): boolean {
  return imageSide(facts) < side
}

/** An image that has no visible pixel left once reduced: it cannot be an element of an index. */
export class EmptyReductionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'EmptyReductionError'
  }
}

/** The image fields of a record (B.2) for a decoded image and the bytes of its PNG file. */
export function exportedFacts(image: RgbaImage, png: Uint8Array): AssetImageFacts {
  const { contentBox, transparent } = measureImage(image)
  if (contentBox === null) {
    throw new EmptyReductionError(`no visible pixel is left at ${String(image.width)}×${String(image.height)} px`)
  }
  return {
    width: image.width,
    height: image.height,
    contentBox,
    transparent,
    sha256: sha256Hex(png),
    pixelHash: pixelHash(image),
  }
}

export interface ExportedImage {
  /** The PNG file of the export. */
  readonly png: Uint8Array
  /** Its image fields, for the exported index.json. */
  readonly facts: AssetImageFacts
  /** False when the source bytes were copied as they are. */
  readonly reduced: boolean
}

/** A reduced image whose dimensions are not those fittedSize gives: the export stops (D-154). */
export class SizeMismatchError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SizeMismatchError'
  }
}

/**
 * The exported images of one element at each side of `sides` (wave U3, D-154), every one derived
 * from the master directly, never from another reduced size: the source bytes for a side equal to
 * its longer side (with the facts of the source record), otherwise the master, decoded once, reduced
 * so that its longer side is that side, encoded again, with facts measured on the result. Each
 * reduction is checked against fittedSize (SizeMismatchError). RangeError when a side is larger than
 * the source (never enlarged), EmptyReductionError when nothing visible is left.
 */
export function exportImages(
  source: Uint8Array,
  sourceFacts: AssetImageFacts,
  sides: readonly number[],
): ExportedImage[] {
  const sourceSide = imageSide(sourceFacts)
  let master: RgbaImage | null = null
  return sides.map((side) => {
    if (sourceSide < side) {
      throw new RangeError(`an image of ${String(sourceSide)} px is never enlarged to ${String(side)} px`)
    }
    if (sourceSide === side) {
      const { width, height, contentBox, transparent, sha256, pixelHash: hash } = sourceFacts
      return { png: source, facts: { width, height, contentBox, transparent, sha256, pixelHash: hash }, reduced: false }
    }
    master ??= decodePng(source)
    const reduced = resizeToFit(master, side)
    const png = encodePng(reduced)
    // Checked on the bytes written (the PNG header), against the side the contract gives: what the
    // encoder wrote, not only what the reduction answered.
    const expected = fittedSize(master.width, master.height, side)
    const header = Buffer.from(png.buffer, png.byteOffset, png.byteLength)
    const written = { width: header.readUInt32BE(16), height: header.readUInt32BE(20) }
    if (written.width !== expected.width || written.height !== expected.height) {
      throw new SizeMismatchError(
        `the ${String(master.width)}×${String(master.height)} px master reduced to ${String(side)} px was written ${String(written.width)}×${String(written.height)} px, not ${String(expected.width)}×${String(expected.height)} px`,
      )
    }
    return { png, facts: exportedFacts(reduced, png), reduced: true }
  })
}

/**
 * The exported image of one element: the source bytes when its longer side is `side` already (and
 * the facts of the source record), otherwise the image reduced so that its longer side is `side`,
 * encoded again, with facts measured on the result. RangeError when `side` is larger than the source
 * (never enlarged), EmptyReductionError when nothing visible is left.
 */
export function exportImage(source: Uint8Array, sourceFacts: AssetImageFacts, side: number): ExportedImage {
  const [image] = exportImages(source, sourceFacts, [side])
  if (image === undefined) throw new RangeError('one side gives one image')
  return image
}

/**
 * A square tile of `tile` px for a sprite sheet: the image reduced so that its longer side is `tile`
 * (never enlarged: RangeError), centred on transparency when it is not square.
 */
export function spriteTile(image: RgbaImage, tile: number): RgbaImage {
  const side = Math.max(image.width, image.height)
  if (side < tile) throw new RangeError(`an image of ${String(side)} px is never enlarged to a ${String(tile)} px tile`)
  const reduced = resizeToFit(image, tile)
  if (reduced.width === tile && reduced.height === tile) return reduced
  const data = new Uint8Array(tile * tile * 4)
  const left = Math.floor((tile - reduced.width) / 2)
  const top = Math.floor((tile - reduced.height) / 2)
  const stride = reduced.width * 4
  for (let y = 0; y < reduced.height; y++) {
    data.set(reduced.data.subarray(y * stride, (y + 1) * stride), ((top + y) * tile + left) * 4)
  }
  return { width: tile, height: tile, data }
}
