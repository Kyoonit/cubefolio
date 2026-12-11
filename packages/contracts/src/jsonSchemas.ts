// JSON schemas published next to the zod schemas (packages/contracts/schemas/*.schema.json).
import { z } from 'zod'
import { ProtocolMessageSchema } from './agentProtocol.ts'
import { AgentsManifestSchema } from './agentsManifest.ts'
import { AssetChangesFileSchema, VersionsDiffSchema, VersionsScanSchema } from './assetChanges.ts'
import { AssetIndexSchema } from './assetIndex.ts'
import {
  BenchRenderSchema,
  CacheCleanSchema,
  CacheStatusSchema,
  ContactSheetSchema,
  JavaListSchema,
  ReferenceBlessSchema,
  ReferenceCompareSchema,
  ReferenceGallerySchema,
  RenderCheckSchema,
  RenderRunSchema,
  SessionSmokeSchema,
  VersionInstallSchema,
  VersionStatusSchema,
  VersionsListSchema,
} from './cliOutput.ts'
import { CollectionManifestSchema } from './collection.ts'
import { DoctorReportSchema } from './doctor.ts'
import { ResourcePackRecordSchema } from './environment.ts'
import {
  AssetSourcesViewSchema,
  EnvironmentDiagnosticsSchema,
  EnvironmentElementsSchema,
  EnvironmentOverridesSchema,
  EnvironmentViewSchema,
  PackImportSchema,
  PacksListSchema,
} from './environmentViews.ts'
import { ExpectedFailuresSchema } from './expectedFailures.ts'
import { ModImportSchema, ModRecordSchema, ModsListSchema } from './mods.ts'
import {
  ExportPlanSchema,
  ExportProfileShowSchema,
  ExportProfilesListSchema,
  ExportRunSchema,
} from './exportCliOutput.ts'
import { RenderCacheBucketSchema } from './renderCache.ts'
import { ExportManifestSchema, ExportManifestWithoutEnvironmentSchema, PUBLIC_SCHEMA_NAMES } from './exportManifest.ts'
import { JournalSchema } from './journal.ts'
import { LibraryManifestSchema } from './library.ts'
import { LibraryJournalSchema } from './libraryJournal.ts'
import {
  CollectionCreateSchema,
  CollectionDeleteSchema,
  CollectionDuplicateSchema,
  CollectionListSchema,
  CollectionRenameSchema,
  CollectionShowSchema,
  FindSchema,
  LibraryInitSchema,
  LibraryVerifySchema,
  MappingsChangeSchema,
  MappingsListSchema,
  WatchCheckSchema,
} from './libraryCliOutput.ts'
import {
  CategoryOverridesSchema,
  FingerprintsSchema,
  HistorySchema,
  IdMappingsSchema,
  ResourceGraphSchema,
} from './libraryMetadata.ts'
import { LibraryReportSchema } from './libraryReport.ts'
import { AgentsSignatureSchema, BuildInfoSchema, InstallAttemptSchema, UpdateSignatureSchema } from './release.ts'
import { SessionManifestSchema } from './sessionManifest.ts'
import { SettingsSchema } from './settings.ts'
import { SpriteSheetsSchema } from './spriteSheets.ts'
import {
  UpdateDecideSchema,
  UpdateDiscardSchema,
  UpdateIntegrateSchema,
  UpdatePreviewSchema,
  UpdateShowSchema,
} from './updateCliOutput.ts'
import { UpdatePlanSchema } from './updatePlan.ts'
import { VisualExpectationsSchema } from './visualExpectations.ts'

/** Name of the public index schema, also its file name in LIBRARY/schema/ (docs/ASSET_FORMAT.md, A.1). */
export const ASSET_INDEX_SCHEMA_NAME = PUBLIC_SCHEMA_NAMES.assetIndex

const PUBLIC_SCHEMAS: Readonly<Record<(typeof PUBLIC_SCHEMA_NAMES)[keyof typeof PUBLIC_SCHEMA_NAMES], z.ZodType>> = {
  [PUBLIC_SCHEMA_NAMES.assetIndex]: AssetIndexSchema,
  [PUBLIC_SCHEMA_NAMES.spriteSheets]: SpriteSheetsSchema,
  [PUBLIC_SCHEMA_NAMES.exportManifest]: ExportManifestSchema,
}

