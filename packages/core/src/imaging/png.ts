// PNG reading and writing for the engine's checks and comparisons (docs/RENDERING_GUIDE.md,
// section 11), and the pixel hash shared with the agent (agents/common imaging.PixelHash).
// Node only: node:zlib for the compression and the CRC, node:crypto for the hash.
import { createHash } from 'node:crypto'
import { crc32, deflateSync, inflateSync } from 'node:zlib'

/** RGBA, 8 bits per channel, straight (non-premultiplied) alpha, row-major, top row first. */
export interface RgbaImage {
  readonly width: number
  readonly height: number
  readonly data: Uint8Array
}

/** A file that is not a PNG this module can read: bad structure, bad CRC, bad size, unsupported format. */
export class PngError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'PngError'
  }
}

/** Largest width or height decodePng accepts. */
export const MAX_PNG_DIMENSION = 16384
/** Largest width × height decodePng accepts (256 MiB of RGBA), a guard against decompression bombs. */
export const MAX_PNG_PIXELS = 1 << 26

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const
const MAX_CHUNK_LENGTH = 0x7fffffff
/** zlib level of encodePng: the default trade-off between speed and size. */
const ENCODE_LEVEL = 6

const COLOR_GRAY = 0
const COLOR_RGB = 2
const COLOR_PALETTE = 3
const COLOR_GRAY_ALPHA = 4
const COLOR_RGBA = 6

interface Header {
  readonly width: number
  readonly height: number
  readonly colorType: number
  /** Samples per pixel: 1 (greyscale, palette), 2 (greyscale with alpha), 3 (RGB) or 4 (RGBA). */
  readonly channels: number
  readonly bitDepth: number
  /** 0: none; 1: Adam7 (read by decodePngAnyDepth only). */
  readonly interlace: number
}

/** Throws a RangeError unless image is a consistent RgbaImage. */
export function assertRgbaImage(image: RgbaImage): void {
  const { width, height, data } = image
  if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1) {
    throw new RangeError(`Invalid image dimensions ${String(width)}×${String(height)}.`)
  }
  if (data.length !== width * height * 4) {
    throw new RangeError(`An RGBA image of ${width}×${height} needs ${width * height * 4} bytes, not ${data.length}.`)
  }
}

/**
 * Decodes a PNG file into RGBA 8 bits. Reads bit depth 8 in every colour type (grayscale, RGB,
 * palette, grayscale with alpha, RGBA), with tRNS transparency, filters 0 to 4 and several IDAT
 * chunks. Every chunk CRC is checked, and the decompressed data must have exactly the size the
 * header gives. Interlaced files, other bit depths, unknown critical chunks and any structural
 * defect throw a PngError that says what is wrong.
 */
export function decodePng(bytes: Uint8Array): RgbaImage {
  return decode(bytes, false)
}

/**
 * Decodes any PNG file the specification allows into RGBA 8 bits, for the comparator of two versions
 * (D-236) only: every bit depth (1, 2, 4, 8, 16) of every colour type, and Adam7 interlacing. Greyscale
 * samples below 8 bits are scaled to 0–255 (× 255 / (2^depth − 1), as the PNG specification says),
 * 16-bit samples keep their high byte, palette indices of any depth look up the palette (tRNS alpha
 * included), and a greyscale or RGB tRNS sample is matched at the file's own depth. The structural
 * checks are those of decodePng. decodePng itself is unchanged: the library checks, quality checks and
 * comparisons keep refusing what they refused.
 */
export function decodePngAnyDepth(bytes: Uint8Array): RgbaImage {
  return decode(bytes, true)
}

