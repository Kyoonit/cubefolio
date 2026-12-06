// The `mas` command line. `run` is the testable entry point; main.ts only wires it to the process.
// The first word is the command; options before it (--json, --version, --help) are global, options
// after it belong to the command (so `mas session smoke --version 26.3` names a game version).
import { readFileSync } from 'node:fs'
import { MAX_OUTSTANDING_JOBS } from '@mas/contracts'
import {
  createGameLauncher,
  createMinecraftServices,
  currentPathContext,
  defaultAgentsDir,
  type MinecraftServices,
} from '@mas/core'
import { BENCH_USAGE, benchCommand } from './commands/bench.ts'
import { CACHE_USAGE, cacheCommand } from './commands/cache.ts'
import { COLLECTION_USAGE, collectionCommand } from './commands/collection.ts'
import { CONTACT_SHEET_USAGE, contactSheetCommand } from './commands/contactSheet.ts'
import { formatDoctorReport, runDoctor, systemEnvironment } from './commands/doctor.ts'
import { systemRenderEngine } from './commands/engine.ts'
import { ENVIRONMENT_USAGE, environmentCommand } from './commands/environment.ts'
import { EXPORT_USAGE, exportCommand } from './commands/export.ts'
import { FIND_USAGE, findCommand } from './commands/find.ts'
import { JAVA_USAGE, javaCommand } from './commands/java.ts'
import { LIBRARY_USAGE, libraryCommand } from './commands/library.ts'
import { MAPPINGS_USAGE, mappingsCommand } from './commands/mappings.ts'
import { MODS_USAGE, modsCommand } from './commands/mods.ts'
import { PACKS_USAGE, packsCommand } from './commands/packs.ts'
import { REFERENCE_USAGE, referenceCommand } from './commands/reference.ts'
import { RENDER_USAGE, renderCommand } from './commands/render.ts'
import { SESSION_USAGE, sessionCommand } from './commands/session.ts'
import {
  describeError,
  EXIT_FAILURE,
  EXIT_OK,
  EXIT_USAGE,
  INTERRUPT_EXIT_CODES,
  parseCommand,
  UsageError,
  type CliDependencies,
  type CliIo,
  type CommandContext,
  type InterruptSignal,
  type ServicesRequest,
} from './commands/shared.ts'
import { UPDATE_USAGE, updateCommand } from './commands/update.ts'
import { VERSIONS_USAGE, versionsCommand } from './commands/versions.ts'
import { WATCH_USAGE, watchCommand } from './commands/watch.ts'

export type { CliDependencies, CliIo, InterruptSignal, ServicesRequest } from './commands/shared.ts'

export const CLI_VERSION: string = (
  JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }
).version

