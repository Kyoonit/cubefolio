// A preview and an integration with Fabric mods (wave U6B, D-219, D-224, D-226): a vanilla and a
// packs-only collection write exactly the files of before the wave; with a mod that loads mod
// resources the mods are layers between the packs and the jar, named as sources and providers of the
// files they win; without one, the game never reads a mod's assets/: no mod provides anything and a mod
// element drawn as the missing-texture checkerboard fails; a changed mod set renders every element
// again; a game prepared with other mods is refused before anything is launched or written.
import { createHash } from 'node:crypto'
import { readdir, writeFile } from 'node:fs/promises'
import {
  ASSET_INDEX_PATH,
  type AssetIndex,
  DEFAULT_RENDER_SETTINGS,
  type Fingerprints,
  GAME_SOURCE_ID,
  type InventoryEntry,
  metadataFilePath,
  type ModRef,
  modSourceId,
  packSourceId,
  parseAssetIndexJson,
  type ResourceGraph,
  ResourceGraphSchema,
  type ResourcePackRef,
} from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import { environmentSources } from '../../src/environments/environment.ts'
import { ModLayerError } from '../../src/environments/modLayers.ts'
import { openEnvironmentLayers } from '../../src/environments/packLayers.ts'
import type { ResolvedEnvironment } from '../../src/environments/types.ts'
import { canonicalJson, renderSettingsDigest } from '../../src/resources/fingerprinter.ts'
import { encodeTestPng, fakeEntry, iconImage } from '../../src/session/testing/index.ts'
import { stagedMetadataPaths } from '../../src/workflows/context.ts'
import { decideElements } from '../../src/workflows/decisions.ts'
import { integrateCollection } from '../../src/workflows/integrate.ts'
import { previewCollection, previewSettingsFingerprint } from '../../src/workflows/preview.ts'
import { regenerateCollection } from '../../src/workflows/regenerate.ts'
import { WorkflowError } from '../../src/workflows/types.ts'
import {
  addCollection,
  collectionDir,
  DIAMOND,
  DIAMOND_TEXTURE,
  ENTRIES,
  ENV,
  environmentOf,
  filesOf,
  gameAccess,
  importMod,
  importPack,
  modRef,
  packRef,
  previewAndIntegrate,
  readText,
  setMods,
  sha256Text,
  STONE,
  VERSION,
  type WorkflowFixture,
  workflowFixture,
  ZOMBIE,
} from './workflowFixture.ts'

const TIMEOUT = 60_000
const RED = encodeTestPng(iconImage(16, [250, 30, 30]))
const GREEN = encodeTestPng(iconImage(16, [30, 200, 60]))
const BLUE = encodeTestPng(iconImage(16, [30, 60, 230]))

/** The item of the test mod `u6b_gems`, in a namespace of its own. */
const RUBY = 'inventory/u6b_gems:ruby'
const RUBY_FILES = {
  item: 'assets/u6b_gems/items/ruby.json',
  model: 'assets/u6b_gems/models/item/ruby.json',
  texture: 'assets/u6b_gems/textures/item/ruby.png',
} as const
const MOD_ENTRIES: readonly InventoryEntry[] = [...ENTRIES, fakeEntry({ kind: 'item', id: 'u6b_gems:ruby', order: 3 })]

interface Written {
  readonly fingerprints: Fingerprints
  readonly graph: ResourceGraph
  readonly index: AssetIndex
  readonly text: { readonly fingerprints: string; readonly graph: string; readonly index: string }
}

async function written(fixture: WorkflowFixture, id: string): Promise<Written> {
  const dir = await collectionDir(fixture, id)
  const text = {
    fingerprints: await readText(dir, metadataFilePath('fingerprints')),
    graph: await readText(dir, metadataFilePath('resourceGraph')),
    index: await readText(dir, ASSET_INDEX_PATH),
  }
  return {
    fingerprints: JSON.parse(text.fingerprints) as Fingerprints,
    graph: ResourceGraphSchema.parse(JSON.parse(text.graph)),
    index: parseAssetIndexJson(text.index),
    text,
  }
}

