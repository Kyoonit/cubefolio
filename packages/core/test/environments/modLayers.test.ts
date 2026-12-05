// The mods of an environment read as layers (wave U6B, D-224), as the game reads them once a mod
// loads mod resources: one layer per imported mod, the greatest mod id first (the game's pack list puts
// the mods by id and a later pack wins); a mod's nested Fabric jars merged into its layer by the same
// rule; only assets/; one container per id, as Fabric Loader keeps one; a damaged jar named.
import { rm, writeFile } from 'node:fs/promises'
import { modIdOf, modSourceId, type ModRecord } from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import { clientModContainers, ModLayerError, modLayerOrder, openModLayers } from '../../src/environments/modLayers.ts'
import { createModStore } from '../../src/environments/modStore.ts'
import type { ResolvedMod } from '../../src/environments/types.ts'
import { layerResources, type ResourceLayer } from '../../src/resources/layeredSource.ts'
import { fabricJar, jar, fabricModJson, tempDir, writeIn } from './modFixtures.ts'

const STONE = 'assets/minecraft/textures/block/stone.png'
const text = async (bytes: Promise<Uint8Array>) => Buffer.from(await bytes).toString('utf8')

/** The mods of `jars` kept in a store and resolved as an environment would (nested jars included). */
async function resolved(jars: readonly Buffer[]): Promise<ResolvedMod[]> {
  const dir = await tempDir('modlayers')
  const store = createModStore({ dataDir: dir })
  const mods: ResolvedMod[] = []
  for (const [index, bytes] of jars.entries()) {
    const { mod } = await store.importJar(await writeIn(dir, `mod${index}.jar`, bytes))
    const nestedJarPaths = Object.fromEntries(
      mod.nested.map((nested) => [nested.sha256, store.nestedJarPath(nested.sha256)]),
    )
    mods.push({
      ref: { sha256: mod.sha256, name: mod.name },
      record: mod,
      jarPath: store.jarPath(mod.sha256),
      nestedJarPaths,
      sourceId: modSourceId(mod.sha256),
    })
  }
  return mods
}

const jarLayer: ResourceLayer = {
  id: 'minecraft',
  source: {
    has: (path) => path === STONE,
    list: (prefix) => (STONE.startsWith(prefix) ? [STONE] : []),
    read: () => Promise.resolve(Buffer.from('jar stone')),
    sha256: () => Promise.resolve('0'.repeat(64)),
  },
}

