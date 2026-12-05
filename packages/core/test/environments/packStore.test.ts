// The pack store (wave U6A, D-210): a ZIP or a folder chosen by the user is untrusted input. A ZIP is
// kept byte for byte once its copy is checked; a folder is walked without following anything and
// zipped the same way every time. Every refusal has a code the window explains and leaves nothing in
// the store. Every archive here is written by the test, hostile ones byte by byte.
import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, rm, rmdir, symlink, utimes, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  createPackStore,
  PackImportError,
  PACK_IMPORT_LIMITS,
  PackRecordError,
} from '../../src/environments/packStore.ts'
import { openArchive } from '../../src/platform/archive.ts'
import { image, mcmeta, packZip, rawZip, type RawEntry, tempDir, writeIn } from './packFixtures.ts'

const NOW = new Date('2026-12-05T10:00:00Z')
const store = async () => createPackStore({ dataDir: await tempDir('store'), now: () => NOW })
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const storeFiles = async (dir: string) => (await readdir(dir).catch(() => [] as string[])).sort()

const GOOD = {
  'pack.mcmeta': mcmeta({ pack_format: 34, description: { text: 'Good ', extra: ['pack'] } }),
  'pack.png': image('icon'),
  'assets/minecraft/textures/block/stone.png': image('stone'),
  'assets/minecraft/models/block/stone.json': '{"parent":"block/cube_all"}',
}

/** The code and entry of the refusal of importing `input`, and what the store holds afterwards. */
async function refusal(input: string, origin: 'zip' | 'folder', signal?: AbortSignal) {
  const packs = await store()
  try {
    await packs.import(input, origin, { signal })
  } catch (error) {
    if (!(error instanceof PackImportError)) throw error
    return { code: error.code, entry: error.entry, left: await storeFiles(packs.dir) }
  }
  throw new Error(`${input} was kept`)
}

async function zipFile(entries: readonly RawEntry[] | Buffer, name = 'pack.zip'): Promise<string> {
  return writeIn(await tempDir('zip'), name, Buffer.isBuffer(entries) ? entries : rawZip(entries))
}

const withMcmeta = (entries: readonly RawEntry[]): RawEntry[] => [
  { name: 'pack.mcmeta', data: mcmeta({ pack_format: 34 }) },
  ...entries,
]

