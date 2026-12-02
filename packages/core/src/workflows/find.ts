// `mas find <identifier>` (wave 06, section 6.11): an identifier looked up in every collection of a
// library (LIBRARY/index.json), then in the identifier mappings of their METADATA/id-mappings.json
// (D-68). Read only: no lock, no recovery, nothing written. No mapping is ever invented: without a
// line, the answer is "no known mapping".
import { readFile } from 'node:fs/promises'
import {
  type AssetRecord,
  type CollectionKind,
  ElementRefSchema,
  GameIdSchema,
  type IdMapping,
  type IdMappings,
  IdMappingsSchema,
  type IdMappingSource,
  metadataFilePath,
  parseLibraryFile,
  VariantKeySchema,
} from '@mas/contracts'
import { readCollectionIndex } from '../library/indexBuilder.ts'
import { type CollectionSummary, type LibraryHandle, listCollections } from '../library/library.ts'
import { safeJoin } from '../platform/safePath.ts'

/** The namespace of an identifier given without one, as the game reads it. */
export const DEFAULT_NAMESPACE = 'minecraft'

/** The answer of a search when no line of any mapping table names the identifier. */
export const NO_KNOWN_MAPPING = 'no known mapping'

/**
 * found: the index lists the identifier. absent: it does not (absent from this version).
 * not-generated: nothing integrated yet, no index: presence cannot be told. unreadable: the
 * collection or its index cannot be read (see message).
 */
export const FIND_STATES = ['found', 'absent', 'not-generated', 'unreadable'] as const
export type FindState = (typeof FIND_STATES)[number]

export interface ElementQuery {
  /** `<namespace>:<path>`. */
  readonly id: string
  /** A variant asked with `#<variant>`; null for every variant of the identifier. */
  readonly variant: string | null
}

/** An element of an index, as the search shows it. */
export interface FoundElement {
  readonly key: string
  /** Relative to LIBRARY/. */
  readonly path: string
  readonly render: AssetRecord['render']
  readonly category: AssetRecord['category']
  readonly variant: string | null
  readonly name: string
  readonly status: AssetRecord['status']
  readonly renderedWith: string
  readonly verifiedWith: string
  readonly addedIn: string | null
  readonly updatedIn: string | null
  readonly removedIn: string | null
}

export interface CollectionFind {
  readonly collectionId: string
  /** From collection.json; null when it cannot be read. */
  readonly name: string | null
  readonly kind: CollectionKind
  readonly minecraftVersion: string | null
  readonly revision: number | null
  readonly state: FindState
  /** Sorted by key; empty unless found. */
  readonly elements: readonly FoundElement[]
  /** One line in English: `found in 26.3`, `absent from this version (1.8)`, or the problem. */
  readonly message: string
  /** A transaction is open in the collection: the index read is whole, but may be the one before it. */
  readonly transactionOpen: boolean
}

export interface MappingSide {
  readonly collectionId: string
  readonly minecraftVersion: string | null
  /** Keys of the index that the other side of the mapping names, sorted. */
  readonly keys: readonly string[]
}

/** A line of a mapping table that names the identifier. */
export interface FoundMapping {
  readonly from: string
  readonly to: string
  readonly source: IdMappingSource
  readonly note: string | null
  /** The side of the line that names the identifier searched. */
  readonly matched: 'from' | 'to'
  /** The identifier on the other side of the line. */
  readonly other: string
  /** Collections whose METADATA/id-mappings.json holds this very line, sorted. */
  readonly listedIn: readonly string[]
  /** Collections whose index lists `other`, in library order. */
  readonly otherFoundIn: readonly MappingSide[]
}

export interface FindElementResult {
  /** As given. */
  readonly query: string
  readonly id: string
  readonly variant: string | null
  /** One per collection of library.json, in its order. */
  readonly collections: readonly CollectionFind[]
  /** Lines that name the identifier, sorted by from, then to. */
  readonly mappings: readonly FoundMapping[]
  /** NO_KNOWN_MAPPING when no line names it; null when one does. */
  readonly mappingsMessage: string | null
  /** Mapping tables that could not be read: their lines are unknown. */
  readonly mappingProblems: readonly { readonly collectionId: string; readonly message: string }[]
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))
const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

function isMissingFile(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
}

