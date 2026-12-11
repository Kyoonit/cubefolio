// Names and versions of the library's files (docs/ASSET_FORMAT.md, parts A and B), and the rule that
// reads them (B.3): any 1.x is read, unknown fields are ignored, another major is refused clearly.
import { z } from 'zod'

/**
 * The latest format version of the public index ("formatVersion"). A reader refuses an unknown major.
 * 1.1 (wave U6A, D-211): `sources` and each element's `source`, written only by a collection that
 * renders with resource packs; an index without them is still written 1.0 (assetIndexFormatVersion).
 */
export const ASSET_FORMAT_VERSION = '1.1'

/** `format` and the `formatVersion` this version of the studio writes, for every file of a library. */
export const FILE_FORMATS = {
  /** library.json (A.4). 1.1: a collection folder is named after the display name (D-139). */
  library: { format: 'mas.library', version: '1.1' },
  /** library-journal.json, the library-level operation in progress (A.6, D-139). */
  libraryJournal: { format: 'mas.library-journal', version: '1.0' },
  /**
   * collections/<id>/collection.json (A.5). 1.1: `profile.sizes`, optional (D-153), and resource packs
   * in `profile.resourcePacks` (D-210); 1.2: Fabric mods in `profile.mods`, optional (D-219); 1.3:
   * `profile.modLoader` `neoforge` with NeoForge mods (wave U6C, D-231). Each collection is written with
   * the lowest version its profile needs (collectionFormatVersion): one of one size without packs or mods
   * is still 1.0, one with packs alone 1.1, one with Fabric mods 1.2.
   */
  collection: { format: 'mas.collection', version: '1.3' },
  /** LIBRARY/index.json, the public index (part B). 1.1: `sources` and `source`, optional (D-211). */
  assetIndex: { format: 'mas.asset-index', version: ASSET_FORMAT_VERSION },
  /**
   * UPDATED/<version>/update-plan.json (A.1). 1.1: `cache` and each entry's `cached`, written only by a
   * preview that used the shared render cache (wave U7, D-235); any other plan is still written 1.0
   * (updatePlanFormatVersion).
   */
  updatePlan: { format: 'mas.update-plan', version: '1.1' },
  /** METADATA/journal.json and METADATA/journals/<id>.json (A.6). */
  journal: { format: 'mas.journal', version: '1.0' },
  /**
   * REPORTS/<id>.json (A.6). 1.1: each failure's `expected` and `lists.noLongerExpected`, written only by a
   * report that has something to tell about expected failures (D-248); any other report is still 1.0
   * (reportFormatVersion).
   */
  report: { format: 'mas.report', version: '1.1' },
  /** METADATA/fingerprints.json (A.6). */
  fingerprints: { format: 'mas.fingerprints', version: '1.0' },
  /**
   * METADATA/resource-graph.json (A.6). 1.1: `sources` and `providers`, written only with resource
   * packs (D-211); a graph without them is still written 1.0 (resourceGraphFormatVersion).
   */
  resourceGraph: { format: 'mas.resource-graph', version: '1.1' },
  /** METADATA/category-overrides.json (A.3). */
  categoryOverrides: { format: 'mas.category-overrides', version: '1.0' },
  /** METADATA/id-mappings.json (A.6). */
  idMappings: { format: 'mas.id-mappings', version: '1.0' },
  /** METADATA/expected-failures.json (A.6): the failures acknowledged as expected (D-248). */
  expectedFailures: { format: 'mas.expected-failures', version: '1.0' },
  /** METADATA/history.json (A.6). 1.1: summaryCode and summaryParams, optional. */
  history: { format: 'mas.history', version: '1.1' },
  /**
   * export.json at the root of an export (C.2). 1.1: `sizes` and `contents.sizes`, written only by an
   * export of several sizes (D-154); an export of one size is still written 1.0
   * (exportManifestFormatVersion). 1.2: `environment`, written only by the export of a collection that
   * renders with resource packs or mods (wave U7, D-238).
   */
  exportManifest: { format: 'mas.export', version: '1.2' },
  /** sheets/sprites.json of an export (C.4). */
  spriteSheets: { format: 'mas.sprite-sheets', version: '1.0' },
  /** <data>/environments/packs/<sha256>.json, an imported resource pack (wave U6A, D-210). */
  resourcePack: { format: 'mas.resource-pack', version: '1.0' },
  /**
   * <data>/environments/mods/<sha256>.json, an imported mod (wave U6B, D-220). 1.1: NeoForge mods
   * (`loader: "neoforge"`, wave U6C, D-230); a Fabric mod's record is still written 1.0
   * (modRecordFormatVersion).
   */
  mod: { format: 'mas.mod', version: '1.1' },
} as const
export type FileFormatName = keyof typeof FILE_FORMATS

