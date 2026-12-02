// Reads the pixels of an image for the comparator's analysis. The image is loaded again, apart from
// the one on screen, with `crossOrigin="anonymous"`: a canvas only gives back the pixels of an image
// its page may read, and an image from another origin must say so (CORS) or the canvas is "tainted"
// and the read fails. A failure is reported as such, never replaced by a guess.
import { type PixelImage } from './imageDiff.ts'

export class UnreadableImageError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'UnreadableImageError'
  }
}

/** The pixels of the image at `src`, as RGBA bytes. */
export async function loadPixels(src: string, signal?: AbortSignal): Promise<PixelImage> {
  const image = new Image()
  image.crossOrigin = 'anonymous'
  image.decoding = 'async'
  image.src = src
  try {
    await image.decode()
  } catch (cause) {
    throw new UnreadableImageError(`The image could not be decoded: ${src.slice(0, 80)}`, { cause })
  }
  if (signal?.aborted === true) throw signal.reason
  const width = image.naturalWidth
  const height = image.naturalHeight
  if (width === 0 || height === 0) throw new UnreadableImageError('The image has no pixels')
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (context === null) throw new UnreadableImageError('2D canvas unavailable')
  context.imageSmoothingEnabled = false
  context.drawImage(image, 0, 0)
  try {
    const data = context.getImageData(0, 0, width, height).data
    return { width, height, data }
  } catch (cause) {
    // SecurityError: the canvas is tainted (an image of another origin without CORS).
    throw new UnreadableImageError('The pixels of the image cannot be read (cross-origin)', { cause })
  }
}
