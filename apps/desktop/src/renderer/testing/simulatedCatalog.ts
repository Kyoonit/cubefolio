// The synthetic game content of the simulated engine: deterministic element specs (blocks, items,
// entities, block views, their variants, names in English and French, creative tabs, the version
// that added them), and the fake hashes of their images. Built in memory on first use, never read
// from a game: no texture, no render, no file. Identifiers resemble the game's; the families
// "amber" (26.2) and "glimmer" (26.3) and the retired elements are invented for the update review.
import { type AssetCategory, type AssetType, type CollectionProfile, type ENTITY_GROUPS } from '@mas/contracts'

export type EntityGroup = (typeof ENTITY_GROUPS)[number]
export type SimRender = 'inventory' | 'blockstate' | 'entity'
type Props = Readonly<Record<string, string | number | boolean>>

// ---------------------------------------------------------------------------------------------
// Versions of the synthetic history (eras), oldest first

/** The versions the synthetic content knows, oldest first; an element exists from its `since` era. */
export const ERAS = [
  '1.7.10',
  '1.8.9',
  '1.12.2',
  '1.16.5',
  '1.20.4',
  '1.21.11',
  '26.1',
  '26.2',
  '26.3',
  '26.4-snapshot-1',
] as const
/** Before this era, flattened families (wool, planks, dye…) use their legacy ids and metadata. */
const FLATTENING = 3
/** Before this era, creative tabs have their legacy names. */
const MODERN_TABS = 4

function versionNumbers(version: string): number[] {
  return (version.split('-')[0] ?? '').split('.').map((part) => Number.parseInt(part, 10) || 0)
}

function compareNumbers(a: readonly number[], b: readonly number[]): number {
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0)
    if (difference !== 0) return difference
  }
  return 0
}

/** The era of a version: its rank in ERAS, or the latest era not after it. */
export function eraOf(version: string): number {
  const known = (ERAS as readonly string[]).indexOf(version)
  if (known >= 0) return known
  const numbers = versionNumbers(version)
  let era = 0
  ERAS.forEach((item, index) => {
    if (compareNumbers(versionNumbers(item), numbers) <= 0) era = index
  })
  return era
}

// ---------------------------------------------------------------------------------------------
// Fake hashes (64-bit state, deterministic)

export function fnv(text: string, seed = 0x811c9dc5): number {
  let hash = seed >>> 0
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

function fmix(value: number): number {
  let hash = value >>> 0
  hash ^= hash >>> 16
  hash = Math.imul(hash, 0x85ebca6b)
  hash ^= hash >>> 13
  hash = Math.imul(hash, 0xc2b2ae35)
  hash ^= hash >>> 16
  return hash >>> 0
}

/** 64 hexadecimal digits that look like a SHA-256 and depend only on `text`. */
export function fakeSha256(text: string): string {
  const a = fnv(text)
  const b = fnv(text, 0x01234567)
  let out = ''
  for (let index = 0; index < 8; index += 1) {
    out += fmix(a ^ fmix(b + Math.imul(index + 1, 0x9e3779b9)))
      .toString(16)
      .padStart(8, '0')
  }
  return out
}

// ---------------------------------------------------------------------------------------------
// Specs

export interface SimSpec {
  readonly key: string
  readonly render: SimRender
  readonly id: string
  readonly variant: string | null
  readonly variantProps: Props | null
  readonly type: AssetType
  readonly category: AssetCategory
  readonly en: string
  readonly fr: string
  /** Modern creative tabs (empty: not in the creative listing). */
  readonly tabs: readonly string[]
  /** First era, inclusive. */
  readonly since: number
  /** First era without it (retired, or a legacy id replaced by the flattening); null: still there. */
  readonly until: number | null
  /** Era it comes back in after being retired; null: never. */
  readonly back: number | null
  readonly entityGroup: EntityGroup | null
  readonly spawnable: boolean
  readonly maxStack: number
  /** Tinted or drawn by code: no source fingerprint, always rendered and compared. */
  readonly codeDriven: boolean
  readonly legacy: { readonly numericId: number; readonly meta: number; readonly unlocalizedName: string } | null
  /** The modern identifier of a legacy one (`minecraft:red_wool` for `minecraft:wool#meta-14`). */
  readonly flattensTo: string | null
  readonly baby: boolean
  /** Tropical fish: a named variant (profile `named`) or one of the others (profile `all`). */
  readonly fish: 'named' | 'other' | null
  /** Rank in the creative listing; null outside it. */
  readonly order: number | null
}

type SpecInput = Pick<SimSpec, 'render' | 'id' | 'type' | 'category' | 'en' | 'fr'> & Partial<SimSpec>

function keyOf(render: SimRender, id: string, variant: string | null): string {
  return `${render}/${id}${variant === null ? '' : `#${variant}`}`
}

class SpecList {
  readonly specs: SimSpec[] = []
  private readonly keys = new Set<string>()
  private order = 0

  add(input: SpecInput): void {
    const variant = input.variant ?? null
    const key = keyOf(input.render, input.id, variant)
    if (this.keys.has(key)) return
    this.keys.add(key)
    const tabs = input.tabs ?? []
    const inCreative = input.render === 'inventory' && tabs.length > 0
    this.specs.push({
      key,
      render: input.render,
      id: input.id,
      variant,
      variantProps: input.variantProps ?? null,
      type: input.type,
      category: input.category,
      en: input.en,
      fr: input.fr,
      tabs: input.render === 'inventory' ? tabs : [],
      since: input.since ?? 0,
      until: input.until ?? null,
      back: input.back ?? null,
      entityGroup: input.entityGroup ?? null,
      spawnable: input.spawnable ?? false,
      maxStack: input.maxStack ?? 64,
      codeDriven: input.codeDriven ?? false,
      legacy: input.legacy ?? null,
      flattensTo: input.flattensTo ?? null,
      baby: input.baby ?? false,
      fish: input.fish ?? null,
      order: inCreative ? (this.order += 1) : null,
    })
  }
}

const mc = (name: string): string => `minecraft:${name}`
/** French "de" with its elision. */
const de = (word: string): string => (/^[aeiouéèêh]/i.test(word) ? `d'${word}` : `de ${word}`)

function inventory(
  list: SpecList,
  category: AssetCategory,
  tab: string,
  type: AssetType,
  rows: readonly (readonly [string, string, string, number, number?])[],
  extra: Partial<SimSpec> = {},
): void {
  for (const [name, en, fr, since, maxStack] of rows) {
    list.add({
      render: 'inventory',
      id: mc(name),
      type,
      category,
      en,
      fr,
      tabs: [tab],
      since,
      ...(maxStack === undefined ? {} : { maxStack }),
      ...extra,
    })
  }
}

// ---- colours

const COLOURS: readonly (readonly [string, string, string, string, string])[] = [
  ['white', 'White', 'blanc', 'blanche', 'white'],
  ['orange', 'Orange', 'orange', 'orange', 'orange'],
  ['magenta', 'Magenta', 'magenta', 'magenta', 'magenta'],
  ['light_blue', 'Light Blue', 'bleu clair', 'bleu clair', 'lightBlue'],
  ['yellow', 'Yellow', 'jaune', 'jaune', 'yellow'],
  ['lime', 'Lime', 'vert clair', 'vert clair', 'lime'],
  ['pink', 'Pink', 'rose', 'rose', 'pink'],
  ['gray', 'Gray', 'gris', 'grise', 'gray'],
  ['light_gray', 'Light Gray', 'gris clair', 'gris clair', 'silver'],
  ['cyan', 'Cyan', 'cyan', 'cyan', 'cyan'],
  ['purple', 'Purple', 'violet', 'violette', 'purple'],
  ['blue', 'Blue', 'bleu', 'bleue', 'blue'],
  ['brown', 'Brown', 'marron', 'marron', 'brown'],
  ['green', 'Green', 'vert', 'verte', 'green'],
  ['red', 'Red', 'rouge', 'rouge', 'red'],
  ['black', 'Black', 'noir', 'noire', 'black'],
]
export const COLOUR_KEYS: readonly string[] = COLOURS.map(([key]) => key)

interface ColourFamily {
  readonly suffix: string
  readonly en: (colour: string) => string
  readonly fr: (masculine: string, feminine: string) => string
  readonly category: AssetCategory
  readonly tab: string
  readonly type: AssetType
  readonly since: number
  readonly maxStack?: number
  readonly legacy?: {
    readonly id: string
    readonly numericId: number
    readonly unlocalized: string
    readonly reversed?: boolean
  }
}

const COLOUR_FAMILIES: readonly ColourFamily[] = [
  {
    suffix: 'wool',
    en: (c) => `${c} Wool`,
    fr: (_m, f) => `Laine ${f}`,
    category: 'blocks',
    tab: 'colored_blocks',
    type: 'block',
    since: 0,
    legacy: { id: 'wool', numericId: 35, unlocalized: 'tile.cloth' },
  },
  {
    suffix: 'carpet',
    en: (c) => `${c} Carpet`,
    fr: (m) => `Tapis ${m}`,
    category: 'blocks',
    tab: 'colored_blocks',
    type: 'block',
    since: 0,
    legacy: { id: 'carpet', numericId: 171, unlocalized: 'tile.woolCarpet' },
  },
  {
    suffix: 'terracotta',
    en: (c) => `${c} Terracotta`,
    fr: (_m, f) => `Terre cuite ${f}`,
    category: 'blocks',
    tab: 'colored_blocks',
    type: 'block',
    since: 0,
    legacy: { id: 'stained_hardened_clay', numericId: 159, unlocalized: 'tile.clayHardenedStained' },
  },
  {
    suffix: 'stained_glass',
    en: (c) => `${c} Stained Glass`,
    fr: (m) => `Verre ${m}`,
    category: 'blocks',
    tab: 'colored_blocks',
    type: 'block',
    since: 0,
    legacy: { id: 'stained_glass', numericId: 95, unlocalized: 'tile.stainedGlass' },
  },
  {
    suffix: 'stained_glass_pane',
    en: (c) => `${c} Stained Glass Pane`,
    fr: (_m, f) => `Vitre ${f}`,
    category: 'blocks',
    tab: 'colored_blocks',
    type: 'block',
    since: 0,
    legacy: { id: 'stained_glass_pane', numericId: 160, unlocalized: 'tile.thinStainedGlass' },
  },
  {
    suffix: 'concrete',
    en: (c) => `${c} Concrete`,
    fr: (m) => `Béton ${m}`,
    category: 'blocks',
    tab: 'colored_blocks',
    type: 'block',
    since: 2,
    legacy: { id: 'concrete', numericId: 251, unlocalized: 'tile.concrete' },
  },
  {
    suffix: 'concrete_powder',
    en: (c) => `${c} Concrete Powder`,
    fr: (m) => `Béton ${m} en poudre`,
    category: 'blocks',
    tab: 'colored_blocks',
    type: 'block',
    since: 2,
    legacy: { id: 'concrete_powder', numericId: 252, unlocalized: 'tile.concretePowder' },
  },
  {
    suffix: 'glazed_terracotta',
    en: (c) => `${c} Glazed Terracotta`,
    fr: (_m, f) => `Terre cuite émaillée ${f}`,
    category: 'blocks',
    tab: 'colored_blocks',
    type: 'block',
    since: 2,
  },
  {
    suffix: 'shulker_box',
    en: (c) => `${c} Shulker Box`,
    fr: (_m, f) => `Boîte de Shulker ${f}`,
    category: 'blocks',
    tab: 'colored_blocks',
    type: 'block',
    since: 2,
    maxStack: 1,
  },
  {
    suffix: 'bed',
    en: (c) => `${c} Bed`,
    fr: (m) => `Lit ${m}`,
    category: 'blocks',
    tab: 'functional_blocks',
    type: 'block',
    since: 2,
    maxStack: 1,
  },
  {
    suffix: 'banner',
    en: (c) => `${c} Banner`,
    fr: (_m, f) => `Bannière ${f}`,
    category: 'blocks',
    tab: 'functional_blocks',
    type: 'block',
    since: 1,
    maxStack: 16,
  },
  {
    suffix: 'candle',
    en: (c) => `${c} Candle`,
    fr: (_m, f) => `Bougie ${f}`,
    category: 'blocks',
    tab: 'functional_blocks',
    type: 'block',
    since: 4,
  },
  {
    suffix: 'dye',
    en: (c) => `${c} Dye`,
    fr: (_m, f) => `Teinture ${f}`,
    category: 'items',
    tab: 'ingredients',
    type: 'item',
    since: 0,
    legacy: { id: 'dye', numericId: 351, unlocalized: 'item.dyePowder', reversed: true },
  },
]

function addColours(list: SpecList): void {
  for (const family of COLOUR_FAMILIES) {
    COLOURS.forEach(([colour, en, masculine, feminine, legacyName], meta) => {
      const shared = {
        render: 'inventory' as const,
        type: family.type,
        category: family.category,
        en: family.en(en),
        fr: family.fr(masculine, feminine),
        tabs: [family.tab],
        ...(family.maxStack === undefined ? {} : { maxStack: family.maxStack }),
      }
      const legacy = family.legacy
      const modernId = mc(`${colour}_${family.suffix}`)
      list.add({
        ...shared,
        id: modernId,
        since: legacy === undefined ? family.since : Math.max(family.since, FLATTENING),
      })
      if (legacy === undefined || family.since >= FLATTENING) return
      const value = legacy.reversed === true ? 15 - meta : meta
      list.add({
        ...shared,
        id: mc(legacy.id),
        variant: `meta-${value}`,
        variantProps: { meta: value },
        since: family.since,
        until: FLATTENING,
        legacy: { numericId: legacy.numericId, meta: value, unlocalizedName: `${legacy.unlocalized}.${legacyName}` },
        flattensTo: modernId,
      })
    })
  }
}

// ---- woods

type WoodKind = 'tree' | 'nether' | 'bamboo'
const SPECIES: readonly (readonly [string, string, string, number, WoodKind, number?])[] = [
  ['oak', 'Oak', 'chêne', 0, 'tree', 0],
  ['spruce', 'Spruce', 'sapin', 0, 'tree', 1],
  ['birch', 'Birch', 'bouleau', 0, 'tree', 2],
  ['jungle', 'Jungle', 'acajou', 0, 'tree', 3],
  ['acacia', 'Acacia', 'acacia', 0, 'tree', 4],
  ['dark_oak', 'Dark Oak', 'chêne noir', 0, 'tree', 5],
  ['mangrove', 'Mangrove', 'palétuvier', 4, 'tree'],
  ['cherry', 'Cherry', 'cerisier', 4, 'tree'],
  ['pale_oak', 'Pale Oak', 'chêne pâle', 5, 'tree'],
  ['crimson', 'Crimson', 'carmin', 3, 'nether'],
  ['warped', 'Warped', 'biscornu', 3, 'nether'],
  ['bamboo', 'Bamboo', 'bambou', 4, 'bamboo'],
]
const LEGACY_PLANKS = ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'big_oak']

interface WoodShape {
  readonly id: (species: string, kind: WoodKind) => string | null
  readonly en: (species: string, kind: WoodKind) => string
  readonly fr: (species: string, kind: WoodKind) => string
  readonly category: AssetCategory
  readonly tab: string
  readonly type?: AssetType
  readonly since: number
  /** Since for oak, when it came first. */
  readonly oak?: number
  readonly maxStack?: number
}

