// `mas mappings add|list|remove` (wave 06, section 6.11): the lines of METADATA/id-mappings.json of a
// collection (D-68: `from`, `to`, `source`, `note`). A change opens the collection for writing (the
// recovery of an open journal runs first), is refused on a frozen collection, and is written by one
// transaction with a line of METADATA/history.json. Nothing here writes a file itself.
import {
  checkFormatHeader,
  FILE_FORMATS,
  type History,
  type HistoryEntry,
  HistorySchema,
  ID_MAPPING_SOURCES,
  type IdMapping,
  IdMappingSchema,
  type IdMappings,
  type IdMappingSource,
  IdMappingsSchema,
  isNewerMinor,
  metadataFilePath,
} from '@mas/contracts'
import { openCollection, type OpenCollectionOptions } from '../library/collection.ts'
import { appendHistory } from '../library/history.ts'
import { isoSecond } from '../library/indexBuilder.ts'
import { collectionFolder, type LibraryHandle, openLibrary } from '../library/library.ts'
import {
  assertNotFrozen,
  type DiskEnvironment,
  LibraryError,
  type RecoveryResult,
  runTransaction,
} from '../library/transaction.ts'
import { normalizeElementRef, readIdMappingsFile, readCollectionMetadataJson } from './find.ts'

export interface MappingInput {
  /** The older identifier; `minecraft:` is added when no namespace is given. */
  readonly from: string
  /** The newer one. */
  readonly to: string
  readonly source: IdMappingSource
  /** Trimmed; empty or absent: null. */
  readonly note?: string | null | undefined
}

export interface MappingPair {
  readonly from: string
  readonly to: string
}

export interface MappingsOptions {
  readonly now?: () => Date
  readonly disk?: DiskEnvironment
  readonly onWarning?: (message: string) => void
}

export interface MappingList {
  readonly collectionId: string
  /** In the order of the file. */
  readonly mappings: readonly IdMapping[]
}

