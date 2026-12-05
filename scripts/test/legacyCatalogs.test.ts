// Before 1.5, the game has one minecart entity whose `Type` field (0, 1, 2) makes it rideable, a chest
// minecart or a furnace minecart. The agents of 1.0 to 1.2.5 and of 1.3.1 to 1.4.7 list it with the
// same `type` dimension, so that both eras render the three minecarts under the same keys (wave U5,
// the review of the fixes found 1.3.1 to 1.4.7 with the plain minecart only; D-194).
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ADAPTERS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'agents', 'adapters')

interface Catalog {
  readonly groups?: Record<string, string>
  readonly entities?: Record<string, unknown>
}

function catalog(adapter: string, layer: string): Catalog {
  const file = path.join(ADAPTERS, adapter, 'src', layer, 'resources', 'catalog', 'entities.json')
  return JSON.parse(readFileSync(file, 'utf8')) as Catalog
}

/** The catalog entry of `minecraft:minecart` (its dimensions) and its group. */
function minecart(source: Catalog): { entry: unknown; group: unknown } {
  return { entry: source.entities?.['minecraft:minecart'], group: source.groups?.['minecraft:minecart'] }
}

describe('the minecart of the agents before 1.5', () => {
  const reference = minecart(catalog('legacy-1.0-1.2', 'main'))

  it('has a type dimension and the vehicle group in 1.0 to 1.2.5', () => {
    expect(JSON.stringify(reference.entry)).toContain('"{Type:1}"')
    expect(JSON.stringify(reference.entry)).toContain('"{Type:2}"')
    expect(reference.group).toBe('vehicle')
  })

  it('is listed the same way in both catalogs of legacy-1.3-1.5', () => {
    for (const layer of ['main', 'mc130']) expect(minecart(catalog('legacy-1.3-1.5', layer)), layer).toEqual(reference)
  })
})
