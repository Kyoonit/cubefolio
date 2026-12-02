// `mas find <identifier>` (wave 06, section 6.11): an identifier in every collection of the library,
// or "absent from this version", then the lines of the identifier mappings that name it. No
// mapping is ever invented: without a line, the answer is "no known mapping".
import { CLI_OUTPUT_SCHEMA_VERSION, FindSchema, LIBRARY_DIR, type FindOutput } from '@mas/contracts'
import { findElement, parseElementQuery, safeJoin, type CollectionSummary } from '@mas/core'
import { LIBRARY_OPTION, libraryFolder, openLibraryFolder } from './libraryShared.ts'
import { EXIT_FAILURE, EXIT_OK, parseCommand, printJson, UsageError, type CommandContext } from './shared.ts'

export const FIND_USAGE = `Usage: mas find <identifier> [--library <folder>] [--json]

  mas find <identifier> [--library <folder>] [--json]
      Looks the identifier up in every collection of the library: the elements found (key, image,
      status, versions), or "absent from this version", or "nothing integrated yet". Then the
      lines of the identifier mappings (mas mappings) that name it, and where the other side is
      found; without a line: "no known mapping". The identifier is <namespace>:<path>, lower case,
      with "#<variant>" for one variant; without a namespace, minecraft: is meant
      (stone = minecraft:stone, wool#meta-14). Reads only. Exit code 0 when the search ran (found
      or absent), 1 when a collection or a mapping table could not be read.
`

async function find(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values, positionals } = parseCommand(args, LIBRARY_OPTION, FIND_USAGE, {
    min: 1,
    max: 1,
    names: 'identifier',
  })
  if (values.help) {
    ctx.io.stdout(FIND_USAGE)
    return EXIT_OK
  }
  const query = positionals[0] ?? ''
  try {
    parseElementQuery(query)
  } catch (error) {
    if (error instanceof RangeError) throw new UsageError(error.message, FIND_USAGE)
    throw error
  }
  const root = await libraryFolder(ctx, values.library, FIND_USAGE)
  const listing = await openLibraryFolder(ctx, root)
  const result = await findElement(root, query)
  const folders = new Map<string, CollectionSummary>(listing.collections.map((summary) => [summary.id, summary]))
  const imageFile = (collectionId: string, assetPath: string): string => {
    const summary = folders.get(collectionId)
    const base = summary === undefined ? [] : summary.path.split('/')
    return safeJoin(root, ...base, LIBRARY_DIR, ...assetPath.split('/'))
  }
  const output: FindOutput = {
    schema: CLI_OUTPUT_SCHEMA_VERSION,
    library: root,
    query: result.query,
    id: result.id,
    variant: result.variant,
    collections: result.collections.map((collection) => ({
      collectionId: collection.collectionId,
      name: collection.name,
      kind: collection.kind,
      minecraftVersion: collection.minecraftVersion,
      revision: collection.revision,
      state: collection.state,
      message: collection.message,
      transactionOpen: collection.transactionOpen,
      elements: collection.elements.map((element) => ({
        ...element,
        file: imageFile(collection.collectionId, element.path),
      })),
    })),
    mappings: result.mappings.map((mapping) => ({
      ...mapping,
      listedIn: [...mapping.listedIn],
      otherFoundIn: mapping.otherFoundIn.map((side) => ({ ...side, keys: [...side.keys] })),
    })),
    mappingsMessage: result.mappingsMessage,
    mappingProblems: result.mappingProblems.map((problem) => ({ ...problem })),
  }
  const incomplete =
    output.mappingProblems.length > 0 || output.collections.some((collection) => collection.state === 'unreadable')
  const code = incomplete ? EXIT_FAILURE : EXIT_OK
  if (ctx.json || values.json) {
    printJson(ctx.io, FindSchema, output)
    return code
  }
  const asked = output.variant === null ? output.id : `${output.id}#${output.variant}`
  let text = `${asked}\n`
  if (output.collections.length === 0) text += '  No collection in the library.\n'
  for (const collection of output.collections) {
    const facts = [collection.minecraftVersion ?? 'version unknown', collection.kind].join(', ')
    text += `  ${collection.collectionId} (${facts}): ${collection.message}\n`
    for (const element of collection.elements) {
      const removed = element.removedIn === null ? '' : ` in ${element.removedIn}`
      text += `    ${element.key}  ${element.status}${removed}  rendered with ${element.renderedWith}  ${element.file}\n`
    }
    if (collection.transactionOpen)
      text += '    (a transaction is open in this collection: the index may be the one before it)\n'
  }
  if (output.mappings.length === 0) {
    text += `Mappings: ${output.mappingsMessage ?? 'none'}\n`
  } else {
    text += 'Mappings:\n'
    for (const mapping of output.mappings) {
      const note = mapping.note === null ? '' : `, ${mapping.note}`
      text += `  ${mapping.from} → ${mapping.to} (${mapping.source}${note}; listed in ${mapping.listedIn.join(', ')})\n`
      if (mapping.otherFoundIn.length === 0) {
        text += `    ${mapping.other} is in no collection of this library\n`
      }
      for (const side of mapping.otherFoundIn) {
        text += `    ${mapping.other} in ${side.collectionId} (${side.minecraftVersion ?? 'version unknown'}): ${side.keys.join(', ')}\n`
      }
    }
  }
  for (const problem of output.mappingProblems) text += `  ${problem.collectionId}: ${problem.message}\n`
  ctx.io.stdout(text)
  return code
}

export async function findCommand(ctx: CommandContext, args: readonly string[]): Promise<number> {
  return find(ctx, args)
}