/** A ZIP64 archive of `count` empty entries (more than a plain ZIP holds). */
function zip64Of(count: number): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (let i = 0; i < count; i++) {
    const name = Buffer.from(i === 0 ? 'pack.mcmeta' : `f/${i}`, 'utf8')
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

describe('a ZIP import', () => {
  it('keeps the ZIP byte for byte under its SHA-256, then its record', async () => {
    const bytes = packZip(GOOD)
    const input = await writeIn(await tempDir('zip'), 'Good Pack.zip', bytes)
    const packs = await store()
    const result = await packs.import(input, 'zip')
    expect(result.alreadyPresent).toBe(false)
    expect(result.pack).toMatchObject({
      format: 'mas.resource-pack',
      formatVersion: '1.0',
      sha256: sha256(bytes),
      name: 'Good Pack',
      origin: 'zip',
      importedAt: '2026-12-05T10:00:00Z',
      bytes: bytes.length,
      files: 4,
    })
    expect(result.pack.metadata.description).toBe('Good pack')
    expect(result.pack.metadata.packFormat).toBe(34)
    expect(await storeFiles(packs.dir)).toEqual([`${sha256(bytes)}.json`, `${sha256(bytes)}.zip`])
    expect(Buffer.compare(await readFile(packs.zipPath(sha256(bytes))), bytes)).toBe(0)
    expect(await packs.get(sha256(bytes))).toEqual(result.pack)
    expect(await packs.list()).toEqual({ packs: [result.pack], problems: [] })
  })

  it('writes nothing for a pack already kept', async () => {
    const input = await zipFile(Buffer.from(packZip(GOOD)), 'Again.zip')
    const packs = await store()
    const first = await packs.import(input, 'zip')
    const before = await storeFiles(packs.dir)
    const again = await packs.import(input, 'zip')
    expect(again).toEqual({ pack: first.pack, alreadyPresent: true })
    expect(await storeFiles(packs.dir)).toEqual(before)
  })

  it('refuses names that leave the pack, links, encryption and duplicates', async () => {
    const unsafe = ['../evil.png', '/absolute.png', 'C:/drive.png', 'assets\\back.png', 'assets/../../up.png']
    for (const name of unsafe) {
      expect(await refusal(await zipFile(withMcmeta([{ name, data: 'x' }])), 'zip'), name).toMatchObject({
        code: 'unsafe-entry',
        left: [],
      })
    }
    const link = { name: 'assets/link', data: '/etc/passwd', madeBy: (3 << 8) | 20, externalAttributes: 0o120777 << 16 }
    expect(await refusal(await zipFile(withMcmeta([link])), 'zip')).toMatchObject({ code: 'link', left: [] })
    const encrypted = { name: 'assets/secret.png', data: 'x', flags: 1 }
    expect(await refusal(await zipFile(withMcmeta([encrypted])), 'zip')).toMatchObject({ code: 'encrypted', left: [] })
    const twice = withMcmeta([{ name: 'pack.mcmeta', data: mcmeta({ pack_format: 1 }) }])
    expect(await refusal(await zipFile(twice), 'zip')).toMatchObject({ code: 'unsafe-entry', left: [] })
  })

  it('refuses more entries than the limit, before reading any', async () => {
    const count = PACK_IMPORT_LIMITS.maxEntries + 1
    expect(await refusal(await zipFile(zip64Of(count)), 'zip')).toMatchObject({ code: 'too-many-entries', left: [] })
  })

  it('refuses an entry that inflates past what it declares, on its real bytes', async () => {
    const bomb = {
      name: 'assets/minecraft/bomb.png',
      data: Buffer.alloc(8 * 1024 * 1024),
      method: 8 as const,
      declaredSize: 100,
    }
    expect(await refusal(await zipFile(withMcmeta([bomb])), 'zip')).toMatchObject({
      code: 'corrupt',
      entry: 'assets/minecraft/bomb.png',
      left: [],
    })
  })

  it('names the folder that holds pack.mcmeta, and refuses a ZIP without one or with a broken one', async () => {
    const nested = packZip({ 'My Pack/pack.mcmeta': mcmeta({ pack_format: 34 }), 'My Pack/assets/x.png': image('x') })
    expect(await refusal(await zipFile(nested), 'zip')).toMatchObject({
      code: 'nested-folder',
      entry: 'My Pack',
      left: [],
    })
    const none = packZip({ 'assets/minecraft/x.png': image('x') })
    expect(await refusal(await zipFile(none), 'zip')).toMatchObject({ code: 'no-pack-mcmeta', left: [] })
    const packs = await store()
    const broken = await zipFile(packZip({ 'pack.mcmeta': '{ broken' }))
    const error = await packs.import(broken, 'zip').catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(PackImportError)
    expect(error).toMatchObject({ code: 'invalid-pack-mcmeta', metadata: { code: 'not-json' } })
    expect(await storeFiles(packs.dir)).toEqual([])
  })

  it('refuses what is not a ZIP, and a path that does not exist', async () => {
    expect(await refusal(await writeIn(await tempDir('zip'), 'fake.zip', 'not a zip at all'), 'zip')).toMatchObject({
      code: 'not-a-zip',
      left: [],
    })
    expect(await refusal(path.join(await tempDir('zip'), 'absent.zip'), 'zip')).toMatchObject({ code: 'not-found' })
  })

  // Lot G's decision (D-217): a filter pattern JavaScript cannot read as Java does is NOT refused at
  // import. The game loads such a pack on every version: before 1.19 it never reads `filter`; from
  // 1.19 a pattern Java compiles is applied, and one it cannot compile drops the whole filter section
  // with a log line (AbstractPackResources.getMetadataFromStream returns null, 1.19 and 1.21.11). A
  // refusal here would block a pack that renders before 1.19; layers refuse it from 1.19, by name.
  it('keeps a pack whose filter pattern JavaScript cannot read, the pattern as written', async () => {
    const packs = await store()
    const filter = { block: [{ namespace: 'minecraft', path: 'a++' }, { path: '(?>x)' }] }
    const zip = await zipFile(packZip({ 'pack.mcmeta': mcmeta({ pack_format: 34 }, { filter }) }))
    const { pack } = await packs.import(zip, 'zip')
    expect(pack.metadata.filter).toEqual([
      { namespace: 'minecraft', path: 'a++' },
      { namespace: null, path: '(?>x)' },
    ])
  })
})

describe('a folder import', () => {
  async function folder(name = 'Folder Pack'): Promise<string> {
    const root = path.join(await tempDir('folder'), name)
    for (const [file, data] of Object.entries(GOOD)) {
      await mkdir(path.dirname(path.join(root, file)), { recursive: true })
      await writeFile(path.join(root, file), data)
    }
    return root
  }

  it('zips the folder: PNG stored, the rest deflated, a fixed date', async () => {
    const packs = await store()
    const result = await packs.import(await folder(), 'folder')
    expect(result.pack).toMatchObject({ name: 'Folder Pack', origin: 'folder', files: 4 })
    const archive = await openArchive(packs.zipPath(result.pack.sha256))
    try {
      const entries = new Map(archive.entries.map((entry) => [entry.name, entry]))
      expect([...entries.keys()]).toEqual([
        'assets/minecraft/models/block/stone.json',
        'assets/minecraft/textures/block/stone.png',
        'pack.mcmeta',
        'pack.png',
      ])
      const png = entries.get('pack.png')
      expect(png?.compressedSize).toBe(png?.size)
      const json = entries.get('pack.mcmeta')
      expect(json?.compressedSize).toBeLessThan(json?.size ?? 0)
      expect((await archive.read('assets/minecraft/textures/block/stone.png')).toString('utf8')).toBe(
        image('stone').toString('utf8'),
      )
    } finally {
      archive.close()
    }
  })

  it('gives the same SHA-256 for the same folder, whatever the dates of its files', async () => {
    const root = await folder()
    const first = await (await store()).import(root, 'folder')
    await utimes(path.join(root, 'pack.png'), new Date('2020-01-01'), new Date('2020-01-01'))
    const packs = await store()
    const second = await packs.import(root, 'folder')
    expect(second.pack.sha256).toBe(first.pack.sha256)
    expect(await packs.import(root, 'folder')).toMatchObject({ alreadyPresent: true })
    expect(await storeFiles(packs.dir)).toHaveLength(2)
  })

  it('refuses a file named after a Windows device before opening anything', async () => {
    const root = await folder()
    const device = path.join(root, 'assets', 'aux.png')
    await writeFile(device, 'x')
    try {
      expect(await refusal(root, 'folder')).toMatchObject({ code: 'device-name', entry: 'assets/aux.png', left: [] })
    } finally {
      await rm(device, { force: true })
    }
  })

  it('refuses a junction or a link inside the folder', async () => {
    const root = await folder()
    const outside = await tempDir('outside')
    await writeFile(path.join(outside, 'secret.png'), 'secret')
    const junction = path.join(root, 'assets', 'linked')
    await symlink(outside, junction, 'junction')
    try {
      expect(await refusal(root, 'folder')).toMatchObject({ code: 'link', entry: 'assets/linked', left: [] })
    } finally {
      await rmdir(junction).catch(() => undefined)
    }
  })

  it('refuses a pack.mcmeta above 1 MiB with the same code as a ZIP', async () => {
    // Independent review of wave U6A (F7): a folder said `too-large`, a ZIP `invalid-pack-mcmeta`.
    const big = `{"pack":{"pack_format":34,"description":"${'x'.repeat(1024 * 1024)}"}}`
    const root = path.join(await tempDir('folder'), 'Big')
    await mkdir(root, { recursive: true })
    await writeFile(path.join(root, 'pack.mcmeta'), big)
    const fromFolder = await refusal(root, 'folder')
    const fromZip = await refusal(await zipFile(Buffer.from(packZip({ 'pack.mcmeta': big }))), 'zip')
    expect(fromFolder).toMatchObject({ code: 'invalid-pack-mcmeta', entry: 'pack.mcmeta', left: [] })
    expect(fromZip).toMatchObject({ code: 'invalid-pack-mcmeta', entry: 'pack.mcmeta', left: [] })
  })

  it('names the folder that holds pack.mcmeta', async () => {
    const outer = await tempDir('outer')
    const inner = await folder('inner')
    await writeIn(outer, 'readme.txt', 'x')
    const parent = path.dirname(inner)
    expect(await refusal(parent, 'folder')).toMatchObject({ code: 'nested-folder', entry: 'inner', left: [] })
    expect(await refusal(outer, 'folder')).toMatchObject({ code: 'no-pack-mcmeta', left: [] })
    expect(await refusal(path.join(inner, 'pack.png'), 'folder')).toMatchObject({ code: 'not-a-folder' })
  })
})

describe('an import cancelled', () => {
  it('stops before anything is kept, and removes its temporary file', async () => {
    const input = await zipFile(Buffer.from(packZip(GOOD)))
    const aborted = new AbortController()
    aborted.abort()
    expect(await refusal(input, 'zip', aborted.signal)).toMatchObject({ code: 'cancelled', left: [] })

    const packs = await store()
    const during = new AbortController()
    const error = await packs
      .import(input, 'zip', { signal: during.signal, onProgress: () => during.abort() })
      .catch((caught: unknown) => caught)
    expect(error).toMatchObject({ code: 'cancelled' })
    expect(await storeFiles(packs.dir)).toEqual([])
  })
})

describe('the packs kept', () => {
  it('lists the newest import first and reports a record that cannot be read', async () => {
    const dataDir = await tempDir('list')
    let now = new Date('2026-12-01T00:00:00Z')
    const packs = createPackStore({ dataDir, now: () => now })
    const older = await packs.import(await zipFile(Buffer.from(packZip(GOOD))), 'zip')
    now = new Date('2026-12-02T00:00:00Z')
    const newer = await packs.import(await zipFile(Buffer.from(packZip({ ...GOOD, 'extra.txt': 'x' }))), 'zip')
    const broken = 'f'.repeat(64)
    await writeFile(path.join(packs.dir, `${broken}.json`), '{ not json')
    await writeFile(path.join(packs.dir, `${broken}.zip`), 'x')
    const listed = await packs.list()
    expect(listed.packs.map((pack) => pack.sha256)).toEqual([newer.pack.sha256, older.pack.sha256])
    expect(listed.problems).toHaveLength(1)
    expect(listed.problems[0]).toContain(broken)
    await expect(packs.get(broken)).rejects.toThrow(/not JSON/)
    expect(await packs.get('0'.repeat(64))).toBeNull()
    expect(() => packs.zipPath('../x')).toThrow(RangeError)
  })

  it('names the pack whose kept ZIP changed size after its import, and says to import it again', async () => {
    const packs = await store()
    const { pack } = await packs.import(await zipFile(Buffer.from(packZip(GOOD)), 'Sunny Fields.zip'), 'zip')
    expect(pack.name).toBe('Sunny Fields')
    await writeFile(packs.zipPath(pack.sha256), 'shorter than the pack')
    const error = await packs.get(pack.sha256).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(PackRecordError)
    expect((error as PackRecordError).sha256).toBe(pack.sha256)
    expect((error as Error).message).toContain(pack.name)
    expect((error as Error).message).toContain(pack.sha256)
    expect((error as Error).message).toContain('import it again')
  })

  it('repairs a kept ZIP damaged without a change of size when the pack is imported again', async () => {
    // Independent review of wave U6A (F2): "import it again" used to find the pack already kept and
    // leave the damaged copy as it was.
    for (const origin of ['zip', 'folder'] as const) {
      const packs = await store()
      let source = await zipFile(Buffer.from(packZip(GOOD)), 'Sunny Fields.zip')
      if (origin === 'folder') {
        source = path.join(await tempDir('folder'), 'Sunny Fields')
        for (const [file, data] of Object.entries(GOOD)) {
          await mkdir(path.dirname(path.join(source, file)), { recursive: true })
          await writeFile(path.join(source, file), data)
        }
      }
      const { pack } = await packs.import(source, origin)
      const kept = await readFile(packs.zipPath(pack.sha256))
      const damaged = Buffer.from(kept)
      damaged[damaged.length - 30] = (damaged[damaged.length - 30] ?? 0) ^ 0xff
      await writeFile(packs.zipPath(pack.sha256), damaged)

      const again = await packs.import(source, origin)
      expect(again.alreadyPresent, origin).toBe(false)
      expect(again.pack.sha256, origin).toBe(pack.sha256)
      expect(sha256(await readFile(packs.zipPath(pack.sha256))), origin).toBe(pack.sha256)
      expect(await storeFiles(packs.dir), origin).toEqual([`${pack.sha256}.json`, `${pack.sha256}.zip`])
    }
  })
})
