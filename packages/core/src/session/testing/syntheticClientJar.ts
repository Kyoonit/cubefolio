// TEST CODE ONLY (I-1, I-4): a small client jar drawn by us, nothing from the game, for the test
// entry point of the desktop engine (npm run test:e2e) and the tests. It holds what the resource
// graph reads: version.json, two models with their textures (stone as a cube, diamond as a flat
// item) and the item definitions of the 1.21.4+ epoch. Elements without a model here are code
// driven, as the engine treats them in a real jar. Written next to the store's other versions by
// the test backend, never shipped (the e2e build is a test build).
import { crc32 } from 'node:zlib'
import { encodeTestPng } from './syntheticImages.ts'

const DOS_TIME = 0
const DOS_DATE = (0 << 9) | (1 << 5) | 1
const UTF8_FLAG = 0x0800

/**
 * A zip whose entries are stored (method 0), sorted, with a directory entry for each folder, as a
 * client jar holds them. Sizes stay under 4 GiB and the count under 65 535 (no zip64).
 */
export function buildStoredZip(files: ReadonlyMap<string, Uint8Array>): Buffer {
  const names = new Set<string>()
  for (const path of files.keys()) {
    if (path.length === 0 || path.startsWith('/') || path.endsWith('/') || path.includes('\\')) {
      throw new Error(`bad path in a synthetic jar: ${path}`)
    }
    const parts = path.split('/')
    for (let depth = 1; depth < parts.length; depth++) names.add(`${parts.slice(0, depth).join('/')}/`)
    names.add(path)
  }
  const sorted = [...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  if (sorted.length > 0xffff) throw new Error('too many entries for a zip without zip64')

  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const name of sorted) {
    const directory = name.endsWith('/')
    const data = directory ? Buffer.alloc(0) : Buffer.from(files.get(name) ?? new Uint8Array(0))
    const nameBytes = Buffer.from(name, 'utf8')
    const crc = crc32(data)

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(10, 4)
    local.writeUInt16LE(UTF8_FLAG, 6)
    local.writeUInt16LE(0, 8)
    local.writeUInt16LE(DOS_TIME, 10)
    local.writeUInt16LE(DOS_DATE, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    local.writeUInt16LE(0, 28)
    locals.push(local, nameBytes, data)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(10, 6)
    central.writeUInt16LE(UTF8_FLAG, 8)
    central.writeUInt16LE(0, 10)
    central.writeUInt16LE(DOS_TIME, 12)
    central.writeUInt16LE(DOS_DATE, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(nameBytes.length, 28)
    central.writeUInt32LE(directory ? 0x10 : 0, 38)
    central.writeUInt32LE(offset, 42)
    centrals.push(central, nameBytes)

    offset += local.length + nameBytes.length + data.length
  }
  const directoryBytes = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(sorted.length, 8)
  end.writeUInt16LE(sorted.length, 10)
  end.writeUInt32LE(directoryBytes.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, directoryBytes, end])
}

/** A square texture of one opaque colour. */
function flatTexture(size: number, rgb: readonly [number, number, number]): Uint8Array {
  const data = new Uint8Array(size * size * 4)
  for (let pixel = 0; pixel < size * size; pixel++) data.set([...rgb, 255], pixel * 4)
  return encodeTestPng({ width: size, height: size, data })
}

const text = (value: string) => new Uint8Array(Buffer.from(value, 'utf8'))
const json = (value: unknown) => text(`${JSON.stringify(value)}\n`)

const CUBE_FACES = Object.fromEntries(
  ['down', 'up', 'north', 'south', 'west', 'east'].map((face) => [face, { texture: `#${face}`, cullface: face }]),
)

/** The files of the synthetic client jar of `version` (1.21.4+ layout). */
export function syntheticClientJarFiles(version: string): Map<string, Uint8Array> {
  return new Map<string, Uint8Array>([
    ['META-INF/MANIFEST.MF', text('Manifest-Version: 1.0\n')],
    ['version.json', json({ id: version, synthetic: true })],
    ['assets/.mcassetsroot', new Uint8Array(0)],
    [
      'assets/minecraft/models/block/block.json',
      json({
        gui_light: 'side',
        display: { gui: { rotation: [30, 225, 0], translation: [0, 0, 0], scale: [0.625, 0.625, 0.625] } },
      }),
    ],
    [
      'assets/minecraft/models/block/cube.json',
      json({ parent: 'minecraft:block/block', elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: CUBE_FACES }] }),
    ],
    [
      'assets/minecraft/models/block/cube_all.json',
      json({
        parent: 'minecraft:block/cube',
        textures: {
          particle: '#all',
          down: '#all',
          up: '#all',
          north: '#all',
          south: '#all',
          west: '#all',
          east: '#all',
        },
      }),
    ],
    [
      'assets/minecraft/models/block/stone.json',
      json({ parent: 'minecraft:block/cube_all', textures: { all: 'minecraft:block/stone' } }),
    ],
    [
      'assets/minecraft/models/item/generated.json',
      json({
        parent: 'builtin/generated',
        gui_light: 'front',
        display: { gui: { rotation: [0, 0, 0], translation: [0, 0, 0], scale: [1, 1, 1] } },
      }),
    ],
    [
      'assets/minecraft/models/item/diamond.json',
      json({ parent: 'minecraft:item/generated', textures: { layer0: 'minecraft:item/diamond' } }),
    ],
    ['assets/minecraft/items/stone.json', json({ model: { type: 'minecraft:model', model: 'minecraft:block/stone' } })],
    [
      'assets/minecraft/items/diamond.json',
      json({ model: { type: 'minecraft:model', model: 'minecraft:item/diamond' } }),
    ],
    ['assets/minecraft/textures/block/stone.png', flatTexture(16, [125, 125, 125])],
    ['assets/minecraft/textures/item/diamond.png', flatTexture(16, [60, 220, 210])],
  ])
}