export interface MappingChange {
  readonly collectionId: string
  /** False when the line was already there, identical: nothing was written. */
  readonly changed: boolean
  /** The line added or removed. */
  readonly mapping: IdMapping
  /** The table after the change. */
  readonly mappings: readonly IdMapping[]
  /** What the opening did with a journal left open by a cut, before the change. */
  readonly recovery: RecoveryResult
  /** Id of the transaction (METADATA/journals/<id>.json); null when nothing was written. */
  readonly journal: string | null
}

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`

/**
 * METADATA/history.json of a collection folder, or null when it has none. Throws a SyntaxError, a
 * FormatVersionError or a ZodError for a file that is not a valid mas.history 1.x.
 */
export async function readHistoryFile(collectionDir: string): Promise<History | null> {
  const value = await readCollectionMetadataJson(collectionDir, metadataFilePath('history'))
  if (value === undefined) return null
  checkFormatHeader(value, 'history')
  return HistorySchema.parse(value)
}

/** A mapping line from what a person typed: identifiers normalized and checked, note trimmed. */
function mappingLine(input: MappingInput): IdMapping {
  if (!(ID_MAPPING_SOURCES as readonly string[]).includes(input.source)) {
    throw new RangeError(`not a mapping source: ${JSON.stringify(input.source)} (${ID_MAPPING_SOURCES.join(', ')})`)
  }
  const from = normalizeElementRef(input.from)
  const to = normalizeElementRef(input.to)
  if (from === to) throw new RangeError(`a mapping goes to another identifier: ${from} → ${to}`)
  const note = input.note?.trim() ?? ''
  return IdMappingSchema.parse({ from, to, source: input.source, note: note === '' ? null : note })
}

function describe(mapping: IdMapping): string {
  const note = mapping.note === null ? '' : `, note: ${mapping.note}`
  return `${mapping.from} → ${mapping.to} (${mapping.source}${note})`
}

const samePair = (a: MappingPair, b: MappingPair) => a.from === b.from && a.to === b.to

/** The lines of a collection's table, in file order (read only: no lock, no recovery). */
export async function listMappings(library: LibraryHandle | string, collectionId: string): Promise<MappingList> {
  const lib = await openLibrary(typeof library === 'string' ? library : library.root, { recover: false })
  const table = await readIdMappingsFile(collectionFolder(lib, collectionId))
  return { collectionId, mappings: table?.mappings ?? [] }
}

/**
 * Opens the collection for writing (recovery first), refuses a frozen one, then gives the current
 * table to `change`, which returns the new lines and the line of history; writes both by one
 * `metadata` transaction.
 */
async function changeMappings(
  library: LibraryHandle | string,
  collectionId: string,
  attempted: string,
  options: MappingsOptions,
  change: (current: readonly IdMapping[]) => {
    next: IdMapping[] | null
    mapping: IdMapping
    summary: string
    code: 'mapping-added' | 'mapping-removed'
  },
): Promise<MappingChange> {
  const now = options.now ?? (() => new Date())
  const openOptions: OpenCollectionOptions = {
    write: true,
    now,
    ...(options.disk === undefined ? {} : { disk: options.disk }),
    ...(options.onWarning === undefined ? {} : { onWarning: options.onWarning }),
  }
  const collection = await openCollection(library, collectionId, openOptions)
  try {
    const manifest = collection.manifest
    assertNotFrozen(manifest, `${attempted} of "${collectionId}"`)
    const table = await readIdMappingsFile(collection.dir)
    if (table !== null && isNewerMinor(table.formatVersion, 'idMappings')) {
      throw new LibraryError(
        'newer-format',
        `METADATA/id-mappings.json of "${collectionId}" is mas.id-mappings ${table.formatVersion}, newer than the ${FILE_FORMATS.idMappings.version} this version writes: it can be read, not changed. Update Cubefolio.`,
      )
    }
    const current = table?.mappings ?? []
    const { next, mapping, summary, code } = change(current)
    if (next === null) {
      return { collectionId, changed: false, mapping, mappings: current, recovery: collection.recovery, journal: null }
    }
    const nextTable: IdMappings = IdMappingsSchema.parse({
      format: FILE_FORMATS.idMappings.format,
      formatVersion: FILE_FORMATS.idMappings.version,
      mappings: next,
    })
    const line: HistoryEntry = {
      at: isoSecond(now()),
      operation: 'mappings',
      revision: manifest.revision,
      minecraftVersion: manifest.minecraftVersion,
      report: null,
      summary,
      summaryCode: code,
      summaryParams: {
        from: mapping.from,
        to: mapping.to,
        source: mapping.source,
        ...(mapping.note === null ? {} : { note: mapping.note }),
      },
    }
    const history = appendHistory(await readHistoryFile(collection.dir), line)
    const result = await runTransaction(
      collection,
      {
        operation: 'metadata',
        minecraftVersion: manifest.minecraftVersion,
        steps: [
          { op: 'write', to: metadataFilePath('idMappings'), data: json(nextTable) },
          { op: 'write', to: metadataFilePath('history'), data: json(history) },
        ],
      },
      { now, ...(options.disk === undefined ? {} : { disk: options.disk }) },
    )
    return {
      collectionId,
      changed: true,
      mapping,
      mappings: nextTable.mappings,
      recovery: collection.recovery,
      journal: result.journalId,
    }
  } finally {
    await collection.close()
  }
}

/**
 * Adds a line to the table of a collection. The same line already there: nothing is written
 * (`changed: false`). The same pair with another source or note: LibraryError `already-exists`
 * (nothing is overwritten: remove the line first). RangeError for an identifier, a source or a
 * line that is not valid; FrozenCollectionError for a frozen collection.
 */
export async function addMapping(
  library: LibraryHandle | string,
  collectionId: string,
  input: MappingInput,
  options: MappingsOptions = {},
): Promise<MappingChange> {
  const mapping = mappingLine(input)
  return changeMappings(library, collectionId, 'add an identifier mapping', options, (current) => {
    const existing = current.find((line) => samePair(line, mapping))
    if (existing !== undefined) {
      if (existing.source === mapping.source && existing.note === mapping.note)
        return { next: null, mapping, summary: '', code: 'mapping-added' }
      throw new LibraryError(
        'already-exists',
        `"${collectionId}" already has the mapping ${describe(existing)}: remove it first to write ${describe(mapping)}`,
      )
    }
    return {
      next: [...current, mapping],
      mapping,
      summary: `mapping added: ${describe(mapping)}`,
      code: 'mapping-added',
    }
  })
}

/**
 * Removes the line `from` → `to` from the table of a collection; the line of history keeps what it
 * said. LibraryError `not-found` when there is no such line; FrozenCollectionError for a frozen
 * collection.
 */
export async function removeMapping(
  library: LibraryHandle | string,
  collectionId: string,
  pair: MappingPair,
  options: MappingsOptions = {},
): Promise<MappingChange> {
  const wanted = { from: normalizeElementRef(pair.from), to: normalizeElementRef(pair.to) }
  return changeMappings(library, collectionId, 'remove an identifier mapping', options, (current) => {
    const existing = current.find((line) => samePair(line, wanted))
    if (existing === undefined) {
      const known = current.map((line) => `${line.from} → ${line.to}`).join(', ') || 'none'
      throw new LibraryError(
        'not-found',
        `no mapping ${wanted.from} → ${wanted.to} in "${collectionId}" (mappings: ${known})`,
      )
    }
    return {
      next: current.filter((line) => line !== existing),
      mapping: existing,
      summary: `mapping removed: ${describe(existing)}`,
      code: 'mapping-removed',
    }
  })
}
