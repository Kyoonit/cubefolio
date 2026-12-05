// The comparator of any two versions (wave U7, D-236): U4's diff plus the image facts of every PNG
// file, from tiny PNGs drawn here (client jars and asset objects), nothing from the game.
import { VersionsDiffSchema } from '@mas/contracts'
import { createHash } from 'node:crypto'
import { mkdir, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { encodePng, type RgbaImage } from '../../src/imaging/png.ts'
import { buildStoredZip } from '../../src/session/testing/index.ts'
import { diffVersions, type ComparedVersionFiles, type VersionDiffProgress } from '../../src/workflows/versionScan.ts'
import { sha1Of, tempDir } from '../resources/assetFixture.ts'

const NOW = new Date('2026-12-05T10:00:00.000Z')

function png(width: number, height: number, alphas: readonly number[]): Uint8Array {
  const data = new Uint8Array(width * height * 4)
  for (let i = 0; i < width * height; i++) data.set([90, 90, 90, alphas[i % alphas.length] as number], i * 4)
  const image: RgbaImage = { width, height, data }
  return encodePng(image)
}

const T = 'assets/minecraft/textures/'
const OPAQUE_16 = png(16, 16, [255])

interface Version {
  readonly jar: Readonly<Record<string, Uint8Array | string>>
  readonly index?: Readonly<Record<string, Uint8Array>>
}

const VERSIONS: Readonly<Record<string, Version>> = {
  old: {
    jar: {
      [`${T}block/stone.png`]: OPAQUE_16,
      [`${T}block/grown.png`]: OPAQUE_16,
      [`${T}block/glass.png`]: png(16, 16, [255, 0]),
      [`${T}block/gone.png`]: png(8, 8, [128]),
      [`${T}block/broken.png`]: OPAQUE_16,
      [`${T}block/same.png`]: OPAQUE_16,
      'assets/minecraft/models/block/stone.json': '{"parent":"a"}',
    },
    index: { 'minecraft/textures/misc/sky.png': png(4, 4, [255]) },
  },
  new: {
    jar: {
      [`${T}block/stone.png`]: png(16, 16, [255, 255, 255, 254]), // same size, now translucent
      [`${T}block/grown.png`]: png(32, 32, [255]), // larger, still opaque
      [`${T}block/glass.png`]: png(16, 16, [0, 255]), // other pixels, same kind and size
      [`${T}block/added.png`]: png(4, 2, [0]),
      [`${T}block/broken.png`]: 'not a png',
      [`${T}block/same.png`]: OPAQUE_16,
      'assets/minecraft/models/block/stone.json': '{"parent":"b"}',
    },
    index: { 'minecraft/textures/misc/sky.png': png(4, 4, [0, 255]) },
  },
}

async function fixture(options: { storeObjects?: boolean } = {}) {
  const folder = await tempDir()
  const objects = path.join(folder, 'objects')
  const objectPath = (hash: string) => path.join(objects, hash.slice(0, 2), hash)
  const fetch = async (version: string): Promise<ComparedVersionFiles> => {
    const content = VERSIONS[version]
    if (content === undefined) throw new Error(`unknown ${version}`)
    const jarPath = path.join(folder, `${version}.jar`)
    await writeFile(
      jarPath,
      buildStoredZip(
        new Map(Object.entries(content.jar).map(([name, value]) => [name, Buffer.from(value)] as [string, Buffer])),
      ),
    )
    const entries: Record<string, { hash: string; size: number }> = {}
    for (const [name, bytes] of Object.entries(content.index ?? {})) {
      const hash = createHash('sha1').update(bytes).digest('hex')
      entries[name] = { hash, size: bytes.length }
      if (options.storeObjects ?? true) {
        await mkdir(path.dirname(objectPath(hash)), { recursive: true })
        await writeFile(objectPath(hash), bytes)
      }
    }
    const assetIndexPath = path.join(folder, `${version}.index.json`)
    await writeFile(assetIndexPath, JSON.stringify({ objects: entries }))
    return {
      versionSha1: sha1Of(version),
      jarPath,
      assetIndexPath,
      javaMajor: 25,
      downloadedFiles: 0,
      downloadedBytes: 0,
    }
  }
  return { folder, fetch, objectPath }
}

const imageOf = (diff: { files: { path: string; image?: unknown }[] }, file: string) =>
  diff.files.find((item) => item.path === file)?.image

describe('the comparator', () => {
  it('gives the size and transparency of both sides of every PNG file that differs', async () => {
    const env = await fixture()
    const progress: VersionDiffProgress[] = []
    const diff = VersionsDiffSchema.parse(
      await diffVersions(
        {
          fetch: env.fetch,
          now: () => NOW,
          assetObjectPath: env.objectPath,
          onProgress: (step) => progress.push(step),
        },
        'old',
        'new',
      ),
    )
    // U4's diff is unchanged: the same files, same counts; same.png is not listed.
    expect(diff.files.map((file) => [file.path, file.change])).toEqual([
      ['assets/minecraft/models/block/stone.json', 'modified'],
      [`${T}block/added.png`, 'added'],
      [`${T}block/broken.png`, 'modified'],
      [`${T}block/glass.png`, 'modified'],
      [`${T}block/gone.png`, 'removed'],
      [`${T}block/grown.png`, 'modified'],
      [`${T}block/stone.png`, 'modified'],
      ['index/minecraft/textures/misc/sky.png', 'modified'],
    ])
    expect(diff.summary.visual).toEqual({ added: 1, modified: 6, removed: 1 })

    expect(imageOf(diff, `${T}block/stone.png`)).toEqual({
      before: { width: 16, height: 16, alpha: 'opaque' },
      after: { width: 16, height: 16, alpha: 'translucent' },
      dimensions: 'same',
      transparency: 'changed',
      problem: null,
    })
    expect(imageOf(diff, `${T}block/grown.png`)).toMatchObject({
      after: { width: 32, height: 32, alpha: 'opaque' },
      dimensions: 'changed',
      transparency: 'same',
    })
    expect(imageOf(diff, `${T}block/glass.png`)).toMatchObject({ dimensions: 'same', transparency: 'same' })
    expect(imageOf(diff, `${T}block/added.png`)).toEqual({
      before: null,
      after: { width: 4, height: 2, alpha: 'cutout' },
      dimensions: null,
      transparency: null,
      problem: null,
    })
    expect(imageOf(diff, `${T}block/gone.png`)).toEqual({
      before: { width: 8, height: 8, alpha: 'translucent' },
      after: null,
      dimensions: null,
      transparency: null,
      problem: null,
    })
    expect(imageOf(diff, 'index/minecraft/textures/misc/sky.png')).toMatchObject({
      before: { alpha: 'opaque' },
      after: { alpha: 'cutout' },
      transparency: 'changed',
    })
    // Only PNG files have image facts.
    expect(diff.files.find((file) => file.path.endsWith('.json'))).not.toHaveProperty('image')

    expect(progress).toContainEqual({ step: 'fetching', done: 0, total: 2 })
    expect(progress).toContainEqual({ step: 'comparing', done: 1, total: 2 })
    expect(progress).toContainEqual({ step: 'images', done: 0, total: 7 })
    expect(progress.at(-1)).toEqual({ step: 'images', done: 7, total: 7 })
    // Keeps nothing: only the files the fixture wrote.
    expect((await readdir(env.folder)).sort()).toEqual([
      'new.index.json',
      'new.jar',
      'objects',
      'old.index.json',
      'old.jar',
    ])
  })

  it('says why a side cannot be decoded, and compares nothing for it', async () => {
    const env = await fixture()
    const diff = await diffVersions({ fetch: env.fetch, now: () => NOW, assetObjectPath: env.objectPath }, 'old', 'new')
    const broken = imageOf(diff, `${T}block/broken.png`)
    expect(broken).toMatchObject({
      before: { width: 16, height: 16, alpha: 'opaque' },
      after: null,
      dimensions: null,
      transparency: null,
    })
    expect((broken as { problem: string }).problem).toMatch(/^new: Not a PNG file/)
  })

  it('says when an asset object is not in the store', async () => {
    const env = await fixture({ storeObjects: false })
    const diff = await diffVersions({ fetch: env.fetch, now: () => NOW, assetObjectPath: env.objectPath }, 'old', 'new')
    const sky = imageOf(diff, 'index/minecraft/textures/misc/sky.png') as { problem: string; before: unknown }
    expect(sky.before).toBeNull()
    expect(sky.problem).toMatch(/^old: its asset object [0-9a-f]{40} is not in the store.*; new: /)
  })

  it('stops when cancelled while reading images', async () => {
    const env = await fixture()
    const controller = new AbortController()
    const run = diffVersions(
      {
        fetch: env.fetch,
        now: () => NOW,
        assetObjectPath: env.objectPath,
        signal: controller.signal,
        onProgress: (step) => step.step === 'images' && step.done === 2 && controller.abort(),
      },
      'old',
      'new',
    )
    await expect(run).rejects.toThrow(/abort/i)
  })
})
