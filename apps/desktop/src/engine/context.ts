// What every command of the engine shares (wave 07, section 6.3): the init message, the backend,
// the operations, the events, the clock, and the locations of the moment (MAS_* variables, then
// settings.json, as the command line resolves them: a folder changed by the CLI is seen at once).
import path from 'node:path'
import { GAME_MEMORY_MB, type Generator, type Settings } from '@mas/contracts'
import type { EngineInit, IPC_COMMANDS, IpcCommandName, IpcEventPayload, IpcResult } from '@mas/contracts/ipc'
import { readSettings, resolvePaths, type MasPaths, type PathContext, type Recycler } from '@mas/core'
import type { z } from 'zod'
import type { EngineBackend } from './backend.ts'
import type { OperationManager } from './operations.ts'

/** The events the engine emits; `engine.status` and `app.closeRequested` belong to the main process. */
export type EngineEventName = 'operation.updated' | 'library.changed' | 'library.recovered' | 'studio.updated'

/** The commands the engine answers (owner `engine` in the contract). */
export type EngineCommandName = {
  [C in IpcCommandName]: (typeof IPC_COMMANDS)[C]['owner'] extends 'engine' ? C : never
}[IpcCommandName]

/** A payload once validated by its request schema. */
export type CommandPayload<C extends IpcCommandName> = z.output<(typeof IPC_COMMANDS)[C]['request']>

export type CommandHandler<C extends EngineCommandName> = (
  ctx: EngineContext,
  payload: CommandPayload<C>,
) => Promise<IpcResult<C>>

export type CommandHandlers = { readonly [C in EngineCommandName]: CommandHandler<C> }

export interface Locations {
  readonly paths: MasPaths
  readonly settings: Settings
}

export interface EngineContext {
  readonly init: EngineInit
  readonly backend: EngineBackend
  readonly operations: OperationManager
  /** Written into the indexes and the reports: GENERATOR_NAME and the version of the application. */
  readonly generator: Generator
  readonly pathContext: PathContext
  now(): Date
  log(message: string, detail?: unknown): void
  /** Validated against the contract before it is sent; an invalid event is logged, never sent. */
  emit<E extends EngineEventName>(event: E, payload: IpcEventPayload<E>): void
  /** settings.json and the three folders, read again at each call. */
  locations(): Promise<Locations>
  /** The latest release last read from the version catalog; null until it was read. */
  latestRelease: string | null
  /** Where a replaced export goes (D-93); the Recycle Bin of Windows when absent. */
  readonly recycle?: Recycler
}

/** The folders of this run, from the MAS_* variables, settings.json and the defaults. */
export async function readLocations(context: PathContext): Promise<Locations> {
  const { settingsFile } = resolvePaths(context)
  const settings = await readSettings(settingsFile)
  return { paths: resolvePaths(context, settings), settings }
}

/** Where the engine's logs go: logs/ of the data folder (docs/ARCHITECTURE.md, section 4). */
export function logsFolder(dataDir: string): string {
  return path.join(dataDir, 'logs')
}

/** Memory of a game session: settings.json, otherwise the default. */
export function gameMemoryMb(settings: Settings): number {
  return settings.game?.memoryMb ?? GAME_MEMORY_MB.default
}