const WOOD_SHAPES: readonly WoodShape[] = [
  {
    id: (s) => `${s}_planks`,
    en: (s) => `${s} Planks`,
    fr: (s) => `Planches ${de(s)}`,
    category: 'blocks',
    tab: 'building_blocks',
    since: 0,
  },
  {
    id: (s, k) => (k === 'tree' ? `${s}_log` : k === 'nether' ? `${s}_stem` : `${s}_block`),
    en: (s, k) => (k === 'tree' ? `${s} Log` : k === 'nether' ? `${s} Stem` : `Block of ${s}`),
    fr: (s, k) => `${k === 'tree' ? 'Bûche' : k === 'nether' ? 'Tige' : 'Bloc'} ${de(s)}`,
    category: 'blocks',
    tab: 'building_blocks',
    since: 0,
  },
  {
    id: (s, k) => (k === 'tree' ? `${s}_wood` : k === 'nether' ? `${s}_hyphae` : `${s}_mosaic`),
    en: (s, k) => (k === 'tree' ? `${s} Wood` : k === 'nether' ? `${s} Hyphae` : `${s} Mosaic`),
    fr: (s, k) => `${k === 'tree' ? 'Bois' : k === 'nether' ? 'Hyphes' : 'Mosaïque'} ${de(s)}`,
    category: 'blocks',
    tab: 'building_blocks',
    since: 3,
  },
  {
    id: (s, k) => (k === 'bamboo' ? null : `stripped_${s}_${k === 'tree' ? 'log' : 'stem'}`),
    en: (s, k) => `Stripped ${s} ${k === 'tree' ? 'Log' : 'Stem'}`,
    fr: (s, k) => `${k === 'tree' ? 'Bûche' : 'Tige'} ${de(s)} écorcée`,
    category: 'blocks',
    tab: 'building_blocks',
    since: 3,
  },
  {
    id: (s, k) =>
      k === 'tree' ? `${s}_leaves` : k === 'nether' ? `${s === 'crimson' ? 'nether' : s}_wart_block` : null,
    en: (s, k) => (k === 'tree' ? `${s} Leaves` : `${s === 'Crimson' ? 'Nether' : s} Wart Block`),
    fr: (s, k) => (k === 'tree' ? `Feuilles ${de(s)}` : `Bloc de verrues ${s}`),
    category: 'plants',
    tab: 'natural_blocks',
    since: 0,
  },
  {
    id: (s, k) =>
      k === 'tree' ? (s === 'mangrove' ? 'mangrove_propagule' : `${s}_sapling`) : k === 'nether' ? `${s}_fungus` : null,
    en: (s, k) => (k === 'tree' ? (s === 'Mangrove' ? 'Mangrove Propagule' : `${s} Sapling`) : `${s} Fungus`),
    fr: (s, k) => (k === 'tree' ? `Pousse ${de(s)}` : `Champignon ${s}`),
    category: 'plants',
    tab: 'natural_blocks',
    since: 0,
  },
  {
    id: (s) => `${s}_slab`,
    en: (s) => `${s} Slab`,
    fr: (s) => `Dalle ${de(s)}`,
    category: 'blocks',
    tab: 'building_blocks',
    since: 0,
  },
  {
    id: (s) => `${s}_stairs`,
    en: (s) => `${s} Stairs`,
    fr: (s) => `Escalier ${de(s)}`,
    category: 'blocks',
    tab: 'building_blocks',
    since: 0,
  },
  {
    id: (s) => `${s}_fence`,
    en: (s) => `${s} Fence`,
    fr: (s) => `Barrière ${de(s)}`,
    category: 'blocks',
    tab: 'building_blocks',
    since: 1,
    oak: 0,
  },
  {
    id: (s) => `${s}_fence_gate`,
    en: (s) => `${s} Fence Gate`,
    fr: (s) => `Portillon ${de(s)}`,
    category: 'redstone',
    tab: 'redstone_blocks',
    since: 1,
    oak: 0,
  },
  {
    id: (s) => `${s}_door`,
    en: (s) => `${s} Door`,
    fr: (s) => `Porte ${de(s)}`,
    category: 'redstone',
    tab: 'redstone_blocks',
    since: 1,
    oak: 0,
  },
  {
    id: (s) => `${s}_trapdoor`,
    en: (s) => `${s} Trapdoor`,
    fr: (s) => `Trappe ${de(s)}`,
    category: 'redstone',
    tab: 'redstone_blocks',
    since: 3,
    oak: 0,
  },
  {
    id: (s) => `${s}_button`,
    en: (s) => `${s} Button`,
    fr: (s) => `Bouton ${de(s)}`,
    category: 'redstone',
    tab: 'redstone_blocks',
    since: 3,
    oak: 0,
  },
  {
    id: (s) => `${s}_pressure_plate`,
    en: (s) => `${s} Pressure Plate`,
    fr: (s) => `Plaque de pression ${de(s)}`,
    category: 'redstone',
    tab: 'redstone_blocks',
    since: 3,
    oak: 0,
  },
  {
    id: (s) => `${s}_sign`,
    en: (s) => `${s} Sign`,
    fr: (s) => `Panneau ${de(s)}`,
    category: 'blocks',
    tab: 'functional_blocks',
    since: 3,
    oak: 0,
    maxStack: 16,
  },
  {
    id: (s) => `${s}_hanging_sign`,
    en: (s) => `${s} Hanging Sign`,
    fr: (s) => `Panneau suspendu ${de(s)}`,
    category: 'blocks',
    tab: 'functional_blocks',
    since: 4,
    maxStack: 16,
  },
  {
    id: (s, k) => (k === 'nether' ? null : k === 'bamboo' ? `${s}_raft` : `${s}_boat`),
    en: (s, k) => (k === 'bamboo' ? `${s} Raft` : `${s} Boat`),
    fr: (s, k) => `${k === 'bamboo' ? 'Radeau' : 'Bateau'} ${de(s)}`,
    category: 'items',
    tab: 'tools_and_utilities',
    type: 'item',
    since: 2,
    oak: 0,
    maxStack: 1,
  },
  {
    id: (s, k) => (k === 'nether' ? null : k === 'bamboo' ? `${s}_chest_raft` : `${s}_chest_boat`),
    en: (s, k) => `${s} ${k === 'bamboo' ? 'Raft' : 'Boat'} with Chest`,
    fr: (s, k) => `${k === 'bamboo' ? 'Radeau' : 'Bateau'} ${de(s)} avec coffre`,
    category: 'items',
    tab: 'tools_and_utilities',
    type: 'item',
    since: 4,
    maxStack: 1,
  },
]

function addWoods(list: SpecList): void {
  for (const shape of WOOD_SHAPES) {
    for (const [species, en, fr, since, kind, legacyMeta] of SPECIES) {
      const id = shape.id(species, kind)
      if (id === null) continue
      const shared = {
        render: 'inventory' as const,
        type: shape.type ?? 'block',
        category: shape.category,
        en: shape.en(en, kind),
        fr: shape.fr(fr, kind),
        tabs: [shape.tab],
        ...(shape.maxStack === undefined ? {} : { maxStack: shape.maxStack }),
      }
      const first = Math.max(since, species === 'oak' ? (shape.oak ?? shape.since) : shape.since)
      const planks = id.endsWith('_planks') && legacyMeta !== undefined
      list.add({ ...shared, id: mc(id), since: planks ? FLATTENING : first })
      if (!planks) continue
      list.add({
        ...shared,
        id: mc('planks'),
        variant: `meta-${legacyMeta}`,
        variantProps: { meta: legacyMeta },
        since: first,
        until: FLATTENING,
        legacy: {
          numericId: 5,
          meta: legacyMeta,
          unlocalizedName: `tile.wood.${LEGACY_PLANKS[legacyMeta] ?? species}`,
        },
        flattensTo: mc(id),
      })
    }
  }
}

// ---- stone materials: slabs, stairs, walls

const STONES: readonly (readonly [string, string, string, number, string])[] = [
  ['cobblestone', 'Cobblestone', 'pierre', 0, 'ssw'],
  ['mossy_cobblestone', 'Mossy Cobblestone', 'pierre moussue', 3, 'ssw'],
  ['stone', 'Stone', 'roche', 0, 'ss'],
  ['stone_brick', 'Stone Brick', 'pierre taillée', 0, 'ssw'],
  ['mossy_stone_brick', 'Mossy Stone Brick', 'pierre taillée moussue', 3, 'ssw'],
  ['sandstone', 'Sandstone', 'grès', 0, 'ssw'],
  ['red_sandstone', 'Red Sandstone', 'grès rouge', 1, 'ssw'],
  ['smooth_sandstone', 'Smooth Sandstone', 'grès lisse', 3, 'ss'],
  ['brick', 'Brick', 'briques', 0, 'ssw'],
  ['nether_brick', 'Nether Brick', 'briques du Nether', 0, 'ssw'],
  ['red_nether_brick', 'Red Nether Brick', 'briques rouges du Nether', 3, 'ssw'],
  ['quartz', 'Quartz', 'quartz', 0, 'ss'],
  ['smooth_quartz', 'Smooth Quartz', 'quartz lisse', 3, 'ss'],
  ['purpur', 'Purpur', 'purpur', 2, 'ss'],
  ['prismarine', 'Prismarine', 'prismarine', 3, 'ssw'],
  ['prismarine_brick', 'Prismarine Brick', 'briques de prismarine', 3, 'ss'],
  ['dark_prismarine', 'Dark Prismarine', 'prismarine sombre', 3, 'ss'],
  ['granite', 'Granite', 'granite', 3, 'ssw'],
  ['polished_granite', 'Polished Granite', 'granite poli', 3, 'ss'],
  ['diorite', 'Diorite', 'diorite', 3, 'ssw'],
  ['polished_diorite', 'Polished Diorite', 'diorite polie', 3, 'ss'],
  ['andesite', 'Andesite', 'andésite', 3, 'ssw'],
  ['polished_andesite', 'Polished Andesite', 'andésite polie', 3, 'ss'],
  ['end_stone_brick', 'End Stone Brick', "briques de pierre de l'End", 3, 'ssw'],
  ['blackstone', 'Blackstone', 'roche noire', 3, 'ssw'],
  ['polished_blackstone', 'Polished Blackstone', 'roche noire polie', 3, 'ssw'],
  ['polished_blackstone_brick', 'Polished Blackstone Brick', 'briques de roche noire polie', 3, 'ssw'],
  ['cobbled_deepslate', 'Cobbled Deepslate', 'ardoise des abîmes taillée', 4, 'ssw'],
  ['polished_deepslate', 'Polished Deepslate', 'ardoise des abîmes polie', 4, 'ssw'],
  ['deepslate_brick', 'Deepslate Brick', "briques d'ardoise des abîmes", 4, 'ssw'],
  ['deepslate_tile', 'Deepslate Tile', "carreaux d'ardoise des abîmes", 4, 'ssw'],
  ['mud_brick', 'Mud Brick', 'briques de boue', 4, 'ssw'],
  ['tuff', 'Tuff', 'tuf', 5, 'ssw'],
  ['polished_tuff', 'Polished Tuff', 'tuf poli', 5, 'ssw'],
  ['tuff_brick', 'Tuff Brick', 'briques de tuf', 5, 'ssw'],
  ['cut_sandstone', 'Cut Sandstone', 'grès taillé', 3, 's'],
  ['cut_red_sandstone', 'Cut Red Sandstone', 'grès rouge taillé', 3, 's'],
  ['amber_brick', 'Amber Brick', "briques d'ambre", 7, 'ssw'],
]

function addStones(list: SpecList): void {
  for (const [material, en, fr, since, shapes] of STONES) {
    const add = (suffix: string, shapeEn: string, shapeFr: string, first: number): void =>
      list.add({
        render: 'inventory',
        id: mc(`${material}_${suffix}`),
        type: 'block',
        category: 'blocks',
        en: `${en} ${shapeEn}`,
        fr: `${shapeFr} ${de(fr)}`,
        tabs: ['building_blocks'],
        since: first,
      })
    add('slab', 'Slab', 'Dalle', since)
    if (shapes.length > 1) add('stairs', 'Stairs', 'Escalier', since === 0 ? 0 : since)
    if (shapes.length > 2) add('wall', 'Wall', 'Muret', Math.max(since, material === 'cobblestone' ? 0 : 3))
  }
}

// ---- copper

const COPPER_STAGES = [
  ['', '', ''],
  ['exposed', 'Exposed ', ' exposé'],
  ['weathered', 'Weathered ', ' érodé'],
  ['oxidized', 'Oxidized ', ' oxydé'],
] as const
const COPPER_SHAPES: readonly (readonly [string, string, string, number, AssetCategory])[] = [
  ['copper', 'Copper', 'Bloc de cuivre', 4, 'blocks'],
  ['cut_copper', 'Cut Copper', 'Cuivre taillé', 4, 'blocks'],
  ['cut_copper_stairs', 'Cut Copper Stairs', 'Escalier en cuivre taillé', 4, 'blocks'],
  ['cut_copper_slab', 'Cut Copper Slab', 'Dalle de cuivre taillé', 4, 'blocks'],
  ['chiseled_copper', 'Chiseled Copper', 'Cuivre ciselé', 5, 'blocks'],
  ['copper_grate', 'Copper Grate', 'Grille en cuivre', 5, 'blocks'],
  ['copper_door', 'Copper Door', 'Porte en cuivre', 5, 'redstone'],
  ['copper_trapdoor', 'Copper Trapdoor', 'Trappe en cuivre', 5, 'redstone'],
  ['copper_bulb', 'Copper Bulb', 'Ampoule en cuivre', 5, 'redstone'],
]

function addCopper(list: SpecList): void {
  for (const waxed of [false, true]) {
    for (const [stage, stageEn, stageFr] of COPPER_STAGES) {
      for (const [shape, en, fr, since, category] of COPPER_SHAPES) {
        let id =
          shape === 'copper'
            ? stage === ''
              ? 'copper_block'
              : `${stage}_copper`
            : stage === ''
              ? shape
              : `${stage}_${shape}`
        if (waxed) id = `waxed_${id}`
        const shapeEn = shape === 'copper' && stage === '' ? 'Block of Copper' : `${stageEn}${en}`
        list.add({
          render: 'inventory',
          id: mc(id),
          type: 'block',
          category,
          en: `${waxed ? 'Waxed ' : ''}${shapeEn}`,
          fr: `${fr}${stageFr}${waxed ? ' ciré' : ''}`,
          tabs: [category === 'redstone' ? 'redstone_blocks' : 'building_blocks'],
          since,
        })
      }
    }
  }
}

// ---- single blocks and items

