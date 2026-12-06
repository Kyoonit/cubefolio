// `mas versions diff|scan` without the network (wave U4, D-159): versions drawn as small jars and
// indexes, fetched by a fake that counts its calls; the results kept in asset-changes.json, its lock,
// its copy aside, and when a kept result still holds.
import { AssetChangesFileSchema, VersionsDiffSchema, VersionsScanSchema } from '@mas/contracts'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { ASSET_DIFF_RULES } from '../../src/resources/assetDiff.ts'
import {
  currentAssetChange,
  diffVersions,
  readAssetChanges,
  saveAssetChange,
  scanVersions,
  type AssetChangeEntry,
  type ComparedVersionFiles,
  type VersionScanProgress,
} from '../../src/workflows/versionScan.ts'
import { BASE_JAR, sha1Of, tempDir, writeVersion, type SyntheticVersion } from '../resources/assetFixture.ts'

const NOW = new Date('2026-12-04T10:00:00.000Z')

/**
 * Five versions: b adds a texture, c changes nothing visual, d removes it, old has no image (neither
 * under assets/ nor at the root of its jar, where the versions before 1.6 keep theirs).
 */
const VERSIONS: Readonly<Record<string, SyntheticVersion>> = {
  a: { jar: BASE_JAR },
  b: { jar: { ...BASE_JAR, 'assets/minecraft/textures/block/tuff.png': 'tuff' } },
  c: { jar: { ...BASE_JAR, 'assets/minecraft/textures/block/tuff.png': 'tuff', 'assets/minecraft/lang/x.json': {} } },
  d: { jar: BASE_JAR },
  old: { jar: { 'a.class': 'code', 'lang/en_US.lang': 'old' } },
}

interface Fixture {
  readonly folder: string
  readonly cacheFile: string
  readonly fetched: string[]
  readonly fetch: (version: string, signal: AbortSignal | undefined) => Promise<ComparedVersionFiles>
}

async function fixture(options: { failing?: readonly string[]; onFetch?: (version: string) => void } = {}) {
  const folder = await tempDir()
  const fetched: string[] = []
  const result: Fixture = {
    folder,
    cacheFile: path.join(folder, 'catalog', 'asset-changes.json'),
    fetched,
    fetch: async (version, signal) => {
      signal?.throwIfAborted()
      fetched.push(version)
      options.onFetch?.(version)
      if (options.failing?.includes(version)) throw new Error(`no network for ${version}`)
      const content = VERSIONS[version]
      if (content === undefined) throw new Error(`unknown ${version}`)
      const files = await writeVersion(folder, version, content)
      return { versionSha1: sha1Of(version), ...files, javaMajor: 25, downloadedFiles: 2, downloadedBytes: 100 }
    },
  }
  return result
}

const entryOf = (version: string, against: string, overrides: Partial<AssetChangeEntry> = {}): AssetChangeEntry => ({
  summary: {
    version,
    against,
    comparedAt: NOW.toISOString(),
    class: 'unchanged',
    visual: { added: 0, modified: 0, removed: 0 },
    groups: [],
    other: { added: 0, modified: 0, removed: 0 },
    adaptation: [],
  },
  rules: ASSET_DIFF_RULES,
  versionSha1: sha1Of(version),
  againstSha1: sha1Of(against),
  ...overrides,
})

describe('a diff of two versions', () => {
  it('compares any two versions and keeps nothing', async () => {
    const env = await fixture()
    const diff = VersionsDiffSchema.parse(await diffVersions({ fetch: env.fetch, now: () => NOW }, 'a', 'b'))
    expect(diff.summary).toMatchObject({ version: 'b', against: 'a', class: 'new', comparedAt: NOW.toISOString() })
    // Wave U7 (D-236): a PNG file has its image facts; this one is not a real PNG.
    expect(diff.files).toMatchObject([
      {
        path: 'assets/minecraft/textures/block/tuff.png',
        change: 'added',
        image: { before: null, after: null, dimensions: null, transparency: null },
      },
    ])
    expect(diff.files[0]?.image?.problem).toMatch(/^b: Not a PNG file/)
    expect(env.fetched).toEqual(['a', 'b'])
    expect(await readdir(env.folder)).not.toContain('catalog')
  })

  it('refuses a version compared with itself before any download', async () => {
    const env = await fixture()
    await expect(diffVersions({ fetch: env.fetch, now: () => NOW }, 'a', 'a')).rejects.toThrow(/itself/)
    expect(env.fetched).toEqual([])
  })
})

