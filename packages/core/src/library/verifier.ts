// Verification of a collection (wave 06, section 6.9): what `mas library verify` reports. Read
// only: it opens collection.json, the index, the journal and every image, repairs nothing and
// suggests the action to take (regenerate a key, let the open transaction be replayed). Findings
// use the codes of VERIFICATION_CODES (libraryReport.ts).
import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import {
  ASSET_INDEX_PATH,
  AssetIndexCollectionSchema,
  AssetIndexCountsSchema,
  AssetIndexRenderSchema,
  AssetKeySchema,
  AssetPathSchema,
  type AssetRecord,
  AssetRecordSchema,
  checkFormatHeader,
  COLLECTION_MANIFEST_FILE,
  type CollectionManifest,
  CollectionManifestSchema,
  computeIndexCounts,
  findIndexDuplicates,
  GeneratorSchema,
  IsoDateSchema,
  JOURNAL_PATH,
  JournalSchema,
  LIBRARY_DIR,
  RelativePathSchema,
  Sha256Schema,
  VERIFICATION_CODES,
  type VerificationCode,
  type VerificationFinding,
  VerificationFindingSchema,
} from '@mas/contracts'
import { safeJoin, safeJoinReal } from '../platform/safePath.ts'
import { type DecodedImage, type PngDecoder, sha256Hex } from './indexBuilder.ts'

export interface VerifyOptions {
  /** imaging's decodePng and pixelHash (library may not import imaging/). */
  readonly decoder: PngDecoder
  /**
   * Versions in release order, oldest first (the version catalog). Given, the version fields of
   * every record are checked against it; absent, only the rules that need no order are.
   */
  readonly versionOrder?: readonly string[]
}

export interface VerificationResult {
  /** From collection.json, or the folder name when collection.json cannot be read. */
  readonly collectionId: string
  /** Elements listed by the index. */
  readonly checkedAssets: number
  /** PNG files found under LIBRARY/. */
  readonly checkedFiles: number
  /** Sorted by code (order of VERIFICATION_CODES), then key, path and message. */
  readonly findings: VerificationFinding[]
}