const BUILDING: readonly (readonly [string, string, string, number, number?])[] = [
  ['stone', 'Stone', 'Roche', 0],
  ['granite', 'Granite', 'Granite', 1],
  ['polished_granite', 'Polished Granite', 'Granite poli', 1],
  ['diorite', 'Diorite', 'Diorite', 1],
  ['polished_diorite', 'Polished Diorite', 'Diorite polie', 1],
  ['andesite', 'Andesite', 'Andésite', 1],
  ['polished_andesite', 'Polished Andesite', 'Andésite polie', 1],
  ['cobblestone', 'Cobblestone', 'Pierre', 0],
  ['mossy_cobblestone', 'Mossy Cobblestone', 'Pierre moussue', 0],
  ['bricks', 'Bricks', 'Briques', 0],
  ['stone_bricks', 'Stone Bricks', 'Pierre taillée', 0],
  ['mossy_stone_bricks', 'Mossy Stone Bricks', 'Pierre taillée moussue', 0],
  ['cracked_stone_bricks', 'Cracked Stone Bricks', 'Pierre taillée craquelée', 0],
  ['chiseled_stone_bricks', 'Chiseled Stone Bricks', 'Pierre taillée sculptée', 0],
  ['sandstone', 'Sandstone', 'Grès', 0],
  ['red_sandstone', 'Red Sandstone', 'Grès rouge', 1],
  ['smooth_stone', 'Smooth Stone', 'Roche lisse', 3],
  ['obsidian', 'Obsidian', 'Obsidienne', 0],
  ['crying_obsidian', 'Crying Obsidian', 'Obsidienne pleureuse', 3],
  ['netherrack', 'Netherrack', 'Netherrack', 0],
  ['nether_bricks', 'Nether Bricks', 'Briques du Nether', 0],
  ['red_nether_bricks', 'Red Nether Bricks', 'Briques rouges du Nether', 2],
  ['end_stone', 'End Stone', "Pierre de l'End", 0],
  ['end_stone_bricks', 'End Stone Bricks', "Briques de pierre de l'End", 2],
  ['purpur_block', 'Purpur Block', 'Bloc de purpur', 2],
  ['purpur_pillar', 'Purpur Pillar', 'Pilier de purpur', 2],
  ['prismarine', 'Prismarine', 'Prismarine', 1],
  ['prismarine_bricks', 'Prismarine Bricks', 'Briques de prismarine', 1],
  ['dark_prismarine', 'Dark Prismarine', 'Prismarine sombre', 1],
  ['quartz_block', 'Block of Quartz', 'Bloc de quartz', 0],
  ['quartz_pillar', 'Quartz Pillar', 'Pilier de quartz', 0],
  ['blackstone', 'Blackstone', 'Roche noire', 3],
  ['polished_blackstone', 'Polished Blackstone', 'Roche noire polie', 3],
  ['basalt', 'Basalt', 'Basalte', 3],
  ['smooth_basalt', 'Smooth Basalt', 'Basalte lisse', 4],
  ['deepslate', 'Deepslate', 'Ardoise des abîmes', 4],
  ['cobbled_deepslate', 'Cobbled Deepslate', 'Ardoise des abîmes taillée', 4],
  ['tuff', 'Tuff', 'Tuf', 4],
  ['tuff_bricks', 'Tuff Bricks', 'Briques de tuf', 5],
  ['calcite', 'Calcite', 'Calcite', 4],
  ['dripstone_block', 'Dripstone Block', 'Bloc de spéléothème', 4],
  ['mud', 'Mud', 'Boue', 4],
  ['packed_mud', 'Packed Mud', 'Boue compactée', 4],
  ['mud_bricks', 'Mud Bricks', 'Briques de boue', 4],
  ['amethyst_block', 'Block of Amethyst', "Bloc d'améthyste", 4],
  ['glass', 'Glass', 'Verre', 0],
  ['tinted_glass', 'Tinted Glass', 'Verre teinté', 4],
  ['glass_pane', 'Glass Pane', 'Vitre', 0],
  ['glowstone', 'Glowstone', 'Pierre lumineuse', 0],
  ['sea_lantern', 'Sea Lantern', 'Lanterne aquatique', 1],
  ['bookshelf', 'Bookshelf', 'Bibliothèque', 0],
  ['chiseled_bookshelf', 'Chiseled Bookshelf', 'Bibliothèque sculptée', 4],
  ['clay', 'Clay', 'Argile', 0],
  ['snow_block', 'Snow Block', 'Bloc de neige', 0],
  ['ice', 'Ice', 'Glace', 0],
  ['packed_ice', 'Packed Ice', 'Glace compactée', 0],
  ['blue_ice', 'Blue Ice', 'Glace bleue', 3],
  ['sponge', 'Sponge', 'Éponge', 0],
  ['wet_sponge', 'Wet Sponge', 'Éponge mouillée', 1],
  ['hay_block', 'Hay Bale', 'Botte de foin', 0],
  ['bone_block', 'Bone Block', "Bloc d'os", 2],
  ['magma_block', 'Magma Block', 'Bloc de magma', 2],
  ['honeycomb_block', 'Honeycomb Block', 'Bloc de rayons de miel', 3],
  ['dirt', 'Dirt', 'Terre', 0],
  ['coarse_dirt', 'Coarse Dirt', 'Terre stérile', 1],
  ['rooted_dirt', 'Rooted Dirt', 'Terre racinée', 4],
  ['grass_block', 'Grass Block', "Bloc d'herbe", 0],
  ['podzol', 'Podzol', 'Podzol', 0],
  ['mycelium', 'Mycelium', 'Mycélium', 0],
  ['sand', 'Sand', 'Sable', 0],
  ['red_sand', 'Red Sand', 'Sable rouge', 0],
  ['gravel', 'Gravel', 'Gravier', 0],
  ['soul_sand', 'Soul Sand', 'Sable des âmes', 0],
  ['soul_soil', 'Soul Soil', 'Terre des âmes', 3],
  ['terracotta', 'Terracotta', 'Terre cuite', 0],
  ['white_concrete_lamp', 'Concrete Lamp', 'Lampe en béton', 8],
  ['amber_block', 'Block of Amber', "Bloc d'ambre", 7],
  ['amber_bricks', 'Amber Bricks', "Briques d'ambre", 7],
  ['chiseled_amber', 'Chiseled Amber', 'Ambre ciselé', 7],
  ['polished_amber', 'Polished Amber', 'Ambre poli', 7],
  ['glimmer_stone', 'Glimmer Stone', 'Pierre scintillante', 8],
  ['glimmer_bricks', 'Glimmer Bricks', 'Briques scintillantes', 8],
  ['chest', 'Chest', 'Coffre', 0],
  ['barrel', 'Barrel', 'Tonneau', 3],
  ['crafting_table', 'Crafting Table', 'Établi', 0],
  ['furnace', 'Furnace', 'Fourneau', 0],
  ['blast_furnace', 'Blast Furnace', 'Haut fourneau', 3],
  ['smoker', 'Smoker', 'Fumoir', 3],
  ['anvil', 'Anvil', 'Enclume', 0],
  ['enchanting_table', 'Enchanting Table', "Table d'enchantement", 0],
  ['brewing_stand', 'Brewing Stand', 'Alambic', 0],
  ['cauldron', 'Cauldron', 'Chaudron', 0],
  ['beacon', 'Beacon', 'Balise', 0],
  ['conduit', 'Conduit', 'Conduit', 3],
  ['lantern', 'Lantern', 'Lanterne', 3],
  ['soul_lantern', 'Soul Lantern', 'Lanterne des âmes', 3],
  ['torch', 'Torch', 'Torche', 0],
  ['soul_torch', 'Soul Torch', 'Torche des âmes', 3],
  ['campfire', 'Campfire', 'Feu de camp', 3],
  ['bell', 'Bell', 'Cloche', 3],
  ['scaffolding', 'Scaffolding', 'Échafaudage', 3],
  ['ladder', 'Ladder', 'Échelle', 0],
  ['iron_bars', 'Iron Bars', 'Barreaux de fer', 0],
  ['chain', 'Chain', 'Chaîne', 3],
  ['flower_pot', 'Flower Pot', 'Pot de fleurs', 0],
  ['decorated_pot', 'Decorated Pot', 'Pot décoré', 4],
  ['skeleton_skull', 'Skeleton Skull', 'Crâne de squelette', 0],
  ['wither_skeleton_skull', 'Wither Skeleton Skull', 'Crâne de wither squelette', 0],
  ['zombie_head', 'Zombie Head', 'Tête de zombie', 0],
  ['creeper_head', 'Creeper Head', 'Tête de creeper', 0],
  ['dragon_head', 'Dragon Head', 'Tête de dragon', 1],
  ['piglin_head', 'Piglin Head', 'Tête de piglin', 4],
  ['ender_chest', 'Ender Chest', "Coffre de l'Ender", 0],
  ['respawn_anchor', 'Respawn Anchor', 'Ancre de réapparition', 3],
  ['lodestone', 'Lodestone', 'Magnétite', 3],
  ['loom', 'Loom', 'Métier à tisser', 3],
  ['stonecutter', 'Stonecutter', 'Tailleur de pierre', 3],
  ['grindstone', 'Grindstone', 'Meule', 3],
  ['cartography_table', 'Cartography Table', 'Table de cartographie', 3],
  ['smithing_table', 'Smithing Table', 'Table de forgeron', 3],
  ['fletching_table', 'Fletching Table', "Table d'archerie", 3],
  ['composter', 'Composter', 'Composteur', 3],
  ['beehive', 'Beehive', 'Ruche', 3],
]

const ORES: readonly (readonly [string, string, string, number, number?])[] = [
  ['coal_ore', 'Coal Ore', 'Minerai de charbon', 0],
  ['iron_ore', 'Iron Ore', 'Minerai de fer', 0],
  ['gold_ore', 'Gold Ore', "Minerai d'or", 0],
  ['diamond_ore', 'Diamond Ore', 'Minerai de diamant', 0],
  ['emerald_ore', 'Emerald Ore', "Minerai d'émeraude", 0],
  ['lapis_ore', 'Lapis Lazuli Ore', 'Minerai de lapis-lazuli', 0],
  ['redstone_ore', 'Redstone Ore', 'Minerai de redstone', 0],
  ['nether_quartz_ore', 'Nether Quartz Ore', 'Minerai de quartz du Nether', 0],
  ['nether_gold_ore', 'Nether Gold Ore', "Minerai d'or du Nether", 3],
  ['ancient_debris', 'Ancient Debris', 'Débris antiques', 3],
  ['copper_ore', 'Copper Ore', 'Minerai de cuivre', 4],
  ['deepslate_coal_ore', 'Deepslate Coal Ore', 'Minerai de charbon des abîmes', 4],
  ['deepslate_iron_ore', 'Deepslate Iron Ore', 'Minerai de fer des abîmes', 4],
  ['deepslate_gold_ore', 'Deepslate Gold Ore', "Minerai d'or des abîmes", 4],
  ['deepslate_diamond_ore', 'Deepslate Diamond Ore', 'Minerai de diamant des abîmes', 4],
  ['deepslate_emerald_ore', 'Deepslate Emerald Ore', "Minerai d'émeraude des abîmes", 4],
  ['deepslate_lapis_ore', 'Deepslate Lapis Lazuli Ore', 'Minerai de lapis-lazuli des abîmes', 4],
  ['deepslate_redstone_ore', 'Deepslate Redstone Ore', 'Minerai de redstone des abîmes', 4],
  ['deepslate_copper_ore', 'Deepslate Copper Ore', 'Minerai de cuivre des abîmes', 4],
  ['coal_block', 'Block of Coal', 'Bloc de charbon', 0],
  ['iron_block', 'Block of Iron', 'Bloc de fer', 0],
  ['gold_block', 'Block of Gold', "Bloc d'or", 0],
  ['diamond_block', 'Block of Diamond', 'Bloc de diamant', 0],
  ['emerald_block', 'Block of Emerald', "Bloc d'émeraude", 0],
  ['lapis_block', 'Block of Lapis Lazuli', 'Bloc de lapis-lazuli', 0],
  ['netherite_block', 'Block of Netherite', 'Bloc de netherite', 3],
  ['raw_iron_block', 'Block of Raw Iron', 'Bloc de fer brut', 4],
  ['raw_gold_block', 'Block of Raw Gold', "Bloc d'or brut", 4],
  ['raw_copper_block', 'Block of Raw Copper', 'Bloc de cuivre brut', 4],
  ['amber_ore', 'Amber Ore', "Minerai d'ambre", 7],
]

const PLANTS: readonly (readonly [string, string, string, number, number?])[] = [
  ['dandelion', 'Dandelion', 'Pissenlit', 0],
  ['poppy', 'Poppy', 'Coquelicot', 0],
  ['blue_orchid', 'Blue Orchid', 'Orchidée bleue', 0],
  ['allium', 'Allium', 'Allium', 0],
  ['azure_bluet', 'Azure Bluet', 'Houstonie bleue', 0],
  ['red_tulip', 'Red Tulip', 'Tulipe rouge', 0],
  ['orange_tulip', 'Orange Tulip', 'Tulipe orange', 0],
  ['white_tulip', 'White Tulip', 'Tulipe blanche', 0],
  ['pink_tulip', 'Pink Tulip', 'Tulipe rose', 0],
  ['oxeye_daisy', 'Oxeye Daisy', 'Marguerite', 0],
  ['cornflower', 'Cornflower', 'Bleuet', 3],
  ['lily_of_the_valley', 'Lily of the Valley', 'Muguet', 3],
  ['wither_rose', 'Wither Rose', 'Rose de wither', 3],
  ['torchflower', 'Torchflower', 'Torche-fleur', 4],
  ['pitcher_plant', 'Pitcher Plant', 'Népenthès', 4],
  ['sunflower', 'Sunflower', 'Tournesol', 0],
  ['lilac', 'Lilac', 'Lilas', 0],
  ['rose_bush', 'Rose Bush', 'Rosier', 0],
  ['peony', 'Peony', 'Pivoine', 0],
  ['fern', 'Fern', 'Fougère', 0],
  ['large_fern', 'Large Fern', 'Grande fougère', 0],
  ['short_grass', 'Short Grass', 'Herbe', 0],
  ['tall_grass', 'Tall Grass', 'Hautes herbes', 0],
  ['dead_bush', 'Dead Bush', 'Buisson mort', 0],
  ['cactus', 'Cactus', 'Cactus', 0],
  ['sugar_cane', 'Sugar Cane', 'Canne à sucre', 0],
  ['vine', 'Vines', 'Lianes', 0],
  ['lily_pad', 'Lily Pad', 'Nénuphar', 0],
  ['kelp', 'Kelp', 'Algues', 3],
  ['seagrass', 'Seagrass', 'Herbes aquatiques', 3],
  ['bamboo', 'Bamboo', 'Bambou', 3],
  ['moss_block', 'Moss Block', 'Bloc de mousse', 4],
  ['azalea', 'Azalea', 'Azalée', 4],
  ['flowering_azalea', 'Flowering Azalea', 'Azalée en fleurs', 4],
  ['spore_blossom', 'Spore Blossom', 'Fleur sporifère', 4],
  ['big_dripleaf', 'Big Dripleaf', 'Grande foliole', 4],
  ['small_dripleaf', 'Small Dripleaf', 'Petite foliole', 4],
  ['hanging_roots', 'Hanging Roots', 'Racines suspendues', 4],
  ['pink_petals', 'Pink Petals', 'Pétales roses', 4],
  ['brown_mushroom', 'Brown Mushroom', 'Champignon brun', 0],
  ['red_mushroom', 'Red Mushroom', 'Champignon rouge', 0],
  ['crimson_roots', 'Crimson Roots', 'Racines carmin', 3],
  ['warped_roots', 'Warped Roots', 'Racines biscornues', 3],
  ['nether_sprouts', 'Nether Sprouts', 'Pousses du Nether', 3],
  ['twisting_vines', 'Twisting Vines', 'Lianes tordues', 3],
  ['weeping_vines', 'Weeping Vines', 'Lianes pleureuses', 3],
  ['chorus_flower', 'Chorus Flower', 'Fleur de chorus', 2],
  ['chorus_plant', 'Chorus Plant', 'Plante de chorus', 2],
  ['tube_coral', 'Tube Coral', 'Corail tubulaire', 3],
  ['brain_coral', 'Brain Coral', 'Corail cerveau', 3],
  ['bubble_coral', 'Bubble Coral', 'Corail bulle', 3],
  ['fire_coral', 'Fire Coral', 'Corail de feu', 3],
  ['horn_coral', 'Horn Coral', 'Corail corne', 3],
  ['tube_coral_fan', 'Tube Coral Fan', 'Gorgone tubulaire', 3],
  ['brain_coral_fan', 'Brain Coral Fan', 'Gorgone cerveau', 3],
  ['bubble_coral_fan', 'Bubble Coral Fan', 'Gorgone bulle', 3],
  ['fire_coral_fan', 'Fire Coral Fan', 'Gorgone de feu', 3],
  ['horn_coral_fan', 'Horn Coral Fan', 'Gorgone corne', 3],
  ['sweet_berries', 'Sweet Berries', 'Baies sucrées', 3],
  ['glow_berries', 'Glow Berries', 'Baies lumineuses', 4],
  ['firefly_bush', 'Firefly Bush', 'Buisson à lucioles', 5],
  ['leaf_litter', 'Leaf Litter', 'Litière de feuilles', 5],
  ['wildflowers', 'Wildflowers', 'Fleurs sauvages', 5],
  ['amber_moss', 'Amber Moss', "Mousse d'ambre", 7],
  ['glimmer_moss', 'Glimmer Moss', 'Mousse scintillante', 8],
  ['glimmer_bloom', 'Glimmer Bloom', 'Fleur scintillante', 8],
]

