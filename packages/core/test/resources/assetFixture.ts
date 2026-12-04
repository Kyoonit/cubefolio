// Synthetic client jars and asset indexes for the comparisons (wave U4): a few small files drawn by
// us in a fresh temporary folder. Nothing from the game, nothing downloaded.
import { createHash } from 'node:crypto'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { buildStoredZip } from '../../src/session/testing/index.ts'

export const sha1Of = (text: string) => createHash('sha1').update(text, 'utf8').digest('hex')

export const tempDir = () => mkdtemp(path.join(tmpdir(), 'cubefolio-assets-test-'))

export interface SyntheticVersion {
  /** Entries of the jar: a string is written as it is, anything else as JSON. */
  readonly jar?: Readonly<Record<string, unknown>>
  /** Names of the asset index with the content their hash stands for. */
  readonly index?: Readonly<Record<string, string>>
}

export const itemDefinition = (model: unknown) => ({ model })

export const BASE_JAR: Readonly<Record<string, unknown>> = {
  'assets/.mcassetsroot': '',
  'assets/minecraft/textures/block/stone.png': 'stone',
  'assets/minecraft/models/block/stone.json': { parent: 'block/cube_all' },
  'assets/minecraft/items/stone.json': itemDefinition({ type: 'minecraft:model', model: 'minecraft:block/stone' }),
  'assets/minecraft/lang/en_us.json': { 'block.minecraft.stone': 'Stone' },
}

export async function writeVersion(folder: string, version: string, content: SyntheticVersion = {}) {
  const files = new Map(
    Object.entries(content.jar ?? BASE_JAR).map(([name, value]) => [
      name,
      Buffer.from(typeof value === 'string' ? value : JSON.stringify(value), 'utf8'),
    ]),
  )
  const jarPath = path.join(folder, `${version}.jar`)
  const assetIndexPath = path.join(folder, `${version}.index.json`)
  await writeFile(jarPath, buildStoredZip(files))
  await writeFile(
    assetIndexPath,
    JSON.stringify({
      objects: Object.fromEntries(
        Object.entries(content.index ?? {}).map(([name, text]) => [name, { hash: sha1Of(text), size: text.length }]),
      ),
    }),
  )
  return { jarPath, assetIndexPath }
}
