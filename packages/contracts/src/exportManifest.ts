// export.json, at the root of every export (docs/ASSET_FORMAT.md, C.2), format mas.export 1.x,
// published as the JSON schema export-manifest-v1: the profile used, the collection and its revision,
// the date and what the export holds. It is written last, so that an export cut short never looks
// complete.
import { z } from 'zod'
import {
  checkFormatHeader,
  FILE_FORMATS,
  formatVersionSchema,
  GeneratorSchema,
  IsoDateSchema,
  Sha256Schema,
} from './assetFormat.ts'
import { AssetIndexCollectionSchema } from './assetIndex.ts'
import { ExportManifestScopeSchema, ExportProfileSchema } from './exportProfile.ts'
import { SPRITE_SHEETS_DIR, SPRITE_SHEETS_FILE } from './spriteSheets.ts'

const count = z.int().min(0)

/** Files at fixed places in an export (C.2). */
export const EXPORT_FILES = {
  manifest: 'export.json',
  index: 'index.json',
  csv: 'index.csv',
  sprites: `${SPRITE_SHEETS_DIR}/${SPRITE_SHEETS_FILE}`,
  catalogue: 'catalogue.html',
} as const

/** Folder of the JSON schemas copied into an export, as into LIBRARY/schema/. */
export const EXPORT_SCHEMA_DIR = 'schema'
/** The published schemas of the public formats (packages/contracts/schemas/<name>.schema.json). */
export const PUBLIC_SCHEMA_NAMES = {
  assetIndex: 'asset-index-v1',
  spriteSheets: 'sprite-sheets-v1',
  exportManifest: 'export-manifest-v1',
} as const

export const ExportManifestSchema = z
  .object({
    format: z.literal(FILE_FORMATS.exportManifest.format),
    formatVersion: formatVersionSchema(1),
    generator: GeneratorSchema,
    exportedAt: IsoDateSchema,
    collection: AssetIndexCollectionSchema,
    /** SHA-256 of LIBRARY/index.json as the export read it: the revision exported, exactly. */
    sourceIndexSha256: Sha256Schema,
    /** The profile as used, `zip` included when the command changed it. */
    profile: ExportProfileSchema,
    scope: ExportManifestScopeSchema,
    /** Side of the exported images in pixels (the collection's size for a profile of size `source`). */
    size: z.int().min(1),
    counts: z.object({
      /** Elements exported. */
      assets: count,
      /** Files of the export, export.json left out. */
      files: count,
      /** Their total size in bytes. */
      bytes: count,
    }),
    /** What the export holds, relative to its root with `/`; null for a format not asked. */
    contents: z.object({
      index: z.literal(EXPORT_FILES.index).nullable(),
      csv: z.literal(EXPORT_FILES.csv).nullable(),
      sprites: z.literal(EXPORT_FILES.sprites).nullable(),
      catalogue: z.literal(EXPORT_FILES.catalogue).nullable(),
      /** `schema/<name>.schema.json` of each public format the export holds, export-manifest-v1 included. */
      schemas: z.array(z.string().regex(/^schema\/[a-z0-9-]+\.schema\.json$/)).min(1),
    }),
  })
  .meta({
    title: 'MAS export manifest',
    description: 'export.json of a Minecraft Asset Studio export (mas.export 1.x, docs/ASSET_FORMAT.md, C.2).',
  })
export type ExportManifest = z.infer<typeof ExportManifestSchema>

/** Reads export.json (B.3): any 1.x, unknown fields ignored, another major refused clearly. */
export function parseExportManifest(value: unknown): ExportManifest {
  checkFormatHeader(value, 'exportManifest')
  return ExportManifestSchema.parse(value)
}

/** The bytes of export.json: two-space indentation and a final line feed. */
export function stringifyExportManifest(value: ExportManifest): string {
  return `${JSON.stringify(ExportManifestSchema.parse(value), null, 2)}\n`
}
