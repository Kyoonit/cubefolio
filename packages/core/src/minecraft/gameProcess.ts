// The game process: spawned without a shell, its output appended to a log file, killed as a whole
// tree, and examined for crash evidence after an abnormal exit.
//
// Orphans: games still alive when the engine exits normally are killed (synchronous `exit`
// handler, plus SIGINT/SIGTERM). An abrupt death of the engine itself (power cut, kill -9, a
// crash) cannot run any handler of ours; that case is covered on the Java side, where the agent
// watches its connection to the engine and shuts the game down when it drops (wave 02, lot E).
import { spawn, type ChildProcess } from 'node:child_process'
import { createWriteStream, fstatSync, mkdirSync, type WriteStream } from 'node:fs'
import { open, readdir, readFile, stat } from 'node:fs/promises'
import { dirname } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { errorCode } from '../platform/atomicWrite.ts'
import { killProcessTree, killProcessTreeSync } from '../platform/processTree.ts'
import { safeJoin } from '../platform/safePath.ts'
import { FABRIC_LOG_TAIL_BYTES, fabricFailureMessage, readFabricLog, readLogTail } from './fabricLog.ts'
import { mayHoldNeoForgeRefusal, neoforgeFailureMessage, readNeoForgeLog } from './neoforgeLog.ts'
import type { CrashEvidence, GameExit, GameProcess, GameStart } from './types.ts'

export class GameStartError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'GameStartError'
  }
}

export class GameKillError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'GameKillError'
  }
}

export interface StartGameOptions {
  /** Waits this long for stdout/stderr to drain after the exit. Default: 1000 ms. */
  readonly drainMs?: number
  /** kill() fails if the process is still there after this delay. Default: 10000 ms. */
  readonly killTimeoutMs?: number
  /** Crash reports older than the start by more than this are ignored. Default: 1000 ms. */
  readonly clockSlackMs?: number
  /**
   * Wave U6C (D-233): `neoforge` watches the launch for FancyModLoader's refusal (watchNeoForge) and reads
   * its log first after an exit. Absent: Fabric's reading as before.
   */
  readonly loader?: 'neoforge' | undefined
  /** Variables added to the game's environment (the engine's own otherwise). */
  readonly env?: Readonly<Record<string, string>> | undefined
  /** How often the NeoForge watch reads the logs. Default: 500 ms. */
  readonly watchIntervalMs?: number
  /** How long the watch lets FML finish writing its refusal before it stops the game. Default: 1000 ms. */
  readonly watchGraceMs?: number
}

// ---------------------------------------------------------------------------------------------
// Games alive, killed when the engine exits

const alive = new Set<number>()
const SIGNAL_EXIT_CODES = { SIGINT: 130, SIGTERM: 143 } as const
const signalHandlers = new Map<NodeJS.Signals, () => void>()
let exitHandler: (() => void) | undefined

function killAllSync(): void {
  for (const pid of alive) killProcessTreeSync(pid)
  alive.clear()
}

function installHooks(): void {
  if (exitHandler !== undefined) return
  exitHandler = killAllSync
  process.on('exit', exitHandler)
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    const handler = () => {
      killAllSync()
      // Our listener replaced the default behaviour (exit). Give it back unless another one exists.
      process.removeListener(signal, handler)
      if (process.listenerCount(signal) === 0) process.exit(SIGNAL_EXIT_CODES[signal])
    }
    signalHandlers.set(signal, handler)
    process.on(signal, handler)
  }
}

function uninstallHooks(): void {
  if (exitHandler === undefined) return
  process.removeListener('exit', exitHandler)
  exitHandler = undefined
  for (const [signal, handler] of signalHandlers) process.removeListener(signal, handler)
  signalHandlers.clear()
}

function track(pid: number): void {
  alive.add(pid)
  installHooks()
}

function untrack(pid: number): void {
  alive.delete(pid)
  if (alive.size === 0) uninstallHooks()
}