const recordOf = (index: AssetIndex, key: string) => index.assets.find((asset) => asset.key === key)
const sourceOf = (index: AssetIndex, key: string) => recordOf(index, key)?.source

async function refusal(promise: Promise<unknown>): Promise<{ code: string; message: string }> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  )
  if (!(error instanceof WorkflowError)) throw new Error(`no WorkflowError: ${String(error)}`)
  return { code: error.code, message: error.message }
}

/**
 * The test mods (our own bytes, never a real mod): `u6b_gems` gives the ruby (item definition, model,
 * texture) and replaces the game's diamond texture; `fabric-resource-loader-v0` stands for Fabric
 * API's module that loads mod resources (MOD_RESOURCE_LOADER_IDS); `u6b_other` holds nothing visual.
 */
async function testMods(fixture: WorkflowFixture) {
  const gems = await importMod(
    fixture,
    { id: 'u6b_gems', name: 'U6B Gems' },
    {
      [RUBY_FILES.item]: JSON.stringify({ model: { type: 'minecraft:model', model: 'u6b_gems:item/ruby' } }),
      [RUBY_FILES.model]: JSON.stringify({
        parent: 'minecraft:item/generated',
        textures: { layer0: 'u6b_gems:item/ruby' },
      }),
      [RUBY_FILES.texture]: RED,
      [DIAMOND_TEXTURE]: GREEN,
    },
  )
  const loader = await importMod(fixture, {
    id: 'fabric-resource-loader-v0',
    name: 'Resource Loader',
    version: '3.0.0',
  })
  const other = await importMod(fixture, { id: 'u6b_other', name: 'Other' })
  return { gems, loader, other }
}

describe('the settings fingerprint of a preview with mods (D-224)', () => {
  const kinds = ['inventory', 'entity'] as const
  const settings = DEFAULT_RENDER_SETTINGS
  const renders = kinds.map((render) => [render, renderSettingsDigest(render, settings)])
  const pack = (letter: string): ResourcePackRef => ({
    sha256: letter.repeat(64),
    name: 'Pack',
    allowIncompatible: false,
  })
  const mod = (letter: string, name = 'Mod'): ModRef => ({ sha256: letter.repeat(64), name })

  it('is the U6A formula, byte for byte, without mods', () => {
    expect(previewSettingsFingerprint(kinds, settings, [], [])).toBe(sha256Text(canonicalJson(renders)))
    expect(previewSettingsFingerprint(kinds, settings, [pack('a')], [])).toBe(
      sha256Text(canonicalJson({ renders, resourcePacks: ['a'.repeat(64)] })),
    )
    expect(previewSettingsFingerprint(kinds, settings, [pack('a')])).toBe(
      previewSettingsFingerprint(kinds, settings, [pack('a')], []),
    )
  })

  it('covers the mods as a set of SHA-256, not their names or order', () => {
    const withMods = previewSettingsFingerprint(kinds, settings, [pack('a')], [mod('c'), mod('b')])
    expect(withMods).toBe(
      sha256Text(canonicalJson({ renders, resourcePacks: ['a'.repeat(64)], mods: ['b'.repeat(64), 'c'.repeat(64)] })),
    )
    expect(previewSettingsFingerprint(kinds, settings, [pack('a')], [mod('b', 'Renamed'), mod('c', 'X')])).toBe(
      withMods,
    )
    expect(previewSettingsFingerprint(kinds, settings, [pack('a')], [mod('b')])).not.toBe(withMods)
    expect(previewSettingsFingerprint(kinds, settings, [pack('a')], [])).not.toBe(withMods)
    expect(previewSettingsFingerprint(kinds, settings, [], [mod('b')])).toBe(
      sha256Text(canonicalJson({ renders, resourcePacks: [], mods: ['b'.repeat(64)] })),
    )
    expect(previewSettingsFingerprint(kinds, settings, [], [mod('b')])).not.toBe(
      previewSettingsFingerprint(kinds, settings, [], []),
    )
  })
})

