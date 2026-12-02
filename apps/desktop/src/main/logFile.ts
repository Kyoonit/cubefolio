// The log file of the main process (audit of wave 11, TEC-08, D-109). An installed Windows
// application has no console: what the main process and the engine write on stderr reaches no one.
// The main process therefore keeps its own warnings and the output of the engine process in
// logs/main.log of the data folder, the folder the settings screen opens. Writes are queued and
// appended in the background; a disk that refuses them loses lines, never the application. The
// file is bounded: past maxBytes it becomes main.1.log (one previous file kept) and a new one starts.
// Tokens are redacted before a line is written (I-7).
import * as fs from 'node:fs'
import * as fsp from 'node:fs/promises'
import path from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { inspect } from 'node:util'

/** The folder of the logs in the data folder; the engine's `logsFolder` (src/engine/context.ts) gives the same. */
export const LOGS_FOLDER = 'logs'
export const MAIN_LOG_FILE = 'main.log'
export const MAIN_LOG_PREVIOUS = 'main.1.log'
/** Size past which main.log is rotated. */
export const MAX_LOG_BYTES = 1024 * 1024
/** Text waiting for the disk past which new lines are dropped (and counted). */
const MAX_PENDING_BYTES = 256 * 1024
/** Characters kept of one line. */
const MAX_LINE_CHARS = 8 * 1024
const ORIGIN_WIDTH = 6

export type LogOrigin = 'main' | 'engine'

export function logsFolderOf(dataDir: string): string {
  return path.join(dataDir, LOGS_FOLDER)
}

/** The file operations of the log, replaceable in tests. */
export interface LogFs {
  mkdir(dir: string, options: { recursive: true }): Promise<unknown>
  appendFile(file: string, text: string): Promise<void>
  size(file: string): Promise<number>
  rotate(file: string, previous: string): Promise<void>
}

const nodeFs: LogFs = {
  mkdir: (dir, options) => fsp.mkdir(dir, options),
  appendFile: (file, text) => fsp.appendFile(file, text, 'utf8'),
  size: async (file) => (await fsp.stat(file)).size,
  rotate: async (file, previous) => {
    // rename does not replace an existing file on every Windows file system: remove it first.
    await fsp.rm(previous, { force: true })
    await fsp.rename(file, previous)
  },
}

export interface LogFileOptions {
  readonly dir: string
  readonly maxBytes?: number
  readonly maxPendingBytes?: number
  readonly now?: () => Date
  readonly fs?: Partial<LogFs>
}

export interface LogFile {
  readonly file: string
  /** Queues the lines of `text`; never throws, never waits for the disk. */
  write(origin: LogOrigin, text: string): void
  /** Resolves once everything queued so far was written (or given up). */
  flush(): Promise<void>
  /** Writes what is still queued or in flight at once (when the application quits); never throws. */
  flushSync(): void
}

export function createLogFile(options: LogFileOptions): LogFile {
  const io: LogFs = { ...nodeFs, ...options.fs }
  const dir = options.dir
  const file = path.join(dir, MAIN_LOG_FILE)
  const previous = path.join(dir, MAIN_LOG_PREVIOUS)
  const maxBytes = options.maxBytes ?? MAX_LOG_BYTES
  const maxPending = options.maxPendingBytes ?? MAX_PENDING_BYTES
  const now = options.now ?? (() => new Date())

  let pending: string[] = []
  let pendingBytes = 0
  let dropped = 0
  /** Size of main.log as this process knows it; null until read (and after a failure). */
  let size: number | null = null
  let draining: Promise<void> | null = null
  /** The text handed to the disk and not yet confirmed: flushSync writes it if the process quits first. */
  let inFlight = ''

  const entry = (time: string, origin: LogOrigin, line: string) => `${time} ${origin.padEnd(ORIGIN_WIDTH)} ${line}\n`

  function take(): string {
    let text = pending.join('')
    if (dropped > 0) {
      text += entry(now().toISOString(), 'main', `${dropped} log lines dropped: the disk did not keep up`)
    }
    pending = []
    pendingBytes = 0
    dropped = 0
    return text
  }

  async function append(text: string): Promise<void> {
    const bytes = Buffer.byteLength(text)
    if (size === null) size = await io.size(file).catch(() => 0)
    if (size > 0 && size + bytes > maxBytes) {
      await io.rotate(file, previous)
      size = 0
    }
    // flushSync already wrote this text (the application is quitting): writing it again would double it.
    if (inFlight !== text) return
    await io.appendFile(file, text)
    size += bytes
  }

  async function drain(): Promise<void> {
    while (pending.length > 0 || dropped > 0) {
      const text = take()
      inFlight = text
      try {
        await io.mkdir(dir, { recursive: true })
        await append(text)
      } catch {
        // The disk refused: those lines are lost, the size is read again next time.
        size = null
      }
      // Only what this round took: flushSync may already have written and cleared it.
      if (inFlight === text) inFlight = ''
    }
  }

  function schedule(): void {
    if (draining !== null) return
    draining = drain().finally(() => {
      draining = null
      if (pending.length > 0 || dropped > 0) schedule()
    })
  }

  return {
    file,
    write(origin, text) {
      try {
        const time = now().toISOString()
        for (const line of text.split(/\r?\n/)) {
          if (line.trim() === '') continue
          const kept = entry(time, origin, clip(redactSecrets(line)))
          const bytes = Buffer.byteLength(kept)
          if (pendingBytes + bytes > maxPending) {
            dropped += 1
            continue
          }
          pending.push(kept)
          pendingBytes += bytes
        }
        schedule()
      } catch {
        // A log line is never worth a failure of the application.
      }
    },
    async flush() {
      while (draining !== null) await draining
    },
    flushSync() {
      try {
        if (inFlight === '' && pending.length === 0 && dropped === 0) return
        // The text in flight comes first (order) and is written here: the asynchronous write may
        // not finish before the process quits. If it reached the disk just before this call, its
        // lines appear twice; a doubled line is better than a lost one.
        const text = inFlight + take()
        inFlight = ''
        fs.mkdirSync(dir, { recursive: true })
        if (size === null) size = fs.existsSync(file) ? fs.statSync(file).size : 0
        const bytes = Buffer.byteLength(text)
        if (size > 0 && size + bytes > maxBytes) {
          fs.rmSync(previous, { force: true })
          fs.renameSync(file, previous)
          size = 0
        }
        fs.appendFileSync(file, text, 'utf8')
        size += bytes
      } catch {
        size = null
      }
    },
  }
}

