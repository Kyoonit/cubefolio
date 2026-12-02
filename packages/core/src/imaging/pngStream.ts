// PNG writing in bands, for images too large to hold whole (the sprite sheets of an export,
// docs/ASSET_FORMAT.md, C.4): the rows are filtered as they come, with the same choice of filter as
// encodePng, and compressed in pieces of about FLUSH_BYTES, each piece an IDAT chunk. Memory holds
// the last row, the rows not yet compressed and the compressed output. Node only (node:zlib).
//
// The zlib stream is written by hand around raw deflate pieces: each piece but the last ends with a
// sync flush (byte aligned, no final block), so the pieces join into one valid deflate stream, which
// the zlib header, the final block and the Adler-32 of all the filtered bytes complete.
import { constants, crc32, deflateRawSync } from 'node:zlib'

export interface PngStreamEncoder {
  /** Adds whole rows: rows.length === count × width × 4 bytes RGBA (straight alpha), top row first. */
  writeRows(rows: Uint8Array): void
  /** Ends the image; returns the whole PNG (its pieces joined). Throws unless every row came. */
  finish(): Uint8Array
}

const SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)
/** zlib header: deflate with a 32 KiB window, default level; (0x78 × 256 + 0x9c) is a multiple of 31. */
const ZLIB_HEADER = Uint8Array.of(0x78, 0x9c)
/** zlib level, as encodePng. */
const LEVEL = 6
/** Filtered bytes compressed together (one IDAT chunk each). */
const FLUSH_BYTES = 1 << 18
const COLOR_RGBA = 6
/** Largest width or height of a PNG file (2^31 − 1). */
const MAX_DIMENSION = 0x7fffffff
const ADLER_MODULO = 65521
/** Bytes summed before the Adler-32 sums are reduced (zlib's NMAX). */
const ADLER_RUN = 5552

/**
 * A PNG encoder fed in bands of rows. The output is an RGBA 8-bit, non-interlaced PNG whose
 * decoded pixels are exactly those given (identical to encodePng of the same image; the bytes may
 * differ, the image being compressed in pieces). Throws a RangeError for invalid dimensions.
 */
export function createPngStreamEncoder(width: number, height: number): PngStreamEncoder {
  if (!Number.isInteger(width) || width < 1 || width > MAX_DIMENSION) {
    throw new RangeError(`Invalid PNG width ${String(width)}.`)
  }
  if (!Number.isInteger(height) || height < 1 || height > MAX_DIMENSION) {
    throw new RangeError(`Invalid PNG height ${String(height)}.`)
  }
  const stride = width * 4
  const header = new Uint8Array(13)
  const view = new DataView(header.buffer)
  view.setUint32(0, width)
  view.setUint32(4, height)
  header[8] = 8
  header[9] = COLOR_RGBA

  const output: Uint8Array[] = [SIGNATURE, chunk('IHDR', header)]
  let pending: Uint8Array[] = []
  let pendingBytes = 0
  let adler = 1
  let firstPiece = true
  let previous: Uint8Array | null = null
  let rowsWritten = 0
  let finished = false

  const compress = (final: boolean): void => {
    const input = pending.length === 1 ? pending[0]! : Buffer.concat(pending)
    pending = []
    pendingBytes = 0
    adler = adler32(adler, input)
    const deflated = deflateRawSync(input, {
      level: LEVEL,
      finishFlush: final ? constants.Z_FINISH : constants.Z_SYNC_FLUSH,
    })
    const parts: Uint8Array[] = []
    if (firstPiece) parts.push(ZLIB_HEADER)
    parts.push(deflated)
    if (final) {
      const trailer = new Uint8Array(4)
      new DataView(trailer.buffer).setUint32(0, adler)
      parts.push(trailer)
    }
    firstPiece = false
    output.push(chunk('IDAT', parts.length === 1 ? parts[0]! : Buffer.concat(parts)))
  }

  return {
    writeRows(rows: Uint8Array): void {
      if (finished) throw new Error('The PNG is already finished.')
      if (rows.length === 0 || rows.length % stride !== 0) {
        throw new RangeError(`${rows.length} bytes are not whole rows of ${stride} bytes (${width} px RGBA).`)
      }
      const count = rows.length / stride
      if (rowsWritten + count > height) {
        throw new RangeError(`${rowsWritten + count} rows for an image ${height} rows high.`)
      }
      const filtered = new Uint8Array(count * (stride + 1))
      for (let r = 0; r < count; r++) {
        const row = rows.subarray(r * stride, (r + 1) * stride)
        const up = r === 0 ? previous : rows.subarray((r - 1) * stride, r * stride)
        filterRow(row, up, filtered.subarray(r * (stride + 1), (r + 1) * (stride + 1)))
      }
      // A copy: the caller may reuse its buffer for the next band.
      previous = rows.slice((count - 1) * stride)
      rowsWritten += count
      pending.push(filtered)
      pendingBytes += filtered.length
      if (pendingBytes >= FLUSH_BYTES) compress(false)
    },
    finish(): Uint8Array {
      if (finished) throw new Error('The PNG is already finished.')
      if (rowsWritten !== height) {
        throw new RangeError(`The PNG received ${rowsWritten} of its ${height} rows.`)
      }
      finished = true
      compress(true)
      output.push(chunk('IEND', new Uint8Array(0)))
      return Buffer.concat(output)
    },
  }
}

