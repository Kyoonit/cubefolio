// `mas collection delete <id> [--yes]` (D-243): without --yes it says what would be deleted and changes
// nothing (exit 1); with --yes the folder goes to the Recycle Bin (a fake one under the OS temp
// directory, never the machine's) and the collection leaves library.json; --json follows the contract.
import { mkdir, mkdtemp, readFile, rename } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { CollectionDeleteSchema } from '@mas/contracts'
import type { Recycler } from '@mas/core'
import { describe, expect, it } from 'vitest'
import { cliFixture } from './environmentFixture.ts'

async function fakeBin() {
  const bin = await mkdtemp(path.join(tmpdir(), 'cubefolio-cli-bin-'))
  const received: string[] = []
  const recycle: Recycler = async (target) => {
    received.push(target)
    await mkdir(bin, { recursive: true })
    await rename(target, path.join(bin, path.basename(target)))
    return { recycled: true }
  }
  return { received, recycle }
}

async function listed(root: string): Promise<string[]> {
  const library = JSON.parse(await readFile(path.join(root, 'library.json'), 'utf8')) as {
    collections: { id: string }[]
  }
  return library.collections.map((entry) => entry.id)
}

describe('mas collection delete', () => {
  it('without --yes says what would be deleted, changes nothing and exits with 1', async () => {
    const bin = await fakeBin()
    const fixture = await cliFixture({ recycle: bin.recycle })
    await fixture.addCollection('doomed')

    const text = await fixture.mas('collection', 'delete', 'doomed')
    expect(text.code).toBe(1)
    expect(text.stdout).toContain('Would send the folder collections/doomed of the collection doomed')
    expect(text.stdout).toContain('Recycle Bin')
    expect(text.stderr).toContain('nothing was changed; run it again with --yes')

    const json = await fixture.mas('collection', 'delete', 'doomed', '--json')
    expect(json.code).toBe(1)
    const output = CollectionDeleteSchema.parse(JSON.parse(json.stdout))
    expect(output).toMatchObject({ deleted: false, folder: 'present', collection: { id: 'doomed', name: 'doomed' } })
    expect(bin.received).toEqual([])
    expect(await listed(fixture.root)).toEqual(['doomed'])
  })

  it('with --yes sends the folder to the Recycle Bin and removes the collection from the library', async () => {
    const bin = await fakeBin()
    const fixture = await cliFixture({ recycle: bin.recycle })
    await fixture.addCollection('keep')
    await fixture.addCollection('doomed')

    const json = await fixture.mas('collection', 'delete', 'doomed', '--yes', '--json')
    expect(json.code).toBe(0)
    const output = CollectionDeleteSchema.parse(JSON.parse(json.stdout))
    expect(output).toMatchObject({ deleted: true, folder: 'recycle-bin', collection: { id: 'doomed' } })
    expect(bin.received).toEqual([path.join(fixture.root, 'collections', 'doomed')])
    expect(await listed(fixture.root)).toEqual(['keep'])

    const again = await fixture.mas('collection', 'delete', 'doomed', '--yes')
    expect(again.code).not.toBe(0)
    expect(again.stderr).toContain('no collection "doomed"')
  })

  it('says it in words with --yes, and names the Recycle Bin', async () => {
    const bin = await fakeBin()
    const fixture = await cliFixture({ recycle: bin.recycle })
    await fixture.addCollection('words')
    const run = await fixture.mas('collection', 'delete', 'words', '--yes')
    expect(run.code).toBe(0)
    expect(run.stdout).toContain('Collection words deleted')
    expect(run.stdout).toContain('Recycle Bin')
  })
})
