// Updates of the application (wave 10, section 6.5): the state the main process keeps and sends to
// the window. The main process owns the updater (apps/desktop/src/main/updater/); the window only
// shows this state and asks for a check, a download or an installation.
import { z } from 'zod'
import { ReleaseVersionSchema, UPDATE_CHANNELS } from '../release.ts'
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
  /**
   * Wave U2: the server asked to wait (HTTP 429, or 403 with `Retry-After` or an exhausted rate
   * limit). Nothing is asked of it before `nextRetryAt`, a manual check included.
   */
  'rate-limited',
  /**
   * Wave U2: the download received no byte for 60 s, again after its automatic resumptions; another
   * attempt is planned (`nextRetryAt`).
   */
  'stalled',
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

// ---- Release notes (wave U2): a safe subset of Markdown, parsed by the main process.
// The window draws these blocks with React elements and never receives markup or an address it
// could open: a link is a number that the main process maps back to the address it read
// (`appUpdate.open` with `note-link`).

/** Bounds of the parsed notes; the main process cuts what goes beyond and says so (`truncated`). */
export const RELEASE_NOTES_LIMITS = {
  /** Versions listed between the installed one and the offered one. */
  entries: 40,
  /** Blocks per version. */
  blocks: 300,
  /** Pieces of text per paragraph, heading or list item. */
  inlines: 200,
  /** Characters of one piece of text or one code block. */
  text: 4000,
  /** Links per version. */
  links: 200,
} as const

const noteText = z.string().max(RELEASE_NOTES_LIMITS.text)

/** One piece of text: plain, inline code, bold, italic, or a link (its text, its host, its number). */
export const ReleaseNoteInlineSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), text: noteText }),
  z.object({ kind: z.literal('code'), text: noteText }),
  z.object({ kind: z.literal('strong'), text: noteText }),
  z.object({ kind: z.literal('emphasis'), text: noteText }),
  z.object({
    kind: z.literal('link'),
    text: noteText,
    /** Index into the links of this version, kept by the main process. */
    link: z
      .number()
      .int()
      .min(0)
      .max(RELEASE_NOTES_LIMITS.links - 1),
    /** The host the link leads to, shown beside it (`github.com`). Only https links are kept. */
    host: z.string().min(1).max(253),
  }),
])
export type ReleaseNoteInline = z.infer<typeof ReleaseNoteInlineSchema>

const inlines = z.array(ReleaseNoteInlineSchema).max(RELEASE_NOTES_LIMITS.inlines)

export const ReleaseNoteBlockSchema = z.discriminatedUnion('kind', [
  /** `#` to `###` (deeper headings are level 3). */
  z.object({ kind: z.literal('heading'), level: z.union([z.literal(1), z.literal(2), z.literal(3)]), inlines }),
  z.object({ kind: z.literal('paragraph'), inlines }),
  /** One level: nested items are flattened into the list. */
  z.object({
    kind: z.literal('list'),
    ordered: z.boolean(),
    items: z.array(inlines).max(RELEASE_NOTES_LIMITS.blocks),
  }),
  /** A fenced code block, as plain text. */
  z.object({ kind: z.literal('code'), text: noteText }),
])
export type ReleaseNoteBlock = z.infer<typeof ReleaseNoteBlockSchema>

/** The notes of one version. */
export const ReleaseNoteEntrySchema = z.object({
  version,
  blocks: z.array(ReleaseNoteBlockSchema).max(RELEASE_NOTES_LIMITS.blocks),
})
export type ReleaseNoteEntry = z.infer<typeof ReleaseNoteEntrySchema>

export const ReleaseNotesSchema = z.object({
  /** Every version newer than the installed one up to the offered one, newest first. */
  entries: z.array(ReleaseNoteEntrySchema).max(RELEASE_NOTES_LIMITS.entries),
  /**
   * The entries reach back to the installed version. False when the feed gave only the latest
   * notes, or older versions were cut: the window then points to the release page.
   */
  complete: z.boolean(),
  /** Something was cut to fit RELEASE_NOTES_LIMITS. */
  truncated: z.boolean(),
})
export type ReleaseNotes = z.infer<typeof ReleaseNotesSchema>