export const USAGE = `Usage: mas <command> [options]

Commands:
  doctor [--json]
      Check the environment: Node.js, npm, Java, Git, folders, disk space, graphics card
  versions list [--snapshots] [--json]
      Official Minecraft versions with their series, family, support status, last comparison of
      their assets, Java runtime and installation state
  versions install <version> [--accept-license-ownership] [--json]
      Install a version, its loader, its capture agent and its Java runtime, every file verified
  versions status <version> [--json]
      What the store holds for a version, without downloading
  versions diff <a> <b> [--files] [--accept-license-ownership] [--json]
      What changed in the assets from version a to version b (downloads what is missing of their
      client jars and asset indexes, each file checked)
  versions scan (--series <series> | <version>...) [--accept-license-ownership] [--json]
      Compare each version of a series, or each version named, with the one before it and keep the
      results for versions list
  java list [--json]
      Java runtimes installed in the data folder
  session smoke --version <version> [--accept-license-ownership] [--json]
      Launch the game with its capture agent, wait for the studio world, stop it
  render run --version <version> [--kinds inventory,blockstate,entity] [--filter <patterns>] [--size 512]
             [--supersample 4] [--glint off] [--resume <session>] [--accept-license-ownership] [--json]
      Render the inventory icons, block states and, when asked, entities with the game into a session folder, every image checked
  render check <session> [--expectations <file>|none] [--json]
      Check the images of a session again, then the visual expectations of its version
  contact-sheet <session> [--filter <patterns>] [--out <file>] [--json]
      One HTML page with every image of a session on a checkerboard
  reference bless <session> [--filter <patterns>] [--replace] [--json]
      Keep the images of a checked session as the local references of its version
  reference compare <session> [--filter <patterns>] [--json]
      Compare the images of a session with the references of its version
  bench render --version <version> [--kinds inventory|entity] [--count 500] [--size 512] [--supersample 4] [--json]
      Throughput and agent memory of inventory icons or entity portraits with ${MAX_OUTSTANDING_JOBS} jobs in flight
  cache status [--json]
      Space used by each part of the data folder
  cache clean [--version <version>] [--runtimes] [--instances] [--sessions] [--yes] [--json]
      Remove parts of the data folder (lists them first; removes only with --yes)
  library init [--library <folder>] [--json]
      Create a library (library.json and collections/) in an empty folder
  library verify [--collection <id>] [--library <folder>] [--json]
      Verify files, PNG, hashes, index and open transactions; repairs nothing, proposes the actions
  collection create <id> --type current|historical|snapshot|custom --version <version> [--name <name>]
                    [--size 512] [--supersample 4] [--glint off] [--kinds ...] [--categories ...]
                    [--languages ...] [--max-channel-delta 3] [--library <folder>] [--json]
      Create a collection with its profile, validated first (see "mas collection --help")
  collection list | show <id> | rename <id> <name> | duplicate <source> <new-id> | delete <id> [--yes]
             [--library <folder>] [--json]
      List, describe, rename, copy or delete collections (a deleted folder goes to the Recycle Bin,
      only with --yes); a frozen collection refuses every change but its deletion
  collection regenerate --collection <id> (--keys <key,...> | --category <category,...>)
                        [--accept-license-ownership] [--library <folder>] [--json]
      Render chosen elements again into the staging area, then review and integrate them as an update
  packs list [--json]
      The resource packs kept in the data folder, newest import first, each by its SHA-256
  packs import <path> [--folder] [--json]
      Check a resource pack (a ZIP file, or a folder) as untrusted input and keep it by its SHA-256
  mods list [--json]
      The Fabric and NeoForge mods kept in the data folder, newest import first, each by its SHA-256
  mods import <jar>... [--json]
      Check Fabric and NeoForge mod jars as untrusted input and keep each by its SHA-256 (each kept or refused)
  environment show --collection <id> [--library <folder>] [--json]
      The resource packs and mods of a collection, their compatibility with its version, the
      checks of the mods, the packs and mods kept, its instance and the sources of its integrated images
  environment set --collection <id> [--packs <sha256>[:accept],...|none] [--mod <sha256|file>... | --no-mods]
                  [--yes] [--library <folder>] [--json]
      Set the resource packs (top first) and the mods of a collection (says what would change, with the
      warning before a mod's first launch; changes and approves only with --yes); the next generation or
      update renders every element again
  environment checks --collection <id> [--mod <sha256|file>... | --no-mods] [--library <folder>] [--json]
      The checks of the mods before any launch, as Fabric Loader or NeoForge would check them, with what to do
  environment overrides --collection <id> [--source <id>] [--offset 0] [--limit 50] [--library <folder>] [--json]
  environment asset --collection <id> --key <key> [--library <folder>] [--json]
      The elements a pack or a mod touches; the sources, winner and vanilla image of one element
  environment elements --collection <id> [--namespace <ns>] [--origin <class>] [--offset 0] [--limit 50]
                       [--library <folder>] [--json]
      The elements of the last generation with what each comes from (in files, registered, generated,
      environment, not renderable)
  environment diagnostics --collection <id> [--library <folder>] [--json]
      A plain-text report of the environment for a bug report: versions, loader, Java, mods, checks,
      the instance and the end of the game's log
  update preview --collection <id> [--collection <id>...] [--version <version>] [--full]
                 [--accept-license-ownership] [--library <folder>] [--json]
      Plan the update, render only what changed into NEW/ and UPDATED/, write the report; LIBRARY/
      untouched. A collection with resource packs or mods renders in the instance of its environment
  update show --collection <id> [--version <version>] [--library <folder>] [--json]
      The plan waiting: counts by class, lists, alerts, stale preview
  update accept|reject --collection <id> (<keys or patterns> | --all-new | --all-updated) [--version <version>]
                       [--library <folder>] [--json]
      Decide element by element; a rejected element stays in the staging area, out of the index
  update integrate --collection <id> [--yes] [--version <version>] [--library <folder>] [--json]
      Integrate the accepted elements by one transaction, replaced images archived (only with --yes)
  update discard --collection <id> [--yes] [--version <version>] [--library <folder>] [--json]
      Empty the staging area without touching LIBRARY/ (only with --yes)
  watch check [--library <folder>] [--json]
      The latest Minecraft release against every current collection; downloads and changes nothing
  find <identifier> [--library <folder>] [--json]
      An identifier in every collection, or "absent from this version", and its known mappings
  mappings list|add|remove --collection <id> [<from> <to>] [--source flattening|rename|manual]
                           [--note <text>] [--library <folder>] [--json]
      The identifier mappings of a collection, read by find
  export run --collection <id> --profile <name> --out <folder> [--zip] [--replace] [--dry-run]
             [--library <folder>] [--json]
      Export a collection to a standalone folder or ZIP file (images, index.json, export.json...); the
      library is only read; a previous export goes to the Recycle Bin or stays aside, never deleted for good
  export profiles list | show <name> [--json]
      The built-in export profiles (launcher, herald, archive, web, sprites-64) and your own

Library commands: --library <folder> chooses the library (default: MAS_LIBRARY_DIR, then libraryDir
of settings.json, then Documents/Cubefolio Library). Each of them first replays or undoes a
transaction that an interruption left open ("library verify" only reports it).

Global options (before the command):
  --json           Machine-readable output
  -v, --version    Print the version
  -h, --help       Print this help

"mas <command> --help" describes one command. Commands that download or launch the game need the
attestation that you own Minecraft: Java Edition (--accept-license-ownership, asked once).

Exit codes: 0 success, 1 a blocking prerequisite is missing or the command failed, 2 wrong usage,
130 interrupted (Ctrl+C).
`

