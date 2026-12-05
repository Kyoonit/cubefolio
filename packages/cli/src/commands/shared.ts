// What every `mas` command shares: its dependencies, option parsing, output helpers and the
// mapping of engine errors to exit codes. No engine logic lives here.
import { parseArgs, type ParseArgsOptionsConfig } from 'node:util'
import {
  createLogger,
  loadPaths,
  type DownloadProgress,
  type GameLauncherOptions,
  type Logger,
  type MinecraftServices,
  type PathContext,
  type prepareVersion,
  type Recycler,
  type SessionLauncher,
} from '@mas/core'
import type { DoctorEnvironment } from './doctor.ts'
import type { RenderEngine } from './engine.ts'

export interface CliIo {
  stdout(text: string): void
  stderr(text: string): void
}

export type InterruptSignal = 'SIGINT' | 'SIGTERM'

/** Exit codes after an interruption: 128 + the signal number, as the engine's game hooks use. */
export const INTERRUPT_EXIT_CODES: Readonly<Record<InterruptSignal, number>> = { SIGINT: 130, SIGTERM: 143 }

export const EXIT_OK = 0
export const EXIT_FAILURE = 1
export const EXIT_USAGE = 2

export interface ServicesRequest {
  readonly dataDir: string
  /** The environment the command runs in (MAS_AGENTS_DIR…). */
  readonly env: Readonly<Record<string, string | undefined>>
  readonly logger: Logger
}

/** Everything the commands take from the outside world, replaceable in tests. */
export interface CliDependencies {
  doctorEnvironment(): DoctorEnvironment
  /** Environment, platform, home and working folder: where the data folder and settings.json are. */
  pathContext(): PathContext
  /** The engine over one data folder (official downloader, built agents). */
  createServices(request: ServicesRequest): Promise<MinecraftServices>
  /**
   * The version, its loader, its agent and its Java runtime (prepareVersion of @mas/core when absent);
   * the tests give a fake that prepares nothing.
   */
  readonly prepareVersion?: typeof prepareVersion
  /** How `session smoke`, `render run`, `bench render` and the update commands start their game. */
  createLauncher(options: GameLauncherOptions): SessionLauncher
  /** The engine functions of the render commands (render run, checks, comparison, expectations). */
  readonly render: RenderEngine
  now(): Date
  /** Calls `handler` on SIGINT and SIGTERM until the returned function is called. */
  onInterrupt(handler: (signal: InterruptSignal) => void): () => void
  /**
   * Where `export run --replace` sends the replaced export once renamed aside (D-93): the Recycle Bin
   * of Windows (sendToRecycleBin) when absent; the tests give a fake.
   */
  readonly recycle?: Recycler
}

export interface CommandContext {
  readonly io: CliIo
  readonly deps: CliDependencies
  /** --json given before the command. */
  readonly json: boolean
}

/** Wrong usage: exit code 2, with the usage of the command. */
export class UsageError extends Error {
  readonly usage: string

  constructor(message: string, usage: string) {
    super(message)
    this.name = 'UsageError'
    this.usage = usage
  }
}

const COMMON_OPTIONS = {
  json: { type: 'boolean', default: false },
  help: { type: 'boolean', short: 'h', default: false },
} as const

/**
 * Parses the options of one command (strict: an unknown option is a usage error) and checks the
 * number of positional arguments.
 */
export function parseCommand<O extends ParseArgsOptionsConfig>(
  args: readonly string[],
  options: O,
  usage: string,
  positionals: { readonly min: number; readonly max: number; readonly names?: string } = { min: 0, max: 0 },
) {
  let parsed
  try {
    parsed = parseArgs({
      args: [...args],
      options: { ...options, ...COMMON_OPTIONS },
      allowPositionals: true,
      strict: true,
    })
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error), usage)
  }
  if ((parsed.values as { help?: boolean }).help !== true) {
    const count = parsed.positionals.length
    if (count > positionals.max) {
      throw new UsageError(`unexpected argument "${parsed.positionals.slice(positionals.max).join(' ')}"`, usage)
    }
    if (count < positionals.min) throw new UsageError(`missing ${positionals.names ?? 'argument'}`, usage)
  }
  return parsed
}

/** The data folder, settings.json and environment of this run. */
export async function locations(deps: CliDependencies): Promise<{
  readonly dataDir: string
  readonly settingsFile: string
  readonly env: Readonly<Record<string, string | undefined>>
}> {
  const context = deps.pathContext()
  const paths = await loadPaths(context)
  return { dataDir: paths.dataDir.path, settingsFile: paths.settingsFile, env: context.env }
}

