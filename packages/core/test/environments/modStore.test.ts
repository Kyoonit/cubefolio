// The mod store (wave U6B, D-220): a jar chosen by the user is untrusted input. It is kept byte for
// byte once its copy is checked, its nested jars extracted by their own SHA-256; a NeoForge or Forge
// jar is recognised and refused; every refusal has a code the window explains and leaves nothing in the
// store. Every jar here is written by the test, hostile ones byte by byte.
import { mkdir, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { deflateRawSync } from 'node:zlib'
import { ModImportRefusalSchema, ModImportSchema, ModRecordSchema } from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import {
  createModStore,
  forgeModId,
  MOD_IMPORT_LIMITS,
  ModImportError,
  ModRecordError,
} from '../../src/environments/modStore.ts'
import {
  classFile,
  fabricJar,
  fabricJarWith,
  fabricModJson,
  jar,
  type RawEntry,
  selfContainingJar,
  sha256,
  tempDir,
  writeIn,
  zip64Jar,
} from './modFixtures.ts'

const NOW = new Date('2026-12-05T10:00:00Z')
const store = async (now: () => Date = () => NOW) => createModStore({ dataDir: await tempDir('mods'), now })
const listed = async (dir: string) => (await readdir(dir, { recursive: true }).catch(() => [] as string[])).sort()

async function jarFile(bytes: Buffer, name = 'mod.jar'): Promise<string> {
  return writeIn(await tempDir('jar'), name, bytes)
}

/** The refusal of importing `input`, and what the store holds afterwards. */
async function refusal(input: string, signal?: AbortSignal) {
  const mods = await store()
  try {
    await mods.importJar(input, { signal })
  } catch (error) {
    if (!(error instanceof ModImportError)) throw error
    return {
      code: error.code,
      detail: error.detail,
      loader: error.loader,
      modId: error.modId,
      message: error.message,
      left: await listed(mods.dir),
    }
  }
  throw new Error(`${input} was kept`)
}

const refusalOf = async (bytes: Buffer, name?: string) => refusal(await jarFile(bytes, name))

describe('a Fabric jar import', () => {
  it('keeps the jar byte for byte under its SHA-256, then its record', async () => {
    const bytes = fabricJar(
      { id: 'example', version: '2.1.0', name: 'Example Mod' },
      {
        'assets/example/textures/item/gem.png': 'gem',
        'assets/minecraft/models/item/stick.json': '{}',
        'assets/Bad Namespace/x.png': 'x',
        'data/example/recipe/gem.json': '{}',
      },
    )
    const mods = await store()
    const result = await mods.importJar(await jarFile(bytes, 'Example-2.1.0.jar'))
    expect(result.alreadyPresent).toBe(false)
    expect(ModRecordSchema.parse(result.mod)).toEqual(result.mod)
    expect(result.mod).toMatchObject({
      format: 'mas.mod',
      formatVersion: '1.0',
      sha256: sha256(bytes),
      fileName: 'Example-2.1.0.jar',
      name: 'Example Mod',
      importedAt: '2026-12-05T10:00:00Z',
      bytes: bytes.length,
      files: 6,
      loader: 'fabric',
      nested: [],
      classVersion: { classMajor: 65, java: 21, file: 'com/example/example/Main.class' },
      assetNamespaces: ['example', 'minecraft'],
      approvedAt: null,
    })
    expect(result.mod.fabric).toMatchObject({ id: 'example', version: '2.1.0', name: 'Example Mod' })
    expect(await listed(mods.dir)).toEqual([`${sha256(bytes)}.jar`, `${sha256(bytes)}.json`])
    expect((await readFile(mods.jarPath(sha256(bytes)))).equals(bytes)).toBe(true)
    expect(await mods.get(sha256(bytes))).toEqual(result.mod)
    expect(await mods.list()).toEqual({ mods: [result.mod], problems: [] })
  })

  it('names a mod without `name` by its id', async () => {
    const mods = await store()
    const { mod } = await mods.importJar(await jarFile(fabricJar({ id: 'plain' })))
    expect(mod.name).toBe('plain')
  })

  it('records the class that needs the latest Java, even Java 99', async () => {
    const bytes = jar({
      'fabric.mod.json': fabricModJson({ id: 'future' }),
      'a/Old.class': classFile(52),
      'a/Future.class': classFile(143),
      // Neither keeps an older runtime from loading the mod.
      'module-info.class': classFile(200),
      'META-INF/versions/30/a/Old.class': classFile(74),
    })
    const { mod } = await (await store()).importJar(await jarFile(bytes))
    expect(mod.classVersion).toEqual({ classMajor: 143, java: 99, file: 'a/Future.class' })
    const none = await (
      await store()
    ).importJar(await jarFile(jar({ 'fabric.mod.json': fabricModJson({ id: 'data' }) })))
    expect(none.mod.classVersion).toBeNull()
  })

  it('writes nothing for a jar already kept, and keeps its record, its date and its approval', async () => {
    let now = new Date('2026-12-01T00:00:00Z')
    const mods = await store(() => now)
    const bytes = fabricJar({ id: 'again' })
    const first = await mods.importJar(await jarFile(bytes, 'first.jar'))
    now = new Date('2026-12-03T00:00:00Z')
    await mods.approve([first.mod.sha256], now)
    const approved = await mods.get(first.mod.sha256)
    const before = await listed(mods.dir)
    now = new Date('2026-12-04T00:00:00Z')
    const again = await mods.importJar(await jarFile(bytes, 'renamed.jar'))
    expect(again).toEqual({ mod: approved, alreadyPresent: true })
    expect(again.mod).toMatchObject({
      fileName: 'first.jar',
      importedAt: '2026-12-01T00:00:00Z',
      approvedAt: '2026-12-03T00:00:00Z',
    })
    expect(await listed(mods.dir)).toEqual(before)
  })

  it('repairs a kept jar damaged at the same size, keeping its date and approval', async () => {
    const mods = await store()
    const bytes = fabricJar({ id: 'repair' }, {}, { 'META-INF/jars/lib.jar': fabricJar({ id: 'lib' }) })
    const { mod } = await mods.importJar(await jarFile(bytes))
    await mods.approve([mod.sha256], new Date('2026-12-05T11:00:00Z'))
    const damaged = Buffer.from(bytes)
    damaged[damaged.length - 30] = (damaged[damaged.length - 30] ?? 0) ^ 0xff
    await writeFile(mods.jarPath(mod.sha256), damaged)
    await rm(mods.nestedJarPath(mod.nested[0]?.sha256 ?? ''))
    const again = await mods.importJar(await jarFile(bytes))
    expect(again.alreadyPresent).toBe(false)
    expect(again.mod.approvedAt).toBe('2026-12-05T11:00:00Z')
    expect(sha256(await readFile(mods.jarPath(mod.sha256)))).toBe(mod.sha256)
    expect(sha256(await readFile(mods.nestedJarPath(mod.nested[0]?.sha256 ?? '')))).toBe(mod.nested[0]?.sha256)
  })

  it('keeps what was checked when the source is replaced while it is copied', async () => {
    // The copy is checked, never the source again: whatever the interleaving, what is kept is one
    // whole jar whose record describes it, or the import is refused.
    const big = Buffer.alloc(6 * 1024 * 1024)
    for (let i = 0; i < big.length; i += 4096) big[i] = i & 0xff
    const original = fabricJar({ id: 'original' }, { 'assets/original/big.bin': big })
    const replacement = fabricJar({ id: 'replacement' }, { 'assets/replacement/x.png': 'x' })
    const input = await jarFile(original)
    const mods = await store()
    const importing = mods.importJar(input).catch((error: unknown) => error)
    await writeFile(input, replacement)
    const result = await importing
    if (result instanceof ModImportError) {
      expect(await listed(mods.dir)).toEqual([])
      return
    }
    if (result instanceof Error) throw result
    const { mod } = result as { mod: { sha256: string; fabric: { id: string } } }
    const kept = await readFile(mods.jarPath(mod.sha256))
    expect(sha256(kept)).toBe(mod.sha256)
    expect([sha256(original), sha256(replacement)]).toContain(mod.sha256)
    expect(mod.fabric.id).toBe(kept.equals(original) ? 'original' : 'replacement')
  })
})

describe('nested jars', () => {
  const library = jar({ 'com/lib/Lib.class': classFile(61), 'assets/plainlib/x.png': 'x' })
  const deep = fabricJar({ id: 'deep-api', version: '0.3.0' }, { 'assets/deep/x.png': 'x' }, {}, 69)
  const api = fabricJar(
    { id: 'some-api', version: '1.2.0' },
    { 'assets/someapi/lang/en_us.json': '{}' },
    { 'META-INF/jars/deep.jar': deep },
  )

  it('extracts each one under its own SHA-256, listed depth first, the libraries as plain jars', async () => {
    const bytes = fabricJar({ id: 'host' }, {}, { 'META-INF/jars/api.jar': api, 'META-INF/jars/plain.jar': library })
    const mods = await store()
    const { mod } = await mods.importJar(await jarFile(bytes))
    expect(mod.nested.map((nested) => [nested.path, nested.sha256, nested.bytes, nested.fabric?.id ?? null])).toEqual([
      [['META-INF/jars/api.jar'], sha256(api), api.length, 'some-api'],
      [['META-INF/jars/api.jar', 'META-INF/jars/deep.jar'], sha256(deep), deep.length, 'deep-api'],
      [['META-INF/jars/plain.jar'], sha256(library), library.length, null],
    ])
    for (const nested of mod.nested) {
      expect(sha256(await readFile(mods.nestedJarPath(nested.sha256)))).toBe(nested.sha256)
    }
    // The highest class of the jar and its Fabric nested jars; Fabric Loader never loads a nested jar
    // without fabric.mod.json, so its classes and assets do not count.
    expect(mod.classVersion).toEqual({
      classMajor: 69,
      java: 25,
      file: 'META-INF/jars/api.jar!/META-INF/jars/deep.jar!/com/example/deep_api/Main.class',
    })
    expect(mod.assetNamespaces).toEqual(['deep', 'someapi'])
    expect(mod.files).toBe(4)
  })

  it('extracts a nested jar found twice once, and lists it at each place', async () => {
    const bytes = fabricJar(
      { id: 'twice' },
      {},
      {
        'META-INF/jars/a.jar': deep,
        'META-INF/jars/b.jar': fabricJar({ id: 'other' }, {}, { 'META-INF/jars/c.jar': deep }),
      },
    )
    const mods = await store()
    const { mod } = await mods.importJar(await jarFile(bytes))
    expect(mod.nested.filter((nested) => nested.sha256 === sha256(deep)).map((nested) => nested.path)).toEqual([
      ['META-INF/jars/a.jar'],
      ['META-INF/jars/b.jar', 'META-INF/jars/c.jar'],
    ])
    expect((await listed(path.join(mods.dir, 'nested'))).length).toBe(2)
  })

  it('refuses the whole jar when a nested jar is missing or deeper than 4 levels', async () => {
    const missing = jar({ 'fabric.mod.json': fabricModJson({ id: 'missing', jars: ['META-INF/jars/gone.jar'] }) })
    expect(await refusalOf(missing)).toMatchObject({
      code: 'nested-jar',
      detail: 'META-INF/jars/gone.jar',
      modId: 'missing',
      left: [],
    })
    const notJar = jar({
      'fabric.mod.json': fabricModJson({ id: 'notjar', jars: ['META-INF/jars/x.zip'] }),
      'META-INF/jars/x.zip': fabricJar({ id: 'x' }),
    })
    // Fabric Loader never reads a listed entry whose name does not end with .jar (isValidNestedJarEntry):
    // fabricModJson.ts drops it, so the jar is kept without it.
    const kept = await (await store()).importJar(await jarFile(notJar))
    expect(kept.mod.nested).toEqual([])
    // Five levels: level1.jar holds level2.jar … holds level5.jar.
    let inner = fabricJar({ id: 'level5' })
    for (let level = 4; level >= 1; level--)
      inner = fabricJar({ id: `level${level}` }, {}, { [`l/level${level + 1}.jar`]: inner })
    const tooDeep = await refusalOf(fabricJar({ id: 'top' }, {}, { 'l/level1.jar': inner }))
    expect(tooDeep).toMatchObject({
      code: 'nested-jar',
      detail: 'l/level1.jar!/l/level2.jar!/l/level3.jar!/l/level4.jar!/l/level5.jar',
      left: [],
    })
    expect(tooDeep.message).toMatch(/more than 4 levels/)
  })

  it('refuses a jar that contains itself (same SHA-256), without following it', async () => {
    const loop = selfContainingJar()
    const refused = await refusalOf(loop, 'loop.jar')
    expect(refused).toMatchObject({ code: 'nested-jar', detail: 'META-INF/jars/self.jar', modId: 'loop', left: [] })
    expect(refused.message).toMatch(/contains itself/)
  })

  it('refuses a hostile nested jar, naming its path and the entry inside it', async () => {
    const slip = fabricJarWith('evil', [{ name: '../../evil.class', data: classFile(52) }])
    expect(await refusalOf(fabricJar({ id: 'host' }, {}, { 'META-INF/jars/evil.jar': slip }))).toMatchObject({
      code: 'nested-jar',
      detail: 'META-INF/jars/evil.jar',
      left: [],
    })
    const broken = jar({ 'fabric.mod.json': '{ "schemaVersion": 1, "id": "Bad Id", "version": "1" }' })
    const refused = await refusalOf(fabricJar({ id: 'host' }, {}, { 'META-INF/jars/broken.jar': broken }))
    expect(refused).toMatchObject({ code: 'nested-jar', detail: 'META-INF/jars/broken.jar!/fabric.mod.json', left: [] })
    const notZip = Buffer.from('not a jar at all')
    expect(await refusalOf(fabricJar({ id: 'host' }, {}, { 'META-INF/jars/fake.jar': notZip }))).toMatchObject({
      code: 'nested-jar',
      detail: 'META-INF/jars/fake.jar',
      left: [],
    })
  })
})

describe('untrusted jars', () => {
  it('refuses names that leave the jar, links, encryption and duplicates', async () => {
    for (const name of ['../evil.class', '/absolute.class', 'C:/drive.class', 'a\\back.class', 'a/../../up.class']) {
      expect(await refusalOf(fabricJarWith('slip', [{ name, data: 'x' }])), name).toMatchObject({
        code: 'unsafe-entry',
        left: [],
      })
    }
    const link = { name: 'a/link', data: '/etc/passwd', madeBy: (3 << 8) | 20, externalAttributes: 0o120777 << 16 }
    expect(await refusalOf(fabricJarWith('link', [link]))).toMatchObject({ code: 'unsafe-entry', left: [] })
    expect(await refusalOf(fabricJarWith('secret', [{ name: 'a/B.class', data: 'x', flags: 1 }]))).toMatchObject({
      code: 'encrypted',
      left: [],
    })
    const twice = fabricJarWith('twice', [{ name: 'fabric.mod.json', data: fabricModJson({ id: 'other' }) }])
    expect(await refusalOf(twice)).toMatchObject({ code: 'unsafe-entry', left: [] })
  })

  it('names the jar the user chose in a refusal, never the store’s temporary copy (U6B R wording)', async () => {
    const input = await jarFile(fabricJarWith('slip', [{ name: '../evil.class', data: 'x' }]), 'Slip.jar')
    const refused = await refusal(input)
    expect(refused.code).toBe('unsafe-entry')
    expect(refused.message).toContain(input)
    expect(refused.message).not.toMatch(/\.import-[0-9a-f]+-\d+\.tmp/)
    const nested = await jarFile(
      fabricJar({ id: 'host' }, {}, { 'META-INF/jars/fake.jar': Buffer.from('not a jar at all') }),
      'Host.jar',
    )
    expect((await refusal(nested)).message).not.toMatch(/\.import-[0-9a-f]+-\d+\.tmp/)
  })

  it('refuses more entries than the limit, before reading any', async () => {
    expect(await refusalOf(zip64Jar(MOD_IMPORT_LIMITS.maxEntries + 1))).toMatchObject({
      code: 'too-many-entries',
      left: [],
    })
  })

  it('refuses a decompression bomb from its ratio, and an entry that inflates past what it declares', async () => {
    const zeros = Buffer.alloc(8 * 1024 * 1024)
    const bomb: RawEntry = { name: 'assets/bomb/zeros.bin', data: zeros, method: 8 }
    expect(deflateRawSync(zeros).length * MOD_IMPORT_LIMITS.maxRatio).toBeLessThan(zeros.length)
    expect(await refusalOf(fabricJarWith('bomb', [bomb]))).toMatchObject({
      code: 'too-large',
      detail: 'assets/bomb/zeros.bin',
      modId: 'bomb',
      left: [],
    })
    const liar: RawEntry = { name: 'assets/liar/x.bin', data: Buffer.alloc(200_000), method: 8, declaredSize: 100 }
    expect(await refusalOf(fabricJarWith('liar', [liar]))).toMatchObject({
      code: 'corrupt',
      detail: 'assets/liar/x.bin',
      left: [],
    })
  })

  it('refuses what is not a jar, a path that does not exist, and a folder', async () => {
    expect(await refusalOf(Buffer.from('not a zip at all'))).toMatchObject({ code: 'not-a-jar', left: [] })
    expect(await refusalOf(fabricJar({ id: 'zip' }), 'mod.zip')).toMatchObject({ code: 'not-a-jar', left: [] })
    expect(await refusal(path.join(await tempDir('jar'), 'absent.jar'))).toMatchObject({ code: 'not-found' })
    expect(await refusal(await tempDir('folder.jar'))).toMatchObject({ code: 'not-a-jar' })
  })

  it('refuses fabric.mod.json that Fabric Loader refuses, naming the field', async () => {
    const bad = jar({ 'fabric.mod.json': '{ "schemaVersion": 1, "id": "Bad Id", "version": "1" }' })
    expect(await refusalOf(bad)).toMatchObject({ code: 'invalid-mod-metadata', detail: 'id', left: [] })
    const notJson = jar({ 'fabric.mod.json': '{ broken' })
    expect(await refusalOf(notJson)).toMatchObject({ code: 'invalid-mod-metadata', left: [] })
  })
})

describe('jars of other loaders', () => {
  const toml = (id: string) =>
    [
      'modLoader="javafml"',
      'loaderVersion="[47,)"',
      '[[mods]] # the mod',
      `modId = "${id}"`,
      'version="1.0"',
      '[[dependencies.' + id + ']]',
      'modId="minecraft"',
    ].join('\r\n')

  it('recognises a NeoForge or a Forge mod and names it', async () => {
    const neo = jar({ 'META-INF/neoforge.mods.toml': toml('neomod'), 'META-INF/mods.toml': toml('ignored') })
    expect(await refusalOf(neo)).toMatchObject({
      code: 'loader-not-supported',
      loader: 'neoforge',
      modId: 'neomod',
      left: [],
    })
    const forge = await refusalOf(jar({ 'META-INF/mods.toml': toml('forgemod') }))
    expect(forge).toMatchObject({ code: 'loader-not-supported', loader: 'forge', modId: 'forgemod', left: [] })
    expect(forge.message).toMatch(/Forge/)
    const unnamed = await refusalOf(jar({ 'META-INF/mods.toml': 'garbage' }))
    expect(unnamed).toMatchObject({ code: 'loader-not-supported', loader: 'forge', modId: null })
  })

  it('reads the modId of the first [[mods]] table only, line by line', () => {
    expect(forgeModId(toml('first'))).toBe('first')
    expect(forgeModId("\uFEFF[[mods]]\nmodId='single'")).toBe('single')
    expect(forgeModId('modId="outside"\n[[mods]]\nversion="1"')).toBeNull()
    expect(forgeModId('[[mods]]\nversion="1"\n[[mods]]\nmodId="second"')).toBeNull()
    expect(forgeModId('[[mods]]\nmodId="not an id!"')).toBeNull()
    expect(forgeModId('[[mods]]\nmodId = """multi"""')).toBeNull()
  })

  it('says a Quilt mod is one, and refuses a jar with no mod descriptor', async () => {
    const quilt = await refusalOf(jar({ 'quilt.mod.json': '{}', 'a/B.class': classFile(65) }))
    expect(quilt).toMatchObject({ code: 'no-mod-metadata', detail: 'quilt.mod.json', left: [] })
    expect(quilt.message).toMatch(/Quilt/)
    expect(await refusalOf(jar({ 'a/B.class': classFile(65) }))).toMatchObject({
      code: 'no-mod-metadata',
      detail: null,
      left: [],
    })
    // fabric.mod.json inside a folder is not at the root.
    expect(await refusalOf(jar({ 'x/fabric.mod.json': fabricModJson({ id: 'x' }) }))).toMatchObject({
      code: 'no-mod-metadata',
    })
  })
})

describe('several jars', () => {
  it('imports each jar on its own, refusals listed, progress per file', async () => {
    const dir = await tempDir('jars')
    const good = await writeIn(dir, 'good.jar', fabricJar({ id: 'good' }))
    const forge = await writeIn(dir, 'forge.jar', jar({ 'META-INF/mods.toml': '[[mods]]\nmodId="f"' }))
    const other = await writeIn(dir, 'other.jar', fabricJar({ id: 'other' }))
    const mods = await store()
    const progress: string[] = []
    const result = await mods.importJars([good, forge, other, good], {
      onProgress: ({ doneFiles, totalFiles }) => progress.push(`${doneFiles}/${totalFiles}`),
    })
    expect(ModImportSchema.parse(result)).toEqual(result)
    expect(result.imported.map((one) => [one.mod.fabric.id, one.alreadyPresent])).toEqual([
      ['good', false],
      ['other', false],
      ['good', true],
    ])
    expect(result.refused).toEqual([
      ModImportRefusalSchema.parse({
        file: forge,
        code: 'loader-not-supported',
        message: result.refused[0]?.message,
        loader: 'forge',
        modId: 'f',
        detail: 'META-INF/mods.toml',
      }),
    ])
    expect(progress).toEqual(['0/4', '1/4', '2/4', '3/4', '4/4'])
  })

  it('stops when cancelled, before anything of the jar is kept', async () => {
    const input = await jarFile(fabricJar({ id: 'cancel' }))
    const aborted = new AbortController()
    aborted.abort()
    expect(await refusal(input, aborted.signal)).toMatchObject({ code: 'cancelled', left: [] })
    const mods = await store()
    const during = new AbortController()
    const error = await mods
      .importJars([input, input], { signal: during.signal, onProgress: () => during.abort() })
      .catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ModImportError)
    expect(error).toMatchObject({ code: 'cancelled' })
    expect(await listed(mods.dir)).toEqual([])
  })
})

