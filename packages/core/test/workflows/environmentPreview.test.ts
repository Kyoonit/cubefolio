// A preview and an integration read the collection's environment (wave U6A, D-211, D-216, D-217):
// without packs every file stays exactly what it was before the wave; with packs the resource graph
// and the fingerprints read the packs above the jar, the files go to format 1.1 and name the source of
// each image; a game prepared with another environment is refused before anything is written.
import { createHash } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import {
  ASSET_INDEX_PATH,
  type AssetIndex,
  DEFAULT_RENDER_SETTINGS,
  type Fingerprints,
  GAME_SOURCE_ID,
  metadataFilePath,
  packSourceId,
  parseAssetIndexJson,
  type ResourceGraph,
  ResourceGraphSchema,
  type ResourcePackRef,
} from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import { environmentSources } from '../../src/environments/environment.ts'
import type { ResolvedEnvironment } from '../../src/environments/types.ts'
import { canonicalJson, renderSettingsDigest } from '../../src/resources/fingerprinter.ts'
import { encodeTestPng, iconImage } from '../../src/session/testing/index.ts'
import { previewCollection, previewSettingsFingerprint } from '../../src/workflows/preview.ts'
import { regenerateCollection } from '../../src/workflows/regenerate.ts'
import { WorkflowError } from '../../src/workflows/types.ts'
import {
  addCollection,
  collectionDir,
  DIAMOND,
  DIAMOND_TEXTURE,
  ENV,
  environmentOf,
  filesOf,
  gameAccess,
  importPack,
  packRef,
  previewAndIntegrate,
  readJson,
  readText,
  setPacks,
  sha256Text,
  STONE,
  VERSION,
  type WorkflowFixture,
  workflowFixture,
  ZOMBIE,
} from './workflowFixture.ts'

const TIMEOUT = 60_000
const RED = encodeTestPng(iconImage(16, [250, 30, 30]))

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

const sourceOf = (index: AssetIndex, key: string) => index.assets.find((asset) => asset.key === key)?.source

/** The code and message of the WorkflowError a workflow throws. */
async function refusal(promise: Promise<unknown>): Promise<{ code: string; message: string }> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  )
  if (!(error instanceof WorkflowError)) throw new Error(`no WorkflowError: ${String(error)}`)
  return { code: error.code, message: error.message }
}

/** The shiny pack: a red diamond texture, and an animation file the jar does not have. */
async function shinyPack(fixture: WorkflowFixture) {
  return importPack(fixture, 'Shiny', { [DIAMOND_TEXTURE]: RED, [`${DIAMOND_TEXTURE}.mcmeta`]: '{"animation":{}}' })
}

describe('a collection without packs', () => {
  it(
    'writes its fingerprints, resource graph and index exactly as before the wave',
    async () => {
      const fixture = await workflowFixture()
      await addCollection(fixture, 'vanilla')
      await previewAndIntegrate(fixture, 'vanilla', gameAccess(fixture))
      const files = await written(fixture, 'vanilla')
      expect(files.graph.formatVersion).toBe('1.0')
      expect(files.index.formatVersion).toBe('1.0')
      for (const text of Object.values(files.text)) {
        expect(text).not.toMatch(/"(sources|providers|source)":/)
      }
      // The bytes the code before the wave wrote for this fixture (its formats were 1.0): any change
      // here would render the owner's collections again or change their public files.
      expect({
        fingerprints: sha256Text(files.text.fingerprints),
        graph: sha256Text(files.text.graph),
        index: sha256Text(files.text.index),
      }).toEqual({
        fingerprints: '868460f7ddfd431761a238149f4def5d80cad26a5a5fb2c544b2e132f8ed601a',
        graph: 'eb4e00440b148fc5d0fc9ed4cff86aafd4386bf551f4115fd015b9f212a640c1',
        index: '219af630da173d288ebab0b5d3c9892c137ac8223911b3305c80ea1fd9179f0f',
      })
    },
    TIMEOUT,
  )
})

