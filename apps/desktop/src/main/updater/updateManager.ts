// The update manager of the application (wave 10, section 6.5), in the main process. Everything
// that touches Electron, the network or the disk is injected, so the tests drive it against a
// simulated feed. Order of trust: electron-updater reads the update file, the Ed25519 signature of
// that file is fetched and checked BEFORE a version is offered, the installer is downloaded, and its
// SHA-512 is computed again before it can be installed.
import { DEFAULT_UPDATE_SETTINGS, channelOfVersion, compareReleaseVersions, type UpdateChannel } from '@mas/contracts'
import type { UpdateBusy, UpdateErrorCode, UpdateInstallResult, UpdateState } from '@mas/contracts/ipc'
import { channelSettings, signatureUrl, type FeedSource } from './channels.ts'
import { releaseNotesToText, type RawReleaseNotes } from './releaseNotes.ts'
import { verifyUpdateSignature, type SignedUpdate } from './updateSignature.ts'

export const STARTUP_CHECK_DELAY_MS = 10_000
export const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000
/** Waits before a new attempt after a network failure: grows, then stays at the last value. */
export const RETRY_DELAYS_MS = [5 * 60_000, 15 * 60_000, 60 * 60_000, 3 * 60 * 60_000, 6 * 60 * 60_000] as const

/** What electron-updater read in the update file (latest.yml, beta.yml). */
export interface FeedUpdateInfo {
  readonly version: string
  readonly path?: string
  readonly sha512?: string
  readonly releaseDate?: string
  readonly releaseNotes?: RawReleaseNotes
  readonly files: readonly { readonly url: string; readonly sha512?: string; readonly size?: number }[]
}

export interface UpdateCheckOutcome {
  /**
   * electron-updater's own verdict: newer (allowDowngrade is false). The manager does not rely on it
   * alone: it offers only a version strictly newer than the installed one (D-108).
   */
  readonly isUpdateAvailable: boolean
  readonly updateInfo: FeedUpdateInfo
}

export interface DownloadProgress {
  readonly transferred: number
  readonly total: number
  readonly bytesPerSecond: number
}

/** What the manager needs from electron-updater (autoUpdaterPort.ts wraps the real one). */
export interface UpdaterPort {
  configure: (options: {
    readonly feed: FeedSource
    readonly electronChannel: 'latest' | 'beta'
    readonly allowPrerelease: boolean
  }) => void
  /** Reads the update file; null when the updater is inactive. */
  checkForUpdates: () => Promise<UpdateCheckOutcome | null>
  /** Downloads the installer of the last check; resolves with its path. */
  downloadUpdate: () => Promise<string>
  onProgress: (listener: (progress: DownloadProgress) => void) => void
  /** Whether electron-updater runs the installer when the application quits. */
  setAutoInstallOnQuit: (value: boolean) => void
  /** Starts the installer (silent, run the application again after) and asks the application to quit. */
  quitAndInstall: () => void
}

export interface UpdatePreferences {
  readonly autoCheck: boolean
  readonly autoDownload: boolean
  readonly channel: UpdateChannel
}

/** A failed fetch: `status` is the HTTP status when the server answered. */
export class FetchError extends Error {
  readonly status: number | null
  constructor(message: string, status: number | null = null) {
    super(message)
    this.name = 'FetchError'
    this.status = status
  }
}

export interface UpdateManagerDeps {
  readonly updater: UpdaterPort
  /** GET as text; throws FetchError. */
  readonly fetchText: (url: string) => Promise<string>
  /** SHA-512 of a file, in base64. */
  readonly hashFile: (file: string) => Promise<string>
  readonly removeFile: (file: string) => Promise<void>
  readonly now: () => Date
  /** What keeps an installation from starting now. */
  readonly busy: () => UpdateBusy
  readonly emit: (state: UpdateState) => void
  /** Stops what must stop before the installer runs (the engine); resolves once done. */
  readonly prepareQuit: () => Promise<void>
  readonly packaged: boolean
  readonly installedVersion: string
  /** The signed `product` (PRODUCT.appUserModelId). */
  readonly product: string
  readonly feed: FeedSource
  /** Accepted public keys (raw base64). */
  readonly keys: readonly string[]
  readonly log?: (message: string, detail?: unknown) => void
}

