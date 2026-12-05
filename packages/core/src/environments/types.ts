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
  AssetSource,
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
 * none incompatible, every partial one accepted, within the version's limit.
 */
export interface ResolvedEnvironment {
  /** environmentId of the refs: `env-<12 hex>`; names the instance folder. */
  readonly id: string
  readonly version: string
  /** Top first: the first wins. Never empty (a collection without packs has no environment). */
  readonly packs: readonly ResolvedPack[]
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
] as const
export type EnvironmentProblem = (typeof ENVIRONMENT_PROBLEMS)[number]

/** Helper type of environment.ts: the sources of an environment, top first, the game last. */
export type EnvironmentSources = readonly AssetSource[]