// ---------------------------------------------------------------------------------------------
// Crash evidence

async function newestSince(dir: string, accept: (name: string) => boolean, sinceMs: number): Promise<string | null> {
  let names: string[]
  try {
    names = await readdir(dir)
  } catch (error) {
    if (errorCode(error) === 'ENOENT' || errorCode(error) === 'ENOTDIR') return null
    throw error
  }
  let best: { path: string; mtimeMs: number } | null = null
  for (const name of names.filter(accept)) {
    const path = safeJoin(dir, name)
    try {
      const info = await stat(path)
      if (info.isFile() && info.mtimeMs >= sinceMs && (best === null || info.mtimeMs > best.mtimeMs)) {
        best = { path, mtimeMs: info.mtimeMs }
      }
    } catch (error) {
      if (errorCode(error) !== 'ENOENT') throw error
    }
  }
  return best?.path ?? null
}

async function readHead(path: string): Promise<string[]> {
  const text = await readFile(path, 'utf8')
  return text.split(/\r?\n/).slice(0, 200)
}

/** Description line of a Minecraft crash report. */
function crashReportSummary(lines: readonly string[], file: string): string {
  const line = lines.find((l) => l.startsWith('Description:'))
  return line !== undefined ? line.slice('Description:'.length).trim() : `crash report ${basename(file)}`
}