const DOCTOR_USAGE = `Usage: mas doctor [--json]

  mas doctor [--json]
      Check the environment: Node.js, npm, Java, Git, folders, disk space, graphics card.
`

const processIo: CliIo = {
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
}

/**
 * SIGINT and SIGTERM for one command. A second signal exits at once: the engine's exit hooks then
 * kill any game process tree left (minecraft/gameProcess.ts) and remove the locks (platform/lock.ts).
 */
function processInterrupts(handler: (signal: InterruptSignal) => void): () => void {
  let received = false
  const listener = (signal: InterruptSignal) => {
    if (received) process.exit(INTERRUPT_EXIT_CODES[signal])
    received = true
    handler(signal)
  }
  process.on('SIGINT', listener)
  process.on('SIGTERM', listener)
  return () => {
    process.removeListener('SIGINT', listener)
    process.removeListener('SIGTERM', listener)
  }
}

export const systemDependencies: CliDependencies = {
  doctorEnvironment: systemEnvironment,
  pathContext: currentPathContext,
  createServices: (request: ServicesRequest): Promise<MinecraftServices> =>
    createMinecraftServices({
      dataDir: request.dataDir,
      agentsDir: defaultAgentsDir(request.env),
      logger: request.logger,
    }),
  createLauncher: createGameLauncher,
  render: systemRenderEngine,
  now: () => new Date(),
  onInterrupt: processInterrupts,
}