describe('collections without mods', () => {
  it(
    'write the files of before the wave: vanilla and packs-only',
    async () => {
      const fixture = await workflowFixture()
      // A mod kept in the store changes nothing for a collection that does not list it.
      await testMods(fixture)
      const shiny = await importPack(fixture, 'Shiny', { [DIAMOND_TEXTURE]: RED })
      const environment = await environmentOf(fixture, [packRef(shiny)])
      expect(environment.mods).toBeUndefined()
      await addCollection(fixture, 'vanilla')
      await addCollection(fixture, 'packed', [packRef(shiny)])
      await previewAndIntegrate(fixture, 'vanilla', gameAccess(fixture))
      await previewAndIntegrate(fixture, 'packed', gameAccess(fixture, { environment }))
      const hashes = async (id: string) => {
        const files = await written(fixture, id)
        return {
          fingerprints: sha256Text(files.text.fingerprints),
          graph: sha256Text(files.text.graph),
          index: sha256Text(files.text.index),
        }
      }
      // The bytes the code before wave U6B wrote for this fixture (vanilla: also pinned by the U6A
      // tests; packs-only: recorded with the code of U6A before this lot changed anything).
      expect(await hashes('vanilla')).toEqual(VANILLA_BYTES)
      expect(await hashes('packed')).toEqual(PACKED_BYTES)
      // collection.json (its createdAt is the clock's, so not pinned): 1.0 and 1.1, no `mods` (D-219).
      for (const [id, version] of [
        ['vanilla', '1.0'],
        ['packed', '1.1'],
      ] as const) {
        const manifest = await readText(await collectionDir(fixture, id), 'collection.json')
        expect((JSON.parse(manifest) as { formatVersion: string }).formatVersion, id).toBe(version)
        expect(manifest, id).not.toMatch(/"mods"/)
      }
      const packed = await written(fixture, 'packed')
      expect(packed.graph.sources).toEqual(environmentSources(environment))
      expect(packed.graph.sources?.some((source) => source.kind === 'mod')).toBe(false)
    },
    TIMEOUT,
  )
})

// Recorded before this lot's change (see the test above); any change would render the owner's
// collections again or change their public files.
const VANILLA_BYTES = {
  fingerprints: '868460f7ddfd431761a238149f4def5d80cad26a5a5fb2c544b2e132f8ed601a',
  graph: 'eb4e00440b148fc5d0fc9ed4cff86aafd4386bf551f4115fd015b9f212a640c1',
  index: '219af630da173d288ebab0b5d3c9892c137ac8223911b3305c80ea1fd9179f0f',
}
const PACKED_BYTES = {
  fingerprints: 'e5c33c6a0ac408bdc4f9ae3d597a514db668b78f1fed4f0c33fe043f25e2e54a',
  graph: '39b546f13c115bf8590aa9295c8272a83e7301f72558b75330d1e1c768e80ef0',
  index: '86acaecf02a96ffedea2e0bd858494753f0ee08e9585240ba4c44dda0ccdcda7',
}

describe('an environment without packs', () => {
  it('opens no pack layer', async () => {
    const fixture = await workflowFixture()
    const { gems } = await testMods(fixture)
    const environment = await environmentOf(fixture, [], [modRef(gems)])
    const opened = await openEnvironmentLayers(environment)
    expect(opened.layers).toEqual([])
    await opened.close()
  })
})