function decode(bytes: Uint8Array, anyDepth: boolean): RgbaImage {
  if (bytes.length < SIGNATURE.length || SIGNATURE.some((value, i) => bytes[i] !== value)) {
    throw new PngError('Not a PNG file: the PNG signature is missing.')
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let header: Header | null = null
  let palette: Uint8Array | null = null
  let transparency: Uint8Array | null = null
  const idat: Uint8Array[] = []
  let idatClosed = false
  let ended = false
  let offset = SIGNATURE.length

  while (offset < bytes.length) {
    if (ended) throw new PngError(`${bytes.length - offset} unexpected bytes after the IEND chunk.`)
    if (bytes.length - offset < 12) throw new PngError(`Truncated chunk at byte ${offset}.`)
    const length = view.getUint32(offset)
    const type = chunkType(bytes, offset + 4)
    if (length > MAX_CHUNK_LENGTH) throw new PngError(`The ${type} chunk declares an invalid length ${length}.`)
    const dataStart = offset + 8
    const dataEnd = dataStart + length
    if (dataEnd + 4 > bytes.length) {
      throw new PngError(`Truncated ${type} chunk: ${length} bytes declared, the file ends before.`)
    }
    if (crc32(bytes.subarray(offset + 4, dataEnd)) !== view.getUint32(dataEnd)) {
      throw new PngError(`Bad CRC in the ${type} chunk at byte ${offset}.`)
    }
    const data = bytes.subarray(dataStart, dataEnd)
    if (header === null && type !== 'IHDR') throw new PngError(`The first chunk is ${type}, not IHDR.`)
    if (idat.length > 0 && type !== 'IDAT') idatClosed = true

    switch (type) {
      case 'IHDR':
        if (header !== null) throw new PngError('More than one IHDR chunk.')
        header = readHeader(data, anyDepth)
        break
      case 'PLTE':
        palette = readPalette(data, header!, palette, transparency, idat.length > 0)
        break
      case 'tRNS':
        transparency = readTransparency(data, header!, palette, transparency, idat.length > 0)
        break
      case 'IDAT':
        if (idatClosed) throw new PngError('The IDAT chunks are not consecutive.')
        idat.push(data)
        break
      case 'IEND':
        if (length !== 0) throw new PngError('The IEND chunk is not empty.')
        ended = true
        break
      default:
        // Bit 5 of the first byte clear: a critical chunk, which a reader must understand.
        if ((bytes[offset + 4]! & 0x20) === 0) throw new PngError(`Unknown critical chunk ${type}.`)
    }
    offset = dataEnd + 4
  }

  if (header === null) throw new PngError('The file has no IHDR chunk.')
  if (!ended) throw new PngError('The file ends before the IEND chunk.')
  if (idat.length === 0) throw new PngError('The file has no IDAT chunk.')
  if (header.colorType === COLOR_PALETTE && palette === null) {
    throw new PngError('A palette image without a PLTE chunk.')
  }

  if (anyDepth) return decodeAnyDepth(idat, header, palette, transparency)
  const { width, height, channels } = header
  const stride = width * channels
  const expected = height * (stride + 1)
  const compressed = idat.length === 1 ? idat[0]! : Buffer.concat(idat)
  let raw: Uint8Array
  try {
    raw = inflateSync(compressed, { maxOutputLength: expected })
  } catch (error) {
    const code = (error as { code?: unknown }).code
    if (code === 'ERR_BUFFER_TOO_LARGE') {
      throw new PngError(`The image data is longer than the ${expected} bytes of a ${width}×${height} image.`, {
        cause: error,
      })
    }
    throw new PngError(`The image data cannot be decompressed: ${(error as Error).message}`, { cause: error })
  }
  if (raw.length !== expected) {
    throw new PngError(`The image data has ${raw.length} bytes, a ${width}×${height} image needs ${expected}.`)
  }
  unfilter(raw, height, stride, channels)
  return { width, height, data: toRgba(raw, header, palette, transparency) }
}

/** Adam7 passes: first column, first row, column step, row step. */
const ADAM7: readonly (readonly [number, number, number, number])[] = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
]

interface Pass {
  readonly x0: number
  readonly y0: number
  readonly dx: number
  readonly dy: number
  /** Pixels per row and rows of the reduced image; both above 0 (empty passes are left out). */
  readonly width: number
  readonly height: number
  /** Bytes per scanline, filter byte excluded. */
  readonly stride: number
}

