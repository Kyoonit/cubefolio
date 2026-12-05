// The game process: spawned without a shell, its output appended to a log file, killed as a whole
// tree, and examined for crash evidence after an abnormal exit.
//
// Orphans: games still alive when the engine exits normally are killed (synchronous `exit`
// handler, plus SIGINT/SIGTERM). An abrupt death of the engine itself (power cut, kill -9, a
// crash) cannot run any handler of ours; that case is covered on the Java side, where the agent
// watches its connection to the engine and shuts the game down when it drops (wave 02, lot E).
import { spawn, type ChildProcess } from 'node:child_process'
import { createWriteStream, fstatSync, mkdirSync, type WriteStream } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { dirname } from 'node:path'
import { errorCode } from '../platform/atomicWrite.ts'
import { killProcessTree, killProcessTreeSync } from '../platform/processTree.ts'
import { safeJoin } from '../platform/safePath.ts'
import { fabricFailureMessage, readFabricLog, readLogTail } from './fabricLog.ts'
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

/**
 * `endedOnItsOwn`: false after a stop by the engine (a cancellation, a timeout). Fabric Loader's
 * refusal is then not read from the log (U6B review P3): the stop is the cause, whatever an error
 * line written before it says.
 */
async function findCrash(
  gameDir: string,
  pid: number,
  sinceMs: number,
  endedOnItsOwn: boolean,
): Promise<CrashEvidence | null> {
  const report = await newestSince(safeJoin(gameDir, 'crash-reports'), (n) => n.toLowerCase().endsWith('.txt'), sinceMs)
  if (report !== null)
    return { kind: 'crash-report', file: report, summary: crashReportSummary(await readHead(report), report) }
  const hsErr = await newestSince(gameDir, (n) => n === `hs_err_pid${pid}.log`, sinceMs)
  if (hsErr !== null) return { kind: 'jvm-crash', file: hsErr, summary: jvmCrashSummary(await readHead(hsErr), hsErr) }
  return endedOnItsOwn ? fabricFailure(gameDir, sinceMs) : null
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
        if (fstatSync(fd).isFile()) resolve()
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
  const exited = new Promise<GameExit>((resolve) => {
    child.once('exit', (code, signal) => {
      running = false
      untrack(pid)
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
        if (abnormal) {
          try {
            crash = await findCrash(start.gameDir, pid, startedAt - slackMs, !wasForced)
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
