// decodePngAnyDepth reads every PNG the specification allows (wave U7, D-236: the comparator meets
// 1-bit font pages in 1.7.10), while decodePng keeps refusing what it refused before. The PNG files are
// built here chunk by chunk, so each bit depth, colour type, filter and interlacing is exercised exactly.
import { crc32, deflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { imageFactsOf } from '../../src/imaging/alphaKind.ts'
import { decodePng, decodePngAnyDepth, encodePng, PngError, type RgbaImage } from '../../src/imaging/png.ts'

const SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length)
  out.set(new TextEncoder().encode(type), 4)
  out.set(data, 8)
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)))
  return out
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

/** Packs rows of samples (row-major, `channels` per pixel) at `depth` bits, each row behind filter 0. */
function packRows(rows: readonly (readonly number[])[], depth: number): Uint8Array {
  const parts: Uint8Array[] = []
  for (const samples of rows) {
    const row = new Uint8Array(1 + Math.ceil((samples.length * depth) / 8))
    samples.forEach((value, i) => {
      if (depth === 16) {
        row[1 + i * 2] = value >> 8
        row[2 + i * 2] = value & 0xff
      } else if (depth === 8) {
        row[1 + i] = value
      } else {
        const bit = i * depth
        row[1 + (bit >> 3)]! |= value << (8 - depth - (bit & 7))
      }
    })
    parts.push(row)
  }
  return concat(parts)
}

interface PngSpec {
  readonly width: number
  readonly height: number
  readonly depth: number
  readonly colorType: number
  readonly interlace?: number
  readonly palette?: readonly number[]
  readonly trns?: readonly number[]
  /** The filtered scanlines, filter bytes included, before compression. */
  readonly raw: Uint8Array
}

function buildPng(spec: PngSpec): Uint8Array {
  const ihdr = new Uint8Array(13)
  const view = new DataView(ihdr.buffer)
  view.setUint32(0, spec.width)
  view.setUint32(4, spec.height)
  ihdr.set([spec.depth, spec.colorType, 0, 0, spec.interlace ?? 0], 8)
  const parts = [SIGNATURE, chunk('IHDR', ihdr)]
  if (spec.palette !== undefined) parts.push(chunk('PLTE', Uint8Array.from(spec.palette)))
  if (spec.trns !== undefined) parts.push(chunk('tRNS', Uint8Array.from(spec.trns)))
  const compressed = deflateSync(spec.raw)
  // Two IDAT chunks, as a reader must accept.
  const half = compressed.length >> 1
  parts.push(chunk('IDAT', compressed.subarray(0, half)), chunk('IDAT', compressed.subarray(half)))
  parts.push(chunk('IEND', new Uint8Array(0)))
  return concat(parts)
}

/** The RGBA pixels of an image, one [r, g, b, a] per pixel. */
function pixels(image: RgbaImage): number[][] {
  const out: number[][] = []
  for (let i = 0; i < image.data.length; i += 4) out.push(Array.from(image.data.subarray(i, i + 4)))
  return out
}

const GREY = 0
const RGB = 2
const PALETTE = 3
const GREY_ALPHA = 4
const RGBA = 6