const REDSTONE: readonly (readonly [string, string, string, number, number?])[] = [
  ['redstone', 'Redstone Dust', 'Poudre de redstone', 0],
  ['redstone_torch', 'Redstone Torch', 'Torche de redstone', 0],
  ['repeater', 'Redstone Repeater', 'Répéteur de redstone', 0],
  ['comparator', 'Redstone Comparator', 'Comparateur de redstone', 0],
  ['piston', 'Piston', 'Piston', 0],
  ['sticky_piston', 'Sticky Piston', 'Piston collant', 0],
  ['observer', 'Observer', 'Observateur', 2],
  ['hopper', 'Hopper', 'Entonnoir', 0],
  ['dropper', 'Dropper', 'Dropper', 0],
  ['dispenser', 'Dispenser', 'Distributeur', 0],
  ['lever', 'Lever', 'Levier', 0],
  ['tripwire_hook', 'Tripwire Hook', 'Crochet', 0],
  ['daylight_detector', 'Daylight Detector', 'Capteur de lumière', 0],
  ['target', 'Target', 'Cible', 3],
  ['lectern', 'Lectern', 'Pupitre', 3],
  ['note_block', 'Note Block', 'Bloc musical', 0],
  ['redstone_lamp', 'Redstone Lamp', 'Lampe de redstone', 0],
  ['tnt', 'TNT', 'TNT', 0],
  ['rail', 'Rail', 'Rails', 0],
  ['powered_rail', 'Powered Rail', 'Rails de propulsion', 0],
  ['detector_rail', 'Detector Rail', 'Rails de détection', 0],
  ['activator_rail', 'Activator Rail', "Rails d'activation", 0],
  ['redstone_block', 'Block of Redstone', 'Bloc de redstone', 0],
  ['sculk_sensor', 'Sculk Sensor', 'Capteur sculk', 4],
  ['calibrated_sculk_sensor', 'Calibrated Sculk Sensor', 'Capteur sculk calibré', 4],
  ['crafter', 'Crafter', 'Fabricateur', 5],
  ['slime_block', 'Slime Block', 'Bloc de slime', 1],
  ['honey_block', 'Honey Block', 'Bloc de miel', 3],
  ['lightning_rod', 'Lightning Rod', 'Paratonnerre', 4],
  ['stone_button', 'Stone Button', 'Bouton de roche', 0],
  ['stone_pressure_plate', 'Stone Pressure Plate', 'Plaque de pression en roche', 0],
  ['light_weighted_pressure_plate', 'Light Weighted Pressure Plate', 'Plaque de pression pondérée légère', 0],
  ['heavy_weighted_pressure_plate', 'Heavy Weighted Pressure Plate', 'Plaque de pression pondérée lourde', 0],
  ['iron_door', 'Iron Door', 'Porte en fer', 0],
  ['iron_trapdoor', 'Iron Trapdoor', 'Trappe en fer', 1],
  ['trapped_chest', 'Trapped Chest', 'Coffre piégé', 0],
  ['amber_lantern', 'Amber Lantern', "Lanterne d'ambre", 7],
  ['glimmer_lamp', 'Glimmer Lamp', 'Lampe scintillante', 8],
]

const SPECIAL: readonly (readonly [string, string, string, number, number?])[] = [
  ['barrier', 'Barrier', 'Barrière invisible', 1],
  ['command_block', 'Command Block', 'Bloc de commande', 0],
  ['chain_command_block', 'Chain Command Block', 'Bloc de commande chaîne', 2],
  ['repeating_command_block', 'Repeating Command Block', 'Bloc de commande répétition', 2],
  ['structure_block', 'Structure Block', 'Bloc de structure', 2],
  ['structure_void', 'Structure Void', 'Vide de structure', 2],
  ['jigsaw', 'Jigsaw Block', 'Bloc puzzle', 3],
  ['debug_stick', 'Debug Stick', 'Bâton de débogage', 3, 1],
  ['knowledge_book', 'Knowledge Book', 'Livre des connaissances', 2, 1],
  ['spawner', 'Monster Spawner', 'Générateur de monstres', 0],
  ['trial_spawner', 'Trial Spawner', "Générateur d'épreuves", 5],
  ['vault', 'Vault', 'Coffre-fort', 5],
  ['command_block_minecart', 'Minecart with Command Block', 'Wagonnet avec bloc de commande', 0, 1],
  ['test_block', 'Test Block', 'Bloc de test', 5],
]

const OTHER: readonly (readonly [string, string, string, number, number?])[] = [
  ['end_portal_frame', 'End Portal Frame', "Cadre de portail de l'End", 0],
  ['dragon_egg', 'Dragon Egg', 'Œuf de dragon', 0],
  ['frogspawn', 'Frogspawn', 'Œufs de grenouille', 4],
  ['reinforced_deepslate', 'Reinforced Deepslate', 'Ardoise des abîmes renforcée', 4],
  ['budding_amethyst', 'Budding Amethyst', 'Améthyste bourgeonnante', 4],
  ['farmland', 'Farmland', 'Terre labourée', 0],
  ['dirt_path', 'Dirt Path', 'Chemin de terre', 3],
  ['infested_stone', 'Infested Stone', 'Roche infestée', 0],
  ['petrified_oak_slab', 'Petrified Oak Slab', 'Dalle de chêne pétrifié', 0],
  ['bedrock', 'Bedrock', 'Bedrock', 0],
  ['player_head', 'Player Head', 'Tête de joueur', 0],
  ['sculk_shrieker', 'Sculk Shrieker', 'Hurleur sculk', 4],
  ['suspicious_sand', 'Suspicious Sand', 'Sable suspect', 4],
  ['suspicious_gravel', 'Suspicious Gravel', 'Gravier suspect', 4],
  ['heavy_core', 'Heavy Core', 'Noyau alourdi', 5],
]

const ITEMS: readonly (readonly [string, string, string, number, number?])[] = [
  ['apple', 'Apple', 'Pomme', 0],
  ['golden_apple', 'Golden Apple', 'Pomme dorée', 0],
  ['enchanted_golden_apple', 'Enchanted Golden Apple', 'Pomme dorée enchantée', 0],
  ['bread', 'Bread', 'Pain', 0],
  ['cookie', 'Cookie', 'Cookie', 0],
  ['cake', 'Cake', 'Gâteau', 0, 1],
  ['pumpkin_pie', 'Pumpkin Pie', 'Tarte à la citrouille', 0],
  ['melon_slice', 'Melon Slice', 'Tranche de pastèque', 0],
  ['carrot', 'Carrot', 'Carotte', 0],
  ['golden_carrot', 'Golden Carrot', 'Carotte dorée', 0],
  ['potato', 'Potato', 'Pomme de terre', 0],
  ['baked_potato', 'Baked Potato', 'Pomme de terre cuite', 0],
  ['poisonous_potato', 'Poisonous Potato', 'Pomme de terre empoisonnée', 0],
  ['beetroot', 'Beetroot', 'Betterave', 2],
  ['beetroot_soup', 'Beetroot Soup', 'Soupe de betterave', 2, 1],
  ['mushroom_stew', 'Mushroom Stew', 'Ragoût de champignons', 0, 1],
  ['rabbit_stew', 'Rabbit Stew', 'Ragoût de lapin', 1, 1],
  ['suspicious_stew', 'Suspicious Stew', 'Ragoût suspect', 3, 1],
  ['beef', 'Raw Beef', 'Bœuf cru', 0],
  ['cooked_beef', 'Steak', 'Steak', 0],
  ['porkchop', 'Raw Porkchop', 'Côtelette de porc crue', 0],
  ['cooked_porkchop', 'Cooked Porkchop', 'Côtelette de porc cuite', 0],
  ['chicken', 'Raw Chicken', 'Poulet cru', 0],
  ['cooked_chicken', 'Cooked Chicken', 'Poulet cuit', 0],
  ['mutton', 'Raw Mutton', 'Mouton cru', 1],
  ['cooked_mutton', 'Cooked Mutton', 'Mouton cuit', 1],
  ['rabbit', 'Raw Rabbit', 'Lapin cru', 1],
  ['cooked_rabbit', 'Cooked Rabbit', 'Lapin cuit', 1],
  ['cod', 'Raw Cod', 'Morue crue', 0],
  ['cooked_cod', 'Cooked Cod', 'Morue cuite', 0],
  ['salmon', 'Raw Salmon', 'Saumon cru', 0],
  ['cooked_salmon', 'Cooked Salmon', 'Saumon cuit', 0],
  ['tropical_fish', 'Tropical Fish', 'Poisson tropical', 0],
  ['pufferfish', 'Pufferfish', 'Poisson-globe', 0],
  ['dried_kelp', 'Dried Kelp', 'Algues séchées', 3],
  ['honey_bottle', 'Honey Bottle', 'Fiole de miel', 3, 16],
  ['chorus_fruit', 'Chorus Fruit', 'Chorus', 2],
  ['stick', 'Stick', 'Bâton', 0],
  ['coal', 'Coal', 'Charbon', 0],
  ['charcoal', 'Charcoal', 'Charbon de bois', 0],
  ['diamond', 'Diamond', 'Diamant', 0],
  ['emerald', 'Emerald', 'Émeraude', 0],
  ['iron_ingot', 'Iron Ingot', 'Lingot de fer', 0],
  ['gold_ingot', 'Gold Ingot', "Lingot d'or", 0],
  ['copper_ingot', 'Copper Ingot', 'Lingot de cuivre', 4],
  ['netherite_ingot', 'Netherite Ingot', 'Lingot de netherite', 3],
  ['netherite_scrap', 'Netherite Scrap', 'Fragment de netherite', 3],
  ['raw_iron', 'Raw Iron', 'Fer brut', 4],
  ['raw_gold', 'Raw Gold', 'Or brut', 4],
  ['raw_copper', 'Raw Copper', 'Cuivre brut', 4],
  ['amethyst_shard', 'Amethyst Shard', "Éclat d'améthyste", 4],
  ['lapis_lazuli', 'Lapis Lazuli', 'Lapis-lazuli', 0],
  ['quartz', 'Nether Quartz', 'Quartz du Nether', 0],
  ['glowstone_dust', 'Glowstone Dust', 'Poudre lumineuse', 0],
  ['gunpowder', 'Gunpowder', 'Poudre à canon', 0],
  ['string', 'String', 'Ficelle', 0],
  ['feather', 'Feather', 'Plume', 0],
  ['leather', 'Leather', 'Cuir', 0],
  ['rabbit_hide', 'Rabbit Hide', 'Peau de lapin', 1],
  ['flint', 'Flint', 'Silex', 0],
  ['bone', 'Bone', 'Os', 0],
  ['bone_meal', 'Bone Meal', 'Poudre d’os', 3],
  ['slime_ball', 'Slimeball', 'Boule de slime', 0],
  ['ender_pearl', 'Ender Pearl', "Perle de l'Ender", 0, 16],
  ['ender_eye', 'Eye of Ender', "Œil de l'Ender", 0],
  ['blaze_rod', 'Blaze Rod', 'Bâton de blaze', 0],
  ['blaze_powder', 'Blaze Powder', 'Poudre de blaze', 0],
  ['ghast_tear', 'Ghast Tear', 'Larme de ghast', 0],
  ['magma_cream', 'Magma Cream', 'Crème de magma', 0],
  ['nether_wart', 'Nether Wart', 'Verrue du Nether', 0],
  ['spider_eye', 'Spider Eye', "Œil d'araignée", 0],
  ['fermented_spider_eye', 'Fermented Spider Eye', "Œil d'araignée fermenté", 0],
  ['sugar', 'Sugar', 'Sucre', 0],
  ['paper', 'Paper', 'Papier', 0],
  ['book', 'Book', 'Livre', 0],
  ['writable_book', 'Book and Quill', 'Livre et plume', 0, 1],
  ['written_book', 'Written Book', 'Livre écrit', 0, 16],
  ['map', 'Empty Map', 'Carte vierge', 0],
  ['clay_ball', 'Clay Ball', "Boule d'argile", 0],
  ['brick', 'Brick', 'Brique', 0],
  ['nether_brick', 'Nether Brick', 'Brique du Nether', 0],
  ['prismarine_shard', 'Prismarine Shard', 'Éclat de prismarine', 1],
  ['prismarine_crystals', 'Prismarine Crystals', 'Cristaux de prismarine', 1],
  ['nautilus_shell', 'Nautilus Shell', 'Coquille de nautile', 3],
  ['heart_of_the_sea', 'Heart of the Sea', 'Cœur de la mer', 3],
  ['phantom_membrane', 'Phantom Membrane', 'Membrane de phantom', 3],
  ['shulker_shell', 'Shulker Shell', 'Carapace de shulker', 2],
  ['echo_shard', 'Echo Shard', "Éclat d'écho", 4],
  ['disc_fragment_5', 'Disc Fragment', 'Fragment de disque', 4],
  ['breeze_rod', 'Breeze Rod', 'Bâton de breeze', 5],
  ['armadillo_scute', 'Armadillo Scute', 'Écaille de tatou', 5],
  ['turtle_scute', 'Turtle Scute', 'Écaille de tortue', 3],
  ['honeycomb', 'Honeycomb', 'Rayon de miel', 3],
  ['ink_sac', 'Ink Sac', "Poche d'encre", 3],
  ['glow_ink_sac', 'Glow Ink Sac', "Poche d'encre luisante", 4],
  ['wheat', 'Wheat', 'Blé', 0],
  ['wheat_seeds', 'Wheat Seeds', 'Graines de blé', 0],
  ['pumpkin_seeds', 'Pumpkin Seeds', 'Graines de citrouille', 0],
  ['melon_seeds', 'Melon Seeds', 'Graines de pastèque', 0],
  ['beetroot_seeds', 'Beetroot Seeds', 'Graines de betterave', 2],
  ['cocoa_beans', 'Cocoa Beans', 'Fèves de cacao', 3],
  ['egg', 'Egg', 'Œuf', 0, 16],
  ['snowball', 'Snowball', 'Boule de neige', 0, 16],
  ['bucket', 'Bucket', 'Seau', 0, 16],
  ['water_bucket', 'Water Bucket', "Seau d'eau", 0, 1],
  ['lava_bucket', 'Lava Bucket', 'Seau de lave', 0, 1],
  ['milk_bucket', 'Milk Bucket', 'Seau de lait', 0, 1],
  ['powder_snow_bucket', 'Powder Snow Bucket', 'Seau de neige poudreuse', 4, 1],
  ['axolotl_bucket', 'Bucket of Axolotl', "Seau d'axolotl", 4, 1],
  ['cod_bucket', 'Bucket of Cod', 'Seau de morue', 3, 1],
  ['glass_bottle', 'Glass Bottle', 'Fiole', 0],
  ['experience_bottle', "Bottle o' Enchanting", "Fiole d'expérience", 0],
  ['firework_rocket', 'Firework Rocket', 'Fusée de feu d’artifice', 0],
  ['arrow', 'Arrow', 'Flèche', 0],
  ['spectral_arrow', 'Spectral Arrow', 'Flèche spectrale', 2],
  ['totem_of_undying', 'Totem of Undying', "Totem d'immortalité", 2, 1],
  ['wind_charge', 'Wind Charge', 'Charge de vent', 5],
  ['bundle', 'Bundle', 'Sac', 5, 1],
  ['trial_key', 'Trial Key', "Clé d'épreuve", 5],
  ['ominous_trial_key', 'Ominous Trial Key', "Clé d'épreuve sinistre", 5],
  ['armor_stand', 'Armor Stand', 'Porte-armure', 1, 16],
  ['item_frame', 'Item Frame', 'Cadre', 0],
  ['glow_item_frame', 'Glow Item Frame', 'Cadre lumineux', 4],
  ['painting', 'Painting', 'Tableau', 0],
  ['minecart', 'Minecart', 'Wagonnet', 0, 1],
  ['end_crystal', 'End Crystal', "Cristal de l'End", 0],
  ['amber_shard', 'Amber Shard', "Éclat d'ambre", 7],
  ['glimmer_dust', 'Glimmer Dust', 'Poudre scintillante', 8],
]