describe('the settings fingerprint of a preview', () => {
  const kinds = ['inventory', 'entity'] as const
  const settings = DEFAULT_RENDER_SETTINGS
  const ref = (letter: string, allowIncompatible = false, name = 'Pack'): ResourcePackRef => ({
    sha256: letter.repeat(64),
    name,
    allowIncompatible,
  })

  it('is the formula of before the wave without packs', () => {
    const before = sha256Text(canonicalJson(kinds.map((render) => [render, renderSettingsDigest(render, settings)])))
    expect(previewSettingsFingerprint(kinds, settings, [])).toBe(before)
  })

  it('covers the ordered packs, not their names or acceptance', () => {
    const vanilla = previewSettingsFingerprint(kinds, settings, [])
    const ab = previewSettingsFingerprint(kinds, settings, [ref('a'), ref('b')])
    expect(ab).toMatch(/^[0-9a-f]{64}$/)
    expect(ab).not.toBe(vanilla)
    expect(previewSettingsFingerprint(kinds, settings, [ref('a', false, 'Renamed'), ref('b', false, 'Other')])).toBe(ab)
    expect(previewSettingsFingerprint(kinds, settings, [ref('b'), ref('a')])).not.toBe(ab)
    // Accepting a partial pack changes nothing the game draws (the instance follows the verdict).
    expect(previewSettingsFingerprint(kinds, settings, [ref('a', true), ref('b', true)])).toBe(ab)
    expect(previewSettingsFingerprint(kinds, settings, [ref('a')])).not.toBe(ab)
  })
})

describe('a collection with a pack', () => {
  it(
    'reads the pack above the jar: fingerprints, graph 1.1 with providers, index 1.1 with sources',
    async () => {
      const fixture = await workflowFixture()
      const shiny = await shinyPack(fixture)
      const refs = [packRef(shiny)]
      const environment = await environmentOf(fixture, refs)
      const pack = packSourceId(shiny.sha256)
      await addCollection(fixture, 'vanilla')
      await addCollection(fixture, 'packed', refs)
      await previewAndIntegrate(fixture, 'vanilla', gameAccess(fixture))
      await previewAndIntegrate(fixture, 'packed', gameAccess(fixture, { environment }))
      const vanilla = await written(fixture, 'vanilla')
      const packed = await written(fixture, 'packed')

      // Only the element whose file the pack replaces gets another fingerprint; every element is
      // rendered again anyway when the environment changes (settingsFingerprint).
      const print = (files: Written, key: string) => files.fingerprints.entries[key]?.fingerprint
      expect(print(packed, STONE)).toBe(print(vanilla, STONE))
      expect(print(packed, ZOMBIE)).toBe(print(vanilla, ZOMBIE))
      expect(print(packed, DIAMOND)).not.toBe(print(vanilla, DIAMOND))
      expect(packed.fingerprints.settingsFingerprint).not.toBe(vanilla.fingerprints.settingsFingerprint)
      expect(packed.fingerprints.formatVersion).toBe('1.0')

      const sources = environmentSources(environment)
      expect(packed.graph.formatVersion).toBe('1.1')
      expect(packed.graph.sources).toEqual(sources)
      expect(packed.graph.providers).toEqual({
        [DIAMOND_TEXTURE]: [pack, GAME_SOURCE_ID],
        [`${DIAMOND_TEXTURE}.mcmeta`]: [pack],
      })
      // The hash of the file that wins: the pack's.
      expect(packed.graph.resources[DIAMOND_TEXTURE]).toBe(createHash('sha256').update(RED).digest('hex'))
      expect(packed.graph.resources[DIAMOND_TEXTURE]).not.toBe(vanilla.graph.resources[DIAMOND_TEXTURE])
      expect(packed.graph.entries[DIAMOND]?.deps).toContain(`${DIAMOND_TEXTURE}.mcmeta`)
      expect(Object.keys(JSON.parse(packed.text.graph) as object)).toEqual([
        'format',
        'formatVersion',
        'minecraftVersion',
        'epoch',
        'resources',
        'entries',
        'sources',
        'providers',
      ])

      expect(packed.index.formatVersion).toBe('1.1')
      expect(packed.index.sources).toEqual(sources)
      expect(sourceOf(packed.index, DIAMOND)).toBe(pack)
      expect(sourceOf(packed.index, STONE)).toBe(GAME_SOURCE_ID)
      expect(sourceOf(packed.index, ZOMBIE)).toBeNull()
    },
    TIMEOUT,
  )

  it(
    'lists the pack even when it holds none of the files read',
    async () => {
      const fixture = await workflowFixture()
      const unused = await importPack(fixture, 'Unused', { 'assets/minecraft/textures/block/dirt.png': RED })
      const refs = [packRef(unused)]
      const environment = await environmentOf(fixture, refs)
      await addCollection(fixture, 'vanilla')
      await addCollection(fixture, 'packed', refs)
      await previewAndIntegrate(fixture, 'vanilla', gameAccess(fixture))
      await previewAndIntegrate(fixture, 'packed', gameAccess(fixture, { environment }))
      const vanilla = await written(fixture, 'vanilla')
      const packed = await written(fixture, 'packed')
      expect(packed.fingerprints.entries).toEqual(vanilla.fingerprints.entries)
      expect(packed.fingerprints.settingsFingerprint).not.toBe(vanilla.fingerprints.settingsFingerprint)
      expect(packed.graph.formatVersion).toBe('1.1')
      expect(packed.graph.providers).toEqual({})
      expect(packed.index.sources).toEqual(environmentSources(environment))
      expect(packed.index.assets.map((asset) => [asset.key, asset.source])).toEqual([
        [STONE, GAME_SOURCE_ID],
        [DIAMOND, GAME_SOURCE_ID],
        [ZOMBIE, null],
      ])
    },
    TIMEOUT,
  )
})

