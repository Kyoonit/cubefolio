// index.json of an export (C.2): the format of part B, holding only the elements exported, with the
// path, the dimensions and the hashes of the exported images, counts computed again and the names
// cut to the profile's languages (en_us always kept). Nothing that the library's index does not have
// is added. The `sources` of a library index 1.1 and each element's `source` are kept (D-211, I-10):
// the export is 1.1 exactly when the library's index is, so an export of a collection rendered by
// the game alone stays 1.0, byte for byte.
import type {
  AssetImageFacts,
  AssetIndex,
  AssetRecord,
  ExportInclude,
  ExportScope,
  Generator,
  SpriteGrouping,
  SpriteSheetSettings,
} from '@mas/contracts'
import { buildAssetIndex } from '../library/indexBuilder.ts'

export interface AssetSelection {
  /** The elements exported, in the order of the index. */
  readonly assets: readonly AssetRecord[]
  /** Keys of a `keys` scope that the index does not hold. */
  readonly unknownKeys: readonly string[]
  /** Elements of the scope that the profile's filters leave out. */
  readonly leftOut: number
}

/** True when the profile's filters keep the element (C.1: `removed` only when asked). */
export function includedByProfile(record: AssetRecord, include: ExportInclude): boolean {
  if (include.types !== null && !include.types.includes(record.type)) return false
  if (include.renders !== null && !include.renders.includes(record.render)) return false
  if (include.categories !== null && !include.categories.includes(record.category)) return false
  if (!include.statuses.includes(record.status)) return false
  return include.variants || record.variant === null
}

/** The elements of the scope that the profile keeps, in the order of the index. */
export function selectAssets(
  assets: readonly AssetRecord[],
  include: ExportInclude,
  scope: ExportScope,
): AssetSelection {
  let inScope: readonly AssetRecord[] = assets
  let unknownKeys: string[] = []
  if (scope.kind === 'categories') {
    const categories = new Set<string>(scope.categories)
    inScope = assets.filter((record) => categories.has(record.category))
  } else if (scope.kind === 'keys') {
    const keys = new Set(scope.keys)
    const known = new Set(assets.map((record) => record.key))
    unknownKeys = [...keys].filter((key) => !known.has(key))
    inScope = assets.filter((record) => keys.has(record.key))
  }
  const selected = inScope.filter((record) => includedByProfile(record, include))
  return { assets: selected, unknownKeys, leftOut: inScope.length - selected.length }
}

/** Names of the languages asked (null: all of them), en_us always kept. */
export function exportedNames(names: AssetRecord['names'], languages: readonly string[] | null): AssetRecord['names'] {
  if (languages === null) return names
  const kept: Record<string, string> = { en_us: names.en_us }
  for (const language of languages) {
    const name = names[language]
    if (name !== undefined) kept[language] = name
  }
  return kept as AssetRecord['names']
}

/** The record of an exported element: its exported path, the facts of its exported image, its names. */
export function exportedRecord(
  record: AssetRecord,
  path: string,
  facts: AssetImageFacts,
  languages: readonly string[] | null,
): AssetRecord {
  return {
    ...record,
    names: exportedNames(record.names, languages),
    path,
    width: facts.width,
    height: facts.height,
    contentBox: facts.contentBox,
    transparent: facts.transparent,
    sha256: facts.sha256,
    pixelHash: facts.pixelHash,
  }
}

/**
 * The exported index: the collection, the render settings and the sources of the library's index,
 * the records exported, counts computed again, canonical order. The sources are listed whole even
 * when the elements exported name only some of them: they are the collection's environment. Throws a
 * ZodError for an invalid index.
 */
export function buildExportIndex(
  source: Pick<AssetIndex, 'collection' | 'render' | 'sources'>,
  records: readonly AssetRecord[],
  generator: Generator,
  at: Date,
): AssetIndex {
  return buildAssetIndex({
    collection: source.collection,
    generator,
    generatedAt: at,
    render: source.render,
    ...(source.sources === undefined ? {} : { sources: source.sources }),
    assets: records,
  })
}

/** Series of sprite sheets an element goes to (D-96). */
export function spriteGroup(record: Pick<AssetRecord, 'render' | 'type'>, groupBy: SpriteGrouping): string {
  if (groupBy === 'render') return record.render
  if (groupBy === 'type') return record.type
  return 'all'
}

/** Number of sprite sheets for these elements: per series, ceil(tiles / tiles per sheet). */
export function spriteSheetCount(
  records: readonly Pick<AssetRecord, 'render' | 'type'>[],
  settings: SpriteSheetSettings,
): number {
  const perSheet = settings.columns * Math.max(1, Math.floor(settings.maxSheetSize / settings.tile))
  const tiles = new Map<string, number>()
  for (const record of records) {
    const group = spriteGroup(record, settings.groupBy)
    tiles.set(group, (tiles.get(group) ?? 0) + 1)
  }
  let sheets = 0
  for (const count of tiles.values()) sheets += Math.ceil(count / perSheet)
  return sheets
}
