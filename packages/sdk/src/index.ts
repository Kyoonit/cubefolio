// @mas/sdk: read-only access to a Cubefolio library (the LIBRARY/ folder of a
// collection) or to an export folder, for the launcher and Herald (docs/ASSET_FORMAT.md, D.4).
// No runtime dependency (D-95): node:fs/promises, node:fs and node:path only, so that the folder
// can be copied into another repository as is.

export { openLibrary, type Library } from './library.ts'
export { SdkError, SdkFormatError, SdkPathError, SdkValidationError } from './errors.ts'
export { isSafeRelativePath } from './paths.ts'
export { readAssetIndex, readExportManifest, readSpriteSheets } from './validate.ts'
export {
  ASSET_FORMAT_VERSION,
  FILES,
  FORMATS,
  type FormatName,
  SCHEMA_FILES,
  SDK_VERSION,
  SUPPORTED_FORMAT_MAJOR,
} from './version.ts'
export {
  ASSET_CATEGORIES,
  ASSET_SOURCE_KINDS,
  ASSET_STATUSES,
  ASSET_TYPES,
  CAMERA_PRESETS,
  ENTITY_GROUPS,
  GAME_SOURCE_ID,
  RENDER_TYPES,
  type Asset,
  type AssetCategory,
  type AssetCounts,
  type AssetCreative,
  type AssetEntity,
  type AssetFilter,
  type AssetIndex,
  type AssetLegacy,
  type AssetSource,
  type AssetSourceKind,
  type AssetStatus,
  type AssetType,
  type CameraPreset,
  type CollectionInfo,
  type CollectionKind,
  type ContentBox,
  type EntityGroup,
  type ExportEnvironment,
  type ExportEnvironmentEntry,
  type ExportFormat,
  type ExportInclude,
  type ExportLayout,
  type ExportManifest,
  type ExportManifestScope,
  type ExportProfile,
  type ExportSizeFolder,
  type Generator,
  type GlintMode,
  type ModLoader,
  type RenderSettings,
  type RenderType,
  type ResolvedSpriteSheet,
  type ResolvedSpriteSheets,
  type Sprite,
  type SpriteGrouping,
  type SpriteSheet,
  type SpriteSheets,
  type SpriteSheetSettings,
} from './types.ts'