/** First error line of an hs_err file: the first "# ..." line after the generic header. */
function jvmCrashSummary(lines: readonly string[], file: string): string {
  for (const line of lines) {
    if (!line.startsWith('#')) continue
    const text = line.replace(/^#+\s*/, '').trim()
    if (text === '' || text.includes('fatal error has been detected')) continue
    return text
  }
  return `JVM crash file ${basename(file)}`
}

function basename(path: string): string {
  return path.split(/[\\/]/).pop() ?? path
}

/**
 * Fabric Loader refuses a launch (mods it cannot resolve, a mixin it cannot apply) without a crash
 * report: FabricLauncherBase.handleFormattedException logs the error through the game's log4j (the
 * instance's logs/latest.log) and exits with code 1 (wave U6B, D-227). The log counts when it was
 * written during this launch; only its end is read (FABRIC_LOG_TAIL_BYTES).
 */
async function fabricFailure(gameDir: string, sinceMs: number): Promise<CrashEvidence | null> {
  const file = safeJoin(gameDir, 'logs', 'latest.log')
  try {
    const info = await stat(file)
    if (!info.isFile() || info.mtimeMs < sinceMs) return null
    const summary = fabricFailureMessage(readFabricLog(await readLogTail(file)))
    return summary === null ? null : { kind: 'fabric-loader', file, summary }
  } catch (error) {
    if (errorCode(error) === 'ENOENT' || errorCode(error) === 'ENOTDIR') return null
    throw error
  }
}

/** FancyModLoader's refusal read from a log text, as crash evidence naming `file`; null without one. */
function neoforgeEvidence(text: string, file: string): CrashEvidence | null {
  const summary = neoforgeFailureMessage(readNeoForgeLog(text))
  return summary === null ? null : { kind: 'neoforge-loader', file, summary }
}

/** Where a NeoForge launch writes: the instance's logs/latest.log and the game's output from its start. */
interface NeoForgeLogs {
  readonly gameDir: string
  readonly sinceMs: number
  readonly outputFile: string
  /** Size of the output file when this launch opened it: what came before is another launch's. */
  readonly outputStart: number
}

/**
 * FancyModLoader's refusal after the game ended on its own (wave U6C, D-233): logs/latest.log when this
 * launch wrote it, then the game's output (FML 12 under CI prints its error on stderr only). Only the ends
 * of the files are read (FABRIC_LOG_TAIL_BYTES).
 */
async function neoforgeFailure(logs: NeoForgeLogs): Promise<CrashEvidence | null> {
  const latest = safeJoin(logs.gameDir, 'logs', 'latest.log')
  const info = await stat(latest).catch(() => null)
  if (info?.isFile() === true && info.mtimeMs >= logs.sinceMs) {
    const evidence = neoforgeEvidence(await readLogTail(latest), latest)
    if (evidence !== null) return evidence
  }
  const output = await stat(logs.outputFile).catch(() => null)
  if (output?.isFile() !== true || output.size <= logs.outputStart) return null
  const tail = await readLogTail(logs.outputFile, Math.min(FABRIC_LOG_TAIL_BYTES, output.size - logs.outputStart))
  return neoforgeEvidence(tail, logs.outputFile)
}

/**
 * `endedOnItsOwn`: false after a stop by the engine (a cancellation, a timeout). Fabric Loader's
 * refusal is then not read from the log (U6B review P3): the stop is the cause, whatever an error
 * line written before it says. The same holds for FancyModLoader (`neoforge`), whose refusal is read
 * first: 26.x saves a crash report of its own before it reports the issues (ClientModLoader.finish), and
 * FML's sentence says more than "stage".
 */
async function findCrash(
  gameDir: string,
  pid: number,
  sinceMs: number,
  endedOnItsOwn: boolean,
  neoforge?: NeoForgeLogs,
): Promise<CrashEvidence | null> {
  if (neoforge !== undefined && endedOnItsOwn) {
    const refusal = await neoforgeFailure(neoforge)
    if (refusal !== null) return refusal
  }
  const report = await newestSince(safeJoin(gameDir, 'crash-reports'), (n) => n.toLowerCase().endsWith('.txt'), sinceMs)
  if (report !== null)
    return { kind: 'crash-report', file: report, summary: crashReportSummary(await readHead(report), report) }
  const hsErr = await newestSince(gameDir, (n) => n === `hs_err_pid${pid}.log`, sinceMs)
  if (hsErr !== null) return { kind: 'jvm-crash', file: hsErr, summary: jvmCrashSummary(await readHead(hsErr), hsErr) }
  if (neoforge !== undefined) return null
  return endedOnItsOwn ? fabricFailure(gameDir, sinceMs) : null
}

// ---------------------------------------------------------------------------------------------
// The watch of a NeoForge launch

/** The most of one log the watch keeps: mod loading is over long before (the watch then stops reading it). */
const WATCH_MAX_CHARS = 4 * 1024 * 1024
/** The most the watch reads of one file at a tick. */
const WATCH_READ_BYTES = 1024 * 1024
/** A refusal line may straddle two reads: the end of the text read before is tested again with the new. */
const MARKER_OVERLAP = 128

/** A log read as it grows. */
interface GrowingLog {
  readonly path: string
  /** Its content counts once modified at or after this time (null: always, it is this launch's own). */
  readonly sinceMs: number | null
  offset: number
  text: string
  decoder: StringDecoder
  full: boolean
}

/** Reads what was added to a log since the last call; '' when nothing was. A shorter file starts again. */
async function readGrowth(log: GrowingLog): Promise<string> {
  if (log.full) return ''
  const info = await stat(log.path).catch(() => null)
  if (info?.isFile() !== true || (log.sinceMs !== null && info.mtimeMs < log.sinceMs)) return ''
  if (info.size < log.offset) {
    // log4j rolled latest.log over (its TimeBasedTriggeringPolicy): a new file.
    log.offset = 0
    log.text = ''
    log.decoder = new StringDecoder('utf8')
  }
  if (info.size === log.offset) return ''
  const handle = await open(log.path, 'r')
  try {
    const buffer = Buffer.alloc(Math.min(WATCH_READ_BYTES, info.size - log.offset))
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, log.offset)
    log.offset += bytesRead
    const added = log.decoder.write(buffer.subarray(0, bytesRead))
    log.text += added
    if (log.text.length > WATCH_MAX_CHARS) log.full = true
    return added
  } finally {
    await handle.close()
  }
}

