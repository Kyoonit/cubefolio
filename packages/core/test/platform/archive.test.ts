// Archive names that are Windows device names (wave U5B). The client jars of 1.5.1, 1.5.2 and 1.6.4 hold
// an obfuscated class `aux.class`: a name Windows cannot create as a file, harmless as long as nothing
// writes it to the disk. Reading an archive in memory keeps it; an extraction refuses it only when it
// would write it. Every other unsafe name keeps refusing the whole archive, written or not.
import { mkdtemp, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { ArchiveError, extractArchive, openArchive } from '../../src/platform/archive.ts'
import { buildStoredZip } from '../../src/session/testing/index.ts'

const tempDir = () => mkdtemp(path.join(tmpdir(), 'cubefolio-archive-test-'))

async function zipOf(entries: Readonly<Record<string, string>>): Promise<string> {
  const file = path.join(await tempDir(), 'test.jar')
  const files = new Map(Object.entries(entries).map(([name, text]) => [name, Buffer.from(text, 'utf8')]))
  await writeFile(file, buildStoredZip(files))
  return file
}

const OLD_JAR = { 'aux.class': 'code', 'a.class': 'code', 'textures/blocks/stone.png': 'stone', 'terrain.png': 'atlas' }

describe('an archive read in memory', () => {
  it('keeps an entry named after a Windows device: nothing is written', async () => {
    const reader = await openArchive(await zipOf(OLD_JAR))
    try {
      expect(reader.has('aux.class')).toBe(true)
      expect((await reader.read('aux.class')).toString('utf8')).toBe('code')
      expect((await reader.read('terrain.png')).toString('utf8')).toBe('atlas')
    } finally {
      reader.close()
    }
  })

  it('keeps it when the filter leaves it out, and keeps device names deeper in a path', async () => {
    const jar = await zipOf({ ...OLD_JAR, 'com1/con.txt': 'x', 'x/nul': 'y' })
    const reader = await openArchive(jar, { include: (name) => name.startsWith('textures/') })
    try {
      expect(reader.entries.filter((entry) => !entry.directory).map((entry) => entry.name)).toEqual([
        'textures/blocks/stone.png',
      ])
    } finally {
      reader.close()
    }
  })

  it('still refuses a name that leaves the archive, even when filtered out', async () => {
    const jar = await zipOf({ ...OLD_JAR, 'x/../../evil.png': 'evil' })
    await expect(openArchive(jar, { include: () => false })).rejects.toThrow(ArchiveError)
  })

  it('still refuses a colon, even next to a device name', async () => {
    const jar = await zipOf({ ...OLD_JAR, 'aux:stream': 'x' })
    await expect(openArchive(jar, { include: () => false })).rejects.toMatchObject({ problem: 'invalid-name' })
  })
})

describe('an archive extracted to the disk', () => {
  it('refuses an entry named after a Windows device that it would write', async () => {
    const destination = await tempDir()
    await expect(extractArchive(await zipOf(OLD_JAR), destination)).rejects.toMatchObject({
      problem: 'invalid-name',
      entry: 'aux.class',
    })
  })

  it('extracts the rest when such an entry is excluded', async () => {
    const destination = await tempDir()
    const written = await extractArchive(await zipOf(OLD_JAR), destination, {
      exclude: (name) => name.endsWith('.class'),
    })
    expect(written.map((file) => file.entry).sort()).toEqual(['terrain.png', 'textures/blocks/stone.png'])
    expect((await readdir(destination)).sort()).toEqual(['terrain.png', 'textures'])
  })

  it('still refuses the whole archive for an excluded name that leaves it', async () => {
    const destination = await tempDir()
    const jar = await zipOf({ ...OLD_JAR, 'x/../../evil.png': 'evil' })
    await expect(extractArchive(jar, destination, { exclude: () => true })).rejects.toThrow(ArchiveError)
    expect(await readdir(destination)).toEqual([])
  })
})
