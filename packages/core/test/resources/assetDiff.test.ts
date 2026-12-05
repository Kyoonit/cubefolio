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

  it('before 1.6, is any image at the root of the jar apart from languages, fonts, the title screen and the interface', () => {
    const visual = {
      'terrain.png': 'textures',
      'particles.png': 'textures',
      'gui/items.png': 'textures',
      'textures/blocks/stone.png': 'textures',
      'textures/blocks/lava_flow.txt': 'textures',
      'textures/items/compass.png': 'textures',
      'terrain/moon.png': 'textures',
      'mob/pig.png': 'textures',
      'mob/enderdragon/dragon.png': 'textures',
      'misc/glint.png': 'textures',
      'misc/grasscolor.png': 'textures',
      'item/chest.png': 'textures',
      'armor/cloth_1.png': 'textures',
      'art/kz.png': 'textures',
      'environment/clouds.png': 'textures',
      'newfolder/thing.png': 'other',
    }
    for (const [file, group] of Object.entries(visual)) expect(visualPlaceOf(file)?.group, file).toBe(group)
    expect(visualPlaceOf('terrain.png')?.folder).toBe('jar')
    expect(visualPlaceOf('mob/enderdragon/dragon.png')?.folder).toBe('jar/mob')
    expect(visualPlaceOf('textures/blocks/stone.png')?.folder).toBe('jar/textures')

    const notVisual = [
      'pack.png',
      'pack.txt',
      'font.txt',
      'lang/en_US.lang',
      'font/default.png',
      'title/mclogo.png',
      'title/bg/panorama0.png',
      'title/splashes.txt',
      'achievement/bg.png',
      'gui/gui.png',
      'gui/creative_inv/list_items.png',
    ]
    for (const file of notVisual) expect(visualPlaceOf(file), file).toBeNull()
  })

  it('is no sound, music or record of the asset indexes without namespaces (before 1.7.6)', () => {
    const notVisual = [
      'index/sound/mob/cow/say1.ogg',
      'index/sounds/mob/cow/say1.ogg',
      'index/sound3/random/bow.ogg',
      'index/newsound/mob/ghast/affectionate scream.ogg',
      'index/newmusic/hal1.ogg',
      'index/music/calm1.ogg',
      'index/music/game/creative/a.ogg',
      'index/records/11.ogg',
      'index/streaming/13.ogg',
      'index/streaming/old/13.mus',
      'index/lang/af_ZA.lang',
      'index/pe/humble.png',
      'index/READ_ME_I_AM_VERY_IMPORTANT',
      'index/sounds.json',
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

/** A client jar before 1.6: classes (one named after a Windows device), Java sources and resources at its root. */
const JAR_1_5: Readonly<Record<string, unknown>> = {
  'META-INF/MANIFEST.MF': 'Manifest-Version: 1.0',
  'aux.class': 'code',
  'net/minecraft/client/Minecraft.class': 'code',
  'isom/IsomPreview.java': 'source',
  'pack.png': 'icon',
  'textures/blocks/stone.png': 'stone',
  'textures/items/compass.png': 'compass',
  'mob/pig.png': 'pig',
  'lang/en_US.lang': 'tile.stone.name=Stone',
  'title/splashes.txt': 'Hello',
}

describe('the assets of a version before 1.6', () => {
  it('are the resources at the root of its jar, classes, sources and signatures left out', async () => {
    const read = await inventory('1.5.2', { jar: JAR_1_5, index: { 'sound3/random/bow.ogg': 'bow' } })
    expect([...read.files.keys()].sort()).toEqual([
      'index/sound3/random/bow.ogg',
      'lang/en_US.lang',
      'mob/pig.png',
      'pack.png',
      'textures/blocks/stone.png',
      'textures/items/compass.png',
      'title/splashes.txt',
    ])
    expect([...read.visualFolders].sort()).toEqual(['jar/mob', 'jar/textures'])
  })

  it('are compared like the others: a texture changed, a sound and a language apart', async () => {
    const diff = await compare(
      { jar: JAR_1_5, index: { 'sound3/random/bow.ogg': 'bow', 'newsound/mob/cow/say1.ogg': 'moo' } },
      {
        jar: { ...JAR_1_5, 'textures/blocks/stone.png': 'new stone', 'lang/en_US.lang': 'tile.stone.name=Rock' },
        index: { 'sound3/random/bow.ogg': 'bow2', 'newsound/mob/cow/say1.ogg': 'moo' },
      },
    )
    expect(diff.summary).toMatchObject({
      class: 'modified',
      visual: { added: 0, modified: 1, removed: 0 },
      groups: [{ group: 'textures', added: 0, modified: 1, removed: 0 }],
      other: { added: 0, modified: 2, removed: 0 },
      adaptation: [],
    })
    expect(diff.files).toEqual([{ path: 'textures/blocks/stone.png', change: 'modified' }])
  })

  it('name the new texture folders of 1.5 and of 1.6 as a need of adaptation', async () => {
    const jar14 = { 'aux.class': 'code', 'terrain.png': 'atlas', 'gui/items.png': 'items', 'mob/pig.png': 'pig' }
    const to15 = await compare({ jar: jar14 }, { jar: JAR_1_5 })
    expect(to15.summary.adaptation).toEqual([{ reason: 'asset-folder', values: ['jar/textures'] }])
    expect(to15.files).toContainEqual({ path: 'terrain.png', change: 'removed' })
    expect(to15.files).toContainEqual({ path: 'gui/items.png', change: 'removed' })

    const to16 = await compare({ jar: JAR_1_5 }, { jar: BASE_JAR })
    expect(to16.summary.class).toBe('adaptation')
    expect(to16.summary.adaptation).toContainEqual({
      reason: 'asset-folder',
      values: ['minecraft/items', 'minecraft/models', 'minecraft/textures'],
    })
  })

  it('see no change of the sounds of the asset indexes without namespaces', async () => {
    const diff = await compare(
      { jar: BASE_JAR, index: { 'sound/mob/cow/say1.ogg': 'moo', 'sounds/mob/cow/say1.ogg': 'moo' } },
      { jar: BASE_JAR, index: { 'sounds/mob/cow/say1.ogg': 'moo2', 'music/game/a.ogg': 'a' } },
    )
    expect(diff.summary).toMatchObject({
      class: 'unchanged',
      visual: { added: 0, modified: 0, removed: 0 },
      other: { added: 1, modified: 1, removed: 1 },
    })
  })
})

describe('an inventory', () => {
  it('refuses a jar with no image under assets/ or at its root instead of reading it as empty', async () => {
    const jar = { 'aux.class': 'code', 'lang/en_US.lang': 'x', 'pack.png': 'icon' }
    await expect(inventory('1.5.2', { jar })).rejects.toThrow(/no asset that can change/)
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