interface Verified extends SignedUpdate {
  readonly channel: UpdateChannel
}

const NETWORK_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'ENETUNREACH',
  'ENETDOWN',
  'EHOSTUNREACH',
  'EPIPE',
  'ERR_INTERNET_DISCONNECTED',
  'ERR_CONNECTION_RESET',
  'ERR_CONNECTION_REFUSED',
  'ERR_NAME_NOT_RESOLVED',
  'ERR_NETWORK_CHANGED',
  'ERR_TIMED_OUT',
])
const DISK_CODES = new Set(['EPERM', 'EACCES', 'EBUSY', 'ENOSPC', 'EMFILE', 'EROFS'])

/** Sorts a failure of electron-updater or of the network into the codes the window explains. */
export function classifyUpdateError(error: unknown): { code: UpdateErrorCode; message: string } {
  const e = (error ?? {}) as { code?: unknown; statusCode?: unknown; status?: unknown; message?: unknown }
  const message =
    typeof e.message === 'string' && e.message !== '' ? e.message.split('\n')[0]!.slice(0, 400) : 'unknown error'
  const code = typeof e.code === 'string' ? e.code : ''
  const status = typeof e.statusCode === 'number' ? e.statusCode : typeof e.status === 'number' ? e.status : null
  if (/sha512|checksum/i.test(message) || code === 'ERR_UPDATER_INVALID_SHA512') return { code: 'hash', message }
  if (status !== null) {
    if (status === 404) return { code: 'feed', message }
    if (status >= 500 || status === 429 || status === 408) return { code: 'network', message }
    return { code: 'feed', message }
  }
  if (
    NETWORK_CODES.has(code) ||
    /net::|ENOTFOUND|ECONN|ETIMEDOUT|EAI_AGAIN|socket hang up|network|timed out/i.test(message)
  ) {
    return { code: 'network', message }
  }
  if (DISK_CODES.has(code)) return { code: 'install', message }
  if (code.startsWith('ERR_UPDATER_')) return { code: 'feed', message }
  return { code: 'unknown', message }
}

class Refusal extends Error {
  readonly code: UpdateErrorCode
  constructor(code: UpdateErrorCode, message: string) {
    super(message)
    this.code = code
  }
}

export class UpdateManager {
  readonly #deps: UpdateManagerDeps
  #state: UpdateState
  #prefs: UpdatePreferences | null = null
  #verified: Verified | null = null
  #downloadedFile: string | null = null
  #started = false
  #retries = 0
  #operation: Promise<unknown> | null = null
  #startupTimer: ReturnType<typeof setTimeout> | null = null
  #periodicTimer: ReturnType<typeof setTimeout> | null = null
  #retryTimer: ReturnType<typeof setTimeout> | null = null
  #disposed = false

  constructor(deps: UpdateManagerDeps) {
    this.#deps = deps
    const unavailableReason = !deps.packaged ? 'development' : deps.keys.length === 0 ? 'no-release-key' : null
    this.#state = {
      phase: unavailableReason === null ? 'idle' : 'unavailable',
      installedVersion: deps.installedVersion,
      channel: DEFAULT_UPDATE_SETTINGS.channel,
      unavailableReason,
      available: null,
      progress: null,
      error: null,
      lastCheckedAt: null,
      nextRetryAt: null,
      installOnQuit: false,
      waitingForOperations: false,
      proposeInstall: false,
    }
    if (unavailableReason === null) {
      this.#configure(DEFAULT_UPDATE_SETTINGS.channel)
      deps.updater.onProgress((progress) => this.#onProgress(progress))
    }
  }

