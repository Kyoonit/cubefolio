// The packs of an environment read as layers (wave U6A, D-212, D-217), as the version's game reads
// them: overlays from format 16 (the last applicable folder wins, then the earlier ones, then the
// root), `filter.block` from format 9 (1.19) with Java's find() and the namespace and path matched by
// any pattern each, Java patterns read with the same meaning or refused by name.
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import type { ResourcePackRef } from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import { resolveEnvironment } from '../../src/environments/environment.ts'
import {
  javaPattern,
  openEnvironmentLayers,
  PACK_READ_BUDGET_BYTES,
  PackLayerError,
  PackPatternError,
  packReadError,
} from '../../src/environments/packLayers.ts'
import { createPackStore, PACK_IMPORT_LIMITS } from '../../src/environments/packStore.ts'
import { ArchiveError } from '../../src/platform/archive.ts'
import { type LayerSource, layerResources, type ResourceLayer } from '../../src/resources/layeredSource.ts'
import { clientJar, mcmeta, packZip, tempDir, writeIn } from './packFixtures.ts'

const BLOCK = 'assets/minecraft/textures/block'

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

const jar: ResourceLayer = {
  id: 'minecraft',
  source: memory({
    [`${BLOCK}/stone.png`]: 'jar stone',
    [`${BLOCK}/dirt.png`]: 'jar dirt',
    [`${BLOCK}/gravel.png`]: 'jar gravel',
    'assets/minecraft/textures/item/apple.png': 'jar apple',
    'assets/other/textures/block/dirt.png': 'other dirt',
    'assets/a/y.png': 'a y',
    'assets/a/z.png': 'a z',
    'assets/c/x.png': 'c x',
  }),
}

/** The layers of one pack of `files` for `version`, whose jar says `packVersion`. */
async function layersOf(files: Readonly<Record<string, string>>, version: string, packVersion: unknown) {
  const dir = await tempDir('layers')
  const packs = createPackStore({ dataDir: dir })
  const { pack } = await packs.import(await writeIn(dir, 'pack.zip', packZip(files)), 'zip')
  const ref: ResourcePackRef = { sha256: pack.sha256, name: pack.name, allowIncompatible: true }
  const environment = await resolveEnvironment(packs, [ref], version, await clientJar(dir, packVersion))
  if (environment === null) throw new Error('no environment')
  return { environment, opened: () => openEnvironmentLayers(environment) }
}

const text = async (bytes: Promise<Uint8Array>) => Buffer.from(await bytes).toString('utf8')

describe('overlays', () => {
  const files = {
    'pack.mcmeta': mcmeta(
      { pack_format: 18, supported_formats: [18, 64] },
      {
        overlays: {
          entries: [
            { directory: 'ov_a', formats: [18, 64] },
            { directory: 'ov_b', formats: [40, 64] },
          ],
        },
      },
    ),
    [`${BLOCK}/stone.png`]: 'root stone',
    [`${BLOCK}/dirt.png`]: 'root dirt',
    [`ov_a/${BLOCK}/stone.png`]: 'a stone',
    [`ov_a/${BLOCK}/sand.png`]: 'a sand',
    [`ov_b/${BLOCK}/stone.png`]: 'b stone',
    'data/minecraft/recipe/x.json': '{}',
  }

  it('apply the folders the version reads over the root, the last one first', async () => {
    const at1202 = await layersOf(files, '1.20.2', { resource: 18, data: 18 })
    const early = await at1202.opened()
    try {
      const layered = layerResources([...early.layers, jar])
      expect(await text(layered.read(`${BLOCK}/stone.png`))).toBe('a stone')
      expect(await text(layered.read(`${BLOCK}/sand.png`))).toBe('a sand')
      expect(await text(layered.read(`${BLOCK}/dirt.png`))).toBe('root dirt')
      expect(layered.winner(`${BLOCK}/gravel.png`)).toBe('minecraft')
      expect(early.layers[0]?.source.list('assets/')).toEqual([
        `${BLOCK}/dirt.png`,
        `${BLOCK}/sand.png`,
        `${BLOCK}/stone.png`,
      ])
    } finally {
      await early.close()
    }
    const at1214 = await layersOf(files, '1.21.4', { resource: 46, data: 61 })
    const late = await at1214.opened()
    try {
      const layer = late.layers[0] as ResourceLayer
      expect(await text(layer.source.read(`${BLOCK}/stone.png`))).toBe('b stone')
      expect(await layer.source.sha256(`${BLOCK}/stone.png`)).toBe(createHash('sha256').update('b stone').digest('hex'))
      expect(layer.id).toBe(at1214.environment.packs[0]?.sourceId)
      expect(layer.source.has(`ov_b/${BLOCK}/stone.png`)).toBe(false)
      await expect(layer.source.read('data/minecraft/recipe/x.json')).rejects.toMatchObject({ problem: 'not-found' })
    } finally {
      await late.close()
    }
  })

  it('are not read before format 16', async () => {
    const old = {
      ...files,
      'pack.mcmeta': mcmeta({ pack_format: 15 }, { overlays: { entries: [{ directory: 'ov_a', formats: 15 }] } }),
    }
    const opened = await (await layersOf(old, '1.20.1', { resource: 15, data: 15 })).opened()
    try {
      expect(await text((opened.layers[0] as ResourceLayer).source.read(`${BLOCK}/stone.png`))).toBe('root stone')
    } finally {
      await opened.close()
    }
  })
})

