// The resource graph and the fingerprints of the model epochs (1.8 and later), pinned (wave U5B): the
// texture-only epoch added before 1.8 must leave every node and every fingerprint of these epochs as
// they were. The expected digests were computed by the code before the texture-only epoch existed.
import { describe, expect, it } from 'vitest'
import { fingerprintTargets } from '../../src/resources/fingerprinter.ts'
import { buildResourceGraph, resourceEpochFor, type ResourceTarget } from '../../src/resources/resourceGraph.ts'
import { AGENT, entry, memoryJar, SETTINGS } from './resourceFixture.ts'

const LEGACY_JAR = memoryJar({
  'assets/minecraft/models/item/generated.json': { parent: 'builtin/generated' },
  'assets/minecraft/models/item/diamond_sword.json': {
    parent: 'item/generated',
    textures: { layer0: 'items/diamond_sword' },
  },
  'assets/minecraft/textures/items/diamond_sword.png': 'sword',
  'assets/minecraft/models/block/cube_all.json': {
    elements: [{ faces: { up: { texture: '#all' }, down: { texture: '#all' } } }],
  },
  'assets/minecraft/models/block/stone.json': { parent: 'block/cube_all', textures: { all: 'blocks/stone' } },
  'assets/minecraft/blockstates/stone.json': { variants: { normal: { model: 'stone' } } },
  'assets/minecraft/textures/blocks/stone.png': 'stone',
  'assets/minecraft/textures/blocks/stone.png.mcmeta': '{}',
})

const LEGACY_TARGETS: ResourceTarget[] = [
  {
    key: 'inventory/minecraft:diamond_sword',
    render: 'inventory',
    entry: entry({
      id: 'minecraft:diamond_sword',
      renderHints: { model: 'minecraft:diamond_sword#inventory', texture: 'minecraft:items/diamond_sword' },
    }),
  },
  {
    key: 'blockstate/minecraft:stone',
    render: 'blockstate',
    entry: entry({ kind: 'block', id: 'minecraft:stone', isBlock: true, data: { state: 'minecraft:stone' } }),
  },
  {
    key: 'entity/minecraft:pig',
    render: 'entity',
    entry: entry({
      kind: 'entity',
      id: 'minecraft:pig',
      codeDriven: true,
      entity: { group: 'animal', spawnable: true },
    }),
  },
]

describe('the model epochs are as before the texture-only epoch', () => {
  it('places the versions from 1.8 on as before', () => {
    expect(['1.8', '1.8.9', '1.12.2', '14w25a', '17w46a'].map(resourceEpochFor)).toEqual(Array(5).fill('legacy'))
    expect(['1.13', '1.21.3', '17w47a', '24w44a'].map(resourceEpochFor)).toEqual(Array(4).fill('flattened'))
    expect(['1.21.4', '1.21.11', '26.3', '26.4-pre-2', '24w45a'].map(resourceEpochFor)).toEqual(
      Array(5).fill('item-definitions'),
    )
  })

  it('gives the same nodes and fingerprints to a legacy jar', async () => {
    const graph = await buildResourceGraph(LEGACY_JAR, '1.8.9', LEGACY_TARGETS)
    expect(graph.epoch).toBe('legacy')
    expect(Object.fromEntries(graph.nodes)).toEqual({
      'inventory/minecraft:diamond_sword': {
        deps: [
          'assets/minecraft/models/item/diamond_sword.json',
          'assets/minecraft/models/item/generated.json',
          'assets/minecraft/textures/items/diamond_sword.png',
        ],
        codeDriven: false,
        reason: null,
      },
      'blockstate/minecraft:stone': {
        deps: [
          'assets/minecraft/blockstates/stone.json',
          'assets/minecraft/models/block/cube_all.json',
          'assets/minecraft/models/block/stone.json',
          'assets/minecraft/textures/blocks/stone.png',
          'assets/minecraft/textures/blocks/stone.png.mcmeta',
        ],
        codeDriven: false,
        reason: null,
      },
      'entity/minecraft:pig': {
        deps: [],
        codeDriven: true,
        reason: 'the agent marks the entry code-driven; entity portrait: drawn by code',
      },
    })
    const prints = await fingerprintTargets(LEGACY_JAR, graph, LEGACY_TARGETS, SETTINGS, AGENT)
    expect(Object.fromEntries([...prints.fingerprints].map(([key, print]) => [key, print.fingerprint]))).toEqual({
      'inventory/minecraft:diamond_sword': 'c75d67477dab5d03437674467a5887a6d1d62613518418e341199efb5e7de7ba',
      'blockstate/minecraft:stone': 'c78537671f686516b962ea90992d8a50d122af74aa50bba5f1a04051aacb1276',
      'entity/minecraft:pig': '197b6d8edf5eace9ce04e34ea772f500ca1a061538c5803292e246b355a14f23',
    })
  })
})