describe('mod layers', () => {
  it('put the greatest mod id first, each layer named by its mod, assets only', async () => {
    const mods = await resolved([
      fabricJar({ id: 'alpha' }, { [STONE]: 'alpha stone', 'assets/alpha/x.png': 'a', 'data/alpha/r.json': '{}' }),
      fabricJar({ id: 'beta' }, { [STONE]: 'beta stone' }),
      fabricJar({ id: 'codeonly' }),
    ])
    const [alpha, beta] = mods as [ResolvedMod, ResolvedMod, ResolvedMod]
    expect(modLayerOrder(mods).map((mod) => modIdOf(mod.record))).toEqual(['codeonly', 'beta', 'alpha'])
    const opened = await openModLayers(mods)
    try {
      // A mod without assets/ has no layer.
      expect(opened.layers.map((layer) => layer.id)).toEqual([beta.sourceId, alpha.sourceId])
      const layered = layerResources([...opened.layers, jarLayer])
      expect(await text(layered.read(STONE))).toBe('beta stone')
      expect(layered.providers(STONE)).toEqual([beta.sourceId, alpha.sourceId, 'minecraft'])
      expect(layered.winner('assets/alpha/x.png')).toBe(alpha.sourceId)
      expect(layered.has('data/alpha/r.json')).toBe(false)
      expect(opened.layers[1]?.source.list('assets/')).toEqual(['assets/alpha/x.png', STONE])
    } finally {
      await opened.close()
      await opened.close()
    }
  })

  it('give each loaded nested jar of a mod its own layer, by mod id, skipping what Fabric does not load', async () => {
    const zlib = fabricJar({ id: 'zlib' }, { [STONE]: 'zlib stone', 'assets/z/z.png': 'z' })
    const alib = fabricJar({ id: 'alib' }, { [STONE]: 'alib stone', 'assets/a/a.png': 'a' })
    const serverOnly = fabricJar({ id: 'srv', environment: 'server' }, { 'assets/srv/s.png': 's' })
    const plain = jar({ 'assets/plain/p.png': 'p' })
    const host = fabricJar(
      { id: 'host' },
      { 'assets/host/h.png': 'h' },
      {
        'META-INF/jars/alib.jar': alib,
        'META-INF/jars/zlib.jar': zlib,
        'META-INF/jars/srv.jar': serverOnly,
        'META-INF/jars/plain.jar': plain,
      },
    )
    const [mod] = await resolved([host])
    const opened = await openModLayers([mod as ResolvedMod])
    try {
      // zlib, host, alib: three layers, each named by the imported jar.
      expect(opened.layers.map((layer) => layer.id)).toEqual([mod?.sourceId, mod?.sourceId, mod?.sourceId])
      expect(await text((opened.layers[0] as ResourceLayer).source.read(STONE))).toBe('zlib stone')
      const layered = layerResources([...opened.layers, jarLayer])
      expect(await text(layered.read(STONE))).toBe('zlib stone')
      expect(layered.providers(STONE)).toEqual([mod?.sourceId, 'minecraft'])
      expect(layered.list('assets/')).toEqual(['assets/a/a.png', 'assets/host/h.png', STONE, 'assets/z/z.png'])
      expect(layered.has('assets/srv/s.png')).toBe(false)
      expect(layered.has('assets/plain/p.png')).toBe(false)
    } finally {
      await opened.close()
    }
  })

  it('take the metadata of a resource from its own container or one above it', async () => {
    const animated = `${STONE}.mcmeta`
    const top = fabricJar({ id: 'ztop' }, { [STONE]: 'still stone' })
    const low = fabricJar({ id: 'alow' }, { [STONE]: 'animated stone', [animated]: '{"animation":{}}' })
    const [mod] = await resolved([
      fabricJar({ id: 'host' }, {}, { 'META-INF/jars/top.jar': top, 'META-INF/jars/low.jar': low }),
    ])
    const opened = await openModLayers([mod as ResolvedMod])
    try {
      const layered = layerResources([...opened.layers, jarLayer])
      expect(await text(layered.read(STONE))).toBe('still stone')
      expect(layered.has(animated)).toBe(false)
    } finally {
      await opened.close()
    }
  })

  it('keep one container per mod id: a top-level jar first, then the higher version', async () => {
    const lib = (version: string) => fabricJar({ id: 'shared-lib', version }, { [STONE]: `lib ${version}` })
    const mods = await resolved([
      fabricJar({ id: 'mod-a' }, {}, { 'META-INF/jars/lib.jar': lib('1.2.0') }),
      fabricJar({ id: 'mod-b' }, {}, { 'META-INF/jars/lib.jar': lib('1.10.0') }),
    ])
    const [a, b] = mods as [ResolvedMod, ResolvedMod]
    const opened = await openModLayers(mods)
    try {
      expect(opened.layers.map((layer) => layer.id)).toEqual([b.sourceId])
      expect(await text(layerResources([...opened.layers, jarLayer]).read(STONE))).toBe('lib 1.10.0')
    } finally {
      await opened.close()
    }
    const withRoot = await resolved([
      lib('0.1.0'),
      fabricJar({ id: 'mod-c' }, {}, { 'META-INF/jars/lib.jar': lib('9.0.0') }),
    ])
    const root = await openModLayers(withRoot)
    try {
      expect(root.layers.map((layer) => layer.id)).toEqual([withRoot[0]?.sourceId])
      expect(await text((root.layers[0] as ResourceLayer).source.read(STONE))).toBe('lib 0.1.0')
    } finally {
      await root.close()
    }
    expect(a.record.nested[0]?.fabric?.version).toBe('1.2.0')
  })

  it('name the mod whose kept jar can no longer be read, and close what was opened', async () => {
    const mods = await resolved([
      fabricJar({ id: 'zfirst' }, { [STONE]: 'z' }),
      fabricJar({ id: 'abroken', name: 'Broken Mod' }, { [STONE]: 'a' }),
    ])
    const [first, broken] = mods as [ResolvedMod, ResolvedMod]
    await writeFile(broken.jarPath, 'not a jar any more')
    const error = await openModLayers(mods).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ModLayerError)
    expect((error as ModLayerError).sha256).toBe(broken.record.sha256)
    expect((error as Error).message).toContain('Broken Mod')
    expect((error as Error).message).toContain('import it again')
    // The first mod's jar was opened, then closed again: it can be removed.
    await rm(first.jarPath)
  })
})