// Elements retired in a later version (invented): removed from the index, their image kept.
const RETIRED: readonly (readonly [string, string, string, number, number, number | null, AssetCategory])[] = [
  ['dull_glass', 'Dull Glass', 'Verre terne', 6, 7, null, 'blocks'],
  ['dull_glass_pane', 'Dull Glass Pane', 'Vitre terne', 6, 7, null, 'blocks'],
  ['rough_resin', 'Rough Resin', 'Résine brute', 6, 7, null, 'blocks'],
  ['rough_resin_slab', 'Rough Resin Slab', 'Dalle de résine brute', 6, 7, null, 'blocks'],
  ['rough_resin_stairs', 'Rough Resin Stairs', 'Escalier de résine brute', 6, 7, null, 'blocks'],
  ['rough_resin_wall', 'Rough Resin Wall', 'Muret de résine brute', 6, 7, null, 'blocks'],
  ['tarnished_bell', 'Tarnished Bell', 'Cloche ternie', 6, 7, null, 'blocks'],
  ['cracked_lantern', 'Cracked Lantern', 'Lanterne fêlée', 6, 7, null, 'blocks'],
  ['mossy_bricks', 'Mossy Bricks', 'Briques moussues', 6, 7, 8, 'blocks'],
  ['old_map', 'Old Map', 'Vieille carte', 6, 7, null, 'items'],
  ['faded_banner_pattern', 'Faded Banner Pattern', 'Motif de bannière délavé', 6, 7, null, 'items'],
  ['brittle_bone', 'Brittle Bone', 'Os friable', 6, 7, null, 'items'],
  ['dull_lantern', 'Dull Lantern', 'Lanterne terne', 6, 8, null, 'blocks'],
  ['amber_lamp_prototype', 'Amber Lamp Prototype', "Prototype de lampe d'ambre", 7, 8, null, 'redstone'],
  ['rough_amber', 'Rough Amber', 'Ambre brut', 7, 8, null, 'blocks'],
]

function addRetired(list: SpecList): void {
  for (const [name, en, fr, since, until, back, category] of RETIRED) {
    list.add({
      render: 'inventory',
      id: mc(name),
      type: category === 'items' ? 'item' : 'block',
      category,
      en,
      fr,
      tabs: [category === 'items' ? 'ingredients' : category === 'redstone' ? 'redstone_blocks' : 'building_blocks'],
      since,
      until,
      back,
    })
  }
}

// ---- equipment

const ARMOR_MATERIALS = [
  ['leather', 'Leather', 'en cuir', 0],
  ['chainmail', 'Chainmail', 'en mailles', 0],
  ['iron', 'Iron', 'en fer', 0],
  ['golden', 'Golden', 'en or', 0],
  ['diamond', 'Diamond', 'en diamant', 0],
  ['netherite', 'Netherite', 'en netherite', 3],
  ['copper', 'Copper', 'en cuivre', 5],
] as const
const ARMOR_PIECES = [
  ['helmet', 'Helmet', 'Casque'],
  ['chestplate', 'Chestplate', 'Plastron'],
  ['leggings', 'Leggings', 'Jambières'],
  ['boots', 'Boots', 'Bottes'],
] as const
const TOOL_MATERIALS = [
  ['wooden', 'Wooden', 'en bois', 0],
  ['stone', 'Stone', 'en pierre', 0],
  ['iron', 'Iron', 'en fer', 0],
  ['golden', 'Golden', 'en or', 0],
  ['diamond', 'Diamond', 'en diamant', 0],
  ['netherite', 'Netherite', 'en netherite', 3],
  ['copper', 'Copper', 'en cuivre', 5],
] as const
const TOOLS = [
  ['sword', 'Sword', 'Épée'],
  ['pickaxe', 'Pickaxe', 'Pioche'],
  ['axe', 'Axe', 'Hache'],
  ['shovel', 'Shovel', 'Pelle'],
  ['hoe', 'Hoe', 'Houe'],
] as const
const EQUIPMENT: readonly (readonly [string, string, string, number, number?])[] = [
  ['bow', 'Bow', 'Arc', 0, 1],
  ['crossbow', 'Crossbow', 'Arbalète', 3, 1],
  ['trident', 'Trident', 'Trident', 3, 1],
  ['shield', 'Shield', 'Bouclier', 2, 1],
  ['elytra', 'Elytra', 'Élytres', 2, 1],
  ['turtle_helmet', 'Turtle Shell', 'Carapace de tortue', 3, 1],
  ['mace', 'Mace', 'Masse', 5, 1],
  ['fishing_rod', 'Fishing Rod', 'Canne à pêche', 0, 1],
  ['flint_and_steel', 'Flint and Steel', 'Briquet', 0, 1],
  ['shears', 'Shears', 'Cisailles', 0, 1],
  ['spyglass', 'Spyglass', 'Longue-vue', 4, 1],
  ['brush', 'Brush', 'Pinceau', 4, 1],
  ['compass', 'Compass', 'Boussole', 0],
  ['clock', 'Clock', 'Horloge', 0],
  ['recovery_compass', 'Recovery Compass', 'Boussole de récupération', 4],
  ['lead', 'Lead', 'Laisse', 0],
  ['name_tag', 'Name Tag', 'Étiquette', 0],
  ['saddle', 'Saddle', 'Selle', 0, 1],
  ['carrot_on_a_stick', 'Carrot on a Stick', 'Carotte sur un bâton', 0, 1],
  ['warped_fungus_on_a_stick', 'Warped Fungus on a Stick', 'Champignon biscornu sur un bâton', 3, 1],
  ['iron_horse_armor', 'Iron Horse Armor', 'Armure en fer pour cheval', 0, 1],
  ['golden_horse_armor', 'Golden Horse Armor', 'Armure en or pour cheval', 0, 1],
  ['diamond_horse_armor', 'Diamond Horse Armor', 'Armure en diamant pour cheval', 0, 1],
  ['leather_horse_armor', 'Leather Horse Armor', 'Armure en cuir pour cheval', 3, 1],
  ['wolf_armor', 'Wolf Armor', 'Armure pour loup', 5, 1],
  ['amber_spear', 'Amber Spear', "Lance d'ambre", 7, 1],
]
const CODE_DRIVEN_ITEMS = new Set([
  'compass',
  'clock',
  'recovery_compass',
  'leather_horse_armor',
  'player_head',
  'firework_rocket',
])

function addEquipment(list: SpecList): void {
  for (const [material, en, fr, since] of ARMOR_MATERIALS) {
    for (const [piece, pieceEn, pieceFr] of ARMOR_PIECES) {
      const id = `${material}_${piece}`
      list.add({
        render: 'inventory',
        id: mc(id),
        type: 'item',
        category: 'equipment',
        en: `${en} ${pieceEn}`,
        fr: `${pieceFr} ${fr}`,
        tabs: ['combat'],
        since,
        maxStack: 1,
        codeDriven: material === 'leather',
      })
    }
  }
  for (const [material, en, fr, since] of TOOL_MATERIALS) {
    for (const [tool, toolEn, toolFr] of TOOLS) {
      list.add({
        render: 'inventory',
        id: mc(`${material}_${tool}`),
        type: 'item',
        category: 'equipment',
        en: `${en} ${toolEn}`,
        fr: `${toolFr} ${fr}`,
        tabs: [tool === 'sword' ? 'combat' : 'tools_and_utilities'],
        since,
        maxStack: 1,
      })
    }
  }
  for (const [name, en, fr, since, maxStack] of EQUIPMENT) {
    list.add({
      render: 'inventory',
      id: mc(name),
      type: 'item',
      category: 'equipment',
      en,
      fr,
      tabs: ['combat'],
      since,
      maxStack: maxStack ?? 64,
      codeDriven: CODE_DRIVEN_ITEMS.has(name),
    })
  }
}

// ---- items with variants

const EFFECTS: readonly (readonly [string, string, string, number, string])[] = [
  ['night_vision', 'Night Vision', 'vision nocturne', 0, 'l'],
  ['invisibility', 'Invisibility', 'invisibilité', 0, 'l'],
  ['leaping', 'Leaping', 'saut', 0, 'ls'],
  ['fire_resistance', 'Fire Resistance', 'résistance au feu', 0, 'l'],
  ['swiftness', 'Swiftness', 'rapidité', 0, 'ls'],
  ['slowness', 'Slowness', 'lenteur', 0, 'ls'],
  ['turtle_master', 'the Turtle Master', 'maître tortue', 3, 'ls'],
  ['water_breathing', 'Water Breathing', 'respiration aquatique', 0, 'l'],
  ['healing', 'Healing', 'soin', 0, 's'],
  ['harming', 'Harming', 'dégâts', 0, 's'],
  ['poison', 'Poison', 'poison', 0, 'ls'],
  ['regeneration', 'Regeneration', 'régénération', 0, 'ls'],
  ['strength', 'Strength', 'force', 0, 'ls'],
  ['weakness', 'Weakness', 'faiblesse', 0, 'l'],
  ['luck', 'Luck', 'chance', 2, ''],
  ['slow_falling', 'Slow Falling', 'chute lente', 3, 'l'],
  ['wind_charged', 'Wind Charging', 'charge venteuse', 5, ''],
  ['weaving', 'Weaving', 'tissage', 5, ''],
  ['oozing', 'Oozing', 'suintement', 5, ''],
  ['infested', 'Infestation', 'infestation', 5, ''],
]
const POTION_BASES = [
  ['water', 'Water Bottle', "Fiole d'eau"],
  ['mundane', 'Mundane Potion', 'Potion banale'],
  ['thick', 'Thick Potion', 'Potion épaisse'],
  ['awkward', 'Awkward Potion', 'Potion étrange'],
] as const
const POTION_FORMS = [
  ['potion', 'Potion', 'Potion', '', '', 0, 1],
  ['splash_potion', 'Splash Potion', 'Potion jetable', 'Splash ', ' jetable', 0, 1],
  ['lingering_potion', 'Lingering Potion', 'Potion persistante', 'Lingering ', ' persistante', 2, 1],
  ['tipped_arrow', 'Arrow', 'Flèche', '', '', 2, 64],
] as const

const ENCHANTMENTS: readonly (readonly [string, number, number])[] = [
  ['protection', 4, 0],
  ['fire_protection', 4, 0],
  ['feather_falling', 4, 0],
  ['blast_protection', 4, 0],
  ['projectile_protection', 4, 0],
  ['respiration', 3, 0],
  ['aqua_affinity', 1, 0],
  ['thorns', 3, 0],
  ['depth_strider', 3, 1],
  ['frost_walker', 2, 2],
  ['binding_curse', 1, 2],
  ['soul_speed', 3, 3],
  ['swift_sneak', 3, 4],
  ['sharpness', 5, 0],
  ['smite', 5, 0],
  ['bane_of_arthropods', 5, 0],
  ['knockback', 2, 0],
  ['fire_aspect', 2, 0],
  ['looting', 3, 0],
  ['sweeping_edge', 3, 2],
  ['efficiency', 5, 0],
  ['silk_touch', 1, 0],
  ['unbreaking', 3, 0],
  ['fortune', 3, 0],
  ['power', 5, 0],
  ['punch', 2, 0],
  ['flame', 1, 0],
  ['infinity', 1, 0],
  ['luck_of_the_sea', 3, 0],
  ['lure', 3, 0],
  ['loyalty', 3, 3],
  ['impaling', 5, 3],
  ['riptide', 3, 3],
  ['channeling', 1, 3],
  ['multishot', 1, 3],
  ['quick_charge', 3, 3],
  ['piercing', 4, 3],
  ['mending', 1, 2],
  ['vanishing_curse', 1, 2],
  ['density', 5, 5],
  ['breach', 4, 5],
  ['wind_burst', 3, 5],
]
const SHERDS: readonly (readonly [string, string, number])[] = [
  ['angler', 'pêcheur', 4],
  ['archer', 'archer', 4],
  ['arms_up', 'bras levés', 4],
  ['blade', 'lame', 4],
  ['brewer', 'alchimiste', 4],
  ['burn', 'brûlure', 4],
  ['danger', 'danger', 4],
  ['explorer', 'explorateur', 4],
  ['friend', 'ami', 4],
  ['heart', 'cœur', 4],
  ['heartbreak', 'cœur brisé', 4],
  ['howl', 'hurlement', 4],
  ['miner', 'mineur', 4],
  ['mourner', 'pleureur', 4],
  ['plenty', 'abondance', 4],
  ['prize', 'trésor', 4],
  ['sheaf', 'gerbe', 4],
  ['shelter', 'abri', 4],
  ['skull', 'crâne', 4],
  ['snort', 'reniflement', 4],
  ['flow', 'flux', 5],
  ['guster', 'bourrasque', 5],
  ['scrape', 'raclement', 5],
]
const TRIMS: readonly (readonly [string, number])[] = [
  ['sentry', 4],
  ['dune', 4],
  ['coast', 4],
  ['wild', 4],
  ['ward', 4],
  ['eye', 4],
  ['vex', 4],
  ['tide', 4],
  ['snout', 4],
  ['rib', 4],
  ['spire', 4],
  ['wayfinder', 4],
  ['shaper', 4],
  ['silence', 4],
  ['raiser', 4],
  ['host', 4],
  ['flow', 5],
  ['bolt', 5],
]
const DISCS: readonly (readonly [string, number])[] = [
  ['13', 0],
  ['cat', 0],
  ['blocks', 0],
  ['chirp', 0],
  ['far', 0],
  ['mall', 0],
  ['mellohi', 0],
  ['stal', 0],
  ['strad', 0],
  ['ward', 0],
  ['11', 0],
  ['wait', 0],
  ['pigstep', 3],
  ['otherside', 4],
  ['5', 4],
  ['relic', 4],
  ['creator', 5],
  ['creator_music_box', 5],
  ['precipice', 5],
]
const PATTERNS: readonly (readonly [string, number])[] = [
  ['flower', 0],
  ['creeper', 0],
  ['skull', 0],
  ['mojang', 0],
  ['globe', 4],
  ['piglin', 3],
  ['flow', 5],
  ['guster', 5],
  ['field_masoned', 5],
  ['bordure_indented', 5],
]
const HORNS = ['ponder', 'sing', 'seek', 'feel', 'admire', 'call', 'yearn', 'dream']

const title = (key: string): string =>
  key
    .split('_')
    .map((word) => (word.length === 0 ? word : `${word[0]?.toUpperCase() ?? ''}${word.slice(1)}`))
    .join(' ')

