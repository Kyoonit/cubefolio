// Shared types of the environments/ folder (wave U6A, D-210 to D-218), fixed before the U6A lots
// started: each module implements its part against them, and workflows/, the engine and the command
// line consume them. Changing one is a coordination decision, not a local edit.
//
// environments/ keeps the resource packs a collection renders with (<data>/environments/packs/, by
// SHA-256), reads their pack.mcmeta, tells the pack format of a version and the compatibility of a
// pack with it, resolves the environment of a collection, and opens the packs as layers of a
// layered resource source (resources/layeredSource.ts). It imports platform/ and resources/ only.
//
// Modules and their exports:
//   packMetadata.ts  parsePackMetadata(bytes): PackMetadata; PackMetadataError
//   packFormats.ts   versionPackFormat(version, clientJar | null): Promise<PackFormat | null>;
//                    packLimitFor(version): PackLimit | null; isTexturePackEra(version): boolean
//   compatibility.ts packCompatibility(metadata, version, versionFormat): PackCompatibility
//   packStore.ts     createPackStore(options): PackStore; PackImportError
//   environment.ts   environmentId(refs); resolveEnvironment(...); environmentSources(...);
//                    EnvironmentError
//   packLayers.ts    openEnvironmentLayers(environment): Promise<OpenedLayers>
import type {
  AgentLoader,
  AssetSource,
  KeptModLoader,
  ModChecks,
  ModImport,
  ModRecord,
  ModRef,
  PackCompatibility,
  PackImport,
  PackOrigin,
  ResourcePackRecord,
  ResourcePackRef,
} from '@mas/contracts'
import type { Logger } from '../platform/logger.ts'
import type { ResourceLayer } from '../resources/layeredSource.ts'

/** Name of the folder under <data>/ (platform/paths.ts DATA_SUBFOLDERS.environments). */
export const ENVIRONMENTS_FOLDER = 'environments'
/** Packs: <data>/environments/packs/<sha256>.zip and <sha256>.json. */
export const PACKS_FOLDER = 'packs'

export interface PackImportProgress {
  /** Bytes read from the source so far (the ZIP, or the folder's files). */
  readonly doneBytes: number
  /** null while unknown. */
  readonly totalBytes: number | null
}

export interface PackImportOptions {
  readonly signal?: AbortSignal | undefined
  readonly onProgress?: ((progress: PackImportProgress) => void) | undefined
}

/** The packs kept under <data>/environments/packs/. Never deletes a pack (I-5). */
export interface PackStore {
  /** <data>/environments/packs */
  readonly dir: string
  /**
   * Every pack kept, newest import first. A record that cannot be read is not listed and is logged
   * (its ZIP stays): `problems` names it, so nothing is hidden.
   */
  list(): Promise<{ readonly packs: ResourcePackRecord[]; readonly problems: readonly string[] }>
  /** The record of a pack, or null when it is not kept (or its ZIP is missing). */
  get(sha256: string): Promise<ResourcePackRecord | null>
  /** <dir>/<sha256>.zip (whether or not it exists). */
  zipPath(sha256: string): string
  /**
   * Checks a ZIP or a folder as untrusted input and keeps it: a ZIP byte for byte, a folder zipped.
   * An identical pack (same SHA-256) is not written again (`alreadyPresent`). PackImportError when
   * the input is refused, with a code the window and the command line explain.
   */
  import(path: string, origin: PackOrigin, options?: PackImportOptions): Promise<PackImport>
}

export interface PackStoreOptions {
  /** The engine data folder: the store is <dataDir>/environments/packs/. */
  readonly dataDir: string
  readonly logger?: Logger | undefined
  /** For tests. */
  readonly now?: (() => Date) | undefined
}

// ---------------------------------------------------------------------------------------------
// Mods: Fabric (wave U6B, D-219 to D-227) and NeoForge (wave U6C, D-228 to D-234). Modules:
//   fabricModJson.ts parseFabricModJson(bytes): FabricModMetadata; FabricModJsonError (code, field)
//   modVersions.ts   parseFabricVersion, matchesPredicate(version, predicate), fabricMinecraftVersion(id)
//   classVersion.ts  classFileMajor(bytes): number | null
//   modStore.ts      createModStore(options): ModStore; ModImportError (code, loader, modId, detail)
//   modChecks.ts     checkMods(mods, game): ModChecks
//   modLayers.ts     openModLayers(mods, loader?, context?): Promise<OpenedLayers> (NeoForge order: U6C)
//   environment.ts   environmentId(packs, mods?); resolveEnvironment(store, refs, version, clientJar, mods?)

