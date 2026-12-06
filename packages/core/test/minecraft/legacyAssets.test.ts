// Wave U5B: the asset indexes of the versions before 1.7.3 do not lay their objects out by hash only.
// `virtual: true` (index `legacy`: 1.6.x, 1.7.2) wants them by name under <store>/assets/virtual/<id>/,
// where the game's --assetsDir points; `map_to_resources: true` (index `pre-1.6`) wants them under the
// game folder's resources/, which the game reads itself. A launch lays them out as Mojang's launcher
// does: copies checked by SHA-1, again only when missing or different, every name joined safely, inside
// the store or the instance only (I-3). An index without either flag (1.7.3 and later) writes nothing.
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { layOutLegacyAssets } from '../../src/minecraft/legacyAssets.ts'

const sha1 = (text: string) => createHash('sha1').update(text, 'utf8').digest('hex')

interface Store {
  readonly storeDir: string
  readonly gameDir: string
}

/** A store holding the objects of `objects` (name → content) and an index `id` with `flags`. */
async function storeWith(
  id: string,
  flags: Readonly<Record<string, boolean>>,
  objects: Readonly<Record<string, string>>,
  options: { readonly missing?: readonly string[]; readonly corrupt?: readonly string[] } = {},
): Promise<Store> {
  const root = await mkdtemp(path.join(tmpdir(), 'cubefolio-legacy-assets-test-'))
  const storeDir = path.join(root, 'minecraft')
  const gameDir = path.join(root, 'instances', '1.5.2__legacy-1.3-1.5', 'game')
  await mkdir(path.join(storeDir, 'assets', 'indexes'), { recursive: true })
  await mkdir(gameDir, { recursive: true })
  const index: Record<string, { hash: string; size: number }> = {}
  for (const [name, content] of Object.entries(objects)) {
    const hash = sha1(content)
    index[name] = { hash, size: content.length }
    if (options.missing?.includes(name)) continue
    const folder = path.join(storeDir, 'assets', 'objects', hash.slice(0, 2))
    await mkdir(folder, { recursive: true })
    await writeFile(path.join(folder, hash), options.corrupt?.includes(name) ? `${content}!` : content)
  }
  await writeFile(path.join(storeDir, 'assets', 'indexes', `${id}.json`), JSON.stringify({ ...flags, objects: index }))
  return { storeDir, gameDir }
}

const OBJECTS = {
  'sound3/random/bow.ogg': 'bow',
  'newsound/random/wood click.ogg': 'click',
  'music/calm1.ogg': 'calm',
  READ_ME_I_AM_VERY_IMPORTANT: 'read me',
}

async function filesUnder(folder: string): Promise<string[]> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true })
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
    .sort()
}

