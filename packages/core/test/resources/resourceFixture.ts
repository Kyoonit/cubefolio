// In-memory jars and enumeration entries for the resource graph and the fingerprints (wave U5B): a few
// small files written by us. Nothing from the game, nothing on disk.
import { createHash } from 'node:crypto'
import { type InventoryEntry, InventoryEntrySchema, type RenderSettings, DEFAULT_RENDER_SETTINGS } from '@mas/contracts'
import type { ResourceSource } from '../../src/resources/resourceReader.ts'

export interface MemoryJar extends ResourceSource {
  sha256(path: string): Promise<string>
}

/** A jar whose files are `files`: a string is stored as it is, anything else as JSON. */
export function memoryJar(files: Readonly<Record<string, unknown>>): MemoryJar {
  const bytes = new Map(
    Object.entries(files).map(([name, value]) => [
      name,
      Buffer.from(typeof value === 'string' ? value : JSON.stringify(value), 'utf8'),
    ]),
  )
  const sorted = [...bytes.keys()].sort()
  const get = (path: string) => {
    const found = bytes.get(path)
    if (found === undefined) throw new Error(`${path} is not in the jar`)
    return found
  }
  return {
    has: (path) => bytes.has(path),
    read: (path) => Promise.resolve().then(() => get(path)),
    list: (prefix) => sorted.filter((path) => path.startsWith(prefix)),
    sha256: (path) => Promise.resolve().then(() => createHash('sha256').update(get(path)).digest('hex')),
  }
}

/** An enumeration entry: an item `minecraft:stone` unless `fields` says otherwise. */
export function entry(fields: Partial<InventoryEntry> = {}): InventoryEntry {
  return InventoryEntrySchema.parse({
    kind: 'item',
    id: 'minecraft:stone',
    variant: null,
    variantProps: {},
    isBlock: false,
    names: { en_us: 'Stone' },
    creative: { in: true, tabs: [], order: 0 },
    maxStackSize: 64,
    traits: [],
    legacy: null,
    codeDriven: false,
    renderHints: {},
    data: {},
    entity: null,
    ...fields,
  })
}

export const SETTINGS: RenderSettings = DEFAULT_RENDER_SETTINGS

export const AGENT = { family: 'test-family', renderRevision: 3 }