describe('a scan', () => {
  it('compares each pair, reads each version once, keeps each result and says how far it is', async () => {
    const env = await fixture()
    const progress: VersionScanProgress[] = []
    const scan = VersionsScanSchema.parse(
      await scanVersions(
        { fetch: env.fetch, now: () => NOW, cacheFile: env.cacheFile, onProgress: (step) => progress.push(step) },
        [
          { version: 'b', against: 'a' },
          { version: 'c', against: 'b' },
          { version: 'd', against: 'c' },
        ],
        'test',
      ),
    )
    expect(scan.series).toBe('test')
    expect(scan.results.map((result) => [result.version, result.against, result.class])).toEqual([
      ['b', 'a', 'new'],
      ['c', 'b', 'unchanged'],
      ['d', 'c', 'modified'],
    ])
    expect(scan.failed).toEqual([])
    expect(env.fetched).toEqual(['a', 'b', 'c', 'd'])
    expect(scan).toMatchObject({ downloadedFiles: 8, downloadedBytes: 400 })

    expect(progress[0]).toEqual({ done: 0, total: 3, current: null })
    expect(progress).toContainEqual({ done: 0, total: 3, current: { version: 'a', step: 'fetching' } })
    expect(progress).toContainEqual({ done: 1, total: 3, current: { version: 'c', step: 'comparing' } })
    expect(progress.at(-1)).toEqual({ done: 3, total: 3, current: null })

    const kept = await readAssetChanges(env.cacheFile)
    expect(kept.map((entry) => entry.summary.version)).toEqual(['b', 'c', 'd'])
    expect(kept[0]).toMatchObject({ rules: ASSET_DIFF_RULES, versionSha1: sha1Of('b'), againstSha1: sha1Of('a') })
  })

  it('lists what failed and goes on; a version that could not be had is not fetched again', async () => {
    const env = await fixture({ failing: ['b'] })
    const scan = await scanVersions(
      { fetch: env.fetch, now: () => NOW, cacheFile: env.cacheFile },
      [
        { version: 'a', against: null },
        { version: 'b', against: 'a' },
        { version: 'c', against: 'b' },
        { version: 'old', against: 'a' },
        { version: 'd', against: 'a' },
      ],
      null,
    )
    expect(scan.results.map((result) => result.version)).toEqual(['d'])
    expect(scan.failed).toEqual([
      { version: 'a', message: 'no earlier release or snapshot to compare Minecraft a with' },
      { version: 'b', message: 'no network for b' },
      { version: 'c', message: 'Minecraft b, which c is compared with, could not be read: no network for b' },
      { version: 'old', message: scan.failed[3]?.message },
    ])
    expect(scan.failed[3]?.message).toMatch(/Minecraft old has no asset that can change an image/)
    expect(env.fetched.filter((version) => version === 'b')).toHaveLength(1)
    expect((await readAssetChanges(env.cacheFile)).map((entry) => entry.summary.version)).toEqual(['d'])
  })

  it('stops when cancelled, and keeps what was compared before', async () => {
    const controller = new AbortController()
    const env = await fixture({ onFetch: (version) => version === 'c' && controller.abort() })
    const run = scanVersions(
      { fetch: env.fetch, now: () => NOW, cacheFile: env.cacheFile, signal: controller.signal },
      [
        { version: 'b', against: 'a' },
        { version: 'c', against: 'b' },
        { version: 'd', against: 'c' },
      ],
      null,
    )
    await expect(run).rejects.toThrow(/abort/i)
    expect((await readAssetChanges(env.cacheFile)).map((entry) => entry.summary.version)).toEqual(['b'])
    expect(env.fetched).not.toContain('d')
  })

  it('lists a comparison that could not be kept as failed', async () => {
    const env = await fixture()
    await mkdir(env.cacheFile, { recursive: true }) // a folder where the file goes: unreadable
    const scan = await scanVersions(
      { fetch: env.fetch, now: () => NOW, cacheFile: env.cacheFile },
      [{ version: 'b', against: 'a' }],
      null,
    )
    expect(scan.results).toEqual([])
    expect(scan.failed.map((failure) => failure.version)).toEqual(['b'])
    expect(scan.failed[0]?.message).toMatch(/compared but the result could not be kept/)
  })
})