const COMMANDS: Readonly<Record<string, { usage: string; run(ctx: CommandContext, args: string[]): Promise<number> }>> =
  {
    doctor: { usage: DOCTOR_USAGE, run: doctor },
    versions: { usage: VERSIONS_USAGE, run: versionsCommand },
    java: { usage: JAVA_USAGE, run: javaCommand },
    session: { usage: SESSION_USAGE, run: sessionCommand },
    cache: { usage: CACHE_USAGE, run: cacheCommand },
    render: { usage: RENDER_USAGE, run: renderCommand },
    'contact-sheet': { usage: CONTACT_SHEET_USAGE, run: contactSheetCommand },
    reference: { usage: REFERENCE_USAGE, run: referenceCommand },
    bench: { usage: BENCH_USAGE, run: benchCommand },
    library: { usage: LIBRARY_USAGE, run: libraryCommand },
    collection: { usage: COLLECTION_USAGE, run: collectionCommand },
    update: { usage: UPDATE_USAGE, run: updateCommand },
    watch: { usage: WATCH_USAGE, run: watchCommand },
    find: { usage: FIND_USAGE, run: findCommand },
    mappings: { usage: MAPPINGS_USAGE, run: mappingsCommand },
    export: { usage: EXPORT_USAGE, run: exportCommand },
    packs: { usage: PACKS_USAGE, run: packsCommand },
    mods: { usage: MODS_USAGE, run: modsCommand },
    environment: { usage: ENVIRONMENT_USAGE, run: environmentCommand },
  }

/** Commands without sub-command: their first argument is not part of the error label. */
const SINGLE_COMMANDS: ReadonlySet<string> = new Set(['doctor', 'contact-sheet', 'find'])

async function doctor(ctx: CommandContext, args: string[]): Promise<number> {
  const { values } = parseCommand(args, {}, DOCTOR_USAGE)
  if (values.help) {
    ctx.io.stdout(DOCTOR_USAGE)
    return EXIT_OK
  }
  const report = await runDoctor(ctx.deps.doctorEnvironment(), CLI_VERSION)
  ctx.io.stdout(ctx.json || values.json ? `${JSON.stringify(report, null, 2)}\n` : formatDoctorReport(report))
  return report.ok ? EXIT_OK : EXIT_FAILURE
}

/** Runs one command and returns the exit code. */
export async function run(
  argv: readonly string[],
  io: CliIo = processIo,
  deps: Partial<CliDependencies> = {},
): Promise<number> {
  const all: CliDependencies = { ...systemDependencies, ...deps }
  const global = { json: false, version: false, help: false }
  let index = 0
  for (; index < argv.length && (argv[index] ?? '').startsWith('-'); index++) {
    const option = argv[index]
    if (option === '--json') global.json = true
    else if (option === '-v' || option === '--version') global.version = true
    else if (option === '-h' || option === '--help') global.help = true
    else {
      io.stderr(`mas: unknown option "${option}"\n\n${USAGE}`)
      return EXIT_USAGE
    }
  }

  if (global.version) {
    io.stdout(global.json ? `${JSON.stringify({ name: 'mas', version: CLI_VERSION })}\n` : `mas ${CLI_VERSION}\n`)
    return EXIT_OK
  }
  if (global.help) {
    io.stdout(USAGE)
    return EXIT_OK
  }
  const name = argv[index]
  if (name === undefined) {
    io.stderr(USAGE)
    return EXIT_USAGE
  }
  const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined
  if (command === undefined) {
    io.stderr(`mas: unknown command "${name}"\n\n${USAGE}`)
    return EXIT_USAGE
  }

  const args = argv.slice(index + 1)
  const label =
    args[0] !== undefined && !args[0].startsWith('-') && !SINGLE_COMMANDS.has(name) ? `${name} ${args[0]}` : name
  try {
    return await command.run({ io, deps: all, json: global.json }, args)
  } catch (error) {
    if (error instanceof UsageError) {
      io.stderr(`mas ${label}: ${error.message}\n\n${error.usage}`)
      return EXIT_USAGE
    }
    // A programming error keeps its stack; an error of the engine explains itself.
    const bug = error instanceof TypeError || error instanceof ReferenceError
    io.stderr(`mas ${label}: ${bug ? (error.stack ?? error.message) : describeError(error)}\n`)
    return EXIT_FAILURE
  }
}
