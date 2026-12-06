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
import { AGENT_LOADERS } from './agentsManifest.ts'
import { ErrorCodeSchema } from './agentProtocol.ts'
import { COLLECTION_KINDS, CollectionIdSchema } from './library.ts'
import {
  ELEMENT_ORIGINS,
  ElementOriginCountsSchema,
  KEPT_MOD_LOADERS,
  ModChecksSchema,
  ModRecordSchema,
  ModRefSchema,
} from './mods.ts'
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

/**
 * Wave U6B (D-219, D-222): what a version gives mods. For Fabric mods, `supported` is true when its agent
 * family runs Fabric Loader (the families `fabric-*`); the families on Ornithe and a version without agent
 * take no mod. For NeoForge mods (wave U6C), when the version has a NeoForge agent. `loader` is that
 * family's loader (Fabric Loader or NeoForge), `java` the major of the version's Java runtime (null while
 * the version file is not installed).
 */
export const ModSupportSchema = z.object({
  /** For the collection's mod loader (`modLoader`): true when the version has an agent of that loader. */
  supported: z.boolean(),
  family: z.string().min(1).nullable(),
  loader: z.object({ kind: z.enum(AGENT_LOADERS), version: nonEmpty }).nullable(),
  java: z.int().min(1).nullable(),
  /**
   * Wave U6C (D-231): the loader of the collection's mods (`profile.modLoader`, else `fabric`), which
   * `supported`, `family` and `loader` describe.
   */
  modLoader: z.enum(KEPT_MOD_LOADERS),
  /**
   * Wave U6C (D-228): every loader the version can launch mods with, each with its agent family and its
   * pinned version (Fabric Loader, or NeoForge); empty when the version takes no mod.
   */
  loaders: z.array(z.object({ kind: z.enum(KEPT_MOD_LOADERS), family: nonEmpty, version: nonEmpty })),
})
export type ModSupport = z.infer<typeof ModSupportSchema>

const EnvironmentModSchema = z.object({
  ref: ModRefSchema,
  /** null when the mod is no longer kept under <data>/environments/ (the collection cannot render). */
  record: ModRecordSchema.nullable(),
  /** The namespaces whose elements are this mod's: its ids (own, provided, nested) and its asset namespaces. */
  namespaces: z.array(z.string().min(1).max(64)),
  /** Its elements in the last integrated images, by origin (D-226); null before they include this mod. */
  elements: ElementOriginCountsSchema.nullable(),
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
  /** Wave U6B: whether the version takes Fabric mods, and what its game gives them. */
  modSupport: ModSupportSchema,
  /** Wave U6B: the collection's mods, sorted by mod id (Fabric Loader resolves the load order). */
  mods: z.array(EnvironmentModSchema),
  /** Wave U6B: the mods kept that the collection does not use, newest import first. */
  availableMods: z.array(ModRecordSchema),
  /** Wave U6B: the checks a generation would run now on the collection's mods (empty without mods). */
  modChecks: ModChecksSchema,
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

/** A namespace of a game id (`minecraft`, a mod id), as the game writes it. */
export const GameNamespaceSchema = z.string().regex(/^[a-z0-9_.-]{1,64}$/)

/**
 * `environment.elements`, `mas environment elements --json` (wave U6B, D-226): the elements of the last
 * generation of a collection with its class (ELEMENT_ORIGINS), one page, sorted by key. `counts` covers
 * every element the namespace filter keeps, before the origin filter and the page.
 */
export const EnvironmentElementsSchema = z.object({
  collectionId: CollectionIdSchema,
  /** The filter applied; null: every namespace. */
  namespace: GameNamespaceSchema.nullable(),
  total: count,
  counts: ElementOriginCountsSchema,
  items: z.array(
    z.object({
      key: AssetKeySchema,
      namespace: GameNamespaceSchema,
      /** The imported jar whose mod registers the namespace; null for the game or a namespace no mod claims. */
      mod: Sha256Schema.nullable(),
      origin: z.enum(ELEMENT_ORIGINS),
      /** `not-renderable`: the code of the failure (an agent code or a quality check, as in the report). */
      failureCode: ErrorCodeSchema.nullable(),
      /** Why, in English: the graph's reason, the failure's message; null for `in-files`. */
      reason: z.string().min(1).max(4000).nullable(),
      /** `environment`: the source whose file wins; else the winner when known, or null. */
      winner: AssetSourceIdSchema.nullable(),
      /** The image in LIBRARY/, relative to it; null when the element has none (a failed render). */
      path: nonEmpty.nullable(),
    }),
  ),
})
export type EnvironmentElements = z.infer<typeof EnvironmentElementsSchema>

/**
 * `environment.diagnostics`, `mas environment diagnostics` (wave U6B, D-227): a plain-text report of a
 * collection's environment for a bug report or a forum ("Copy diagnostics"): versions, loader, Java,
 * every mod with its file, SHA-256 and declared dependencies, the checks, the instance and the last
 * lines of the game's log that Fabric Loader and the crash reports write. Nothing personal: no user
 * name, no path outside the data folder is given in full.
 */
export const EnvironmentDiagnosticsSchema = z.object({
  collectionId: CollectionIdSchema,
  text: z
    .string()
    .min(1)
    .max(1024 * 1024),
  /** The game's logs folder of the environment's instance; null before its first launch. */
  logFolder: nonEmpty.nullable(),
})
export type EnvironmentDiagnostics = z.infer<typeof EnvironmentDiagnosticsSchema>
