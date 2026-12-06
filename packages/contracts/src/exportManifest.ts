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
import { SIZE_FOLDER_PATTERN, sizeFolder } from './sizes.ts'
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

/**
 * The environment a collection renders with (wave U7, D-238), as export.json 1.2 gives it: the resource
 * packs top first (the first wins), the mods by SHA-256 (a set, the loader orders them) and the loader of
 * the mods (null without mods). Names are those collection.json keeps. Written only for a collection that
 * has packs or mods: the game alone writes no `environment`.
 */
export const ExportEnvironmentSchema = z
  .object({
    modLoader: z.enum(['fabric', 'neoforge']).nullable(),
    resourcePacks: z.array(z.object({ sha256: Sha256Schema, name: z.string().min(1) })),
    mods: z.array(z.object({ sha256: Sha256Schema, name: z.string().min(1) })),
  })
  .superRefine((environment, ctx) => {
    if (environment.resourcePacks.length === 0 && environment.mods.length === 0) {
      ctx.addIssue({ code: 'custom', message: 'an environment has packs or mods', path: [] })
    }
    if ((environment.modLoader === null) !== (environment.mods.length === 0)) {
      ctx.addIssue({ code: 'custom', message: 'modLoader is given exactly with mods', path: ['modLoader'] })
    }
  })
export type ExportEnvironment = z.infer<typeof ExportEnvironmentSchema>

const ExportManifestObjectSchema = z.object({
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
  /**
   * Side of the exported images in pixels (the collection's size for a profile of size `source`);
   * for an export of several sizes, the largest of `sizes`.
   */
  size: z.int().min(1),
  /**
   * mas.export 1.1 (D-154): the sides of an export of several sizes, ascending, each written to its
   * folder `<N>px/` (contents.sizes). Absent for an export of one size.
   */
  sizes: z.array(z.int().min(1)).min(2).optional(),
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
    /**
     * mas.export 1.1, an export of several sizes only (D-154): one entry per size, ascending. Each
     * folder holds the images of that size (by layout) and, when asked, its own index.json,
     * index.csv and catalogue.html, so that it opens like an export of one size; `index`, `csv`
     * and `catalogue` above are then null.
     */
    sizes: z
      .array(
        z.object({
          size: z.int().min(1),
          /** `<N>px`. */
          folder: z.string().regex(SIZE_FOLDER_PATTERN),
          /** `<N>px/index.json`, or null. */
          index: z.string().nullable(),
          csv: z.string().nullable(),
          catalogue: z.string().nullable(),
        }),
      )
      .min(2)
      .optional(),
  }),
})

type ExportManifestBase = z.infer<typeof ExportManifestObjectSchema>

function exportManifestProblems(manifest: ExportManifestBase, ctx: z.core.$RefinementCtx<ExportManifestBase>): void {
  const several = manifest.sizes !== undefined
  if (several !== (manifest.contents.sizes !== undefined)) {
    ctx.addIssue({ code: 'custom', message: 'sizes and contents.sizes are given together', path: ['sizes'] })
  }
  if (manifest.sizes !== undefined && manifest.sizes.at(-1) !== manifest.size) {
    ctx.addIssue({ code: 'custom', message: 'size is the largest of sizes', path: ['size'] })
  }
  const folders = manifest.contents.sizes
  if (manifest.sizes !== undefined && folders !== undefined) {
    const same =
      folders.length === manifest.sizes.length &&
      folders.every((entry, i) => entry.size === manifest.sizes?.[i] && entry.folder === sizeFolder(entry.size))
    if (!same) {
      ctx.addIssue({
        code: 'custom',
        message: 'contents.sizes lists the sizes of sizes, in the same order, each in its folder <N>px',
        path: ['contents', 'sizes'],
      })
    }
  }
}

const EXPORT_MANIFEST_META = {
  title: 'MAS export manifest',
  description: 'export.json of a Minecraft Asset Studio export (mas.export 1.x, docs/ASSET_FORMAT.md, C.2).',
}

/**
 * export.json as mas.export 1.1 described it, without `environment` (wave U7, D-238): its JSON schema is
 * the one copied into an export that has no environment, so that such an export keeps its bytes,
 * `schema/export-manifest-v1.schema.json` and `counts.bytes` included.
 */
export const ExportManifestWithoutEnvironmentSchema =
  ExportManifestObjectSchema.superRefine(exportManifestProblems).meta(EXPORT_MANIFEST_META)

export const ExportManifestSchema = ExportManifestObjectSchema.extend({
  /** mas.export 1.2 (wave U7, D-238): the packs and mods rendered with; absent for the game alone. */
  environment: ExportEnvironmentSchema.optional(),
})
  .superRefine(exportManifestProblems)
  .meta(EXPORT_MANIFEST_META)
export type ExportManifest = z.infer<typeof ExportManifestSchema>

/**
 * The `formatVersion` export.json is written with (D-154, D-238): `1.2` with an environment, `1.1` for an export of several sizes,
 * `1.0` otherwise, so that an export of one size stays byte for byte what 1.0 wrote.
 */
export function exportManifestFormatVersion(
  sizes: readonly number[] | undefined,
  environment?: ExportEnvironment,
): '1.0' | '1.1' | '1.2' {
  if (environment !== undefined) return '1.2'
  return sizes === undefined ? '1.0' : '1.1'
}

/** Reads export.json (B.3): any 1.x, unknown fields ignored, another major refused clearly. */
export function parseExportManifest(value: unknown): ExportManifest {
  checkFormatHeader(value, 'exportManifest')
  return ExportManifestSchema.parse(value)
}

/** The bytes of export.json: two-space indentation and a final line feed. */
export function stringifyExportManifest(value: ExportManifest): string {
  return `${JSON.stringify(ExportManifestSchema.parse(value), null, 2)}\n`
}
