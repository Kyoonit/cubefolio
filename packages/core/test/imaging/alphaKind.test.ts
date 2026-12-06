// The facts of one PNG for the comparator (wave U7, D-236): the alpha kind from decoded pixels, and
// files too large or not readable refused with a reason, never a crash.
import { describe, expect, it } from 'vitest'
import { alphaKindOf, imageFactsOf, MAX_FACTS_PIXELS, pngHeaderSize } from '../../src/imaging/alphaKind.ts'
import { encodePng, PngError, type RgbaImage } from '../../src/imaging/png.ts'

/** An image of `width`×`height` whose pixels have the alphas given, repeated. */
function imageOf(width: number, height: number, alphas: readonly number[]): RgbaImage {
  const data = new Uint8Array(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    data.set([10, 20, 30, alphas[i % alphas.length] as number], i * 4)
  }
  return { width, height, data }
}

describe('the alpha kind', () => {
  it('is opaque when every alpha is 255', () => {
    expect(alphaKindOf(imageOf(2, 2, [255]))).toBe('opaque')
  })

  it('is cutout when the alphas are 0 and 255 only, with some 0', () => {
    expect(alphaKindOf(imageOf(2, 2, [255, 0]))).toBe('cutout')
    expect(alphaKindOf(imageOf(1, 1, [0]))).toBe('cutout')
  })

  it('is translucent as soon as one alpha lies between 0 and 255', () => {
    expect(alphaKindOf(imageOf(3, 1, [255, 0, 128]))).toBe('translucent')
    expect(alphaKindOf(imageOf(1, 1, [1]))).toBe('translucent')
    expect(alphaKindOf(imageOf(1, 1, [254]))).toBe('translucent')
  })
})

describe('the facts of a PNG file', () => {
  it('give its size and alpha kind', () => {
    expect(imageFactsOf(encodePng(imageOf(16, 8, [255, 0])))).toEqual({ width: 16, height: 8, alpha: 'cutout' })
  })

  it('refuse a file that is not a PNG', () => {
    expect(() => imageFactsOf(new TextEncoder().encode('stone'))).toThrow(PngError)
  })

  it('refuse an image larger than the bound from its header, before inflating it', () => {
    const bytes = encodePng(imageOf(1, 1, [255]))
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    view.setUint32(16, 8192)
    view.setUint32(20, 8192)
    expect(pngHeaderSize(bytes)).toEqual({ width: 8192, height: 8192 })
    expect(8192 * 8192).toBeGreaterThan(MAX_FACTS_PIXELS)
    expect(() => imageFactsOf(bytes)).toThrow(/more than the 16777216 pixels/)
  })
})
