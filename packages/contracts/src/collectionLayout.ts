// Layout of a library on the disk (docs/ASSET_FORMAT.md, A.1): the names of every folder and file,
// and pure functions that compose the relative paths, always with `/` separators. The engine joins
// them to a real folder through platform/safePath; nothing here touches the disk.
import { z } from 'zod'
import { MinecraftVersionSchema } from './assetFormat.ts'
import { isWindowsDeviceName } from './assetNaming.ts'

// Library root.
export const LIBRARY_MANIFEST_FILE = 'library.json'
export const COLLECTIONS_DIR = 'collections'
/** Held while library.json is modified (collection created, renamed, duplicated). */
export const LIBRARY_LOCK_FILE = 'library.lock'
/**
 * The library-level operation in progress (a collection folder being renamed, D-139); absent when
 * none is open. Once closed, it is moved to the collection's METADATA/journals/<id>.json.
 */
export const LIBRARY_JOURNAL_FILE = 'library-journal.json'

// One collection folder: collections/<id>/.
export const COLLECTION_MANIFEST_FILE = 'collection.json'
/** The only part consumers read. */
export const LIBRARY_DIR = 'LIBRARY'
export const ASSET_INDEX_FILE = 'index.json'
export const SCHEMA_DIR = 'schema'
export const ASSET_INDEX_SCHEMA_FILE = 'asset-index-v1.schema.json'
/** Staging area of the new elements of an update: NEW/<version>/<path>. */
export const NEW_DIR = 'NEW'
/** Staging area of the changed elements: UPDATED/<version>/<path>, plus the plan and the difference images. */
export const UPDATED_DIR = 'UPDATED'
/** Replaced images, by the version they represented: ARCHIVE/<version>/<path>. */
export const ARCHIVE_DIR = 'ARCHIVE'
export const REPORTS_DIR = 'REPORTS'
export const METADATA_DIR = 'METADATA'
/** Work in progress; may be emptied at any time outside a generation. */
export const TEMP_DIR = 'TEMP'
/** One plan per pending version, in UPDATED/<version>/ even when no image changed. */
export const UPDATE_PLAN_FILE = 'update-plan.json'
/** Difference images of an update: UPDATED/<version>/DIFF/<path>. */
export const DIFF_DIR = 'DIFF'
/** Closed transaction journals: METADATA/journals/<id>.json. */
export const JOURNALS_DIR = 'journals'
/** Held by the process that works on the collection; a second process is refused. */
export const COLLECTION_LOCK_FILE = 'collection.lock'

/** Files of METADATA/. */
export const METADATA_FILES = {
  fingerprints: 'fingerprints.json',
  resourceGraph: 'resource-graph.json',
  categoryOverrides: 'category-overrides.json',
  idMappings: 'id-mappings.json',
  /** The failures acknowledged as expected (D-248); absent until the first one. */
  expectedFailures: 'expected-failures.json',
  history: 'history.json',
  /** The transaction in progress; absent when none is open. */
  journal: 'journal.json',
} as const
export type MetadataFile = keyof typeof METADATA_FILES

export const STAGING_AREAS = [NEW_DIR, UPDATED_DIR] as const
export type StagingArea = (typeof STAGING_AREAS)[number]

const FORBIDDEN_CHARACTERS = /[<>:"\\|?*]/

function hasControlCharacter(text: string): boolean {
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) < 0x20) return true
  return false
}

/**
 * True for a Windows device name such as `con`, `lpt1.png` or `conin$`: the one definition of
 * assetNaming.ts (`isWindowsDeviceName`), kept under this name for the library's callers.
 */
export function isWindowsReservedName(segment: string): boolean {
  return isWindowsDeviceName(segment)
}

/**
 * A path relative to a library or a collection folder: `/` separators, no empty, `.` or `..`
 * segment, no drive, no character Windows refuses, no device name, no segment ending with a dot or
 * a space (Windows would drop them). What every journal operation and every stored path obeys.
 */
export function isSafeRelativePath(path: string): boolean {
  if (path.length === 0 || path.length > 1024) return false
  return path
    .split('/')
    .every(
      (segment) =>
        segment.length > 0 &&
        segment !== '.' &&
        segment !== '..' &&
        !FORBIDDEN_CHARACTERS.test(segment) &&
        !hasControlCharacter(segment) &&
        !segment.endsWith('.') &&
        !segment.endsWith(' ') &&
        !isWindowsReservedName(segment),
    )
}

export const RelativePathSchema = z
  .string()
  .refine(isSafeRelativePath, { message: 'not a safe relative path (separators /, no .., no drive)' })

/**
 * Path of an image relative to LIBRARY/ (or to a staging area, or to an export), as the index
 * writes it (A.2): lower-case segments separated by `/`, none starting with a dot or an `@`, ending
 * in `.png`. Opaque to consumers, who read it and never rebuild it.
 */
export const AssetPathSchema = z
  .string()
  .max(512)
  .regex(/^[a-z0-9_-][a-z0-9_.@-]*(\/[a-z0-9_-][a-z0-9_.@-]*)*\.png$/)
  .refine(isSafeRelativePath, { message: 'not a safe relative path' })