describe('layOutLegacyAssets', () => {
  it('copies the objects of a pre-1.6 index under the game folder resources/, by name', async () => {
    const store = await storeWith('pre-1.6', { map_to_resources: true }, OBJECTS)
    const report = await layOutLegacyAssets({ ...store, assetIndexId: 'pre-1.6' })
    const resources = path.join(store.gameDir, 'resources')
    expect(report).toEqual({ layouts: [{ kind: 'resources', root: resources }], files: 4, copied: 4, kept: 0 })
    expect(await filesUnder(resources)).toEqual(Object.keys(OBJECTS).sort())
    expect(await readFile(path.join(resources, 'newsound', 'random', 'wood click.ogg'), 'utf8')).toBe('click')
    // Nothing else is written in the store.
    expect(await readdir(path.join(store.storeDir, 'assets'))).toEqual(['indexes', 'objects'])
  })

  it('copies the objects of a virtual index under <store>/assets/virtual/<id>/, nothing in the game folder', async () => {
    const store = await storeWith('legacy', { virtual: true }, OBJECTS)
    const report = await layOutLegacyAssets({ ...store, assetIndexId: 'legacy' })
    const virtual = path.join(store.storeDir, 'assets', 'virtual', 'legacy')
    expect(report).toEqual({ layouts: [{ kind: 'virtual', root: virtual }], files: 4, copied: 4, kept: 0 })
    expect(await filesUnder(virtual)).toEqual(Object.keys(OBJECTS).sort())
    expect(await readdir(store.gameDir)).toEqual([])
  })

  it('does it again without writing anything when every copy is there and right', async () => {
    const store = await storeWith('pre-1.6', { map_to_resources: true }, OBJECTS)
    await layOutLegacyAssets({ ...store, assetIndexId: 'pre-1.6' })
    const file = path.join(store.gameDir, 'resources', 'music', 'calm1.ogg')
    const before = await stat(file)
    const again = await layOutLegacyAssets({ ...store, assetIndexId: 'pre-1.6' })
    expect(again).toMatchObject({ files: 4, copied: 0, kept: 4 })
    expect((await stat(file)).mtimeMs).toBe(before.mtimeMs)
  })

  it('replaces a copy whose content is not the object any more', async () => {
    const store = await storeWith('pre-1.6', { map_to_resources: true }, OBJECTS)
    await layOutLegacyAssets({ ...store, assetIndexId: 'pre-1.6' })
    const file = path.join(store.gameDir, 'resources', 'music', 'calm1.ogg')
    await writeFile(file, 'loud') // same size, other bytes
    const again = await layOutLegacyAssets({ ...store, assetIndexId: 'pre-1.6' })
    expect(again).toMatchObject({ copied: 1, kept: 3 })
    expect(await readFile(file, 'utf8')).toBe('calm')
  })

  it('writes nothing for an index without either flag (1.7.3 and later)', async () => {
    const store = await storeWith('26', {}, { 'minecraft/sounds/a.ogg': 'a' })
    const report = await layOutLegacyAssets({ ...store, assetIndexId: '26' })
    expect(report).toEqual({ layouts: [], files: 0, copied: 0, kept: 0 })
    expect(await readdir(path.join(store.storeDir, 'assets'))).toEqual(['indexes', 'objects'])
    expect(await readdir(store.gameDir)).toEqual([])
  })

  it('writes nothing and says so when the index is not in the store', async () => {
    const store = await storeWith('pre-1.6', { map_to_resources: true }, OBJECTS)
    const warnings: string[] = []
    const report = await layOutLegacyAssets({ ...store, assetIndexId: 'legacy', onWarning: (m) => warnings.push(m) })
    expect(report).toEqual({ layouts: [], files: 0, copied: 0, kept: 0 })
    expect(warnings).toEqual([expect.stringMatching(/asset index legacy is not in the store/)])
  })

  it('refuses an object missing from the store or different from its SHA-1', async () => {
    const missing = await storeWith('pre-1.6', { map_to_resources: true }, OBJECTS, { missing: ['music/calm1.ogg'] })
    await expect(layOutLegacyAssets({ ...missing, assetIndexId: 'pre-1.6' })).rejects.toThrow(
      /music\/calm1\.ogg.*not in the store/,
    )
    const corrupt = await storeWith('pre-1.6', { map_to_resources: true }, OBJECTS, { corrupt: ['music/calm1.ogg'] })
    await expect(layOutLegacyAssets({ ...corrupt, assetIndexId: 'pre-1.6' })).rejects.toThrow(
      /music\/calm1\.ogg.*SHA-1/,
    )
  })

  it('refuses the whole index, before writing anything, when a name would leave its folder', async () => {
    for (const unsafe of ['../outside.ogg', 'sound3/../../x.ogg', 'C:/x.ogg', 'sound3/aux.ogg', 'a:b.ogg']) {
      const store = await storeWith('pre-1.6', { map_to_resources: true }, { ...OBJECTS, [unsafe]: 'x' })
      await expect(layOutLegacyAssets({ ...store, assetIndexId: 'pre-1.6' }), unsafe).rejects.toThrow()
      expect(await readdir(store.gameDir), unsafe).toEqual([])
    }
  })

  // Every launch reads its index (1.8 and later included): a damaged one is named in the error.
  it('names the index file when it is not JSON', async () => {
    const store = await storeWith('26', {}, { 'minecraft/sounds/a.ogg': 'a' })
    await writeFile(path.join(store.storeDir, 'assets', 'indexes', '26.json'), '{"objects": {')
    await expect(layOutLegacyAssets({ ...store, assetIndexId: '26' })).rejects.toThrow(
      /asset index 26 .*26\.json.* is not JSON/,
    )
  })

  it('refuses an index id that is not a plain name', async () => {
    const store = await storeWith('pre-1.6', { map_to_resources: true }, OBJECTS)
    await expect(layOutLegacyAssets({ ...store, assetIndexId: '../pre-1.6' })).rejects.toThrow(/asset index id/)
  })
})
