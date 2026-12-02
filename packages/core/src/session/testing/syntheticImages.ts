// TEST CODE ONLY (I-1): synthetic images written by the fake agent, never a render of the game.
// The PNG encoder and the pixel hash are written here on purpose, independently of imaging/png.ts,
// so that the engine's decoder and checks are tested against a second implementation.
import { createHash } from 'node:crypto'
import { crc32, deflateSync } from 'node:zlib'

/** RGBA, 8 bits, not premultiplied, top row first (same layout as imaging/png.ts). */
export interface TestImage {
  readonly width: number
  readonly height: number
  readonly data: Uint8Array
}

const PNG_SIGNATURE = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function chunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(data.length, 0)
  head.write(type, 4, 'latin1')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0)
  return Buffer.concat([head, data, crc])
}

/** A colour-type 6 (RGBA), 8-bit, non-interlaced PNG; every row uses filter 0. */
export function encodeTestPng(image: TestImage): Uint8Array {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(image.width, 0)
  header.writeUInt32BE(image.height, 4)
  header[8] = 8
  header[9] = 6
  const stride = image.width * 4
  const raw = Buffer.alloc((stride + 1) * image.height)
  for (let y = 0; y < image.height; y++) {
    raw[y * (stride + 1)] = 0
    raw.set(image.data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1)
  }
  return Buffer.concat([
    PNG_SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', new Uint8Array(0)),
  ])
}

/** docs/AGENT_PROTOCOL.md, section 4: SHA-256 of width and height (big-endian u32), then the RGBA bytes. */
export function testPixelHash(image: TestImage): string {
  const size = Buffer.alloc(8)
  size.writeUInt32BE(image.width, 0)
  size.writeUInt32BE(image.height, 4)
  return `sha256:${createHash('sha256').update(size).update(image.data).digest('hex')}`
}

function fill(size: number, pixel: (x: number, y: number) => readonly [number, number, number, number]): TestImage {
  const data = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) data.set(pixel(x, y), (y * size + x) * 4)
  }
  return { width: size, height: size, data }
}

const TRANSPARENT = [0, 0, 0, 0] as const

/** A green opaque square in the middle half, transparent around: passes every check. */
export function iconImage(size: number, rgb: readonly [number, number, number] = [40, 160, 60]): TestImage {
  const low = Math.floor(size / 4)
  const high = size - low
  return fill(size, (x, y) => (x >= low && x < high && y >= low && y < high ? [...rgb, 255] : TRANSPARENT))
}

/** Fully transparent. */
export function emptyImage(size: number): TestImage {
  return fill(size, () => TRANSPARENT)
}

/** The game's missing-texture checkerboard (magenta #F800F8 and black) in the middle half. */
export function missingTextureImage(size: number): TestImage {
  const low = Math.floor(size / 4)
  const high = size - low
  return fill(size, (x, y) => {
    if (x < low || x >= high || y < low || y >= high) return TRANSPARENT
    return (Math.floor(x / 2) + Math.floor(y / 2)) % 2 === 0 ? [248, 0, 248, 255] : [0, 0, 0, 255]
  })
}

/** Smallest box holding every pixel with alpha > 0, or null. */
export function testContentBox(image: TestImage): { x: number; y: number; w: number; h: number } | null {
  let minX = image.width
  let minY = image.height
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      if ((image.data[(y * image.width + x) * 4 + 3] ?? 0) === 0) continue
      minX = Math.min(minX, x)
      minY = Math.min(minY, y)
      maxX = Math.max(maxX, x)
      maxY = Math.max(maxY, y)
    }
  }
  return maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 }
}
