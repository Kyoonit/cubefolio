// Wave U7, D-241: the facts the window lists for each collection keep their values while the
// engine stops validating each whole index.json again on every listing. The count of active
// elements is kept with the identity of the file it was counted in; a new index (written by a
// transaction) is read again, a damaged one still fails, a removed one is null again.
import { rm } from 'node:fs/promises'
import path from 'node:path'
import { ASSET_INDEX_PATH, stringifyAssetIndex } from '@mas/contracts'
import { listCollections, runTransaction } from '@mas/core'
import { describe, expect, it } from 'vitest'
import { activeElements, collectionFacts } from '../../../src/engine/libraryAccess.ts'
import { exportFixture } from '../../../../../packages/core/test/export/exportFixture.ts'

const writeIndex = (dir: string, data: string) =>
  runTransaction(dir, { operation: 'metadata', steps: [{ op: 'write', to: ASSET_INDEX_PATH, data }] })

describe('active elements of a collection', () => {
  it('follows every new index.json, damaged or removed', async () => {
    const { collectionDir, index } = await exportFixture(16)
    const active = index.assets.filter((asset) => asset.status === 'active').length
    expect(active).toBeGreaterThan(0)
    expect(await activeElements(collectionDir)).toBe(active)
    expect(await activeElements(collectionDir)).toBe(active)

    await writeIndex(collectionDir, '{ "damaged": ')
    await expect(activeElements(collectionDir)).rejects.toThrow()

    await writeIndex(collectionDir, stringifyAssetIndex({ ...index, assets: [] }))
    expect(await activeElements(collectionDir)).toBe(0)

    await writeIndex(collectionDir, stringifyAssetIndex(index))
    expect(await activeElements(collectionDir)).toBe(active)

    await rm(path.join(collectionDir, ...ASSET_INDEX_PATH.split('/')))
    expect(await activeElements(collectionDir)).toBeNull()
  })

  it('gives the facts of the listing: status, elements, dates', async () => {
    const { root, index } = await exportFixture(16)
    const listing = await listCollections(root)
    const summary = listing.collections[0]
    if (summary === undefined) throw new Error('no collection')
    const logged: string[] = []
    const facts = await collectionFacts(root, summary, (message) => logged.push(message))
    expect(facts).toMatchObject({
      id: summary.id,
      status: 'empty', // revision 0: the fixture writes its index by hand, not by a generation
      elements: index.assets.filter((asset) => asset.status === 'active').length,
    })
    expect(typeof facts.createdAt).toBe('string')
    expect(logged).toEqual([])
  })
})
