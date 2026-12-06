// The class of each element of a modded generation (wave U6B, D-226), on a fixture collection whose
// index, resource graph and integration report give one element of each class: not-renderable (the
// report's failures, before anything else), environment (a file won by a pack or by another mod than
// the element's own), registered (drawn by code because a file is missing), generated (drawn by code),
// in-files; each namespace's mod (`minecraft` the game, a nested mod's namespace its parent's).
import { GAME_SOURCE_ID, modIdOf, packSourceId } from '@mas/contracts'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  environmentElements,
  environmentView,
  keyNamespace,
  type Logger,
  missingFileReason,
  modNamespaces,
  type WorkflowError,
} from '../../src/index.ts'
import { patternImage } from '../export/exportFixture.ts'
import { addCollection, tempLibrary } from '../library/libraryFixture.ts'
import { gameSource, integrated, type PackSet, packSet, refOf, sourceOf } from './environmentFixture.ts'
import { integratedWithMods, MOD_GAME, type ModSet, modRefOf, modSet, modSourceOf } from './modWorkflowFixture.ts'

let packs: PackSet
let mods: ModSet
let root: string

const F = {
  rubyItem: 'assets/u6b_gems/items/ruby.json',
  rubyTexture: 'assets/u6b_gems/textures/item/ruby.png',
  sapphireItem: 'assets/u6b_gems/items/sapphire.json',
  sapphireTexture: 'assets/u6b_gems/textures/item/sapphire.png',
  hollowItem: 'assets/u6b_gems/items/hollow_gem.json',
  tintedItem: 'assets/u6b_gems/items/tinted.json',
  shardTexture: 'assets/u6b_gems_core/textures/item/shard.png',
  dustTexture: 'assets/u6b_gems_core/textures/item/dust.png',
  stoneTexture: 'assets/minecraft/textures/block/stone.png',
  appleItem: 'assets/minecraft/items/apple.json',
  thingItem: 'assets/other_mod/items/thing.json',
  compassItem: 'assets/minecraft/items/compass.json',
} as const

const KEYS = {
  ruby: 'inventory/u6b_gems:ruby',
  sapphire: 'inventory/u6b_gems:sapphire',
  hollow: 'inventory/u6b_gems:hollow_gem',
  prism: 'inventory/u6b_gems:prism',
  tinted: 'inventory/u6b_gems:tinted',
  broken: 'inventory/u6b_gems:broken',
  shard: 'inventory/u6b_gems_core:shard',
  dust: 'inventory/u6b_gems_core:dust',
  stone: 'inventory/minecraft:stone',
  apple: 'inventory/minecraft:apple',
  compass: 'inventory/minecraft:compass',
  thing: 'inventory/other_mod:thing',
} as const