  status(): UpdateState {
    return structuredClone(this.#state)
  }

  /**
   * The settings of the user, known once the engine is ready and again after each change. The first
   * call starts the schedule (a check about ten seconds later, then every six hours).
   */
  setPreferences(preferences: UpdatePreferences): void {
    const channelChanged = this.#state.channel !== preferences.channel
    this.#prefs = preferences
    if (this.#state.phase === 'unavailable') return
    if (channelChanged) this.#changeChannel(preferences.channel)
    if (!this.#started) {
      this.#started = true
      this.#schedule()
    } else if (!preferences.autoCheck) {
      this.#clearTimers()
    } else if (this.#periodicTimer === null && this.#startupTimer === null) {
      this.#schedule()
    }
  }

  /** Checks now. Always ends in a visible state (up to date, available, or an error). */
  check(): Promise<UpdateState> {
    return this.#run(async () => {
      await this.#check()
      return this.status()
    })
  }

  /** Downloads the available version, then checks the file against the signed SHA-512. */
  download(): Promise<UpdateState> {
    return this.#run(async () => {
      await this.#download()
      return this.status()
    })
  }

  /** Called when the operations or the game client changed: proposes the installation again when idle. */
  busyChanged(): void {
    if (!this.#state.waitingForOperations || this.#isBusy(this.#deps.busy())) return
    this.#patch({ waitingForOperations: false, proposeInstall: true })
  }

  async install(when: 'now' | 'on-quit'): Promise<UpdateInstallResult> {
    if (this.#state.phase !== 'downloaded' || this.#downloadedFile === null) {
      this.#deps.log?.('install ignored: nothing is downloaded')
      return { state: this.status(), refused: null }
    }
    if (when === 'on-quit') {
      this.#deps.updater.setAutoInstallOnQuit(true)
      this.#patch({ installOnQuit: true })
      return { state: this.status(), refused: null }
    }
    const busy = this.#deps.busy()
    if (this.#isBusy(busy)) {
      this.#patch({ waitingForOperations: true, proposeInstall: false })
      return { state: this.status(), refused: busy }
    }
    // The installer waited on disk since its download: its SHA-512 is checked again right before it
    // runs, so that a file replaced in the meantime never runs (the signature covers the hash only).
    const file = this.#downloadedFile
    const expected = this.#verified?.sha512
    const actual = await this.#deps.hashFile(file).catch(() => null)
    if (expected === undefined || actual !== expected) {
      await this.#deps
        .removeFile(file)
        .catch((error: unknown) => this.#deps.log?.('the installer could not be deleted', error))
      this.#downloadedFile = null
      this.#deps.updater.setAutoInstallOnQuit(false)
      this.#fail(
        new Refusal('hash', 'the installer changed on disk after its download; it was deleted, download it again'),
        { waitingForOperations: false, proposeInstall: false, installOnQuit: false },
      )
      return { state: this.status(), refused: null }
    }
    this.#patch({ phase: 'installing', waitingForOperations: false, proposeInstall: false, error: null })
    try {
      // The engine and its game sessions stop first, so that the installer never waits for this process.
      await this.#deps.prepareQuit()
      if (this.#isBusy(this.#deps.busy()))
        throw new Refusal('install', 'an operation started while the application was preparing')
      this.#deps.updater.quitAndInstall()
    } catch (error) {
      const failure = classifyUpdateError(error)
      this.#deps.log?.('the installation could not start', failure.message)
      this.#patch({ phase: 'downloaded', error: { code: 'install', message: failure.message } })
    }
    return { state: this.status(), refused: null }
  }

  dispose(): void {
    this.#disposed = true
    this.#clearTimers()
  }

  // ---- internals

  #isBusy(busy: UpdateBusy): boolean {
    return busy.operations.length > 0 || busy.studio
  }

  /** One check or download at a time: a second request waits for the first and answers the state. */
  #run(task: () => Promise<UpdateState>): Promise<UpdateState> {
    if (this.#operation !== null) return this.#operation.then(() => this.status())
    const running = task().finally(() => {
      this.#operation = null
    })
    this.#operation = running
    return running
  }

  #configure(channel: UpdateChannel): void {
    const settings = channelSettings(channel)
    this.#state = { ...this.#state, channel }
    this.#deps.updater.configure({
      feed: this.#deps.feed,
      electronChannel: settings.electronChannel,
      allowPrerelease: settings.allowPrerelease,
    })
  }

  /** A new channel forgets what the old one offered; nothing downloaded is installed from it. */
  #changeChannel(channel: UpdateChannel): void {
    this.#clearRetry()
    this.#verified = null
    this.#downloadedFile = null
    this.#configure(channel)
    this.#patch({
      phase: 'idle',
      available: null,
      progress: null,
      error: null,
      nextRetryAt: null,
      installOnQuit: false,
      waitingForOperations: false,
      proposeInstall: false,
    })
    this.#deps.updater.setAutoInstallOnQuit(false)
  }

  #patch(changes: Partial<UpdateState>): void {
    this.#state = { ...this.#state, ...changes }
    this.#deps.emit(this.status())
  }

  #onProgress(progress: DownloadProgress): void {
    if (this.#state.phase !== 'downloading') return
    this.#patch({ progress: { ...progress } })
  }

  #fail(error: unknown, keep: Partial<UpdateState> = {}): UpdateErrorCode {
    const failure = error instanceof Refusal ? { code: error.code, message: error.message } : classifyUpdateError(error)
    this.#deps.log?.(`update ${failure.code} error`, failure.message)
    const retry = failure.code === 'network' || failure.code === 'install'
    this.#patch({
      phase: 'error',
      error: failure,
      progress: null,
      lastCheckedAt: this.#deps.now().toISOString(),
      ...keep,
    })
    if (retry) this.#scheduleRetry()
    return failure.code
  }

  async #check(): Promise<void> {
    const phase = this.#state.phase
    if (phase === 'unavailable' || phase === 'checking' || phase === 'downloading' || phase === 'installing') return
    if (phase === 'downloaded') return
    this.#clearRetry()
    this.#patch({ phase: 'checking', error: null, nextRetryAt: null, proposeInstall: false })
    const channel = this.#state.channel
    try {
      const outcome = await this.#deps.updater.checkForUpdates()
      if (outcome === null) throw new Refusal('unknown', 'the updater is not active in this build')
      const info = outcome.updateInfo
      const lastCheckedAt = this.#deps.now().toISOString()
      // A pre-release found on the stable channel is ignored: stable never offers a beta. Nor is a
      // version that is not strictly newer than the installed one (semver, betas included), whatever
      // electron-updater says: a validly signed older release is never offered as an update.
      const offered =
        outcome.isUpdateAvailable &&
        !(channel === 'stable' && channelOfVersion(info.version) !== 'stable') &&
        this.#isNewer(info.version)
      if (!offered) {
        this.#verified = null
        this.#retries = 0
        this.#patch({ phase: 'up-to-date', available: null, lastCheckedAt })
        return
      }
      const verified = await this.#verify(info, channel)
      this.#verified = verified
      this.#retries = 0
      this.#patch({
        phase: 'available',
        available: {
          version: info.version,
          prerelease: channelOfVersion(info.version) === 'beta',
          releaseDate: isoDate(info.releaseDate),
          notes: releaseNotesToText(info.releaseNotes),
        },
        lastCheckedAt,
      })
    } catch (error) {
      this.#verified = null
      this.#fail(error, { available: null })
      return
    }
    if (this.#prefs?.autoDownload === true) await this.#download()
  }

  /**
   * Whether a version of the feed is strictly newer than the installed one. A feed version that is
   * not a release version goes on to #verify, which refuses it; an installed version that is not one
   * (never the case of a packaged build: release:prepare refuses it) is an error, not "up to date".
   */
  #isNewer(version: string): boolean {
    const installed = this.#deps.installedVersion
    if (channelOfVersion(installed) === null) {
      throw new Refusal('unknown', `the installed version ${installed} is not a release version: nothing to compare`)
    }
    const order = compareReleaseVersions(version, installed)
    if (order === null) return true
    if (order <= 0) this.#deps.log?.(`update ${version} ignored: not newer than the installed ${installed}`)
    return order > 0
  }

  /** The update file must describe one installer; its signature is then checked on what was read. */
  async #verify(info: FeedUpdateInfo, channel: UpdateChannel): Promise<Verified> {
    const { path, sha512 } = info
    const only = info.files.length === 1 ? info.files[0] : undefined
    if (
      path === undefined ||
      sha512 === undefined ||
      only === undefined ||
      only.url !== path ||
      only.sha512 !== sha512
    ) {
      throw new Refusal('feed', 'the update file does not describe exactly one installer')
    }
    if (channelOfVersion(info.version) === null)
      throw new Refusal('feed', 'the update file holds an unexpected version')
    let text: string
    try {
      text = await this.#deps.fetchText(signatureUrl(this.#deps.feed, channel, info.version))
    } catch (error) {
      if (error instanceof FetchError && error.status !== null && error.status >= 400 && error.status < 500) {
        throw new Refusal('signature', 'the signature of the update file is missing')
      }
      throw error
    }
    const verdict = verifyUpdateSignature({
      signatureText: text,
      keys: this.#deps.keys,
      product: this.#deps.product,
      channel,
      update: { version: info.version, path, sha512 },
    })
    if (!verdict.ok) throw new Refusal('signature', verdict.reason)
    return { version: info.version, path, sha512, channel }
  }

  async #download(): Promise<void> {
    const verified = this.#verified
    const phase = this.#state.phase
    if (verified === null || this.#downloadedFile !== null || (phase !== 'available' && phase !== 'error')) return
    this.#clearRetry()
    this.#patch({
      phase: 'downloading',
      error: null,
      nextRetryAt: null,
      progress: { transferred: 0, total: 0, bytesPerSecond: 0 },
    })
    // electron-updater adds its quit handler only when this is on while the download ends.
    this.#deps.updater.setAutoInstallOnQuit(true)
    let file: string
    try {
      file = await this.#deps.updater.downloadUpdate()
      const actual = await this.#deps.hashFile(file)
      if (actual !== verified.sha512) {
        await this.#deps
          .removeFile(file)
          .catch((error: unknown) => this.#deps.log?.('the installer could not be deleted', error))
        throw new Refusal('hash', 'the downloaded installer does not match the signed SHA-512; it was deleted')
      }
    } catch (error) {
      this.#deps.updater.setAutoInstallOnQuit(false)
      this.#fail(error, {})
      return
    }
    this.#downloadedFile = file
    this.#deps.updater.setAutoInstallOnQuit(this.#state.installOnQuit)
    this.#patch({ phase: 'downloaded', progress: null, lastCheckedAt: this.#deps.now().toISOString() })
  }

  // ---- schedule

  #schedule(): void {
    if (this.#prefs?.autoCheck !== true) return
    this.#startupTimer = setTimeout(() => {
      this.#startupTimer = null
      this.#automaticCheck()
      this.#armPeriodic()
    }, STARTUP_CHECK_DELAY_MS)
    this.#startupTimer.unref()
  }

  #armPeriodic(): void {
    if (this.#disposed) return
    this.#periodicTimer = setTimeout(() => {
      this.#periodicTimer = null
      this.#automaticCheck()
      this.#armPeriodic()
    }, CHECK_INTERVAL_MS)
    this.#periodicTimer.unref()
  }

  #automaticCheck(): void {
    if (this.#disposed || this.#prefs?.autoCheck !== true) return
    this.check().catch((error: unknown) => this.#deps.log?.('the automatic check failed', error))
  }

  #scheduleRetry(): void {
    this.#clearRetry()
    if (this.#disposed) return
    const delay = RETRY_DELAYS_MS[Math.min(this.#retries, RETRY_DELAYS_MS.length - 1)]!
    this.#retries += 1
    this.#state = { ...this.#state, nextRetryAt: new Date(this.#deps.now().getTime() + delay).toISOString() }
    this.#deps.emit(this.status())
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = null
      // A download that failed is tried again from a new check (the file of the feed may have changed).
      this.check().catch((error: unknown) => this.#deps.log?.('the retry failed', error))
    }, delay)
    this.#retryTimer.unref()
  }

  #clearRetry(): void {
    if (this.#retryTimer !== null) clearTimeout(this.#retryTimer)
    this.#retryTimer = null
  }

  #clearTimers(): void {
    this.#clearRetry()
    for (const timer of [this.#startupTimer, this.#periodicTimer]) if (timer !== null) clearTimeout(timer)
    this.#startupTimer = null
    this.#periodicTimer = null
  }
}

function isoDate(value: string | undefined): string | null {
  if (value === undefined) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}
