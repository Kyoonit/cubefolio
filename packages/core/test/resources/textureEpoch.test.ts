// The texture-only resource epoch (wave U5B): before 1.8 there are no model files, the game picks its
// textures in code. Each element depends on the sprite files the agent names (1.5 to 1.7.10), on every
// sprite when it names none, and on the whole atlases before 1.5; what only a render can tell stays
// code-driven. In-memory jars written by us, nothing from the game.
import { RESOURCE_EPOCHS as CONTRACT_EPOCHS, ResourceGraphSchema } from '@mas/contracts'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { fingerprintTargets } from '../../src/resources/fingerprinter.ts'
import {
  buildResourceGraph,
  openVersionResources,
  RESOURCE_EPOCHS,
  resourceEpochFor,
  ResourceEpochError,
  resourcePrefixesFor,
  type ResourceTarget,
} from '../../src/resources/resourceGraph.ts'
import { RESOURCE_PREFIXES } from '../../src/resources/resourceReader.ts'
import { buildStoredZip } from '../../src/session/testing/index.ts'
import { AGENT, entry, memoryJar, SETTINGS } from './resourceFixture.ts'

const A = 'assets/minecraft/textures/'

/** 1.6 to 1.7.10: sprites under assets/, animations in .png.mcmeta. */
const ASSETS_FILES: Record<string, string> = {
  [`${A}items/diamond_sword.png`]: 'sword',
  [`${A}items/reeds.png`]: 'reeds item',
  [`${A}blocks/reeds.png`]: 'reeds block',
  [`${A}blocks/stone.png`]: 'stone',
  [`${A}blocks/grass_top.png`]: 'grass',
  [`${A}blocks/water_still.png`]: 'water',
  [`${A}blocks/water_still.png.mcmeta`]: '{"animation":{}}',
  [`${A}colormap/grass.png`]: 'grass colours',
  [`${A}colormap/foliage.png`]: 'foliage colours',
  [`${A}entity/pig/pig.png`]: 'pig',
  'assets/minecraft/lang/en_US.lang': 'item.swordDiamond.name=Diamond Sword',
}

/** 1.5: sprites at the root of the jar, animations in .txt. */
const ROOT_FILES: Record<string, string> = {
  'textures/items/swordDiamond.png': 'sword',
  'textures/items/clock.png': 'clock',
  'textures/items/clock.txt': '0,1,2',
  'textures/blocks/stone.png': 'stone',
  'textures/blocks/grass_top.png': 'grass',
  'misc/grasscolor.png': 'grass colours',
  'misc/foliagecolor.png': 'foliage colours',
  'misc/watercolor.png': 'water colours',
  'misc/glint.png': 'glint',
  'mob/pig.png': 'pig',
}

/** 1.0 to 1.4: two atlases. */
const ATLAS_FILES: Record<string, string> = {
  'terrain.png': 'terrain atlas',
  'gui/items.png': 'items atlas',
  'misc/grasscolor.png': 'grass colours',
  'mob/pig.png': 'pig',
}

const flat = (id: string, texture: string | null, extra: Record<string, unknown> = {}) =>
  entry({ id, renderHints: { model: null, texture, tinted: false, special: null, glint: false, ...extra } })

const target = (key: string, render: ResourceTarget['render'], fields: ResourceTarget['entry']): ResourceTarget => ({
  key,
  render,
  entry: fields,
})

async function nodes(files: Record<string, string>, version: string, targets: ResourceTarget[]) {
  const graph = await buildResourceGraph(memoryJar(files), version, targets)
  return { epoch: graph.epoch, nodes: Object.fromEntries(graph.nodes) }
}

