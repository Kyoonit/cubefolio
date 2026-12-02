// Structured logging: every record is a flat object, written as one JSON line by the file and
// console sinks. Errors are turned into plain data so that a record can always be serialized.

export const LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const
export type LogLevel = (typeof LOG_LEVELS)[number]

export interface LogRecord {
  readonly time: string
  readonly level: LogLevel
  readonly scope: string
  readonly message: string
  readonly [field: string]: unknown
}

export type LogSink = (record: LogRecord) => void
export type LogFields = Readonly<Record<string, unknown>>

export interface Logger {
  readonly scope: string
  debug(message: string, fields?: LogFields): void
  info(message: string, fields?: LogFields): void
  warn(message: string, fields?: LogFields): void
  error(message: string, fields?: LogFields): void
  /** A logger whose scope is `<scope>.<name>`, with extra fields on every record. */
  child(name: string, fields?: LogFields): Logger
}

export interface LoggerOptions {
  readonly scope: string
  readonly sink: LogSink
  /** Records below this level are dropped. Default: info. */
  readonly level?: LogLevel
  readonly fields?: LogFields
  readonly now?: () => Date
}

function plain(value: unknown, depth = 0): unknown {
  if (value instanceof Error) {
    const out: Record<string, unknown> = { name: value.name, message: value.message }
    if ('code' in value && value.code !== undefined) out['code'] = value.code
    if (value.stack !== undefined) out['stack'] = value.stack
    if (value.cause !== undefined && depth < 5) out['cause'] = plain(value.cause, depth + 1)
    return out
  }
  return value
}

export function createLogger(options: LoggerOptions): Logger {
  const threshold = LOG_LEVELS.indexOf(options.level ?? 'info')
  const now = options.now ?? (() => new Date())
  const base = options.fields ?? {}

  const log = (level: LogLevel, message: string, fields: LogFields = {}) => {
    if (LOG_LEVELS.indexOf(level) < threshold) return
    const record: Record<string, unknown> = { time: now().toISOString(), level, scope: options.scope, message }
    for (const [key, value] of Object.entries({ ...base, ...fields })) {
      if (!Object.hasOwn(record, key)) record[key] = plain(value)
    }
    options.sink(record as LogRecord)
  }

  return {
    scope: options.scope,
    debug: (message, fields) => log('debug', message, fields),
    info: (message, fields) => log('info', message, fields),
    warn: (message, fields) => log('warn', message, fields),
    error: (message, fields) => log('error', message, fields),
    child: (name, fields) =>
      createLogger({ ...options, scope: `${options.scope}.${name}`, fields: { ...base, ...fields } }),
  }
}

/** Writes each record as one JSON line through `write` (a stream, a file appender…). */
export function jsonLineSink(write: (line: string) => void): LogSink {
  return (record) => write(`${JSON.stringify(record)}\n`)
}

/** Keeps the records in memory (tests, diagnostics). */
export function memorySink(): LogSink & { readonly records: LogRecord[] } {
  const records: LogRecord[] = []
  return Object.assign((record: LogRecord) => void records.push(record), { records })
}