describe('the filter', () => {
  const filtered = (block: unknown[], packFormat: number) => ({
    'pack.mcmeta': mcmeta({ pack_format: packFormat }, { filter: { block } }),
    [`${BLOCK}/stone.png`]: 'pack stone',
  })

  it('hides the files found by its patterns in the layers below, from 1.19', async () => {
    const opened = await (
      await layersOf(filtered([{ namespace: 'minecraft', path: 'textures/block/' }], 9), '1.19', {
        resource: 9,
        data: 10,
      })
    ).opened()
    try {
      const layered = layerResources([...opened.layers, jar])
      expect(await text(layered.read(`${BLOCK}/stone.png`))).toBe('pack stone')
      expect(layered.has(`${BLOCK}/dirt.png`)).toBe(false)
      expect(layered.has('assets/minecraft/textures/item/apple.png')).toBe(true)
      expect(layered.has('assets/other/textures/block/dirt.png')).toBe(true)
      expect(layered.list(`${BLOCK}/`)).toEqual([`${BLOCK}/stone.png`])
    } finally {
      await opened.close()
    }
  })

  it('matches the namespace and the path each by any pattern, as the game does', async () => {
    const block = [
      { namespace: '^a$', path: '^x' },
      { namespace: '^b$', path: '^y' },
    ]
    const opened = await (await layersOf(filtered(block, 9), '1.19', { resource: 9, data: 10 })).opened()
    try {
      const layered = layerResources([...opened.layers, jar])
      // a:y is hidden: `a` is found by the first pattern, `y.png` by the second.
      expect(layered.has('assets/a/y.png')).toBe(false)
      expect(layered.has('assets/a/z.png')).toBe(true)
      expect(layered.has('assets/c/x.png')).toBe(true)
    } finally {
      await opened.close()
    }
  })

  it('is not read before 1.19', async () => {
    const opened = await (
      await layersOf(filtered([{ namespace: 'minecraft' }], 8), '1.18.2', { resource: 8, data: 9 })
    ).opened()
    try {
      expect(opened.layers[0]?.hides).toBeUndefined()
      expect(layerResources([...opened.layers, jar]).has(`${BLOCK}/dirt.png`)).toBe(true)
    } finally {
      await opened.close()
    }
  })

  it('refuses a pattern JavaScript cannot read the way Java does, naming the pack and the pattern', async () => {
    const { opened } = await layersOf(filtered([{ path: '(?x) block # comment' }], 9), '1.19', {
      resource: 9,
      data: 10,
    })
    const error = await opened().catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(PackLayerError)
    expect((error as Error).message).toContain('pack')
    expect((error as Error).message).toContain('(?x) block # comment')
  })

  // Kept at import on purpose (lot G): before 1.19 the game never reads the filter, so such a pack
  // renders there; from 1.19 the refusal comes when the layers are opened, naming the pattern.
  it('opens a pack whose pattern JavaScript cannot read on a version that does not read filters', async () => {
    const opened = await (
      await layersOf(filtered([{ namespace: 'minecraft', path: 'a++' }], 8), '1.18.2', { resource: 8, data: 9 })
    ).opened()
    try {
      expect(opened.layers[0]?.hides).toBeUndefined()
      expect(await text(layerResources([...opened.layers, jar]).read(`${BLOCK}/stone.png`))).toBe('pack stone')
    } finally {
      await opened.close()
    }
  })
})

