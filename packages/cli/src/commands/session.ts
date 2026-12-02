// `mas session smoke --version <v>`: prepares the version, launches the real game with its capture
// agent, waits for the studio world (ready), then stops it. Proves that a version works end to end.
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { CLI_OUTPUT_SCHEMA_VERSION, SessionSmokeSchema } from '@mas/contracts'
import {
  createRenderSession,
  prepareVersion,
  SessionError,
  type RenderSession,
  type SessionReady,
  type SessionStop,
} from '@mas/core'
import { ACCEPT_LICENSE_OPTION, ensureLicenseOwnership } from './license.ts'
import {
  cliLogger,
  describeError,
  EXIT_FAILURE,
  EXIT_OK,
  fields,
  formatDuration,
  INTERRUPT_EXIT_CODES,
  locations,
  parseCommand,
  printJson,
  progressPrinter,
  sessionIdAt,
  UsageError,
  type CommandContext,
  type InterruptSignal,
} from './shared.ts'

export const SESSION_USAGE = `Usage: mas session smoke --version <version> [options]

  mas session smoke --version <version> [--${ACCEPT_LICENSE_OPTION}] [--json]
      Installs what the version needs, launches the game with its capture agent, waits for the
      studio world, then stops the game. Prints the states, the durations, the capabilities the
      agent announced and the stop result. Ctrl+C stops the game and exits with 130.
`

function capabilityLine(ready: SessionReady): string {
  const { maxCanvas, ...flags } = ready.hello.capabilities
  const yes = Object.entries(flags)
    .filter(([, on]) => on)
    .map(([name]) => name)
  const no = Object.entries(flags)
    .filter(([, on]) => !on)
    .map(([name]) => name)
  return `${yes.length === 0 ? 'none' : yes.join(', ')}${no.length === 0 ? '' : `; not: ${no.join(', ')}`}; max canvas ${maxCanvas} px`
}

function printReady(ctx: CommandContext, ready: SessionReady, prepareMs: number): void {
  const { hello } = ready
  ctx.io.stdout(
    `ready: the studio world of Minecraft ${hello.game.version} is open (session ${ready.sessionId})\n` +
      fields([
        ['Agent', `${hello.agent.family} ${hello.agent.version}, render revision ${hello.agent.renderRevision}`],
        ['Protocol', `${ready.protocol} (agent speaks ${hello.protocol.join(', ')})`],
        ['Game', `${hello.game.version}, loader ${hello.game.loader}, Java ${hello.game.javaVersion}`],
        ['GPU', `${hello.gpu.backend}: ${hello.gpu.vendor} ${hello.gpu.renderer}`.trim()],
        ['Capabilities', capabilityLine(ready)],
        [
          'Registries',
          `${ready.ready.registries.items} items, ${ready.ready.registries.blocks} blocks, ${ready.ready.registries.entities} entities`,
        ],
        [
          'Languages',
          `${ready.ready.languages.length} (${ready.ready.languages.slice(0, 5).join(', ')}${ready.ready.languages.length > 5 ? ', ...' : ''})`,
        ],
        [
          'Studio world',
          `${ready.ready.studio.world} (${ready.ready.studio.created ? 'created by this session' : 'reopened'})`,
        ],
        [
          'Durations',
          `prepare ${formatDuration(prepareMs)}, launch to hello ${formatDuration(ready.durations.launchToHelloMs)}, ` +
            `hello to ready ${formatDuration(ready.durations.helloToReadyMs)}, total to ready ${formatDuration(ready.durations.totalMs)}`,
        ],
      ]),
  )
}

function printStop(ctx: CommandContext, stop: SessionStop, sessionLog: string): void {
  ctx.io.stdout(
    fields([
      [
        'Stop',
        `${stop.clean ? 'clean' : 'NOT clean'} in ${formatDuration(stop.durationMs)}, bye ${stop.byeReason === null ? 'not received' : `"${stop.byeReason}"`}, ` +
          `exit code ${stop.exit.code ?? 'none'}${stop.exit.forced ? ' (process tree killed)' : ''}`,
      ],
      ['Session log', sessionLog],
    ]),
  )
}

function printFailure(ctx: CommandContext, error: SessionError, sessionDir: string): void {
  ctx.io.stderr(
    `mas session smoke: the session failed (${error.code}): ${error.message}\n` +
      (error.crash === null
        ? ''
        : `  crash: ${error.crash.summary}${error.crash.file === null ? '' : ` (${error.crash.file})`}\n`) +
      `  session log: ${join(sessionDir, 'session.log')}\n  game log: ${join(sessionDir, 'game.log')}\n`,
  )
}