describe('a collection with mods and a resource loader', () => {
  it(
    'reads the mods between the packs and the jar: mod sources and providers for the files a mod wins',
    async () => {
      const fixture = await workflowFixture()
      const { gems, loader } = await testMods(fixture)
      // A pack above the mods replaces the ruby's texture; the mod replaces the game's diamond texture.
      const shiny = await importPack(fixture, 'Shiny', { [RUBY_FILES.texture]: BLUE })
      const mods = [modRef(gems), modRef(loader)]
      const environment = await environmentOf(fixture, [packRef(shiny)], mods)
      expect(environment.modResourcesLoaded).toBe(true)
      await addCollection(fixture, 'vanilla')
      await addCollection(fixture, 'modded', [packRef(shiny)], mods)
      await previewAndIntegrate(fixture, 'vanilla', gameAccess(fixture))
      await previewAndIntegrate(fixture, 'modded', gameAccess(fixture, { environment, entries: MOD_ENTRIES }))
      const vanilla = await written(fixture, 'vanilla')
      const modded = await written(fixture, 'modded')
      const pack = packSourceId(shiny.sha256)
      const gemsSource = modSourceId(gems.sha256)

      const print = (files: Written, key: string) => files.fingerprints.entries[key]
      expect(print(modded, STONE)?.fingerprint).toBe(print(vanilla, STONE)?.fingerprint)
      expect(print(modded, DIAMOND)?.fingerprint).not.toBe(print(vanilla, DIAMOND)?.fingerprint)
      expect(print(modded, RUBY)).toMatchObject({ codeDriven: false, reason: null })
      expect(modded.fingerprints.settingsFingerprint).not.toBe(vanilla.fingerprints.settingsFingerprint)

      expect(modded.graph.formatVersion).toBe('1.1')
      expect(modded.graph.sources).toEqual(environmentSources(environment))
      expect(modded.graph.sources?.map((source) => source.kind)).toEqual(['resource-pack', 'mod', 'mod', 'game'])
      // The mod's files and the game's parent model they name.
      expect(modded.graph.entries[RUBY]?.deps).toEqual(
        ['assets/minecraft/models/item/generated.json', RUBY_FILES.item, RUBY_FILES.model, RUBY_FILES.texture].sort(),
      )
      expect(modded.graph.providers).toEqual({
        [DIAMOND_TEXTURE]: [gemsSource, GAME_SOURCE_ID],
        [RUBY_FILES.item]: [gemsSource],
        [RUBY_FILES.model]: [gemsSource],
        [RUBY_FILES.texture]: [pack, gemsSource],
      })
      const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
      expect(modded.graph.resources[DIAMOND_TEXTURE]).toBe(sha(GREEN))
      expect(modded.graph.resources[RUBY_FILES.texture]).toBe(sha(BLUE))

      expect(modded.index.formatVersion).toBe('1.1')
      expect(modded.index.sources).toEqual(environmentSources(environment))
      expect(sourceOf(modded.index, STONE)).toBe(GAME_SOURCE_ID)
      expect(sourceOf(modded.index, DIAMOND)).toBe(gemsSource)
      expect(sourceOf(modded.index, RUBY)).toBe(pack)
      expect(sourceOf(modded.index, ZOMBIE)).toBeNull()
      // The mod's element is named and categorised as the game's: its namespace is a folder.
      expect(recordOf(modded.index, RUBY)).toMatchObject({ category: 'items', path: 'items/u6b_gems/ruby.png' })
    },
    TIMEOUT,
  )

  it(
    'with mods only, writes 1.1 files whose sources are the mods and the game',
    async () => {
      const fixture = await workflowFixture()
      const { gems, loader } = await testMods(fixture)
      const mods = [modRef(gems), modRef(loader)]
      const environment = await environmentOf(fixture, [], mods)
      await addCollection(fixture, 'mods-only', [], mods)
      await previewAndIntegrate(fixture, 'mods-only', gameAccess(fixture, { environment, entries: MOD_ENTRIES }))
      const files = await written(fixture, 'mods-only')
      const gemsSource = modSourceId(gems.sha256)
      expect(files.graph.formatVersion).toBe('1.1')
      expect(files.graph.sources?.map((source) => source.kind)).toEqual(['mod', 'mod', 'game'])
      expect(files.graph.providers?.[RUBY_FILES.texture]).toEqual([gemsSource])
      expect(files.index.formatVersion).toBe('1.1')
      expect(sourceOf(files.index, RUBY)).toBe(gemsSource)
      expect(sourceOf(files.index, DIAMOND)).toBe(gemsSource)
    },
    TIMEOUT,
  )
})

