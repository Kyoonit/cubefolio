// `mas watch check` (wave 06, section 6.10): the latest release of Mojang's version manifest against
// the version of each current collection. Only the manifest is read (network, or the copy saved
// earlier with a warning); nothing is downloaded and nothing is written into the library (I-6).
import { WatchCheckSchema } from '@mas/contracts'
import { watchCheckOutput, watchLibrary } from '@mas/core'
import { clock, LIBRARY_OPTION, libraryFolder, openLibraryFolder } from './libraryShared.ts'
import {
  EXIT_FAILURE,
  EXIT_OK,
  openServices,
  parseCommand,
  printJson,
  table,
  UsageError,
  type CommandContext,
} from './shared.ts'

export const WATCH_USAGE = `Usage: mas watch check [--library <folder>] [--json]

  mas watch check [--library <folder>] [--json]
      Reads the latest release of Mojang's version manifest and compares it with the version of
      every current collection (historical, snapshot and custom ones keep their version): behind
      or up to date, whether a capture agent supports the release, what waits in the staging
      area and the command to run next. Downloads nothing else, changes nothing: updating stays
      your decision (mas update preview). Offline, the copy of the manifest saved earlier is read,
      with a warning. Exit code 0 when the check ran, 1 when the manifest cannot be read at all or
      a collection.json cannot be read.
`

async function check(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values } = parseCommand(args, LIBRARY_OPTION, WATCH_USAGE)
  if (values.help) {
    ctx.io.stdout(WATCH_USAGE)
    return EXIT_OK
  }
  const root = await libraryFolder(ctx, values.library, WATCH_USAGE)
  await openLibraryFolder(ctx, root)
  const services = await openServices(ctx)
  const result = await watchLibrary(root, { catalog: services.catalog, agents: services.agents, now: clock(ctx) })
  if (result.warning !== null) ctx.io.stderr(`warning: ${result.warning}\n`)
  const code = result.unreadable.length === 0 ? EXIT_OK : EXIT_FAILURE
  if (ctx.json || values.json) {
    printJson(ctx.io, WatchCheckSchema, watchCheckOutput(root, result))
    return code
  }
  const from = result.source === 'network' ? 'Mojang' : 'the saved copy (offline)'
  let text =
    `Latest release: ${result.latestRelease} (manifest from ${from}, fetched ${result.manifestFetchedAt}); ` +
    `capture agent: ${result.latestSupported ? 'yes' : 'not yet'}\n`
  if (result.collections.length === 0 && result.unreadable.length === 0) text += 'No collection in the library.\n'
  if (result.collections.length > 0) {
    text += `\n${table(
      ['ID', 'KIND', 'VERSION', 'STATUS', 'STAGED'],
      result.collections.map((collection) => [
        collection.id,
        collection.kind,
        collection.minecraftVersion,
        collection.status,
        collection.staged.length === 0 ? '-' : collection.staged.join(', '),
      ]),
    )}`
    for (const collection of result.collections) {
      if (collection.action !== null) text += `  ${collection.id}: ${collection.action}\n`
    }
  }
  for (const entry of result.unreadable) text += `  ${entry.id}: version unknown, ${entry.problem}\n`
  text +=
    result.behind.length === 0
      ? '\nNo current collection is behind. Nothing was changed.\n'
      : `\nBehind the latest release: ${result.behind.join(', ')}. Nothing was changed.\n`
  ctx.io.stdout(text)
  return code
}

export async function watchCommand(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const [sub, ...rest] = args
  if (sub === '--help' || sub === '-h') {
    ctx.io.stdout(WATCH_USAGE)
    return EXIT_OK
  }
  if (sub === 'check') return check(ctx, rest)
  throw new UsageError(sub === undefined ? 'missing sub-command' : `unknown sub-command "${sub}"`, WATCH_USAGE)
}