function isMissingFile(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function issuesText(issues: readonly { path: readonly PropertyKey[]; message: string }[]): string {
  return issues
    .map((issue) => (issue.path.length === 0 ? issue.message : `${issue.path.map(String).join('.')}: ${issue.message}`))
    .join('; ')
}

/** `mas collection regenerate --collection <id> --keys "<key>"`. */
export function regenerateSuggestion(collectionId: string, keys: readonly string[]): string {
  return `mas collection regenerate --collection ${collectionId} --keys ${keys.map((key) => `"${key}"`).join(',')}`
}

/** What to do about a damaged image of a frozen collection, which no command may rewrite. */
export function frozenRepairSuggestion(collectionId: string): string {
  return (
    `the collection "${collectionId}" is frozen and cannot be regenerated: put the file back from a copy of the ` +
    'library, or render that version again in a new collection (mas collection create)'
  )
}

const CODE_RANK = new Map<string, number>(VERIFICATION_CODES.map((code, rank) => [code, rank]))

function compareFindings(a: VerificationFinding, b: VerificationFinding): number {
  return (
    (CODE_RANK.get(a.code) ?? 0) - (CODE_RANK.get(b.code) ?? 0) ||
    compareText(a.key ?? '', b.key ?? '') ||
    compareText(a.path ?? '', b.path ?? '') ||
    compareText(a.message, b.message)
  )
}

/** What one entry of the index gives, valid or not: the fields the file checks need. */
interface IndexedFile {
  readonly key: string | null
  /** Relative to LIBRARY/, when the entry gives a valid path. */
  readonly path: string | null
  readonly sha256: string | null
  readonly width: number | null
  readonly height: number | null
  readonly record: AssetRecord | null
}

function indexedFile(raw: unknown): IndexedFile {
  const value = isObject(raw) ? raw : {}
  const text = (field: string, check: (text: string) => boolean): string | null => {
    const found = value[field]
    return typeof found === 'string' && check(found) ? found : null
  }
  const size = (field: string): number | null => {
    const found = value[field]
    return typeof found === 'number' && Number.isInteger(found) && found > 0 ? found : null
  }
  const parsed = AssetRecordSchema.safeParse(raw)
  return {
    key: text('key', (key) => AssetKeySchema.safeParse(key).success),
    path: text('path', (file) => AssetPathSchema.safeParse(file).success),
    sha256: text('sha256', (hash) => Sha256Schema.safeParse(hash).success),
    width: size('width'),
    height: size('height'),
    record: parsed.success ? parsed.data : null,
  }
}

/**
 * Rules between a record and its collection that the schema alone cannot see: the folder of the
 * path is the category (A.2); a collection of a fixed version holds only images of that version
 * (I-2); with the release order, addedIn ≤ updatedIn ≤ verifiedWith, addedIn ≤ renderedWith ≤
 * verifiedWith ≤ the collection's version, and verifiedWith < removedIn ≤ the collection's version.
 */
export function recordVersionProblems(
  record: AssetRecord,
  collection: Pick<CollectionManifest, 'kind' | 'minecraftVersion'>,
  versionOrder?: readonly string[],
): string[] {
  const problems: string[] = []
  if (record.path.split('/')[0] !== record.category) {
    problems.push(`the path ${record.path} is not in the folder of its category ${record.category}`)
  }
  if (collection.kind !== 'current') {
    for (const field of ['renderedWith', 'verifiedWith'] as const) {
      if (record[field] !== collection.minecraftVersion) {
        problems.push(
          `${field} is ${record[field]}: a ${collection.kind} collection of ${collection.minecraftVersion} holds images of that version only`,
        )
      }
    }
  }
  if (versionOrder === undefined) return problems
  const rank = new Map(versionOrder.map((version, index) => [version, index]))
  const fields = ['renderedWith', 'verifiedWith', 'addedIn', 'updatedIn', 'removedIn'] as const
  for (const field of fields) {
    const version = record[field]
    if (version !== null && !rank.has(version)) problems.push(`${field} ${version} is not a known version`)
  }
  type Point = (typeof fields)[number] | 'collection'
  const version = (point: Point): string | null =>
    point === 'collection' ? collection.minecraftVersion : record[point]
  const label = (point: Point): string =>
    point === 'collection' ? `the collection's version ${collection.minecraftVersion}` : `${point} ${version(point)}`
  /** `early` comes before `late` (or is the same version, unless strict). */
  const ordered = (early: Point, late: Point, strict = false) => {
    const a = version(early)
    const b = version(late)
    const ra = a === null ? undefined : rank.get(a)
    const rb = b === null ? undefined : rank.get(b)
    if (ra === undefined || rb === undefined) return
    if (strict ? ra >= rb : ra > rb)
      problems.push(`${label(early)} comes ${strict ? 'no earlier than' : 'after'} ${label(late)}`)
  }
  ordered('addedIn', 'renderedWith')
  ordered('renderedWith', 'verifiedWith')
  ordered('verifiedWith', 'collection')
  ordered('addedIn', 'updatedIn')
  ordered('updatedIn', 'verifiedWith')
  ordered('verifiedWith', 'removedIn', true)
  ordered('removedIn', 'collection')
  return problems
}

/** Every `.png` file under `dir`, relative with `/`, without following links. */
async function listPngFiles(dir: string): Promise<string[]> {
  const found: string[] = []
  const walk = async (relative: string): Promise<void> => {
    const entries = await readdir(relative === '' ? dir : path.join(dir, relative), { withFileTypes: true })
    for (const entry of entries) {
      const child = relative === '' ? entry.name : `${relative}/${entry.name}`
      if (entry.isDirectory()) await walk(child)
      else if (entry.isFile() && entry.name.toLowerCase().endsWith('.png')) found.push(child)
    }
  }
  try {
    await walk('')
  } catch (error) {
    if (!isMissingFile(error)) throw error
  }
  return found.sort(compareText)
}

async function readJson(file: string): Promise<{ value: unknown } | { missing: true } | { error: string }> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if (isMissingFile(error)) return { missing: true }
    return { error: messageOf(error) }
  }
  try {
    return { value: JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) as unknown }
  } catch (error) {
    return { error: `not valid JSON: ${messageOf(error)}` }
  }
}

