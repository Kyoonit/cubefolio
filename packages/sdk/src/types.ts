// Public types of the formats this SDK reads (docs/ASSET_FORMAT.md, parts B and C), written by hand
// so that the SDK depends on nothing (D-95). A test checks that the types of @mas/contracts, which
// writes these files, are assignable to them.
//
// Enumerations are open: a value this SDK does not know is read as is (B.3: a consumer treats an
// unknown `category` or `entity.group` as `other`). The lists of known values are exported below.

/** `string & {}` keeps the known values in editor completion while any text is accepted. */
type Open<Known extends string> = Known | (string & {})

/** Known values of each enumeration in format 1.0, in the order of docs/ASSET_FORMAT.md. */
export const ASSET_TYPES = ['block', 'item', 'entity'] as const
export const RENDER_TYPES = ['inventory', 'blockstate', 'entity'] as const
export const ASSET_CATEGORIES = [
  'entities',
  'blockstates',
  'special',
  'redstone',
  'plants',
  'equipment',
  'blocks',
  'items',
  'other',
] as const
export const ASSET_STATUSES = ['active', 'removed'] as const
export const ENTITY_GROUPS = [
  'animal',
  'aquatic',
  'monster',
  'villager',
  'golem',
  'vehicle',
  'projectile',
  'decoration',
  'boss',
  'other',
] as const
export const CAMERA_PRESETS = ['default', 'front', 'side', 'back'] as const
/**
 * Known kinds of source in format 1.1 (B.1, D-211): the game, a resource pack, and since wave U6B a
 * Fabric mod (`mod`, D-224, SDK 1.3.0). The list stays open: read an unknown kind as a source.
 */
export const ASSET_SOURCE_KINDS = ['game', 'resource-pack', 'mod'] as const
/** Id of the game's own source, the client jar of the collection's version (B.1). */
export const GAME_SOURCE_ID = 'minecraft'

/** Nature of an element: an item of a block is a `block`. */
export type AssetType = Open<(typeof ASSET_TYPES)[number]>
/** Kind of render: inventory icon, block view, entity portrait. */
export type RenderType = Open<(typeof RENDER_TYPES)[number]>
/** Category of A.3 (extensible by a minor: treat an unknown value as `other`). */
export type AssetCategory = Open<(typeof ASSET_CATEGORIES)[number]>
/** `removed`: the element no longer exists in the collection's version; its image is kept. */
export type AssetStatus = Open<(typeof ASSET_STATUSES)[number]>
/** Group of an entity (extensible by a minor: treat an unknown value as `other`). */
export type EntityGroup = Open<(typeof ENTITY_GROUPS)[number]>
export type CameraPreset = Open<(typeof CAMERA_PRESETS)[number]>
export type CollectionKind = Open<'current' | 'historical' | 'snapshot' | 'custom'>
export type GlintMode = Open<'off' | 'frozen'>
/** Kind of a source an image is drawn from (open: read an unknown kind as a source like the others). */
export type AssetSourceKind = Open<(typeof ASSET_SOURCE_KINDS)[number]>

/** Who wrote a file. */
export interface Generator {
  readonly name: string
  readonly version: string
}

/** The collection an index or an export comes from (B.1). */
export interface CollectionInfo {
  readonly id: string
  readonly name: string
  readonly kind: CollectionKind
  readonly minecraftVersion: string
  readonly revision: number
}

/** How the collection was rendered (B.1). */
export interface RenderSettings {
  readonly size: number
  readonly supersample: number
  readonly background: string
  readonly glint: GlintMode
}

/** Counts over every element of `assets`, removed ones included; a reader accepts partial lists. */
export interface AssetCounts {
  readonly total: number
  readonly byType: { readonly [type: string]: number | undefined }
  readonly byCategory: { readonly [category: string]: number | undefined }
}

/**
 * A source the images of a collection are drawn from (mas.asset-index 1.1, B.1, D-211): the game's
 * client jar (`minecraft`), a resource pack of the collection's environment (`pack-<12 hex>`), or a
 * Fabric mod of it (`mod-<12 hex>`, wave U6B, D-224). Listed packs first, then mods, the game last.
 */
export interface AssetSource {
  /**
   * `minecraft` for the game; `pack-` or `mod-` and the first 12 hexadecimal digits of the SHA-256 of
   * the pack file or of the mod's jar.
   */
  readonly id: string
  readonly kind: AssetSourceKind
  /** The game: `Minecraft <version>`; a pack: the name it was imported under; a mod: its name. */
  readonly name: string
  /** SHA-256 of the pack file or of the mod's jar as Cubefolio keeps it; null for the game. */
  readonly sha256: string | null
}

