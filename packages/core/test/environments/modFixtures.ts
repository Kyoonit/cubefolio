// Mod jars written by the tests themselves (wave U6B): ZIP archives built byte by byte with
// packFixtures' rawZip, hostile ones included, fabric.mod.json texts, NeoForge and Forge descriptors,
// and class files that are only a header. Nothing from a real mod or from the game.
import { createHash } from 'node:crypto'
import zlib from 'node:zlib'
import { rawZip, type RawEntry } from './packFixtures.ts'

export { rawZip, type RawEntry, tempDir, writeIn } from './packFixtures.ts'

export const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

/** The first bytes of a class file of this major version (52: Java 8, 65: Java 21, 143: Java 99). */
export function classFile(major: number): Buffer {
  const bytes = Buffer.alloc(16)
  bytes.writeUInt32BE(0xcafebabe, 0)
  bytes.writeUInt16BE(0, 4)
  bytes.writeUInt16BE(major, 6)
  return bytes
}

export interface FabricJson {
  readonly id: string
  readonly version?: string
  readonly name?: string
  readonly environment?: '*' | 'client' | 'server'
  readonly jars?: readonly string[]
  readonly provides?: readonly string[]
  readonly depends?: Readonly<Record<string, string | readonly string[]>>
  readonly [field: string]: unknown
}

/** A fabric.mod.json text (schemaVersion 1). */
export function fabricModJson(fields: FabricJson): string {
  const { jars, ...rest } = fields
  return JSON.stringify({
    schemaVersion: 1,
    version: '1.0.0',
    environment: '*',
    ...rest,
    ...(jars === undefined ? {} : { jars: jars.map((file) => ({ file })) }),
  })
}

/** A jar of `files` (name → bytes or text), stored, in the order given. */
export function jar(files: Readonly<Record<string, Uint8Array | string>>): Buffer {
  return rawZip(Object.entries(files).map(([name, data]) => ({ name, data })))
}

/**
 * A Fabric mod jar: fabric.mod.json, one class of `classMajor`, the `files` given, and the nested
 * jars given (path → bytes), listed in `jars` in that order.
 */
export function fabricJar(
  fields: FabricJson,
  files: Readonly<Record<string, Uint8Array | string>> = {},
  nested: Readonly<Record<string, Uint8Array>> = {},
  classMajor = 65,
): Buffer {
  return jar({
    'fabric.mod.json': fabricModJson({ ...fields, jars: [...(fields.jars ?? []), ...Object.keys(nested)] }),
    [`com/example/${fields.id.replace(/[^a-z0-9]/g, '_')}/Main.class`]: classFile(classMajor),
    ...files,
    ...nested,
  })
}

/** A jar whose entries are exactly `entries` after a valid fabric.mod.json. */
export function fabricJarWith(id: string, entries: readonly RawEntry[]): Buffer {
  return rawZip([{ name: 'fabric.mod.json', data: fabricModJson({ id }) }, ...entries])
}

// ---------------------------------------------------------------------------------------------
// A jar that contains itself: its nested jar, once inflated, is the whole jar byte for byte (same
// SHA-256). Built as a DEFLATE quine with a prefix and a suffix (the construction of Russ Cox, "Zip
// Files All The Way Down", 2010): every instruction is one unit of U bytes, a literal Ln (stored
// blocks: n units follow, copied out) or a repeat Rn (a fixed-Huffman block copying the last n units,
// padded with empty blocks to U bytes). The program prints P (the local headers before the deflated
// data), itself, then S (the central directory). CRC-32 of the nested entry is left 0: yauzl does not
// check it, and the store does not either (packStore README, Limits).

const U = 10
const LENGTH_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258,
]
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0]
const DISTANCE_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145,
  8193, 12289, 16385, 24577,
]
const DISTANCE_EXTRA = [
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13,
]

class QuineSizeError extends Error {}

/** A DEFLATE bit stream: numbers least significant bit first, Huffman codes most significant bit first. */
class Bits {
  private readonly out: number[] = []
  private used = 8
  get length(): number {
    return this.out.length * 8 - (8 - this.used)
  }
  bit(value: number): void {
    if (this.used === 8) {
      this.out.push(0)
      this.used = 0
    }
    if (value !== 0) this.out[this.out.length - 1] = (this.out[this.out.length - 1] as number) | (1 << this.used)
    this.used++
  }
  number(value: number, count: number): void {
    for (let i = 0; i < count; i++) this.bit((value >> i) & 1)
  }
  code(value: number, count: number): void {
    for (let i = count - 1; i >= 0; i--) this.bit((value >> i) & 1)
  }
  raw(bytes: readonly number[]): void {
    this.used = 8
    this.out.push(...bytes)
  }
  buffer(): Buffer {
    return Buffer.from(this.out)
  }
}