/**
 * Verifies one collection folder, in read only, and returns what it found (wave 06, 6.9): a file of
 * the index that is missing, a PNG that cannot be read, a file whose SHA-256 or dimensions differ
 * from the index, an image of LIBRARY/ that no entry lists, a key listed twice, a path shared
 * regardless of case, an inconsistent entry (schema, assetRecordProblems, versions, category
 * folder, header and counts of the index), a transaction journal left open, a resolution other
 * than the profile's. Nothing is repaired. Throws only when `collectionDir` is not a folder.
 */
export async function verifyCollection(collectionDir: string, options: VerifyOptions): Promise<VerificationResult> {
  const info = await stat(collectionDir)
  if (!info.isDirectory()) throw new Error(`not a collection folder: ${collectionDir}`)
  const findings: VerificationFinding[] = []
  const add = (
    code: VerificationCode,
    key: string | null,
    file: string | null,
    message: string,
    suggestion: string | null,
  ) => {
    findings.push({ code, key, path: file, message, suggestion })
  }

  // collection.json: the profile and the kind.
  let manifest: CollectionManifest | null = null
  const manifestRead = await readJson(safeJoin(collectionDir, COLLECTION_MANIFEST_FILE))
  if ('missing' in manifestRead) {
    add(
      'missing-file',
      null,
      COLLECTION_MANIFEST_FILE,
      'collection.json is missing: the profile cannot be checked',
      null,
    )
  } else if ('error' in manifestRead) {
    add(
      'inconsistent-entry',
      null,
      COLLECTION_MANIFEST_FILE,
      `collection.json cannot be read: ${manifestRead.error}`,
      null,
    )
  } else {
    try {
      checkFormatHeader(manifestRead.value, 'collection')
      const parsed = CollectionManifestSchema.safeParse(manifestRead.value)
      if (parsed.success) manifest = parsed.data
      else throw new Error(issuesText(parsed.error.issues))
    } catch (error) {
      const text = messageOf(error)
      add('inconsistent-entry', null, COLLECTION_MANIFEST_FILE, `collection.json is invalid: ${text}`, null)
    }
  }
  const collectionId = manifest?.id ?? path.basename(path.resolve(collectionDir))
  // A frozen collection refuses every regeneration: its images can only come back from a copy.
  const regenerate = (key: string) =>
    manifest?.frozen === true ? frozenRepairSuggestion(collectionId) : regenerateSuggestion(collectionId, [key])

  // A transaction left open: replayed or rolled back by the next command (6.7).
  const journalRead = await readJson(safeJoin(collectionDir, JOURNAL_PATH))
  if (!('missing' in journalRead)) {
    const journal = 'value' in journalRead ? JournalSchema.safeParse(journalRead.value) : null
    const what =
      journal?.success === true
        ? `transaction ${journal.data.id} (${journal.data.operation}, ${journal.data.operations.filter((step) => step.done).length} of ${journal.data.operations.length} steps done) was not closed`
        : 'a transaction journal was not closed (it cannot be read)'
    add(
      'open-journal',
      null,
      JOURNAL_PATH,
      `${what}: the collection may be between two states`,
      'Run a mas command that modifies the collection: it replays or rolls back the open journal first; then verify again.',
    )
  }

  // The index, read entry by entry so that one bad entry does not hide the others.
  const libraryDir = safeJoin(collectionDir, LIBRARY_DIR)
  const files: IndexedFile[] = []
  const indexRead = await readJson(safeJoin(collectionDir, ASSET_INDEX_PATH))
  if ('missing' in indexRead) {
    add(
      'missing-file',
      null,
      ASSET_INDEX_PATH,
      'LIBRARY/index.json is missing: the images cannot be matched to their elements',
      'Restore LIBRARY/index.json from a backup, or generate the collection again into a new collection.',
    )
  } else if ('error' in indexRead) {
    add('inconsistent-entry', null, ASSET_INDEX_PATH, `index.json cannot be read: ${indexRead.error}`, null)
  } else {
    const index = indexRead.value
    let header = true
    try {
      checkFormatHeader(index, 'assetIndex')
    } catch (error) {
      header = false
      add('inconsistent-entry', null, ASSET_INDEX_PATH, messageOf(error), null)
    }
    if (header && isObject(index)) {
      const parts = [
        ['generator', GeneratorSchema],
        ['generatedAt', IsoDateSchema],
        ['collection', AssetIndexCollectionSchema],
        ['render', AssetIndexRenderSchema],
        ['counts', AssetIndexCountsSchema],
      ] as const
      for (const [field, schema] of parts) {
        const result = schema.safeParse(index[field])
        if (!result.success) {
          add(
            'inconsistent-entry',
            null,
            ASSET_INDEX_PATH,
            `index.json ${field}: ${issuesText(result.error.issues)}`,
            null,
          )
        }
      }
      const rawAssets = Array.isArray(index.assets) ? (index.assets as unknown[]) : null
      if (rawAssets === null) add('inconsistent-entry', null, ASSET_INDEX_PATH, 'index.json has no assets list', null)
      for (const raw of rawAssets ?? []) {
        const file = indexedFile(raw)
        files.push(file)
        const where = file.path === null ? ASSET_INDEX_PATH : `${LIBRARY_DIR}/${file.path}`
        if (file.record === null) {
          const parsed = AssetRecordSchema.safeParse(raw)
          const text = parsed.success ? '' : issuesText(parsed.error.issues)
          add(
            'inconsistent-entry',
            file.key,
            where,
            `the entry ${file.key ?? '(no valid key)'} is invalid: ${text}`,
            file.key === null ? null : regenerate(file.key),
          )
        } else if (manifest !== null) {
          const problems = recordVersionProblems(file.record, manifest, options.versionOrder)
          if (problems.length > 0) {
            add(
              'inconsistent-entry',
              file.key,
              where,
              `the entry ${file.record.key}: ${problems.join('; ')}`,
              regenerate(file.record.key),
            )
          }
        }
      }

      // Keys and paths listed twice (paths regardless of case).
      const named = files.flatMap((file) =>
        file.key !== null && file.path !== null ? [{ key: file.key, path: file.path }] : [],
      )
      const duplicates = findIndexDuplicates(named)
      for (const key of duplicates.keys) {
        add('duplicate-key', key, ASSET_INDEX_PATH, `the key ${key} is listed twice`, regenerate(key))
      }
      for (const shared of duplicates.paths) {
        const keys = [
          ...new Set(named.filter((file) => file.path.toLowerCase() === shared).map((file) => file.key)),
        ].sort(compareText)
        add(
          'duplicate-path',
          null,
          `${LIBRARY_DIR}/${shared}`,
          `the path ${shared} is shared by ${keys.join(', ')}`,
          regenerateSuggestion(collectionId, keys),
        )
      }

      // Counts and header against the collection.
      const records = files.flatMap((file) => (file.record === null ? [] : [file.record]))
      const counts = AssetIndexCountsSchema.safeParse(index.counts)
      if (counts.success && rawAssets !== null) {
        // A partial list is accepted (B.1); what it lists must match.
        const expected = computeIndexCounts(records)
        const differs = (given: Partial<Record<string, number>>, actual: Partial<Record<string, number>>) =>
          Object.entries(given).some(([name, n]) => actual[name] !== n)
        const wrong =
          counts.data.total !== rawAssets.length ||
          (records.length === rawAssets.length &&
            (differs(counts.data.byType, expected.byType) || differs(counts.data.byCategory, expected.byCategory)))
        if (wrong) {
          add(
            'inconsistent-entry',
            null,
            ASSET_INDEX_PATH,
            `index.json counts do not match its ${rawAssets.length} entries`,
            null,
          )
        }
      }
      const indexCollection = AssetIndexCollectionSchema.safeParse(index.collection)
      if (manifest !== null && indexCollection.success) {
        for (const field of ['id', 'kind', 'minecraftVersion', 'revision'] as const) {
          if (indexCollection.data[field] !== manifest[field]) {
            add(
              'inconsistent-entry',
              null,
              ASSET_INDEX_PATH,
              `index.json collection.${field} is ${String(indexCollection.data[field])}, collection.json says ${String(manifest[field])}`,
              null,
            )
          }
        }
      }
      const render = AssetIndexRenderSchema.safeParse(index.render)
      if (manifest !== null && render.success) {
        const profile = manifest.profile.render
        for (const field of ['size', 'supersample', 'glint'] as const) {
          if (render.data[field] !== profile[field]) {
            add(
              'resolution-mismatch',
              null,
              ASSET_INDEX_PATH,
              `index.json render.${field} is ${String(render.data[field])}, the profile asks for ${String(profile[field])}`,
              `mas update preview --collection ${collectionId}`,
            )
          }
        }
      }
      if (manifest !== null) {
        const size = manifest.profile.render.size
        for (const record of records) {
          if (record.width !== size || record.height !== size) {
            add(
              'resolution-mismatch',
              record.key,
              `${LIBRARY_DIR}/${record.path}`,
              `${record.key} is ${record.width}×${record.height} in the index, the profile asks for ${size}×${size}`,
              regenerate(record.key),
            )
          }
        }
      }
    }
  }

  // The files the index lists.
  const read = new Map<string, Uint8Array | { missing: true } | { error: string }>()
  for (const file of files) {
    if (file.path === null) continue
    const where = `${LIBRARY_DIR}/${file.path}`
    const suggestion = file.key === null ? null : regenerate(file.key)
    let bytes = read.get(file.path)
    if (bytes === undefined) {
      try {
        bytes = await readFile(await safeJoinReal(libraryDir, file.path))
      } catch (error) {
        bytes = isMissingFile(error) ? { missing: true } : { error: messageOf(error) }
      }
      read.set(file.path, bytes)
    }
    if (!(bytes instanceof Uint8Array)) {
      if ('missing' in bytes)
        add('missing-file', file.key, where, `${where} is listed by the index but missing`, suggestion)
      else add('unreadable-png', file.key, where, `${where} cannot be read: ${bytes.error}`, suggestion)
      continue
    }
    let image: DecodedImage
    try {
      image = options.decoder.decode(bytes)
    } catch (error) {
      add('unreadable-png', file.key, where, `${where} is not a readable PNG: ${messageOf(error)}`, suggestion)
      continue
    }
    if (file.sha256 !== null && sha256Hex(bytes) !== file.sha256) {
      const pixels = file.record === null ? null : options.decoder.pixelHash(image) === file.record.pixelHash
      const detail =
        pixels === null ? '' : pixels ? ' (same pixels, the file was rewritten)' : ' (the pixels differ too)'
      add('hash-mismatch', file.key, where, `${where} does not have the SHA-256 the index gives${detail}`, suggestion)
    }
    if ((file.width !== null && image.width !== file.width) || (file.height !== null && image.height !== file.height)) {
      add(
        'dimension-mismatch',
        file.key,
        where,
        `${where} is ${image.width}×${image.height}, the index says ${String(file.width)}×${String(file.height)}`,
        suggestion,
      )
    }
  }

  // Images of LIBRARY/ that no entry lists.
  const listed = new Set(files.flatMap((file) => (file.path === null ? [] : [file.path.toLowerCase()])))
  const images = await listPngFiles(libraryDir)
  for (const image of images) {
    if (listed.has(image.toLowerCase())) continue
    const where = `${LIBRARY_DIR}/${image}`
    const safe = RelativePathSchema.safeParse(where).success
    add(
      'orphan-image',
      null,
      safe ? where : null,
      `${where} is in LIBRARY/ but no entry of the index lists it`,
      'Nothing is deleted automatically: move the file out of LIBRARY/ by hand, or regenerate the element it belongs to.',
    )
  }

  const valid = findings.map((finding) => VerificationFindingSchema.parse(finding)).sort(compareFindings)
  return { collectionId, checkedAssets: files.length, checkedFiles: images.length, findings: valid }
}