function clip(line: string): string {
  return line.length <= MAX_LINE_CHARS ? line : `${line.slice(0, MAX_LINE_CHARS)} [cut]`
}

const SECRET_KEY = String.raw`\w*(?:token|password|secret)`
const SECRET_PATTERNS: readonly (readonly [RegExp, string])[] = [
  // -Dmas.token=…, password=…, password = … (command lines, query strings, settings)
  [new RegExp(String.raw`\b([\w.]*(?:token|password|secret))(\s*=\s*)[^\s"'&,;]+`, 'gi'), '$1$2[redacted]'],
  // token%3D… (a URL-encoded query string)
  [new RegExp(String.raw`\b([\w.]*(?:token|password|secret))%3D[^\s"'&,;%]+`, 'gi'), '$1%3D[redacted]'],
  // --accessToken … (an option and its value)
  [new RegExp(String.raw`(--[\w.-]*(?:token|password|secret))(\s+)(?!-)\S+`, 'gi'), '$1$2[redacted]'],
  // "token":"…" (JSON), accessToken: '…' (util.inspect)
  [
    new RegExp(String.raw`(["']?)\b(${SECRET_KEY})\1(\s*:\s*)(["'])(?:(?!\4)[^\\]|\\.)*\4`, 'gi'),
    '$1$2$1$3$4[redacted]$4',
  ],
  // token: … (a key and an unquoted value, as YAML or a plain message gives it)
  [new RegExp(String.raw`\b(${SECRET_KEY})(\s*:\s*)(?!["'\[])[^\s,;}\]]+`, 'gi'), '$1$2[redacted]'],
  // Authorization: Bearer …, Basic …, Token … (an HTTP header, whatever its scheme)
  [/(\bAuthorization\s*:\s*[\w-]+\s+)[^\s"',;]+/gi, '$1[redacted]'],
  [/(\bBearer\s+)[\w.~+/=-]+/gi, '$1[redacted]'],
]

/**
 * Hides the values of tokens, passwords and secrets in a log line. The engine never logs the token
 * of an agent session (packages/core/src/session), but an error can carry a command line with
 * -Dmas.token: the log does not trust the code that writes to it.
 */
export function redactSecrets(line: string): string {
  let text = line
  for (const [pattern, replacement] of SECRET_PATTERNS) text = text.replace(pattern, replacement)
  return text
}

/** The detail of a log call as text: the stack of an error, a string as it is, anything else on one line. */
export function describeDetail(detail: unknown): string {
  try {
    if (detail instanceof Error) return detail.stack ?? detail.message
    if (typeof detail === 'string') return detail
    return inspect(detail, { depth: 4, breakLength: Infinity })
  } catch {
    return '(detail that cannot be shown)'
  }
}

/** Cuts a stream of text into lines; a multibyte character cut between chunks stays whole. */
export function lineSplitter(
  onLine: (line: string) => void,
  maxChars = MAX_LINE_CHARS,
): { push(chunk: Buffer | string): void; end(): void } {
  const decoder = new StringDecoder('utf8')
  let rest = ''
  return {
    push(chunk) {
      rest += typeof chunk === 'string' ? chunk : decoder.write(chunk)
      let index = rest.indexOf('\n')
      while (index >= 0) {
        onLine(rest.slice(0, index).replace(/\r$/, ''))
        rest = rest.slice(index + 1)
        index = rest.indexOf('\n')
      }
      if (rest.length > maxChars) {
        onLine(rest)
        rest = ''
      }
    },
    end() {
      rest += decoder.end()
      if (rest !== '') onLine(rest)
      rest = ''
    },
  }
}

/** The output streams of the engine process (`stdio: 'pipe'`). */
export interface EngineOutput {
  readonly stdout: NodeJS.ReadableStream | null
  readonly stderr: NodeJS.ReadableStream | null
}

export interface OutputEcho {
  stdout(chunk: Buffer): void
  stderr(chunk: Buffer): void
}

/**
 * Follows the output of the engine: each chunk goes on to the console of the main process, as with
 * `stdio: 'inherit'` (development, tests), and each line to the log file, without its `[engine]` prefix.
 */
export function pipeEngineOutput(child: EngineOutput, log: LogFile | null, echo: OutputEcho): void {
  const follow = (stream: NodeJS.ReadableStream | null, forward: (chunk: Buffer) => void) => {
    if (stream === null) return
    const lines = lineSplitter((line) => log?.write('engine', line.replace(/^\[engine\] /, '')))
    stream.on('data', (chunk: Buffer | string) => {
      const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
      try {
        forward(buffer)
      } catch {
        // No console to write to: the log file still has the line.
      }
      lines.push(buffer)
    })
    stream.on('end', () => lines.end())
    stream.on('error', () => lines.end())
  }
  follow(child.stdout, (chunk) => echo.stdout(chunk))
  follow(child.stderr, (chunk) => echo.stderr(chunk))
}