beforeAll(async () => {
  packs = await packSet()
  mods = await modSet()
  root = await tempLibrary()
  const soft = sourceOf(packs.soft)
  const gems = modSourceOf(mods.gems)
  const loader = modSourceOf(mods.loader)
  const sources = [soft, loader, gems, gameSource()]
  const hash = (n: number) => n.toString(16).padStart(64, '0')
  const files = Object.values(F)
  const image = (seed: number) => patternImage(8, 8, seed)
  const at = (key: string, path: string, seed: number, source: string | null) => ({
    key,
    path,
    image: image(seed),
    source,
  })
  await integratedWithMods(root, {
    id: 'modded',
    name: 'Modded',
    packs: [refOf(packs.soft)],
    mods: [modRefOf(mods.gems), modRefOf(mods.loader)],
    sources,
    elements: [
      at(KEYS.ruby, 'items/ruby.png', 1, gems.id),
      at(KEYS.sapphire, 'items/sapphire.png', 2, soft.id),
      at(KEYS.hollow, 'items/hollow_gem.png', 3, gems.id),
      at(KEYS.prism, 'items/prism.png', 4, null),
      at(KEYS.tinted, 'items/tinted.png', 5, gems.id),
      at(KEYS.shard, 'items/shard.png', 6, gems.id),
      at(KEYS.dust, 'items/dust.png', 7, loader.id),
      at(KEYS.stone, 'blocks/stone.png', 8, gems.id),
      at(KEYS.apple, 'items/apple.png', 9, GAME_SOURCE_ID),
      at(KEYS.compass, 'items/compass.png', 10, GAME_SOURCE_ID),
      at(KEYS.thing, 'items/thing.png', 11, GAME_SOURCE_ID),
    ],
    graph: {
      resources: Object.fromEntries(files.map((file, index) => [file, hash(index + 1)])),
      entries: {
        [KEYS.ruby]: { deps: [F.rubyItem, F.rubyTexture], codeDriven: false, reason: null },
        // A file a pack wins, and a missing one: environment comes first.
        [KEYS.sapphire]: {
          deps: [F.sapphireItem, F.sapphireTexture],
          codeDriven: true,
          reason: 'missing model u6b_gems:item/sapphire_base',
        },
        [KEYS.hollow]: {
          deps: [F.hollowItem],
          codeDriven: true,
          reason: 'missing texture assets/u6b_gems/textures/item/hollow_gem.png',
        },
        [KEYS.prism]: { deps: [], codeDriven: true, reason: 'no item definition assets/u6b_gems/items/prism.json' },
        [KEYS.tinted]: {
          deps: [F.tintedItem],
          codeDriven: true,
          reason: 'tint colour of assets/u6b_gems/items/tinted.json computed by code',
        },
        [KEYS.shard]: { deps: [F.shardTexture], codeDriven: false, reason: null },
        [KEYS.dust]: { deps: [F.dustTexture], codeDriven: false, reason: null },
        [KEYS.stone]: { deps: [F.stoneTexture], codeDriven: false, reason: null },
        [KEYS.apple]: { deps: [F.appleItem], codeDriven: false, reason: null },
        [KEYS.compass]: { deps: [F.compassItem], codeDriven: true, reason: 'special: compass' },
        [KEYS.thing]: { deps: [F.thingItem], codeDriven: false, reason: null },
      },
      sources,
      providers: {
        [F.rubyItem]: [gems.id],
        [F.rubyTexture]: [gems.id],
        [F.sapphireItem]: [gems.id],
        [F.sapphireTexture]: [soft.id, gems.id],
        [F.hollowItem]: [gems.id],
        [F.tintedItem]: [gems.id],
        [F.shardTexture]: [gems.id],
        [F.dustTexture]: [loader.id, gems.id],
        [F.stoneTexture]: [gems.id, GAME_SOURCE_ID],
      },
    },
    failed: [
      { key: KEYS.compass, code: 'render_timeout', message: 'the agent did not answer in time' },
      { key: KEYS.broken, code: 'model_missing', message: 'the game has no model for u6b_gems:broken' },
    ],
  })
}, 60_000)

const access = () => ({ modStore: mods.store })