/**
 * Engine warnings and errors, one line each on stderr. The catalog's own "served from the cache"
 * record is left out: the commands print the full catalog warning (date and age) themselves.
 */
export function cliLogger(io: CliIo): Logger {
  return createLogger({
    scope: 'mas',
    level: 'warn',
    sink: (record) => {
      if (record.scope.endsWith('.catalog') && record.message === 'version manifest served from the cache') return
      const error = record['error']
      const detail =
        typeof error === 'string'
          ? `: ${error}`
          : typeof error === 'object' && error !== null && 'message' in error
            ? `: ${String(error.message)}`
            : ''
      io.stderr(`${record.level === 'warn' ? 'warning' : 'error'}: ${record.message}${detail}\n`)
    },
  })
}

export async function openServices(ctx: CommandContext): Promise<MinecraftServices> {
  const where = await locations(ctx.deps)
  return ctx.deps.createServices({ dataDir: where.dataDir, env: where.env, logger: cliLogger(ctx.io) })
}

/** A schema of packages/contracts: the output is checked against it before it is printed. */
export interface OutputSchema<T> {
  parse(value: unknown): T
}

export function printJson<T>(io: CliIo, schema: OutputSchema<T>, value: T): void {
  io.stdout(`${JSON.stringify(schema.parse(value), null, 2)}\n`)
}

/** The message of an error and of its causes, without stack. */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error)
  const parts = [error.message]
  let cause: unknown = error.cause
  for (let depth = 0; cause instanceof Error && depth < 3; depth++) {
    if (!parts.some((part) => part.includes(cause instanceof Error ? cause.message : ''))) parts.push(cause.message)
    cause = cause.cause
  }
  return parts.join(': ')
}

const BYTE_UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB'] as const

export function formatBytes(bytes: number): string {
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < BYTE_UNITS.length - 1) {
    value /= 1024
    unit++
  }
  return unit === 0 ? `${bytes} B` : `${value.toFixed(1)} ${BYTE_UNITS[unit]}`
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`
  const minutes = Math.floor(ms / 60_000)
  return `${minutes} min ${Math.round((ms % 60_000) / 1000)} s`
}

/** Columns separated by two spaces, each as wide as its widest cell. */
export function table(headers: readonly string[], rows: readonly (readonly string[])[]): string {
  const widths = headers.map((header, column) =>
    Math.max(header.length, ...rows.map((row) => (row[column] ?? '').length)),
  )
  const line = (cells: readonly string[]) =>
    cells
      .map((cell, column) => cell.padEnd(widths[column] ?? 0))
      .join('  ')
      .trimEnd()
  return `${[line(headers), ...rows.map(line)].join('\n')}\n`
}

/** Key and value lines, keys aligned. */
export function fields(entries: readonly (readonly [string, string])[], indent = '  '): string {
  const width = Math.max(...entries.map(([key]) => key.length))
  return entries.map(([key, value]) => `${indent}${key.padEnd(width)}  ${value}\n`).join('')
}

/** Download progress on stderr: on each new phase, at the end of a phase, and at most once a second. */
export function progressPrinter(io: CliIo, now: () => Date, intervalMs = 1000): (progress: DownloadProgress) => void {
  let phase = ''
  let lastAt = 0
  let phaseDone = false
  return (progress) => {
    const at = now().getTime()
    const finished = progress.doneFiles >= progress.totalFiles
    if (progress.phase === phase) {
      if (phaseDone) return
      if (!finished && at - lastAt < intervalMs) return
    }
    phase = progress.phase
    lastAt = at
    phaseDone = finished
    const total = progress.totalBytes === null ? '' : ` of ${formatBytes(progress.totalBytes)}`
    io.stderr(
      `  ${progress.phase}: ${progress.doneFiles}/${progress.totalFiles} files, ${formatBytes(progress.doneBytes)}${total}\n`,
    )
  }
}

/** `20261127-221500` (UTC): sortable, usable in a file name. */
export function timeStamp(date: Date): string {
  return date
    .toISOString()
    .replace(/\.\d+Z$/, '')
    .replace(/[-:]/g, '')
    .replace('T', '-')
}

/** `<prefix>-20261127-221500-ab12`: sortable, and unique enough for one machine. */
export function sessionIdAt(prefix: string, date: Date, random: string): string {
  return `${prefix}-${timeStamp(date)}-${random}`
}

/** Calls `work` on every item, at most `limit` at a time; results in the order of the items. */
export async function mapPool<T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const worker = async () => {
    for (let index = next++; index < items.length; index = next++) results[index] = await work(items[index] as T, index)
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}