describe('the epoch of a version before 1.8', () => {
  it('is texture-only for every release from 1.0 to 1.7.10 and the snapshots before 14w25a', () => {
    const versions = ['1.0', '1.2.5', '1.4.7', '1.5.2', '1.6.4', '1.7.2', '1.7.10', '1.7.10-pre4', '13w47e', '14w21b']
    expect(versions.map(resourceEpochFor)).toEqual(versions.map(() => 'textures'))
  })

  it('still refuses a name it cannot place (alpha, beta)', () => {
    expect(() => resourceEpochFor('b1.7.3')).toThrow(ResourceEpochError)
    expect(() => resourceEpochFor('a1.2.6')).toThrow(ResourceEpochError)
  })

  it('is one list, the contract’s, which the resource graph file accepts', () => {
    expect(RESOURCE_EPOCHS).toBe(CONTRACT_EPOCHS)
    expect(RESOURCE_EPOCHS).toContain('textures')
    const file = ResourceGraphSchema.parse({
      format: 'mas.resource-graph',
      formatVersion: '1.0',
      minecraftVersion: '1.7.10',
      epoch: 'textures',
      resources: { 'terrain.png': 'a'.repeat(64) },
      entries: { 'inventory/minecraft:stone': { deps: ['terrain.png'], codeDriven: false, reason: null } },
    })
    expect(file.epoch).toBe('textures')
  })

  it('reads the root folders of the jar where the sprites and atlases of 1.0 to 1.5 are, and only assets/ from 1.8', () => {
    expect(resourcePrefixesFor('1.8.9')).toBe(RESOURCE_PREFIXES)
    expect(resourcePrefixesFor('26.3')).toBe(RESOURCE_PREFIXES)
    const old = resourcePrefixesFor('1.5.2')
    for (const path of ['assets/minecraft/textures/blocks/stone.png', 'textures/items/clock.txt', 'terrain.png']) {
      expect(old.some((prefix) => path.startsWith(prefix))).toBe(true)
    }
    for (const path of ['gui/items.png', 'misc/grasscolor.png']) {
      expect(old.some((prefix) => path.startsWith(prefix))).toBe(true)
    }
    for (const path of [
      'net/minecraft/client/Minecraft.class',
      'aux.class',
      'META-INF/MANIFEST.MF',
      'lang/en_US.lang',
    ]) {
      expect(old.some((prefix) => path.startsWith(prefix))).toBe(false)
    }
  })
})