describe('the pieces of a class', () => {
  it('reads the namespace of a key, a missing file in a reason, the namespaces of a mod', () => {
    expect(keyNamespace('inventory/u6b_gems:ruby')).toBe('u6b_gems')
    expect(keyNamespace('entity/minecraft:pig#baby@front')).toBe('minecraft')
    expect(missingFileReason('missing texture assets/a/textures/b.png')).toBe(true)
    expect(missingFileReason('tint colour computed by code; missing model a:b')).toBe(true)
    expect(missingFileReason('no block state file assets/a/blockstates/b.json (state mapped by code?)')).toBe(true)
    expect(missingFileReason('entity portrait: drawn by code')).toBe(false)
    expect(missingFileReason(null)).toBe(false)
  })

  it('does not take an armour trim texture the game generates for a missing file (U6B R-4)', () => {
    // The reason the real 1.21.4 graph gave the vanilla chainmail boots (lot R): the trim textures are
    // drawn by the atlas's paletted_permutations source (atlases/blocks.json), never files of the jar.
    const boots =
      'the agent marks the entry code-driven (model kind: select); assets/minecraft/items/chainmail_boots.json: ' +
      'model chosen by code (select on minecraft:trim_material); ' +
      'missing texture assets/minecraft/textures/trims/items/boots_trim_quartz.png; ' +
      'missing texture assets/minecraft/textures/trims/items/boots_trim_iron.png; ' +
      'missing texture assets/minecraft/textures/trims/items/boots_trim_netherite.png; and 8 more'
    expect(missingFileReason(boots)).toBe(false)
    expect(
      missingFileReason('missing texture assets/minecraft/textures/trims/items/leggings_trim_iron_darker.png'),
    ).toBe(false)
    // A mod's trim material is generated the same way, in its base texture's namespace.
    expect(missingFileReason('missing texture assets/mymod/textures/trims/items/shield_trim_ruby.png')).toBe(false)
    // The base texture of a permutation is a file: missing, it is missing.
    expect(missingFileReason('missing texture assets/minecraft/textures/trims/items/boots_trim.png')).toBe(true)
    // A trim texture beside a file really missing: registered.
    expect(
      missingFileReason(`${boots.replace('; and 8 more', '')}; missing model minecraft:item/chainmail_boots`),
    ).toBe(true)
  })

  it('names as namespaces of a mod only those that hold its elements (U6B review: namespaces)', () => {
    // Before any generation drawn with it: its asset namespaces (`minecraft` is the game's).
    expect(modNamespaces(mods.gems, null)).toEqual(['u6b_gems', 'u6b_gems_core'])
    expect(modNamespaces(mods.loader, null)).toEqual([])
    expect(modNamespaces({ ...mods.gems, assetNamespaces: ['minecraft', 'u6b_gems'] }, null)).toEqual(['u6b_gems'])
    // After: and the namespaces of the elements it owns, never an id or a `provides` without an element.
    const elements = [
      { namespace: 'u6b_gems', mod: mods.gems.sha256 },
      { namespace: 'u6b_registry_only', mod: mods.gems.sha256 },
      { namespace: 'minecraft', mod: null },
      { namespace: 'u6b_gems', mod: mods.gems.sha256 },
    ]
    expect(modNamespaces(mods.gems, elements)).toEqual(['u6b_gems', 'u6b_gems_core', 'u6b_registry_only'])
    expect(modNamespaces(mods.loader, elements)).toEqual([])
  })
})

