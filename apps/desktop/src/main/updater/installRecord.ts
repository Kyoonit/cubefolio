// The installation marker and the installer's log (wave U2). Just before the installer of an
// update starts, the application writes <data>\updates\install-attempt.json; at the next start,
// an installed version that did not change means the installation did not finish, and the lines
// the installer wrote since then are shown. Only these two files are read or written here: the
// library, the settings and the collections are never touched. The disk is injected for the tests.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { InstallAttemptSchema, RELEASE_FORMATS, type InstallAttempt } from '@mas/contracts'

export const INSTALL_ATTEMPT_FILE = 'install-attempt.json'

export const INSTALLER_LOG_LIMITS = {
  /** Lines kept, the last ones. */
  lines: 40,
  /** Characters of one line. */
  chars: 500,
  /** Bytes read at most, from the end of the file (the installer restarts it beyond 256 KiB). */
  bytes: 1024 * 1024,
  /** Lines dated this long before the marker are kept too (clock and order of the writes). */
  lookBackMs: 2 * 60_000,
} as const

/** <data>\updates\install-attempt.json. */
export function installAttemptFile(dataDir: string): string {
  return path.join(dataDir, 'updates', INSTALL_ATTEMPT_FILE)
}

/**
 * %LOCALAPPDATA%\<executable name>\logs\installer.log: the NSIS installer writes it under
 * $LOCALAPPDATA\${PRODUCT_FILENAME}, and electron-builder names the executable
 * ${PRODUCT_FILENAME}.exe, so the executable's name finds it whatever the build's product name
 * (`Cubefolio` in production, another name in the trial builds).
 */
export function installerLogFile(
  env: Readonly<Record<string, string | undefined>>,
  homeDir: string,
  executableName: string,
): string {
  const local = env.LOCALAPPDATA
  const base =
    local !== undefined && local !== '' && path.isAbsolute(local) ? local : path.join(homeDir, 'AppData', 'Local')
  return path.join(base, executableName, 'logs', 'installer.log')
}

/** The disk operations of the record. */
export interface InstallRecordFs {
  readonly readFile: (file: string) => Promise<Uint8Array>
  /** Writes the file, its folder created first. */
  readonly writeFile: (file: string, text: string) => Promise<void>
  /** The same, synchronous (the `quit` event of Electron does not wait). */
  readonly writeFileSync: (file: string, text: string) => void
  /** Removes the file; nothing when it is absent. */
  readonly removeFile: (file: string) => Promise<void>
  /** The same, synchronous (the installer could not be started in the `quit` event). */
  readonly removeFileSync: (file: string) => void
  readonly isFile: (file: string) => Promise<boolean>
}

export const nodeInstallRecordFs: InstallRecordFs = {
  readFile: (file) => readFile(file),
  writeFile: async (file, text) => {
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, text, 'utf8')
  },
  writeFileSync: (file, text) => {
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, text, 'utf8')
  },
  removeFile: (file) => rm(file, { force: true }),
  removeFileSync: (file) => rmSync(file, { force: true }),
  isFile: async (file) => {
    try {
      return (await stat(file)).isFile()
    } catch {
      return false
    }
  },
}

export type MarkerRead =
  | { readonly kind: 'absent' }
  | { readonly kind: 'ok'; readonly attempt: InstallAttempt }
  | { readonly kind: 'unreadable'; readonly reason: string }

export interface InstallerLog {
  readonly exists: boolean
  readonly lines: string[]
}

/** What the update manager needs of the marker and the log. */
export interface InstallRecordStore {
  readonly installerLogFile: string
  read: () => Promise<MarkerRead>
  write: (attempt: InstallAttempt) => Promise<void>
  writeSync: (attempt: InstallAttempt) => void
  removeSync: () => void
  remove: () => Promise<void>
  /** The installer's lines dated from `since` (minus the look-back) on. */
  installerLog: (since: Date) => Promise<InstallerLog>
}

/** The marker of an installation starting now. */
export function installAttempt(from: string, to: string, startedAt: Date, via: InstallAttempt['via']): InstallAttempt {
  return {
    format: RELEASE_FORMATS.installAttempt.format,
    version: RELEASE_FORMATS.installAttempt.version,
    from,
    to,
    startedAt: startedAt.toISOString(),
    via,
  }
}