/** Where the offered version was found: the release repository, or the optional mirror (T-3). */
export const UPDATE_SOURCES = ['primary', 'mirror'] as const
export type UpdateSource = (typeof UPDATE_SOURCES)[number]

/** How the failed installation had been started. */
export const UPDATE_INSTALL_WHEN = ['now', 'on-quit'] as const

/**
 * Wave U2: an installation was started (a marker written just before the installer ran), and at
 * the next start the installed version had not changed. Kept until the user dismisses it or a new
 * installation starts; user data is never touched.
 */
export const UpdateInstallFailureSchema = z.object({
  /** The version that was being installed. */
  version,
  /** The version still installed (the one that runs). */
  installedVersion: version,
  startedAt: isoDate,
  via: z.enum(UPDATE_INSTALL_WHEN),
  /** The installer's own log exists (`appUpdate.open` with `installer-log` opens it). */
  installerLog: z.boolean(),
  /** What the installer wrote since `startedAt`, last lines first cut: empty when it wrote nothing. */
  installerLines: z.array(z.string().max(500)).max(40),
})
export type UpdateInstallFailure = z.infer<typeof UpdateInstallFailureSchema>

export const UpdateStateSchema = z.object({
  phase: z.enum(UPDATE_PHASES),
  installedVersion: version,
  channel: z.enum(UPDATE_CHANNELS),
  unavailableReason: z.enum(UPDATE_UNAVAILABLE_REASONS).nullable(),
  /** The newer version, once its signature is checked. Notes are parsed blocks, never HTML. */
  available: z
    .object({
      version,
      prerelease: z.boolean(),
      releaseDate: isoDate.nullable(),
      notes: ReleaseNotesSchema,
      source: z.enum(UPDATE_SOURCES),
    })
    .nullable(),
  /**
   * `resumes`: how many times the download was stopped by the watchdog (no byte for 60 s) and
   * started again from electron-updater's cache, in this download.
   */
  progress: z
    .object({ transferred: count, total: count, bytesPerSecond: count, resumes: z.number().int().min(0) })
    .nullable(),
  error: z.object({ code: z.enum(UPDATE_ERROR_CODES), message: z.string().max(2000) }).nullable(),
  lastCheckedAt: isoDate.nullable(),
  /**
   * When the next automatic attempt is planned after a network, stalled or rate-limited error; for
   * `rate-limited`, the time the server gave (`Retry-After`, or the rate limit's reset).
   */
  nextRetryAt: isoDate.nullable(),
  /** Wave U2: the last installation did not finish (see UpdateInstallFailureSchema); null otherwise. */
  installFailure: UpdateInstallFailureSchema.nullable(),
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

export const UpdateInstallResultSchema = z.object({
  state: UpdateStateSchema,
  /** Null when the installation starts (now) or is planned (on-quit); the reason otherwise. */
  refused: UpdateBusySchema.nullable(),
})
export type UpdateInstallResult = z.infer<typeof UpdateInstallResultSchema>

/**
 * Wave U2: what the window may ask the main process to open. It names a target, never an address:
 * the release page of a version (or the list of releases), a link of the release notes by its
 * number, or the installer's log file.
 */
export const UpdateOpenRequestSchema = z.discriminatedUnion('target', [
  /**
   * The release page of `version` on GitHub; the list of releases when null. A release version
   * only (D-108's pattern), so that the address built from it cannot leave the releases.
   */
  z.object({ target: z.literal('release-page'), version: ReleaseVersionSchema.nullable() }),
  /** Link `link` of the notes of `version`, among the notes of the version offered now. */
  z.object({
    target: z.literal('note-link'),
    version,
    link: z
      .number()
      .int()
      .min(0)
      .max(RELEASE_NOTES_LIMITS.links - 1),
  }),
  /** The installer's log (installer.log), opened with the system. */
  z.object({ target: z.literal('installer-log') }),
])
export type UpdateOpenRequest = z.infer<typeof UpdateOpenRequestSchema>