describe('a kept mod damaged after the environment was resolved', () => {
  it(
    'stops the plan with an error naming the mod, before anything is staged',
    async () => {
      const fixture = await workflowFixture()
      const { gems, loader } = await testMods(fixture)
      const shiny = await importPack(fixture, 'Shiny', { [DIAMOND_TEXTURE]: RED })
      const mods = [modRef(gems), modRef(loader)]
      const environment = await environmentOf(fixture, [packRef(shiny)], mods)
      await addCollection(fixture, 'damaged', [packRef(shiny)], mods)
      await writeFile(fixture.mods.jarPath(gems.sha256), 'not a jar any more')
      const error = await previewCollection(
        {
          library: fixture.root,
          collection: 'damaged',
          game: gameAccess(fixture, { environment, entries: MOD_ENTRIES }),
        },
        ENV,
      ).catch((caught: unknown) => caught)
      expect(error).toBeInstanceOf(ModLayerError)
      expect((error as ModLayerError).message).toMatch(/U6B Gems/)
      const staged = Object.keys(await filesOf(await collectionDir(fixture, 'damaged')))
      expect(staged.filter((file) => file.startsWith('UPDATED/') || file.startsWith('NEW/'))).toEqual([])
    },
    TIMEOUT,
  )
})

describe('a collection with mods and no resource loader', () => {
  it(
    'gives the mods no file: no mod provider, and a mod element drawn as the checkerboard fails',
    async () => {
      const fixture = await workflowFixture()
      const { gems } = await testMods(fixture)
      const mods = [modRef(gems)]
      const environment = await environmentOf(fixture, [], mods)
      expect(environment.modResourcesLoaded).toBe(false)
      await addCollection(fixture, 'vanilla')
      await addCollection(fixture, 'unloaded', [], mods)
      await previewAndIntegrate(fixture, 'vanilla', gameAccess(fixture))
      // What the game draws for an item whose files it never read: its missing-texture checkerboard.
      const game = gameAccess(fixture, { environment, entries: MOD_ENTRIES, checkerboard: [RUBY] })
      const preview = await previewCollection({ library: fixture.root, collection: 'unloaded', game }, ENV)
      // The staged fingerprints: the ruby has no file, so it is code-driven, and says which one is missing.
      const staged = JSON.parse(
        await readText(await collectionDir(fixture, 'unloaded'), stagedMetadataPaths(VERSION).fingerprints),
      ) as Fingerprints
      expect(staged.entries[RUBY]?.codeDriven).toBe(true)
      expect(staged.entries[RUBY]?.reason).toMatch(/u6b_gems/)
      const ruby = preview.plan.entries.find((entry) => entry.key === RUBY)
      expect(ruby?.class).toBe('failed')
      expect(ruby?.failure?.code).toBe('missing_texture')
      await decideElements(
        { library: fixture.root, collection: 'unloaded', selection: { allNew: true }, decision: 'accepted' },
        ENV,
      )
      await integrateCollection({ library: fixture.root, collection: 'unloaded', confirm: true }, ENV)
      const vanilla = await written(fixture, 'vanilla')
      const files = await written(fixture, 'unloaded')

      expect(files.graph.formatVersion).toBe('1.1')
      expect(files.graph.sources).toEqual(environmentSources(environment))
      expect(files.graph.providers).toEqual({})
      // The diamond is the game's: the mod's texture is never read.
      expect(files.fingerprints.entries[DIAMOND]?.fingerprint).toBe(vanilla.fingerprints.entries[DIAMOND]?.fingerprint)
      expect(files.fingerprints.settingsFingerprint).not.toBe(vanilla.fingerprints.settingsFingerprint)
      expect(recordOf(files.index, RUBY)).toBeUndefined()
      expect(files.index.formatVersion).toBe('1.1')
      for (const asset of files.index.assets) expect([GAME_SOURCE_ID, null]).toContain(asset.source)
    },
    TIMEOUT,
  )
})

