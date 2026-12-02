// `mas java list`: the Mojang Java runtimes installed in the data folder (never the system Java).
import { CLI_OUTPUT_SCHEMA_VERSION, JavaListSchema } from '@mas/contracts'
import { EXIT_OK, openServices, parseCommand, printJson, table, UsageError, type CommandContext } from './shared.ts'

export const JAVA_USAGE = `Usage: mas java list [--json]

  mas java list [--json]
      The Java runtimes of Mojang installed in the data folder, as Minecraft versions need them.
`

async function list(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values } = parseCommand(args, {}, JAVA_USAGE)
  if (values.help) {
    ctx.io.stdout(JAVA_USAGE)
    return EXIT_OK
  }
  const services = await openServices(ctx)
  const runtimes = (await services.javaRuntimes.list()).map((runtime) => ({
    component: runtime.component,
    version: runtime.version,
    home: runtime.home,
    executable: runtime.executable,
  }))
  if (ctx.json || values.json) {
    printJson(ctx.io, JavaListSchema, { schema: CLI_OUTPUT_SCHEMA_VERSION, runtimes })
    return EXIT_OK
  }
  if (runtimes.length === 0) {
    ctx.io.stdout(
      `No Java runtime is installed in ${services.folders.runtimes}. "mas versions install <version>" installs the one a version needs.\n`,
    )
    return EXIT_OK
  }
  ctx.io.stdout(
    table(
      ['COMPONENT', 'VERSION', 'HOME'],
      runtimes.map((r) => [r.component, r.version, r.home]),
    ),
  )
  return EXIT_OK
}

export async function javaCommand(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const [sub, ...rest] = args
  if (sub === '--help' || sub === '-h') {
    ctx.io.stdout(JAVA_USAGE)
    return EXIT_OK
  }
  if (sub === 'list') return list(ctx, rest)
  throw new UsageError(sub === undefined ? 'missing sub-command' : `unknown sub-command "${sub}"`, JAVA_USAGE)
}