describe('the dependencies of an element, 1.6 to 1.7.10 (assets/)', () => {
  it('are the sprite the agent names, with its animation, in blocks/ or items/ (both when both exist)', async () => {
    const result = await nodes(ASSETS_FILES, '1.7.10', [
      target('inventory/minecraft:diamond_sword', 'inventory', flat('minecraft:diamond_sword', 'diamond_sword')),
      target('inventory/minecraft:water', 'inventory', flat('minecraft:water', 'water_still')),
      target('inventory/minecraft:reeds', 'inventory', flat('minecraft:reeds', 'minecraft:reeds')),
    ])
    expect(result.epoch).toBe('textures')
    expect(result.nodes).toEqual({
      'inventory/minecraft:diamond_sword': {
        deps: [`${A}items/diamond_sword.png`],
        codeDriven: false,
        reason: null,
      },
      'inventory/minecraft:water': {
        deps: [`${A}blocks/water_still.png`, `${A}blocks/water_still.png.mcmeta`],
        codeDriven: false,
        reason: null,
      },
      'inventory/minecraft:reeds': {
        deps: [`${A}blocks/reeds.png`, `${A}items/reeds.png`],
        codeDriven: false,
        reason: null,
      },
    })
  })

  it('are every sprite of blocks/ and items/ when the agent names none', async () => {
    const result = await nodes(ASSETS_FILES, '1.7.10', [
      target('inventory/minecraft:thing', 'inventory', flat('minecraft:thing', null)),
    ])
    expect(result.nodes['inventory/minecraft:thing']).toEqual({
      deps: [
        `${A}blocks/grass_top.png`,
        `${A}blocks/reeds.png`,
        `${A}blocks/stone.png`,
        `${A}blocks/water_still.png`,
        `${A}blocks/water_still.png.mcmeta`,
        `${A}items/diamond_sword.png`,
        `${A}items/reeds.png`,
      ],
      codeDriven: false,
      reason: null,
    })
  })

  it('make the element code-driven when the sprite named is not in the jar', async () => {
    const result = await nodes(ASSETS_FILES, '1.7.10', [
      target('inventory/minecraft:nope', 'inventory', flat('minecraft:nope', 'nope')),
    ])
    expect(result.nodes['inventory/minecraft:nope']).toEqual({
      deps: [],
      codeDriven: true,
      reason: `no file for the sprite nope (${A}blocks/nope.png, ${A}items/nope.png)`,
    })
  })

  it('keep what the agent and the hints say only a render can tell: code, tint, glint, special drawing', async () => {
    const result = await nodes(ASSETS_FILES, '1.7.10', [
      target('inventory/minecraft:stone', 'inventory', { ...flat('minecraft:stone', 'stone'), codeDriven: true }),
      target('inventory/minecraft:grass', 'inventory', flat('minecraft:grass', 'grass_top', { tinted: true })),
      target('inventory/minecraft:clock', 'inventory', flat('minecraft:clock', 'diamond_sword', { special: 'clock' })),
      target('inventory/minecraft:book', 'inventory', flat('minecraft:book', 'diamond_sword', { glint: true })),
    ])
    expect(result.nodes).toEqual({
      'inventory/minecraft:stone': {
        deps: [`${A}blocks/stone.png`],
        codeDriven: true,
        reason: 'the agent marks the entry code-driven',
      },
      'inventory/minecraft:grass': {
        deps: [`${A}blocks/grass_top.png`, `${A}colormap/foliage.png`, `${A}colormap/grass.png`],
        codeDriven: true,
        reason: 'tint colour computed by code',
      },
      'inventory/minecraft:clock': {
        deps: [`${A}items/diamond_sword.png`],
        codeDriven: true,
        reason: 'drawn by code (special: clock)',
      },
      'inventory/minecraft:book': {
        deps: [`${A}items/diamond_sword.png`],
        codeDriven: true,
        reason: 'enchantment glint drawn by code',
      },
    })
  })

  it('give block views their sprite, and leave entity portraits code-driven without files', async () => {
    const block = entry({
      kind: 'block',
      id: 'minecraft:stone',
      isBlock: true,
      codeDriven: true,
      renderHints: { texture: 'stone', tinted: false, special: null, renderType: 0 },
    })
    const pig = entry({
      kind: 'entity',
      id: 'minecraft:pig',
      codeDriven: true,
      entity: { group: 'animal', spawnable: true },
    })
    const result = await nodes(ASSETS_FILES, '1.7.10', [
      target('blockstate/minecraft:stone', 'blockstate', block),
      target('entity/minecraft:pig', 'entity', pig),
      target('inventory/minecraft:stone-block', 'inventory', block),
    ])
    expect(result.nodes).toEqual({
      'blockstate/minecraft:stone': {
        deps: [`${A}blocks/stone.png`],
        codeDriven: true,
        reason: 'the agent marks the entry code-driven',
      },
      'entity/minecraft:pig': {
        deps: [],
        codeDriven: true,
        reason: 'the agent marks the entry code-driven; entity portrait: drawn by code',
      },
      'inventory/minecraft:stone-block': {
        deps: [],
        codeDriven: true,
        reason: 'the agent marks the entry code-driven; a inventory render of a block entry is not described by files',
      },
    })
  })
})

describe('the dependencies of an element, 1.5 (sprites at the root) and 1.0 to 1.4 (atlases)', () => {
  it('are the sprite and its .txt animation in 1.5, and the misc/ colour maps for a tint', async () => {
    const result = await nodes(ROOT_FILES, '1.5.2', [
      target('inventory/minecraft:diamond_sword', 'inventory', flat('minecraft:diamond_sword', 'swordDiamond')),
      target('inventory/minecraft:clock', 'inventory', flat('minecraft:clock', 'clock')),
      target('inventory/minecraft:grass', 'inventory', flat('minecraft:grass', 'grass_top', { tinted: true })),
    ])
    expect(result.nodes).toEqual({
      'inventory/minecraft:diamond_sword': {
        deps: ['textures/items/swordDiamond.png'],
        codeDriven: false,
        reason: null,
      },
      'inventory/minecraft:clock': {
        deps: ['textures/items/clock.png', 'textures/items/clock.txt'],
        codeDriven: false,
        reason: null,
      },
      'inventory/minecraft:grass': {
        deps: ['misc/foliagecolor.png', 'misc/grasscolor.png', 'misc/watercolor.png', 'textures/blocks/grass_top.png'],
        codeDriven: true,
        reason: 'tint colour computed by code',
      },
    })
  })

  it('are both whole atlases before 1.5, whatever the sprite named', async () => {
    const result = await nodes(ATLAS_FILES, '1.2.5', [
      target('inventory/minecraft:diamond_sword', 'inventory', flat('minecraft:diamond_sword', '59')),
      target('inventory/minecraft:thing', 'inventory', flat('minecraft:thing', null)),
    ])
    const atlases = { deps: ['gui/items.png', 'terrain.png'], codeDriven: false, reason: null }
    expect(result.nodes).toEqual({ 'inventory/minecraft:diamond_sword': atlases, 'inventory/minecraft:thing': atlases })
  })

  it('make every element code-driven when the jar holds none of the three layouts', async () => {
    const result = await nodes({ 'pack.png': 'x' }, '1.7.10', [
      target('inventory/minecraft:diamond_sword', 'inventory', flat('minecraft:diamond_sword', 'diamond_sword')),
    ])
    expect(result.nodes['inventory/minecraft:diamond_sword']).toEqual({
      deps: [],
      codeDriven: true,
      reason: 'no sprite or atlas of a version before 1.8 in the jar',
    })
  })
})

