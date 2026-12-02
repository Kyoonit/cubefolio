// Killing a process together with everything it started, and asking whether a process lives.
// No shell is ever involved: the only external command is the system taskkill.exe, run through execFile.
import { execFile, spawnSync } from 'node:child_process'
import path from 'node:path'
import { errorCode } from './atomicWrite.ts'

export class ProcessKillError extends Error {
  readonly pid: number

  constructor(pid: number, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'ProcessKillError'
    this.pid = pid
  }
}

function validPid(pid: number): boolean {
  return Number.isInteger(pid) && pid > 0
}

/** True while a process with this id exists (a process of another user counts as alive). */
export function isProcessAlive(pid: number): boolean {
  if (!validPid(pid)) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return errorCode(error) === 'EPERM'
  }
}

/** taskkill exit code when the process does not exist (already gone: not an error here). */
const TASKKILL_NOT_FOUND = 128

/** The system's taskkill.exe, never one found earlier in the PATH. */
function taskkillPath(): string {
  const systemRoot = process.env['SystemRoot'] ?? process.env['windir'] ?? 'C:\\Windows'
  return path.win32.join(systemRoot, 'System32', 'taskkill.exe')
}

function killUnix(pid: number): void {
  // The game is started detached, so it leads its own process group: -pid reaches all of it.
  try {
    process.kill(-pid, 'SIGKILL')
    return
  } catch (error) {
    if (errorCode(error) !== 'ESRCH') throw error
  }
  try {
    process.kill(pid, 'SIGKILL')
  } catch (error) {
    if (errorCode(error) !== 'ESRCH') throw error
  }
}

/**
 * Kills the process and all its descendants. Windows: `taskkill /PID <pid> /T /F`. Elsewhere: the
 * process group, which assumes the process was started `detached` (it then leads its group).
 * A process that is already gone is not an error.
 */
export function killProcessTree(pid: number): Promise<void> {
  if (!validPid(pid)) return Promise.reject(new ProcessKillError(pid, `invalid process id: ${pid}`))
  if (process.platform !== 'win32') {
    try {
      killUnix(pid)
      return Promise.resolve()
    } catch (error) {
      return Promise.reject(new ProcessKillError(pid, `could not kill process group ${pid}`, { cause: error }))
    }
  }
  return new Promise((resolve, reject) => {
    execFile(taskkillPath(), ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, (error) => {
      if (error === null) return resolve()
      const code = (error as { code?: unknown }).code
      if (code === TASKKILL_NOT_FOUND || !isProcessAlive(pid)) return resolve()
      reject(new ProcessKillError(pid, `taskkill failed for process ${pid}`, { cause: error }))
    })
  })
}

/** Synchronous variant for an `exit` handler, where nothing asynchronous can run. Never throws. */
export function killProcessTreeSync(pid: number): void {
  if (!validPid(pid)) return
  try {
    if (process.platform === 'win32') {
      spawnSync(taskkillPath(), ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 5000 })
    } else {
      killUnix(pid)
    }
  } catch {
    // Nothing more can be done while the engine is exiting.
  }
}
