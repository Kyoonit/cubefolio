// Synthetic images for the demonstration page: abstract shapes drawn on a canvas, never a texture
// or a render of the game. A small pixel shape shows the enlarged (pixelated) case, a large smooth
// one the reduced (smoothed) case.

function canvasOf(size: number): { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const context = canvas.getContext('2d')
  if (context === null) throw new Error('2D canvas unavailable')
  return { canvas, context }
}

/** A 16 × 16 diamond of three tones on a transparent background. */
export function pixelShape(): string {
  const size = 16
  const { canvas, context } = canvasOf(size)
  const tones = ['#2f7d6d', '#45a88f', '#8fd6b8']
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const distance = Math.abs(x - 7.5) + Math.abs(y - 7.5)
      if (distance > 7.5) continue
      const tone = distance > 5.5 ? tones[0] : (x + y) % 3 === 0 ? tones[2] : tones[1]
      context.fillStyle = tone ?? '#000000'
      context.fillRect(x, y, 1, 1)
    }
  }
  return canvas.toDataURL('image/png')
}

/** A 256 × 256 set of overlapping translucent discs, for the reduced (smoothed) case. */
export function smoothShape(): string {
  const size = 256
  const { canvas, context } = canvasOf(size)
  const discs: readonly [number, number, number, string][] = [
    [96, 104, 72, 'rgb(76 154 255 / 0.85)'],
    [160, 112, 64, 'rgb(240 180 41 / 0.8)'],
    [128, 168, 70, 'rgb(52 194 122 / 0.8)'],
  ]
  for (const [x, y, radius, colour] of discs) {
    context.beginPath()
    context.arc(x, y, radius, 0, Math.PI * 2)
    context.fillStyle = colour
    context.fill()
  }
  return canvas.toDataURL('image/png')
}

/** A 64 × 64 ring, shown at its own size. */
export function ringShape(): string {
  const size = 64
  const { canvas, context } = canvasOf(size)
  context.lineWidth = 10
  context.strokeStyle = '#b06cd8'
  context.beginPath()
  context.arc(32, 32, 22, 0, Math.PI * 2)
  context.stroke()
  return canvas.toDataURL('image/png')
}

/** Twelve small shapes (diamonds, squares, crosses and rings in twelve hues) to fill a grid. */
export function shapeVariants(): string[] {
  const variants: string[] = []
  for (let index = 0; index < 12; index += 1) {
    const size = index % 3 === 2 ? 32 : 16
    const { canvas, context } = canvasOf(size)
    const hue = (index * 30) % 360
    const middle = (size - 1) / 2
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const dx = Math.abs(x - middle)
        const dy = Math.abs(y - middle)
        const kind = index % 4
        const inside =
          kind === 0
            ? dx + dy <= middle
            : kind === 1
              ? Math.max(dx, dy) <= middle - 1 && Math.max(dx, dy) >= middle - size / 4
              : kind === 2
                ? Math.min(dx, dy) <= size / 8
                : Math.hypot(dx, dy) <= middle && Math.hypot(dx, dy) >= middle - size / 4
        if (!inside) continue
        context.fillStyle = `hsl(${hue} 55% ${(x + y) % 4 === 0 ? 68 : 48}%)`
        context.fillRect(x, y, 1, 1)
      }
    }
    variants.push(canvas.toDataURL('image/png'))
  }
  return variants
}

/**
 * Images with a known difference, for the comparator. Opaque or fully transparent pixels only, so
 * that the counts are exact:
 * - `before` and `after` (32 × 32): 16 pixels changed (a 4 × 4 block), 3 added, 2 removed: 21;
 * - `base` (32 × 32) and `larger` (64 × 64, the same drawing twice as large with a 4 × 4 block
 *   changed at 20, 20): compared at 32 × 32 (nearest pixel), 4 pixels changed.
 */
export const COMPARISON_COUNTS = { changedPair: 21, sizesPair: 4 } as const

export interface ComparisonImages {
  readonly base: string
  readonly before: string
  readonly after: string
  readonly larger: string
}

export function comparisonImages(): ComparisonImages {
  const square = '#3f8f6f'
  const block = '#d9822b'
  const spot = '#6a5acd'
  const drawn = (size: number, draw: (context: CanvasRenderingContext2D) => void): string => {
    const { canvas, context } = canvasOf(size)
    draw(context)
    return canvas.toDataURL('image/png')
  }
  const base = (context: CanvasRenderingContext2D, scale: number): void => {
    context.fillStyle = square
    context.fillRect(4 * scale, 4 * scale, 24 * scale, 24 * scale)
  }
  return {
    base: drawn(32, (context) => base(context, 1)),
    before: drawn(32, (context) => {
      base(context, 1)
      context.fillStyle = spot
      context.fillRect(29, 30, 2, 1)
    }),
    after: drawn(32, (context) => {
      base(context, 1)
      context.fillStyle = block
      context.fillRect(8, 8, 4, 4)
      context.fillStyle = spot
      context.fillRect(1, 1, 3, 1)
    }),
    larger: drawn(64, (context) => {
      base(context, 2)
      context.fillStyle = block
      context.fillRect(20, 20, 4, 4)
    }),
  }
}

/** Weight in bytes of the image of a `data:` address (base64). */
export function dataUrlBytes(url: string): number {
  const data = url.slice(url.indexOf(',') + 1)
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0
  return Math.floor((data.length * 3) / 4) - padding
}

/** SHA-256 of the image of a `data:` address, in hexadecimal. */
export async function dataUrlSha256(url: string): Promise<string> {
  const binary = atob(url.slice(url.indexOf(',') + 1))
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0))
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}
