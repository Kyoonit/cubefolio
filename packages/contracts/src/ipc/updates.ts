// Updates of the application (wave 10, section 6.5): the state the main process keeps and sends to
// the window. The main process owns the updater (apps/desktop/src/main/updater/); the window only
// shows this state and asks for a check, a download or an installation.
import { z } from 'zod'
import { UPDATE_CHANNELS } from '../release.ts'
import { OperationSnapshotSchema } from './operations.ts'

export const UPDATE_PHASES = [
  /** Updates cannot work in this build: see `unavailableReason`. */
  'unavailable',
  /** Nothing checked yet in this run. */
  'idle',
  'checking',
  'up-to-date',
  /** A newer version is published and its signature was checked. */
  'available',
  'downloading',
  /** Downloaded and its SHA-512 checked: ready to install. */
  'downloaded',
  /** The installer was started; the application is about to quit. */
  'installing',
  'error',
] as const
export type UpdatePhase = (typeof UPDATE_PHASES)[number]

export const UPDATE_UNAVAILABLE_REASONS = [
  /** npm run dev, or a build that is not installed (win-unpacked): nothing to update. */
  'development',
  /** No public key to check a signature with: every update would be refused. */
  'no-release-key',
] as const

export const UPDATE_ERROR_CODES = [
  /** The network or the server failed; another attempt is planned (`nextRetryAt`). */
  'network',
  /** The signature of the update file is missing, wrong, or made by an unknown key. */
  'signature',
  /** The downloaded installer does not match the SHA-512 of the update file; it was deleted. */
  'hash',
  /** The update file could not be read or does not describe this product and channel. */
  'feed',
  /** The installer could not be written or started (disk, antivirus). */
  'install',
  'unknown',
] as const
export type UpdateErrorCode = (typeof UPDATE_ERROR_CODES)[number]

const version = z.string().min(1).max(64)
const isoDate = z.iso.datetime({ offset: true })
const count = z.number().min(0)

export const UpdateStateSchema = z.object({
  phase: z.enum(UPDATE_PHASES),
  installedVersion: version,
  channel: z.enum(UPDATE_CHANNELS),
  unavailableReason: z.enum(UPDATE_UNAVAILABLE_REASONS).nullable(),
  /** The newer version, once its signature is checked. Notes are plain text, never HTML. */
  available: z
    .object({
      version,
      prerelease: z.boolean(),
      releaseDate: isoDate.nullable(),
      notes: z.string().max(20_000),
    })
    .nullable(),
  progress: z.object({ transferred: count, total: count, bytesPerSecond: count }).nullable(),
  error: z.object({ code: z.enum(UPDATE_ERROR_CODES), message: z.string().max(2000) }).nullable(),
  lastCheckedAt: isoDate.nullable(),
  /** When the next automatic attempt is planned after a network error. */
  nextRetryAt: isoDate.nullable(),
  /** The user chose to install when the application closes. */
  installOnQuit: z.boolean(),
  /**
   * The user asked to install while a long operation ran: refused, and proposed again once
   * nothing runs (D-13, wave 10 section 6.5).
   */
  waitingForOperations: z.boolean(),
  /**
   * The operations that delayed an installation are over: the window proposes it again, once,
   * until the user installs or a new check runs.
   */
  proposeInstall: z.boolean(),
})
export type UpdateState = z.infer<typeof UpdateStateSchema>

/** What keeps an installation from starting now. */
export const UpdateBusySchema = z.object({
  /** Operations of the engine running at the moment (generation, preview, integration, export…). */
  operations: z.array(OperationSnapshotSchema),
  /** A game client is open in the studio (wave 08). */
  studio: z.boolean(),
})
export type UpdateBusy = z.infer<typeof UpdateBusySchema>

export const UPDATE_INSTALL_WHEN = ['now', 'on-quit'] as const

export const UpdateInstallResultSchema = z.object({
  state: UpdateStateSchema,
  /** Null when the installation starts (now) or is planned (on-quit); the reason otherwise. */
  refused: UpdateBusySchema.nullable(),
})
export type UpdateInstallResult = z.infer<typeof UpdateInstallResultSchema>