/** A JSON file of a collection folder (`relative` with `/`), parsed; undefined when it does not exist. */
export async function readCollectionMetadataJson(collectionDir: string, relative: string): Promise<unknown> {
  let text: string
  try {
    text = await readFile(safeJoin(collectionDir, ...relative.split('/')), 'utf8')
  } catch (error) {
    if (isMissingFile(error)) return undefined
    throw error
  }
  return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) as unknown
}

/**
 * METADATA/id-mappings.json of a collection folder, or null when it has none. Throws a SyntaxError,
 * a FormatVersionError or a ZodError for a file that is not a valid mas.id-mappings 1.x.
 */
export async function readIdMappingsFile(collectionDir: string): Promise<IdMappings | null> {
  const value = await readCollectionMetadataJson(collectionDir, metadataFilePath('idMappings'))
  return value === undefined ? null : parseLibraryFile(IdMappingsSchema, value, 'idMappings')
}

/**
 * `minecraft:stone`, `stone` (namespace minecraft, as the game reads it), `wool#meta-14`: the
 * identifier and the variant asked. Throws a RangeError for anything else (upper case included:
 * the game's identifiers are lower case, and none is guessed).
 */
export function parseElementQuery(query: string): ElementQuery {
  const text = query.trim()
  const hash = text.indexOf('#')
  const idText = hash < 0 ? text : text.slice(0, hash)
  const variant = hash < 0 ? null : text.slice(hash + 1)
  const id = idText.includes(':') ? idText : `${DEFAULT_NAMESPACE}:${idText}`
  if (
    !GameIdSchema.safeParse(id).success ||
    (variant !== null && !VariantKeySchema.min(1).safeParse(variant).success)
  ) {
    throw new RangeError(
      `not an identifier: ${JSON.stringify(query)} (expected <namespace>:<path>[#<variant>], lower case, for example minecraft:stone)`,
    )
  }
  return { id, variant }
}

/** The same rule for a side of a mapping (`from`, `to`): a valid ElementRef, namespace added. */
export function normalizeElementRef(ref: string): string {
  const { id, variant } = parseElementQuery(ref)
  const normalized = variant === null ? id : `${id}#${variant}`
  return ElementRefSchema.parse(normalized)
}

function refParts(ref: string): ElementQuery {
  const hash = ref.indexOf('#')
  return hash < 0 ? { id: ref, variant: null } : { id: ref.slice(0, hash), variant: ref.slice(hash + 1) }
}

/** A record answers a query: same identifier, and the variant asked when one is. */
function answers(record: AssetRecord, query: ElementQuery): boolean {
  return record.id === query.id && (query.variant === null || record.variant === query.variant)
}

/**
 * A side of a mapping names the query: same identifier, and, when both give a variant, the same
 * one. A side without variant is about every variant; a query without variant asks for all.
 */
function names(side: string, query: ElementQuery): boolean {
  const ref = refParts(side)
  return ref.id === query.id && (ref.variant === null || query.variant === null || ref.variant === query.variant)
}

function foundElement(record: AssetRecord): FoundElement {
  return {
    key: record.key,
    path: record.path,
    render: record.render,
    category: record.category,
    variant: record.variant,
    name: record.name,
    status: record.status,
    renderedWith: record.renderedWith,
    verifiedWith: record.verifiedWith,
    addedIn: record.addedIn,
    updatedIn: record.updatedIn,
    removedIn: record.removedIn,
  }
}

interface ReadCollection {
  readonly summary: CollectionSummary
  readonly dir: string
  /** null: not generated or unreadable (see find). */
  readonly records: readonly AssetRecord[] | null
  readonly find: Omit<CollectionFind, 'elements' | 'state' | 'message'> & {
    readonly problem: string | null
    readonly generated: boolean
  }
}

async function readCollection(root: string, summary: CollectionSummary): Promise<ReadCollection> {
  const dir = safeJoin(root, ...summary.path.split('/'))
  const base = {
    collectionId: summary.id,
    name: summary.name,
    kind: summary.kind,
    minecraftVersion: summary.minecraftVersion,
    revision: summary.revision,
    transactionOpen: summary.transactionOpen,
  }
  if (summary.minecraftVersion === null) {
    return {
      summary,
      dir,
      records: null,
      find: { ...base, problem: summary.problem ?? 'collection.json cannot be read', generated: false },
    }
  }
  try {
    const index = await readCollectionIndex(dir)
    if (index === null) return { summary, dir, records: null, find: { ...base, problem: null, generated: false } }
    return { summary, dir, records: index.assets, find: { ...base, problem: null, generated: true } }
  } catch (error) {
    return {
      summary,
      dir,
      records: null,
      find: { ...base, problem: `LIBRARY/index.json cannot be read: ${message(error)}`, generated: false },
    }
  }
}