describe('decodePngAnyDepth: greyscale', () => {
  it('scales 1-bit samples to 0 and 255', () => {
    const bytes = buildPng({
      width: 3,
      height: 2,
      depth: 1,
      colorType: GREY,
      raw: packRows(
        [
          [1, 0, 1],
          [0, 0, 1],
        ],
        1,
      ),
    })
    const image = decodePngAnyDepth(bytes)
    expect([image.width, image.height]).toEqual([3, 2])
    expect(pixels(image).map((p) => p[0])).toEqual([255, 0, 255, 0, 0, 255])
    expect(pixels(image).every((p) => p[0] === p[1] && p[1] === p[2] && p[3] === 255)).toBe(true)
  })

  it('scales 2-bit samples by 85 and 4-bit samples by 17', () => {
    const two = decodePngAnyDepth(
      buildPng({ width: 4, height: 1, depth: 2, colorType: GREY, raw: packRows([[0, 1, 2, 3]], 2) }),
    )
    expect(pixels(two).map((p) => p[0])).toEqual([0, 85, 170, 255])
    const four = decodePngAnyDepth(
      buildPng({ width: 3, height: 1, depth: 4, colorType: GREY, raw: packRows([[0, 7, 15]], 4) }),
    )
    expect(pixels(four).map((p) => p[0])).toEqual([0, 119, 255])
  })

  it('makes the tRNS sample transparent at its own depth', () => {
    const bytes = buildPng({
      width: 3,
      height: 1,
      depth: 4,
      colorType: GREY,
      trns: [0, 5],
      raw: packRows([[5, 6, 15]], 4),
    })
    expect(pixels(decodePngAnyDepth(bytes))).toEqual([
      [85, 85, 85, 0],
      [102, 102, 102, 255],
      [255, 255, 255, 255],
    ])
    expect(imageFactsOf(bytes)).toEqual({ width: 3, height: 1, alpha: 'cutout' })
  })

  it('keeps the high byte of 16-bit samples and matches tRNS on all 16 bits', () => {
    const bytes = buildPng({
      width: 2,
      height: 1,
      depth: 16,
      colorType: GREY,
      trns: [0x12, 0x34],
      raw: packRows([[0x1234, 0x1235]], 16),
    })
    expect(pixels(decodePngAnyDepth(bytes))).toEqual([
      [0x12, 0x12, 0x12, 0],
      [0x12, 0x12, 0x12, 255],
    ])
  })

  it('reads 16-bit greyscale with alpha', () => {
    const bytes = buildPng({
      width: 2,
      height: 1,
      depth: 16,
      colorType: GREY_ALPHA,
      raw: packRows([[0xabcd, 0xffff, 0x0102, 0x80ff]], 16),
    })
    expect(pixels(decodePngAnyDepth(bytes))).toEqual([
      [0xab, 0xab, 0xab, 255],
      [1, 1, 1, 0x80],
    ])
    expect(imageFactsOf(bytes).alpha).toBe('translucent')
  })
})

describe('decodePngAnyDepth: colour', () => {
  it('reads 16-bit RGB with a 16-bit tRNS colour', () => {
    const bytes = buildPng({
      width: 2,
      height: 1,
      depth: 16,
      colorType: RGB,
      trns: [0x01, 0x00, 0x02, 0x00, 0x03, 0x00],
      raw: packRows([[0x0100, 0x0200, 0x0300, 0x0100, 0x0200, 0x0301]], 16),
    })
    expect(pixels(decodePngAnyDepth(bytes))).toEqual([
      [1, 2, 3, 0],
      [1, 2, 3, 255],
    ])
  })

  it('reads 16-bit RGBA through the Sub filter (8 bytes per pixel)', () => {
    const samples = [0x1000, 0x2000, 0x3000, 0xffff, 0x1100, 0x2200, 0x3300, 0x0000]
    const plain = packRows([samples], 16)
    const filtered = plain.slice()
    filtered[0] = 1
    for (let i = 1 + 8; i < plain.length; i++) filtered[i] = (plain[i]! - plain[i - 8]!) & 0xff
    const bytes = buildPng({ width: 2, height: 1, depth: 16, colorType: RGBA, raw: filtered })
    expect(pixels(decodePngAnyDepth(bytes))).toEqual([
      [0x10, 0x20, 0x30, 255],
      [0x11, 0x22, 0x33, 0],
    ])
  })

  it.each([1, 2, 4, 8])('reads %i-bit palette indices with tRNS alpha', (depth) => {
    const palette = [10, 20, 30, 40, 50, 60]
    const bytes = buildPng({
      width: 3,
      height: 2,
      depth,
      colorType: PALETTE,
      palette,
      trns: [128],
      raw: packRows(
        [
          [0, 1, 1],
          [1, 0, 0],
        ],
        depth,
      ),
    })
    const a = [10, 20, 30, 128]
    const b = [40, 50, 60, 255]
    expect(pixels(decodePngAnyDepth(bytes))).toEqual([a, b, b, b, a, a])
    expect(imageFactsOf(bytes)).toEqual({ width: 3, height: 2, alpha: 'translucent' })
  })

  it('refuses a low-depth palette index beyond the palette', () => {
    const bytes = buildPng({
      width: 2,
      height: 1,
      depth: 4,
      colorType: PALETTE,
      palette: [1, 2, 3],
      raw: packRows([[0, 9]], 4),
    })
    expect(() => decodePngAnyDepth(bytes)).toThrow(/Palette index 9 out of range/)
  })

  it('gives the same pixels as decodePng for 8-bit files', () => {
    const data = new Uint8Array(5 * 3 * 4)
    for (let i = 0; i < data.length; i++) data[i] = (i * 37) & 0xff
    const bytes = encodePng({ width: 5, height: 3, data })
    expect(decodePngAnyDepth(bytes)).toEqual(decodePng(bytes))
    const grey = buildPng({
      width: 2,
      height: 2,
      depth: 8,
      colorType: GREY,
      trns: [0, 7],
      raw: packRows(
        [
          [7, 8],
          [9, 7],
        ],
        8,
      ),
    })
    expect(decodePngAnyDepth(grey)).toEqual(decodePng(grey))
  })
})

