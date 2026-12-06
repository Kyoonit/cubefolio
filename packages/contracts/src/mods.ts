// Fabric mods of a collection environment (wave U6B, docs/MAJOR_UPDATE_PLAN.md section 6 "U6"; D-219
// to D-227): the jars kept by fingerprint under <data>/environments/mods/, what their fabric.mod.json
// declares, the checks run before any launch, and the class of each element a modded game draws.
// Mods and resource packs stay two mechanisms (plan, section 4): packs are an ordered list the user
// chooses, mods a set whose load order Fabric Loader resolves.
import { z } from 'zod'
import { FILE_FORMATS, formatVersionSchema, IsoDateSchema, Sha256Schema } from './assetFormat.ts'
import { SourceNameSchema } from './assetSources.ts'
import { JarPathSchema } from './libraryMetadata.ts'

const count = z.int().min(0)
const nonEmpty = z.string().min(1)

// ---------------------------------------------------------------------------------------------
// Loaders and identifiers

/**
 * Loaders a mod jar is made for. `fabric` jars are kept since wave U6B (versions whose agent family runs
 * Fabric Loader), `neoforge` jars (`META-INF/neoforge.mods.toml`) since wave U6C (versions that have a
 * NeoForge agent, D-228). A Forge jar (`META-INF/mods.toml`) is recognised only to say that its loader
 * is not supported (D-229).
 */
export const MOD_LOADERS = ['fabric', 'neoforge', 'forge'] as const
export type ModLoader = (typeof MOD_LOADERS)[number]

/** The loaders whose mods Cubefolio keeps and launches (wave U6C): a collection's mods all have one. */
export const KEPT_MOD_LOADERS = ['fabric', 'neoforge'] as const
export type KeptModLoader = (typeof KEPT_MOD_LOADERS)[number]

/** A Fabric mod id, as Fabric Loader requires it (`ModMetadataParser`: `[a-z][a-z0-9-_]{1,63}`). */
export const FabricModIdSchema = z.string().regex(/^[a-z][a-z0-9_-]{1,63}$/)

/**
 * An id a mod names in `depends`, `provides`… : Fabric's rule, loosened to what real files hold
 * (upper case, dots), so that a check can name it rather than refuse the whole jar.
 */
export const ModIdRefSchema = z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/)

/**
 * Ids present in every Fabric launch without a jar of the collection, never a mod of the environment:
 * the built-in mods of Fabric Loader 0.20.1 (`minecraft`, `java`), the loader's own jar (`fabricloader`,
 * a mod of the loader's jar, not a `BuiltinMod`) and the MixinExtras it nests in that jar (`mixinextras`,
 * which provides `com_github_llamalad7_mixinextras`). Their versions per loader version are in
 * core's environments/modChecks.ts.
 */
export const BUILTIN_MOD_IDS = [
  'minecraft',
  'java',
  'fabricloader',
  'mixinextras',
  'com_github_llamalad7_mixinextras',
] as const

/**
 * Mods that replace the game's renderer or its shaders (D-223): with them the images would no
 * longer be drawn by the game's own engine as the agent drives it (I-1), so a collection refuses
 * them. A mod that `provides` one of these ids is refused the same way. Ids as their authors publish
 * them; the list is open and grows by decision.
 */
export const RENDERER_REPLACING_MOD_IDS = [
  'sodium',
  'iris',
  'canvas',
  'vulkanmod',
  'nvidium',
  'optifabric',
  'embeddium',
  'rubidium',
  'magnesium',
  'oculus',
  // Wave U6C (D-232): the NeoForge forks of Embeddium (Sodium for NeoForge and Iris for NeoForge use
  // the ids `sodium` and `iris` above).
  'xenon',
  'celeritas',
] as const

/**
 * Ids present in every NeoForge client launch without a jar of the collection (wave U6C, D-231): the
 * game and NeoForge itself. Their versions are the Minecraft version and the NeoForge version of the
 * version's NeoForge agent.
 */