/**
 * Writes the filter type and the filtered bytes of one row into out (stride + 1 bytes): the filter
 * (0 to 4) with the smallest sum of absolute signed differences, the lowest type on a tie, as
 * encodePng (png.ts) and agents/common PngWriter.
 */
function filterRow(row: Uint8Array, up: Uint8Array | null, out: Uint8Array): void {
  const stride = row.length
  let s0 = 0
  let s1 = 0
  let s2 = 0
  let s3 = 0
  let s4 = 0
  for (let i = 0; i < stride; i++) {
    const x = row[i]!
    const a = i >= 4 ? row[i - 4]! : 0
    const b = up !== null ? up[i]! : 0
    const c = up !== null && i >= 4 ? up[i - 4]! : 0
    s0 += signedMagnitude(x)
    s1 += signedMagnitude(x - a)
    s2 += signedMagnitude(x - b)
    s3 += signedMagnitude(x - ((a + b) >> 1))
    s4 += signedMagnitude(x - paeth(a, b, c))
  }
  const sums = [s0, s1, s2, s3, s4]
  let best = 0
  for (let t = 1; t < 5; t++) if (sums[t]! < sums[best]!) best = t
  out[0] = best
  for (let i = 0; i < stride; i++) {
    const x = row[i]!
    const a = i >= 4 ? row[i - 4]! : 0
    const b = up !== null ? up[i]! : 0
    const c = up !== null && i >= 4 ? up[i - 4]! : 0
    const predicted = best === 0 ? 0 : best === 1 ? a : best === 2 ? b : best === 3 ? (a + b) >> 1 : paeth(a, b, c)
    out[1 + i] = x - predicted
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

/** |v| of the byte difference v read as a signed byte. */
function signedMagnitude(difference: number): number {
  const v = difference & 255
  return v < 128 ? v : 256 - v
}

/** Adler-32 (RFC 1950) of data, continued from adler (1 for a new stream). */
function adler32(adler: number, data: Uint8Array): number {
  let a = adler & 0xffff
  let b = adler >>> 16
  let i = 0
  while (i < data.length) {
    const end = Math.min(i + ADLER_RUN, data.length)
    for (; i < end; i++) {
      a += data[i]!
      b += a
    }
    a %= ADLER_MODULO
    b %= ADLER_MODULO
  }
  return ((b << 16) | a) >>> 0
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
