// Draws the application icon (apps/desktop/build/icon.ico): an isometric cube of our own on a dark
// rounded square, rendered here pixel by pixel (no game image, no dependency, I-1/I-4). The .ico
// holds PNG images of 16 to 256 px, as Windows reads them. Run: node scripts/release/makeIcon.mjs
// [--out <file.ico>]. The result is committed (apps/desktop/build/ is whitelisted by the hygiene check).
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'

export const ICON_SIZES = [16, 24, 32, 48, 64, 128, 256]

const BACKGROUND = [0x1b, 0x23, 0x30]
const FACES = [
  {
    color: [0x7f, 0xd1, 0x8b],
    points: [
      [0.5, 0.18],
      [0.78, 0.34],
      [0.5, 0.5],
      [0.22, 0.34],
    ],
  },
  {
    color: [0x4a, 0x9f, 0x6a],
    points: [
      [0.22, 0.34],
      [0.5, 0.5],
      [0.5, 0.82],
      [0.22, 0.66],
    ],
  },
  {
    color: [0x2f, 0x6f, 0x4d],
    points: [
      [0.5, 0.5],
      [0.78, 0.34],
      [0.78, 0.66],
      [0.5, 0.82],
    ],
  },
]

/** Point inside a convex polygon given in a consistent winding order. */
function inside(polygon, x, y) {
  let sign = 0
  for (let i = 0; i < polygon.length; i += 1) {
    const [ax, ay] = polygon[i]
    const [bx, by] = polygon[(i + 1) % polygon.length]
    const cross = (bx - ax) * (y - ay) - (by - ay) * (x - ax)
    if (cross === 0) continue
    if (sign === 0) sign = Math.sign(cross)
    else if (Math.sign(cross) !== sign) return false
  }
  return true
}

function insideRoundedSquare(x, y, radius) {
  const dx = Math.max(radius - x, x - (1 - radius), 0)
  const dy = Math.max(radius - y, y - (1 - radius), 0)
  return dx * dx + dy * dy <= radius * radius
}

/** RGBA pixels of the icon at `size`, 4x4 supersampled. */
export function drawIcon(size) {
  const rgba = Buffer.alloc(size * size * 4)
  const samples = 4
  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      for (let sy = 0; sy < samples; sy += 1) {
        for (let sx = 0; sx < samples; sx += 1) {
          const x = (px + (sx + 0.5) / samples) / size
          const y = (py + (sy + 0.5) / samples) / size
          if (!insideRoundedSquare(x, y, 0.18)) continue
          const face = FACES.find((candidate) => inside(candidate.points, x, y))
          const [cr, cg, cb] = face === undefined ? BACKGROUND : face.color
          r += cr
          g += cg
          b += cb
          a += 1
        }
      }
      const offset = (py * size + px) * 4
      if (a > 0) {
        rgba[offset] = Math.round(r / a)
        rgba[offset + 1] = Math.round(g / a)
        rgba[offset + 2] = Math.round(b / a)
      }
      rgba[offset + 3] = Math.round((a / (samples * samples)) * 255)
    }
  }
  return rgba
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc32(buffer) {
  let c = 0xffffffff
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, 'latin1')
  data.copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length)
  return out
}

export function encodePng(size, rgba) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header[8] = 8
  header[9] = 6
  const rows = Buffer.alloc(size * (size * 4 + 1))
  for (let y = 0; y < size; y += 1) rgba.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4)
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

export function buildIco(sizes = ICON_SIZES) {
  const images = sizes.map((size) => ({ size, png: encodePng(size, drawIcon(size)) }))
  const directory = Buffer.alloc(6 + images.length * 16)
  directory.writeUInt16LE(1, 2)
  directory.writeUInt16LE(images.length, 4)
  let offset = directory.length
  images.forEach(({ size, png }, index) => {
    const entry = 6 + index * 16
    directory[entry] = size >= 256 ? 0 : size
    directory[entry + 1] = size >= 256 ? 0 : size
    directory.writeUInt16LE(1, entry + 4)
    directory.writeUInt16LE(32, entry + 6)
    directory.writeUInt32LE(png.length, entry + 8)
    directory.writeUInt32LE(offset, entry + 12)
    offset += png.length
  })
  return Buffer.concat([directory, ...images.map((image) => image.png)])
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const flag = process.argv.indexOf('--out')
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
  const out =
    flag === -1 ? path.join(root, 'apps', 'desktop', 'build', 'icon.ico') : path.resolve(process.argv[flag + 1] ?? '')
  mkdirSync(path.dirname(out), { recursive: true })
  const ico = buildIco()
  writeFileSync(out, ico)
  console.log(`${out}: ${ico.length} bytes, sizes ${ICON_SIZES.join(', ')}`)
}
