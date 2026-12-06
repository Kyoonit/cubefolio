// Resource packs written by the tests themselves (wave U6A): ZIP archives built byte by byte, hostile
// ones included (links, encryption, lying sizes), pack.mcmeta texts and client jars holding only a
// version.json. Nothing from the game: the "images" are a few bytes named .png.
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { crc32, deflateRawSync } from 'node:zlib'

export const tempDir = (label = 'pack') => mkdtemp(path.join(tmpdir(), `cubefolio-u6a-${label}-`))

export interface RawEntry {
  readonly name: string
  readonly data?: Uint8Array | string
  /** 0 stored (default), 8 deflated. */
  readonly method?: 0 | 8
  /** The uncompressed size written in the headers, when it should lie. */
  readonly declaredSize?: number
  /** General purpose flags; bit 0 marks an encrypted entry. */
  readonly flags?: number
  /** Version made by: the high byte is the host (3 = Unix, whose mode is in the external attributes). */
  readonly madeBy?: number
  readonly externalAttributes?: number
}

const UTF8 = 0x0800

/** A ZIP archive of `entries`, in the order given, exactly as described (no check at all). */
export function rawZip(entries: readonly RawEntry[]): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const entry of entries) {
    const data = typeof entry.data === 'string' ? Buffer.from(entry.data, 'utf8') : Buffer.from(entry.data ?? [])
    const method = entry.method ?? 0
    const stored = method === 8 ? deflateRawSync(data) : data
    const name = Buffer.from(entry.name, 'utf8')
    const size = entry.declaredSize ?? data.length
    const flags = UTF8 | (entry.flags ?? 0)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(flags, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0x21, 12)
    local.writeUInt32LE(crc32(data), 14)
    local.writeUInt32LE(stored.length, 18)
    local.writeUInt32LE(size, 22)
    local.writeUInt16LE(name.length, 26)
    locals.push(local, name, stored)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(entry.madeBy ?? 20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(flags, 8)
    central.writeUInt16LE(method, 10)
    central.writeUInt16LE(0, 12)
    central.writeUInt16LE(0x21, 14)
    central.writeUInt32LE(crc32(data), 16)
    central.writeUInt32LE(stored.length, 20)
    central.writeUInt32LE(size, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt32LE((entry.externalAttributes ?? 0) >>> 0, 38)
    central.writeUInt32LE(offset, 42)
    centrals.push(central, name)
    offset += 30 + name.length + stored.length
  }
  const directory = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, directory, end])
}

/** A pack.mcmeta text: `pack` section, then the other root sections. */
export function mcmeta(pack: Record<string, unknown>, rest: Record<string, unknown> = {}): string {
  return JSON.stringify({ pack: { description: 'A test pack', ...pack }, ...rest })
}

/** The bytes of a small fake image (never a texture of the game). */
export const image = (label: string) => Buffer.from(`\u0089PNG test ${label}`, 'utf8')

/** A well-formed pack ZIP of `files` (name → bytes or text), stored. */
export function packZip(files: Readonly<Record<string, Uint8Array | string>>): Buffer {
  return rawZip(Object.entries(files).map(([name, data]) => ({ name, data })))
}

/** Writes `bytes` to `<dir>/<name>` and returns the path. */
export async function writeIn(dir: string, name: string, bytes: Uint8Array | string): Promise<string> {
  const file = path.join(dir, name)
  await writeFile(file, bytes)
  return file
}

/** A client jar holding only version.json with this `pack_version` (or none). */
export async function clientJar(dir: string, packVersion: unknown): Promise<string> {
  const files: RawEntry[] = [{ name: 'net/minecraft/client/Main.class', data: 'code' }]
  if (packVersion !== undefined)
    files.push({ name: 'version.json', data: JSON.stringify({ id: 'x', pack_version: packVersion }) })
  return writeIn(dir, `client-${Math.random().toString(16).slice(2)}.jar`, rawZip(files))
}