function growingLog(path: string, sinceMs: number | null, offset: number): GrowingLog {
  return { path, sinceMs, offset, text: '', decoder: new StringDecoder('utf8'), full: false }
}

/**
 * Watches a NeoForge launch for FancyModLoader's refusal (wave U6C, D-233). FML never ends such a launch by
 * itself: up to 21.8 the game shows NeoForge's LoadingErrorScreen and waits for a click, 21.10 and 21.11
 * do the same for errors found once Minecraft runs, FML 10 and 11 open a window (the early display's
 * ErrorDisplay or a Swing JOptionPane) that waits until closed; only FML 12 under CI prints the error and
 * exits. So the logs are read as they grow; once a line FML writes only when it refuses appears
 * (neoforgeLog.ts), FML is given `graceMs` to write the rest, then `onRefused` gets its sentence.
 */
function watchNeoForge(
  logs: readonly GrowingLog[],
  intervalMs: number,
  graceMs: number,
  onRefused: (evidence: CrashEvidence) => void,
): () => void {
  let seenAt: number | null = null
  let busy = false
  let stopped = false
  const evidence = () => {
    for (const log of logs) {
      const found = neoforgeEvidence(log.text, log.path)
      if (found !== null) return found
    }
    return null
  }
  const tick = async () => {
    let marked = false
    for (const log of logs) {
      const before = log.text.slice(-MARKER_OVERLAP)
      const added = await readGrowth(log)
      if (added !== '' && mayHoldNeoForgeRefusal(before + added)) marked = true
    }
    if (seenAt === null) {
      if (!marked || evidence() === null) return
      seenAt = Date.now()
    }
    if (Date.now() - seenAt < graceMs) return
    const found = evidence()
    if (found !== null && !stopped) {
      stop()
      onRefused(found)
    }
  }
  const timer = setInterval(() => {
    if (busy || stopped) return
    busy = true
    // An unreadable log only leaves the launch to the session's own limits.
    void tick()
      .catch(() => undefined)
      .finally(() => {
        busy = false
      })
  }, intervalMs)
  timer.unref()
  const stop = () => {
    stopped = true
    clearInterval(timer)
  }
  return stop
}

function exitSummary(code: number | null, signal: string | null, forced: boolean): string {
  if (forced) return 'the game was stopped by the engine (process tree killed)'
  if (signal !== null) return `the game was terminated by signal ${signal}`
  return `the game exited with code ${code}`
}

// ---------------------------------------------------------------------------------------------

function waitFor(child: ChildProcess, event: 'spawn'): Promise<void> {
  return new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once(event, () => {
      child.removeListener('error', reject)
      resolve()
    })
  })
}

/**
 * Starts the game. Rejects with GameStartError when the process cannot be created (missing
 * executable, unwritable log). From then on `exited` always resolves.
 */
