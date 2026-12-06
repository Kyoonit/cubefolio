// What the library commands share (wave 06): the library folder of a run, the recovery of the
// journals that an interruption left open, the name and version written into the reports, and
// the lists of an option. No engine logic: every read and every write is a call to @mas/core.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { GENERATOR_NAME, type Generator } from '@mas/contracts'
import {
  LibraryError,
  listCollections,
  type LibraryRecoveryResult,
  loadPaths,
  recoverCollection,
  recoverLibrary,
  safeJoin,
  type CollectionListing,
  type ListCollectionsOptions,
  type RecoveryResult,
} from '@mas/core'
import { describeError, UsageError, type CommandContext } from './shared.ts'

/** The option every library command takes. */
export const LIBRARY_OPTION = { library: { type: 'string' } } as const

/** Name and version of the studio, written into the indexes and the reports. */
export const STUDIO_GENERATOR: Generator = {
  name: GENERATOR_NAME,
  version: (JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string })
    .version,
}

/** How to choose or create a library, said after an error that names a folder without one. */
const LIBRARY_HINT =
  'create a library with "mas library init", or choose another folder with --library <folder> ' +
  '(MAS_LIBRARY_DIR, or libraryDir in settings.json)'

/**
 * The library folder of this run: `--library` (relative to the working folder), otherwise the
 * library folder of the settings (MAS_LIBRARY_DIR, settings.json, then the default), as `doctor`.
 */
export async function libraryFolder(ctx: CommandContext, option: string | undefined, usage: string): Promise<string> {
  const context = ctx.deps.pathContext()
  if (option !== undefined) {
    if (option.trim() === '') throw new UsageError('--library names no folder', usage)
    return path.resolve(context.cwd, option)
  }
  return (await loadPaths(context)).libraryDir.path
}

/** The error of a folder that holds no readable library, with what to do. */
function withHint(error: unknown): unknown {
  if (error instanceof LibraryError && (error.code === 'not-a-library' || error.code === 'disk-unavailable')) {
    return new LibraryError(error.code, `${error.message}; ${LIBRARY_HINT}`, error.path, { cause: error })
  }
  return error
}

/**
 * listCollections, with the hint when the folder holds no library. `stagingArea: false` only checks
 * that the library can be listed (wave U7, D-241): the staging areas are not read.
 */
export async function readListing(root: string, options: ListCollectionsOptions = {}): Promise<CollectionListing> {
  try {
    return await listCollections(root, options)
  } catch (error) {
    throw withHint(error)
  }
}

function recoveryLine(id: string, result: RecoveryResult): string | null {
  const journal = result.journalId === null ? 'a transaction' : `the transaction ${result.journalId}`
  if (result.action === 'replayed') {
    return `mas: collection "${id}": ${journal}, left open by an interruption, was replayed to its end\n`
  }
  if (result.action === 'rolled-back') {
    const why = result.reason === null ? '' : ` (${result.reason})`
    return `mas: collection "${id}": ${journal}, left open by an interruption, could not be finished and was undone${why}\n`
  }
  if (result.action === 'closed') return `mas: collection "${id}": ${journal}, already finished, was filed\n`
  return null
}

/** What the recovery of an interrupted folder rename (library-journal.json, D-139) did, for stderr. */
function folderRecoveryLine(result: LibraryRecoveryResult): string | null {
  const journal = result.journalId === null ? '' : ` ${result.journalId}`
  const what =
    result.collectionId === null
      ? `the folder rename${journal} of library-journal.json, left open by an interruption,`
      : `collection "${result.collectionId}": the folder rename${journal}, left open by an interruption,`
  switch (result.action) {
    case 'finished':
      return `mas: ${what} was finished\n`
    case 'rolled-back':
      return `mas: ${what} was undone (the folder keeps its name)\n`
    case 'skipped-locked':
      return `warning: ${what} is left alone: another window or command uses the library\n`
    case 'failed':
      return `error: ${what} can be neither finished nor undone: ${result.reason ?? 'unknown reason'}. Nothing was changed.\n`
    default:
      return null
  }
}

/**
 * Opens the library of this run and, first of all (wave 06, section 6.7), replays or undoes every
 * transaction an interruption left open, saying so on stderr. A collection held by another process
 * is left alone (its transaction is running); a journal that can be neither replayed nor undone is
 * reported and left for a person to look at (`mas library verify` lists it): the command goes on,
 * and the engine refuses any change of that collection. Throws when the folder holds no library.
 */
export async function openLibraryFolder(ctx: CommandContext, root: string): Promise<CollectionListing> {
  // Refuses a folder without a readable library before any recovery writes; the staging areas,
  // read by the listing below, are not needed for that (wave U7, D-241).
  await readListing(root, { stagingArea: false })
  const folder = folderRecoveryLine(await recoverLibrary(root, { now: clock(ctx) }))
  if (folder !== null) ctx.io.stderr(folder)
  const listing = await readListing(root)
  if (!listing.collections.some((collection) => collection.transactionOpen)) return listing
  for (const collection of listing.collections) {
    if (!collection.transactionOpen) continue
    try {
      const result = await recoverCollection(safeJoin(root, ...collection.path.split('/')), { now: clock(ctx) })
      const line = recoveryLine(collection.id, result)
      if (line !== null) ctx.io.stderr(line)
    } catch (error) {
      if (error instanceof LibraryError && error.code === 'locked') {
        ctx.io.stderr(
          `warning: collection "${collection.id}" has a transaction running in another process: it is left alone\n`,
        )
      } else {
        ctx.io.stderr(
          `error: the open transaction of collection "${collection.id}" can be neither replayed nor undone: ` +
            `${describeError(error)}. Nothing was changed; the collection refuses every change until it is looked at.\n`,
        )
      }
    }
  }
  return readListing(root)
}

/** Engine warnings (a lock taken back from a dead process…), one line each on stderr. */
export function warningsTo(ctx: CommandContext): (message: string) => void {
  return (message) => ctx.io.stderr(`warning: ${message}\n`)
}

/** The clock of the run, for the engine's `now` options. */
export function clock(ctx: CommandContext): () => Date {
  return () => ctx.deps.now()
}

/** `a,b , c` → `['a', 'b', 'c']`, without empty items nor duplicates, in the order given. */
export function listOption(text: string): string[] {
  return [
    ...new Set(
      text
        .split(',')
        .map((item) => item.trim())
        .filter((item) => item !== ''),
    ),
  ]
}

/** One of `choices`, or a usage error that lists them. */
export function choiceOption<T extends string>(option: string, text: string, choices: readonly T[], usage: string): T {
  if (!(choices as readonly string[]).includes(text)) {
    throw new UsageError(`--${option}: "${text}" is not one of ${choices.join(', ')}`, usage)
  }
  return text as T
}

/** A number written in decimal (`12`, `0.5`), or a usage error. */
export function numberOption(option: string, text: string, usage: string, integer = false): number {
  const pattern = integer ? /^\d+$/ : /^\d+(\.\d+)?$/
  if (!pattern.test(text.trim())) {
    throw new UsageError(`--${option}: "${text}" is not ${integer ? 'a whole number' : 'a number'}`, usage)
  }
  return Number(text.trim())
}

/** `yes` or `no`. */
export function yesNo(value: boolean | null): string {
  return value === null ? 'unknown' : value ? 'yes' : 'no'
}