describe('the jar of a version, opened for its resources', () => {
  async function jar(files: Record<string, string>) {
    const folder = await mkdtemp(path.join(tmpdir(), 'cubefolio-texture-epoch-test-'))
    const file = path.join(folder, 'client.jar')
    await writeFile(
      file,
      buildStoredZip(new Map(Object.entries(files).map(([name, text]) => [name, Buffer.from(text, 'utf8')]))),
    )
    return file
  }

  it('keeps the sprites at the root of a 1.5 jar, never its classes', async () => {
    const reader = await openVersionResources(
      await jar({ ...ROOT_FILES, 'net/minecraft/client/Minecraft.class': 'code', 'pack.txt': 'x' }),
      '1.5.2',
    )
    try {
      expect(reader.files).toEqual([
        'misc/foliagecolor.png',
        'misc/glint.png',
        'misc/grasscolor.png',
        'misc/watercolor.png',
        'textures/blocks/grass_top.png',
        'textures/blocks/stone.png',
        'textures/items/clock.png',
        'textures/items/clock.txt',
        'textures/items/swordDiamond.png',
      ])
    } finally {
      await reader.close()
    }
  })

  it('keeps assets/ only from 1.8, as before', async () => {
    const reader = await openVersionResources(
      await jar({ 'assets/minecraft/textures/blocks/stone.png': 'stone', 'textures/items/x.png': 'x', 'a.class': 'c' }),
      '1.8.9',
    )
    try {
      expect(reader.files).toEqual(['assets/minecraft/textures/blocks/stone.png'])
    } finally {
      await reader.close()
    }
  })
})

describe('the fingerprint of an element of the texture-only epoch', () => {
  const sword = target(
    'inventory/minecraft:diamond_sword',
    'inventory',
    flat('minecraft:diamond_sword', 'diamond_sword'),
  )
  const swordAtlas = target('inventory/minecraft:diamond_sword', 'inventory', flat('minecraft:diamond_sword', '59'))

  async function print(files: Record<string, string>, version: string, element: ResourceTarget) {
    const jar = memoryJar(files)
    const graph = await buildResourceGraph(jar, version, [element])
    const prints = await fingerprintTargets(jar, graph, [element], SETTINGS, AGENT)
    return prints.fingerprints.get(element.key)?.fingerprint
  }

  it('stays when another sprite changes and changes with its own sprite', async () => {
    const base = await print(ASSETS_FILES, '1.7.10', sword)
    expect(await print(ASSETS_FILES, '1.7.9', sword)).toBe(base)
    expect(await print({ ...ASSETS_FILES, [`${A}blocks/stone.png`]: 'new stone' }, '1.7.10', sword)).toBe(base)
    expect(await print({ ...ASSETS_FILES, [`${A}items/diamond_sword.png`]: 'new sword' }, '1.7.10', sword)).not.toBe(
      base,
    )
  })

  it('changes with any change of either atlas before 1.5', async () => {
    const base = await print(ATLAS_FILES, '1.2.5', swordAtlas)
    expect(await print({ ...ATLAS_FILES, 'mob/pig.png': 'new pig' }, '1.2.5', swordAtlas)).toBe(base)
    expect(await print({ ...ATLAS_FILES, 'terrain.png': 'new terrain' }, '1.2.5', swordAtlas)).not.toBe(base)
    expect(await print({ ...ATLAS_FILES, 'gui/items.png': 'new items' }, '1.2.5', swordAtlas)).not.toBe(base)
  })
})
