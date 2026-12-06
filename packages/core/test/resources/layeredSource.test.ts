// Layered resource sources (wave U6A, D-217): the game's jar at the bottom, resource packs above it,
// read as the game reads them. For each path the highest layer holding it wins; a layer's filter
// hides the files of the layers below it, never its own; the `.mcmeta` of a resource comes from a
// layer at or above the one whose resource wins (FallbackResourceManager, every era), so a pack that
// replaces an animated texture with a still one is not animated by the jar's metadata. In-memory
// layers only.
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { ArchiveError } from '../../src/platform/archive.ts'
import { type LayerSource, layerResources, type ResourceLayer } from '../../src/resources/layeredSource.ts'

function memory(files: Readonly<Record<string, string>>): LayerSource {
  const sorted = Object.keys(files).sort()
  const bytes = (path: string) => {
    const text = files[path]
    if (text === undefined) throw new ArchiveError('not-found', 'memory', path, `${path} is absent`)
    return Buffer.from(text, 'utf8')
  }
  return {
    has: (path) => path in files,
    list: (prefix) => sorted.filter((path) => path.startsWith(prefix)),
    read: (path) => Promise.resolve().then(() => bytes(path)),
    sha256: (path) => Promise.resolve().then(() => createHash('sha256').update(bytes(path)).digest('hex')),
  }
}

const sha = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')
const STONE = 'assets/minecraft/textures/block/stone.png'
const DIRT = 'assets/minecraft/textures/block/dirt.png'
const WATER = 'assets/minecraft/textures/block/water_still.png'

const jar: ResourceLayer = {
  id: 'minecraft',
  source: memory({ [STONE]: 'jar stone', [DIRT]: 'jar dirt', [WATER]: 'jar water', [`${WATER}.mcmeta`]: 'jar anim' }),
}