/** Rectangle around the non-transparent pixels, inside the image. */
export interface ContentBox {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

/** Presence, tabs and order in the creative inventory (inventory icons only). */
export interface AssetCreative {
  readonly in: boolean
  /** The game's creative tabs, in the game's order. */
  readonly tabs: readonly string[]
  /** Rank in the game's full creative listing; null when absent from it. */
  readonly order: number | null
}

/** Before 1.13. */
export interface AssetLegacy {
  readonly numericId: number
  readonly meta: number
  readonly unlocalizedName: string
}

/** Entity portraits only. */
export interface AssetEntity {
  readonly group: EntityGroup
  readonly spawnable: boolean
  readonly camera: CameraPreset
  readonly pixelsPerBlock: number
}

/** One element of the index (B.2). Identify it by `key`, find its image by `path` (D.2). */
export interface Asset {
  /** `<render>/<id>[#<variant>][@<camera>]`, unique in the collection and stable. */
  readonly key: string
  readonly id: string
  readonly type: AssetType
  readonly render: RenderType
  readonly category: AssetCategory
  readonly variant: string | null
  readonly variantProps: { readonly [dimension: string]: string | number | boolean } | null
  /** The game's English name (en_us). */
  readonly name: string
  /** Names by language; always holds en_us. */
  readonly names: { readonly en_us: string; readonly [language: string]: string }
  /** Relative to the folder given to openLibrary, with `/`: use `resolve(asset)`. */
  readonly path: string
  readonly width: number
  readonly height: number
  readonly contentBox: ContentBox
  readonly transparent: boolean
  /** SHA-256 of the PNG file. */
  readonly sha256: string
  /** `sha256:` and the SHA-256 of the decoded pixels. */
  readonly pixelHash: string
  /** null for entity portraits and block views. */
  readonly creative: AssetCreative | null
  /** null outside inventory icons. */
  readonly maxStackSize: number | null
  readonly status: AssetStatus
  readonly renderedWith: string
  readonly verifiedWith: string
  readonly addedIn: string | null
  readonly updatedIn: string | null
  readonly removedIn: string | null
  readonly legacy: AssetLegacy | null
  readonly entity: AssetEntity | null
  /**
   * mas.asset-index 1.1, present exactly when the index lists `sources`: the id of the source whose
   * file wins among the files the image depends on; null when the collection knows no file for it
   * (entity portraits, what the game draws by code alone), which a pack may still change. Absent for
   * an index of the game alone.
   */
  readonly source?: string | null | undefined
}

/** index.json (part B). */
export interface AssetIndex {
  readonly format: 'mas.asset-index'
  readonly formatVersion: string
  readonly generator: Generator
  readonly generatedAt: string
  readonly collection: CollectionInfo
  readonly render: RenderSettings
  /**
   * mas.asset-index 1.1: the sources of the images, highest priority first, the game last; absent
   * when the collection renders with the game's resources alone (an index 1.0).
   */
  readonly sources?: readonly AssetSource[] | undefined
  readonly counts: AssetCounts
  readonly assets: readonly Asset[]
}

/** One sheet of sheets/sprites.json (C.4). */
export interface SpriteSheet {
  /** File name in sheets/, `<group>-<n>.png`. */
  readonly file: string
  /** `inventory`, `blockstate`, `entity` (by render), `block`, `item`, `entity` (by type), or `all`. */
  readonly group: string
  readonly width: number
  readonly height: number
  /** Tiles on the sheet. */
  readonly count: number
}

/** Where one element's tile is (C.4). */
export interface Sprite {
  /** Position of the sheet in `sheets`. */
  readonly sheet: number
  /** Number of the tile in its sheet, left to right then top to bottom. */
  readonly index: number
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

/** sheets/sprites.json (C.4). */
export interface SpriteSheets {
  readonly format: 'mas.sprite-sheets'
  readonly formatVersion: string
  readonly tile: number
  readonly columns: number
  readonly sheets: readonly SpriteSheet[]
  /** By asset key, in the order of the index. */
  readonly sprites: { readonly [key: string]: Sprite }
}

/** A sheet with the absolute path of its PNG. */
export interface ResolvedSpriteSheet extends SpriteSheet {
  readonly absolutePath: string
}

/** sprites.json as `sprites()` gives it: the sheets carry the absolute path of their PNG. */
export interface ResolvedSpriteSheets extends Omit<SpriteSheets, 'sheets'> {
  /** Absolute path of sprites.json. */
  readonly file: string
  readonly sheets: readonly ResolvedSpriteSheet[]
}

export type ExportLayout = Open<'category' | 'flat' | 'type'>
export type ExportFormat = Open<'png' | 'json' | 'csv' | 'sprites' | 'catalogue'>
export type SpriteGrouping = Open<'render' | 'type' | 'none'>

/** Filters of an export profile; null keeps every value of that field. */
export interface ExportInclude {
  readonly types: readonly AssetType[] | null
  readonly renders: readonly RenderType[] | null
  readonly categories: readonly AssetCategory[] | null
  readonly statuses: readonly AssetStatus[]
  /** false: only the elements without a variant. */
  readonly variants: boolean
}

export interface SpriteSheetSettings {
  readonly tile: number
  readonly columns: number
  readonly maxSheetSize: number
  readonly groupBy: SpriteGrouping
}

/** The export profile used (C.1). */
export interface ExportProfile {
  readonly name: string
  readonly label: string | null
  /** Side in pixels, or `source`. */
  readonly size: 'source' | number
  /**
   * mas.export 1.1: several sizes instead of one (sides in pixels, or `source`); absent for an
   * export of one size.
   */
  readonly sizes?: readonly ('source' | number)[]
  readonly layout: ExportLayout
  readonly include: ExportInclude
  readonly formats: readonly ExportFormat[]
  readonly zip: boolean
  readonly sprites: SpriteSheetSettings | null
  readonly languages: readonly string[] | null
}

/** What the export took from the collection. */
export interface ExportManifestScope {
  readonly kind: Open<'collection' | 'categories' | 'keys'>
  readonly categories: readonly AssetCategory[] | null
  /** How many keys were chosen. */
  readonly keys: number | null
}

/**
 * One size of an export of several sizes (mas.export 1.1): its folder holds the images of that size
 * and, when the profile asked for them, its own index.json, index.csv and catalogue.html. The folder
 * opens with openLibrary like an export of one size (it has no export.json of its own).
 */
export interface ExportSizeFolder {
  /** Side in pixels. */
  readonly size: number
  /** `<size>px`, relative to the export's root. */
  readonly folder: string
  /** `<size>px/index.json`, or null when the profile did not ask for it. */
  readonly index: string | null
  readonly csv: string | null
  readonly catalogue: string | null
}

/** The loader of a collection's mods (mas.export 1.2); the list stays open. */
export type ModLoader = Open<'fabric' | 'neoforge'>

/** A resource pack or a mod of an export's environment: its SHA-256 and the name shown. */
export interface ExportEnvironmentEntry {
  readonly sha256: string
  readonly name: string
}

/**
 * mas.export 1.2 (wave U7, D-238, SDK 1.4.0): what the collection was rendered with besides the game.
 * Given only when the collection has resource packs or mods.
 */
export interface ExportEnvironment {
  /** The loader of the mods; null without mods. */
  readonly modLoader: ModLoader | null
  /** Top first: the first wins (Minecraft's rule). */
  readonly resourcePacks: readonly ExportEnvironmentEntry[]
  /** A set, in SHA-256 order (the loader orders them). */
  readonly mods: readonly ExportEnvironmentEntry[]
}

/** export.json at the root of an export (C.2). */
export interface ExportManifest {
  readonly format: 'mas.export'
  readonly formatVersion: string
  readonly generator: Generator
  readonly exportedAt: string
  readonly collection: CollectionInfo
  /** SHA-256 of the LIBRARY/index.json the export read. */
  readonly sourceIndexSha256: string
  readonly profile: ExportProfile
  readonly scope: ExportManifestScope
  /** Side of the exported images in pixels; for several sizes, the largest. */
  readonly size: number
  /** mas.export 1.1: the sides of an export of several sizes, ascending; absent for one size. */
  readonly sizes?: readonly number[]
  readonly counts: { readonly assets: number; readonly files: number; readonly bytes: number }
  /**
   * Relative to the export's root with `/`; null for a format not asked. For several sizes,
   * `index`, `csv`, `sprites` and `catalogue` are null and `sizes` lists the folders.
   */
  readonly contents: {
    readonly index: string | null
    readonly csv: string | null
    readonly sprites: string | null
    readonly catalogue: string | null
    readonly schemas: readonly string[]
    /** mas.export 1.1: one entry per size, ascending; absent for an export of one size. */
    readonly sizes?: readonly ExportSizeFolder[]
  }
  /** mas.export 1.2: the packs and mods rendered with; absent for the game alone. */
  readonly environment?: ExportEnvironment
}

/** Criteria of `filter`: each one given keeps the elements that match it (one value, or any of several). */
export interface AssetFilter {
  readonly type?: AssetType | readonly AssetType[] | undefined
  readonly render?: RenderType | readonly RenderType[] | undefined
  readonly category?: AssetCategory | readonly AssetCategory[] | undefined
  /** Inventory icons listed in this creative tab (or in any of these). */
  readonly creativeTab?: string | readonly string[] | undefined
  readonly status?: AssetStatus | readonly AssetStatus[] | undefined
  /** Entity portraits of this group (or of any of these). */
  readonly entityGroup?: EntityGroup | readonly EntityGroup[] | undefined
}
