// NeoForge mod layers (wave U6C, D-234): every mod file FancyModLoader loads (an imported jar, a
// Jar-in-Jar mod) is a layer named by the imported mod, the latest in FML's load order first, as a later
// child pack of mod_resources wins. The order reproduces UniqueModListBuilder's HashMap and ModSorter's
// topological sort; the expected HashMap orders below are the output of a Java 21 harness
// (.mas-data/u6c-trial/M2/hashmap/HM.java). Every jar here is written by the test.
import { modSourceId } from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import {
  javaHashMapOrder,
  javaStringHash,
  ModLayerError,
  modLayerOrder,
  neoforgeLoadOrder,
  openModLayers,
} from '../../src/environments/modLayers.ts'
import { createModStore } from '../../src/environments/modStore.ts'
import type { ResolvedMod } from '../../src/environments/types.ts'
import { tempDir, writeIn } from './modFixtures.ts'
import { libraryJar, neoforgeJar, type NeoForgeModFields, type NestedJar } from './neoforgeFixtures.ts'

const STONE = 'assets/minecraft/textures/block/stone.png'

async function resolved(jars: readonly Buffer[]): Promise<ResolvedMod[]> {
  const dir = await tempDir('neoforgelayers')
  const store = createModStore({ dataDir: dir })
  const mods: ResolvedMod[] = []
  for (const [index, bytes] of jars.entries()) {
    const { mod } = await store.importJar(await writeIn(dir, `mod${index}.jar`, bytes))
    mods.push({
      ref: { sha256: mod.sha256, name: mod.name },
      record: mod,
      jarPath: store.jarPath(mod.sha256),
      nestedJarPaths: Object.fromEntries(
        mod.nested.map((nested) => [nested.sha256, store.nestedJarPath(nested.sha256)]),
      ),
      sourceId: modSourceId(mod.sha256),
    })
  }
  return mods
}

const mod = (fields: NeoForgeModFields, files: Record<string, string> = {}, nested: Record<string, NestedJar> = {}) =>
  neoforgeJar(fields, files, nested)
const firstIds = (
  containers: readonly { readonly metadata: { readonly mods: readonly { readonly modId: string }[] } }[],
) => containers.map((container) => container.metadata.mods[0]?.modId)

describe('Java HashMap emulation', () => {
  it('hashes as String.hashCode', () => {
    expect([javaStringHash('minecraft'), javaStringHash('a'), javaStringHash('hello'), javaStringHash('Aa')]).toEqual([
      695073197, 97, 99162322, 2112,
    ])
  })

  it('iterates as java.util.HashMap, growth and treeifyBin resizes included', () => {
    expect(javaHashMapOrder(['minecraft', 'neoforge', 'alpha', 'beta', 'codeonly'])).toEqual([
      'minecraft',
      'alpha',
      'codeonly',
      'neoforge',
      'beta',
    ])
    expect(javaHashMapOrder(['minecraft', 'neoforge', 'u6c_order_a', 'u6c_order_b', 'cubefolio_agent'])).toEqual([
      'minecraft',
      'u6c_order_b',
      'cubefolio_agent',
      'u6c_order_a',
      'neoforge',
    ])
    const letters = [...'abcdefghijklmnopqrstuvwxyz', 'aa', 'ab', 'ac', 'ad']
    expect(javaHashMapOrder(letters)).toEqual(['aa', 'ab', 'a', 'ac', 'b', 'ad', ...'cdefghijklmnopqrstuvwxyz'])
    expect(
      javaHashMapOrder([
        'Aa',
        'BB',
        'AaAa',
        'BBBB',
        'AaBB',
        'BBAa',
        'AaAaAa',
        'BBBBBB',
        'AaAaBB',
        'BBAaBB',
        'x16',
        'x32',
        'x48',
        'x64',
      ]),
    ).toEqual([
      'BBAaBB',
      'AaAaBB',
      'BBBBBB',
      'AaAaAa',
      'BB',
      'Aa',
      'x32',
      'x64',
      'x16',
      'x48',
      'BBAa',
      'AaBB',
      'BBBB',
      'AaAa',
    ])
    // Nine keys in one bin of a 16 table: treeifyBin doubles the table.
    expect(javaHashMapOrder(['k18', 'k29', 'k90', 'k140', 'k151', 'k162', 'k173', 'k184', 'k195', 'k250'])).toEqual([
      'k90',
      'k184',
      'k162',
      'k140',
      'k18',
      'k250',
      'k195',
      'k173',
      'k151',
      'k29',
    ])
    const forty = Array.from({ length: 40 }, (_, index) => `mod_${(index * 7919) % 1000}`)
    expect(javaHashMapOrder(forty).join(',')).toBe(
      'mod_0,mod_218,mod_757,mod_813,mod_975,mod_3,mod_514,mod_137,mod_676,mod_732,mod_894,mod_433,mod_595,mod_651,mod_299,mod_352,mod_570,mod_271,mod_84,mod_190,mod_704,mod_408,mod_947,mod_922,mod_109,mod_623,mod_327,mod_866,mod_841,mod_489,mod_542,mod_28,mod_246,mod_785,mod_461,mod_165,mod_380,mod_56,mod_919,mod_838',
    )
  })
})