describe('an environment that changes', () => {
  it(
    'renders every element again; a kept image keeps the source it was drawn from until it is rendered',
    async () => {
      const fixture = await workflowFixture()
      const shiny = await shinyPack(fixture)
      const refs = [packRef(shiny)]
      const environment = await environmentOf(fixture, refs)
      const pack = packSourceId(shiny.sha256)
      await addCollection(fixture, 'changing')

      // 1. The game alone.
      await previewAndIntegrate(fixture, 'changing', gameAccess(fixture))
      expect((await written(fixture, 'changing')).index.formatVersion).toBe('1.0')

      // 2. The pack added; the stone fails: its image (drawn by the game alone) stays.
      await setPacks(fixture, 'changing', refs)
      const second = await previewAndIntegrate(
        fixture,
        'changing',
        gameAccess(fixture, { environment, failing: [STONE] }),
      )
      expect(second.preview.plan.entries.every((entry) => entry.toRender)).toBe(true)
      expect(second.preview.plan.entries.every((entry) => entry.reasons.includes('settings-changed'))).toBe(true)
      let files = await written(fixture, 'changing')
      expect(files.index.formatVersion).toBe('1.1')
      expect(files.index.sources).toEqual(environmentSources(environment))
      expect(sourceOf(files.index, STONE)).toBe(GAME_SOURCE_ID)
      expect(sourceOf(files.index, DIAMOND)).toBe(pack)
      expect(sourceOf(files.index, ZOMBIE)).toBeNull()

      // 3. The pack removed; the diamond fails: its image still comes from the pack, so the index
      // keeps 1.1 and lists that pack before the game, while the graph is the game's alone (1.0).
      await setPacks(fixture, 'changing', [])
      await previewAndIntegrate(fixture, 'changing', gameAccess(fixture, { failing: [DIAMOND] }))
      files = await written(fixture, 'changing')
      expect(files.graph.formatVersion).toBe('1.0')
      expect(files.text.graph).not.toMatch(/"(sources|providers)":/)
      expect(files.index.formatVersion).toBe('1.1')
      expect(files.index.sources).toEqual([
        environmentSources(environment)[0],
        { id: GAME_SOURCE_ID, kind: 'game', name: `Minecraft ${VERSION}`, sha256: null },
      ])
      expect(sourceOf(files.index, DIAMOND)).toBe(pack)
      expect(sourceOf(files.index, STONE)).toBe(GAME_SOURCE_ID)
      expect(sourceOf(files.index, ZOMBIE)).toBeNull()

      // 4. The diamond rendered by the game alone: nothing names the pack any more, back to 1.0.
      await previewAndIntegrate(fixture, 'changing', gameAccess(fixture))
      files = await written(fixture, 'changing')
      expect(files.index.formatVersion).toBe('1.0')
      expect(files.graph.formatVersion).toBe('1.0')
      for (const text of Object.values(files.text)) {
        expect(text).not.toMatch(/"(sources|providers|source)":/)
      }
    },
    TIMEOUT,
  )

  it(
    'renders again, at the next update, what a regeneration of a few elements left drawn with the old packs',
    async () => {
      // Independent review of wave U6A (F1, refuted here): after a change of packs, a regeneration of
      // one element takes on the new settings fingerprint, so the next update no longer says
      // `settings-changed`. What the old packs drew is still rendered again: an element whose files
      // a pack held gets another fingerprint, and one the graph names no file for is code-driven.
      const fixture = await workflowFixture()
      const shiny = await shinyPack(fixture)
      const other = await importPack(fixture, 'Other', { 'assets/minecraft/textures/block/stone.png': RED })
      await addCollection(fixture, 'switched', [packRef(shiny)])
      await previewAndIntegrate(
        fixture,
        'switched',
        gameAccess(fixture, { environment: await environmentOf(fixture, [packRef(shiny)]) }),
      )

      await setPacks(fixture, 'switched', [packRef(other)])
      const withOther = await environmentOf(fixture, [packRef(other)])
      const regenerated = await previewAndIntegrate(
        fixture,
        'switched',
        gameAccess(fixture, { environment: withOther }),
        [STONE],
      )
      expect(regenerated.preview.plan.entries.filter((entry) => entry.toRender).map((entry) => entry.key)).toEqual([
        STONE,
      ])

      const next = await previewCollection(
        { library: fixture.root, collection: 'switched', game: gameAccess(fixture, { environment: withOther }) },
        ENV,
      )
      const entry = (key: string) => {
        const found = next.plan.entries.find((item) => item.key === key)
        return { toRender: found?.toRender, reasons: found?.reasons ?? [] }
      }
      // Drawn by code: rendered and compared at every update, whatever its fingerprint.
      expect(entry(ZOMBIE).toRender).toBe(true)
      expect(entry(ZOMBIE).reasons).toContain('code-driven')
      // Its file came from the old pack (the red diamond): the jar's file now, another fingerprint.
      expect(entry(DIAMOND).toRender).toBe(true)
      expect(entry(DIAMOND).reasons).toContain('fingerprint-changed')
    },
    TIMEOUT,
  )

  it(
    'never resumes a first generation interrupted with other packs',
    async () => {
      const fixture = await workflowFixture()
      const shiny = await shinyPack(fixture)
      const other = await importPack(fixture, 'Other', { 'assets/minecraft/textures/block/stone.png': RED })
      const withShiny = await environmentOf(fixture, [packRef(shiny)])
      const sessionsOf = async (id: string) =>
        (await readdir(fixture.sessionsDir)).filter((name) => name.startsWith(`${id}-`))
      for (const id of ['same', 'changed']) {
        await addCollection(fixture, id, [packRef(shiny)])
        const stop = new AbortController()
        const game = gameAccess(fixture, { environment: withShiny, renderDelayMs: 50, onRender: () => stop.abort() })
        const stopped = await refusal(
          previewCollection({ library: fixture.root, collection: id, game }, { ...ENV, signal: stop.signal }),
        )
        expect(stopped.code, id).toBe('interrupted')
        expect(await sessionsOf(id), id).toHaveLength(1)
      }

      // The same packs: the interrupted session is continued.
      const same = await previewCollection(
        { library: fixture.root, collection: 'same', game: gameAccess(fixture, { environment: withShiny }) },
        ENV,
      )
      expect(same.resumed).toBe(true)
      expect(await sessionsOf('same')).toHaveLength(1)

      // Other packs since the interruption: a new session renders everything with them.
      await setPacks(fixture, 'changed', [packRef(other)])
      const withOther = await environmentOf(fixture, [packRef(other)])
      const changed = await previewCollection(
        { library: fixture.root, collection: 'changed', game: gameAccess(fixture, { environment: withOther }) },
        ENV,
      )
      expect(changed.resumed).toBe(false)
      expect(await sessionsOf('changed')).toHaveLength(2)
      expect(changed.counts.new).toBe(3)
    },
    TIMEOUT,
  )
})

