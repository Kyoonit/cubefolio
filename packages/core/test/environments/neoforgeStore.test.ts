// The mod store with NeoForge jars (wave U6C, D-230): a NeoForge jar is kept as a Fabric one is (copy,
// hash, check the copy, nested jars by SHA-256), its record mas.mod 1.1; Jar-in-Jar from
// META-INF/jarjar/metadata.json at every level, mods and plain libraries; `${file.jarVersion}` from the
// manifest; `several-loaders`; a Forge jar refused with its id; a Fabric record still written 1.0 byte
// for byte in U6B's key order. Every jar here is written by the test.
import { readdir, readFile } from 'node:fs/promises'
import { ModRecordSchema } from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import { createModStore, manifestMainAttribute, ModImportError } from '../../src/environments/modStore.ts'
import { classFile, fabricJar, fabricModJson, jar, sha256, tempDir, writeIn } from './modFixtures.ts'
import {
  jarJarJson,
  libraryJar,
  manifest,
  neoforgeJar,
  neoforgeToml,
  selfContainingNeoForgeJar,
} from './neoforgeFixtures.ts'

const NOW = new Date('2026-12-05T10:00:00Z')
const store = async () => createModStore({ dataDir: await tempDir('neomods'), now: () => NOW })
const listed = async (dir: string) => (await readdir(dir, { recursive: true }).catch(() => [] as string[])).sort()
const jarFile = async (bytes: Buffer, name = 'mod.jar') => writeIn(await tempDir('neojar'), name, bytes)