export async function startGame(start: GameStart, options: StartGameOptions = {}): Promise<GameProcess> {
  const drainMs = options.drainMs ?? 1000
  const killTimeoutMs = options.killTimeoutMs ?? 10_000
  const slackMs = options.clockSlackMs ?? 1000

  let log: WriteStream | undefined
  /** What the output file held before this launch (it is appended to). */
  let outputStart = 0
  try {
    mkdirSync(dirname(start.logFile), { recursive: true })
    const opening = createWriteStream(start.logFile, { flags: 'a' })
    log = opening
    // The file is opened asynchronously: wait for it, so an unwritable log refuses the start
    // before any game process exists. Windows opens a folder in append mode and fails only on the
    // first write: the opened handle must be a regular file.
    await new Promise<void>((resolve, reject) => {
      opening.once('error', reject)
      opening.once('open', (fd: number) => {
        opening.removeListener('error', reject)
        const info = fstatSync(fd)
        outputStart = info.size
        if (info.isFile()) resolve()
        else reject(new Error(`${start.logFile} is not a regular file`))
      })
    })
  } catch (error) {
    log?.destroy()
    throw new GameStartError(`cannot open the game log ${start.logFile}`, { cause: error })
  }
  // A write error later on (disk full) stops the copy of the game output; it must not take the
  // engine down. The game itself keeps running and its exit is still reported.
  const output = log
  output.on('error', () => {
    child.stdout?.unpipe(output)
    child.stderr?.unpipe(output)
  })

  const startedAt = Date.now()
  const child = spawn(start.launch.command, [...start.launch.args], {
    cwd: start.launch.cwd,
    shell: false,
    detached: process.platform !== 'win32', // own process group, so the whole tree can be killed
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    // Wave U6C: only a launch that asks for variables gets an environment of its own.
    ...(options.env === undefined ? {} : { env: { ...process.env, ...options.env } }),
  })
  child.stdout?.pipe(log, { end: false })
  child.stderr?.pipe(log, { end: false })

  try {
    await waitFor(child, 'spawn')
  } catch (error) {
    log.end()
    throw new GameStartError(`cannot start the game (${start.launch.command}): ${(error as Error).message}`, {
      cause: error,
    })
  }
  const pid = child.pid
  if (pid === undefined) {
    log.end()
    throw new GameStartError(`cannot start the game (${start.launch.command}): no process id`)
  }
  track(pid)

  let running = true
  let forced = false
  /** FancyModLoader's refusal, seen by the watch before it stopped the game. */
  let refusal: CrashEvidence | null = null
  const neoforge: NeoForgeLogs | undefined =
    options.loader === 'neoforge'
      ? { gameDir: start.gameDir, sinceMs: startedAt, outputFile: start.logFile, outputStart }
      : undefined
  const stopWatch =
    neoforge === undefined
      ? () => undefined
      : watchNeoForge(
          [
            growingLog(safeJoin(start.gameDir, 'logs', 'latest.log'), startedAt, 0),
            growingLog(start.logFile, null, outputStart),
          ],
          options.watchIntervalMs ?? 500,
          options.watchGraceMs ?? 1000,
          (evidence) => {
            if (!running) return
            // The engine stops the game, but because FML refused: the evidence is FML's, read before
            // the stop (a stop for any other reason is never read as a refusal, U6B review P3).
            refusal = evidence
            forced = true
            void killProcessTree(pid).catch(() => undefined)
          },
        )
  const exited = new Promise<GameExit>((resolve) => {
    child.once('exit', (code, signal) => {
      running = false
      untrack(pid)
      stopWatch()
      const finish = async () => {
        // Let the last output reach the log; a grandchild holding the pipes must not block us.
        await Promise.race([
          new Promise<void>((done) => child.once('close', () => done())),
          new Promise<void>((done) => setTimeout(done, drainMs).unref()),
        ])
        child.stdout?.destroy()
        child.stderr?.destroy()
        await new Promise<void>((done) => log.end(done))

        const wasForced = forced
        const abnormal = wasForced || code !== 0
        let crash: CrashEvidence | null = null
        if (refusal !== null) crash = refusal
        else if (abnormal) {
          try {
            crash = await findCrash(start.gameDir, pid, startedAt - slackMs, !wasForced, neoforge)
          } catch {
            crash = null // unreadable evidence must not hide the exit itself
          }
          crash ??= { kind: 'exit-code', file: null, summary: exitSummary(code, signal, wasForced) }
        }
        resolve({ code, signal, forced: wasForced, crash, durationMs: Date.now() - startedAt })
      }
      void finish()
    })
  })

  return {
    pid,
    exited,
    isRunning: () => running,
    async kill(): Promise<GameExit> {
      if (running) {
        forced = true
        await killProcessTree(pid)
      }
      const timeout = new Promise<never>((_, reject) => {
        setTimeout(
          () => reject(new GameKillError(`process ${pid} is still running ${killTimeoutMs} ms after the kill`)),
          killTimeoutMs,
        ).unref()
      })
      return Promise.race([exited, timeout])
    },
  }
}
