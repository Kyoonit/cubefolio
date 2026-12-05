// What the window (`packs.*` and `environment.*` commands) and the command line (`mas packs`,
// `mas environment`) show of collection environments (wave U6A). The formats themselves are in
// environment.ts.
import { z } from 'zod'
import { MinecraftVersionSchema, Sha256Schema } from './assetFormat.ts'
import { AssetKeySchema } from './assetIndex.ts'
import { AssetSourceIdSchema, AssetSourceSchema } from './assetSources.ts'
import { ProfileRenderSchema } from './collection.ts'
import {
  PackCompatibilitySchema,
  PackFormatSchema,
  PackPathSchema,
  ResourcePackRecordSchema,
  ResourcePackRefSchema,
} from './environment.ts'
import { COLLECTION_KINDS, CollectionIdSchema } from './library.ts'
import { SizeListSchema } from './sizes.ts'

const count = z.int().min(0)
const nonEmpty = z.string().min(1)

/** `mas packs list --json`, `packs.list`: every pack kept, newest import first. */
export const PacksListSchema = z.object({ packs: z.array(ResourcePackRecordSchema) })
export type PacksList = z.infer<typeof PacksListSchema>

/** `mas packs import --json`, and the result of a `pack-import` operation. */
export const PackImportSchema = z.object({
  pack: ResourcePackRecordSchema,
  /** The same pack (same SHA-256) was kept already: nothing was written. */
  alreadyPresent: z.boolean(),
})
export type PackImport = z.infer<typeof PackImportSchema>

/** Why the environment of a collection cannot be changed now. */
export const ENVIRONMENT_LOCKS = [
  /** Read and verify only (a historical collection after its first integration, or a frozen one). */
  'frozen',
  /** Images wait in the staging area: integrate or discard them first. */
  'staged',
  /** An operation works on the collection. */
  'busy',
] as const
export type EnvironmentLock = (typeof ENVIRONMENT_LOCKS)[number]

/** Why a version takes no resource pack, or takes only one. */
export const PACK_LIMITS = [
  /** 1.0 to 1.5.2: texture packs, which Cubefolio does not load (D-213). */
  'texture-packs',
  /** 1.6.1 to 1.6.4: the game applies one resource pack at a time (D-214). */
  'one-pack',
] as const
export type PackLimit = (typeof PACK_LIMITS)[number]

const EnvironmentPackSchema = z.object({
  ref: ResourcePackRefSchema,
  /** null when the pack is no longer kept under <data>/environments/ (the collection cannot render). */
  record: ResourcePackRecordSchema.nullable(),
  /** null when not checked: the version's game files are not installed yet. */
  compatibility: PackCompatibilitySchema.nullable(),
})

/** `environment.get`, `environment.set`, `mas environment show --json`. */
export const EnvironmentViewSchema = z.object({
  collectionId: CollectionIdSchema,
  name: nonEmpty,
  kind: z.enum(COLLECTION_KINDS),
  minecraftVersion: MinecraftVersionSchema,
  revision: count,
  /** The pack format of minecraftVersion; null before 1.6.1 or while its game files are not installed. */
  versionFormat: PackFormatSchema.nullable(),
  /** What the version allows; null: any number of packs (up to MAX_RESOURCE_PACKS). */
  packLimit: z.enum(PACK_LIMITS).nullable(),
  /** The collection's packs, top first (the first wins). */
  packs: z.array(EnvironmentPackSchema),
  /** The packs kept that the collection does not use, newest import first. */
  available: z.array(z.object({ record: ResourcePackRecordSchema, compatibility: PackCompatibilitySchema.nullable() })),
  /** null when the environment can be changed. */
  locked: z.enum(ENVIRONMENT_LOCKS).nullable(),
  /**
   * The sources the integrated images were drawn from (index.json 1.1), top first, the game last;
   * null before the first integration or when they were drawn from the game alone.
   */
  renderedWith: z.array(AssetSourceSchema).nullable(),
  /** True when the next generation or update uses other packs than the integrated images. */
  changedSinceRender: z.boolean(),
  rendering: z.object({ render: ProfileRenderSchema, sizes: SizeListSchema.nullable() }),
  /** The instance this environment launches the game in, and its disk use; null when never prepared. */
  instance: z.object({ id: nonEmpty, bytes: count }).nullable(),
  /** Per source of the integrated images: elements it wins and dependency files it holds; null without packs. */
  conflicts: z.array(z.object({ source: AssetSourceIdSchema, wins: count, files: count, overrides: count })).nullable(),
})
export type EnvironmentView = z.infer<typeof EnvironmentViewSchema>

/** `environment.overrides`: elements whose image depends on a file a pack holds, one page. */
export const EnvironmentOverridesSchema = z.object({
  collectionId: CollectionIdSchema,
  total: count,
  items: z.array(
    z.object({
      key: AssetKeySchema,
      /** The image in LIBRARY/, relative to it. */
      path: nonEmpty,
      /** The source whose file wins; null when the files of the image are not known (drawn by code). */
      winner: AssetSourceIdSchema.nullable(),
      /** Every source holding one of its files, top first. */
      sources: z.array(AssetSourceIdSchema),
    }),
  ),
})
export type EnvironmentOverrides = z.infer<typeof EnvironmentOverridesSchema>

/** `environment.asset`: the conflict view of one element (base source, overriding sources, winner, final image). */
export const AssetSourcesViewSchema = z.object({
  collectionId: CollectionIdSchema,
  key: AssetKeySchema,
  /** The final image, relative to LIBRARY/; null when the element has no image in LIBRARY/. */
  path: nonEmpty.nullable(),
  /** The final image's SHA-256 (from the index) and weight in bytes; null without an image or when it cannot be read. */
  sha256: Sha256Schema.nullable(),
  bytes: count.nullable(),
  /** The sources of the last generation, top first, the game last. */
  sources: z.array(AssetSourceSchema),
  /** The winning source; null when the resource graph names no file for the image. */
  winner: AssetSourceIdSchema.nullable(),
  codeDriven: z.boolean(),
  reason: nonEmpty.nullable(),
  /** Each file the image depends on, with the sources that hold it, top first (the first wins). */
  files: z.array(z.object({ path: PackPathSchema, providers: z.array(AssetSourceIdSchema).min(1) })),
  /** The same element in a collection of the same version drawn by the game alone, when there is one. */
  vanilla: z
    .object({
      collectionId: CollectionIdSchema,
      name: nonEmpty,
      /** Relative to that collection's LIBRARY/. */
      path: nonEmpty,
      /** Its SHA-256 (from that collection's index) and weight in bytes; null when it cannot be read. */
      sha256: Sha256Schema,
      bytes: count.nullable(),
      /** Pixels that differ from this collection's image, out of `pixels`; null when not compared. */
      differentPixels: count.nullable(),
      pixels: count.nullable(),
    })
    .nullable(),
})
export type AssetSourcesView = z.infer<typeof AssetSourcesViewSchema>