describe('a mod set that changes', () => {
  it(
    'renders every element again (settings-changed)',
    async () => {
      const fixture = await workflowFixture()
      const { gems, loader, other } = await testMods(fixture)
      const first = [modRef(gems), modRef(loader)]
      await addCollection(fixture, 'changing', [], first)
      await previewAndIntegrate(
        fixture,
        'changing',
        gameAccess(fixture, { environment: await environmentOf(fixture, [], first), entries: MOD_ENTRIES }),
      )
      const before = (await written(fixture, 'changing')).fingerprints.settingsFingerprint

      const second = [...first, modRef(other)]
      await setMods(fixture, 'changing', second)
      const { preview } = await previewAndIntegrate(
        fixture,
        'changing',
        gameAccess(fixture, { environment: await environmentOf(fixture, [], second), entries: MOD_ENTRIES }),
      )
      expect(preview.plan.entries.length).toBeGreaterThan(0)
      expect(preview.plan.entries.every((entry) => entry.toRender)).toBe(true)
      expect(preview.plan.entries.every((entry) => entry.reasons.includes('settings-changed'))).toBe(true)
      expect((await written(fixture, 'changing')).fingerprints.settingsFingerprint).not.toBe(before)
    },
    TIMEOUT,
  )
})

describe('a game prepared with other mods', () => {
  it(
    'is refused before anything is launched or written; the same mods in any order are accepted',
    async () => {
      const fixture = await workflowFixture()
      const { gems, loader, other } = await testMods(fixture)
      const shiny = await importPack(fixture, 'Shiny', { [DIAMOND_TEXTURE]: RED })
      const mods = [modRef(gems), modRef(loader)]
      const environment = await environmentOf(fixture, [packRef(shiny)], mods)
      await addCollection(fixture, 'modded', [packRef(shiny)], mods)
      await addCollection(fixture, 'packed', [packRef(shiny)])
      await previewAndIntegrate(fixture, 'modded', gameAccess(fixture, { environment, entries: MOD_ENTRIES }))
      const moddedDir = await collectionDir(fixture, 'modded')
      const packedDir = await collectionDir(fixture, 'packed')
      const before = { modded: await filesOf(moddedDir), packed: await filesOf(packedDir) }
      const sessions = await readdir(fixture.sessionsDir)

      const wrong: [string, ResolvedEnvironment | null][] = [
        ['none', null],
        ['packs only', await environmentOf(fixture, [packRef(shiny)])],
        ['one mod less', await environmentOf(fixture, [packRef(shiny)], [modRef(gems)])],
        ['one mod more', await environmentOf(fixture, [packRef(shiny)], [...mods, modRef(other)])],
        ['mods without the pack', await environmentOf(fixture, [], mods)],
      ]
      for (const [label, given] of wrong) {
        const game = gameAccess(fixture, { environment: given, entries: MOD_ENTRIES })
        const update = await refusal(previewCollection({ library: fixture.root, collection: 'modded', game }, ENV))
        expect(update.code, label).toBe('invalid-input')
        expect(update.message, label).toMatch(/environment/)
        expect(update.message, label).toMatch(/U6B Gems/)
        const again = await refusal(
          regenerateCollection({ library: fixture.root, collection: 'modded', game, scope: { keys: [STONE] } }, ENV),
        )
        expect(again.code, label).toBe('invalid-input')
        expect(game.fake.processes, label).toHaveLength(0)
      }
      // A packs-only collection refuses a game prepared with mods besides its packs.
      const game = gameAccess(fixture, { environment, entries: MOD_ENTRIES })
      const packed = await refusal(previewCollection({ library: fixture.root, collection: 'packed', game }, ENV))
      expect(packed.code).toBe('invalid-input')
      expect(packed.message).toMatch(/no mod/)
      expect(packed.message).toMatch(/U6B Gems/)
      expect(game.fake.processes).toHaveLength(0)

      expect({ modded: await filesOf(moddedDir), packed: await filesOf(packedDir) }).toEqual(before)
      expect(await readdir(fixture.sessionsDir)).toEqual(sessions)

      // The mods are a set: resolved from another order, the environment is the same.
      const reordered = await environmentOf(fixture, [packRef(shiny)], [modRef(loader), modRef(gems)])
      const accepted = await previewCollection(
        {
          library: fixture.root,
          collection: 'modded',
          game: gameAccess(fixture, { environment: reordered, entries: MOD_ENTRIES }),
        },
        ENV,
      )
      expect(accepted.mode).toBe('update')
    },
    TIMEOUT,
  )
})