/** Mods: <data>/environments/mods/<sha256>.jar and <sha256>.json; nested jars in nested/<sha256>.jar. */
export const MODS_FOLDER = 'mods'
/** Nested jars, extracted at import and kept by their own SHA-256: <data>/environments/mods/nested/. */
export const NESTED_MODS_FOLDER = 'nested'

export interface ModImportProgress {
  /** Jars done so far, out of the jars given. */
  readonly doneFiles: number
  readonly totalFiles: number
}

export interface ModImportOptions {
  readonly signal?: AbortSignal | undefined
  readonly onProgress?: ((progress: ModImportProgress) => void) | undefined
}

/** One jar imported: its record, and whether the same jar was kept already. */
export interface ModImportOne {
  readonly mod: ModRecord
  readonly alreadyPresent: boolean
}

/** The Fabric mods kept under <data>/environments/mods/. Never deletes a mod (I-5). */
export interface ModStore {
  /** <data>/environments/mods */
  readonly dir: string
  /** Every mod kept, newest import first; a record that cannot be read is named in `problems`. */
  list(): Promise<{ readonly mods: ModRecord[]; readonly problems: readonly string[] }>
  /** The record of a mod, or null when it is not kept (or its jar is missing). */
  get(sha256: string): Promise<ModRecord | null>
  /** <dir>/<sha256>.jar (whether or not it exists). */
  jarPath(sha256: string): string
  /** <dir>/nested/<sha256>.jar: a nested jar extracted at import (whether or not it exists). */
  nestedJarPath(sha256: string): string
  /**
   * Checks one jar as untrusted input and keeps it byte for byte, with its nested jars extracted.
   * ModImportError when refused (a Forge jar: `loader-not-supported`; NeoForge jars are kept since U6C).
   */
  importJar(path: string, options?: ModImportOptions): Promise<ModImportOne>
  /**
   * Imports several jars, each on its own: a refusal does not stop the others (ModImport). Throws only
   * when cancelled.
   */
  importJars(paths: readonly string[], options?: ModImportOptions): Promise<ModImport>
  /**
   * Records that the user accepted these mods to run on this computer (D-225): `approvedAt` of each
   * record still null is set to `at`, atomically; a mod accepted before keeps its date. Throws for a
   * mod not kept.
   */
  approve(sha256s: readonly string[], at: Date): Promise<void>
}

export interface ModStoreOptions {
  /** The engine data folder: the store is <dataDir>/environments/mods/. */
  readonly dataDir: string
  readonly logger?: Logger | undefined
  /** For tests. */
  readonly now?: (() => Date) | undefined
}

/** One mod of a resolved environment. */
export interface ResolvedMod {
  readonly ref: ModRef
  readonly record: ModRecord
  /** <data>/environments/mods/<sha256>.jar, checked present. */
  readonly jarPath: string
  /**
   * Its nested jars (record.nested, any depth) by SHA-256: <data>/environments/mods/nested/<sha256>.jar,
   * checked present. The layers of the mod read them without the store.
   */
  readonly nestedJarPaths: Readonly<Record<string, string>>
  /** Source id (`mod-<12 hex>`), as in index.json 1.1. */
  readonly sourceId: string
}

/**
 * What the game of a version gives mods, for the checks (modChecks.ts): its version id, the Fabric
 * Loader of its agent family (null: the family runs Ornithe, or no agent), the major of its Java runtime
 * (null while the version file is not installed) and the agent's own mod id (it is in mods/ too).
 */
export interface ModGame {
  readonly version: string
  readonly family: string | null
  readonly loader: { readonly kind: AgentLoader; readonly version: string } | null
  readonly javaMajor: number | null
  readonly agentModId: string | null
  /**
   * Wave U6C (D-231): for a NeoForge agent, the FancyModLoader version of its NeoForge release (the
   * version `javafml` reports to `loaderVersion`); null or absent otherwise.
   */
  readonly fmlVersion?: string | null | undefined
}