describe('mod layers with nested containers (U6B P2-3)', () => {
  it('order every container by its own mod id, each named by the mod the user imported', async () => {
    // Mod A (id aaa) nests the container zzz; mod B has the id mmm; all three hold the same texture.
    // The game puts one pack per container by id (aaa, mmm, zzz) and the last wins: zzz, A's nested jar.
    const zzz = fabricJar({ id: 'zzz' }, { [STONE]: 'zzz stone' })
    const mods = await resolved([
      fabricJar({ id: 'aaa' }, { [STONE]: 'aaa stone', 'assets/a/a.png': 'a' }, { 'META-INF/jars/zzz.jar': zzz }),
      fabricJar({ id: 'mmm' }, { [STONE]: 'mmm stone', 'assets/a/a.png': 'm' }),
    ])
    const [a, b] = mods as [ResolvedMod, ResolvedMod]
    const opened = await openModLayers(mods)
    try {
      expect(opened.layers.map((layer) => layer.id)).toEqual([a.sourceId, b.sourceId, a.sourceId])
      const layered = layerResources([...opened.layers, jarLayer])
      expect(await text(layered.read(STONE))).toBe('zzz stone')
      expect(layered.winner(STONE)).toBe(a.sourceId)
      expect(layered.providers(STONE)).toEqual([a.sourceId, b.sourceId, 'minecraft'])
      // A's own jar (aaa) sits below B (mmm).
      expect(await text(layered.read('assets/a/a.png'))).toBe('m')
      expect(layered.providers('assets/a/a.png')).toEqual([b.sourceId, a.sourceId])
    } finally {
      await opened.close()
    }
  })
})

describe('the containers Fabric Loader loads on the client', () => {
  it('skip a server mod and everything nested in it, and nested jars without fabric.mod.json', () => {
    const fabric = (id: string, environment: '*' | 'client' | 'server' = '*') => ({
      id,
      version: '1.0.0',
      name: null,
      description: '',
      environment,
      depends: {},
      recommends: {},
      suggests: {},
      breaks: {},
      conflicts: {},
      provides: [],
      jars: [],
      entrypoints: [],
      mixins: 0,
    })
    const record = {
      loader: 'fabric',
      fabric: fabric('top'),
      nested: [
        { path: ['a.jar'], sha256: 'a'.repeat(64), bytes: 1, fabric: fabric('a', 'server') },
        { path: ['a.jar', 'b.jar'], sha256: 'b'.repeat(64), bytes: 1, fabric: fabric('b', 'client') },
        { path: ['c.jar'], sha256: 'c'.repeat(64), bytes: 1, fabric: null },
        { path: ['d.jar'], sha256: 'd'.repeat(64), bytes: 1, fabric: fabric('d', 'client') },
        { path: ['e.jar'], sha256: 'd'.repeat(64), bytes: 1, fabric: fabric('d', 'client') },
      ],
    } as unknown as Extract<ModRecord, { loader: 'fabric' }>
    expect(clientModContainers(record).map((container) => [container.metadata.id, container.depth])).toEqual([
      ['top', 0],
      ['d', 1],
    ])
    expect(clientModContainers({ ...record, fabric: fabric('top', 'server') })).toEqual([])
    expect(fabricModJson({ id: 'x' })).toContain('"schemaVersion":1')
  })
})
