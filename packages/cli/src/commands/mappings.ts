// `mas mappings add|list|remove` (wave 06, section 6.11): the lines of METADATA/id-mappings.json of
// a collection (from, to, source, note), read by `mas find`. A change is one transaction with a line
// of history; a frozen collection refuses it with the engine's explanation.
import {
  CLI_OUTPUT_SCHEMA_VERSION,
  ID_MAPPING_SOURCES,
  MappingsChangeSchema,
  MappingsListSchema,
  type IdMapping,
} from '@mas/contracts'
import { addMapping, listMappings, normalizeElementRef, removeMapping, type MappingChange } from '@mas/core'
import { choiceOption, clock, LIBRARY_OPTION, libraryFolder, openLibraryFolder, warningsTo } from './libraryShared.ts'
import { EXIT_OK, parseCommand, printJson, table, UsageError, type CommandContext } from './shared.ts'

export const MAPPINGS_USAGE = `Usage: mas mappings <add|list|remove> --collection <id> [options]

  mas mappings list --collection <id> [--library <folder>] [--json]
      The identifier mappings of a collection, in the order of the file.
  mas mappings add --collection <id> <from> <to> --source ${ID_MAPPING_SOURCES.join('|')} [--note <text>]
                   [--library <folder>] [--json]
      Adds a line: <from> is the older identifier, <to> the newer one (minecraft: when no namespace
      is given, "#<variant>" for one variant: wool#meta-14 → red_wool). The same line already
      there changes nothing; the same pair with another source or note is refused (remove it
      first). Refused on a frozen collection.
  mas mappings remove --collection <id> <from> <to> [--library <folder>] [--json]
      Removes the line <from> → <to>; the history keeps what it said. Refused on a frozen collection.

  Sources: flattening (the 1.13 renaming), rename (a later renaming by Mojang), manual (yours).
  No mapping is ever invented: "mas find" answers "no known mapping" without a line.
`

function collectionOption(text: string | undefined): string {
  if (text === undefined || text.trim() === '') throw new UsageError('--collection <id> is required', MAPPINGS_USAGE)
  return text.trim()
}

/** Checks both sides before anything is opened: a wrong identifier is a usage error. */
function identifiers(from: string, to: string): void {
  try {
    normalizeElementRef(from)
    normalizeElementRef(to)
  } catch (error) {
    if (error instanceof RangeError) throw new UsageError(error.message, MAPPINGS_USAGE)
    throw error
  }
}

function line(mapping: IdMapping): string {
  const note = mapping.note === null ? '' : `, note: ${mapping.note}`
  return `${mapping.from} → ${mapping.to} (${mapping.source}${note})`
}

function mappingsTable(mappings: readonly IdMapping[]): string {
  return table(
    ['FROM', 'TO', 'SOURCE', 'NOTE'],
    mappings.map((mapping) => [mapping.from, mapping.to, mapping.source, mapping.note ?? '']),
  )
}

async function list(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values } = parseCommand(args, { ...LIBRARY_OPTION, collection: { type: 'string' } }, MAPPINGS_USAGE)
  if (values.help) {
    ctx.io.stdout(MAPPINGS_USAGE)
    return EXIT_OK
  }
  const id = collectionOption(values.collection)
  const root = await libraryFolder(ctx, values.library, MAPPINGS_USAGE)
  await openLibraryFolder(ctx, root)
  const result = await listMappings(root, id)
  if (ctx.json || values.json) {
    printJson(ctx.io, MappingsListSchema, {
      schema: CLI_OUTPUT_SCHEMA_VERSION,
      library: root,
      collectionId: result.collectionId,
      mappings: [...result.mappings],
    })
    return EXIT_OK
  }
  ctx.io.stdout(
    result.mappings.length === 0
      ? `No identifier mapping in ${id}.\n`
      : `Identifier mappings of ${id}:\n\n${mappingsTable(result.mappings)}`,
  )
  return EXIT_OK
}