async function refusalOf(bytes: Buffer) {
  const mods = await store()
  try {
    await mods.importJar(await jarFile(bytes))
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
  throw new Error('the jar was kept')
}

describe('a NeoForge jar import', () => {
  it('keeps the jar under its SHA-256 with a mas.mod 1.1 record', async () => {
    const bytes = neoforgeJar(
      { modId: 'gems', version: '2.1.0', displayName: 'Gems' },
      {
        'assets/gems/textures/item/ruby.png': 'ruby',
        'assets/minecraft/models/item/stick.json': '{}',
        'data/gems/r.json': '{}',
      },
    )
    const mods = await store()
    const { mod, alreadyPresent } = await mods.importJar(await jarFile(bytes, 'Gems-2.1.0.jar'))
    expect(alreadyPresent).toBe(false)
    expect(ModRecordSchema.parse(mod)).toEqual(mod)
    expect(mod).toMatchObject({
      format: 'mas.mod',
      formatVersion: '1.1',
      sha256: sha256(bytes),
      fileName: 'Gems-2.1.0.jar',
      name: 'Gems',
      loader: 'neoforge',
      files: 5,
      nested: [],
      classVersion: { classMajor: 65, java: 21, file: 'com/example/gems/Main.class' },
      assetNamespaces: ['gems', 'minecraft'],
      approvedAt: null,
    })
    if (mod.loader !== 'neoforge') throw new Error('not a NeoForge record')
    expect(mod.neoforge.mods[0]).toMatchObject({ modId: 'gems', version: '2.1.0', name: 'Gems' })
    expect(await listed(mods.dir)).toEqual([`${sha256(bytes)}.jar`, `${sha256(bytes)}.json`])
    const text = await readFile(mods.dir + `/${sha256(bytes)}.json`, 'utf8')
    expect(Object.keys(JSON.parse(text) as object)).toEqual([
      'format',
      'formatVersion',
      'sha256',
      'fileName',
      'name',
      'importedAt',
      'bytes',
      'files',
      'loader',
      'neoforge',
      'nested',
      'classVersion',
      'assetNamespaces',
      'approvedAt',
    ])
    expect(await mods.get(sha256(bytes))).toEqual(mod)
  })

  it('replaces ${file.jarVersion} with the manifest Implementation-Version, as FancyModLoader does', async () => {
    const withVersion = jar({
      'META-INF/MANIFEST.MF':
        'Manifest-Version: 1.0\r\nimplementation-version: 3.4\r\n .5-beta\r\n\r\nName: x\r\nImplementation-Version: 9\r\n',
      'META-INF/neoforge.mods.toml': neoforgeToml([{ modId: 'versioned', version: '${file.jarVersion}' }]),
    })
    const mods = await store()
    const { mod } = await mods.importJar(await jarFile(withVersion))
    if (mod.loader !== 'neoforge') throw new Error('not a NeoForge record')
    expect(mod.neoforge.mods[0]?.version).toBe('3.4.5-beta')
    const without = jar({
      'META-INF/neoforge.mods.toml': neoforgeToml([{ modId: 'unversioned', version: '${file.jarVersion}' }]),
    })
    const { mod: other } = await mods.importJar(await jarFile(without))
    if (other.loader !== 'neoforge') throw new Error('not a NeoForge record')
    expect(other.neoforge.mods[0]?.version).toBe('0.0NONE')
  })

  it('reads a manifest main attribute as java.util.jar.Manifest does', () => {
    const bytes = Buffer.from(
      'Manifest-Version: 1.0\nFMLModType: GAMELIBRARY\nLong: ab\n cd\n\nImplementation-Version: 2\n',
    )
    expect(manifestMainAttribute(bytes, 'fmlmodtype')).toBe('GAMELIBRARY')
    expect(manifestMainAttribute(bytes, 'Long')).toBe('abcd')
    // Only the main section counts.
    expect(manifestMainAttribute(bytes, 'Implementation-Version')).toBeNull()
  })

  it('keeps Jar-in-Jar mods and plain libraries at every level, each extracted by its SHA-256', async () => {
    const deepLibrary = libraryJar('deep', 69, { 'assets/deeplib/x.png': 'x' })
    const inner = neoforgeJar(
      { modId: 'innermod', version: '1.2.0' },
      { 'assets/innermod/textures/a.png': 'a' },
      { 'META-INF/jarjar/deep.jar': { bytes: deepLibrary, group: 'org.example', artifact: 'deep', version: '0.1' } },
    )
    const library = libraryJar('plain', 52, { 'assets/plainlib/y.png': 'y' })
    const outer = neoforgeJar(
      { modId: 'outer' },
      { 'assets/outer/b.png': 'b' },
      {
        'META-INF/jarjar/inner.jar': {
          bytes: inner,
          group: 'com.example',
          artifact: 'inner',
          version: '1.2.0',
          range: '[1.2,)',
        },
        'META-INF/jarjar/plain.jar': { bytes: library, group: 'org.example', artifact: 'plain', version: '3.0' },
      },
    )
    const mods = await store()
    const { mod } = await mods.importJar(await jarFile(outer))
    expect(ModRecordSchema.parse(mod)).toEqual(mod)
    expect(
      mod.nested.map((nested) => [nested.path, nested.sha256, nested.neoforge?.mods[0]?.modId ?? null, nested.jarJar]),
    ).toEqual([
      [
        ['META-INF/jarjar/inner.jar'],
        sha256(inner),
        'innermod',
        { group: 'com.example', artifact: 'inner', version: '1.2.0', range: '[1.2,)' },
      ],
      [
        ['META-INF/jarjar/inner.jar', 'META-INF/jarjar/deep.jar'],
        sha256(deepLibrary),
        null,
        { group: 'org.example', artifact: 'deep', version: '0.1', range: '[0.1,)' },
      ],
      [
        ['META-INF/jarjar/plain.jar'],
        sha256(library),
        null,
        { group: 'org.example', artifact: 'plain', version: '3.0', range: '[3.0,)' },
      ],
    ])
    expect(mod.nested.every((nested) => nested.fabric === null)).toBe(true)
    // A library's classes are loaded (NestedLibraryModReader); only a mod has a resource pack.
    expect(mod.classVersion).toEqual({
      classMajor: 69,
      java: 25,
      file: 'META-INF/jarjar/inner.jar!/META-INF/jarjar/deep.jar!/org/example/deep/Lib.class',
    })
    expect(mod.assetNamespaces).toEqual(['innermod', 'outer'])
    for (const bytes of [inner, deepLibrary, library]) {
      expect((await readFile(mods.nestedJarPath(sha256(bytes)))).equals(bytes)).toBe(true)
    }
  })

  it('refuses a hostile, absent or unreadable Jar-in-Jar entry, keeping nothing', async () => {
    const lib = libraryJar('l')
    for (const hostile of [
      '../evil.jar',
      '/abs.jar',
      'C:/x.jar',
      'META-INF/jarjar/../x.jar',
      'a//b.jar',
      'a\\b.jar',
      'NUL.jar',
    ]) {
      const bytes = jar({
        'META-INF/neoforge.mods.toml': neoforgeToml([{ modId: 'hostile' }]),
        'META-INF/jarjar/metadata.json': jarJarJson([{ path: hostile }]),
        'META-INF/jarjar/l.jar': lib,
      })
      expect(await refusalOf(bytes), hostile).toMatchObject({
        code: 'nested-jar',
        detail: 'META-INF/jarjar/metadata.json',
        modId: 'hostile',
        left: [],
      })
    }
    const absent = jar({
      'META-INF/neoforge.mods.toml': neoforgeToml([{ modId: 'absent' }]),
      'META-INF/jarjar/metadata.json': jarJarJson([{ path: 'META-INF/jarjar/missing.jar' }]),
    })
    expect(await refusalOf(absent)).toMatchObject({
      code: 'nested-jar',
      detail: 'META-INF/jarjar/missing.jar',
      left: [],
    })
    for (const metadata of [
      'not json',
      '{"jars": 3}',
      '{"jars":[{"path":"a.jar"}]}',
      jarJarJson([{ path: 'META-INF/jarjar/l.jar', range: '[1.0,' }]),
    ]) {
      const bytes = jar({
        'META-INF/neoforge.mods.toml': neoforgeToml([{ modId: 'badmeta' }]),
        'META-INF/jarjar/metadata.json': metadata,
        'META-INF/jarjar/l.jar': lib,
      })
      expect(await refusalOf(bytes), metadata).toMatchObject({
        code: 'nested-jar',
        detail: 'META-INF/jarjar/metadata.json',
        left: [],
      })
    }
    // A nested jar that is not a jar.
    const broken = neoforgeJar(
      { modId: 'broken' },
      {},
      { 'META-INF/jarjar/b.jar': { bytes: Buffer.from('not a zip') } },
    )
    expect(await refusalOf(broken)).toMatchObject({ code: 'nested-jar', detail: 'META-INF/jarjar/b.jar', left: [] })
  })

  it('refuses Jar-in-Jar deeper than four levels, and a jar that contains itself', async () => {
    let nested = libraryJar('bottom')
    for (let level = 5; level >= 1; level--) {
      nested = neoforgeJar({ modId: `level${level}` }, {}, { [`META-INF/jarjar/l${level}.jar`]: { bytes: nested } })
    }
    expect(await refusalOf(nested)).toMatchObject({ code: 'nested-jar', modId: 'level1', left: [] })
    const loop = selfContainingNeoForgeJar()
    const refused = await refusalOf(loop)
    expect(refused).toMatchObject({ code: 'nested-jar', modId: 'loop', detail: 'META-INF/jarjar/self.jar', left: [] })
    expect(refused.message).toMatch(/contains itself/)
  })

  it('refuses an unknown FMLModType, as FancyModLoader does', async () => {
    const bytes = jar({
      'META-INF/MANIFEST.MF': manifest({ FMLModType: 'PLUGIN' }),
      'META-INF/neoforge.mods.toml': neoforgeToml([{ modId: 'typed' }]),
    })
    expect(await refusalOf(bytes)).toMatchObject({
      code: 'invalid-mod-metadata',
      detail: 'META-INF/MANIFEST.MF',
      left: [],
    })
  })

  it('refuses a neoforge.mods.toml FancyModLoader cannot read', async () => {
    const bytes = jar({ 'META-INF/neoforge.mods.toml': 'modLoader = "javafml"\nlicense = "MIT"\n' })
    expect(await refusalOf(bytes)).toMatchObject({ code: 'invalid-mod-metadata', left: [] })
  })
})

describe('the loader of a jar', () => {
  it('refuses a jar with both fabric.mod.json and neoforge.mods.toml', async () => {
    const both = jar({
      'fabric.mod.json': fabricModJson({ id: 'both' }),
      'META-INF/neoforge.mods.toml': neoforgeToml([{ modId: 'both' }]),
    })
    const refused = await refusalOf(both)
    expect(refused).toMatchObject({
      code: 'several-loaders',
      detail: 'fabric.mod.json, META-INF/neoforge.mods.toml',
      left: [],
    })
  })

  it('refuses a Forge jar with its id, and reads only neoforge.mods.toml when both TOML files are there', async () => {
    const forge = await refusalOf(jar({ 'META-INF/mods.toml': neoforgeToml([{ modId: 'forgemod' }]) }))
    expect(forge).toMatchObject({
      code: 'loader-not-supported',
      loader: 'forge',
      modId: 'forgemod',
      detail: 'META-INF/mods.toml',
      left: [],
    })
    expect(forge.message).toMatch(/Forge is not supported/)
    const mods = await store()
    const { mod } = await mods.importJar(
      await jarFile(
        jar({
          'META-INF/neoforge.mods.toml': neoforgeToml([{ modId: 'dual' }]),
          'META-INF/mods.toml': neoforgeToml([{ modId: 'old' }]),
        }),
      ),
    )
    expect(mod).toMatchObject({ loader: 'neoforge', name: 'dual' })
  })

  it('still writes a Fabric record 1.0 with U6B key order, also once approved', async () => {
    const bytes = fabricJar({ id: 'fabricky' }, {}, { 'META-INF/jars/n.jar': fabricJar({ id: 'nestedky' }) })
    const mods = await store()
    const { mod } = await mods.importJar(await jarFile(bytes))
    const file = `${mods.dir}/${sha256(bytes)}.json`
    const keys = (text: string) => Object.keys(JSON.parse(text) as object)
    const u6bOrder = [
      'format',
      'formatVersion',
      'sha256',
      'fileName',
      'name',
      'importedAt',
      'bytes',
      'files',
      'loader',
      'fabric',
      'nested',
      'classVersion',
      'assetNamespaces',
      'approvedAt',
    ]
    const text = await readFile(file, 'utf8')
    expect(keys(text)).toEqual(u6bOrder)
    expect(JSON.parse(text)).toMatchObject({ formatVersion: '1.0' })
    expect(Object.keys((JSON.parse(text) as { nested: object[] }).nested[0] as object)).toEqual([
      'path',
      'sha256',
      'bytes',
      'fabric',
    ])
    expect(text).toBe(`${JSON.stringify(JSON.parse(text), null, 2)}\n`)
    await mods.approve([mod.sha256], NOW)
    expect(keys(await readFile(file, 'utf8'))).toEqual(u6bOrder)
  })

  it('counts a class of Java 8 in a library as any other', async () => {
    const bytes = neoforgeJar({ modId: 'old' }, {}, { 'META-INF/jarjar/lib.jar': { bytes: libraryJar('lib', 52) } }, 52)
    const mods = await store()
    const { mod } = await mods.importJar(await jarFile(bytes))
    expect(mod.classVersion?.classMajor).toBe(52)
    expect(classFile(52).length).toBe(16)
  })
})