/** The image data of decodePngAnyDepth: any bit depth, interlaced or not, to RGBA 8 bits. */
function decodeAnyDepth(
  idat: readonly Uint8Array[],
  header: Header,
  palette: Uint8Array | null,
  transparency: Uint8Array | null,
): RgbaImage {
  const { width, height, channels, bitDepth } = header
  const bitsPerPixel = channels * bitDepth
  const bpp = Math.max(1, bitsPerPixel >> 3)
  const passes: Pass[] = []
  for (const [x0, y0, dx, dy] of header.interlace === 1 ? ADAM7 : [[0, 0, 1, 1] as const]) {
    const passWidth = Math.ceil((width - x0) / dx)
    const passHeight = Math.ceil((height - y0) / dy)
    if (passWidth <= 0 || passHeight <= 0) continue
    const stride = Math.ceil((passWidth * bitsPerPixel) / 8)
    passes.push({ x0, y0, dx, dy, width: passWidth, height: passHeight, stride })
  }
  const expected = passes.reduce((sum, pass) => sum + pass.height * (pass.stride + 1), 0)
  const compressed = idat.length === 1 ? idat[0]! : Buffer.concat(idat)
  let raw: Uint8Array
  try {
    raw = inflateSync(compressed, { maxOutputLength: expected })
  } catch (error) {
    const code = (error as { code?: unknown }).code
    if (code === 'ERR_BUFFER_TOO_LARGE') {
      throw new PngError(`The image data is longer than the ${expected} bytes of a ${width}×${height} image.`, {
        cause: error,
      })
    }
    throw new PngError(`The image data cannot be decompressed: ${(error as Error).message}`, { cause: error })
  }
  if (raw.length !== expected) {
    throw new PngError(`The image data has ${raw.length} bytes, a ${width}×${height} image needs ${expected}.`)
  }

  const read = sampleReader(raw, bitDepth)
  const toByte = bitDepth === 16 ? (v: number) => v >> 8 : bitDepth === 8 ? (v: number) => v : null
  const scale = 255 / ((1 << bitDepth) - 1) // greyscale below 8 bits: 1 → 255, 2 → 85, 4 → 17
  const to8 = toByte ?? ((v: number) => v * scale)
  const key = transparency === null || header.colorType === COLOR_PALETTE ? null : sampleValues(transparency)
  const entries = palette === null ? 0 : palette.length / 3
  const out = new Uint8Array(width * height * 4)
  let start = 0
  for (const pass of passes) {
    unfilter(raw, pass.height, pass.stride, bpp, start)
    for (let py = 0; py < pass.height; py++) {
      const row = start + py * (pass.stride + 1) + 1
      const y = pass.y0 + py * pass.dy
      for (let px = 0; px < pass.width; px++) {
        const x = pass.x0 + px * pass.dx
        const o = (y * width + x) * 4
        const s = px * channels // index of the pixel's first sample in the row
        switch (header.colorType) {
          case COLOR_PALETTE: {
            const k = read(row, s)
            if (k >= entries)
              throw new PngError(`Palette index ${k} out of range (${entries} entries) at (${x}, ${y}).`)
            out[o] = palette![k * 3]!
            out[o + 1] = palette![k * 3 + 1]!
            out[o + 2] = palette![k * 3 + 2]!
            out[o + 3] = transparency !== null && k < transparency.length ? transparency[k]! : 255
            break
          }
          case COLOR_GRAY: {
            const v = read(row, s)
            out[o] = out[o + 1] = out[o + 2] = to8(v)
            out[o + 3] = key !== null && v === key[0] ? 0 : 255
            break
          }
          case COLOR_GRAY_ALPHA: {
            out[o] = out[o + 1] = out[o + 2] = to8(read(row, s))
            out[o + 3] = to8(read(row, s + 1))
            break
          }
          case COLOR_RGB: {
            const r = read(row, s)
            const g = read(row, s + 1)
            const b = read(row, s + 2)
            out[o] = to8(r)
            out[o + 1] = to8(g)
            out[o + 2] = to8(b)
            out[o + 3] = key !== null && r === key[0] && g === key[1] && b === key[2] ? 0 : 255
            break
          }
          default: {
            out[o] = to8(read(row, s))
            out[o + 1] = to8(read(row, s + 1))
            out[o + 2] = to8(read(row, s + 2))
            out[o + 3] = to8(read(row, s + 3))
          }
        }
      }
    }
    start += pass.height * (pass.stride + 1)
  }
  return { width, height, data: out }
}

/** Reads sample number `index` of the scanline starting at `row`, at its own depth (unscaled). */
function sampleReader(raw: Uint8Array, bitDepth: number): (row: number, index: number) => number {
  if (bitDepth === 8) return (row, index) => raw[row + index]!
  if (bitDepth === 16) return (row, index) => (raw[row + index * 2]! << 8) | raw[row + index * 2 + 1]!
  const mask = (1 << bitDepth) - 1
  return (row, index) => {
    const bit = index * bitDepth
    // Samples below 8 bits are packed from the most significant bit of each byte.
    return (raw[row + (bit >> 3)]! >> (8 - bitDepth - (bit & 7))) & mask
  }
}

/** The 16-bit sample values of a greyscale or RGB tRNS chunk, compared at the file's own depth. */
function sampleValues(transparency: Uint8Array): number[] {
  const values: number[] = []
  for (let i = 0; i < transparency.length; i += 2) values.push((transparency[i]! << 8) | transparency[i + 1]!)
  return values
}