export const NEOFORGE_BUILTIN_MOD_IDS = ['minecraft', 'neoforge'] as const

/**
 * Ids of the Fabric API module that adds every mod's `assets/` to the game's resources
 * (`fabric-resource-loader-v0`): without one of them in the environment, the game loads no texture or
 * model of any mod, and their elements are drawn without their files (D-224).
 */
export const MOD_RESOURCE_LOADER_IDS = ['fabric-resource-loader-v0', 'fabric-resource-loader-v1'] as const

// ---------------------------------------------------------------------------------------------
// fabric.mod.json, as Cubefolio reads it

/** `environment` of fabric.mod.json: `*` (both sides), `client`, `server`. */
export const FABRIC_ENVIRONMENTS = ['*', 'client', 'server'] as const
export type FabricEnvironment = (typeof FABRIC_ENVIRONMENTS)[number]

/** Most version predicates one dependency lists (an array is "any of them"). */
export const MAX_DEPENDENCY_PREDICATES = 64
/** Most ids one dependency map names. */
export const MAX_DEPENDENCIES = 256

/**
 * `depends`, `recommends`… : mod id → version predicates, any of which may match (fabric.mod.json
 * writes a single string or an array; one string is kept as a list of one). A predicate is kept as
 * written (`>=1.2.3`, `~1.21`, `1.20.x`, `*`); core reads it as Fabric Loader does.
 */
export const ModDependencyMapSchema = z
  .record(ModIdRefSchema, z.array(z.string().max(256)).min(1).max(MAX_DEPENDENCY_PREDICATES))
  .refine((map) => Object.keys(map).length <= MAX_DEPENDENCIES, { message: 'too many dependencies' })
export type ModDependencyMap = z.infer<typeof ModDependencyMapSchema>

/** The dependency kinds of fabric.mod.json, in the order a check reads them. */
export const MOD_DEPENDENCY_KINDS = ['depends', 'recommends', 'suggests', 'breaks', 'conflicts'] as const
export type ModDependencyKind = (typeof MOD_DEPENDENCY_KINDS)[number]

/** What fabric.mod.json (schemaVersion 1) declares, read once at import (D-220). */
export const FabricModMetadataSchema = z.object({
  id: FabricModIdSchema,
  /** As declared; Fabric Loader reads it as a semantic version when it can. */
  version: z.string().min(1).max(256),
  /** `name`, control characters replaced; null when absent. */
  name: z.string().min(1).max(200).nullable(),
  /** `description` as plain text, at most 1000 characters ('' when absent). */
  description: z.string().max(1000),
  environment: z.enum(FABRIC_ENVIRONMENTS),
  depends: ModDependencyMapSchema,
  recommends: ModDependencyMapSchema,
  suggests: ModDependencyMapSchema,
  breaks: ModDependencyMapSchema,
  conflicts: ModDependencyMapSchema,
  /** Other ids this mod stands for (`provides`). */
  provides: z.array(ModIdRefSchema).max(64),
  /** `jars[].file`: the nested jars, paths inside this jar. */
  jars: z.array(JarPathSchema).max(512),
  /** Entry point kinds it declares (`main`, `client`, `server`, `preLaunch`…), sorted. */
  entrypoints: z.array(z.string().regex(/^[A-Za-z0-9_:.-]{1,64}$/)).max(64),
  /** How many mixin configurations it declares. */
  mixins: count,
})
export type FabricModMetadata = z.infer<typeof FabricModMetadataSchema>

// ---------------------------------------------------------------------------------------------
// neoforge.mods.toml, as Cubefolio reads it (wave U6C, D-230)

/**
 * A NeoForge mod id, as FancyModLoader 5 and later require it (`[[mods]] modId`, `ModInfo`): 2 to 64
 * characters, dot-separated parts of `[a-z][a-z0-9_]*`. FML 3 and 4 (NeoForge 20.6 to 21.1) refuse the
 * dots; such a mod is refused by the game at launch (D-231, a limit).
 */
