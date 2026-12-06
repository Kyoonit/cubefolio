// A collection of several sizes (wave U3, D-153): collection.json is written 1.1 only when its
// profile has `sizes`, a collection of one size stays exactly 1.0, every rewrite keeps a consistent
// version, and the profile checks warn about derived sizes that leave the pixel grid.
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { COLLECTION_MANIFEST_FILE, type CollectionProfile, DEFAULT_COLLECTION_PROFILE } from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import {
  createCollection,
  duplicateCollection,
  openCollection,
  profileErrors,
  renameCollection,
  validateProfile,
} from '../../src/index.ts'
import { folderOf, tempLibrary } from './libraryFixture.ts'

function profileWith(size: number, sizes?: number[]): CollectionProfile {
  return {
    ...structuredClone(DEFAULT_COLLECTION_PROFILE),
    render: { ...DEFAULT_COLLECTION_PROFILE.render, size },
    ...(sizes === undefined ? {} : { sizes }),
  }
}

async function manifestText(root: string, id: string): Promise<string> {
  return readFile(path.join(await folderOf(root, id), COLLECTION_MANIFEST_FILE), 'utf8')
}

async function create(root: string, id: string, profile: CollectionProfile) {
  return createCollection(root, { id, name: id, kind: 'custom', minecraftVersion: '1.21.4', profile })
}

describe('collection.json of a collection of several sizes', () => {
  it('is written 1.0 without sizes, exactly as before', async () => {
    const root = await tempLibrary()
    const manifest = await create(root, 'one', profileWith(512))
    expect(manifest.formatVersion).toBe('1.0')
    const text = await manifestText(root, 'one')
    expect(JSON.parse(text)).toMatchObject({ formatVersion: '1.0' })
    expect(text).not.toContain('"sizes"')
  })

  it('is written 1.1 with the sizes, the largest being the render size', async () => {
    const root = await tempLibrary()
    const manifest = await create(root, 'several', profileWith(512, [32, 128, 512]))
    expect(manifest.formatVersion).toBe('1.1')
    const written = JSON.parse(await manifestText(root, 'several')) as {
      formatVersion: string
      profile: CollectionProfile
    }
    expect(written.formatVersion).toBe('1.1')
    expect(written.profile.sizes).toEqual([32, 128, 512])
  })

  it('is not a newer format: a 1.1 collection opens for writing and is renamed, still 1.1', async () => {
    const root = await tempLibrary()
    await create(root, 'several', profileWith(256, [64, 256]))
    const opened = await openCollection(root, 'several', { write: true })
    expect(opened.manifest.formatVersion).toBe('1.1')
    await opened.close()
    const renamed = await renameCollection(root, 'several', 'Several sizes')
    expect(renamed.manifest.formatVersion).toBe('1.1')
    expect(JSON.parse(await manifestText(root, 'several'))).toMatchObject({
      formatVersion: '1.1',
      profile: { sizes: [64, 256] },
    })
  })

  it('keeps the source version in a duplicate: 1.0 stays 1.0, 1.1 stays 1.1', async () => {
    const root = await tempLibrary()
    await create(root, 'one', profileWith(512))
    await create(root, 'several', profileWith(256, [16, 256]))
    const copyOfOne = await duplicateCollection(root, 'one', { id: 'one-copy', name: 'One copy' })
    const copyOfSeveral = await duplicateCollection(root, 'several', { id: 'several-copy', name: 'Several copy' })
    expect(copyOfOne.formatVersion).toBe('1.0')
    expect(await manifestText(root, 'one-copy')).not.toContain('"sizes"')
    expect(copyOfSeveral.formatVersion).toBe('1.1')
    expect(copyOfSeveral.profile.sizes).toEqual([16, 256])
  })

  it('never writes a manifest with sizes as 1.0, even copied from one written so by hand', async () => {
    const root = await tempLibrary()
    await create(root, 'several', profileWith(256, [16, 256]))
    const file = path.join(await folderOf(root, 'several'), COLLECTION_MANIFEST_FILE)
    const value = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>
    await writeFile(file, `${JSON.stringify({ ...value, formatVersion: '1.0' }, null, 2)}\n`)
    const copy = await duplicateCollection(root, 'several', { id: 'copy', name: 'Copy' })
    expect(copy.formatVersion).toBe('1.1')
    expect(JSON.parse(await manifestText(root, 'copy'))).toMatchObject({ formatVersion: '1.1' })
  })
})

describe('the profile checks of several sizes', () => {
  const context = { minecraftVersion: '1.21.4', supportedVersions: ['1.21.4'] }

  it('accept sizes whose ratio to the master is whole, without a warning', () => {
    expect(validateProfile(profileWith(512, [16, 32, 64, 128, 256, 512]), context)).toEqual([])
  })

  it('warn for each derived size whose ratio to the master is not whole', () => {
    const problems = validateProfile(profileWith(512, [48, 64, 96, 512]), context)
    expect(profileErrors(problems)).toEqual([])
    expect(problems).toEqual([
      {
        severity: 'warning',
        field: 'sizes',
        message: '512 is not a whole multiple of 48: at 48 px, the pixels of flat items will not fall on the grid',
      },
      {
        severity: 'warning',
        field: 'sizes',
        message: '512 is not a whole multiple of 96: at 96 px, the pixels of flat items will not fall on the grid',
      },
    ])
  })

  it('refuse sizes whose largest is not the render size, out of order, or a single one', () => {
    for (const sizes of [[16, 256], [512, 16], [512]]) {
      const errors = profileErrors(validateProfile(profileWith(512, sizes), context))
      expect(errors.length, JSON.stringify(sizes)).toBeGreaterThan(0)
      expect(
        errors.every((problem) => problem.field.startsWith('sizes')),
        JSON.stringify(errors),
      ).toBe(true)
    }
  })
})