function addVariantItems(list: SpecList): void {
  for (const [form, formEn, formFr, prefixEn, suffixFr, since, maxStack] of POTION_FORMS) {
    const tab = form === 'tipped_arrow' ? 'combat' : 'food_and_drinks'
    const shared = {
      render: 'inventory' as const,
      id: mc(form),
      type: 'item' as const,
      category: 'items' as const,
      tabs: [tab],
      maxStack,
      codeDriven: true,
    }
    if (form !== 'tipped_arrow') {
      for (const [base, en, fr] of POTION_BASES) {
        list.add({
          ...shared,
          variant: base,
          variantProps: { potion: mc(base) },
          since,
          en: base === 'water' ? `${prefixEn}${en}` : `${en.replace('Potion', formEn)}`,
          fr: `${fr}${suffixFr}`,
        })
      }
    }
    for (const [effect, en, fr, first, mods] of EFFECTS) {
      const variants = [
        effect,
        ...(mods.includes('l') ? [`long_${effect}`] : []),
        ...(mods.includes('s') ? [`strong_${effect}`] : []),
      ]
      for (const variant of variants) {
        list.add({
          ...shared,
          variant,
          variantProps: { potion: mc(variant) },
          since: Math.max(since, first),
          en: `${formEn} of ${en}`,
          fr: `${formFr} ${de(fr)}`,
        })
      }
    }
  }
  for (const [enchantment, levels, since] of ENCHANTMENTS) {
    for (let level = 1; level <= levels; level += 1) {
      list.add({
        render: 'inventory',
        id: mc('enchanted_book'),
        type: 'item',
        category: 'items',
        en: 'Enchanted Book',
        fr: 'Livre enchanté',
        tabs: ['ingredients'],
        since,
        maxStack: 1,
        variant: `${enchantment}_${level}`,
        variantProps: { enchantment: mc(enchantment), level },
      })
    }
  }
  for (const horn of HORNS) {
    list.add({
      render: 'inventory',
      id: mc('goat_horn'),
      type: 'item',
      category: 'items',
      en: 'Goat Horn',
      fr: 'Corne de chèvre',
      tabs: ['tools_and_utilities'],
      since: 4,
      maxStack: 1,
      variant: horn,
      variantProps: { instrument: mc(`${horn}_goat_horn`) },
    })
  }
  for (let amplifier = 0; amplifier <= 4; amplifier += 1) {
    list.add({
      render: 'inventory',
      id: mc('ominous_bottle'),
      type: 'item',
      category: 'items',
      en: 'Ominous Bottle',
      fr: 'Fiole sinistre',
      tabs: ['food_and_drinks'],
      since: 5,
      variant: `amplifier_${amplifier}`,
      variantProps: { amplifier },
    })
  }
  for (const [disc, since] of DISCS) {
    list.add({
      render: 'inventory',
      id: mc(`music_disc_${disc}`),
      type: 'item',
      category: 'items',
      en: 'Music Disc',
      fr: 'Disque de musique',
      tabs: ['tools_and_utilities'],
      since,
      maxStack: 1,
    })
  }
  for (const [pattern, since] of PATTERNS) {
    list.add({
      render: 'inventory',
      id: mc(`${pattern}_banner_pattern`),
      type: 'item',
      category: 'items',
      en: 'Banner Pattern',
      fr: 'Motif de bannière',
      tabs: ['ingredients'],
      since,
      maxStack: 1,
    })
  }
  for (const [sherd, fr, since] of SHERDS) {
    list.add({
      render: 'inventory',
      id: mc(`${sherd}_pottery_sherd`),
      type: 'item',
      category: 'items',
      en: `${title(sherd)} Pottery Sherd`,
      fr: `Tesson de poterie ${de(fr)}`,
      tabs: ['ingredients'],
      since,
    })
  }
  list.add({
    render: 'inventory',
    id: mc('netherite_upgrade_smithing_template'),
    type: 'item',
    category: 'items',
    en: 'Smithing Template',
    fr: 'Modèle de forge',
    tabs: ['ingredients'],
    since: 4,
  })
  for (const [trim, since] of TRIMS) {
    list.add({
      render: 'inventory',
      id: mc(`${trim}_armor_trim_smithing_template`),
      type: 'item',
      category: 'items',
      en: 'Smithing Template',
      fr: 'Modèle de forge',
      tabs: ['ingredients'],
      since,
    })
  }
  for (let level = 0; level <= 15; level += 1) {
    list.add({
      render: 'inventory',
      id: mc('light'),
      type: 'block',
      category: 'special',
      en: 'Light',
      fr: 'Lumière',
      tabs: ['op_blocks'],
      since: 4,
      variant: `level_${level}`,
      variantProps: { level },
    })
  }
}

// ---- block views (blockstate)

const FACINGS = ['north', 'east', 'south', 'west']

function addBlockstates(list: SpecList): void {
  const view = (
    name: string,
    en: string,
    fr: string,
    since: number,
    variants: readonly (readonly [string, Props])[],
  ): void => {
    for (const [variant, props] of variants) {
      list.add({
        render: 'blockstate',
        id: mc(name),
        type: 'block',
        category: 'blockstates',
        en,
        fr,
        since,
        variant,
        variantProps: props,
      })
    }
  }
  const range = (dimension: string, from: number, to: number, label = dimension): (readonly [string, Props])[] =>
    Array.from(
      { length: to - from + 1 },
      (_, index) => [`${label}_${from + index}`, { [dimension]: from + index }] as const,
    )
  const stairs = FACINGS.flatMap((facing) =>
    ['bottom', 'top'].map((half) => [`${facing}.${half}`, { facing, half }] as const),
  )
  view('oak_stairs', 'Oak Stairs', 'Escalier de chêne', 0, stairs)
  view('stone_brick_stairs', 'Stone Brick Stairs', 'Escalier de pierre taillée', 0, stairs)
  view('cobblestone_stairs', 'Cobblestone Stairs', 'Escalier de pierre', 0, stairs)
  view('quartz_stairs', 'Quartz Stairs', 'Escalier de quartz', 0, stairs)
  const doors = ['lower', 'upper'].flatMap((half) =>
    ['left', 'right'].flatMap((hinge) =>
      ['closed', 'open'].map((open) => [`${half}.${hinge}.${open}`, { half, hinge, open: open === 'open' }] as const),
    ),
  )
  view('oak_door', 'Oak Door', 'Porte de chêne', 0, doors)
  view('iron_door', 'Iron Door', 'Porte en fer', 0, doors)
  view(
    'repeater',
    'Redstone Repeater',
    'Répéteur de redstone',
    0,
    [1, 2, 3, 4].flatMap((delay) =>
      ['unlocked', 'locked'].map((lock) => [`delay_${delay}.${lock}`, { delay, locked: lock === 'locked' }] as const),
    ),
  )
  view(
    'comparator',
    'Redstone Comparator',
    'Comparateur de redstone',
    0,
    ['compare', 'subtract'].flatMap((mode) =>
      ['off', 'on'].map((power) => [`${mode}.${power}`, { mode, powered: power === 'on' }] as const),
    ),
  )
  view('wheat', 'Wheat Crops', 'Culture de blé', 0, range('age', 0, 7))
  view('carrots', 'Carrots', 'Carottes', 0, range('age', 0, 7))
  view('potatoes', 'Potatoes', 'Pommes de terre', 0, range('age', 0, 7))
  view('beetroots', 'Beetroots', 'Betteraves', 2, range('age', 0, 3))
  view('nether_wart', 'Nether Wart', 'Verrues du Nether', 0, range('age', 0, 3))
  view('sweet_berry_bush', 'Sweet Berry Bush', 'Buisson à baies sucrées', 3, range('age', 0, 3))
  view('cocoa', 'Cocoa', 'Cacao', 0, range('age', 0, 2))
  view('torchflower_crop', 'Torchflower Crop', 'Culture de torche-fleur', 4, range('age', 0, 1))
  view('pitcher_crop', 'Pitcher Crop', 'Culture de népenthès', 4, range('age', 0, 4))
  view('redstone_wire', 'Redstone Wire', 'Fil de redstone', 0, range('power', 0, 15))
  view('cake', 'Cake', 'Gâteau', 0, range('bites', 0, 6))
  view('composter', 'Composter', 'Composteur', 3, range('level', 0, 8))
  view('respawn_anchor', 'Respawn Anchor', 'Ancre de réapparition', 3, range('charges', 0, 4))
  view('sea_pickle', 'Sea Pickle', 'Cornichon de mer', 3, range('pickles', 1, 4))
  view('turtle_egg', 'Turtle Egg', 'Œuf de tortue', 3, range('eggs', 1, 4))
  view(
    'candle',
    'Candle',
    'Bougie',
    4,
    [1, 2, 3, 4].flatMap((candles) =>
      ['unlit', 'lit'].map((lit) => [`candles_${candles}.${lit}`, { candles, lit: lit === 'lit' }] as const),
    ),
  )
  const onOff = (dimension: string, off: string, on: string): (readonly [string, Props])[] => [
    [off, { [dimension]: false }],
    [on, { [dimension]: true }],
  ]
  view('furnace', 'Furnace', 'Fourneau', 0, onOff('lit', 'unlit', 'lit'))
  view('campfire', 'Campfire', 'Feu de camp', 3, onOff('lit', 'unlit', 'lit'))
  view('lantern', 'Lantern', 'Lanterne', 3, onOff('hanging', 'standing', 'hanging'))
  view('piston', 'Piston', 'Piston', 0, onOff('extended', 'retracted', 'extended'))
  view('observer', 'Observer', 'Observateur', 2, onOff('powered', 'unpowered', 'powered'))
  view('daylight_detector', 'Daylight Detector', 'Capteur de lumière', 0, onOff('inverted', 'day', 'night'))
  view(
    'chest',
    'Chest',
    'Coffre',
    0,
    ['single', 'left', 'right'].map((type) => [type, { type }] as const),
  )
  view(
    'red_bed',
    'Red Bed',
    'Lit rouge',
    2,
    ['head', 'foot'].map((part) => [part, { part }] as const),
  )
  view('amber_lantern', 'Amber Lantern', "Lanterne d'ambre", 7, onOff('lit', 'unlit', 'lit'))
  view('glimmer_lamp', 'Glimmer Lamp', 'Lampe scintillante', 8, range('glow', 0, 3))
  view('glimmer_bloom', 'Glimmer Bloom', 'Fleur scintillante', 8, range('stage', 0, 2))
}

// ---- entities

const HORSE_COLOURS = ['white', 'creamy', 'chestnut', 'brown', 'black', 'gray', 'dark_brown']
const HORSE_MARKINGS = ['none', 'white', 'white_field', 'white_dots', 'black_dots']
const VILLAGER_TYPES = ['desert', 'jungle', 'plains', 'savanna', 'snow', 'swamp', 'taiga']
const PROFESSIONS = [
  'none',
  'armorer',
  'butcher',
  'cartographer',
  'cleric',
  'farmer',
  'fisherman',
  'fletcher',
  'leatherworker',
  'librarian',
  'mason',
  'nitwit',
  'shepherd',
  'toolsmith',
  'weaponsmith',
]
const LEGACY_PROFESSIONS = ['farmer', 'librarian', 'priest', 'blacksmith', 'butcher']
const PAINTINGS_OLD = [
  'kebab',
  'aztec',
  'alban',
  'aztec2',
  'bomb',
  'plant',
  'wasteland',
  'pool',
  'courbet',
  'sea',
  'sunset',
  'creebet',
  'wanderer',
  'graham',
  'match',
  'bust',
  'stage',
  'void',
  'skull_and_roses',
  'wither',
  'fighters',
  'pointer',
  'pigscene',
  'burning_skull',
  'skeleton',
  'donkey_kong',
]
const PAINTINGS_NEW = [
  'baroque',
  'humble',
  'meditative',
  'prairie_ride',
  'unpacked',
  'backyard',
  'bouquet',
  'cavebird',
  'changing',
  'cotan',
  'endboss',
  'fern',
  'finding',
  'lowmist',
  'orb',
  'owlemons',
  'passage',
  'pond',
  'sunflowers',
  'tides',
]
const FISH_PATTERNS = [
  'kob',
  'sunstreak',
  'snooper',
  'dasher',
  'brinely',
  'spotty',
  'flopper',
  'stripey',
  'glitter',
  'blockfish',
  'betty',
  'clayfish',
]
/** The 22 named tropical fish, as pattern, body colour and pattern colour (synthetic choice). */
const NAMED_FISH: readonly (readonly [number, number, number])[] = [
  [0, 1, 0],
  [1, 7, 0],
  [0, 14, 0],
  [9, 14, 0],
  [10, 14, 0],
  [2, 0, 14],
  [9, 6, 11],
  [3, 9, 5],
  [11, 0, 1],
  [7, 10, 4],
  [4, 0, 7],
  [5, 4, 15],
  [6, 7, 4],
  [8, 11, 4],
  [0, 4, 1],
  [3, 5, 3],
  [10, 2, 6],
  [5, 15, 0],
  [6, 13, 4],
  [1, 12, 0],
  [7, 8, 3],
  [11, 9, 13],
]

interface Mob {
  readonly id: string
  readonly en: string
  readonly fr: string
  readonly group: EntityGroup
  readonly since: number
  readonly baby?: boolean
  readonly spawnable?: boolean
  readonly variants?: readonly (readonly [string, Props, number?])[]
}

const one = (
  dimension: string,
  values: readonly string[],
  since: (value: string) => number = () => 0,
): (readonly [string, Props, number])[] => values.map((value) => [value, { [dimension]: value }, since(value)] as const)

