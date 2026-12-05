// Synthetic indexes for the explorer's search (wave U7, D-240): elements of several namespaces, sources
// (packs, mods, the game, none) and versions, built in memory with the index builder. No game data.
import {
  type AssetIndex,
  type AssetRecord,
  type AssetSource,
  GAME_SOURCE_ID,
  type History,
  modSourceId,
  packSourceId,
} from '@mas/contracts'
import { buildAssetIndex, buildAssetRecord } from '../../src/library/indexBuilder.ts'

export const sha = (digit: string) => digit.repeat(64)

export const PACK_TOP = sha('a')
export const PACK_LOW = sha('b')
export const MOD_GEMS = sha('c')
export const MOD_TOOLS = sha('d')

export const SOURCES: AssetSource[] = [
  { id: packSourceId(PACK_TOP), kind: 'resource-pack', name: 'Top Pack', sha256: PACK_TOP },
  { id: packSourceId(PACK_LOW), kind: 'resource-pack', name: 'Low Pack', sha256: PACK_LOW },
  { id: modSourceId(MOD_GEMS), kind: 'mod', name: 'Gems', sha256: MOD_GEMS },
  { id: modSourceId(MOD_TOOLS), kind: 'mod', name: 'Tools', sha256: MOD_TOOLS },
  { id: GAME_SOURCE_ID, kind: 'game', name: 'Minecraft 1.21.4', sha256: null },
]

export interface ElementSpec {
  readonly id: string
  readonly name?: string
  readonly variant?: string | null
  /** Index 1.1: the source id (null: drawn by code); undefined: an index 1.0 record. */
  readonly source?: string | null
  readonly renderedWith?: string
  readonly addedIn?: string | null
  readonly updatedIn?: string | null
  readonly status?: AssetRecord['status']
  readonly entity?: boolean
}

export function recordOf(spec: ElementSpec, version = '1.21.4'): AssetRecord {
  const local = spec.id.slice(spec.id.indexOf(':') + 1)
  const variant = spec.variant ?? null
  const render = spec.entity === true ? 'entity' : 'inventory'
  const key = `${render}/${spec.id}${variant === null ? '' : `#${variant}`}`
  const name = spec.name ?? local.replace(/_/g, ' ')
  const status = spec.status ?? 'active'
  const record = buildAssetRecord(
    {
      key,
      id: spec.id,
      type: spec.entity === true ? 'entity' : 'item',
      render,
      category: spec.entity === true ? 'entities' : 'items',
      variant,
      variantProps: variant === null ? null : { state: variant },
      name,
      names: { en_us: name },
      path: `${spec.entity === true ? 'entities' : 'items'}/${spec.id.replace(':', '/')}${variant === null ? '' : `_${variant}`}.png`,
      creative: spec.entity === true ? null : { in: true, tabs: ['minecraft:test'], order: 1 },
      maxStackSize: spec.entity === true ? null : 64,
      legacy: null,
    },
    {
      width: 16,
      height: 16,
      contentBox: { x: 0, y: 0, w: 16, h: 16 },
      transparent: false,
      sha256: sha('e'),
      pixelHash: `sha256:${sha('f')}`,
    },
    {
      status,
      renderedWith: spec.renderedWith ?? version,
      verifiedWith: version,
      addedIn: spec.addedIn === undefined ? version : spec.addedIn,
      updatedIn: spec.updatedIn ?? null,
      removedIn: status === 'removed' ? version : null,
    },
    spec.entity === true ? { group: 'animal', spawnable: true, camera: 'default', pixelsPerBlock: 16 } : null,
  )
  return spec.source === undefined ? record : { ...record, source: spec.source }
}

export function indexOf(
  specs: readonly ElementSpec[],
  options: { sources?: AssetSource[]; version?: string } = {},
): AssetIndex {
  const version = options.version ?? '1.21.4'
  return buildAssetIndex({
    collection: { id: 'search-test', name: 'Search test', kind: 'custom', minecraftVersion: version, revision: 3 },
    generator: { name: 'cubefolio-test', version: '1.0.0' },
    generatedAt: new Date('2026-12-05T10:00:00Z'),
    render: { size: 32, supersample: 1, glint: 'off' },
    ...(options.sources === undefined ? {} : { sources: options.sources }),
    assets: specs.map((spec) => recordOf(spec, version)),
  })
}

/** history.json with one integration per version, a day apart (only what the search reads). */
export function historyOf(versions: readonly string[]): History {
  return {
    operations: versions.map((version, n) => ({
      at: new Date(Date.UTC(2026, 0, 1 + n)).toISOString().replace('.000Z', 'Z'),
      operation: 'integration',
      minecraftVersion: version,
    })),
  } as unknown as History
}

const WORDS = [
  'oak',
  'birch',
  'spruce',
  'stone',
  'copper',
  'ruby',
  'sapphire',
  'glass',
  'door',
  'slab',
  'stairs',
  'fence',
  'lantern',
  'banner',
  'sword',
  'pickaxe',
  'helmet',
  'boots',
  'bucket',
  'potion',
]
const NAMESPACES = ['minecraft', 'minecraft', 'minecraft', 'u7_gems', 'u7_tools', 'u7_misc']
const RENDERED = ['1.21.2', '1.21.3', '1.21.4']

/**
 * `size` elements over six namespaces (half the game's), every source of SOURCES and drawn by code,
 * three versions rendered with and of addition, a group of variants every tenth element, entities.
 */
export function syntheticSpecs(size: number): ElementSpec[] {
  const sourceIds = [...SOURCES.map((source) => source.id), null]
  return Array.from({ length: size }, (_, n): ElementSpec => {
    const namespace = NAMESPACES[n % NAMESPACES.length] ?? 'minecraft'
    const first = WORDS[n % WORDS.length] ?? 'oak'
    const second = WORDS[Math.floor(n / WORDS.length) % WORDS.length] ?? 'door'
    const local = `${first}_${second}_${String(n)}`
    return {
      id: `${namespace}:${local}`,
      name: `${first} ${second} ${String(n)}`,
      variant: n % 10 === 0 ? 'lit' : null,
      source: sourceIds[n % sourceIds.length] ?? null,
      renderedWith: RENDERED[n % RENDERED.length] ?? '1.21.4',
      addedIn: RENDERED[Math.floor(n / 7) % RENDERED.length] ?? '1.21.4',
      entity: n % 13 === 0,
    }
  })
}