describe('a game prepared with another environment', () => {
  it(
    'is refused before anything is launched or written',
    async () => {
      const fixture = await workflowFixture()
      const shiny = await shinyPack(fixture)
      const other = await importPack(fixture, 'Other', { 'assets/minecraft/textures/block/stone.png': RED })
      const refs = [packRef(shiny), packRef(other)]
      const environment = await environmentOf(fixture, refs)
      await addCollection(fixture, 'packed', refs)
      await addCollection(fixture, 'vanilla')
      await previewAndIntegrate(fixture, 'packed', gameAccess(fixture, { environment }))
      const packedDir = await collectionDir(fixture, 'packed')
      const vanillaDir = await collectionDir(fixture, 'vanilla')
      const before = { packed: await filesOf(packedDir), vanilla: await filesOf(vanillaDir) }
      const sessions = await readdir(fixture.sessionsDir)

      const wrong: [string, ResolvedEnvironment | null][] = [
        ['none', null],
        ['reversed', await environmentOf(fixture, [packRef(other), packRef(shiny)])],
        ['one pack', await environmentOf(fixture, [packRef(shiny)])],
        ['accepted', await environmentOf(fixture, [packRef(shiny, true), packRef(other)])],
        ['other version', { ...environment, version: '1.21.5' }],
      ]
      for (const [label, given] of wrong) {
        const game = gameAccess(fixture, { environment: given })
        const update = await refusal(previewCollection({ library: fixture.root, collection: 'packed', game }, ENV))
        expect(update.code, label).toBe('invalid-input')
        expect(update.message, label).toMatch(/environment/)
        const again = await refusal(
          regenerateCollection({ library: fixture.root, collection: 'packed', game, scope: { keys: [STONE] } }, ENV),
        )
        expect(again.code, label).toBe('invalid-input')
        expect(game.fake.processes, label).toHaveLength(0)
      }
      const game = gameAccess(fixture, { environment })
      const vanilla = await refusal(previewCollection({ library: fixture.root, collection: 'vanilla', game }, ENV))
      expect(vanilla.code).toBe('invalid-input')
      expect(vanilla.message).toMatch(/environment/)
      expect(game.fake.processes).toHaveLength(0)

      expect({ packed: await filesOf(packedDir), vanilla: await filesOf(vanillaDir) }).toEqual(before)
      expect(await readdir(fixture.sessionsDir)).toEqual(sessions)
      // The environment as prepared is accepted.
      const accepted = await previewCollection(
        { library: fixture.root, collection: 'packed', game: gameAccess(fixture, { environment }) },
        ENV,
      )
      expect(accepted.mode).toBe('update')
      expect(sourceOf((await written(fixture, 'packed')).index, DIAMOND)).toBe(packSourceId(shiny.sha256))
      expect(await readJson(packedDir, metadataFilePath('fingerprints'))).toBeDefined()
    },
    TIMEOUT,
  )
})