describe('NeoForge load order and layers', () => {
  it('orders unordered mods by the HashMap of their ids, the latest loaded as the top layer', async () => {
    const mods = await resolved([
      mod({ modId: 'alpha' }, { [STONE]: 'alpha stone' }),
      mod({ modId: 'beta' }, { [STONE]: 'beta stone' }),
      mod({ modId: 'codeonly' }),
    ])
    const [alpha, beta, codeonly] = mods as [ResolvedMod, ResolvedMod, ResolvedMod]
    // minecraft, alpha, codeonly, neoforge, beta.
    expect(firstIds(neoforgeLoadOrder(mods))).toEqual(['alpha', 'codeonly', 'beta'])
    expect(modLayerOrder(mods, 'neoforge')).toEqual([beta, codeonly, alpha])
    expect(modLayerOrder(mods)).toEqual([beta, codeonly, alpha])
    const opened = await openModLayers(mods, 'neoforge')
    try {
      expect(opened.layers.map((layer) => layer.id)).toEqual([beta.sourceId, alpha.sourceId])
      expect(Buffer.from(await (opened.layers[0]?.source.read(STONE) as Promise<Uint8Array>)).toString()).toBe(
        'beta stone',
      )
    } finally {
      await opened.close()
    }
  })

  it('counts the agent in the mods folder (the order lot T trial u6c_order_a/b checks)', async () => {
    const mods = await resolved([mod({ modId: 'u6c_order_a' }), mod({ modId: 'u6c_order_b' })])
    const context = { agentModId: 'cubefolio_agent', agentFileName: 'cubefolio-agent-neoforge.jar' }
    // Discovery puts cubefolio-agent… before cubefolio-mod-…; minecraft, u6c_order_b, u6c_order_a, cubefolio_agent,
    // neoforge (Java 25): u6c_order_a loads later, so its pack wins.
    expect(firstIds(neoforgeLoadOrder(mods, context))).toEqual(['u6c_order_b', 'u6c_order_a'])
  })

  it('follows AFTER and BEFORE orderings, and refuses a cycle', async () => {
    const after = await resolved([
      mod({ modId: 'alpha', dependencies: [{ modId: 'beta', type: 'optional', ordering: 'AFTER' }] }),
      mod({ modId: 'beta' }),
      mod({ modId: 'codeonly' }),
    ])
    expect(firstIds(neoforgeLoadOrder(after))).toEqual(['codeonly', 'beta', 'alpha'])
    const before = await resolved([
      mod({ modId: 'alpha' }),
      mod({ modId: 'beta', dependencies: [{ modId: 'alpha', type: 'optional', ordering: 'BEFORE' }] }),
      mod({ modId: 'codeonly' }),
    ])
    expect(firstIds(neoforgeLoadOrder(before))).toEqual(['codeonly', 'beta', 'alpha'])
    const cycle = await resolved([
      mod({ modId: 'alpha', dependencies: [{ modId: 'beta', ordering: 'AFTER' }] }),
      mod({ modId: 'beta', dependencies: [{ modId: 'alpha', ordering: 'AFTER' }] }),
    ])
    expect(() => neoforgeLoadOrder(cycle)).toThrow(ModLayerError)
    expect(() => neoforgeLoadOrder(cycle)).toThrow(/cycle \(alpha, beta\)/)
  })

  it('makes a Jar-in-Jar mod a layer named by the imported mod, a nested library none', async () => {
    const inner = mod({ modId: 'innermod' }, { 'assets/innermod/x.png': 'inner' })
    const [outer] = (await resolved([
      mod(
        { modId: 'outer' },
        { 'assets/outer/y.png': 'outer' },
        {
          'META-INF/jarjar/inner.jar': { bytes: inner },
          'META-INF/jarjar/lib.jar': { bytes: libraryJar('lib', 65, { 'assets/lib/z.png': 'lib' }) },
        },
      ),
    ])) as [ResolvedMod]
    const order = neoforgeLoadOrder([outer])
    expect(
      order.map((container) => [container.metadata.mods[0]?.modId, container.mod, container.nested?.path ?? null]),
    ).toEqual([
      ['outer', outer, null],
      ['innermod', outer, ['META-INF/jarjar/inner.jar']],
    ])
    const opened = await openModLayers([outer], 'neoforge')
    try {
      expect(opened.layers.map((layer) => layer.id)).toEqual([outer.sourceId, outer.sourceId])
      expect(opened.layers.map((layer) => layer.source.has('assets/lib/z.png'))).toEqual([false, false])
    } finally {
      await opened.close()
    }
  })

  it('drops a Jar-in-Jar mod identified as an imported jar, and chooses one version of a nested artifact', async () => {
    const dropped = await resolved([
      mod({ modId: 'alpha', version: '1.0.0' }),
      mod({ modId: 'beta' }, {}, { 'META-INF/jarjar/alpha.jar': { bytes: mod({ modId: 'alpha', version: '9.0.0' }) } }),
    ])
    expect(
      neoforgeLoadOrder(dropped).map((container) => [container.metadata.mods[0]?.modId, container.nested]),
    ).toEqual(expect.arrayContaining([['alpha', null]]))
    expect(neoforgeLoadOrder(dropped)).toHaveLength(2)

    const shared = (version: string) => mod({ modId: 'shared', version })
    const chosen = await resolved([
      mod(
        { modId: 'alpha' },
        {},
        { 'META-INF/jarjar/shared.jar': { bytes: shared('1.0.0'), version: '1.0.0', range: '[1.0.0,)' } },
      ),
      mod(
        { modId: 'beta' },
        {},
        { 'META-INF/jarjar/shared.jar': { bytes: shared('2.0.0'), version: '2.0.0', range: '[2.0.0,)' } },
      ),
    ])
    const sharedFiles = neoforgeLoadOrder(chosen).filter((container) => container.metadata.mods[0]?.modId === 'shared')
    expect(sharedFiles.map((container) => [container.metadata.mods[0]?.version, container.mod])).toEqual([
      ['2.0.0', chosen[1]],
    ])

    const clash = await resolved([
      mod(
        { modId: 'alpha' },
        {},
        { 'META-INF/jarjar/shared.jar': { bytes: shared('1.0.0'), version: '1.0.0', range: '[1.0.0,2.0.0)' } },
      ),
      mod(
        { modId: 'beta' },
        {},
        { 'META-INF/jarjar/shared.jar': { bytes: shared('2.0.0'), version: '2.0.0', range: '[2.0.0,)' } },
      ),
    ])
    expect(() => neoforgeLoadOrder(clash)).toThrow(/cannot choose one version of the nested jar com\.example:shared/)
  })
})