describe('a layered source', () => {
  it('lets the highest layer win and names every layer that holds a file', async () => {
    const top: ResourceLayer = { id: 'pack-aaaaaaaaaaaa', source: memory({ [STONE]: 'top stone' }) }
    const middle: ResourceLayer = {
      id: 'pack-bbbbbbbbbbbb',
      source: memory({ [STONE]: 'mid stone', [DIRT]: 'mid dirt' }),
    }
    const layered = layerResources([top, middle, jar])
    expect(layered.layers).toEqual(['pack-aaaaaaaaaaaa', 'pack-bbbbbbbbbbbb', 'minecraft'])
    expect(layered.winner(STONE)).toBe('pack-aaaaaaaaaaaa')
    expect(layered.providers(STONE)).toEqual(['pack-aaaaaaaaaaaa', 'pack-bbbbbbbbbbbb', 'minecraft'])
    expect(layered.winner(DIRT)).toBe('pack-bbbbbbbbbbbb')
    expect(Buffer.from(await layered.read(STONE)).toString('utf8')).toBe('top stone')
    expect(await layered.sha256(DIRT)).toBe(sha('mid dirt'))
    expect(layered.winner('assets/minecraft/none.png')).toBeNull()
    await expect(layered.read('assets/minecraft/none.png')).rejects.toMatchObject({ problem: 'not-found' })
  })

  it('hides the files below a filter, never the layer own ones', async () => {
    const hides = (path: string) => path.startsWith('assets/minecraft/textures/block/')
    const top: ResourceLayer = { id: 'pack-aaaaaaaaaaaa', source: memory({ [STONE]: 'top stone' }), hides }
    const layered = layerResources([top, jar])
    expect(layered.providers(STONE)).toEqual(['pack-aaaaaaaaaaaa'])
    expect(layered.has(DIRT)).toBe(false)
    expect(layered.winner(DIRT)).toBeNull()
    expect(layered.list('assets/minecraft/textures/')).toEqual([STONE])
    expect(await layered.sha256(STONE)).toBe(sha('top stone'))
  })

  it('lists the visible files of every layer once, sorted', () => {
    const top: ResourceLayer = {
      id: 'pack-aaaaaaaaaaaa',
      source: memory({ 'assets/minecraft/zz.png': 'z', [STONE]: 's' }),
    }
    expect(layerResources([top, jar]).list('assets/minecraft/')).toEqual([
      DIRT,
      STONE,
      WATER,
      `${WATER}.mcmeta`,
      'assets/minecraft/zz.png',
    ])
  })

  it('takes the .mcmeta of a resource from a layer at or above the one whose resource wins', async () => {
    // A pack replaces the animated water with a still image: the jar's animation does not apply.
    const still: ResourceLayer = { id: 'pack-aaaaaaaaaaaa', source: memory({ [WATER]: 'still water' }) }
    const layered = layerResources([still, jar])
    expect(layered.winner(WATER)).toBe('pack-aaaaaaaaaaaa')
    expect(layered.has(`${WATER}.mcmeta`)).toBe(false)
    expect(layered.providers(`${WATER}.mcmeta`)).toEqual([])
    expect(layered.list('assets/minecraft/textures/block/water')).toEqual([WATER])
    await expect(layered.read(`${WATER}.mcmeta`)).rejects.toThrow(ArchiveError)

    // A pack above may give the metadata of a resource below it.
    const animation: ResourceLayer = { id: 'pack-bbbbbbbbbbbb', source: memory({ [`${WATER}.mcmeta`]: 'top anim' }) }
    const both = layerResources([animation, still, jar])
    expect(both.providers(`${WATER}.mcmeta`)).toEqual(['pack-bbbbbbbbbbbb'])
    expect(await both.sha256(`${WATER}.mcmeta`)).toBe(sha('top anim'))

    // The jar alone, and a pack that does not touch the resource: unchanged.
    expect(layerResources([jar]).providers(`${WATER}.mcmeta`)).toEqual(['minecraft'])
    const other: ResourceLayer = { id: 'pack-cccccccccccc', source: memory({ [STONE]: 's' }) }
    expect(layerResources([other, jar]).winner(`${WATER}.mcmeta`)).toBe('minecraft')
  })

  it('stops the .mcmeta search at a filter, as the game does', () => {
    const hides = (path: string) => path.endsWith('.mcmeta')
    const top: ResourceLayer = { id: 'pack-aaaaaaaaaaaa', source: memory({}), hides }
    expect(layerResources([top, jar]).has(`${WATER}.mcmeta`)).toBe(false)
  })

  it('refuses no layer and a layer given twice', () => {
    expect(() => layerResources([])).toThrow()
    expect(() => layerResources([jar, jar])).toThrow(/twice/)
    const source = memory({ [STONE]: 's' })
    expect(() =>
      layerResources([
        { id: 'mod-aaaaaaaaaaaa', source },
        { id: 'mod-aaaaaaaaaaaa', source },
      ]),
    ).toThrow(/twice/)
  })

  it('names one source once when several of its layers hold a file (U6B P2-3: the containers of a mod)', async () => {
    // Mod A (mod-aaaaaaaaaaaa) holds the containers zzz and aaa, mod B (mod-bbbbbbbbbbbb) the container
    // mmm: the game's order by container id is zzz, mmm, aaa, so A's layers sit above and below B's.
    const zzz: ResourceLayer = { id: 'mod-aaaaaaaaaaaa', source: memory({ [STONE]: 'zzz stone' }) }
    const mmm: ResourceLayer = { id: 'mod-bbbbbbbbbbbb', source: memory({ [STONE]: 'mmm stone', [DIRT]: 'mmm dirt' }) }
    const aaa: ResourceLayer = { id: 'mod-aaaaaaaaaaaa', source: memory({ [STONE]: 'aaa stone', [DIRT]: 'aaa dirt' }) }
    const layered = layerResources([zzz, mmm, aaa, jar])
    expect(layered.layers).toEqual(['mod-aaaaaaaaaaaa', 'mod-bbbbbbbbbbbb', 'minecraft'])
    expect(layered.winner(STONE)).toBe('mod-aaaaaaaaaaaa')
    expect(Buffer.from(await layered.read(STONE)).toString('utf8')).toBe('zzz stone')
    expect(layered.providers(STONE)).toEqual(['mod-aaaaaaaaaaaa', 'mod-bbbbbbbbbbbb', 'minecraft'])
    expect(layered.winner(DIRT)).toBe('mod-bbbbbbbbbbbb')
    expect(layered.providers(DIRT)).toEqual(['mod-bbbbbbbbbbbb', 'mod-aaaaaaaaaaaa', 'minecraft'])
    expect(await layered.sha256(DIRT)).toBe(sha('mmm dirt'))
  })
})
