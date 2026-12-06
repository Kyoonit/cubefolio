// NeoForge mod jars written by the tests themselves (wave U6C): neoforge.mods.toml texts, manifests,
// META-INF/jarjar/metadata.json, Jar-in-Jar nesting, and a jar that contains itself. Nothing from a real
// mod or from the game.
import zlib from 'node:zlib'
import { classFile, jar, type RawEntry } from './modFixtures.ts'

export interface NeoForgeDependencyFields {
  readonly modId: string
  readonly type?: string
  readonly versionRange?: string
  readonly ordering?: 'NONE' | 'BEFORE' | 'AFTER'
  readonly side?: string
}

export interface NeoForgeModFields {
  readonly modId: string
  readonly version?: string
  readonly displayName?: string
  readonly dependencies?: readonly NeoForgeDependencyFields[]
}

/** A neoforge.mods.toml text: one [[mods]] table per mod, each with its [[dependencies.<id>]]. */
export function neoforgeToml(mods: readonly NeoForgeModFields[]): string {
  const lines = ['modLoader = "javafml"', 'loaderVersion = "[1,)"', 'license = "MIT"']
  for (const mod of mods) {
    lines.push('[[mods]]', `modId = "${mod.modId}"`, `version = "${mod.version ?? '1.0.0'}"`)
    if (mod.displayName !== undefined) lines.push(`displayName = "${mod.displayName}"`)
  }
  for (const mod of mods) {
    for (const dependency of mod.dependencies ?? []) {
      lines.push(`[[dependencies.${mod.modId}]]`, `modId = "${dependency.modId}"`)
      if (dependency.type !== undefined) lines.push(`type = "${dependency.type}"`)
      if (dependency.versionRange !== undefined) lines.push(`versionRange = "${dependency.versionRange}"`)
      if (dependency.ordering !== undefined) lines.push(`ordering = "${dependency.ordering}"`)
      if (dependency.side !== undefined) lines.push(`side = "${dependency.side}"`)
    }
  }
  return `${lines.join('\n')}\n`
}

/** A META-INF/MANIFEST.MF of these main attributes. */
export function manifest(attributes: Readonly<Record<string, string>>): string {
  return `Manifest-Version: 1.0\r\n${Object.entries(attributes)
    .map(([name, value]) => `${name}: ${value}\r\n`)
    .join('')}\r\n`
}

export interface JarJarFields {
  readonly path: string
  readonly group?: string
  readonly artifact?: string
  readonly version?: string
  readonly range?: string
}

/** A META-INF/jarjar/metadata.json text, as NeoGradle and ModDevGradle write it. */
export function jarJarJson(jars: readonly JarJarFields[]): string {
  return JSON.stringify(
    {
      jars: jars.map((entry) => ({
        identifier: {
          group: entry.group ?? 'com.example',
          artifact: entry.artifact ?? entry.path.replace(/^.*\/|\.jar$/g, ''),
        },
        version: { range: entry.range ?? `[${entry.version ?? '1.0.0'},)`, artifactVersion: entry.version ?? '1.0.0' },
        path: entry.path,
        isObfuscated: false,
      })),
    },
    null,
    2,
  )
}

/** A nested jar to put in a NeoForge jar: its bytes and its Jar-in-Jar entry. */
export interface NestedJar extends Omit<JarJarFields, 'path'> {
  readonly bytes: Uint8Array
}

/**
 * A NeoForge mod jar: neoforge.mods.toml, one class of `classMajor`, the `files` given, and the nested
 * jars given (path → jar), listed in META-INF/jarjar/metadata.json in that order.
 */
export function neoforgeJar(
  mods: NeoForgeModFields | readonly NeoForgeModFields[],
  files: Readonly<Record<string, Uint8Array | string>> = {},
  nested: Readonly<Record<string, NestedJar>> = {},
  classMajor = 65,
): Buffer {
  const list = Array.isArray(mods) ? (mods as readonly NeoForgeModFields[]) : [mods as NeoForgeModFields]
  const first = list[0] as NeoForgeModFields
  const nestedEntries = Object.entries(nested)
  return jar({
    'META-INF/neoforge.mods.toml': neoforgeToml(list),
    [`com/example/${first.modId}/Main.class`]: classFile(classMajor),
    ...(nestedEntries.length === 0
      ? {}
      : { 'META-INF/jarjar/metadata.json': jarJarJson(nestedEntries.map(([path, entry]) => ({ ...entry, path }))) }),
    ...files,
    ...Object.fromEntries(nestedEntries.map(([path, entry]) => [path, entry.bytes])),
  })
}

/** A plain library jar (no neoforge.mods.toml): one class, and the files given. */
export function libraryJar(
  name: string,
  classMajor = 65,
  files: Readonly<Record<string, Uint8Array | string>> = {},
): Buffer {
  return jar({ [`org/example/${name}/Lib.class`]: classFile(classMajor), ...files })
}