describe('the elements of a modded generation', () => {
  it('gives each element its class, its mod and its winner, sorted by key', async () => {
    const page = await environmentElements(
      root,
      { collectionId: 'modded', namespace: null, origin: null, offset: 0, limit: 100 },
      access(),
    )
    const soft = packSourceId(packs.soft.sha256)
    const gems = modSourceOf(mods.gems).id
    const loader = modSourceOf(mods.loader).id
    const g = mods.gems.sha256
    expect(page.items.map((item) => [item.key, item.origin, item.mod, item.winner, item.failureCode])).toEqual([
      [KEYS.apple, 'in-files', null, GAME_SOURCE_ID, null],
      [KEYS.compass, 'not-renderable', null, GAME_SOURCE_ID, 'render_timeout'],
      [KEYS.stone, 'environment', null, gems, null],
      [KEYS.thing, 'in-files', null, GAME_SOURCE_ID, null],
      [KEYS.broken, 'not-renderable', g, null, 'model_missing'],
      [KEYS.hollow, 'registered', g, gems, null],
      [KEYS.prism, 'registered', g, null, null],
      [KEYS.ruby, 'in-files', g, gems, null],
      [KEYS.sapphire, 'environment', g, soft, null],
      [KEYS.tinted, 'generated', g, gems, null],
      [KEYS.dust, 'environment', g, loader, null],
      [KEYS.shard, 'in-files', g, gems, null],
    ])
    expect(page.total).toBe(12)
    expect(page.counts).toEqual({ 'in-files': 4, registered: 2, generated: 1, environment: 3, 'not-renderable': 2 })
    const byKey = new Map(page.items.map((item) => [item.key, item]))
    expect(byKey.get(KEYS.broken)).toMatchObject({ path: null, reason: 'the game has no model for u6b_gems:broken' })
    expect(byKey.get(KEYS.compass)?.path).toBe('items/compass.png')
    expect(byKey.get(KEYS.sapphire)?.reason).toBe(`${F.sapphireTexture} comes from Soft Light`)
    expect(byKey.get(KEYS.ruby)?.reason).toBeNull()
    expect(byKey.get(KEYS.tinted)?.reason).toBe('tint colour of assets/u6b_gems/items/tinted.json computed by code')
  })

  it('filters by namespace and class, counts before the class filter, and pages', async () => {
    const ask = (namespace: string | null, origin: 'registered' | 'environment' | null, offset = 0, limit = 100) =>
      environmentElements(root, { collectionId: 'modded', namespace, origin, offset, limit }, access())
    const gems = await ask('u6b_gems', null)
    expect(gems.namespace).toBe('u6b_gems')
    expect(gems.total).toBe(6)
    expect(gems.counts).toEqual({ 'in-files': 1, registered: 2, generated: 1, environment: 1, 'not-renderable': 1 })
    const registered = await ask('u6b_gems', 'registered')
    expect(registered.total).toBe(2)
    expect(registered.counts).toEqual(gems.counts)
    expect(registered.items.map((item) => item.key)).toEqual([KEYS.hollow, KEYS.prism])
    const page = await ask(null, 'environment', 1, 1)
    expect(page.total).toBe(3)
    expect(page.items.map((item) => item.key)).toEqual([KEYS.sapphire])
    const bad = await ask('Not A Namespace', null).catch((error: unknown) => error)
    expect((bad as WorkflowError).code).toBe('invalid-input')
  })

  it('without the mod store, no namespace has a mod: a mod file is then the environment', async () => {
    const page = await environmentElements(root, {
      collectionId: 'modded',
      namespace: 'u6b_gems',
      origin: null,
      offset: 0,
      limit: 100,
    })
    expect(page.items.every((item) => item.mod === null)).toBe(true)
    expect(page.items.find((item) => item.key === KEYS.ruby)?.origin).toBe('environment')
  })

  it('gives each mod of the view its elements by class', async () => {
    const view = await environmentView(root, 'modded', {
      store: packs.store,
      clientJar: packs.jar,
      modStore: mods.store,
      modGame: MOD_GAME,
    })
    expect(view.mods.map((mod) => [mod.record && modIdOf(mod.record), mod.elements])).toEqual([
      ['u6b_gems', { 'in-files': 2, registered: 2, generated: 1, environment: 2, 'not-renderable': 1 }],
      ['u6b_resource_loader', { 'in-files': 0, registered: 0, generated: 0, environment: 0, 'not-renderable': 0 }],
    ])
    // The namespaces that hold each mod's elements (U6B review): none for the loader.
    expect(view.mods.map((mod) => mod.namespaces)).toEqual([['u6b_gems', 'u6b_gems_core'], []])
    expect(view.changedSinceRender).toBe(false)
  })

  it('logs a report it cannot find, and classes the elements from the index and the graph', async () => {
    const library = await tempLibrary()
    // environmentFixture's `integrated` names a report it does not write.
    await integrated(library, {
      id: 'unreported',
      name: 'Unreported',
      elements: [{ key: KEYS.apple, path: 'items/apple.png', image: patternImage(8, 8, 1) }],
    })
    const warnings: string[] = []
    const logger = { warn: (message: string) => warnings.push(message) } as unknown as Logger
    const page = await environmentElements(
      library,
      { collectionId: 'unreported', namespace: null, origin: null, offset: 0, limit: 5 },
      { modStore: mods.store, logger },
    )
    expect(page.items.map((item) => [item.key, item.origin])).toEqual([[KEYS.apple, 'in-files']])
    expect(warnings).toEqual(['the report of the last integration is missing: its failures are not shown'])
  })

  it('has nothing before the first integration', async () => {
    const library = await tempLibrary()
    await addCollection(library, 'empty', 'Empty')
    expect(
      await environmentElements(library, { collectionId: 'empty', namespace: null, origin: null, offset: 0, limit: 5 }),
    ).toEqual({
      collectionId: 'empty',
      namespace: null,
      total: 0,
      counts: { 'in-files': 0, registered: 0, generated: 0, environment: 0, 'not-renderable': 0 },
      items: [],
    })
  })
})