describe('the results kept', () => {
  it('are none when the file is absent', async () => {
    const folder = await tempDir()
    const warnings: string[] = []
    expect(await readAssetChanges(path.join(folder, 'asset-changes.json'), (w) => warnings.push(w))).toEqual([])
    expect(warnings).toEqual([])
  })

  it('are ignored with a warning when the file cannot be understood or read', async () => {
    const folder = await tempDir()
    const warnings: string[] = []
    const broken = path.join(folder, 'broken.json')
    await writeFile(broken, '{ not json')
    expect(await readAssetChanges(broken, (w) => warnings.push(w))).toEqual([])
    const invalid = path.join(folder, 'invalid.json')
    await writeFile(invalid, JSON.stringify({ format: 'mas.asset-changes', formatVersion: '9.9', entries: [] }))
    expect(await readAssetChanges(invalid, (w) => warnings.push(w))).toEqual([])
    const unreadable = path.join(folder, 'folder.json')
    await mkdir(unreadable)
    expect(await readAssetChanges(unreadable, (w) => warnings.push(w))).toEqual([])
    expect(warnings).toHaveLength(3)
    expect(warnings[0]).toMatch(/are ignored: it is not JSON/)
  })

  it('keep one entry per version, the newest comparison replacing the older', async () => {
    const cacheFile = path.join(await tempDir(), 'catalog', 'asset-changes.json')
    await saveAssetChange(cacheFile, entryOf('b', 'a'))
    await saveAssetChange(cacheFile, entryOf('c', 'b'))
    await saveAssetChange(cacheFile, entryOf('b', 'z'))
    const file = AssetChangesFileSchema.parse(JSON.parse(await readFile(cacheFile, 'utf8')))
    expect(file.entries.map((entry) => [entry.summary.version, entry.summary.against])).toEqual([
      ['c', 'b'],
      ['b', 'z'],
    ])
  })

  it('are written one at a time under the lock, none lost', async () => {
    const cacheFile = path.join(await tempDir(), 'asset-changes.json')
    const versions = ['b', 'c', 'd', 'e', 'f', 'g']
    await Promise.all(versions.map((version) => saveAssetChange(cacheFile, entryOf(version, 'a'))))
    const kept = await readAssetChanges(cacheFile)
    expect(kept.map((entry) => entry.summary.version).sort()).toEqual(versions)
    expect(await readdir(path.dirname(cacheFile))).toEqual(['asset-changes.json'])
  })

  it('replace a file that cannot be understood after copying it aside', async () => {
    const folder = await tempDir()
    const cacheFile = path.join(folder, 'asset-changes.json')
    await writeFile(cacheFile, '{ not json')
    const warnings: string[] = []
    await saveAssetChange(cacheFile, entryOf('b', 'a'), { now: () => NOW, onWarning: (w) => warnings.push(w) })
    const aside = path.join(folder, 'asset-changes.json.invalid-2026-12-04T10-00-00-000Z')
    expect(await readFile(aside, 'utf8')).toBe('{ not json')
    expect(warnings).toEqual([expect.stringContaining(`it is kept as ${aside}`)])
    expect((await readAssetChanges(cacheFile)).map((entry) => entry.summary.version)).toEqual(['b'])
  })

  it('never replace a file that cannot be read', async () => {
    const folder = await tempDir()
    const cacheFile = path.join(folder, 'asset-changes.json')
    await mkdir(cacheFile)
    await expect(saveAssetChange(cacheFile, entryOf('b', 'a'))).rejects.toThrow()
    expect(await readdir(cacheFile)).toEqual([])
  })
})

describe('a kept result', () => {
  const entries = [entryOf('b', 'a')]
  const b = { id: 'b', sha1: sha1Of('b') }
  const a = { id: 'a', sha1: sha1Of('a') }

  it('holds for the same version files, the same predecessor and the rules of today', () => {
    expect(currentAssetChange(entries, b, a)).toEqual(entries[0]?.summary)
    expect(currentAssetChange(entries, { id: 'b', sha1: sha1Of('b').toUpperCase() }, a)).not.toBeNull()
  })

  it('does not hold when anything it was made from changed', () => {
    expect(currentAssetChange(entries, { id: 'c', sha1: sha1Of('c') }, b)).toBeNull()
    expect(currentAssetChange(entries, { id: 'b', sha1: sha1Of('b again') }, a)).toBeNull()
    expect(currentAssetChange(entries, b, { id: 'a', sha1: sha1Of('a again') })).toBeNull()
    expect(currentAssetChange(entries, b, { id: 'z', sha1: sha1Of('z') })).toBeNull()
    expect(currentAssetChange(entries, b, null)).toBeNull()
    expect(currentAssetChange([entryOf('b', 'a', { rules: ASSET_DIFF_RULES + 1 })], b, a)).toBeNull()
  })
})
