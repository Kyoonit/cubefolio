// Runs the engine inside the Electron utilityProcess the main process started (wave 07, section
// 6.3): the parent port of the process, logs on stderr (piped to the main process, which echoes them
// on its console and writes them to logs/main.log of the data folder: src/main/logFile.ts, D-109),
// and the exit once `stopped` is sent, or at once when the init message cannot be honoured.
import type { EngineInit } from '@mas/contracts/ipc'
import type { Recycler } from '@mas/core'
import type { EngineBackend } from './backend.ts'
import { createEngine, type Engine } from './engine.ts'
import { parentPortAdapter, processParentPort } from './port.ts'

/** Time left to the last message to leave the process before it exits. */
const EXIT_DELAY_MS = 50

function stderrLine(message: string, detail?: unknown): void {
  const text =
    detail === undefined
      ? ''
      : detail instanceof Error
        ? `: ${detail.stack ?? detail.message}`
        : `: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`
  process.stderr.write(`[engine] ${message}${text}\n`)
}

export function runEngineProcess(options: {
  readonly expectTestMode: boolean
  readonly backendFor: (init: EngineInit) => EngineBackend
  /** Where a replaced export goes (D-93); the Recycle Bin of Windows when absent. */
  readonly recycle?: Recycler
}): Engine | null {
  const parent = processParentPort()
  if (parent === null) {
    stderrLine('no parent port: the engine runs only as a utilityProcess of the application')
    process.exitCode = 1
    return null
  }
  return createEngine({
    port: parentPortAdapter(parent),
    expectTestMode: options.expectTestMode,
    backendFor: options.backendFor,
    ...(options.recycle === undefined ? {} : { recycle: options.recycle }),
    log: stderrLine,
    onFatal: (error) => {
      stderrLine(`${error.code}: ${error.message}`)
      process.exit(1)
    },
    onStopped: () => {
      setTimeout(() => process.exit(0), EXIT_DELAY_MS)
    },
  })
}