const PUBLISHED: Readonly<Record<string, z.ZodType>> = {
  agentProtocol: ProtocolMessageSchema,
  agentsManifest: AgentsManifestSchema,
  agentsSignature: AgentsSignatureSchema,
  ...PUBLIC_SCHEMAS,
  exportPlan: ExportPlanSchema,
  exportProfileShow: ExportProfileShowSchema,
  exportProfilesList: ExportProfilesListSchema,
  exportRun: ExportRunSchema,
  buildInfo: BuildInfoSchema,
  installAttempt: InstallAttemptSchema,
  benchRender: BenchRenderSchema,
  cacheClean: CacheCleanSchema,
  cacheStatus: CacheStatusSchema,
  'category-overrides': CategoryOverridesSchema,
  collection: CollectionManifestSchema,
  collectionCreate: CollectionCreateSchema,
  collectionDelete: CollectionDeleteSchema,
  collectionDuplicate: CollectionDuplicateSchema,
  collectionList: CollectionListSchema,
  collectionRename: CollectionRenameSchema,
  collectionShow: CollectionShowSchema,
  contactSheet: ContactSheetSchema,
  doctorReport: DoctorReportSchema,
  environmentAsset: AssetSourcesViewSchema,
  environmentDiagnostics: EnvironmentDiagnosticsSchema,
  environmentElements: EnvironmentElementsSchema,
  environmentOverrides: EnvironmentOverridesSchema,
  environmentShow: EnvironmentViewSchema,
  'expected-failures': ExpectedFailuresSchema,
  find: FindSchema,
  fingerprints: FingerprintsSchema,
  history: HistorySchema,
  'id-mappings': IdMappingsSchema,
  javaList: JavaListSchema,
  journal: JournalSchema,
  library: LibraryManifestSchema,
  libraryInit: LibraryInitSchema,
  'library-journal': LibraryJournalSchema,
  libraryVerify: LibraryVerifySchema,
  mappingsChange: MappingsChangeSchema,
  mappingsList: MappingsListSchema,
  mod: ModRecordSchema,
  modImport: ModImportSchema,
  modsList: ModsListSchema,
  packImport: PackImportSchema,
  packsList: PacksListSchema,
  referenceBless: ReferenceBlessSchema,
  referenceCompare: ReferenceCompareSchema,
  referenceGallery: ReferenceGallerySchema,
  renderCheck: RenderCheckSchema,
  renderRun: RenderRunSchema,
  report: LibraryReportSchema,
  'resource-graph': ResourceGraphSchema,
  'render-cache-bucket': RenderCacheBucketSchema,
  'resource-pack': ResourcePackRecordSchema,
  sessionManifest: SessionManifestSchema,
  sessionSmoke: SessionSmokeSchema,
  settings: SettingsSchema,
  updateDecide: UpdateDecideSchema,
  updateSignature: UpdateSignatureSchema,
  updateDiscard: UpdateDiscardSchema,
  updateIntegrate: UpdateIntegrateSchema,
  'update-plan': UpdatePlanSchema,
  updatePreview: UpdatePreviewSchema,
  updateShow: UpdateShowSchema,
  versionInstall: VersionInstallSchema,
  versionsDiff: VersionsDiffSchema,
  versionsScan: VersionsScanSchema,
  'asset-changes': AssetChangesFileSchema,
  versionStatus: VersionStatusSchema,
  versionsList: VersionsListSchema,
  visualExpectations: VisualExpectationsSchema,
  watchCheck: WatchCheckSchema,
}

function jsonSchemaText(schema: z.ZodType): string {
  const json = z.toJSONSchema(schema, { target: 'draft-2020-12', io: 'input', unrepresentable: 'throw' })
  return `${JSON.stringify(json, null, 2)}\n`
}

/**
 * File name to file content, for every published schema. "input" mode describes what a reader
 * accepts: unknown fields are allowed, as the protocol and the formats require. Rules between
 * fields (superRefine) are not representable and stay in the zod schemas.
 */
export function buildJsonSchemas(): Record<string, string> {
  const files: Record<string, string> = {}
  for (const [name, schema] of Object.entries(PUBLISHED)) files[`${name}.schema.json`] = jsonSchemaText(schema)
  return files
}

/**
 * The exact text of packages/contracts/schemas/asset-index-v1.schema.json, written into every
 * LIBRARY/schema/ and every export next to index.json.
 */
export function assetIndexSchemaText(): string {
  return jsonSchemaText(AssetIndexSchema)
}

/**
 * The exact text of a public schema (asset-index-v1, sprite-sheets-v1, export-manifest-v1), as
 * published in packages/contracts/schemas/ and copied into every export (C.2) and into the SDK.
 */
export function publicSchemaText(name: (typeof PUBLIC_SCHEMA_NAMES)[keyof typeof PUBLIC_SCHEMA_NAMES]): string {
  return jsonSchemaText(PUBLIC_SCHEMAS[name])
}

/**
 * The text of export-manifest-v1 copied into an export (wave U7, D-238): the published schema (with
 * `environment`) for an export that has an environment, else the schema of mas.export 1.1 exactly, so
 * that an export of a collection without packs or mods keeps every byte it had before the wave.
 */
export function exportManifestSchemaText(withEnvironment: boolean): string {
  return jsonSchemaText(withEnvironment ? ExportManifestSchema : ExportManifestWithoutEnvironmentSchema)
}
