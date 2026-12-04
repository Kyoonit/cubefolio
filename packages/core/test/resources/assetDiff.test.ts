// What changed in the assets between two versions (wave U4, D-159): what can change an image, the
// class, the counts by group, and the signals that a capture agent may need work. Small jars and
// indexes drawn in a temporary folder; every result is checked against the contract.
import { VersionsDiffSchema } from '@mas/contracts'
import { writeFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { compareAssetInventories, readAssetInventory, visualPlaceOf } from '../../src/resources/assetDiff.ts'
import { BASE_JAR, itemDefinition, tempDir, writeVersion, type SyntheticVersion } from './assetFixture.ts'

const AT = '2026-12-04T10:00:00.000Z'

async function inventory(version: string, content: SyntheticVersion, javaMajor = 25) {
  const files = await writeVersion(await tempDir(), version, content)
  return readAssetInventory({ version, javaMajor, ...files })
}

async function compare(older: SyntheticVersion, newer: SyntheticVersion, javaNewer = 25) {
  const diff = compareAssetInventories(await inventory('a', older), await inventory('b', newer, javaNewer), AT)
  return VersionsDiffSchema.parse(diff)
}

const withJar = (extra: Record<string, unknown>): SyntheticVersion => ({ jar: { ...BASE_JAR, ...extra } })

describe('what can change an image', () => {
  it('is any file in a folder of a namespace, apart from languages, sounds, texts, fonts, icons and the interface', () => {
    const visual = {
      'assets/minecraft/textures/block/stone.png': 'textures',
      'assets/minecraft/textures/block/fire_0.png.mcmeta': 'textures',
      'assets/minecraft/models/item/x.json': 'models',
      'assets/minecraft/blockstates/stone.json': 'blockstates',
      'assets/minecraft/items/stone.json': 'items',
      'assets/minecraft/shaders/core/entity.vsh': 'shaders',
      'assets/minecraft/post_effect/blur.json': 'shaders',
      'assets/minecraft/atlases/blocks.json': 'atlases',
      'assets/minecraft/equipment/iron.json': 'equipment',
      'assets/minecraft/particles/flame.json': 'particles',
      'assets/minecraft/waypoint_style/default.json': 'other',
      'assets/othermod/textures/a.png': 'textures',
      'assets/minecraft/textures/guide/a.png': 'textures',
      'assets/minecraft/textures/entity/gui.png': 'textures',
    }
    for (const [file, group] of Object.entries(visual)) expect(visualPlaceOf(file)?.group, file).toBe(group)
    expect(visualPlaceOf('index/minecraft/textures/block/a.png')?.folder).toBe('minecraft/textures')

    const notVisual = [
      'assets/.mcassetsroot',
      'assets/minecraft/gpu_warnlist.json',
      'assets/minecraft/regional_compliancies.json',
      'assets/minecraft/lang/en_us.json',
      'assets/minecraft/texts/splashes.txt',
      'assets/minecraft/font/default.json',
      'assets/minecraft/icons/icon_16x16.png',
      'assets/minecraft/sounds/ambient/a.ogg',
      'index/pack.mcmeta',
      'index/minecraft/sounds.json',
      'index/minecraft/sounds/mob/cow/say1.ogg',
      'index/minecraft/lang/fr_fr.json',
      'index/minecraft/font/unifont.zip',
      'index/minecraft/resourcepacks/programmer_art.zip',
      'index/icons/icon_16x16.png',
      'index/icons/snapshot/icon_16x16.png',
      'index/realms/textures/gui/images/1.png',
      // The interface's textures: no element the studio renders draws them (D-159).
      'assets/minecraft/textures/gui/sprites/spectator/close.png',
      'assets/othermod/textures/gui/button.png',
      'index/minecraft/textures/gui/title/background/panorama_0.png',
    ]
    for (const file of notVisual) expect(visualPlaceOf(file), file).toBeNull()
  })
})

describe('the class of a comparison', () => {
  it('is unchanged when only files that change no image differ, which are counted apart', async () => {
    const diff = await compare(
      { jar: BASE_JAR, index: { 'minecraft/sounds.json': 'a', 'pack.mcmeta': 'a', 'realms/lang/en_us.json': 'a' } },
      {
        jar: {
          ...BASE_JAR,
          'assets/minecraft/lang/en_us.json': { changed: 'yes' },
          'assets/minecraft/texts/splashes.txt': 'Hello',
          'assets/minecraft/font/default.json': {},
          'assets/minecraft/gpu_warnlist.json': {},
          'assets/minecraft/textures/gui/sprites/spectator/close.png': 'new close',
        },
        index: {
          'minecraft/sounds.json': 'b',
          'minecraft/sounds/a.ogg': 'a',
          'minecraft/lang/fr_fr.json': 'a',
          'minecraft/resourcepacks/programmer_art.zip': 'a',
          'realms/textures/gui/x.png': 'a',
          'icons/icon_16x16.png': 'a',
          'icons/snapshot/icon_16x16.png': 'a',
          'minecraft/textures/gui/title/background/panorama_0.png': 'a',
        },
      },
    )
    expect(diff.summary).toMatchObject({
      version: 'b',
      against: 'a',
      comparedAt: AT,
      class: 'unchanged',
      visual: { added: 0, modified: 0, removed: 0 },
      groups: [],
      other: { added: 11, modified: 2, removed: 2 },
      adaptation: [],
    })
    expect(diff.files).toEqual([])
  })

  it('is unchanged for two identical versions', async () => {
    const diff = await compare({ jar: BASE_JAR }, { jar: BASE_JAR })
    expect(diff.summary.class).toBe('unchanged')
    expect(diff.summary.other).toEqual({ added: 0, modified: 0, removed: 0 })
  })

  it('is new when visual files are only added, in the jar or in the asset index', async () => {
    const diff = await compare(
      { jar: BASE_JAR, index: { 'minecraft/textures/block/a.png': 'a' } },
      {
        jar: { ...BASE_JAR, 'assets/minecraft/textures/block/tuff.png': 'tuff' },
        index: { 'minecraft/textures/block/a.png': 'a', 'minecraft/textures/block/b.png': 'b' },
      },
    )
    expect(diff.summary.class).toBe('new')
    expect(diff.summary.groups).toEqual([{ group: 'textures', added: 2, modified: 0, removed: 0 }])
    expect(diff.files).toEqual([
      { path: 'assets/minecraft/textures/block/tuff.png', change: 'added' },
      { path: 'index/minecraft/textures/block/b.png', change: 'added' },
    ])
  })

  it('is modified when a visual file changes or goes, with counts by group in their usual order', async () => {
    const older = withJar({ 'assets/minecraft/shaders/core/a.vsh': 'a', 'assets/minecraft/post_effect/b.json': {} })
    const newerJar: Record<string, unknown> = {
      ...older.jar,
      'assets/minecraft/textures/block/stone.png': 'another stone',
      'assets/minecraft/shaders/core/a.vsh': 'b',
      'assets/minecraft/models/block/tuff.json': {},
    }
    delete newerJar['assets/minecraft/post_effect/b.json']
    const diff = await compare(older, { jar: newerJar })
    expect(diff.summary).toMatchObject({ class: 'modified', visual: { added: 1, modified: 2, removed: 1 } })
    expect(diff.summary.groups).toEqual([
      { group: 'textures', added: 0, modified: 1, removed: 0 },
      { group: 'models', added: 1, modified: 0, removed: 0 },
      { group: 'shaders', added: 0, modified: 1, removed: 1 },
    ])
    expect(diff.summary.adaptation).toEqual([])
    expect(diff.files).toEqual([
      { path: 'assets/minecraft/models/block/tuff.json', change: 'added' },
      { path: 'assets/minecraft/post_effect/b.json', change: 'removed' },
      { path: 'assets/minecraft/shaders/core/a.vsh', change: 'modified' },
      { path: 'assets/minecraft/textures/block/stone.png', change: 'modified' },
    ])
  })

  it('is modified when only a removal happens', async () => {
    const older = withJar({ 'assets/minecraft/textures/block/old.png': 'old' })
    const diff = await compare(older, { jar: BASE_JAR })
    expect(diff.summary).toMatchObject({ class: 'modified', visual: { added: 0, modified: 0, removed: 1 } })
  })
})

describe('the signals that the agent may need work', () => {
  it('names the item model types, properties, renderers and tints the older version did not use', async () => {
    const diff = await compare(
      { jar: BASE_JAR },
      withJar({
        'assets/minecraft/items/chest.json': itemDefinition({
          type: 'select',
          property: 'minecraft:local_time',
          // `when` is a value, not a model: its types are not the model's.
          cases: [
            {
              when: { type: 'minecraft:not_a_model' },
              model: { type: 'minecraft:special', model: { type: 'minecraft:chest' }, base: 'minecraft:item/chest' },
            },
          ],
          fallback: {
            type: 'minecraft:condition',
            property: 'broken',
            on_true: { type: 'minecraft:composite', models: [{ type: 'minecraft:empty' }] },
            on_false: {
              type: 'minecraft:range_dispatch',
              property: 'minecraft:time',
              entries: [
                { threshold: 0, model: { type: 'minecraft:model', model: 'x', tints: [{ type: 'minecraft:dye' }] } },
              ],
            },
          },
        }),
        'assets/minecraft/items/broken.json': '{ not json',
        'assets/minecraft/items/odd.json': itemDefinition({ type: 'minecraft:composite', models: [{ no: 'type' }] }),
      }),
    )
    expect(diff.summary.class).toBe('adaptation')
    expect(diff.summary.adaptation).toEqual([
      {
        reason: 'item-types',
        values: [
          'model:minecraft:composite',
          'model:minecraft:condition',
          'model:minecraft:empty',
          'model:minecraft:range_dispatch',
          'model:minecraft:select',
          'model:minecraft:special',
          'property:minecraft:broken',
          'property:minecraft:local_time',
          'property:minecraft:time',
          'special:minecraft:chest',
          'tint:minecraft:dye',
          'unreadable:assets/minecraft/items/broken.json',
          'unreadable:assets/minecraft/items/odd.json',
        ],
      },
    ])
  })

  it('says nothing of an item definition that uses only known types', async () => {
    const diff = await compare(
      { jar: BASE_JAR },
      withJar({ 'assets/minecraft/items/tuff.json': itemDefinition({ type: 'model', model: 'minecraft:block/tuff' }) }),
    )
    expect(diff.summary).toMatchObject({ class: 'new', adaptation: [] })
  })

  it('names a new kind of visual folder and another Java version, in the order of the contract', async () => {
    const diff = await compare({ jar: BASE_JAR }, withJar({ 'assets/minecraft/waypoint_style/default.json': {} }), 26)
    expect(diff.summary.class).toBe('adaptation')
    expect(diff.summary.groups).toEqual([{ group: 'other', added: 1, modified: 0, removed: 0 }])
    expect(diff.summary.adaptation).toEqual([
      { reason: 'asset-folder', values: ['minecraft/waypoint_style'] },
      { reason: 'java', values: ['25 → 26'] },
    ])
  })

  it('ignores a new folder that changes no image', async () => {
    const diff = await compare({ jar: BASE_JAR }, withJar({ 'assets/minecraft/texts/credits.json': {} }))
    expect(diff.summary).toMatchObject({ class: 'unchanged', adaptation: [] })
  })
})

describe('an inventory', () => {
  it('refuses a jar without assets/ instead of reading it as empty', async () => {
    await expect(inventory('1.5.2', { jar: { 'terrain.png': 'old' } })).rejects.toThrow(/no asset that can change/)
  })

  it('refuses a jar whose assets change no image', async () => {
    const jar = { 'assets/.mcassetsroot': '', 'assets/minecraft/lang/en_us.json': {} }
    await expect(inventory('odd', { jar })).rejects.toThrow(/no asset that can change/)
  })

  it('refuses an asset index that is not one', async () => {
    const folder = await tempDir()
    const files = await writeVersion(folder, 'a')
    await writeFile(files.assetIndexPath, '{"objects":{"a":{"hash":"not a sha1"}}}')
    await expect(readAssetInventory({ version: 'a', javaMajor: 25, ...files })).rejects.toThrow(/asset index/)
  })

  it('stops when it is cancelled', async () => {
    const files = await writeVersion(await tempDir(), 'a')
    await expect(
      readAssetInventory({ version: 'a', javaMajor: 25, ...files, signal: AbortSignal.abort() }),
    ).rejects.toThrow(/abort/i)
  })

  it('cannot be compared with itself', async () => {
    const one = await inventory('a', { jar: BASE_JAR })
    expect(() => compareAssetInventories(one, one, AT)).toThrow(/itself/)
  })
})