function isMissing(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ENOENT'
}

export function createInstallRecordStore(options: {
  readonly markerFile: string
  readonly installerLogFile: string
  readonly fs?: InstallRecordFs
}): InstallRecordStore {
  const fs = options.fs ?? nodeInstallRecordFs
  const { markerFile } = options
  const serialize = (attempt: InstallAttempt) => `${JSON.stringify(InstallAttemptSchema.parse(attempt), null, 2)}\n`
  return {
    installerLogFile: options.installerLogFile,
    async read() {
      let bytes: Uint8Array
      try {
        bytes = await fs.readFile(markerFile)
      } catch (error) {
        if (isMissing(error)) return { kind: 'absent' }
        return { kind: 'unreadable', reason: error instanceof Error ? error.message : String(error) }
      }
      if (bytes.length > 64 * 1024) return { kind: 'unreadable', reason: 'the marker is too large' }
      try {
        const parsed = InstallAttemptSchema.safeParse(JSON.parse(Buffer.from(bytes).toString('utf8')))
        if (!parsed.success) return { kind: 'unreadable', reason: 'the marker does not match its format' }
        return { kind: 'ok', attempt: parsed.data }
      } catch {
        return { kind: 'unreadable', reason: 'the marker is not JSON' }
      }
    },
    write: (attempt) => fs.writeFile(markerFile, serialize(attempt)),
    writeSync: (attempt) => fs.writeFileSync(markerFile, serialize(attempt)),
    remove: () => fs.removeFile(markerFile),
    removeSync: () => fs.removeFileSync(markerFile),
    async installerLog(since) {
      const file = options.installerLogFile
      if (!(await fs.isFile(file).catch(() => false))) return { exists: false, lines: [] }
      try {
        const text = decodeInstallerLog(await fs.readFile(file))
        return { exists: true, lines: installerLinesSince(text, since) }
      } catch {
        return { exists: true, lines: [] }
      }
    },
  }
}

/**
 * The text of the installer's log: UTF-16LE when it starts with the FF FE mark (NSIS
 * FileWriteUTF16LE), UTF-8 otherwise. A file larger than the limit is read from its end.
 */
export function decodeInstallerLog(bytes: Uint8Array): string {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    let body = buffer.subarray(2)
    if (body.length > INSTALLER_LOG_LIMITS.bytes) {
      const cut = body.length - INSTALLER_LOG_LIMITS.bytes
      body = body.subarray(cut + (cut % 2))
    }
    return body.toString('utf16le')
  }
  let body =
    buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf ? buffer.subarray(3) : buffer
  if (body.length > INSTALLER_LOG_LIMITS.bytes) body = body.subarray(body.length - INSTALLER_LOG_LIMITS.bytes)
  return body.toString('utf8')
}

const BYTE_ORDER_MARK = String.fromCharCode(0xfeff)
/** Control characters but the tab: removed from the installer's lines before they are shown. */
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000b-\u001f\u007f]/g

const DATED_LINE = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})(?:\s|$)/

/** The time of a line `YYYY-MM-DD HH:MM:SS …`, written in local time; null for another line. */
export function installerLineTime(line: string): Date | null {
  const match = DATED_LINE.exec(line)
  if (match === null) return null
  const [, y, mo, d, h, mi, s] = match.map(Number) as [number, number, number, number, number, number, number]
  const date = new Date(y, mo - 1, d, h, mi, s)
  return Number.isNaN(date.getTime()) ? null : date
}

/**
 * The lines dated from `since` minus the look-back on (a line without a date follows the line before
 * it), control characters removed, each cut to 500 characters, the last 40 kept.
 */
export function installerLinesSince(text: string, since: Date): string[] {
  const from = since.getTime() - INSTALLER_LOG_LIMITS.lookBackMs
  const kept: string[] = []
  let keeping = false
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(CONTROL_CHARACTERS, '').split(BYTE_ORDER_MARK).join('').trimEnd()
    if (line === '') continue
    const time = installerLineTime(line)
    if (time !== null) keeping = time.getTime() >= from
    if (keeping) kept.push(line.length > INSTALLER_LOG_LIMITS.chars ? line.slice(0, INSTALLER_LOG_LIMITS.chars) : line)
  }
  return kept.slice(-INSTALLER_LOG_LIMITS.lines)
}