export const NeoForgeModIdSchema = z.string().regex(/^(?=.{2,64}$)[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/)

/** `type` of a `[[dependencies.<modId>]]` entry; FancyModLoader ignores the old `mandatory` key (default required). */
export const NEOFORGE_DEPENDENCY_TYPES = ['required', 'optional', 'incompatible', 'discouraged'] as const
export type NeoForgeDependencyType = (typeof NEOFORGE_DEPENDENCY_TYPES)[number]

/** `side` of a dependency: where FancyModLoader checks it. A client launch skips `SERVER`. */
export const NEOFORGE_SIDES = ['BOTH', 'CLIENT', 'SERVER'] as const
export type NeoForgeSide = (typeof NEOFORGE_SIDES)[number]

/** `ordering` of a dependency: this mod loads before or after the other one (NONE: no constraint). */
export const NEOFORGE_ORDERINGS = ['NONE', 'BEFORE', 'AFTER'] as const
export type NeoForgeOrdering = (typeof NEOFORGE_ORDERINGS)[number]

/** Most dependency entries one `[[mods]]` entry lists. */
export const MAX_NEOFORGE_DEPENDENCIES = 256
/** Most `[[mods]]` entries one jar declares. */
export const MAX_NEOFORGE_MODS_PER_JAR = 64

/** One `[[dependencies.<modId>]]` entry, with FancyModLoader's defaults applied. */
export const NeoForgeDependencySchema = z.object({
  /** The other mod (`minecraft`, `neoforge`, a mod id); kept as written so a check can name it. */
  modId: ModIdRefSchema,
  type: z.enum(NEOFORGE_DEPENDENCY_TYPES),
  /**
   * A Maven version range as written (`[1.21.1,1.21.2)`, `[21.1,)`). Absent in the file: FancyModLoader's
   * default ` ` (any version) is kept; `''` written in the file matches no version.
   */
  versionRange: z.string().max(256),
  ordering: z.enum(NEOFORGE_ORDERINGS),
  side: z.enum(NEOFORGE_SIDES),
  /** `reason`, plain text, at most 1000 characters; null when absent. */
  reason: z.string().max(1000).nullable(),
})
export type NeoForgeDependency = z.infer<typeof NeoForgeDependencySchema>

/** One `[[mods]]` entry of neoforge.mods.toml. */
export const NeoForgeModEntrySchema = z.object({
  modId: NeoForgeModIdSchema,
  /**
   * The version as FancyModLoader sees it: `version`, with `${file.jarVersion}` replaced by the jar
   * manifest's `Implementation-Version` as the loader does (D-230); default `1`.
   */
  version: z.string().min(1).max(256),
  /** `displayName`, control characters replaced; null when absent. */
  name: z.string().min(1).max(200).nullable(),
  /** `description` as plain text, at most 1000 characters ('' when absent). */
  description: z.string().max(1000),
  dependencies: z.array(NeoForgeDependencySchema).max(MAX_NEOFORGE_DEPENDENCIES),
})
export type NeoForgeModEntry = z.infer<typeof NeoForgeModEntrySchema>

/** What META-INF/neoforge.mods.toml declares, read once at import (D-230). */
export const NeoForgeModMetadataSchema = z.object({
  /** `modLoader` (`javafml`, `lowcodefml`…). */
  modLoader: z.string().min(1).max(64),
  /** `loaderVersion`, a Maven version range of the language loader, as written. */
  loaderVersion: z.string().max(256),
  /** `license`, plain text; null when absent. */
  license: z.string().max(1000).nullable(),
  /** Every `[[mods]]` entry, in file order; the first names the jar. */
  mods: z.array(NeoForgeModEntrySchema).min(1).max(MAX_NEOFORGE_MODS_PER_JAR),
  /** How many `[[mixins]]` configurations it declares. */
  mixins: count,
  /** How many `[[accessTransformers]]` it declares. */
  accessTransformers: count,
})
export type NeoForgeModMetadata = z.infer<typeof NeoForgeModMetadataSchema>

/** One entry of META-INF/jarjar/metadata.json: a jar nested by NeoForge's Jar-in-Jar (D-230). */
export const JarJarEntrySchema = z.object({
  /** Maven group and artifact: the identity the loader selects one version of. */
  group: z.string().min(1).max(256),
  artifact: z.string().min(1).max(256),
  /** `version.artifactVersion`, as written. */
  version: z.string().min(1).max(256),
  /** `version.range`, a Maven version range, as written. */
  range: z.string().max(256),
})
export type JarJarEntry = z.infer<typeof JarJarEntrySchema>

// ---------------------------------------------------------------------------------------------
// The mods kept by Cubefolio: <data>/environments/mods/<sha256>.jar and <sha256>.json

/** How deep nested jars are read: a jar inside a jar inside a jar… (Fabric API nests one level). */
export const MAX_NESTED_DEPTH = 4
/** Most nested jars one imported jar holds, all levels counted. */
export const MAX_NESTED_JARS = 512

/**
 * A jar inside an imported jar, kept extracted under mods/nested/<sha256>.jar: `jars` of fabric.mod.json
 * (Fabric), or META-INF/jarjar/metadata.json (NeoForge, wave U6C).
 */
export const NestedModSchema = z.object({
  /** The jar paths from the imported jar down to this one: `["META-INF/jars/a.jar"]`, one per level. */
  path: z.array(JarPathSchema).min(1).max(MAX_NESTED_DEPTH),
  sha256: Sha256Schema,
  bytes: count,
  /**
   * null: a nested jar without fabric.mod.json. Fabric Loader 0.20.1 skips it (only a mod is loaded from
   * a nested jar); it is kept so the record says what the jar holds. Always null in a NeoForge record.
   */
  fabric: FabricModMetadataSchema.nullable(),
  /**
   * Wave U6C, NeoForge records only (absent in a Fabric record, whose bytes stay as U6B wrote them): its
   * neoforge.mods.toml, null for a plain library (which NeoForge loads as a library, not a mod).
   */
  neoforge: NeoForgeModMetadataSchema.nullable().optional(),
  /** Wave U6C, NeoForge records only: its entry in the outer jar's META-INF/jarjar/metadata.json. */
  jarJar: JarJarEntrySchema.optional(),
})
export type NestedMod = z.infer<typeof NestedModSchema>

/** The class file versions a jar's classes need (D-221). */
export const ClassVersionSchema = z.object({
  /** Highest class file major version found among the jar's classes and its nested jars' (52: Java 8). */
  classMajor: z.int().min(45).max(255),
  /** The Java release that reads it: classMajor - 44 (8 for 52, 21 for 65, 25 for 69). */
  java: z.int().min(1).max(211),
  /** A class that needs it: its path, after the nested jar's path when it is in one (`a.jar!/x/Y.class`). */
  file: z.string().min(1).max(2048),
})
export type ClassVersion = z.infer<typeof ClassVersionSchema>

/** The Java release of a class file major version (52 → 8). */
export function javaOfClassMajor(classMajor: number): number {
  return classMajor - 44
}

/** A namespace of `assets/<namespace>/`, as the game reads it. */
export const AssetNamespaceSchema = z.string().regex(/^[a-z0-9_.-]{1,64}$/)

const modRecordFields = {
  format: z.literal(FILE_FORMATS.mod.format),
  formatVersion: formatVersionSchema(1),
  /** SHA-256 of `<sha256>.jar`, the jar byte for byte as it was imported: its identity. */
  sha256: Sha256Schema,
  /** The file name it was imported from. */
  fileName: SourceNameSchema,
  /** The name shown: fabric.mod.json `name` (else its `id`); the first `[[mods]]` `displayName` (else its `modId`). */
  name: SourceNameSchema,
  importedAt: IsoDateSchema,
  bytes: count,
  /** File entries of the jar (folders not counted). */
  files: count,
  /** Every nested jar, all levels, in the order the jar's metadata lists them (depth first). */
  nested: z.array(NestedModSchema).max(MAX_NESTED_JARS),
  /** null when the jar and its nested jars hold no class. */
  classVersion: ClassVersionSchema.nullable(),
  /** Namespaces under `assets/` of the jar and of the nested jars its loader reads, sorted. */
  assetNamespaces: z.array(AssetNamespaceSchema).max(256),
  /**
   * When the user accepted that this mod runs its own code on this computer (the warning before its
   * first launch, D-225); null until then. A mod is never launched before.
   */
  approvedAt: IsoDateSchema.nullable(),
}

/** A Fabric mod's record (wave U6B): written mas.mod 1.0, byte for byte as U6B wrote it. */
export const FabricModRecordSchema = z.object({
  ...modRecordFields,
  loader: z.literal('fabric'),
  fabric: FabricModMetadataSchema,
})
export type FabricModRecord = z.infer<typeof FabricModRecordSchema>

/**
 * A NeoForge mod's record (wave U6C, D-230): written mas.mod 1.1, so that an application of wave U6B,
 * which reads `loader: "fabric"` only, names it unreadable instead of launching it with Fabric.
 */
export const NeoForgeModRecordSchema = z.object({
  ...modRecordFields,
  loader: z.literal('neoforge'),
  neoforge: NeoForgeModMetadataSchema,
})
export type NeoForgeModRecord = z.infer<typeof NeoForgeModRecordSchema>

/** <data>/environments/mods/<sha256>.json (mas.mod 1.x): one imported mod, Fabric or NeoForge. */
export const ModRecordSchema = z
  .discriminatedUnion('loader', [FabricModRecordSchema, NeoForgeModRecordSchema])
  .meta({ title: 'Cubefolio mod', description: '<data>/environments/mods/<sha256>.json (mas.mod 1.x).' })
export type ModRecord = z.infer<typeof ModRecordSchema>

/** The `formatVersion` a mod record is written with: 1.0 for Fabric (as in U6B), 1.1 for NeoForge (D-230). */
export function modRecordFormatVersion(loader: KeptModLoader): '1.0' | '1.1' {
  return loader === 'fabric' ? '1.0' : '1.1'
}

/** The mod id a record is known by: fabric.mod.json `id`, or the first `[[mods]]` `modId`. */
export function modIdOf(record: ModRecord): string {
  return record.loader === 'fabric' ? record.fabric.id : record.neoforge.mods[0]!.modId
}

/** The version shown for a record: fabric.mod.json `version`, or the first `[[mods]]` `version`. */
export function modVersionOf(record: ModRecord): string {
  return record.loader === 'fabric' ? record.fabric.version : record.neoforge.mods[0]!.version
}

/** The most mods one collection renders with. */
export const MAX_MODS = 256

/** A mod of a collection's environment (collection.json 1.2, `profile.mods`). */
export const ModRefSchema = z.object({
  sha256: Sha256Schema,
  /** The name shown, copied from the mod's record when it was chosen. */
  name: SourceNameSchema,
})
export type ModRef = z.infer<typeof ModRefSchema>

/**
 * Mods of a collection: a set, no mod twice. Fabric Loader resolves the load order, so the order of
 * the list means nothing: it is written in SHA-256 order (sortModRefs), so the same set gives the
 * same bytes and the same environment.
 */
export const ModListSchema = z
  .array(ModRefSchema)
  .max(MAX_MODS)
  .refine((mods) => new Set(mods.map((mod) => mod.sha256)).size === mods.length, { message: 'a mod is listed twice' })

/** The mods in the order collection.json writes them: by SHA-256. */
export function sortModRefs<T extends { readonly sha256: string }>(mods: readonly T[]): T[] {
  return [...mods].sort((a, b) => (a.sha256 < b.sha256 ? -1 : a.sha256 > b.sha256 ? 1 : 0))
}

// ---------------------------------------------------------------------------------------------
// Import

/** Most jars one import takes. */
export const MAX_MOD_IMPORT_FILES = 64

/** Why a jar is refused at import (D-220). */
export const MOD_IMPORT_REFUSALS = [
  'not-found',
  /** Not a ZIP archive, or not a .jar. */
  'not-a-jar',
  'unreadable',
  /** An entry whose name could leave a folder, or a link. */
  'unsafe-entry',
  'encrypted',
  'too-many-entries',
  'too-large',
  'corrupt',
  /** Neither fabric.mod.json nor a NeoForge or Forge descriptor at the root. */
  'no-mod-metadata',
  /** fabric.mod.json or neoforge.mods.toml cannot be read (`detail` names the field or the line). */
  'invalid-mod-metadata',
  /** A Forge mod (META-INF/mods.toml, `loader` forge, `modId`): Forge is not supported (D-229). */
  'loader-not-supported',
  /** A nested jar the jar's metadata lists is missing or cannot be read (`detail` names it). */
  'nested-jar',
  'cancelled',
  /**
   * Wave U6C: the jar holds the descriptors of two loaders (fabric.mod.json and neoforge.mods.toml,
   * `detail` names both): which one Cubefolio would launch it with is not the user's choice (D-230).
   */
  'several-loaders',
] as const
export type ModImportRefusalCode = (typeof MOD_IMPORT_REFUSALS)[number]

export const ModImportRefusalSchema = z.object({
  /** The path that was given. */
  file: nonEmpty.max(32767),
  code: z.enum(MOD_IMPORT_REFUSALS),
  /** In English, for the command line and the logs; the window says it from the code. */
  message: nonEmpty,
  /** loader-not-supported: the loader read from the jar's descriptor. */
  loader: z.enum(MOD_LOADERS).nullable(),
  /** The mod id read, when one was read. */
  modId: z.string().max(256).nullable(),
  /** invalid-mod-metadata: the field; unsafe-entry and nested-jar: the entry. */
  detail: z.string().max(2048).nullable(),
})
export type ModImportRefusal = z.infer<typeof ModImportRefusalSchema>

/** `mas mods import --json`, and the result of a `mod-import` operation: each jar kept or refused. */
export const ModImportSchema = z.object({
  imported: z.array(
    z.object({
      mod: ModRecordSchema,
      /** The same jar (same SHA-256) was kept already: nothing was written. */
      alreadyPresent: z.boolean(),
    }),
  ),
  refused: z.array(ModImportRefusalSchema),
})
export type ModImport = z.infer<typeof ModImportSchema>

/** `mas mods list --json`, `mods.list`: every mod kept, newest import first. */
export const ModsListSchema = z.object({ mods: z.array(ModRecordSchema) })
export type ModsList = z.infer<typeof ModsListSchema>

// ---------------------------------------------------------------------------------------------
// Checks before any launch (D-222)

export const MOD_CHECK_LEVELS = ['error', 'warning', 'info'] as const
export type ModCheckLevel = (typeof MOD_CHECK_LEVELS)[number]

/** What a check does to the images. */
export const MOD_CHECK_EFFECTS = [
  /** The generation is refused before any launch. */
  'no-launch',
  /** The game does not load the mod: its elements are absent. */
  'not-loaded',
  /** Its elements are drawn without their models or textures. */
  'missing-files',
  /** The images may differ from what the game draws with the whole set. */
  'may-differ',
  'none',
] as const
export type ModCheckEffect = (typeof MOD_CHECK_EFFECTS)[number]

/**
 * Codes of the checks. The level and the effect follow the code (CHECK_RULES); `expected` and `found`
 * carry the versions where there are some.
 */
export const MOD_CHECK_CODES = [
  /**
   * The version has no agent of the mods' loader (no family running Fabric Loader, or no NeoForge agent,
   * wave U6C), or no agent at all.
   */
  'mods-not-supported',
  /** A mod of the collection is no longer kept under <data>/environments/mods/. */
  'mod-missing',
  /** The user has not accepted yet that this mod runs on this computer (D-225). */
  'not-approved',
  /** It replaces the game's renderer (`subject`: the id, RENDERER_REPLACING_MOD_IDS). */
  'renderer-replaced',
  /** Two jars (or a jar and Fabric itself or the agent) give the same mod id (`subject`). */
  'duplicate-mod',
  /** `depends` names a mod no jar of the environment provides (`subject`, `expected`). */
  'missing-dependency',
  /** The dependency is there, at a version the predicate refuses (`expected`, `found`). */
  'dependency-version',
  /** `depends.minecraft` refuses the collection's version (`expected`, `found`). */
  'minecraft-version',
  /**
   * `depends.fabricloader` refuses the loader of the version's agent family; for NeoForge (wave U6C), the
   * `neoforge` dependency refuses the NeoForge version, or `loaderVersion` the language loader's version
   * (`subject`: `neoforge` or the `modLoader`; `expected`, `found`).
   */
  'loader-version',
  /** `depends.java` refuses the version's Java runtime (`expected`, `found`). */
  'java-version',
  /** Its classes need a later Java than the version's runtime (`expected`: the class's, `found`). */
  'class-version',
  /** `breaks` names a mod of the environment at a version it matches. */
  'breaks',
  /** `environment` is `server`: the client does not load it. */
  'server-only',
  /** `conflicts` names a mod of the environment: Fabric Loader warns and loads both. */
  'conflicts',
  /** `recommends` names a mod the environment lacks or at another version. */
  'missing-recommended',
  /** Some mods hold textures or models, and no mod loads mod resources (MOD_RESOURCE_LOADER_IDS). */
  'no-resource-loader',
  /**
   * A version predicate cannot be checked here: on Minecraft, for a version id Fabric Loader normalises
   * in a way not reproduced; on another mod, for a `breaks` whose version is unknown. The game checks
   * it at launch.
   */
  'version-not-checked',
  /** `suggests` names a mod the environment lacks. */
  'missing-suggested',
  /**
   * Wave U6C (D-231): the mod is for another loader than the collection's (a Fabric mod with NeoForge
   * mods, or the reverse; `subject`: its loader, `expected`: the collection's loader).
   */
  'wrong-loader',
  /** Wave U6C: a NeoForge `incompatible` dependency names a mod of the environment at a version in range. */
  'incompatible',
  /**
   * Wave U6C: a NeoForge `discouraged` dependency names a mod of the environment at a version in range:
   * FancyModLoader loads both and warns.
   */
  'discouraged',
  /** Wave U6C: the NeoForge `ordering` constraints form a cycle: FancyModLoader refuses to sort the mods. */
  'dependency-cycle',
] as const
export type ModCheckCode = (typeof MOD_CHECK_CODES)[number]

/** The level and the effect of each check. */
export const MOD_CHECK_RULES: {
  readonly [C in ModCheckCode]: { readonly level: ModCheckLevel; readonly effect: ModCheckEffect }
} = {
  'mods-not-supported': { level: 'error', effect: 'no-launch' },
  'mod-missing': { level: 'error', effect: 'no-launch' },
  'not-approved': { level: 'error', effect: 'no-launch' },
  'renderer-replaced': { level: 'error', effect: 'no-launch' },
  'duplicate-mod': { level: 'error', effect: 'no-launch' },
  'missing-dependency': { level: 'error', effect: 'no-launch' },
  'dependency-version': { level: 'error', effect: 'no-launch' },
  'minecraft-version': { level: 'error', effect: 'no-launch' },
  'loader-version': { level: 'error', effect: 'no-launch' },
  'java-version': { level: 'error', effect: 'no-launch' },
  'class-version': { level: 'error', effect: 'no-launch' },
  breaks: { level: 'error', effect: 'no-launch' },
  'server-only': { level: 'warning', effect: 'not-loaded' },
  conflicts: { level: 'warning', effect: 'may-differ' },
  'missing-recommended': { level: 'warning', effect: 'may-differ' },
  'no-resource-loader': { level: 'warning', effect: 'missing-files' },
  'version-not-checked': { level: 'info', effect: 'none' },
  'missing-suggested': { level: 'info', effect: 'none' },
  'wrong-loader': { level: 'error', effect: 'no-launch' },
  incompatible: { level: 'error', effect: 'no-launch' },
  discouraged: { level: 'warning', effect: 'may-differ' },
  'dependency-cycle': { level: 'error', effect: 'no-launch' },
}

export const ModCheckSchema = z
  .object({
    code: z.enum(MOD_CHECK_CODES),
    level: z.enum(MOD_CHECK_LEVELS),
    effect: z.enum(MOD_CHECK_EFFECTS),
    /** The imported jar concerned; null for the environment as a whole. */
    mod: z
      .object({
        sha256: Sha256Schema,
        /** The id of the mod the check reads (the jar's, or a nested jar's). */
        id: z.string().min(1).max(64),
        name: SourceNameSchema,
        version: z.string().min(1).max(256),
      })
      .nullable(),
    /** The file: the jar's file name, then the nested jar inside it (`a.jar › META-INF/jars/b.jar`). */
    file: z.string().min(1).max(4096).nullable(),
    /** The other id the check is about: a dependency, `minecraft`, `java`, `fabricloader`, a renderer. */
    subject: z.string().min(1).max(64).nullable(),
    /** What the mod asks (a version predicate, a Java release); null when not applicable. */
    expected: z.string().min(1).max(1024).nullable(),
    /** What the environment has; null when nothing (a missing mod). */
    found: z.string().min(1).max(1024).nullable(),
  })
  .refine((check) => MOD_CHECK_RULES[check.code].level === check.level, { message: 'the level follows the code' })
  .refine((check) => MOD_CHECK_RULES[check.code].effect === check.effect, { message: 'the effect follows the code' })
export type ModCheck = z.infer<typeof ModCheckSchema>

/** The checks of an environment's mods for one version, errors first. */
export const ModChecksSchema = z
  .object({
    /** True when no check is an error: a generation may launch the game. */
    launchable: z.boolean(),
    checks: z.array(ModCheckSchema).max(8192),
  })
  .refine((value) => value.launchable === !value.checks.some((check) => check.level === 'error'), {
    message: 'launchable is true exactly when no check is an error',
  })
export type ModChecks = z.infer<typeof ModChecksSchema>

// ---------------------------------------------------------------------------------------------
// What each element of a modded game comes from (D-226)

/**
 * - `in-files`: present in the files: models and textures of its own mod (or of the game) describe it;
 * - `registered`: registered at load: the game lists it, but no file of the environment describes it
 *   (a model or a texture is missing), so the game draws its fallback;
 * - `generated`: generated at run time: the game draws it by code (entity portraits, tints, special
 *   renderers);
 * - `environment`: dependent on the environment: its image uses a file another mod or a pack provides;
 * - `not-renderable`: the render failed; `failureCode` says why.
 */
export const ELEMENT_ORIGINS = ['in-files', 'registered', 'generated', 'environment', 'not-renderable'] as const
export type ElementOrigin = (typeof ELEMENT_ORIGINS)[number]

export const ElementOriginCountsSchema = z.partialRecord(z.enum(ELEMENT_ORIGINS), count)
export type ElementOriginCounts = z.infer<typeof ElementOriginCountsSchema>