describe('a pack damaged after its import', () => {
  const files = { 'pack.mcmeta': mcmeta({ pack_format: 46 }), [`${BLOCK}/stone.png`]: 'pack stone' }

  /** The environment of one kept pack, and the path of its kept ZIP. */
  async function kept() {
    const { environment, opened } = await layersOf(files, '1.21.4', { resource: 46, data: 61 })
    const pack = environment.packs[0]
    if (pack === undefined) throw new Error('no pack')
    return { pack, opened, zip: pack.zipPath }
  }

  function expectNamed(error: unknown, pack: { record: { name: string; sha256: string } }) {
    expect(error).toBeInstanceOf(PackLayerError)
    const layerError = error as PackLayerError
    expect(layerError.sha256).toBe(pack.record.sha256)
    expect(layerError.packName).toBe(pack.record.name)
    expect(layerError.message).toContain(pack.record.name)
    expect(layerError.message).toContain(pack.record.sha256)
    expect(layerError.message).toContain('import it again')
    expect(layerError.cause).toBeInstanceOf(ArchiveError)
  }

  it('names the pack when its ZIP cannot be opened any more', async () => {
    const { pack, opened, zip } = await kept()
    await writeFile(zip, 'not a zip any more')
    expectNamed(await opened().catch((caught: unknown) => caught), pack)
  })

  it('names the pack when a file of its ZIP cannot be read any more', async () => {
    const { pack, opened, zip } = await kept()
    const layers = await opened()
    try {
      // Same length, every byte changed: the entries the reader found point at nothing readable.
      await writeFile(zip, Buffer.alloc((await readFile(zip)).length, 0x5a))
      const layer = layers.layers[0] as ResourceLayer
      expectNamed(await layer.source.read(`${BLOCK}/stone.png`).catch((caught: unknown) => caught), pack)
      expectNamed(await layer.source.sha256(`${BLOCK}/stone.png`).catch((caught: unknown) => caught), pack)
      // A path the pack does not hold is still the caller's question, not a damaged pack.
      await expect(layer.source.read(`${BLOCK}/absent.png`)).rejects.toMatchObject({ problem: 'not-found' })
    } finally {
      await layers.close()
    }
  })

  it('does not call a pack damaged when only the reading budget of a render ran out', async () => {
    // Independent review of wave U6A (F3): the budget of a reader is not a fault of the kept copy, and
    // importing the pack again would change nothing.
    const { pack } = await kept()
    const budget = packReadError(
      pack,
      new ArchiveError('archive-too-large', pack.zipPath, 'x.png', 'entry x.png would exceed the total limit'),
    )
    expect(budget).toBeInstanceOf(PackLayerError)
    expect(budget.sha256).toBe(pack.record.sha256)
    expect(budget.message).toContain(pack.record.name)
    expect(budget.message).not.toMatch(/damaged|import it again/)
    expect(budget.message).toMatch(/more than 8 GiB/)
    const broken = packReadError(pack, new ArchiveError('size-mismatch', pack.zipPath, 'x.png', 'bad entry'))
    expect(broken.message).toContain('import it again')
    // The budget of a render is twice what an import accepts: each file read once to parse it, once to hash it.
    expect(PACK_READ_BUDGET_BYTES).toBe(2 * PACK_IMPORT_LIMITS.maxTotalBytes)
  })
})

describe('Java patterns', () => {
  const finds = (pattern: string, input: string) => javaPattern(pattern).test(input)

  it('find, not a full match', () => {
    expect(finds('block/', 'textures/block/stone.png')).toBe(true)
    expect(finds('^block/', 'textures/block/stone.png')).toBe(false)
    expect(finds('stone\\.png$', 'textures/block/stone.png')).toBe(true)
  })

  it('read the forms Java has and JavaScript writes otherwise', () => {
    expect(finds('block\\-x', 'block-x')).toBe(true)
    expect(finds('a\\_b\\"c', 'a_b"c')).toBe(true)
    expect(finds('(?i)STONE', 'textures/block/stone.png')).toBe(true)
    expect(finds('\\Qa.b\\E', 'a.b')).toBe(true)
    expect(finds('\\Qa.b\\E', 'axb')).toBe(false)
    expect(finds('[]x]', ']')).toBe(true)
    expect(finds('[^]x]', ']')).toBe(false)
    expect(finds('\\0101', 'A')).toBe(true)
    expect(finds('\\x{41}', 'A')).toBe(true)
    expect(finds('\\Atextures', 'textures/x')).toBe(true)
    expect(finds('\\Atextures', 'x/textures')).toBe(false)
    expect(finds('png\\z', 'x.png')).toBe(true)
    expect(finds('[a-c-]+$', 'b-')).toBe(true)
  })

  it('refuse what Java reads differently, or what only Java knows', () => {
    for (const pattern of [
      '[a-z&&[^e]]',
      '[a-z&&def]',
      '[a[b]]',
      'a(?i)b',
      '(?x)a',
      'a*+',
      '(?>a)',
      '\\p{javaLowerCase}',
      '\\0',
      'a{1',
    ])
      expect(() => javaPattern(pattern), pattern).toThrow(PackPatternError)
  })
})