describe('the mods kept', () => {
  it('lists the newest import first and reports a record that cannot be read', async () => {
    const dataDir = await tempDir('list')
    let now = new Date('2026-12-01T00:00:00Z')
    const mods = createModStore({ dataDir, now: () => now })
    const older = await mods.importJar(await jarFile(fabricJar({ id: 'older' })))
    now = new Date('2026-12-02T00:00:00Z')
    const newer = await mods.importJar(await jarFile(fabricJar({ id: 'newer' })))
    const broken = 'f'.repeat(64)
    await writeFile(path.join(mods.dir, `${broken}.json`), '{ not json')
    await writeFile(path.join(mods.dir, `${broken}.jar`), 'x')
    const orphan = 'e'.repeat(64)
    await writeFile(path.join(mods.dir, `${orphan}.json`), JSON.stringify({ ...older.mod, sha256: orphan }))
    const result = await mods.list()
    expect(result.mods.map((mod) => mod.sha256)).toEqual([newer.mod.sha256, older.mod.sha256])
    expect(result.problems).toHaveLength(2)
    expect(result.problems.join('\n')).toContain(broken)
    expect(result.problems.join('\n')).toContain(orphan)
    await expect(mods.get(broken)).rejects.toThrow(ModRecordError)
    expect(await mods.get(orphan)).toBeNull()
    expect(await mods.get('0'.repeat(64))).toBeNull()
    expect(() => mods.jarPath('../x')).toThrow(RangeError)
    expect(() => mods.nestedJarPath('../x')).toThrow(RangeError)
  })

  it('names the mod whose kept jar changed size after its import', async () => {
    const mods = await store()
    const { mod } = await mods.importJar(await jarFile(fabricJar({ id: 'sized', name: 'Sized Mod' })))
    await writeFile(mods.jarPath(mod.sha256), 'shorter')
    const error = await mods.get(mod.sha256).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ModRecordError)
    expect((error as Error).message).toContain('Sized Mod')
    expect((error as Error).message).toContain('import it again')
  })

  it('approves the mods not approved yet, keeps an earlier approval, and refuses a mod not kept', async () => {
    const mods = await store()
    const a = (await mods.importJar(await jarFile(fabricJar({ id: 'mod-a' })))).mod
    const b = (await mods.importJar(await jarFile(fabricJar({ id: 'mod-b' })))).mod
    await mods.approve([a.sha256], new Date('2026-12-05T11:00:00.500Z'))
    await mods.approve([a.sha256, b.sha256, b.sha256], new Date('2026-12-06T09:00:00Z'))
    expect((await mods.get(a.sha256))?.approvedAt).toBe('2026-12-05T11:00:00Z')
    expect((await mods.get(b.sha256))?.approvedAt).toBe('2026-12-06T09:00:00Z')

    const c = (await mods.importJar(await jarFile(fabricJar({ id: 'mod-c' })))).mod
    const absent = '0'.repeat(64)
    await expect(mods.approve([c.sha256, absent], new Date())).rejects.toThrow(ModRecordError)
    expect((await mods.get(c.sha256))?.approvedAt).toBeNull()
    await expect(mods.approve(['../x'], new Date())).rejects.toThrow(RangeError)
  })
})