const lastIndexAtMost = (bases: readonly number[], value: number) => {
  let found = 0
  for (let i = 0; i < bases.length; i++) if ((bases[i] as number) <= value) found = i
  return found
}

function literalLength(bits: Bits, symbol: number): void {
  if (symbol <= 143) bits.code(0x30 + symbol, 8)
  else if (symbol <= 255) bits.code(0x190 + symbol - 144, 9)
  else if (symbol <= 279) bits.code(symbol - 256, 7)
  else bits.code(0xc0 + symbol - 280, 8)
}

function storedHeader(bits: Bits, final: boolean, length: number): void {
  bits.number(final ? 1 : 0, 1)
  bits.number(0, 2)
  const inverse = ~length & 0xffff
  bits.raw([length & 0xff, length >> 8, inverse & 0xff, inverse >> 8])
}

/** Ln: an empty stored block, then a stored block of n units (U = 10 bytes). */
function literalOp(units: number): Buffer {
  const bits = new Bits()
  storedHeader(bits, false, 0)
  storedHeader(bits, false, units * U)
  return bits.buffer()
}

/** Rn: copies of the last n units, end of block, empty fixed blocks, then an empty stored block to realign. */
function repeatOp(units: number, final: boolean): Buffer {
  const bits = new Bits()
  bits.number(0, 1)
  bits.number(1, 2)
  const distance = units * U
  let remaining = distance
  while (remaining > 0) {
    let chunk = Math.min(258, remaining)
    if (remaining - chunk > 0 && remaining - chunk < 3) chunk = remaining - 3
    const lengthIndex = lastIndexAtMost(LENGTH_BASE, chunk)
    literalLength(bits, 257 + lengthIndex)
    bits.number(chunk - (LENGTH_BASE[lengthIndex] as number), LENGTH_EXTRA[lengthIndex] as number)
    const distanceIndex = lastIndexAtMost(DISTANCE_BASE, distance)
    bits.code(distanceIndex, 5)
    bits.number(distance - (DISTANCE_BASE[distanceIndex] as number), DISTANCE_EXTRA[distanceIndex] as number)
    remaining -= chunk
  }
  literalLength(bits, 256)
  const bytesWith = (extraBits: number) => Math.ceil((bits.length + extraBits + 3) / 8) + 4
  while (bytesWith(0) < U) {
    bits.number(0, 1)
    bits.number(1, 2)
    literalLength(bits, 256)
  }
  if (bytesWith(0) !== U) throw new QuineSizeError(`R${units} does not fit in ${U} bytes`)
  storedHeader(bits, final, 0)
  return bits.buffer()
}

function localHeader(name: string, method: number, crc: number, compressed: number, size: number): Buffer {
  const nameBytes = Buffer.from(name, 'utf8')
  const header = Buffer.alloc(30)
  header.writeUInt32LE(0x04034b50, 0)
  header.writeUInt16LE(20, 4)
  header.writeUInt16LE(0x0800, 6)
  header.writeUInt16LE(method, 8)
  header.writeUInt16LE(0x21, 12)
  header.writeUInt32LE(crc >>> 0, 14)
  header.writeUInt32LE(compressed, 18)
  header.writeUInt32LE(size, 22)
  header.writeUInt16LE(nameBytes.length, 26)
  return Buffer.concat([header, nameBytes])
}

function centralHeader(name: string, method: number, crc: number, compressed: number, size: number, offset: number) {
  const nameBytes = Buffer.from(name, 'utf8')
  const header = Buffer.alloc(46)
  header.writeUInt32LE(0x02014b50, 0)
  header.writeUInt16LE(20, 4)
  header.writeUInt16LE(20, 6)
  header.writeUInt16LE(0x0800, 8)
  header.writeUInt16LE(method, 10)
  header.writeUInt16LE(0x21, 14)
  header.writeUInt32LE(crc >>> 0, 16)
  header.writeUInt32LE(compressed, 20)
  header.writeUInt32LE(size, 24)
  header.writeUInt16LE(nameBytes.length, 28)
  header.writeUInt32LE(offset, 42)
  return Buffer.concat([header, nameBytes])
}

