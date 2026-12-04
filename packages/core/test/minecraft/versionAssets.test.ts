// The files a comparison of assets fetches (wave U4, D-159), through the real downloader over a fetch
// served from memory: no network. Only what is missing is downloaded, each file is checked, and the
// asset index is kept by its SHA-1 apart from the store.
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { createDownloader } from '../../src/minecraft/download.ts'
import { fetchVersionAssets, type VersionAssetsDeps } from '../../src/minecraft/versionAssets.ts'

const sha1 = (text: string) => createHash('sha1').update(text, 'utf8').digest('hex')
const urlOf = (text: string) => `https://piston-meta.mojang.com/v1/packages/${sha1(text)}/file`
const source = (text: string) => ({ url: urlOf(text), sha1: sha1(text), size: Buffer.byteLength(text) })

const JAR = 'not really a jar: never opened here'
const INDEX = '{"objects":{}}'
const VERSION_FILE = JSON.stringify({
  javaVersion: { component: 'java-runtime-epsilon', majorVersion: 25 },
  downloads: { client: source(JAR) },
  assetIndex: { id: '36', ...source(INDEX) },
})

async function setUp(versionFile = VERSION_FILE) {
  const data = await mkdtemp(path.join(tmpdir(), 'cubefolio-version-assets-test-'))
  const served = new Map([JAR, INDEX, versionFile].map((text) => [urlOf(text), text]))
  const asked: string[] = []
  const downloader = createDownloader({
    fetch: (input) => {
      const url = input instanceof Request ? input.url : String(input)
      asked.push(url)
      const body = served.get(url)
      return Promise.resolve(new Response(body ?? '', { status: body === undefined ? 404 : 200 }))
    },
  })
  const deps: VersionAssetsDeps = {
    storeDir: path.join(data, 'minecraft'),
    catalogDir: path.join(data, 'catalog'),
    downloader,
    resolveVersion: (id) =>
      Promise.resolve({
        id,
        type: 'snapshot',
        url: urlOf(versionFile),
        sha1: sha1(versionFile),
        releaseTime: '2026-10-06T10:00:00+00:00',
      }),
  }
  return { data, deps, asked }
}

describe('the files of a version to compare', () => {
  it('downloads only what is missing and says where each file is', async () => {
    const { data, deps, asked } = await setUp()
    const first = await fetchVersionAssets(deps, '26.4-snapshot-1')
    expect(first).toEqual({
      version: '26.4-snapshot-1',
      versionSha1: sha1(VERSION_FILE),
      jarPath: path.join(data, 'minecraft', 'versions', '26.4-snapshot-1', '26.4-snapshot-1.jar'),
      assetIndexPath: path.join(data, 'catalog', 'asset-indexes', `${sha1(INDEX)}.json`),
      javaMajor: 25,
      downloadedFiles: 3,
      downloadedBytes: Buffer.byteLength(JAR) + Buffer.byteLength(INDEX) + Buffer.byteLength(VERSION_FILE),
    })
    expect(await readFile(first.assetIndexPath, 'utf8')).toBe(INDEX)

    const again = await fetchVersionAssets(deps, '26.4-snapshot-1')
    expect(again).toMatchObject({ downloadedFiles: 0, downloadedBytes: 0 })
    expect(asked).toHaveLength(3)
  })

  it('replaces a damaged file with a verified one', async () => {
    const { deps, asked } = await setUp()
    const first = await fetchVersionAssets(deps, '26.4-snapshot-1')
    await writeFile(first.jarPath, 'damaged')
    const again = await fetchVersionAssets(deps, '26.4-snapshot-1')
    expect(again).toMatchObject({ downloadedFiles: 1, downloadedBytes: Buffer.byteLength(JAR) })
    expect(await readFile(again.jarPath, 'utf8')).toBe(JAR)
    expect(asked).toHaveLength(4)
  })

  it('refuses an id the store cannot hold before any request', async () => {
    const { deps, asked } = await setUp()
    await expect(fetchVersionAssets(deps, '1.14 Pre-Release 1')).rejects.toThrow(/unsafe version id/)
    expect(asked).toEqual([])
  })

  it('refuses a version file that names no asset index', async () => {
    const { deps } = await setUp(JSON.stringify({ downloads: { client: source(JAR) } }))
    await expect(fetchVersionAssets(deps, '26.4-snapshot-1')).rejects.toThrow(/names no client jar or asset index/)
  })

  it('stops before anything when it is cancelled', async () => {
    const { deps, asked } = await setUp()
    await expect(fetchVersionAssets(deps, '26.4-snapshot-1', { signal: AbortSignal.abort() })).rejects.toThrow()
    expect(asked).toEqual([])
  })
})