/** A single safe folder or file name: no separator, same rules as one segment of a relative path. */
export function isSafeSegment(segment: string): boolean {
  return !segment.includes('/') && isSafeRelativePath(segment)
}

function checked(value: string, schema: z.ZodType, what: string): string {
  if (!schema.safeParse(value).success) throw new RangeError(`not a valid ${what}: ${JSON.stringify(value)}`)
  return value
}

const version = (value: string) => checked(value, MinecraftVersionSchema, 'Minecraft version')
const assetPath = (value: string) => checked(value, AssetPathSchema, 'asset path')

/**
 * `collections/<id>`, relative to the library root: the folder of a collection in a library of
 * format 1.0, where the folder name was the collection id. Since 1.1 (D-139) a new or renamed
 * collection gets `collectionFolderPath(collectionFolderName(name))` instead.
 */
export function collectionDirPath(collectionId: string): string {
  if (!isSafeSegment(collectionId)) throw new RangeError(`not a valid collection id: ${JSON.stringify(collectionId)}`)
  return `${COLLECTIONS_DIR}/${collectionId}`
}

// Collection folders named after the display name (D-139, library.json 1.1).

/** Longest folder name of a collection, in UTF-16 code units: library paths stay short on Windows. */
export const MAX_COLLECTION_FOLDER_LENGTH = 64
/** The folder name when nothing usable is left of the display name. */
export const DEFAULT_COLLECTION_FOLDER = 'Collection'

/** Removes the spaces at both ends and the dots and spaces at the end (Windows drops them). */
function trimFolder(text: string): string {
  return text.replace(/^ +/, '').replace(/[. ]+$/, '')
}

/** At most `max` UTF-16 code units, never cutting a surrogate pair, then trimmed again. */
function capFolder(text: string, max: number): string {
  if (text.length <= max) return trimFolder(text)
  let end = max
  const last = text.charCodeAt(end - 1)
  if (last >= 0xd800 && last <= 0xdbff) end -= 1
  return trimFolder(text.slice(0, end))
}

/** `con` → `con_`, `con.txt` → `con_.txt`, `aux 2` → `aux_ 2`: the device word gets a final `_`. */
function unreserved(folder: string): string {
  if (!isWindowsReservedName(folder)) return folder
  const end = folder.search(/[ .]/)
  return end < 0 ? `${folder}_` : `${folder.slice(0, end)}_${folder.slice(end)}`
}

/**
 * The folder name of a collection from its display name (D-139): NFC; each run of white space made
 * one space; each character Windows refuses in a name (`< > : " / \ | ? *` and the control
 * characters) replaced by `_`; spaces at both ends and dots at the end trimmed; a Windows device
 * name given a `_` (`CON` → `CON_`, `con.txt` → `con_.txt`); at most 64 code units; `Collection`
 * when nothing is left. Case and accents are kept. The result always passes `isCollectionFolderName`.
 */
export function collectionFolderName(name: string): string {
  const refused = (character: string) =>
    character === '/' ||
    character.charCodeAt(0) < 0x20 ||
    character === '\u007f' ||
    FORBIDDEN_CHARACTERS.test(character)
  const replaced = Array.from(name.normalize('NFC').replace(/\s+/g, ' '), (character) =>
    refused(character) ? '_' : character,
  ).join('')
  let folder = capFolder(trimFolder(replaced), MAX_COLLECTION_FOLDER_LENGTH)
  if (folder === '') folder = DEFAULT_COLLECTION_FOLDER
  folder = capFolder(unreserved(folder), MAX_COLLECTION_FOLDER_LENGTH)
  return folder === '' ? DEFAULT_COLLECTION_FOLDER : folder
}

/** `<folder> (<n>)` for n ≥ 2, the folder shortened so that the whole stays within 64 code units. */
export function numberedCollectionFolderName(folder: string, n: number): string {
  if (!Number.isInteger(n) || n < 2) throw new RangeError(`not a folder number: ${n}`)
  const tail = ` (${n})`
  const base = capFolder(folder, MAX_COLLECTION_FOLDER_LENGTH - tail.length)
  return `${base === '' ? DEFAULT_COLLECTION_FOLDER : base}${tail}`
}

/** A folder name a collection may have: one safe segment of 1 to 64 code units, no space at its start. */
export function isCollectionFolderName(segment: string): boolean {
  return (
    segment.length > 0 &&
    segment.length <= MAX_COLLECTION_FOLDER_LENGTH &&
    !segment.startsWith(' ') &&
    isSafeSegment(segment)
  )
}

/** The key two folder names are compared by: Windows ignores case (NFC, lower case). */
export function collectionFolderKey(folder: string): string {
  return folder.normalize('NFC').toLowerCase()
}

/** `collections/<folder>`, relative to the library root. */
export function collectionFolderPath(folder: string): string {
  if (!isCollectionFolderName(folder)) throw new RangeError(`not a collection folder name: ${JSON.stringify(folder)}`)
  return `${COLLECTIONS_DIR}/${folder}`
}

