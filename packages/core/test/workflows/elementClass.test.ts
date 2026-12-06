// The class of one element (wave U7, D-237, the explorer's sheet): elementClassifier gives each key
// exactly what classifyElements gives it for the whole generation (D-226), and null for a key that is
// neither active nor failed (a removed element, an unknown key).
import { GAME_SOURCE_ID, modSourceId, packSourceId, type ResourceGraph } from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import { classifyElements, elementClassifier, type LastGeneration } from '../../src/index.ts'
import { indexOf, MOD_GEMS, PACK_TOP, SOURCES } from '../library/searchFixture.ts'

const TOP = packSourceId(PACK_TOP)
const GEMS = modSourceId(MOD_GEMS)

const generation: LastGeneration = {
  index: indexOf(
    [
      { id: 'minecraft:apple', source: GAME_SOURCE_ID },
      { id: 'minecraft:stone', source: TOP },
      { id: 'minecraft:pig', source: null, entity: true },
      { id: 'u7_gems:ruby', source: GEMS },
      { id: 'u7_gems:prism', source: null },
      { id: 'minecraft:old', source: GAME_SOURCE_ID, status: 'removed' },
    ],
    { sources: SOURCES },
  ),
  graph: {
    entries: {
      'inventory/minecraft:apple': { deps: ['assets/minecraft/items/apple.json'], codeDriven: false, reason: null },
      'inventory/minecraft:stone': {
        deps: ['assets/minecraft/textures/block/stone.png'],
        codeDriven: false,
        reason: null,
      },
      'entity/minecraft:pig': { deps: [], codeDriven: true, reason: 'entity portrait: drawn by code' },
      'inventory/u7_gems:ruby': { deps: ['assets/u7_gems/items/ruby.json'], codeDriven: false, reason: null },
      'inventory/u7_gems:prism': {
        deps: [],
        codeDriven: true,
        reason: 'no item definition assets/u7_gems/items/prism.json',
      },
    },
    providers: {
      'assets/minecraft/textures/block/stone.png': [TOP, GAME_SOURCE_ID],
      'assets/u7_gems/items/ruby.json': [GEMS],
    },
  } as unknown as ResourceGraph,
  failed: [
    { key: 'inventory/minecraft:apple', code: 'render_timeout', message: 'the agent did not answer in time' },
    { key: 'inventory/u7_gems:broken', code: 'model_missing', message: 'no model' },
  ],
}

describe('the class of one element', () => {
  it('is the class classifyElements gives, key by key', () => {
    const all = classifyElements(generation, [])
    const classify = elementClassifier(generation, [])
    expect(all.length).toBe(6)
    for (const element of all) expect(classify(element.key)).toEqual(element)
    expect(all.map((element) => [element.key, element.origin])).toEqual([
      ['entity/minecraft:pig', 'generated'],
      ['inventory/minecraft:apple', 'not-renderable'],
      ['inventory/minecraft:stone', 'environment'],
      ['inventory/u7_gems:broken', 'not-renderable'],
      ['inventory/u7_gems:prism', 'registered'],
      // Without the mod store, the gems mod owns nothing: its own file is the environment.
      ['inventory/u7_gems:ruby', 'environment'],
    ])
  })

  it('is null for a removed element and an unknown key', () => {
    const classify = elementClassifier(generation, [])
    expect(classify('inventory/minecraft:old')).toBeNull()
    expect(classify('inventory/minecraft:nothing')).toBeNull()
  })
})