function chunkType(bytes: Uint8Array, at: number): string {
  let type = ''
  for (let i = at; i < at + 4; i++) {
    const c = bytes[i]!
    if (!((c >= 65 && c <= 90) || (c >= 97 && c <= 122))) {
      throw new PngError(`Invalid chunk type at byte ${at - 4}.`)
    }
    type += String.fromCharCode(c)
  }
  return type
}

function readHeader(data: Uint8Array, anyDepth: boolean): Header {
  if (data.length !== 13) throw new PngError(`The IHDR chunk has ${data.length} bytes instead of 13.`)
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const width = view.getUint32(0)
  const height = view.getUint32(4)
  const [bitDepth, colorType, compression, filter, interlace] = [data[8]!, data[9]!, data[10]!, data[11]!, data[12]!]
  if (width === 0 || height === 0) throw new PngError(`Invalid image dimensions ${width}×${height}.`)
  if (width > MAX_PNG_DIMENSION || height > MAX_PNG_DIMENSION || width * height > MAX_PNG_PIXELS) {
    throw new PngError(`The image is too large to decode: ${width}×${height}.`)
  }
  const depths: Record<number, readonly number[]> = {
    [COLOR_GRAY]: [1, 2, 4, 8, 16],
    [COLOR_RGB]: [8, 16],
    [COLOR_PALETTE]: [1, 2, 4, 8],
    [COLOR_GRAY_ALPHA]: [8, 16],
    [COLOR_RGBA]: [8, 16],
  }
  const allowed = depths[colorType]
  if (allowed === undefined) throw new PngError(`Invalid colour type ${colorType}.`)
  if (!allowed.includes(bitDepth)) throw new PngError(`Invalid bit depth ${bitDepth} for colour type ${colorType}.`)
  if (compression !== 0) throw new PngError(`Unknown compression method ${compression}.`)
  if (filter !== 0) throw new PngError(`Unknown filter method ${filter}.`)
  if (interlace === 1 && !anyDepth) throw new PngError('Interlaced (Adam7) PNG files are not supported.')
  if (interlace !== 0 && interlace !== 1) throw new PngError(`Unknown interlace method ${interlace}.`)
  if (bitDepth !== 8 && !anyDepth) {
    throw new PngError(`Bit depth ${bitDepth} is not supported: only 8 bits per channel are read.`)
  }
  const channels = colorType === COLOR_RGBA ? 4 : colorType === COLOR_RGB ? 3 : colorType === COLOR_GRAY_ALPHA ? 2 : 1
  return { width, height, colorType, channels, bitDepth, interlace }
}

function readPalette(
  data: Uint8Array,
  header: Header,
  palette: Uint8Array | null,
  transparency: Uint8Array | null,
  afterIdat: boolean,
): Uint8Array {
  if (palette !== null) throw new PngError('More than one PLTE chunk.')
  if (afterIdat) throw new PngError('The PLTE chunk comes after the image data.')
  if (transparency !== null) throw new PngError('The PLTE chunk comes after the tRNS chunk.')
  if (header.colorType === COLOR_GRAY || header.colorType === COLOR_GRAY_ALPHA) {
    throw new PngError('A grayscale image cannot have a PLTE chunk.')
  }
  if (data.length === 0 || data.length % 3 !== 0 || data.length > 256 * 3) {
    throw new PngError(`Invalid PLTE chunk of ${data.length} bytes.`)
  }
  return data
}

function readTransparency(
  data: Uint8Array,
  header: Header,
  palette: Uint8Array | null,
  transparency: Uint8Array | null,
  afterIdat: boolean,
): Uint8Array {
  if (transparency !== null) throw new PngError('More than one tRNS chunk.')
  if (afterIdat) throw new PngError('The tRNS chunk comes after the image data.')
  switch (header.colorType) {
    case COLOR_PALETTE:
      if (palette === null) throw new PngError('The tRNS chunk comes before the PLTE chunk.')
      if (data.length > palette.length / 3) {
        throw new PngError(`The tRNS chunk has ${data.length} entries for a palette of ${palette.length / 3}.`)
      }
      return data
    case COLOR_GRAY:
      if (data.length !== 2) throw new PngError(`Invalid tRNS chunk of ${data.length} bytes for a grayscale image.`)
      return data
    case COLOR_RGB:
      if (data.length !== 6) throw new PngError(`Invalid tRNS chunk of ${data.length} bytes for an RGB image.`)
      return data
    default:
      throw new PngError('An image with an alpha channel cannot have a tRNS chunk.')
  }
}