function collectionAnswer(read: ReadCollection, query: ElementQuery): CollectionFind {
  const { problem, generated, ...base } = read.find
  if (problem !== null) return { ...base, state: 'unreadable', elements: [], message: problem }
  if (!generated || read.records === null) {
    return {
      ...base,
      state: 'not-generated',
      elements: [],
      message: `nothing integrated yet in ${base.minecraftVersion ?? 'this collection'}: presence cannot be told`,
    }
  }
  const elements = read.records
    .filter((record) => answers(record, query))
    .map(foundElement)
    .sort((a, b) => compareText(a.key, b.key))
  if (elements.length === 0) {
    return { ...base, state: 'absent', elements, message: `absent from this version (${base.minecraftVersion})` }
  }
  return { ...base, state: 'found', elements, message: `found in ${base.minecraftVersion}` }
}

/**
 * Looks `query` up in every collection of the library (A.4 order), then in the mapping tables of
 * all of them. Read only: nothing is locked, recovered or written; a collection that cannot be
 * read is reported and the others are still answered. Throws a RangeError for a query that is
 * not an identifier, a LibraryError when the library cannot be read.
 */
export async function findElement(library: LibraryHandle | string, query: string): Promise<FindElementResult> {
  const parsed = parseElementQuery(query)
  const root = typeof library === 'string' ? library : library.root
  const listing = await listCollections(root)
  const read: ReadCollection[] = []
  for (const summary of listing.collections) read.push(await readCollection(root, summary))
  const collections = read.map((entry) => collectionAnswer(entry, parsed))

  // Mapping lines, gathered from every table, identical lines merged.
  const lines = new Map<string, { mapping: IdMapping; listedIn: string[] }>()
  const mappingProblems: { collectionId: string; message: string }[] = []
  for (const entry of read) {
    let table
    try {
      table = await readIdMappingsFile(entry.dir)
    } catch (error) {
      mappingProblems.push({
        collectionId: entry.summary.id,
        message: `METADATA/id-mappings.json cannot be read: ${message(error)}`,
      })
      continue
    }
    for (const mapping of table?.mappings ?? []) {
      if (!names(mapping.from, parsed) && !names(mapping.to, parsed)) continue
      const id = JSON.stringify([mapping.from, mapping.to, mapping.source, mapping.note])
      const line = lines.get(id) ?? { mapping, listedIn: [] }
      line.listedIn.push(entry.summary.id)
      lines.set(id, line)
    }
  }
  const mappings: FoundMapping[] = [...lines.values()]
    .map(({ mapping, listedIn }) => {
      const matched = names(mapping.from, parsed) ? 'from' : 'to'
      const other = matched === 'from' ? mapping.to : mapping.from
      const otherQuery = refParts(other)
      const otherFoundIn: MappingSide[] = []
      for (const entry of read) {
        const keys = (entry.records ?? [])
          .filter((record) => answers(record, otherQuery))
          .map((record) => record.key)
          .sort(compareText)
        if (keys.length > 0) {
          otherFoundIn.push({ collectionId: entry.summary.id, minecraftVersion: entry.summary.minecraftVersion, keys })
        }
      }
      return {
        from: mapping.from,
        to: mapping.to,
        source: mapping.source,
        note: mapping.note,
        matched,
        other,
        listedIn: [...listedIn].sort(compareText),
        otherFoundIn,
      } satisfies FoundMapping
    })
    .sort((a, b) => compareText(a.from, b.from) || compareText(a.to, b.to))

  let mappingsMessage: string | null = null
  if (mappings.length === 0) {
    mappingsMessage =
      mappingProblems.length === 0
        ? NO_KNOWN_MAPPING
        : `${NO_KNOWN_MAPPING} in the tables that could be read; ${mappingProblems.length} table(s) could not be read`
  }
  return {
    query,
    id: parsed.id,
    variant: parsed.variant,
    collections,
    mappings,
    mappingsMessage,
    mappingProblems,
  }
}