function buildSelfContaining(nested: string, extraP: number, extraS: number): Buffer {
  const json = fabricModJson({ id: 'loop', name: 'Loop', jars: [nested] })
  const rawP = 30 + 'fabric.mod.json'.length + json.length + 30 + Buffer.byteLength(nested)
  const padP = ((U - (rawP % U)) % U) + extraP * U
  const fmj = Buffer.from(json + ' '.repeat(padP), 'utf8')
  const pLength = rawP + padP
  const rawS = 46 + 'fabric.mod.json'.length + 46 + Buffer.byteLength(nested) + 22
  const comment = ((U - (rawS % U)) % U) + extraS * U
  const sLength = rawS + comment
  const p = pLength / U
  const s = sLength / U
  const qLength = U * (p + s + 30)
  const fileLength = pLength + qLength + sLength
  const { crc32 } = zlib
  const header1 = localHeader('fabric.mod.json', 0, crc32(fmj), fmj.length, fmj.length)
  const prefix = Buffer.concat([header1, fmj, localHeader(nested, 8, 0, qLength, fileLength)])
  const endRecord = Buffer.alloc(22)
  const directory = Buffer.concat([
    centralHeader('fabric.mod.json', 0, crc32(fmj), fmj.length, fmj.length, 0),
    centralHeader(nested, 8, 0, qLength, fileLength, header1.length + fmj.length),
  ])
  endRecord.writeUInt32LE(0x06054b50, 0)
  endRecord.writeUInt16LE(2, 8)
  endRecord.writeUInt16LE(2, 10)
  endRecord.writeUInt32LE(directory.length, 12)
  endRecord.writeUInt32LE(pLength + qLength, 16)
  endRecord.writeUInt16LE(comment, 20)
  const suffix = Buffer.concat([directory, endRecord, Buffer.alloc(comment, 0x20)])
  const L = literalOp
  const Rp = repeatOp(p + 1, false)
  const R4 = repeatOp(4, false)
  const Rs = repeatOp(s + 1, true)
  // The program of the construction, as bytes: L(p+1) P L(p+1) R(p+1) L1 R(p+1) L1 L1 L4 R(p+1) L1 L1
  // L4 R4 L4 R4 L4 R4 L4 R4 L4 R4 L0 L0 L(s+1) R4 L0 L0 L(s+1) R(s+1) S R(s+1).
  const program = Buffer.concat([
    L(p + 1),
    prefix,
    L(p + 1),
    Rp,
    L(1),
    Rp,
    L(1),
    L(1),
    L(4),
    Rp,
    L(1),
    L(1),
    L(4),
    R4,
    L(4),
    R4,
    L(4),
    R4,
    L(4),
    R4,
    L(4),
    R4,
    L(0),
    L(0),
    L(s + 1),
    R4,
    L(0),
    L(0),
    L(s + 1),
    Rs,
    suffix,
    Rs,
  ])
  const file = Buffer.concat([prefix, program, suffix])
  if (program.length !== qLength || !zlib.inflateRawSync(program).equals(file)) {
    throw new Error('the self-containing jar does not reproduce itself')
  }
  return file
}

/** A Fabric mod jar whose only nested jar `nested` is the jar itself, byte for byte. */
export function selfContainingJar(nested = 'META-INF/jars/self.jar'): Buffer {
  for (let extraP = 0; extraP < 4; extraP++) {
    for (let extraS = 0; extraS < 4; extraS++) {
      try {
        return buildSelfContaining(nested, extraP, extraS)
      } catch (error) {
        if (!(error instanceof QuineSizeError)) throw error
      }
    }
  }
  throw new Error('no padding makes the self-containing jar fit')
}

/** A ZIP64 archive of `count` empty entries, fabric.mod.json first (more than a plain ZIP holds). */
export function zip64Jar(count: number): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (let i = 0; i < count; i++) {
    const name = Buffer.from(i === 0 ? 'fabric.mod.json' : `f/${i}`, 'utf8')
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(name.length, 26)
    locals.push(local, name)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(45, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt32LE(offset, 42)
    centrals.push(central, name)
    offset += 30 + name.length
  }
  const directory = Buffer.concat(centrals)
  const record = Buffer.alloc(56)
  record.writeUInt32LE(0x06064b50, 0)
  record.writeBigUInt64LE(44n, 4)
  record.writeUInt16LE(45, 12)
  record.writeUInt16LE(45, 14)
  record.writeBigUInt64LE(BigInt(count), 24)
  record.writeBigUInt64LE(BigInt(count), 32)
  record.writeBigUInt64LE(BigInt(directory.length), 40)
  record.writeBigUInt64LE(BigInt(offset), 48)
  const locator = Buffer.alloc(20)
  locator.writeUInt32LE(0x07064b50, 0)
  locator.writeBigUInt64LE(BigInt(offset + directory.length), 8)
  locator.writeUInt32LE(1, 16)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(0xffff, 8)
  end.writeUInt16LE(0xffff, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(0xffffffff, 16)
  return Buffer.concat([...locals, directory, record, locator, end])
}
