// `mas cache status|clean`: the space the data folder uses, and its explicit cleaning. Cleaning
// stays inside the data folder (links are removed as links, never followed), asks for --yes, and
// is refused while a session holds an instance lock or, for --sessions, its session folder. Wave U7
// (D-235): --renders cleans the render cache shared across collections, refused while a preview uses
// it; it never touches a library.
import { CACHE_PARTS, CacheCleanSchema, CacheStatusSchema, CLI_OUTPUT_SCHEMA_VERSION } from '@mas/contracts'
import { CacheVersionError, cleanCache, LockHeldError, readCacheReport } from '@mas/core'
import {
  EXIT_FAILURE,
  EXIT_OK,
  formatBytes,
  locations,
  parseCommand,
  printJson,
  table,
  UsageError,
  type CommandContext,
} from './shared.ts'

export const CACHE_USAGE = `Usage: mas cache <status|clean> [options]

  mas cache status [--json]
      Bytes and files of each part of the data folder: ${CACHE_PARTS.join(', ')}.
  mas cache clean [--version <version>] [--runtimes] [--instances] [--sessions] [--renders] [--yes] [--json]
      Removes the chosen parts, inside the data folder only. Without --yes, lists what would be
      removed and removes nothing. --version removes the folders of that version in the store
      (vanilla and loader profiles), never the shared libraries and assets. Refused while a
      session is running; with --sessions, also while a render run holds its session folder,
      between two launches of the game included. --renders empties the render cache shared
      across collections (refused while a preview uses it); no collection is ever touched.
      Nothing is ever removed automatically.
`

async function status(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values } = parseCommand(args, {}, CACHE_USAGE)
  if (values.help) {
    ctx.io.stdout(CACHE_USAGE)
    return EXIT_OK
  }
  const { dataDir } = await locations(ctx.deps)
  const { parts, totalBytes, renders } = await readCacheReport(dataDir)
  if (ctx.json || values.json) {
    printJson(ctx.io, CacheStatusSchema, { schema: CLI_OUTPUT_SCHEMA_VERSION, dataDir, parts, totalBytes, renders })
    return EXIT_OK
  }
  const totalFiles = parts.reduce((sum, part) => sum + part.files, 0)
  ctx.io.stdout(
    `Data folder: ${dataDir}\n\n` +
      table(
        ['PART', 'FILES', 'SIZE', 'PATH'],
        [
          ...parts.map((p) => [p.part, String(p.files), formatBytes(p.bytes), p.path]),
          ['total', String(totalFiles), formatBytes(totalBytes), ''],
        ],
      ) +
      `\nRender cache: ${renders.buckets} bucket(s), ${renders.refusedBuckets} refused, ${renders.entries} entries, ` +
      `${renders.images} image(s)${renders.locked ? ', in use by a preview' : ''}\n`,
  )
  return EXIT_OK
}

// ---------------------------------------------------------------------------------------------

// ---------------------------------------------------------------------------------------------

async function clean(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values } = parseCommand(
    args,
    {
      version: { type: 'string' },
      runtimes: { type: 'boolean', default: false },
      instances: { type: 'boolean', default: false },
      sessions: { type: 'boolean', default: false },
      renders: { type: 'boolean', default: false },
      yes: { type: 'boolean', default: false },
    },
    CACHE_USAGE,
  )
  if (values.help) {
    ctx.io.stdout(CACHE_USAGE)
    return EXIT_OK
  }
  const version = values.version
  if (version !== undefined && (version.trim() === '' || /[\\/]/.test(version))) {
    throw new UsageError(`"${version}" is not a version id`, CACHE_USAGE)
  }
  const chosen = (['runtimes', 'instances', 'sessions', 'renders'] as const).filter((part) => values[part])
  if (version === undefined && chosen.length === 0) {
    throw new UsageError(
      'say what to clean: --version <version>, --runtimes, --instances, --sessions or --renders',
      CACHE_USAGE,
    )
  }
  const json = ctx.json || values.json
  const { dataDir } = await locations(ctx.deps)

  let result
  try {
    result = await cleanCache(
      dataDir,
      { ...(version === undefined ? {} : { versions: [version] }), parts: chosen },
      { confirm: values.yes, onWarning: (message) => ctx.io.stderr(`warning: ${message}\n`) },
    )
  } catch (error) {
    if (error instanceof CacheVersionError) throw new UsageError(error.message, CACHE_USAGE)
    if (!(error instanceof LockHeldError)) throw error
    ctx.io.stderr(
      `mas cache clean: refused, a session is running or a preview uses the render cache (${error.message}). Stop it first; nothing was removed.\n`,
    )
    return EXIT_FAILURE
  }
  const { removed, freedBytes } = result
  if (!result.confirmed) {
    if (json) {
      printJson(ctx.io, CacheCleanSchema, { schema: CLI_OUTPUT_SCHEMA_VERSION, confirmed: false, removed, freedBytes })
    } else {
      ctx.io.stdout(describe('Would remove', removed, freedBytes))
    }
    if (removed.length === 0) return EXIT_OK
    ctx.io.stderr('mas cache clean: nothing was removed; rerun with --yes to remove the entries listed.\n')
    return EXIT_FAILURE
  }
  if (json) {
    printJson(ctx.io, CacheCleanSchema, { schema: CLI_OUTPUT_SCHEMA_VERSION, confirmed: true, removed, freedBytes })
  } else {
    ctx.io.stdout(describe('Removed', removed, freedBytes))
  }
  return EXIT_OK
}

function describe(verb: string, entries: readonly { path: string; bytes: number }[], total: number): string {
  if (entries.length === 0) return 'Nothing to remove.\n'
  return (
    `${verb} ${entries.length} ${entries.length === 1 ? 'entry' : 'entries'}, ${formatBytes(total)}:\n` +
    entries.map((entry) => `  ${formatBytes(entry.bytes).padStart(10)}  ${entry.path}\n`).join('')
  )
}

export async function cacheCommand(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const [sub, ...rest] = args
  if (sub === '--help' || sub === '-h') {
    ctx.io.stdout(CACHE_USAGE)
    return EXIT_OK
  }
  if (sub === 'status') return status(ctx, rest)
  if (sub === 'clean') return clean(ctx, rest)
  throw new UsageError(sub === undefined ? 'missing sub-command' : `unknown sub-command "${sub}"`, CACHE_USAGE)
}
