/* eslint-disable mas/filename-case -- the SDK documentation names this example hemisphere-sd.ts */
// Example: the Shopping District lists of the Hemisphere launcher, built from a MAS export of
// profile sprites-64 with @mas/sdk alone (docs/ASSET_FORMAT.md, D.5). It does not change the
// launcher's repository: it shows how its build script can read an export.
//
//   node packages/sdk/examples/hemisphere-sd.ts <export folder> <output folder>
//
// Writes, in the output folder:
//   items.json + items.png          inventory icons: { game, tile, columns, items: [{ id, name, tab, stack, tile }] }
//   creatures.json + creatures.png  entity portraits of the groups the launcher sells (same shape)
// The PNG files are copies of the export's sheets (sheets/inventory-0.png, sheets/entity-0.png), and
// `tile` is the number of the tile in that sheet, as sheets/sprites.json gives it.
//
// What comes from the index: names, creative tabs and their order (creative.tabs), the order of the
// creative inventory (creative.order), stack sizes (maxStackSize), entity groups (entity.group) and
// variants. What the launcher decides is in EXAMPLE_LAUNCHER_RULES below.
import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { type Asset, type Library, openLibrary, type ResolvedSpriteSheet, type ResolvedSpriteSheets } from '@mas/sdk'

/** Business rules of the launcher. They belong to the launcher, never to MAS (D.5). */
export interface LauncherRules {
  /** Ids the launcher never lists. */
  readonly excludedIds: readonly string[]
  /** Creative tabs the launcher does not show: an item listed in these tabs only is left out. */
  readonly hiddenTabs: readonly string[]
  /** Tab of the items that are in no creative tab at all (outside the creative inventory). */
  readonly fallbackTab: string
  /** Ids whose variants all show the image of the item without variant. */
  readonly sharedImageIds: readonly string[]
  /** Lists removed elements (status `removed`) too. */
  readonly includeRemoved: boolean
  /** Entity groups the launcher sells, and the launcher tab of each. */
  readonly creatureTabs: Readonly<Record<string, string>>
  /** Only entities that can be spawned (`entity.spawnable`). */
  readonly spawnableCreaturesOnly: boolean
  /** Stack size of a creature in the launcher. */
  readonly creatureStack: number
  /** Launcher id of an inventory icon. */
  readonly itemId: (asset: Asset) => string
  /** Launcher id of a creature: `entity:<name>` is a convention of the launcher (D.5). */
  readonly creatureId: (asset: Asset) => string
}

/**
 * EXAMPLE PARAMETERS, NOT A RULE OF MAS. They imitate what the launcher's own build script decides
 * (items it does not sell, variants that share an image, the tab of the items outside the creative
 * inventory, the creatures it sells). A real launcher keeps its own values in its own repository.
 */
export const EXAMPLE_LAUNCHER_RULES: LauncherRules = {
  excludedIds: [
    'minecraft:air',
    'minecraft:barrier',
    'minecraft:chain_command_block',
    'minecraft:command_block',
    'minecraft:command_block_minecart',
    'minecraft:debug_stick',
    'minecraft:jigsaw',
    'minecraft:knowledge_book',
    'minecraft:light',
    'minecraft:repeating_command_block',
    'minecraft:structure_block',
    'minecraft:structure_void',
  ],
  hiddenTabs: ['minecraft:op_blocks'],
  fallbackTab: 'other',
  sharedImageIds: ['minecraft:enchanted_book', 'minecraft:goat_horn'],
  includeRemoved: false,
  creatureTabs: {
    animal: 'creatures',
    aquatic: 'creatures',
    monster: 'creatures',
    villager: 'creatures',
    golem: 'creatures',
  },
  spawnableCreaturesOnly: true,
  creatureStack: 1,
  itemId: (asset) => (asset.variant === null ? asset.id : `${asset.id}#${asset.variant}`),
  creatureId: (asset) =>
    `entity:${asset.id.slice(asset.id.indexOf(':') + 1)}${asset.variant === null ? '' : `#${asset.variant}`}`,
}

/** One entry of a launcher list. */
export interface LauncherItem {
  readonly id: string
  readonly name: string
  readonly tab: string
  readonly stack: number
  /** Number of the tile in the sheet, left to right then top to bottom. */
  readonly tile: number
}