/**
 * Reverses the scanline filters in place; raw holds, from `start`, height × (1 filter byte + stride).
 * bpp is the number of bytes of one complete pixel, at least 1.
 */
function unfilter(raw: Uint8Array, height: number, stride: number, bpp: number, start = 0): void {
  for (let y = 0; y < height; y++) {
    const row = start + y * (stride + 1) + 1
    const up = row - stride - 1 // start of the previous scanline, valid when y > 0
    const filter = raw[row - 1]!
    switch (filter) {
      case 0:
        break
      case 1:
        for (let i = bpp; i < stride; i++) raw[row + i] = raw[row + i]! + raw[row + i - bpp]!
        break
      case 2:
        if (y > 0) for (let i = 0; i < stride; i++) raw[row + i] = raw[row + i]! + raw[up + i]!
        break
      case 3:
        if (y > 0) {
          for (let i = 0; i < bpp; i++) raw[row + i] = raw[row + i]! + (raw[up + i]! >> 1)
          for (let i = bpp; i < stride; i++) {
            raw[row + i] = raw[row + i]! + ((raw[row + i - bpp]! + raw[up + i]!) >> 1)
          }
        } else {
          for (let i = bpp; i < stride; i++) raw[row + i] = raw[row + i]! + (raw[row + i - bpp]! >> 1)
        }
        break
      case 4:
        if (y > 0) {
          for (let i = 0; i < bpp; i++) raw[row + i] = raw[row + i]! + raw[up + i]!
          for (let i = bpp; i < stride; i++) {
            raw[row + i] = raw[row + i]! + paeth(raw[row + i - bpp]!, raw[up + i]!, raw[up + i - bpp]!)
          }
        } else {
          // Without a previous row, Paeth always predicts the left byte.
          for (let i = bpp; i < stride; i++) raw[row + i] = raw[row + i]! + raw[row + i - bpp]!
        }
        break
      default:
        throw new PngError(`Unknown filter type ${filter} on row ${y}.`)
    }
  }
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c
  const pa = p > a ? p - a : a - p
  const pb = p > b ? p - b : b - p
  const pc = p > c ? p - c : c - p
  if (pa <= pb && pa <= pc) return a
  return pb <= pc ? b : c
}

function toRgba(
  raw: Uint8Array,
  header: Header,
  palette: Uint8Array | null,
  transparency: Uint8Array | null,
): Uint8Array {
  const { width, height, colorType, channels } = header
  const out = new Uint8Array(width * height * 4)
  const stride = width * channels
  let o = 0
  if (colorType === COLOR_RGBA) {
    for (let y = 0; y < height; y++) {
      const row = y * (stride + 1) + 1
      out.set(raw.subarray(row, row + stride), y * stride)
    }
    return out
  }
  if (colorType === COLOR_PALETTE) {
    const entries = palette!.length / 3
    const lut = new Uint8Array(256 * 4)
    for (let k = 0; k < entries; k++) {
      lut[k * 4] = palette![k * 3]!
      lut[k * 4 + 1] = palette![k * 3 + 1]!
      lut[k * 4 + 2] = palette![k * 3 + 2]!
      lut[k * 4 + 3] = transparency !== null && k < transparency.length ? transparency[k]! : 255
    }
    for (let y = 0; y < height; y++) {
      const row = y * (stride + 1) + 1
      for (let x = 0; x < width; x++, o += 4) {
        const k = raw[row + x]!
        if (k >= entries) throw new PngError(`Palette index ${k} out of range (${entries} entries) at (${x}, ${y}).`)
        out[o] = lut[k * 4]!
        out[o + 1] = lut[k * 4 + 1]!
        out[o + 2] = lut[k * 4 + 2]!
        out[o + 3] = lut[k * 4 + 3]!
      }
    }
    return out
  }
  // For bit depth 8 the tRNS sample values are 16-bit fields whose value must fit in 8 bits.
  const key = transparency === null ? null : sampleKey(transparency)
  for (let y = 0; y < height; y++) {
    let p = y * (stride + 1) + 1
    for (let x = 0; x < width; x++, o += 4) {
      if (colorType === COLOR_RGB) {
        const r = raw[p]!
        const g = raw[p + 1]!
        const b = raw[p + 2]!
        out[o] = r
        out[o + 1] = g
        out[o + 2] = b
        out[o + 3] = key !== null && r === key[0] && g === key[1] && b === key[2] ? 0 : 255
        p += 3
      } else if (colorType === COLOR_GRAY) {
        const v = raw[p]!
        out[o] = v
        out[o + 1] = v
        out[o + 2] = v
        out[o + 3] = key !== null && v === key[0] ? 0 : 255
        p += 1
      } else {
        const v = raw[p]!
        out[o] = v
        out[o + 1] = v
        out[o + 2] = v
        out[o + 3] = raw[p + 1]!
        p += 2
      }
    }
  }
  return out
}