const MOBS: readonly Mob[] = [
  { id: 'pig', en: 'Pig', fr: 'Cochon', group: 'animal', since: 0, baby: true },
  { id: 'cow', en: 'Cow', fr: 'Vache', group: 'animal', since: 0, baby: true },
  {
    id: 'sheep',
    en: 'Sheep',
    fr: 'Mouton',
    group: 'animal',
    since: 0,
    baby: true,
    variants: one('color', COLOUR_KEYS),
  },
  { id: 'chicken', en: 'Chicken', fr: 'Poulet', group: 'animal', since: 0, baby: true },
  {
    id: 'horse',
    en: 'Horse',
    fr: 'Cheval',
    group: 'animal',
    since: 0,
    baby: true,
    variants: HORSE_COLOURS.flatMap((color) =>
      HORSE_MARKINGS.map((markings) => [`${color}.${markings}`, { color, markings }] as const),
    ),
  },
  { id: 'donkey', en: 'Donkey', fr: 'Âne', group: 'animal', since: 0, baby: true },
  { id: 'mule', en: 'Mule', fr: 'Mule', group: 'animal', since: 0, baby: true },
  {
    id: 'llama',
    en: 'Llama',
    fr: 'Lama',
    group: 'animal',
    since: 2,
    baby: true,
    variants: one('variant', ['creamy', 'white', 'brown', 'gray']),
  },
  {
    id: 'trader_llama',
    en: 'Trader Llama',
    fr: 'Lama de marchand',
    group: 'animal',
    since: 3,
    variants: one('variant', ['creamy', 'white', 'brown', 'gray']),
  },
  {
    id: 'cat',
    en: 'Cat',
    fr: 'Chat',
    group: 'animal',
    since: 3,
    baby: true,
    variants: one('variant', [
      'tabby',
      'black',
      'red',
      'siamese',
      'british_shorthair',
      'calico',
      'persian',
      'ragdoll',
      'white',
      'jellie',
      'all_black',
    ]),
  },
  { id: 'ocelot', en: 'Ocelot', fr: 'Ocelot', group: 'animal', since: 0, baby: true },
  {
    id: 'wolf',
    en: 'Wolf',
    fr: 'Loup',
    group: 'animal',
    since: 0,
    baby: true,
    variants: one(
      'variant',
      ['pale', 'ashen', 'black', 'chestnut', 'rusty', 'snowy', 'spotted', 'striped', 'woods'],
      (value) => (value === 'pale' ? 0 : 5),
    ),
  },
  { id: 'fox', en: 'Fox', fr: 'Renard', group: 'animal', since: 3, baby: true, variants: one('type', ['red', 'snow']) },
  {
    id: 'panda',
    en: 'Panda',
    fr: 'Panda',
    group: 'animal',
    since: 3,
    baby: true,
    variants: one('gene', ['normal', 'lazy', 'worried', 'playful', 'aggressive', 'weak', 'brown']),
  },
  {
    id: 'rabbit',
    en: 'Rabbit',
    fr: 'Lapin',
    group: 'animal',
    since: 1,
    baby: true,
    variants: one('variant', ['brown', 'white', 'black', 'white_splotched', 'gold', 'salt']),
  },
  {
    id: 'parrot',
    en: 'Parrot',
    fr: 'Perroquet',
    group: 'animal',
    since: 2,
    variants: one('variant', ['red_blue', 'blue', 'green', 'yellow_blue', 'gray']),
  },
  { id: 'bee', en: 'Bee', fr: 'Abeille', group: 'animal', since: 3, baby: true },
  { id: 'polar_bear', en: 'Polar Bear', fr: 'Ours blanc', group: 'animal', since: 2, baby: true },
  { id: 'goat', en: 'Goat', fr: 'Chèvre', group: 'animal', since: 4, baby: true },
  {
    id: 'frog',
    en: 'Frog',
    fr: 'Grenouille',
    group: 'animal',
    since: 4,
    variants: one('variant', ['temperate', 'warm', 'cold']),
  },
  { id: 'camel', en: 'Camel', fr: 'Dromadaire', group: 'animal', since: 4, baby: true },
  { id: 'sniffer', en: 'Sniffer', fr: 'Renifleur', group: 'animal', since: 4, baby: true },
  { id: 'armadillo', en: 'Armadillo', fr: 'Tatou', group: 'animal', since: 5, baby: true },
  {
    id: 'mooshroom',
    en: 'Mooshroom',
    fr: 'Champimeuh',
    group: 'animal',
    since: 0,
    baby: true,
    variants: one('type', ['red', 'brown']),
  },
  { id: 'strider', en: 'Strider', fr: 'Arpenteur', group: 'animal', since: 3, baby: true },
  { id: 'bat', en: 'Bat', fr: 'Chauve-souris', group: 'animal', since: 0 },
  { id: 'amber_beetle', en: 'Amber Beetle', fr: "Scarabée d'ambre", group: 'animal', since: 7, baby: true },
  {
    id: 'glimmerfly',
    en: 'Glimmerfly',
    fr: 'Luciole scintillante',
    group: 'animal',
    since: 8,
    variants: one('variant', ['gold', 'teal', 'violet']),
  },
  { id: 'cod', en: 'Cod', fr: 'Morue', group: 'aquatic', since: 3 },
  { id: 'salmon', en: 'Salmon', fr: 'Saumon', group: 'aquatic', since: 3 },
  { id: 'pufferfish', en: 'Pufferfish', fr: 'Poisson-globe', group: 'aquatic', since: 3 },
  { id: 'squid', en: 'Squid', fr: 'Poulpe', group: 'aquatic', since: 0, baby: true },
  { id: 'glow_squid', en: 'Glow Squid', fr: 'Poulpe luisant', group: 'aquatic', since: 4, baby: true },
  { id: 'dolphin', en: 'Dolphin', fr: 'Dauphin', group: 'aquatic', since: 3, baby: true },
  { id: 'turtle', en: 'Turtle', fr: 'Tortue', group: 'aquatic', since: 3, baby: true },
  {
    id: 'axolotl',
    en: 'Axolotl',
    fr: 'Axolotl',
    group: 'aquatic',
    since: 4,
    baby: true,
    variants: one('variant', ['lucy', 'wild', 'gold', 'cyan', 'blue']),
  },
  { id: 'tadpole', en: 'Tadpole', fr: 'Têtard', group: 'aquatic', since: 4 },
  { id: 'zombie', en: 'Zombie', fr: 'Zombie', group: 'monster', since: 0, baby: true },
  { id: 'husk', en: 'Husk', fr: 'Zombie momifié', group: 'monster', since: 2, baby: true },
  { id: 'drowned', en: 'Drowned', fr: 'Noyé', group: 'monster', since: 3, baby: true },
  { id: 'skeleton', en: 'Skeleton', fr: 'Squelette', group: 'monster', since: 0 },
  { id: 'stray', en: 'Stray', fr: 'Vagabond', group: 'monster', since: 2 },
  { id: 'wither_skeleton', en: 'Wither Skeleton', fr: 'Wither squelette', group: 'monster', since: 0 },
  { id: 'creeper', en: 'Creeper', fr: 'Creeper', group: 'monster', since: 0 },
  { id: 'spider', en: 'Spider', fr: 'Araignée', group: 'monster', since: 0 },
  { id: 'cave_spider', en: 'Cave Spider', fr: 'Araignée venimeuse', group: 'monster', since: 0 },
  { id: 'enderman', en: 'Enderman', fr: 'Enderman', group: 'monster', since: 0 },
  { id: 'endermite', en: 'Endermite', fr: 'Endermite', group: 'monster', since: 1 },
  { id: 'silverfish', en: 'Silverfish', fr: "Poisson d'argent", group: 'monster', since: 0 },
  { id: 'slime', en: 'Slime', fr: 'Slime', group: 'monster', since: 0 },
  { id: 'magma_cube', en: 'Magma Cube', fr: 'Cube de magma', group: 'monster', since: 0 },
  { id: 'ghast', en: 'Ghast', fr: 'Ghast', group: 'monster', since: 0 },
  { id: 'blaze', en: 'Blaze', fr: 'Blaze', group: 'monster', since: 0 },
  { id: 'witch', en: 'Witch', fr: 'Sorcière', group: 'monster', since: 0 },
  { id: 'phantom', en: 'Phantom', fr: 'Phantom', group: 'monster', since: 3 },
  { id: 'pillager', en: 'Pillager', fr: 'Pillard', group: 'monster', since: 3 },
  { id: 'vindicator', en: 'Vindicator', fr: 'Vindicateur', group: 'monster', since: 2 },
  { id: 'evoker', en: 'Evoker', fr: 'Évocateur', group: 'monster', since: 2 },
  { id: 'vex', en: 'Vex', fr: 'Vex', group: 'monster', since: 2 },
  { id: 'ravager', en: 'Ravager', fr: 'Ravageur', group: 'monster', since: 3 },
  { id: 'guardian', en: 'Guardian', fr: 'Gardien', group: 'monster', since: 1 },
  { id: 'elder_guardian', en: 'Elder Guardian', fr: "Gardien de l'Ancien", group: 'monster', since: 1 },
  { id: 'shulker', en: 'Shulker', fr: 'Shulker', group: 'monster', since: 2 },
  { id: 'piglin', en: 'Piglin', fr: 'Piglin', group: 'monster', since: 3, baby: true },
  { id: 'piglin_brute', en: 'Piglin Brute', fr: 'Piglin barbare', group: 'monster', since: 3 },
  { id: 'zombified_piglin', en: 'Zombified Piglin', fr: 'Piglin zombifié', group: 'monster', since: 3, baby: true },
  { id: 'hoglin', en: 'Hoglin', fr: 'Hoglin', group: 'monster', since: 3, baby: true },
  { id: 'zoglin', en: 'Zoglin', fr: 'Zoglin', group: 'monster', since: 3, baby: true },
  { id: 'warden', en: 'Warden', fr: 'Warden', group: 'monster', since: 4 },
  { id: 'breeze', en: 'Breeze', fr: 'Breeze', group: 'monster', since: 5 },
  { id: 'bogged', en: 'Bogged', fr: 'Marécageux', group: 'monster', since: 5 },
  { id: 'creaking', en: 'Creaking', fr: 'Grinceur', group: 'monster', since: 5 },
  { id: 'zombie_villager', en: 'Zombie Villager', fr: 'Zombie-villageois', group: 'monster', since: 0, baby: true },
  { id: 'wandering_trader', en: 'Wandering Trader', fr: 'Marchand ambulant', group: 'villager', since: 3 },
  { id: 'iron_golem', en: 'Iron Golem', fr: 'Golem de fer', group: 'golem', since: 0 },
  { id: 'snow_golem', en: 'Snow Golem', fr: 'Golem de neige', group: 'golem', since: 0 },
  { id: 'copper_golem', en: 'Copper Golem', fr: 'Golem de cuivre', group: 'golem', since: 5 },
  { id: 'minecart', en: 'Minecart', fr: 'Wagonnet', group: 'vehicle', since: 0, spawnable: false },
  {
    id: 'chest_minecart',
    en: 'Minecart with Chest',
    fr: 'Wagonnet avec coffre',
    group: 'vehicle',
    since: 0,
    spawnable: false,
  },
  {
    id: 'furnace_minecart',
    en: 'Minecart with Furnace',
    fr: 'Wagonnet avec fourneau',
    group: 'vehicle',
    since: 0,
    spawnable: false,
  },
  {
    id: 'tnt_minecart',
    en: 'Minecart with TNT',
    fr: 'Wagonnet avec TNT',
    group: 'vehicle',
    since: 0,
    spawnable: false,
  },
  {
    id: 'hopper_minecart',
    en: 'Minecart with Hopper',
    fr: 'Wagonnet avec entonnoir',
    group: 'vehicle',
    since: 0,
    spawnable: false,
  },
  { id: 'oak_boat', en: 'Oak Boat', fr: 'Bateau de chêne', group: 'vehicle', since: 0, spawnable: false },
  { id: 'arrow', en: 'Arrow', fr: 'Flèche', group: 'projectile', since: 0, spawnable: false },
  { id: 'snowball', en: 'Snowball', fr: 'Boule de neige', group: 'projectile', since: 0, spawnable: false },
  { id: 'egg', en: 'Thrown Egg', fr: 'Œuf lancé', group: 'projectile', since: 0, spawnable: false },
  { id: 'fireball', en: 'Fireball', fr: 'Boule de feu', group: 'projectile', since: 0, spawnable: false },
  { id: 'wither_skull', en: 'Wither Skull', fr: 'Crâne de wither', group: 'projectile', since: 0, spawnable: false },
  { id: 'trident', en: 'Trident', fr: 'Trident', group: 'projectile', since: 3, spawnable: false },
  {
    id: 'ender_pearl',
    en: 'Thrown Ender Pearl',
    fr: "Perle de l'Ender lancée",
    group: 'projectile',
    since: 0,
    spawnable: false,
  },
  { id: 'wind_charge', en: 'Wind Charge', fr: 'Charge de vent', group: 'projectile', since: 5, spawnable: false },
  {
    id: 'shulker_bullet',
    en: 'Shulker Bullet',
    fr: 'Projectile de shulker',
    group: 'projectile',
    since: 2,
    spawnable: false,
  },
  { id: 'llama_spit', en: 'Llama Spit', fr: 'Crachat de lama', group: 'projectile', since: 2, spawnable: false },
  { id: 'armor_stand', en: 'Armor Stand', fr: 'Porte-armure', group: 'decoration', since: 1, spawnable: false },
  { id: 'item_frame', en: 'Item Frame', fr: 'Cadre', group: 'decoration', since: 0, spawnable: false },
  {
    id: 'glow_item_frame',
    en: 'Glow Item Frame',
    fr: 'Cadre lumineux',
    group: 'decoration',
    since: 4,
    spawnable: false,
  },
  {
    id: 'painting',
    en: 'Painting',
    fr: 'Tableau',
    group: 'decoration',
    since: 0,
    spawnable: false,
    variants: [...one('variant', PAINTINGS_OLD), ...one('variant', PAINTINGS_NEW, () => 5)],
  },
  { id: 'end_crystal', en: 'End Crystal', fr: "Cristal de l'End", group: 'decoration', since: 0, spawnable: false },
  { id: 'leash_knot', en: 'Leash Knot', fr: 'Nœud de laisse', group: 'decoration', since: 0, spawnable: false },
  { id: 'ender_dragon', en: 'Ender Dragon', fr: 'Ender Dragon', group: 'boss', since: 0 },
  { id: 'wither', en: 'Wither', fr: 'Wither', group: 'boss', since: 0 },
  { id: 'allay', en: 'Allay', fr: 'Allay', group: 'other', since: 4 },
  { id: 'experience_orb', en: 'Experience Orb', fr: "Orbe d'expérience", group: 'other', since: 0, spawnable: false },
  { id: 'giant', en: 'Giant', fr: 'Géant', group: 'other', since: 0, spawnable: false },
]

const SPAWN_EGG_GROUPS: ReadonlySet<EntityGroup> = new Set(['animal', 'aquatic', 'monster', 'villager', 'golem'])

function addEntity(
  list: SpecList,
  mob: Mob,
  variant: string | null,
  props: Props | null,
  since: number,
  extra: Partial<SimSpec> = {},
): void {
  list.add({
    render: 'entity',
    id: mc(mob.id),
    type: 'entity',
    category: 'entities',
    en: mob.en,
    fr: mob.fr,
    since: Math.max(mob.since, since),
    variant,
    variantProps: props,
    entityGroup: mob.group,
    spawnable: mob.spawnable ?? true,
    ...extra,
  })
}

function addEntities(list: SpecList): void {
  for (const mob of MOBS) {
    const variants = mob.variants ?? []
    if (variants.length === 0) addEntity(list, mob, null, null, 0)
    for (const [variant, props, since] of variants) addEntity(list, mob, variant, props, since ?? 0)
  }
  const villager: Mob = { id: 'villager', en: 'Villager', fr: 'Villageois', group: 'villager', since: 0, baby: true }
  for (const type of VILLAGER_TYPES) {
    for (const profession of PROFESSIONS)
      addEntity(list, villager, `${type}.${profession}`, { type, profession }, FLATTENING)
  }
  for (const profession of LEGACY_PROFESSIONS)
    addEntity(list, villager, profession, { profession }, 0, { until: FLATTENING })
  const fish: Mob = { id: 'tropical_fish', en: 'Tropical Fish', fr: 'Poisson tropical', group: 'aquatic', since: 3 }
  for (const [pattern, body, colour] of NAMED_FISH) {
    const props = fishProps(pattern, body, colour)
    addEntity(list, fish, fishKey(props), props, 0, { fish: 'named' })
  }
  // Babies come last: a profile with includeBabies adds them.
  for (const mob of [...MOBS, villager]) {
    if (mob.baby !== true) continue
    const variants =
      mob.id === 'villager'
        ? [['plains.none', { type: 'plains', profession: 'none' }, FLATTENING] as const]
        : (mob.variants ?? [])
    if (variants.length === 0) addEntity(list, mob, 'baby', { baby: true }, 0, { baby: true })
    for (const [variant, props, since] of variants)
      addEntity(list, mob, `${variant}.baby`, { ...props, baby: true }, since ?? 0, { baby: true })
  }
}

function fishProps(pattern: number, body: number, colour: number): Props {
  return {
    pattern: FISH_PATTERNS[pattern] ?? 'kob',
    body_color: COLOUR_KEYS[body] ?? 'white',
    pattern_color: COLOUR_KEYS[colour] ?? 'white',
  }
}

const fishKey = (props: Props): string =>
  `${String(props.pattern)}.${String(props.body_color)}.${String(props.pattern_color)}`