const VERSION_PATTERN = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/

export interface FormatVersion {
  readonly major: number
  readonly minor: number
}

/** `"1.0"` → `{ major: 1, minor: 0 }`; null for anything else. */
export function parseFormatVersion(text: string): FormatVersion | null {
  const match = VERSION_PATTERN.exec(text)
  if (match === null) return null
  return { major: Number(match[1]), minor: Number(match[2]) }
}

/** The `formatVersion` field of a file of major `major`: any minor is accepted (B.3). */
export function formatVersionSchema(major: number) {
  return z.string().regex(new RegExp(`^${major}\\.(0|[1-9][0-9]*)$`), { message: `formatVersion must be ${major}.x` })
}

/** A file that is not of the expected format, or of a major this version cannot read. */
export class FormatVersionError extends Error {
  /** The expected `format`, for example `mas.asset-index`. */
  readonly format: string
  /** What the file holds in `format` and `formatVersion` (null when absent or not text). */
  readonly foundFormat: string | null
  readonly foundVersion: string | null
  /** The major this version reads. */
  readonly supportedMajor: number

  constructor(format: string, foundFormat: string | null, foundVersion: string | null, supportedMajor: number) {
    let message: string
    if (foundFormat !== format) {
      message = `not a ${format} file: format is ${foundFormat === null ? 'missing' : JSON.stringify(foundFormat)}`
    } else if (foundVersion === null || parseFormatVersion(foundVersion) === null) {
      message = `${format}: formatVersion is ${foundVersion === null ? 'missing' : `not a version: ${JSON.stringify(foundVersion)}`}`
    } else {
      message =
        `${format} ${foundVersion} cannot be read: this version of Cubefolio reads ` +
        `${supportedMajor}.x only. A newer major needs a newer reader (docs/ASSET_FORMAT.md, B.3).`
    }
    super(message)
    this.name = 'FormatVersionError'
    this.format = format
    this.foundFormat = foundFormat
    this.foundVersion = foundVersion
    this.supportedMajor = supportedMajor
  }
}

/**
 * Checks `format` and the major of `formatVersion` before the schema runs, so that a file of
 * another major gets a clear message rather than a list of field errors. Returns the version read.
 */
export function checkFormatHeader(value: unknown, name: FileFormatName): FormatVersion {
  const { format, version } = FILE_FORMATS[name]
  const supportedMajor = parseFormatVersion(version)?.major ?? 1
  const record = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
  const foundFormat = typeof record.format === 'string' ? record.format : null
  const foundVersion = typeof record.formatVersion === 'string' ? record.formatVersion : null
  const parsed = foundVersion === null ? null : parseFormatVersion(foundVersion)
  if (foundFormat !== format || parsed === null || parsed.major !== supportedMajor) {
    throw new FormatVersionError(format, foundFormat, foundVersion, supportedMajor)
  }
  return parsed
}

/**
 * Reads a library file: header first (FormatVersionError), then the schema (ZodError). Unknown fields
 * of a newer minor are dropped from the result. A writer must not rewrite a file of a newer minor
 * than the one it writes, or it would lose those fields: `isNewerMinor` tells.
 */
export function parseLibraryFile<S extends z.ZodType>(schema: S, value: unknown, name: FileFormatName): z.output<S> {
  checkFormatHeader(value, name)
  return schema.parse(value)
}

/** True when `found` (a valid version text) is a later minor of the same major than what we write. */
export function isNewerMinor(found: string, name: FileFormatName): boolean {
  const ours = parseFormatVersion(FILE_FORMATS[name].version)
  const theirs = parseFormatVersion(found)
  return ours !== null && theirs !== null && theirs.major === ours.major && theirs.minor > ours.minor
}

// Shared field schemas of the library formats.

/** ISO 8601 date with an offset, as every library file writes it. */
export const IsoDateSchema = z.iso.datetime({ offset: true })
/** SHA-256 of a file, 64 lower-case hexadecimal digits. */
export const Sha256Schema = z.string().regex(/^[0-9a-f]{64}$/)

/**
 * A Minecraft version id as the official manifest writes it (`26.3`, `1.8`, `1.21.11`), safe as a
 * folder name: `NEW/<version>/`, `ARCHIVE/<version>/`. Same rule as the version store (wave 02).
 */
export const MinecraftVersionSchema = z
  .string()
  .max(64)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._+-]*$/)
  .refine((version) => !version.endsWith('.'), { message: 'a version id cannot end with a dot' })

/** Who wrote a file: `{ "name": "Cubefolio", "version": "0.6.0" }`. */
export const GENERATOR_NAME = 'Cubefolio'
export const GeneratorSchema = z.object({ name: z.string().min(1), version: z.string().min(1) })
export type Generator = z.infer<typeof GeneratorSchema>