/** The 16-bit sample values of a grayscale or RGB tRNS chunk (-1 where it cannot match 8 bits). */
function sampleKey(transparency: Uint8Array): number[] {
  const key: number[] = []
  for (let i = 0; i < transparency.length; i += 2) {
    const value = (transparency[i]! << 8) | transparency[i + 1]!
    key.push(value > 255 ? -1 : value)
  }
  return key
}

/**
 * Encodes an image as an RGBA 8-bit, non-interlaced PNG with IHDR, one IDAT and IEND. Each row
 * uses the filter (0 to 4) with the smallest sum of absolute signed differences, the lowest type on
 * a tie (as agents/common PngWriter); zlib level 6. The same pixels give the same bytes with the
 * same zlib.
 */
export function encodePng(image: RgbaImage): Uint8Array {
  assertRgbaImage(image)
  const { width, height, data } = image
  const stride = width * 4
  const filtered = new Uint8Array(height * (stride + 1))
  for (let y = 0; y < height; y++) {
    const row = y * stride
    const up = row - stride
    const hasUp = y > 0
    let s0 = 0
    let s1 = 0
    let s2 = 0
    let s3 = 0
    let s4 = 0
    for (let i = 0; i < stride; i++) {
      const x = data[row + i]!
      const a = i >= 4 ? data[row + i - 4]! : 0
      const b = hasUp ? data[up + i]! : 0
      const c = hasUp && i >= 4 ? data[up + i - 4]! : 0
      s0 += signedMagnitude(x)
      s1 += signedMagnitude(x - a)
      s2 += signedMagnitude(x - b)
      s3 += signedMagnitude(x - ((a + b) >> 1))
      s4 += signedMagnitude(x - paeth(a, b, c))
    }
    const sums = [s0, s1, s2, s3, s4]
    let best = 0
    for (let t = 1; t < 5; t++) if (sums[t]! < sums[best]!) best = t
    const o = y * (stride + 1)
    filtered[o] = best
    for (let i = 0; i < stride; i++) {
      const x = data[row + i]!
      const a = i >= 4 ? data[row + i - 4]! : 0
      const b = hasUp ? data[up + i]! : 0
      const c = hasUp && i >= 4 ? data[up + i - 4]! : 0
      const predicted = best === 0 ? 0 : best === 1 ? a : best === 2 ? b : best === 3 ? (a + b) >> 1 : paeth(a, b, c)
      filtered[o + 1 + i] = x - predicted
    }
  }

  const ihdr = new Uint8Array(13)
  const view = new DataView(ihdr.buffer)
  view.setUint32(0, width)
  view.setUint32(4, height)
  ihdr[8] = 8
  ihdr[9] = COLOR_RGBA
  const idat = deflateSync(filtered, { level: ENCODE_LEVEL })
  const parts = [Uint8Array.from(SIGNATURE), chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', new Uint8Array(0))]
  return Buffer.concat(parts)
}

/** |v| of the byte difference v read as a signed byte. */
function signedMagnitude(difference: number): number {
  const v = difference & 255
  return v < 128 ? v : 256 - v
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length)
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
  out.set(data, 8)
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)))
  return out
}

/**
 * The identity of an image's pixels, independent of how the PNG file was compressed; the same
 * value as agents/common imaging.PixelHash: "sha256:" and the lowercase hexadecimal SHA-256 of the
 * width and the height as 4-byte big-endian unsigned integers, then the RGBA bytes, top row first.
 */
export function pixelHash(image: RgbaImage): string {
  assertRgbaImage(image)
  const header = new Uint8Array(8)
  const view = new DataView(header.buffer)
  view.setUint32(0, image.width)
  view.setUint32(4, image.height)
  return `sha256:${createHash('sha256').update(header).update(image.data).digest('hex')}`
}