/** Adam7 passes: x0, y0, dx, dy. */
const ADAM7 = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
] as const

/** The interlaced scanlines of an image whose samples are given by `sample(x, y)` (all channels). */
function interlacedRaw(width: number, height: number, depth: number, sample: (x: number, y: number) => number[]) {
  const parts: Uint8Array[] = []
  for (const [x0, y0, dx, dy] of ADAM7) {
    const rows: number[][] = []
    for (let y = y0; y < height; y += dy) {
      const row: number[] = []
      for (let x = x0; x < width; x += dx) row.push(...sample(x, y))
      if (row.length > 0) rows.push(row)
    }
    if (rows.length > 0) parts.push(packRows(rows, depth))
  }
  return concat(parts)
}

describe('decodePngAnyDepth: Adam7 interlacing', () => {
  it('places every pass of an 8-bit RGBA image', () => {
    const width = 11
    const height = 9
    const at = (x: number, y: number) => [x * 20, y * 25, (x * y) & 0xff, (x + y) % 2 === 0 ? 255 : 0]
    const bytes = buildPng({
      width,
      height,
      depth: 8,
      colorType: RGBA,
      interlace: 1,
      raw: interlacedRaw(width, height, 8, at),
    })
    const expected: number[][] = []
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) expected.push(at(x, y))
    expect(pixels(decodePngAnyDepth(bytes))).toEqual(expected)
    expect(imageFactsOf(bytes)).toEqual({ width, height, alpha: 'cutout' })
  })

  it('places every pass of a 1-bit greyscale image, small passes left empty', () => {
    const width = 3
    const height = 3
    const at = (x: number, y: number) => [(x + 2 * y) % 3 === 0 ? 1 : 0]
    const bytes = buildPng({
      width,
      height,
      depth: 1,
      colorType: GREY,
      interlace: 1,
      raw: interlacedRaw(width, height, 1, at),
    })
    const expected: number[] = []
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) expected.push(at(x, y)[0]! * 255)
    expect(pixels(decodePngAnyDepth(bytes)).map((p) => p[0])).toEqual(expected)
  })

  it('refuses interlaced data of the wrong length', () => {
    const raw = interlacedRaw(4, 4, 8, () => [1])
    const bytes = buildPng({ width: 4, height: 4, depth: 8, colorType: GREY, interlace: 1, raw: raw.subarray(1) })
    expect(() => decodePngAnyDepth(bytes)).toThrow(PngError)
  })
})

describe('decodePng keeps its limits for its callers', () => {
  it('still refuses other bit depths and interlacing with the same messages', () => {
    const oneBit = buildPng({ width: 3, height: 1, depth: 1, colorType: GREY, raw: packRows([[1, 0, 1]], 1) })
    expect(() => decodePng(oneBit)).toThrow('Bit depth 1 is not supported: only 8 bits per channel are read.')
    const sixteen = buildPng({ width: 1, height: 1, depth: 16, colorType: RGBA, raw: packRows([[1, 2, 3, 4]], 16) })
    expect(() => decodePng(sixteen)).toThrow('Bit depth 16 is not supported')
    const interlaced = buildPng({
      width: 2,
      height: 2,
      depth: 8,
      colorType: GREY,
      interlace: 1,
      raw: interlacedRaw(2, 2, 8, () => [1]),
    })
    expect(() => decodePng(interlaced)).toThrow('Interlaced (Adam7) PNG files are not supported.')
  })

  it('both refuse a bit depth the colour type does not allow', () => {
    const bytes = buildPng({ width: 1, height: 1, depth: 4, colorType: RGB, raw: new Uint8Array(3) })
    expect(() => decodePngAnyDepth(bytes)).toThrow('Invalid bit depth 4 for colour type 2.')
    expect(() => decodePng(bytes)).toThrow('Invalid bit depth 4 for colour type 2.')
  })
})