function printChange(
  ctx: CommandContext,
  json: boolean,
  root: string,
  action: 'add' | 'remove',
  change: MappingChange,
): number {
  if (json) {
    printJson(ctx.io, MappingsChangeSchema, {
      schema: CLI_OUTPUT_SCHEMA_VERSION,
      library: root,
      action,
      collectionId: change.collectionId,
      changed: change.changed,
      mapping: change.mapping,
      mappings: [...change.mappings],
      recovery: { ...change.recovery },
      journal: change.journal,
    })
    return EXIT_OK
  }
  const id = change.collectionId
  const head = !change.changed
    ? `${id} already has the mapping ${line(change.mapping)}: nothing was written.\n`
    : action === 'add'
      ? `Mapping added to ${id}: ${line(change.mapping)}\n`
      : `Mapping removed from ${id}: ${line(change.mapping)}\n`
  ctx.io.stdout(
    head + (change.mappings.length === 0 ? `${id} has no mapping left.\n` : `\n${mappingsTable(change.mappings)}`),
  )
  return EXIT_OK
}

async function add(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values, positionals } = parseCommand(
    args,
    { ...LIBRARY_OPTION, collection: { type: 'string' }, source: { type: 'string' }, note: { type: 'string' } },
    MAPPINGS_USAGE,
    { min: 2, max: 2, names: '<from> and <to>' },
  )
  if (values.help) {
    ctx.io.stdout(MAPPINGS_USAGE)
    return EXIT_OK
  }
  const id = collectionOption(values.collection)
  if (values.source === undefined) {
    throw new UsageError(`--source is required (${ID_MAPPING_SOURCES.join(', ')})`, MAPPINGS_USAGE)
  }
  const source = choiceOption('source', values.source, ID_MAPPING_SOURCES, MAPPINGS_USAGE)
  const [from = '', to = ''] = positionals
  identifiers(from, to)
  const root = await libraryFolder(ctx, values.library, MAPPINGS_USAGE)
  await openLibraryFolder(ctx, root)
  let change: MappingChange
  try {
    change = await addMapping(
      root,
      id,
      { from, to, source, note: values.note ?? null },
      { now: clock(ctx), onWarning: warningsTo(ctx) },
    )
  } catch (error) {
    if (error instanceof RangeError) throw new UsageError(error.message, MAPPINGS_USAGE)
    throw error
  }
  return printChange(ctx, ctx.json || values.json, root, 'add', change)
}

async function remove(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values, positionals } = parseCommand(
    args,
    { ...LIBRARY_OPTION, collection: { type: 'string' } },
    MAPPINGS_USAGE,
    { min: 2, max: 2, names: '<from> and <to>' },
  )
  if (values.help) {
    ctx.io.stdout(MAPPINGS_USAGE)
    return EXIT_OK
  }
  const id = collectionOption(values.collection)
  const [from = '', to = ''] = positionals
  identifiers(from, to)
  const root = await libraryFolder(ctx, values.library, MAPPINGS_USAGE)
  await openLibraryFolder(ctx, root)
  let change: MappingChange
  try {
    change = await removeMapping(root, id, { from, to }, { now: clock(ctx), onWarning: warningsTo(ctx) })
  } catch (error) {
    if (error instanceof RangeError) throw new UsageError(error.message, MAPPINGS_USAGE)
    throw error
  }
  return printChange(ctx, ctx.json || values.json, root, 'remove', change)
}

export async function mappingsCommand(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const [sub, ...rest] = args
  if (sub === '--help' || sub === '-h') {
    ctx.io.stdout(MAPPINGS_USAGE)
    return EXIT_OK
  }
  if (sub === 'list') return list(ctx, rest)
  if (sub === 'add') return add(ctx, rest)
  if (sub === 'remove') return remove(ctx, rest)
  throw new UsageError(sub === undefined ? 'missing sub-command' : `unknown sub-command "${sub}"`, MAPPINGS_USAGE)
}