// ---------------------------------------------------------------------------------------------
// A NeoForge jar that contains itself: modFixtures' DEFLATE quine (Russ Cox, "Zip Files All The Way
// Down", 2010), with two stored entries before the nested one (neoforge.mods.toml, then metadata.json
// padded with spaces, which JSON allows), so that META-INF/jarjar/metadata.json lists the jar itself.
// The prefix is longer than a Fabric jar's, so a repeat needs several length codes: a unit is 20 bytes
// here (modFixtures: 10), a literal op padded with empty stored blocks to that size.

const U = 20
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

function literalOp(units: number): Buffer {
  const bits = new Bits()
  // Each stored block header is 5 bytes: empty ones first, then the one of n units.
  for (let block = 0; block < U / 5 - 1; block++) storedHeader(bits, false, 0)
  storedHeader(bits, false, units * U)
  return bits.buffer()
}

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

function header(
  central: boolean,
  name: string,
  method: number,
  crc: number,
  compressed: number,
  size: number,
  offset = 0,
) {
  const nameBytes = Buffer.from(name, 'utf8')
  const bytes = Buffer.alloc(central ? 46 : 30)
  const at = central ? 2 : 0
  bytes.writeUInt32LE(central ? 0x02014b50 : 0x04034b50, 0)
  if (central) bytes.writeUInt16LE(20, 4)
  bytes.writeUInt16LE(20, 4 + at)
  bytes.writeUInt16LE(0x0800, 6 + at)
  bytes.writeUInt16LE(method, 8 + at)
  bytes.writeUInt16LE(0x21, 12 + at)
  bytes.writeUInt32LE(crc >>> 0, 14 + at)
  bytes.writeUInt32LE(compressed, 18 + at)
  bytes.writeUInt32LE(size, 22 + at)
  bytes.writeUInt16LE(nameBytes.length, 26 + at)
  if (central) bytes.writeUInt32LE(offset, 42)
  return Buffer.concat([bytes, nameBytes])
}

function buildSelfContaining(nested: string, extraP: number, extraS: number): Buffer {
  const toml = Buffer.from(neoforgeToml([{ modId: 'loop', displayName: 'Loop' }]), 'utf8')
  const json = jarJarJson([{ path: nested, artifact: 'loop' }])
  const tomlName = 'META-INF/neoforge.mods.toml'
  const jsonName = 'META-INF/jarjar/metadata.json'
  const rawP = 30 + tomlName.length + toml.length + 30 + jsonName.length + json.length + 30 + Buffer.byteLength(nested)
  const padP = ((U - (rawP % U)) % U) + extraP * U
  const meta = Buffer.from(json + ' '.repeat(padP), 'utf8')
  const pLength = rawP + padP
  const rawS = 46 + tomlName.length + 46 + jsonName.length + 46 + Buffer.byteLength(nested) + 22
  const comment = ((U - (rawS % U)) % U) + extraS * U
  const sLength = rawS + comment
  const p = pLength / U
  const s = sLength / U
  const qLength = U * (p + s + 30)
  const fileLength = pLength + qLength + sLength
  const { crc32 } = zlib
  const first = header(false, tomlName, 0, crc32(toml), toml.length, toml.length)
  const second = header(false, jsonName, 0, crc32(meta), meta.length, meta.length)
  const secondOffset = first.length + toml.length
  const nestedOffset = secondOffset + second.length + meta.length
  const prefix = Buffer.concat([first, toml, second, meta, header(false, nested, 8, 0, qLength, fileLength)])
  const directory = Buffer.concat([
    header(true, tomlName, 0, crc32(toml), toml.length, toml.length, 0),
    header(true, jsonName, 0, crc32(meta), meta.length, meta.length, secondOffset),
    header(true, nested, 8, 0, qLength, fileLength, nestedOffset),
  ])
  const endRecord = Buffer.alloc(22)
  endRecord.writeUInt32LE(0x06054b50, 0)
  endRecord.writeUInt16LE(3, 8)
  endRecord.writeUInt16LE(3, 10)
  endRecord.writeUInt32LE(directory.length, 12)
  endRecord.writeUInt32LE(pLength + qLength, 16)
  endRecord.writeUInt16LE(comment, 20)
  const suffix = Buffer.concat([directory, endRecord, Buffer.alloc(comment, 0x20)])
  const L = literalOp
  const Rp = repeatOp(p + 1, false)
  const R4 = repeatOp(4, false)
  const Rs = repeatOp(s + 1, true)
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

/** A NeoForge mod jar whose only Jar-in-Jar jar `nested` is the jar itself, byte for byte. */
export function selfContainingNeoForgeJar(nested = 'META-INF/jarjar/self.jar'): Buffer {
  for (let extraP = 0; extraP < 12; extraP++) {
    for (let extraS = 0; extraS < 12; extraS++) {
      try {
        return buildSelfContaining(nested, extraP, extraS)
      } catch (error) {
        if (!(error instanceof QuineSizeError)) throw error
      }
    }
  }
  throw new Error('no padding makes the self-containing jar fit')
}

export type { RawEntry }