/** A list in the form the launcher reads. */
export interface LauncherList {
  /** Version of Minecraft of the collection. */
  readonly game: string
  /** Side of a tile in pixels. */
  readonly tile: number
  /** Tiles per row of the sheet. */
  readonly columns: number
  readonly items: readonly LauncherItem[]
}

/** A list and the sheet its tiles are on (absolute path of the export's PNG). */
export interface LauncherSheet {
  readonly list: LauncherList
  readonly sheet: string
}

export interface HemisphereSd {
  readonly items: LauncherSheet
  /** null when the export holds no entity portrait sheet. */
  readonly creatures: LauncherSheet | null
}

/** A problem of the export for this example, with what to do. */
export class HemisphereSdError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'HemisphereSdError'
  }
}

/** Output files, in the output folder. */
export const OUTPUT_FILES = {
  items: { list: 'items.json', sheet: 'items.png' },
  creatures: { list: 'creatures.json', sheet: 'creatures.png' },
} as const

/** The only sheet of a group; null when the export has none, an error when the group needs several. */
function sheetOf(sheets: ResolvedSpriteSheets, group: string): { sheet: ResolvedSpriteSheet; position: number } | null {
  const positions = sheets.sheets.flatMap((sheet, position) => (sheet.group === group ? [position] : []))
  const position = positions[0]
  if (position === undefined) return null
  if (positions.length > 1) {
    throw new HemisphereSdError(
      `the ${group} tiles are spread over ${String(positions.length)} sheets; the launcher reads one sheet per list: ` +
        'export with a larger maxSheetSize (sprites-64 allows 4096 tiles a sheet)',
    )
  }
  const sheet = sheets.sheets[position]
  return sheet === undefined ? null : { sheet, position }
}

function tileOf(sheets: ResolvedSpriteSheets, asset: Asset, position: number): number | undefined {
  const sprite = sheets.sprites[asset.key]
  return sprite !== undefined && sprite.sheet === position ? sprite.index : undefined
}

/** Order of the creative inventory (creative.order), elements without one after; otherwise index order. */
function byCreativeOrder(a: Asset, b: Asset): number {
  const orderA = a.creative?.order ?? null
  const orderB = b.creative?.order ?? null
  if (orderA === null || orderB === null) return orderA === orderB ? 0 : orderA === null ? 1 : -1
  return orderA - orderB
}

function itemList(lib: Library, sheets: ResolvedSpriteSheets, position: number, rules: LauncherRules): LauncherItem[] {
  const excluded = new Set(rules.excludedIds)
  const hidden = new Set(rules.hiddenTabs)
  const shared = new Set(rules.sharedImageIds)
  const icons = lib
    .filter({ render: 'inventory', status: rules.includeRemoved ? undefined : 'active' })
    .toSorted(byCreativeOrder)
  const items: LauncherItem[] = []
  for (const icon of icons) {
    if (excluded.has(icon.id)) continue
    const tabs = icon.creative?.tabs ?? []
    const shown = tabs.filter((tab) => !hidden.has(tab))
    if (tabs.length > 0 && shown.length === 0) continue
    const base = shared.has(icon.id) && icon.variant !== null ? lib.icon(icon.id) : undefined
    const tile = (base === undefined ? undefined : tileOf(sheets, base, position)) ?? tileOf(sheets, icon, position)
    if (tile === undefined) throw new HemisphereSdError(`${icon.key} has no tile on the inventory sheet`)
    if (icon.maxStackSize === null) throw new HemisphereSdError(`${icon.key} has no maxStackSize`)
    items.push({
      id: rules.itemId(icon),
      name: icon.name,
      tab: shown[0] ?? rules.fallbackTab,
      stack: icon.maxStackSize,
      tile,
    })
  }
  return items
}