describe('temporary files left by a crash (U6B review P3)', () => {
  it('removes its own temporary files older than an import, and nothing else', async () => {
    const mods = await store()
    await mkdir(mods.dir, { recursive: true })
    const old = new Date(Date.now() - 3 * 60 * 60 * 1000)
    const make = async (name: string, folder = false) => {
      const file = path.join(mods.dir, name)
      if (folder) await mkdir(file)
      else await writeFile(file, 'x')
      await utimes(file, old, old)
      return name
    }
    const stale = await make('.import-0123456789abcdef-0.tmp')
    const staleNested = await make('.import-0123456789abcdef-12.tmp')
    const kept = [
      await make('.import-0123456789abcdef.tmp'),
      await make('.import-0123456789abcdeg-0.tmp'),
      await make('notes.tmp'),
      await make('.import-fedcba9876543210-0.tmp', true),
    ]
    const fresh = '.import-1111111111111111-0.tmp'
    await writeFile(path.join(mods.dir, fresh), 'an import running now')
    await mods.importJars([await jarFile(fabricJar({ id: 'clean' }))])
    const left = await readdir(mods.dir)
    expect(left).not.toContain(stale)
    expect(left).not.toContain(staleNested)
    for (const name of [...kept, fresh]) expect(left).toContain(name)
  })
})

describe('text a mod gives (U6B review P3: bidirectional and invisible characters)', () => {
  it('keeps names, descriptions and the file name without them, the version as the jar gives it', async () => {
    const rlo = '\u202E'
    const bytes = fabricJar({
      id: 'trap',
      version: `1.0${rlo}`,
      name: `Gems${rlo}gpj.exe\u200B`,
      description: `Line one\u2066\nline\u0085 two`,
    })
    const mods = await store()
    const { mod } = await mods.importJar(await jarFile(bytes, `trap${rlo}raj.jar`))
    expect(mod.name).toBe('Gemsgpj.exe')
    expect(mod.fabric.name).toBe('Gemsgpj.exe')
    expect(mod.fileName).toBe('trapraj.jar')
    expect(mod.fabric.description).toBe('Line one\nline  two')
    // Fabric Loader reads the version as written: it is kept so, and escaped where it is shown.
    expect(mod.fabric.version).toBe(`1.0${rlo}`)
  })
})