function addSpawnEggs(list: SpecList): void {
  for (const mob of [
    ...MOBS,
    { id: 'villager', en: 'Villager', fr: 'Villageois', group: 'villager', since: 0 } satisfies Mob,
  ]) {
    if (!SPAWN_EGG_GROUPS.has(mob.group) || mob.spawnable === false) continue
    list.add({
      render: 'inventory',
      id: mc(`${mob.id}_spawn_egg`),
      type: 'item',
      category: 'items',
      en: `${mob.en} Spawn Egg`,
      fr: `Œuf d'apparition ${de(mob.fr.toLowerCase())}`,
      tabs: ['spawn_eggs'],
      since: mob.group === 'golem' ? Math.max(mob.since, 4) : mob.since,
    })
  }
}

// ---------------------------------------------------------------------------------------------
// The lists, built once on first use

let naturalList: readonly SimSpec[] | null = null
let otherFishList: readonly SimSpec[] | null = null
let fillerList: readonly SimSpec[] | null = null

/** Every element of the synthetic game, babies and named tropical fish included (~2,600 specs). */
export function naturalSpecs(): readonly SimSpec[] {
  if (naturalList !== null) return naturalList
  const list = new SpecList()
  inventory(list, 'blocks', 'building_blocks', 'block', BUILDING)
  addColours(list)
  addWoods(list)
  addStones(list)
  addCopper(list)
  inventory(list, 'blocks', 'natural_blocks', 'block', ORES)
  inventory(list, 'plants', 'natural_blocks', 'block', PLANTS)
  inventory(list, 'redstone', 'redstone_blocks', 'block', REDSTONE)
  addEquipment(list)
  inventory(list, 'items', 'ingredients', 'item', ITEMS)
  addVariantItems(list)
  addSpawnEggs(list)
  inventory(list, 'special', 'op_blocks', 'block', SPECIAL, { tabs: [] })
  inventory(list, 'other', 'natural_blocks', 'block', OTHER)
  addRetired(list)
  addBlockstates(list)
  addEntities(list)
  naturalList = list.specs.map((spec) =>
    spec.id === mc('sweet_berries') || spec.id === mc('glow_berries') ? { ...spec, type: 'item' } : spec,
  )
  return naturalList
}

/** The 3,050 tropical fish that are not named: a profile with `tropicalFish: all` renders them. */
export function otherFishSpecs(): readonly SimSpec[] {
  if (otherFishList !== null) return otherFishList
  const named = new Set(NAMED_FISH.map(([pattern, body, colour]) => fishKey(fishProps(pattern, body, colour))))
  const list = new SpecList()
  const fish: Mob = { id: 'tropical_fish', en: 'Tropical Fish', fr: 'Poisson tropical', group: 'aquatic', since: 3 }
  FISH_PATTERNS.forEach((_pattern, pattern) => {
    COLOUR_KEYS.forEach((_body, body) => {
      COLOUR_KEYS.forEach((_colour, colour) => {
        const props = fishProps(pattern, body, colour)
        if (!named.has(fishKey(props))) addEntity(list, fish, fishKey(props), props, 0, { fish: 'other' })
      })
    })
  })
  otherFishList = list.specs
  return otherFishList
}

/** Views of building blocks in every state (the huge library's padding): ~16,000 specs. */
export function fillerSpecs(): readonly SimSpec[] {
  if (fillerList !== null) return fillerList
  const list = new SpecList()
  const view = (
    name: string,
    en: string,
    fr: string,
    since: number,
    variants: readonly (readonly [string, Props])[],
  ): void => {
    for (const [variant, props] of variants)
      list.add({
        render: 'blockstate',
        id: mc(name),
        type: 'block',
        category: 'blockstates',
        en,
        fr,
        since,
        variant,
        variantProps: props,
      })
  }
  const product = (
    dimensions: readonly (readonly [string, readonly (readonly [string, string | number | boolean])[]])[],
  ): (readonly [string, Props])[] => {
    let rows: (readonly [string[], Record<string, string | number | boolean>])[] = [[[], {}]]
    for (const [dimension, values] of dimensions) {
      rows = rows.flatMap(([labels, props]) =>
        values.map(([label, value]) => [[...labels, label], { ...props, [dimension]: value }] as const),
      )
    }
    return rows.map(([labels, props]) => [labels.join('.'), props] as const)
  }
  const named = (values: readonly string[]): (readonly [string, string])[] =>
    values.map((value) => [value, value] as const)
  const flag = (off: string, on: string): (readonly [string, boolean])[] => [
    [off, false],
    [on, true],
  ]
  const stairs = product([
    ['facing', named(FACINGS)],
    ['half', named(['bottom', 'top'])],
    ['shape', named(['straight', 'inner_left', 'inner_right', 'outer_left', 'outer_right'])],
    ['waterlogged', flag('dry', 'waterlogged')],
  ])
  const trapdoors = product([
    ['facing', named(FACINGS)],
    ['half', named(['bottom', 'top'])],
    ['open', flag('closed', 'open')],
    ['waterlogged', flag('dry', 'waterlogged')],
    ['powered', flag('unpowered', 'powered')],
  ])
  const walls = product([
    ['north', named(['none', 'low', 'tall'])],
    ['east', named(['none', 'low', 'tall'])],
    ['south', named(['none', 'low', 'tall'])],
    ['west', named(['none', 'low', 'tall'])],
    ['up', flag('flat', 'post')],
  ])
  const doors = product([
    ['facing', named(FACINGS)],
    ['half', named(['lower', 'upper'])],
    ['hinge', named(['left', 'right'])],
    ['open', flag('closed', 'open')],
    ['powered', flag('unpowered', 'powered')],
  ])
  const fences = product([
    ['north', flag('n0', 'n1')],
    ['east', flag('e0', 'e1')],
    ['south', flag('s0', 's1')],
    ['west', flag('w0', 'w1')],
    ['waterlogged', flag('dry', 'waterlogged')],
  ])
  const wire = product([
    ['north', named(['none', 'side', 'up'])],
    ['east', named(['none', 'side', 'up'])],
    ['south', named(['none', 'side', 'up'])],
    ['west', named(['none', 'side', 'up'])],
    ['power', Array.from({ length: 16 }, (_, power) => [`power_${power}`, power] as const)],
  ])
  const buttons = product([
    ['face', named(['floor', 'wall', 'ceiling'])],
    ['facing', named(FACINGS)],
    ['powered', flag('unpowered', 'powered')],
  ])
  const gates = product([
    ['facing', named(FACINGS)],
    ['in_wall', flag('free', 'in_wall')],
    ['open', flag('closed', 'open')],
    ['powered', flag('unpowered', 'powered')],
  ])
  const woods = SPECIES.map(([species, en, fr, since]) => [species, en, fr, since] as const)
  for (const [species, en, fr, since] of woods)
    view(`${species}_stairs`, `${en} Stairs`, `Escalier ${de(fr)}`, since, stairs)
  for (const [material, en, fr, since, shapes] of STONES)
    if (shapes.length > 1) view(`${material}_stairs`, `${en} Stairs`, `Escalier ${de(fr)}`, since, stairs)
  for (const [material, en, fr, since, shapes] of STONES)
    if (shapes.length > 2) view(`${material}_wall`, `${en} Wall`, `Muret ${de(fr)}`, Math.max(since, 3), walls)
  for (const [species, en, fr, since] of woods)
    view(`${species}_trapdoor`, `${en} Trapdoor`, `Trappe ${de(fr)}`, since, trapdoors)
  for (const [species, en, fr, since] of woods) view(`${species}_door`, `${en} Door`, `Porte ${de(fr)}`, since, doors)
  for (const [species, en, fr, since] of woods)
    view(`${species}_fence`, `${en} Fence`, `Barrière ${de(fr)}`, since, fences)
  for (const [species, en, fr, since] of woods)
    view(`${species}_fence_gate`, `${en} Fence Gate`, `Portillon ${de(fr)}`, since, gates)
  for (const [species, en, fr, since] of woods)
    view(`${species}_button`, `${en} Button`, `Bouton ${de(fr)}`, since, buttons)
  view('glass_pane', 'Glass Pane', 'Vitre', 0, fences)
  for (const [colour, en, masculine] of COLOURS)
    view(`${colour}_stained_glass_pane`, `${en} Stained Glass Pane`, `Vitre ${masculine}`, FLATTENING, fences)
  view('redstone_wire', 'Redstone Wire', 'Fil de redstone', 0, wire)
  const rotations = Array.from({ length: 16 }, (_, rotation) => [`rotation_${rotation}`, rotation] as const)
  const signs = product([
    ['rotation', rotations],
    ['waterlogged', flag('dry', 'waterlogged')],
  ])
  const wallSigns = product([
    ['facing', named(FACINGS)],
    ['waterlogged', flag('dry', 'waterlogged')],
  ])
  const hangingSigns = product([
    ['rotation', rotations],
    ['attached', flag('free', 'attached')],
    ['waterlogged', flag('dry', 'waterlogged')],
  ])
  for (const [species, en, fr, since] of woods) view(`${species}_sign`, `${en} Sign`, `Panneau ${de(fr)}`, since, signs)
  for (const [species, en, fr, since] of woods)
    view(`${species}_wall_sign`, `${en} Wall Sign`, `Panneau mural ${de(fr)}`, since, wallSigns)
  for (const [species, en, fr, since] of woods)
    view(
      `${species}_hanging_sign`,
      `${en} Hanging Sign`,
      `Panneau suspendu ${de(fr)}`,
      Math.max(since, 5),
      hangingSigns,
    )
  const banners = product([['rotation', rotations]])
  const wallBanners = product([['facing', named(FACINGS)]])
  const beds = product([
    ['facing', named(FACINGS)],
    ['part', named(['foot', 'head'])],
    ['occupied', flag('free', 'occupied')],
  ])
  const candles = product([
    ['candles', [1, 2, 3, 4].map((count) => [`candles_${count}`, count] as const)],
    ['lit', flag('unlit', 'lit')],
    ['waterlogged', flag('dry', 'waterlogged')],
  ])
  view('candle', 'Candle', 'Bougie', 4, candles)
  for (const [colour, en, masculine, feminine] of COLOURS) {
    view(`${colour}_banner`, `${en} Banner`, `Bannière ${feminine}`, FLATTENING, banners)
    view(`${colour}_wall_banner`, `${en} Wall Banner`, `Bannière murale ${feminine}`, FLATTENING, wallBanners)
    view(`${colour}_bed`, `${en} Bed`, `Lit ${masculine}`, FLATTENING, beds)
    view(`${colour}_candle`, `${en} Candle`, `Bougie ${feminine}`, 4, candles)
  }
  const bulbs = product([
    ['lit', flag('unlit', 'lit')],
    ['powered', flag('unpowered', 'powered')],
  ])
  for (const waxed of [false, true]) {
    for (const [stage, stageEn, stageFr] of COPPER_STAGES) {
      const prefix = `${waxed ? 'waxed_' : ''}${stage === '' ? '' : `${stage}_`}`
      const label = (shape: string): string => `${waxed ? 'Waxed ' : ''}${stageEn}${shape}`
      const suffix = `${stageFr}${waxed ? ' ciré' : ''}`
      view(`${prefix}cut_copper_stairs`, label('Cut Copper Stairs'), `Escalier en cuivre taillé${suffix}`, 4, stairs)
      view(`${prefix}copper_door`, label('Copper Door'), `Porte en cuivre${suffix}`, 5, doors)
      view(`${prefix}copper_trapdoor`, label('Copper Trapdoor'), `Trappe en cuivre${suffix}`, 5, trapdoors)
      view(`${prefix}copper_bulb`, label('Copper Bulb'), `Ampoule en cuivre${suffix}`, 5, bulbs)
    }
  }
  fillerList = list.specs
  return fillerList
}

// ---------------------------------------------------------------------------------------------
// Which specs a collection renders

export interface SpecChoice {
  /** Tropical fish beyond the named ones, at most this many (profile `all`); all of them when absent. */
  readonly otherFish?: number
  /** Padding views, at most this many; none when absent. */
  readonly filler?: number
}

/** True when the element exists in the game at this era. */
export function existsAt(spec: SimSpec, era: number): boolean {
  if (era < spec.since) return false
  if (spec.until === null || era < spec.until) return true
  return spec.back !== null && era >= spec.back
}

function profileKeeps(spec: SimSpec, profile: CollectionProfile): boolean {
  const include = profile.include
  if (spec.render === 'inventory' && !include.inventory) return false
  if (spec.render === 'blockstate' && !include.blockstate) return false
  if (spec.render === 'entity' && !include.entity) return false
  if (include.categories !== 'all' && !include.categories.includes(spec.category)) return false
  if (spec.baby && !include.includeBabies) return false
  if (spec.fish === 'named' && include.tropicalFish === 'none') return false
  if (spec.fish === 'other' && include.tropicalFish !== 'all') return false
  return true
}

/** What a collection with this profile renders at a version, in a stable order. */
export function specsAt(version: string, profile: CollectionProfile, choice: SpecChoice = {}): SimSpec[] {
  const era = eraOf(version)
  const keep = (spec: SimSpec): boolean => existsAt(spec, era) && profileKeeps(spec, profile)
  const specs = naturalSpecs().filter(keep)
  if (profile.include.tropicalFish === 'all') {
    const fish = otherFishSpecs().filter(keep)
    specs.push(...(choice.otherFish === undefined ? fish : fish.slice(0, Math.max(0, choice.otherFish))))
  }
  if (choice.filler !== undefined && choice.filler > 0)
    specs.push(...fillerSpecs().filter(keep).slice(0, choice.filler))
  return specs
}

// ---------------------------------------------------------------------------------------------
// What changes between versions (deterministic from the key)

/** Eras where some images change: ~2 % of the elements each, and ~2 % more change their source fingerprint only. */
const CHANGE_ERAS = [6, 7, 8, 9]

/** The image changes at this era (the update compares different pixels). */
export function imageChangesAt(spec: SimSpec, era: number): boolean {
  if (!CHANGE_ERAS.includes(era) || era <= spec.since) return false
  return fmix(fnv(spec.key) ^ Math.imul(era, 0x27d4eb2d)) % 50 === 0
}

/** The source fingerprint changes at this era (it does whenever the image does). */
export function fingerprintChangesAt(spec: SimSpec, era: number): boolean {
  if (imageChangesAt(spec, era)) return true
  if (!CHANGE_ERAS.includes(era) || era <= spec.since) return false
  return fmix(fnv(spec.key) ^ Math.imul(era, 0x165667b1)) % 50 === 1
}

function epochOf(spec: SimSpec, era: number, changes: (spec: SimSpec, era: number) => boolean): number {
  let epoch = 0
  for (const at of CHANGE_ERAS) if (at <= era && changes(spec, at)) epoch += 1
  return epoch
}

export const imageEpoch = (spec: SimSpec, era: number): number => epochOf(spec, era, imageChangesAt)
export const fingerprintEpoch = (spec: SimSpec, era: number): number => epochOf(spec, era, fingerprintChangesAt)

/** Creative tabs at an era: the legacy names before 1.19.3. */
const LEGACY_TABS: Readonly<Record<string, string>> = {
  building_blocks: 'buildingBlocks',
  colored_blocks: 'decorations',
  natural_blocks: 'decorations',
  functional_blocks: 'decorations',
  redstone_blocks: 'redstone',
  tools_and_utilities: 'tools',
  combat: 'combat',
  food_and_drinks: 'food',
  ingredients: 'materials',
  spawn_eggs: 'misc',
}

export function tabsAt(spec: SimSpec, era: number): string[] {
  if (era >= MODERN_TABS) return [...spec.tabs]
  return [...new Set(spec.tabs.flatMap((tab) => (LEGACY_TABS[tab] === undefined ? [] : [LEGACY_TABS[tab]])))]
}