async function smoke(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values } = parseCommand(
    args,
    { version: { type: 'string' }, [ACCEPT_LICENSE_OPTION]: { type: 'boolean', default: false } },
    SESSION_USAGE,
  )
  if (values.help) {
    ctx.io.stdout(SESSION_USAGE)
    return EXIT_OK
  }
  const version = values.version
  if (version === undefined || version.trim() === '')
    throw new UsageError('--version <version> is required', SESSION_USAGE)
  const json = ctx.json || values.json
  const { io, deps } = ctx
  if (!(await ensureLicenseOwnership(ctx, 'session smoke', values[ACCEPT_LICENSE_OPTION] === true))) {
    return EXIT_FAILURE
  }
  const where = await locations(deps)
  const logger = cliLogger(io)
  const services = await deps.createServices({ dataDir: where.dataDir, env: where.env, logger })

  // Ctrl+C: abort the downloads, or stop the session (the game's process tree is killed, its
  // instance lock released), then exit with 130. The engine's own exit hooks kill any game left.
  const controller = new AbortController()
  const interruption: { signal: InterruptSignal | null; session: RenderSession | null } = {
    signal: null,
    session: null,
  }
  const release = deps.onInterrupt((signal) => {
    if (interruption.signal !== null) return
    interruption.signal = signal
    io.stderr(`\n${signal}: stopping the session...\n`)
    controller.abort()
    void interruption.session?.stop(`interrupted by ${signal}`)
  })
  const interrupted = async (): Promise<number | null> => {
    if (interruption.signal === null) return null
    const stop = await interruption.session?.stop(`interrupted by ${interruption.signal}`)
    io.stderr(
      `mas session smoke: interrupted${stop === undefined ? '' : `; game stopped (exit code ${stop.exit.code ?? 'none'}${stop.exit.forced ? ', process tree killed' : ''})`}.\n`,
    )
    return INTERRUPT_EXIT_CODES[interruption.signal]
  }

  try {
    io.stderr(`Preparing Minecraft ${version}...\n`)
    let prepared
    try {
      prepared = await prepareVersion(services, version, {
        signal: controller.signal,
        onProgress: progressPrinter(io, () => deps.now()),
      })
    } catch (error) {
      const code = await interrupted()
      if (code !== null) return code
      throw error
    }
    const prepareMs = prepared.durationMs
    io.stderr(
      `Prepared in ${formatDuration(prepareMs)}: agent ${prepared.agent.entry.family} ${prepared.agent.entry.agentVersion}, ` +
        `profile ${prepared.game.profileId}, Java ${prepared.java.component} ${prepared.java.version}\n`,
    )
    const early = await interrupted()
    if (early !== null) return early

    const sessionId = sessionIdAt('smoke', deps.now(), randomBytes(2).toString('hex'))
    const sessionDir = services.sessionDir(sessionId)
    const sessionLog = join(sessionDir, 'session.log')
    const launcher = deps.createLauncher({
      runtime: services.runtime,
      instances: services.instances,
      agent: prepared.agent,
      game: prepared.game,
      java: prepared.java,
      logDir: sessionDir,
      logger,
    })
    const startedAt = performance.now()
    const session = createRenderSession({
      launcher,
      sessionDir,
      id: sessionId,
      logger,
      events: {
        onState: (state) => io.stderr(`  [${formatDuration(performance.now() - startedAt)}] ${state}\n`),
        onLog: (log) => io.stderr(`  agent ${log.level}: ${log.message}\n`),
      },
    })
    interruption.session = session
    io.stderr(`Session ${sessionId}: ${sessionDir}\n`)

    let ready: SessionReady
    try {
      ready = await session.start()
    } catch (error) {
      const code = await interrupted()
      if (code !== null) return code
      if (!(error instanceof SessionError)) throw error
      printFailure(ctx, error, sessionDir)
      return EXIT_FAILURE
    }
    if (!json) printReady(ctx, ready, prepareMs)

    const stop = await session.stop('smoke test finished')
    const late = await interrupted()
    if (late !== null) return late
    const failure = session.failure
    if (json) {
      const { token: _token, ...hello } = ready.hello
      printJson(io, SessionSmokeSchema, {
        schema: CLI_OUTPUT_SCHEMA_VERSION,
        version,
        sessionId,
        protocol: ready.protocol,
        hello,
        ready: ready.ready,
        durations: {
          prepareMs,
          launchToHelloMs: ready.durations.launchToHelloMs,
          helloToReadyMs: ready.durations.helloToReadyMs,
          readyMs: ready.durations.totalMs,
          stopMs: stop.durationMs,
        },
        stop: { clean: stop.clean, byeReason: stop.byeReason, exitCode: stop.exit.code },
        sessionLog,
      })
    } else {
      printStop(ctx, stop, sessionLog)
    }
    if (failure !== null) {
      printFailure(ctx, failure, sessionDir)
      return EXIT_FAILURE
    }
    if (!stop.clean) {
      io.stderr(
        `mas session smoke: the game did not stop cleanly (${stop.byeReason === null ? 'no bye from the agent' : 'it had to be killed'}); see ${sessionLog}\n`,
      )
      return EXIT_FAILURE
    }
    return EXIT_OK
  } catch (error) {
    const code = await interrupted()
    if (code !== null) {
      io.stderr(`  (${describeError(error)})\n`)
      return code
    }
    throw error
  } finally {
    release()
  }
}

export async function sessionCommand(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const [sub, ...rest] = args
  if (sub === '--help' || sub === '-h') {
    ctx.io.stdout(SESSION_USAGE)
    return EXIT_OK
  }
  if (sub === 'smoke') return smoke(ctx, rest)
  throw new UsageError(sub === undefined ? 'missing sub-command' : `unknown sub-command "${sub}"`, SESSION_USAGE)
}
