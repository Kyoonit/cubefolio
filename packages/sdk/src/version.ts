// What this SDK reads: the public formats of docs/ASSET_FORMAT.md (parts B and C), major 1, and the
// fixed places of their files in a LIBRARY/ folder or an export folder.

/**
 * Version of this SDK. Its major is the major of the formats it reads (D-95): @mas/sdk 1.x reads 1.x.
 * 1.3.0 (wave U6B, D-224): the source kind `mod` is a known kind.
 * 1.4.0 (wave U7, D-238): `environment` of export.json 1.2 (resource packs, mods, their loader).
 */
export const SDK_VERSION = '1.4.0'

/**
 * Version of the asset index format this SDK was written for (docs/ASSET_FORMAT.md, B.1): 1.1 adds
 * `sources` and each element's `source` (wave U6A, D-211), read since SDK 1.2.0; the kind `mod` of
 * wave U6B needs no new minor (the kind is open).
 */
export const ASSET_FORMAT_VERSION = '1.1'

/** The only major of each format this SDK reads; any minor of it is read (B.3). */
export const SUPPORTED_FORMAT_MAJOR = 1

/** The `format` field of each public file. */
export const FORMATS = {
  /** index.json (part B). */
  assetIndex: 'mas.asset-index',
  /** sheets/sprites.json of an export (C.4). */
  spriteSheets: 'mas.sprite-sheets',
  /** export.json at the root of an export (C.2). */
  exportManifest: 'mas.export',
} as const
export type FormatName = keyof typeof FORMATS

/** Files at fixed places, relative to the folder given to openLibrary, with `/`. */
export const FILES = {
  index: 'index.json',
  manifest: 'export.json',
  sheetsDir: 'sheets',
  sprites: 'sheets/sprites.json',
} as const

/** The JSON schemas shipped in packages/sdk/schemas/, copies of the published ones (D-95). */
export const SCHEMA_FILES = {
  assetIndex: 'asset-index-v1.schema.json',
  spriteSheets: 'sprite-sheets-v1.schema.json',
  exportManifest: 'export-manifest-v1.schema.json',
} as const