/** What resolveEnvironment needs to add the mods of a collection (wave U6B). */
export interface ModEnvironmentInput {
  readonly store: ModStore
  /**
   * Wave U6C (D-231): the loader of the collection's mods (collectionModLoader); `game` describes the
   * version's agent of that loader. Absent: `fabric`, as in U6B.
   */
  readonly loader?: KeptModLoader | undefined
  /** The collection's mods (a set). */
  readonly refs: readonly ModRef[]
  readonly game: ModGame
}

/** One pack of a resolved environment. */
export interface ResolvedPack {
  readonly ref: ResourcePackRef
  readonly record: ResourcePackRecord
  /** <data>/environments/packs/<sha256>.zip, checked present. */
  readonly zipPath: string
  readonly compatibility: PackCompatibility
  /** Source id (`pack-<12 hex>`), as in index.json 1.1. */
  readonly sourceId: string
}

/**
 * The environment of a collection for one version, ready to launch and to read: every pack kept,
 * none incompatible, every partial one accepted, within the version's limit; every mod kept, accepted
 * to run, its checks without error (wave U6B).
 */
export interface ResolvedEnvironment {
  /** environmentId of the packs and the mods: `env-<12 hex>`; names the instance folder. */
  readonly id: string
  readonly version: string
  /**
   * Top first: the first wins. Packs and mods are never both empty (a collection without either has
   * no environment); before wave U6B there were always packs.
   */
  readonly packs: readonly ResolvedPack[]
  /**
   * Wave U6B: the mods, sorted by SHA-256 (a set; Fabric Loader orders them). Absent or empty: no mod,
   * as an environment of U6A.
   */
  readonly mods?: readonly ResolvedMod[] | undefined
  /** Wave U6B: the checks of the mods, which have no error here (warnings and notes only). */
  readonly modChecks?: ModChecks | undefined
  /**
   * Wave U6B (D-224): true when a mod of the environment loads mod resources (MOD_RESOURCE_LOADER_IDS),
   * so the game reads the mods' assets/ as resources and the mods are layers of the resource source.
   */
  readonly modResourcesLoaded?: boolean | undefined
  /**
   * Wave U6C (D-231): the loader of the mods (`neoforge` launches the version's NeoForge agent).
   * Absent: `fabric`, or no mod.
   */
  readonly modLoader?: KeptModLoader | undefined
}

/** Pack layers opened for reading; close them when done (they hold the ZIP files open). */
export interface OpenedLayers {
  /** Highest priority first; the caller adds the game's jar as the last layer. */
  readonly layers: readonly ResourceLayer[]
  close(): Promise<void>
}

/** Why an environment cannot render now. */
export const ENVIRONMENT_PROBLEMS = [
  /** A pack of the collection is no longer kept under <data>/environments/packs/. */
  'pack-missing',
  /** A pack is `incompatible` with the version. */
  'pack-incompatible',
  /** A pack is `partial` and the user did not accept it (allowIncompatible false). */
  'pack-not-accepted',
  /** The version is before 1.6.1 (texture packs, D-213). */
  'texture-packs',
  /** More packs than the version applies (one in 1.6.x, D-214). */
  'too-many-packs',
  /** The pack format of the version cannot be read (its game files are not installed). */
  'version-format-unknown',
  /** Wave U6B: the version has no agent of the mods' loader (no Fabric family, no NeoForge agent: U6C). */
  'mods-not-supported',
  /** Wave U6B: a mod of the collection is no longer kept under <data>/environments/mods/. */
  'mod-missing',
  /** Wave U6B: a mod was never accepted to run on this computer (D-225). */
  'mod-not-approved',
  /** Wave U6B: a check of the mods is an error (EnvironmentError.modChecks lists them all). */
  'mod-checks',
] as const
export type EnvironmentProblem = (typeof ENVIRONMENT_PROBLEMS)[number]

/** Helper type of environment.ts: the sources of an environment, top first, the game last. */
export type EnvironmentSources = readonly AssetSource[]