function creatureList(
  lib: Library,
  sheets: ResolvedSpriteSheets,
  position: number,
  rules: LauncherRules,
): LauncherItem[] {
  const portraits = lib.filter({
    render: 'entity',
    entityGroup: Object.keys(rules.creatureTabs),
    status: rules.includeRemoved ? undefined : 'active',
  })
  const items: LauncherItem[] = []
  for (const portrait of portraits) {
    const entity = portrait.entity
    if (entity === null || entity.camera !== 'default') continue
    if (rules.spawnableCreaturesOnly && !entity.spawnable) continue
    const tile = tileOf(sheets, portrait, position)
    if (tile === undefined) throw new HemisphereSdError(`${portrait.key} has no tile on the entity sheet`)
    const tab = rules.creatureTabs[entity.group] ?? rules.fallbackTab
    items.push({ id: rules.creatureId(portrait), name: portrait.name, tab, stack: rules.creatureStack, tile })
  }
  return items
}

/** Builds the launcher lists from an export of profile sprites-64 (or any export with sheets grouped by render). */
export async function buildHemisphereSd(
  dir: string,
  rules: LauncherRules = EXAMPLE_LAUNCHER_RULES,
): Promise<HemisphereSd> {
  const lib = await openLibrary(dir)
  const sheets = await lib.sprites()
  if (sheets === null) {
    throw new HemisphereSdError(
      `${lib.dir} holds no sprite sheets (sheets/sprites.json). Export the collection with the sprites-64 profile ` +
        `first: mas export run --collection ${lib.collection.id} --profile sprites-64 --out <folder>`,
    )
  }
  const inventory = sheetOf(sheets, 'inventory')
  if (inventory === null) {
    throw new HemisphereSdError(
      `${lib.dir} has no inventory sheet: export with sheets grouped by render (groupBy "render", as sprites-64 does)`,
    )
  }
  const list = (items: readonly LauncherItem[]): LauncherList => ({
    game: lib.minecraftVersion,
    tile: sheets.tile,
    columns: sheets.columns,
    items,
  })
  const entity = sheetOf(sheets, 'entity')
  return {
    items: { list: list(itemList(lib, sheets, inventory.position, rules)), sheet: inventory.sheet.absolutePath },
    creatures:
      entity === null
        ? null
        : { list: list(creatureList(lib, sheets, entity.position, rules)), sheet: entity.sheet.absolutePath },
  }
}

/** Builds the lists and writes them, with copies of their sheets, in `outDir` (created if needed). */
export async function writeHemisphereSd(
  dir: string,
  outDir: string,
  rules: LauncherRules = EXAMPLE_LAUNCHER_RULES,
): Promise<{ readonly result: HemisphereSd; readonly files: readonly string[] }> {
  const source = path.resolve(dir)
  const out = path.resolve(outDir)
  const back = path.relative(source, out)
  if (back === '' || (!back.startsWith('..') && !path.isAbsolute(back))) {
    throw new HemisphereSdError(`write the lists outside the export: ${out} is inside ${source}`)
  }
  const result = await buildHemisphereSd(source, rules)
  await mkdir(out, { recursive: true })
  const files: string[] = []
  const parts = [
    [OUTPUT_FILES.items, result.items],
    [OUTPUT_FILES.creatures, result.creatures],
  ] as const
  for (const [names, part] of parts) {
    if (part === null) continue
    const list = path.join(out, names.list)
    const sheet = path.join(out, names.sheet)
    await writeFile(list, `${JSON.stringify(part.list, null, 2)}\n`)
    await copyFile(part.sheet, sheet)
    files.push(list, sheet)
  }
  return { result, files }
}

async function main(args: readonly string[]): Promise<number> {
  const [dir, outDir] = args
  if (args.length !== 2 || dir === undefined || outDir === undefined) {
    console.error('usage: node packages/sdk/examples/hemisphere-sd.ts <export folder> <output folder>')
    return 2
  }
  try {
    const { result, files } = await writeHemisphereSd(dir, outDir)
    const creatures = result.creatures === null ? 0 : result.creatures.list.items.length
    console.log(
      `Minecraft ${result.items.list.game}: ${String(result.items.list.items.length)} items, ${String(creatures)} creatures`,
    )
    for (const file of files) console.log(`  ${file}`)
    return 0
  } catch (error) {
    console.error(`hemisphere-sd: ${error instanceof Error ? error.message : String(error)}`)
    return 1
  }
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2))
