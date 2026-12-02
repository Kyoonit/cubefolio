// Categories of the elements of a collection (docs/ASSET_FORMAT.md, A.3): the rules in their order,
// the sticky category (given once, then kept), and the manual corrections of
// METADATA/category-overrides.json, which win over everything. Each decision says where it comes
// from, for the report. The rules are pure; readCategoryOverridesFile only reads.
import { readFile } from 'node:fs/promises'
import {
  type AssetCategory,
  type CategoryOverride,
  type CategoryOverrides,
  CategoryOverridesSchema,
  type InventoryEntry,
  metadataFilePath,
  parseLibraryFile,
  type RenderType,
} from '@mas/contracts'
import { safeJoin } from '../platform/safePath.ts'

/** The rules of A.3, in their order: the first that applies wins. */
export const CATEGORY_RULES = [
  { order: 1, id: 'entity-render', category: 'entities', text: 'entity render' },
  { order: 2, id: 'blockstate-render', category: 'blockstates', text: 'block view' },
  { order: 3, id: 'operator', category: 'special', text: 'item of the operator tab' },
  { order: 3, id: 'spawn-egg', category: 'special', text: 'spawn egg' },
  { order: 3, id: 'not-in-creative', category: 'special', text: 'item absent from the creative inventory' },
  { order: 4, id: 'redstone-tab', category: 'redstone', text: 'item of the redstone creative tab' },
  { order: 5, id: 'plant', category: 'plants', text: 'block item whose block is a plant' },
  { order: 6, id: 'equipment', category: 'equipment', text: 'item that wears out or is worn, not a block' },
  { order: 7, id: 'block-item', category: 'blocks', text: 'other block item' },
  { order: 8, id: 'item', category: 'items', text: 'other item' },
  { order: 9, id: 'none', category: 'other', text: 'no rule applies' },
] as const satisfies readonly { order: number; id: string; category: AssetCategory; text: string }[]

export type CategoryRule = (typeof CATEGORY_RULES)[number]
export type CategoryRuleId = CategoryRule['id']

const RULES = new Map<CategoryRuleId, CategoryRule>(CATEGORY_RULES.map((rule) => [rule.id, rule]))

function rule(id: CategoryRuleId): CategoryRule {
  return RULES.get(id) as CategoryRule
}

/**
 * The redstone creative tab as the agents name it: `redstone` (the tab's language id, 1.8 to 1.16)
 * and `minecraft:redstone_blocks` (registry id, from 1.19.3).
 */
export const REDSTONE_TABS: readonly string[] = ['redstone', 'minecraft:redstone_blocks']

/** A spawn egg: `minecraft:spawn_egg` before 1.13 (one item, one variant per entity), `<entity>_spawn_egg` after. */
export function isSpawnEgg(id: string): boolean {
  const path = id.slice(id.indexOf(':') + 1)
  return path === 'spawn_egg' || path.endsWith('_spawn_egg')
}

/**
 * The rule of A.3 that applies to an enumerated element rendered this way. Rules 3 to 8 are for
 * items (inventory icons of `item` entries); an inventory icon of another kind of entry falls in
 * `other` (rule 9), which the report flags as an anomaly.
 */
export function categoryRuleFor(
  entry: Pick<InventoryEntry, 'kind' | 'id' | 'isBlock' | 'creative' | 'traits'>,
  render: RenderType,
): CategoryRule {
  if (render === 'entity') return rule('entity-render')
  if (render === 'blockstate') return rule('blockstate-render')
  if (entry.kind !== 'item') return rule('none')
  const traits = new Set<string>(entry.traits)
  if (traits.has('operator')) return rule('operator')
  if (isSpawnEgg(entry.id)) return rule('spawn-egg')
  if (!entry.creative.in) return rule('not-in-creative')
  if (entry.creative.tabs.some((tab) => REDSTONE_TABS.includes(tab))) return rule('redstone-tab')
  if (entry.isBlock && traits.has('plant')) return rule('plant')
  if (!entry.isBlock && (traits.has('damageable') || traits.has('wearable'))) return rule('equipment')
  if (entry.isBlock) return rule('block-item')
  return rule('item')
}

export type CategorySource = 'rule' | 'sticky' | 'override'

/** The category of one element and why. */
export interface CategoryDecision {
  readonly key: string
  readonly category: AssetCategory
  /** override: METADATA/category-overrides.json; sticky: the previous index; rule: A.3. */
  readonly source: CategorySource
  /** The rule of A.3 that applies today (also when the sticky category or an override wins). */
  readonly rule: CategoryRule
  /** The category of the previous index, or null for a new element. */
  readonly previous: AssetCategory | null
  /** The correction applied, or null. */
  readonly override: CategoryOverride | null
}

export interface CategoryContext {
  /** The key of the element (B.2), which the overrides and the previous index use. */
  readonly key: string
  /** Its category in the previous index of the collection; null or absent for a new element. */
  readonly previous?: AssetCategory | null
  /** METADATA/category-overrides.json, when the collection has one. */
  readonly overrides?: CategoryOverrides | null
}

/**
 * The category of an element (A.3): a correction of category-overrides.json wins over everything;
 * otherwise the category of the previous index is kept (sticky: paths never move); otherwise the
 * first rule that applies.
 */
export function decideCategory(
  entry: Pick<InventoryEntry, 'kind' | 'id' | 'isBlock' | 'creative' | 'traits'>,
  render: RenderType,
  context: CategoryContext,
): CategoryDecision {
  const applied = categoryRuleFor(entry, render)
  const previous = context.previous ?? null
  const override = context.overrides?.overrides[context.key] ?? null
  if (override !== null) {
    return { key: context.key, category: override.category, source: 'override', rule: applied, previous, override }
  }
  if (previous !== null) {
    return { key: context.key, category: previous, source: 'sticky', rule: applied, previous, override: null }
  }
  return { key: context.key, category: applied.category, source: 'rule', rule: applied, previous, override: null }
}

/** A correction as the report lists it (libraryReport.ts, `categoryOverrides`). */
export interface AppliedCategoryOverride {
  readonly key: string
  readonly from: AssetCategory
  readonly to: AssetCategory
  readonly note: string | null
  readonly at: string
}

/**
 * The line of the report for a decision taken by a correction that changes the category: `from` is
 * what the element would have had without it (the sticky category, otherwise the rule). Null when no
 * correction applies or when it changes nothing.
 */
export function appliedOverride(decision: CategoryDecision): AppliedCategoryOverride | null {
  if (decision.override === null) return null
  const from = decision.previous ?? decision.rule.category
  if (from === decision.category) return null
  return { key: decision.key, from, to: decision.category, note: decision.override.note, at: decision.override.at }
}

/** True for the error of a file that does not exist. */
function isMissingFile(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
}

/**
 * METADATA/category-overrides.json of a collection folder, or null when the collection has none.
 * Throws a FormatVersionError or a ZodError for a file that is not a valid 1.x.
 */
export async function readCategoryOverridesFile(collectionDir: string): Promise<CategoryOverrides | null> {
  let text: string
  try {
    text = await readFile(safeJoin(collectionDir, metadataFilePath('categoryOverrides')), 'utf8')
  } catch (error) {
    if (isMissingFile(error)) return null
    throw error
  }
  const value: unknown = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)
  return parseLibraryFile(CategoryOverridesSchema, value, 'categoryOverrides')
}