/** The folder name of a `collections/<folder>` path. */
export function collectionFolderOf(collectionPath: string): string {
  const prefix = `${COLLECTIONS_DIR}/`
  if (!collectionPath.startsWith(prefix))
    throw new RangeError(`not a collection path: ${JSON.stringify(collectionPath)}`)
  return collectionPath.slice(prefix.length)
}

// Paths relative to the collection folder.

export const ASSET_INDEX_PATH = `${LIBRARY_DIR}/${ASSET_INDEX_FILE}`
export const ASSET_INDEX_SCHEMA_PATH = `${LIBRARY_DIR}/${SCHEMA_DIR}/${ASSET_INDEX_SCHEMA_FILE}`
export const JOURNAL_PATH = `${METADATA_DIR}/${METADATA_FILES.journal}`
export const COLLECTION_LOCK_PATH = `${METADATA_DIR}/${COLLECTION_LOCK_FILE}`

/** `LIBRARY/<path>`. */
export function libraryAssetPath(path: string): string {
  return `${LIBRARY_DIR}/${assetPath(path)}`
}

/** `NEW/<version>/<path>` or `UPDATED/<version>/<path>`: same tree as LIBRARY/. */
export function stagedAssetPath(area: StagingArea, minecraftVersion: string, path: string): string {
  if (!STAGING_AREAS.includes(area)) throw new RangeError(`not a staging area: ${String(area)}`)
  return `${area}/${version(minecraftVersion)}/${assetPath(path)}`
}

/** `NEW/<version>` or `UPDATED/<version>`. */
export function stagingDirPath(area: StagingArea, minecraftVersion: string): string {
  if (!STAGING_AREAS.includes(area)) throw new RangeError(`not a staging area: ${String(area)}`)
  return `${area}/${version(minecraftVersion)}`
}

/** `UPDATED/<version>/update-plan.json`: the one plan of a pending version. */
export function updatePlanPath(minecraftVersion: string): string {
  return `${UPDATED_DIR}/${version(minecraftVersion)}/${UPDATE_PLAN_FILE}`
}

/** `UPDATED/<version>/DIFF/<path>`: difference image of an element. */
export function diffImagePath(minecraftVersion: string, path: string): string {
  return `${UPDATED_DIR}/${version(minecraftVersion)}/${DIFF_DIR}/${assetPath(path)}`
}

/** `ARCHIVE/<version>/<path>`, where `version` is the one the replaced image represented (renderedWith). */
export function archiveAssetPath(minecraftVersion: string, path: string): string {
  return `${ARCHIVE_DIR}/${version(minecraftVersion)}/${assetPath(path)}`
}

/** `METADATA/<file>`. */
export function metadataFilePath(file: MetadataFile): string {
  return `${METADATA_DIR}/${METADATA_FILES[file]}`
}

/** Journal and report ids: one safe segment, up to 160 characters. */
export const OperationIdSchema = z
  .string()
  .max(160)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._+-]*$/)
  .refine(isSafeSegment, { message: 'not a safe file name' })

/** `METADATA/journals/<id>.json`: where a journal goes once committed or rolled back. */
export function closedJournalPath(journalId: string): string {
  return `${METADATA_DIR}/${JOURNALS_DIR}/${checked(journalId, OperationIdSchema, 'journal id')}.json`
}

function compactUtc(at: Date): string {
  if (Number.isNaN(at.getTime())) throw new RangeError('invalid date')
  const iso = at.toISOString() // 2026-12-01T10:42:07.000Z
  return `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}-${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}`
}

/**
 * `<yyyymmdd>-<hhmmss>-<kind>[-<version>][-<n>]` in UTC, for example `20261201-104207-integration-26.3`:
 * the id of a report (and of its journal). Sorting the ids sorts by date. `attempt` (2, 3…) is added
 * by the writer when a file of that name already exists: a report is never overwritten.
 */
export function operationId(kind: string, at: Date, minecraftVersion: string | null = null, attempt = 1): string {
  if (!/^[a-z][a-z0-9-]*$/.test(kind)) throw new RangeError(`not an operation kind: ${JSON.stringify(kind)}`)
  if (!Number.isInteger(attempt) || attempt < 1) throw new RangeError(`not an attempt number: ${attempt}`)
  let id = `${compactUtc(at)}-${kind}`
  if (minecraftVersion !== null) id += `-${version(minecraftVersion)}`
  if (attempt > 1) id += `-${attempt}`
  return checked(id, OperationIdSchema, 'operation id')
}

/** `REPORTS/<id>.json` and `REPORTS/<id>.html`: the report and its self-contained page. */
export function reportPaths(reportId: string): { readonly json: string; readonly html: string } {
  const id = checked(reportId, OperationIdSchema, 'report id')
  return { json: `${REPORTS_DIR}/${id}.json`, html: `${REPORTS_DIR}/${id}.html` }
}

/** A report file of a collection: `REPORTS/<id>.json`. */
export const ReportPathSchema = z
  .string()
  .regex(/^REPORTS\/[A-Za-z0-9][A-Za-z0-9._+-]*\.json$/)
  .refine(isSafeRelativePath, { message: 'not a safe relative path' })
