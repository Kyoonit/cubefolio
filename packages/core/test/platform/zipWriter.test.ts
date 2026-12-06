// The ZIP writer (D-94), in platform/ since wave U6A (D-210): the exports and the pack store use it.
// The same entries with the same date give the same bytes (a folder imported twice is the same pack);
// PNG stored, the rest deflated when asked; unsafe or repeated names refused; no ZIP64.
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { openArchive } from '../../src/platform/archive.ts'
import { createZipWriter, ZipLimitError } from '../../src/platform/zipWriter.ts'
import { tempDir } from '../environments/packFixtures.ts'

const DATE = new Date(2000, 0, 1)

async function write(file: string, entries: readonly [string, string, boolean][]): Promise<Buffer> {
  const zip = await createZipWriter(file)
  for (const [name, text, compress] of entries) {
    await zip.add(name, Buffer.from(text, 'utf8'), { compress, modified: DATE })
  }
  await zip.close()
  return readFile(file)
}

describe('the ZIP writer', () => {
  const entries: [string, string, boolean][] = [
    ['a/pack.png', 'not really a png', false],
    ['pack.mcmeta', '{"pack":{"pack_format":34,"description":"aaaaaaaaaaaaaaaaaaaaaaaa"}}', true],
  ]

  it('writes the same bytes for the same entries and date, readable back', async () => {
    const dir = await tempDir('zipwriter')
    const first = await write(path.join(dir, 'one.zip'), entries)
    const second = await write(path.join(dir, 'two.zip'), entries)
    expect(Buffer.compare(first, second)).toBe(0)
    const archive = await openArchive(path.join(dir, 'one.zip'))
    try {
      expect(archive.entries.map((entry) => [entry.name, entry.compressedSize === entry.size])).toEqual([
        ['a/pack.png', true],
        ['pack.mcmeta', false],
      ])
      expect((await archive.read('pack.mcmeta')).toString('utf8')).toBe(entries[1]?.[1])
    } finally {
      archive.close()
    }
  })

  it('refuses unsafe names, a name given twice whatever its case, and an archive beyond its limits', async () => {
    const dir = await tempDir('zipwriter')
    const zip = await createZipWriter(path.join(dir, 'refused.zip'))
    for (const name of ['../x', '/x', 'C:/x', 'a\\b', 'a/./b', 'con.', 'a:b', ''])
      await expect(zip.add(name, Buffer.from('x')), name).rejects.toThrow(RangeError)
    await zip.add('Pack.png', Buffer.from('x'))
    await expect(zip.add('pack.PNG', Buffer.from('y'))).rejects.toThrow(/already/)
    await zip.abort()
    const small = await createZipWriter(path.join(dir, 'small.zip'), { maxEntries: 1, maxBytes: 1_000_000 })
    await small.add('one', Buffer.from('1'))
    await expect(small.add('two', Buffer.from('2'))).rejects.toThrow(ZipLimitError)
    await small.abort()
  })
})
