// `mas library init|verify`: create a library, and verify its collections (wave 06, sections 6.2
// and 6.9). The verification repairs nothing: it lists the findings, writes its report in REPORTS/
// and proposes the actions; the exit code is 1 when there is anything to look at.
import {
  CLI_OUTPUT_SCHEMA_VERSION,
  LibraryInitSchema,
  LibraryVerifySchema,
  type LibraryVerifyOutput,
} from '@mas/contracts'
import { initLibrary, libraryVerifyOutput, openLibrary, verifyLibrary } from '@mas/core'
import { clock, LIBRARY_OPTION, libraryFolder, readListing, STUDIO_GENERATOR, warningsTo } from './libraryShared.ts'
import { EXIT_FAILURE, EXIT_OK, parseCommand, printJson, UsageError, type CommandContext } from './shared.ts'

export const LIBRARY_USAGE = `Usage: mas library <init|verify> [options]

  mas library init [--library <folder>] [--json]
      Creates a library in a folder that does not exist yet or is empty: library.json and
      collections/. Refuses a folder that already holds anything.
  mas library verify [--collection <id>] [--library <folder>] [--json]
      Verifies every collection (or one): index files present, PNG readable, SHA-256 and pixels,
      dimensions and resolution of the profile, images without an index entry, duplicate keys and
      paths, inconsistent entries, transactions left open. Repairs nothing: lists the findings and
      the actions to take, writes a report (REPORTS/<id>.json and .html) and one line of history,
      a frozen collection included. Exit code 1 when there is a finding, a folder that library.json
      does not list, or a collection that could not be verified.

  --library <folder>  The library (default: MAS_LIBRARY_DIR, then libraryDir of settings.json,
                      then Documents/Cubefolio Library).
`

async function init(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values } = parseCommand(args, LIBRARY_OPTION, LIBRARY_USAGE)
  if (values.help) {
    ctx.io.stdout(LIBRARY_USAGE)
    return EXIT_OK
  }
  const root = await libraryFolder(ctx, values.library, LIBRARY_USAGE)
  const library = await initLibrary(root)
  if (ctx.json || values.json) {
    printJson(ctx.io, LibraryInitSchema, { schema: CLI_OUTPUT_SCHEMA_VERSION, library: library.root })
    return EXIT_OK
  }
  ctx.io.stdout(
    `Library created: ${library.root}\n` +
      (values.library === undefined
        ? ''
        : 'The other commands use it with --library <folder>, or set MAS_LIBRARY_DIR or libraryDir in settings.json.\n') +
      'Next: mas collection create <id> --type current --version <version>\n',
  )
  return EXIT_OK
}

type VerifiedCollection = LibraryVerifyOutput['collections'][number]

function describeCollection(collection: VerifiedCollection): string {
  const facts = [collection.minecraftVersion ?? 'version unknown', ...(collection.frozen === true ? ['frozen'] : [])]
  const head = `Collection ${collection.collectionId} (${facts.join(', ')})`
  if (collection.error !== null) return `${head}: could not be verified: ${collection.error}\n`
  const found = collection.findings.length
  const checked = `${collection.checkedAssets ?? 0} elements, ${collection.checkedFiles ?? 0} files checked`
  let text = `${head}: ${found === 0 ? 'no anomaly' : `${found} ${found === 1 ? 'finding' : 'findings'}`}, ${checked}\n`
  for (const finding of collection.findings) {
    const where = [finding.key, finding.path].filter((part) => part !== null).join('  ')
    text += `  ${finding.code}${where === '' ? '' : `  ${where}`}\n    ${finding.message}\n`
  }
  if (collection.report !== null) text += `  Report: ${collection.report.html}\n`
  if (collection.reportError !== null) text += `  No report: ${collection.reportError}\n`
  if (collection.actions.length > 0) {
    text += '  Proposed actions (nothing was done):\n'
    for (const action of collection.actions) text += `    ${action}\n`
  }
  return text
}

async function verify(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values } = parseCommand(args, { ...LIBRARY_OPTION, collection: { type: 'string' } }, LIBRARY_USAGE)
  if (values.help) {
    ctx.io.stdout(LIBRARY_USAGE)
    return EXIT_OK
  }
  if (values.collection?.trim() === '') throw new UsageError('--collection names no collection', LIBRARY_USAGE)
  const root = await libraryFolder(ctx, values.library, LIBRARY_USAGE)
  // No recovery here: a transaction left open is one of the anomalies the verification reports.
  const listing = await readListing(root)
  // A library-journal.json left by a cut folder rename is said on stderr (it blocks renames).
  if (listing.journalProblem !== null)
    ctx.io.stderr(`warning: ${listing.journalProblem.problem}
`)
  const verification = await verifyLibrary(root, {
    generator: STUDIO_GENERATOR,
    collectionId: values.collection,
    now: clock(ctx),
    onWarning: warningsTo(ctx),
  })
  const library = await openLibrary(root, { recover: false })
  const output = libraryVerifyOutput(library, verification)
  const { collections, ok } = output

  if (ctx.json || values.json) {
    printJson(ctx.io, LibraryVerifySchema, output)
    return ok ? EXIT_OK : EXIT_FAILURE
  }
  let text = `Library: ${library.root}\n`
  if (collections.length === 0) text += 'No collection to verify.\n'
  for (const collection of collections) text += `\n${describeCollection(collection)}`
  if (verification.orphans.length > 0) {
    text +=
      `\nFolders that library.json does not list (not verified, never deleted; move them by hand if they are not needed):\n` +
      verification.orphans.map((orphan) => `  ${orphan}\n`).join('')
  }
  const total = verification.findings
  text += `\n${total === 0 ? 'No finding' : `${total} ${total === 1 ? 'finding' : 'findings'}`}. Nothing was repaired.\n`
  ctx.io.stdout(text)
  return ok ? EXIT_OK : EXIT_FAILURE
}

export async function libraryCommand(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const [sub, ...rest] = args
  if (sub === '--help' || sub === '-h') {
    ctx.io.stdout(LIBRARY_USAGE)
    return EXIT_OK
  }
  if (sub === 'init') return init(ctx, rest)
  if (sub === 'verify') return verify(ctx, rest)
  throw new UsageError(sub === undefined ? 'missing sub-command' : `unknown sub-command "${sub}"`, LIBRARY_USAGE)
}
