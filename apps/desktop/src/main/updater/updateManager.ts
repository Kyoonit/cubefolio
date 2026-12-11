// The update manager of the application (wave 10, section 6.5; hardened in wave U2), in the main
// process. Everything that touches Electron, the network or the disk is injected, so the tests drive
// it against a simulated feed. Order of trust: electron-updater reads the update file, the Ed25519
// signature of that file is fetched and checked BEFORE a version is offered, the installer is
// downloaded, and its SHA-512 is computed again before it can be installed, "now" or "on exit".
import { channelOfVersion, compareReleaseVersions, defaultUpdateChannel, type UpdateChannel } from '@mas/contracts'
import type { UpdateBusy, UpdateErrorCode, UpdateInstallResult, UpdateSource, UpdateState } from '@mas/contracts/ipc'
import { channelSettings, signatureUrl, type FeedSource } from './channels.ts'
import { installAttempt, type InstallRecordStore } from './installRecord.ts'
import { parseReleaseNotes, type ParsedReleaseNotes, type RawReleaseNotes } from './releaseNotes.ts'
import { FetchError, classifyUpdateError, isNothingPublished } from './updateErrors.ts'
import { verifyUpdateSignature, type SignedUpdate } from './updateSignature.ts'

export const STARTUP_CHECK_DELAY_MS = 10_000
export const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000
/** Waits before a new attempt after a network failure: grows, then stays at the last value. */
export const RETRY_DELAYS_MS = [5 * 60_000, 15 * 60_000, 60 * 60_000, 3 * 60 * 60_000, 6 * 60 * 60_000] as const
/** Wave U2: a download that receives no progress for this long is cancelled and started again. */
export const DOWNLOAD_STALL_MS = 60_000
/** Wave U2: restarts of one download after a stall; one more stall ends it with `stalled`. */
export const MAX_DOWNLOAD_RESUMES = 3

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
  /** Downloads the installer of the last check (from the feed that check read); resolves with its path. */
  downloadUpdate: () => Promise<string>
  /** Wave U2: cancels the download in progress (its CancellationToken); its promise then rejects. */
  cancelDownload: () => void
  onProgress: (listener: (progress: DownloadProgress) => void) => void
  /**
   * Starts the downloaded installer (silent, the application not run after) from Electron's `quit`
   * event; false when electron-updater has no downloaded file or already started one. Wave U2:
   * electron-updater's own install-at-quit is never armed.
   */
  installAtQuit: () => boolean
  /** Starts the installer (silent, run the application again after) and asks the application to quit. */
  quitAndInstall: () => void
}

export interface UpdatePreferences {
  readonly autoCheck: boolean
  readonly autoDownload: boolean
  readonly channel: UpdateChannel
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
  /** Wave U2 (T-3): a mirror tried after a network or rate-limit failure of `feed`; null for none. */
  readonly mirror?: FeedSource | null
  /** Accepted public keys (raw base64). */
  readonly keys: readonly string[]
  /** Wave U2: the installation marker and the installer's log; null in builds that keep none. */
  readonly installRecord?: InstallRecordStore | null
  /**
   * D-247: what is checked with every update check, manual, automatic or retried (the agents pack of
   * this version): same setting, same button. Not awaited: its result has its own state.
   */
  readonly alsoCheck?: () => void
  /** The release notes parser (releaseNotes.ts); replaced by the tests. */
  readonly parseNotes?: (raw: RawReleaseNotes, installed: string, offered: string) => ParsedReleaseNotes
  readonly log?: (message: string, detail?: unknown) => void
}

interface Verified extends SignedUpdate {
  readonly channel: UpdateChannel
}

type FeedRead =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'offer'
      readonly info: FeedUpdateInfo
      readonly verified: Verified
      readonly source: UpdateSource
    }

type AttemptEnd = { readonly kind: 'done'; readonly file: string } | { readonly kind: 'stalled' | 'stuck' }

class Refusal extends Error {
  readonly code: UpdateErrorCode
  constructor(code: UpdateErrorCode, message: string) {
    super(message)
    this.code = code
  }
}

export class UpdateManager {
  readonly #deps: UpdateManagerDeps
  readonly #mirror: FeedSource | null
  #state: UpdateState
  #prefs: UpdatePreferences | null = null
  #verified: Verified | null = null
  #noteLinks: ReadonlyMap<string, readonly string[]> = new Map()
  #downloadedFile: string | null = null
  #configuredFeed: FeedSource | null = null
  #started = false
  #retries = 0
  #resumes = 0
  /** The primary feed asked to wait (429, 403 rate limit): no request to it before `until`. */
  #rateLimit: { readonly until: number; readonly message: string } | null = null
  /** The primary feed's wait computed while the mirror was tried: #fail reuses it (one schedule step). */
  #fallbackRateLimit: { readonly error: unknown; readonly until: number } | null = null
  /** beforeQuit checked the installer again: the quit may install it. */
  #quitVerified = false
  #operation: Promise<unknown> | null = null
  #startupTimer: ReturnType<typeof setTimeout> | null = null
  #periodicTimer: ReturnType<typeof setTimeout> | null = null
  #retryTimer: ReturnType<typeof setTimeout> | null = null
  #watchdogTimer: ReturnType<typeof setTimeout> | null = null
  #watchdogFire: (() => void) | null = null
  #disposed = false

  constructor(deps: UpdateManagerDeps) {
    this.#deps = deps
    this.#mirror = deps.mirror ?? null
    const unavailableReason = !deps.packaged ? 'development' : deps.keys.length === 0 ? 'no-release-key' : null
    this.#state = {
      phase: unavailableReason === null ? 'idle' : 'unavailable',
      installedVersion: deps.installedVersion,
      channel: defaultUpdateChannel(deps.installedVersion),
      unavailableReason,
      available: null,
      progress: null,
      error: null,
      lastCheckedAt: null,
      nextRetryAt: null,
      installFailure: null,
      installOnQuit: false,
      waitingForOperations: false,
      proposeInstall: false,
    }
    if (unavailableReason === null) {
      this.#configure(this.#state.channel)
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
    if (this.#state.phase !== 'unavailable') this.#deps.alsoCheck?.()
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
    if (this.#state.phase !== 'downloaded' || this.#downloadedFile === null || this.#verified === null) {
      this.#deps.log?.('install ignored: nothing is downloaded')
      return { state: this.status(), refused: null }
    }
    if (when === 'on-quit') {
      // electron-updater installs at quit only once beforeQuit has checked the file again.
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
    if (!(await this.#recheckInstaller({ waitingForOperations: false, proposeInstall: false }))) {
      return { state: this.status(), refused: null }
    }
    const verified = this.#verified
    this.#patch({ phase: 'installing', waitingForOperations: false, proposeInstall: false, error: null })
    try {
      // The engine and its game sessions stop first, so that the installer never waits for this process.
      await this.#deps.prepareQuit()
      if (this.#isBusy(this.#deps.busy()))
        throw new Refusal('install', 'an operation started while the application was preparing')
      const marked = await this.#writeMarker(verified.version, 'now')
      try {
        this.#deps.updater.quitAndInstall()
      } catch (error) {
        if (marked) await this.#removeMarker()
        throw error
      }
    } catch (error) {
      const failure = error instanceof Refusal ? error : classifyUpdateError(error, this.#deps.now())
      this.#deps.log?.('the installation could not start', failure.message)
      this.#patch({ phase: 'downloaded', error: { code: 'install', message: failure.message } })
    }
    return { state: this.status(), refused: null }
  }

  /**
   * Wave U2, "on exit": called once the engine has stopped, before the application quits. When an
   * installation at exit is planned, the installer's SHA-512 is computed again (as for "install
   * now"); a mismatch deletes it and nothing is installed, a match lets `quitting` start it.
   */
  async beforeQuit(): Promise<void> {
    this.#quitVerified = false
    if (!this.#state.installOnQuit || this.#state.phase !== 'downloaded' || this.#downloadedFile === null) return
    if (!(await this.#recheckInstaller({}))) return
    this.#quitVerified = true
    this.#deps.log?.('the installer was checked again: it runs when the application quits')
  }

  /**
   * Wave U2: Electron's `quit` event (synchronous; index.ts registers it at startup). Only after
   * beforeQuit checked the file again and on a clean exit: the marker is written, then the installer
   * started (electron-updater's own install at quit is never armed, D-147). A quit that skipped
   * `will-quit` (app.exit) installs nothing.
   */
  quitting(exitCode: number): void {
    if (!this.#quitVerified || exitCode !== 0 || this.#verified === null) return
    this.#quitVerified = false
    const store = this.#deps.installRecord ?? null
    let marked = false
    if (store !== null) {
      try {
        store.writeSync(
          installAttempt(this.#deps.installedVersion, this.#verified.version, this.#deps.now(), 'on-quit'),
        )
        marked = true
      } catch (error) {
        this.#deps.log?.('the installation marker could not be written', error instanceof Error ? error.message : error)
      }
    }
    let started = false
    try {
      started = this.#deps.updater.installAtQuit()
    } catch (error) {
      this.#deps.log?.('the installer could not be started at exit', error instanceof Error ? error.message : error)
    }
    if (started) return
    this.#deps.log?.('the installer did not start at exit: nothing was installed')
    if (marked) {
      try {
        store!.removeSync()
      } catch (error) {
        this.#deps.log?.('the installation marker could not be removed', error instanceof Error ? error.message : error)
      }
    }
  }

  /**
   * Wave U2, at startup (packaged builds): the marker of the last installation tells a finished
   * update (the installed version is the one it installed) from one that did not finish (the
   * installed version is the one it started from). The marker of a failure stays until the user
   * dismisses the notice; any other marker is stale and removed. User data is never touched.
   */
  async loadInstallRecord(): Promise<void> {
    const store = this.#deps.installRecord
    if (store === undefined || store === null) return
    const read = await store.read()
    if (read.kind === 'absent') return
    if (read.kind === 'unreadable') {
      this.#deps.log?.('the installation marker could not be read; it is left in place', read.reason)
      return
    }
    const { attempt } = read
    const installed = this.#deps.installedVersion
    if (attempt.to === installed) {
      await this.#removeMarker()
      this.#deps.log?.(`the update from ${attempt.from} to ${attempt.to} finished`)
      return
    }
    if (attempt.from !== installed) {
      await this.#removeMarker()
      this.#deps.log?.(`a stale installation marker (${attempt.from} to ${attempt.to}) was removed`)
      return
    }
    const installerLog = await store
      .installerLog(new Date(attempt.startedAt))
      .catch(() => ({ exists: false, lines: [] as string[] }))
    this.#deps.log?.(
      `the installation of ${attempt.to} started at ${attempt.startedAt} (${attempt.via}) did not finish: ${installed} still runs`,
    )
    this.#patch({
      installFailure: {
        version: attempt.to,
        installedVersion: installed,
        startedAt: attempt.startedAt,
        via: attempt.via,
        installerLog: installerLog.exists,
        installerLines: installerLog.lines,
      },
    })
  }

  /** The user read the notice of a failed installation: it goes, with its marker. */
  async dismissFailure(): Promise<UpdateState> {
    if (this.#state.installFailure !== null) {
      await this.#removeMarker()
      this.#patch({ installFailure: null })
    }
    return this.status()
  }

  /** Address of link `link` of the notes of `version`, among the notes of the version offered now. */
  noteLink(version: string, link: number): string | null {
    if (this.#state.available === null) return null
    return this.#noteLinks.get(version)?.[link] ?? null
  }

  /** The installer's log file, or null when this build keeps no record. */
  installerLogFile(): string | null {
    return this.#deps.installRecord?.installerLogFile ?? null
  }

  dispose(): void {
    this.#disposed = true
    this.#clearTimers()
    this.#clearWatchdog()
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

  #configure(channel: UpdateChannel, feed: FeedSource = this.#deps.feed): void {
    const settings = channelSettings(channel)
    this.#state = { ...this.#state, channel }
    this.#configuredFeed = feed
    this.#deps.updater.configure({
      feed,
      electronChannel: settings.electronChannel,
      allowPrerelease: settings.allowPrerelease,
    })
  }

  /** A new channel forgets what the old one offered; nothing downloaded is installed from it. */
  #changeChannel(channel: UpdateChannel): void {
    this.#clearRetry()
    this.#verified = null
    this.#noteLinks = new Map()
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
  }

  #patch(changes: Partial<UpdateState>): void {
    this.#state = { ...this.#state, ...changes }
    this.#deps.emit(this.status())
  }

  #onProgress(progress: DownloadProgress): void {
    if (this.#state.phase !== 'downloading') return
    if (this.#watchdogFire !== null) this.#armWatchdog()
    this.#patch({
      progress: {
        transferred: progress.transferred,
        total: progress.total,
        bytesPerSecond: progress.bytesPerSecond,
        resumes: this.#resumes,
      },
    })
  }

  #fail(error: unknown, keep: Partial<UpdateState> = {}): UpdateErrorCode {
    const now = this.#deps.now()
    const classified =
      error instanceof Refusal
        ? { code: error.code, message: error.message, retryAt: null }
        : classifyUpdateError(error, now)
    let message = classified.message
    let retryAt: number | null = null
    const fallback = this.#fallbackRateLimit
    this.#fallbackRateLimit = null
    if (classified.code === 'rate-limited') {
      retryAt =
        fallback !== null && fallback.error === error ? fallback.until : this.#rateLimitUntil(classified.retryAt, now)
      message = `${classified.message}; the server asked to wait: no request before ${new Date(retryAt).toISOString()}`
      this.#rateLimit = { until: retryAt, message }
    }
    this.#deps.log?.(`update ${classified.code} error`, message)
    const retry = ['network', 'install', 'stalled', 'rate-limited'].includes(classified.code)
    this.#patch({
      phase: 'error',
      error: { code: classified.code, message },
      progress: null,
      lastCheckedAt: now.toISOString(),
      ...keep,
    })
    if (retry) this.#scheduleRetry(retryAt)
    return classified.code
  }

  /** The time the server gave, or the next step of the retry schedule when it gave none. */
  #rateLimitUntil(asked: Date | null, now: Date): number {
    if (asked !== null) return asked.getTime()
    const delay = RETRY_DELAYS_MS[Math.min(this.#retries, RETRY_DELAYS_MS.length - 1)]!
    this.#retries += 1
    return now.getTime() + delay
  }

  /** While the primary feed asked to wait and no mirror can answer: the same error, no request. */
  #showRateLimit(limit: { readonly until: number; readonly message: string }): void {
    this.#patch({
      phase: 'error',
      error: { code: 'rate-limited', message: limit.message },
      progress: null,
      available: null,
      nextRetryAt: new Date(limit.until).toISOString(),
    })
    if (this.#retryTimer === null) this.#scheduleRetry(limit.until)
  }

  async #check(): Promise<void> {
    const phase = this.#state.phase
    if (phase === 'unavailable' || phase === 'checking' || phase === 'downloading' || phase === 'installing') return
    if (phase === 'downloaded') return
    const limit = this.#rateLimit
    const blocked = limit !== null && this.#deps.now().getTime() < limit.until
    if (!blocked) this.#rateLimit = null
    if (blocked && this.#mirror === null) {
      this.#deps.log?.('update check skipped: the server asked to wait', new Date(limit.until).toISOString())
      this.#showRateLimit(limit)
      return
    }
    this.#clearRetry()
    this.#patch({ phase: 'checking', error: null, nextRetryAt: null, proposeInstall: false })
    const channel = this.#state.channel
    let read: FeedRead
    try {
      read = blocked ? await this.#readFeed('mirror', channel) : await this.#readWithFallback(channel)
    } catch (error) {
      this.#verified = null
      this.#noteLinks = new Map()
      if (blocked) {
        this.#deps.log?.('the update mirror failed', classifyUpdateError(error, this.#deps.now()).message)
        this.#showRateLimit(limit)
        return
      }
      this.#fail(error, { available: null })
      return
    }
    const lastCheckedAt = this.#deps.now().toISOString()
    this.#retries = 0
    if (read.kind === 'none') {
      this.#verified = null
      this.#noteLinks = new Map()
      this.#patch({ phase: 'up-to-date', available: null, lastCheckedAt })
      return
    }
    const { info, verified, source } = read
    const parsed = (this.#deps.parseNotes ?? parseReleaseNotes)(
      info.releaseNotes,
      this.#deps.installedVersion,
      info.version,
    )
    this.#verified = verified
    this.#noteLinks = parsed.links
    this.#patch({
      phase: 'available',
      available: {
        version: info.version,
        prerelease: channelOfVersion(info.version) === 'beta',
        releaseDate: isoDate(info.releaseDate),
        notes: parsed.notes,
        source,
      },
      lastCheckedAt,
    })
    if (this.#prefs?.autoDownload === true) await this.#download()
  }

  /**
   * The primary feed first; the mirror only when it failed with `network` or `rate-limited`. A
   * refusal (signature, feed, version) never falls back: the mirror serves the same signed files.
   */
  async #readWithFallback(channel: UpdateChannel): Promise<FeedRead> {
    try {
      return await this.#readFeed('primary', channel)
    } catch (error) {
      if (this.#mirror === null || error instanceof Refusal) throw error
      const now = this.#deps.now()
      const failure = classifyUpdateError(error, now)
      if (failure.code !== 'network' && failure.code !== 'rate-limited') throw error
      if (failure.code === 'rate-limited') {
        const until = this.#rateLimitUntil(failure.retryAt, now)
        this.#fallbackRateLimit = { error, until }
        this.#rateLimit = {
          until,
          message: `${failure.message}; the server asked to wait: no request before ${new Date(until).toISOString()}`,
        }
      }
      this.#deps.log?.(`the update feed failed (${failure.code}): trying the mirror`, failure.message)
      try {
        return await this.#readFeed('mirror', channel)
      } catch (mirrorError) {
        this.#deps.log?.('the update mirror failed', classifyUpdateError(mirrorError, now).message)
        throw error
      }
    }
  }

  /** Reads the update file of a feed and, when it offers a newer version, checks its signature. */
  async #readFeed(source: UpdateSource, channel: UpdateChannel): Promise<FeedRead> {
    const feed = source === 'mirror' && this.#mirror !== null ? this.#mirror : this.#deps.feed
    // Each check starts from the primary feed again; the download follows the feed of the last check.
    if (this.#configuredFeed !== feed) this.#configure(channel, feed)
    let outcome: UpdateCheckOutcome | null
    try {
      outcome = await this.#deps.updater.checkForUpdates()
    } catch (error) {
      // No release at all on this channel yet (the stable channel while only pre-releases exist): the
      // installed version is the newest there is, which is not a failure (and not a mirror's job).
      if (!isNothingPublished(error)) throw error
      this.#deps.log?.(`no version is published on the ${channel} channel yet`)
      return { kind: 'none' }
    }
    if (outcome === null) throw new Refusal('unknown', 'the updater is not active in this build')
    const info = outcome.updateInfo
    // A pre-release found on the stable channel is ignored: stable never offers a beta. Nor is a
    // version that is not strictly newer than the installed one (semver, betas included), whatever
    // electron-updater says: a validly signed older release is never offered as an update.
    const offered =
      outcome.isUpdateAvailable &&
      !(channel === 'stable' && channelOfVersion(info.version) !== 'stable') &&
      this.#isNewer(info.version)
    if (!offered) return { kind: 'none' }
    return { kind: 'offer', info, verified: await this.#verify(info, channel, feed), source }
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
  async #verify(info: FeedUpdateInfo, channel: UpdateChannel, feed: FeedSource): Promise<Verified> {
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
      text = await this.#deps.fetchText(signatureUrl(feed, channel, info.version))
    } catch (error) {
      if (
        error instanceof FetchError &&
        error.status !== null &&
        error.status >= 400 &&
        error.status < 500 &&
        classifyUpdateError(error, this.#deps.now()).code !== 'rate-limited'
      ) {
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
    this.#resumes = 0
    this.#patch({
      phase: 'downloading',
      error: null,
      nextRetryAt: null,
      progress: { transferred: 0, total: 0, bytesPerSecond: 0, resumes: 0 },
    })
    let file: string
    try {
      file = await this.#downloadWatched()
      const actual = await this.#deps.hashFile(file)
      if (actual !== verified.sha512) {
        await this.#deps
          .removeFile(file)
          .catch((error: unknown) => this.#deps.log?.('the installer could not be deleted', error))
        throw new Refusal('hash', 'the downloaded installer does not match the signed SHA-512; it was deleted')
      }
    } catch (error) {
      this.#fail(error, {})
      return
    } finally {
      this.#clearWatchdog()
    }
    this.#downloadedFile = file
    // Installing at quit waits for beforeQuit, which checks the file again first.
    this.#quitVerified = false
    this.#patch({ phase: 'downloaded', progress: null, lastCheckedAt: this.#deps.now().toISOString() })
  }

  /**
   * The download under the watchdog (wave U2). No progress for DOWNLOAD_STALL_MS: electron-updater's
   * download is cancelled (its CancellationToken) and, once its promise has ended (its
   * `downloadPromise` is null again, AppUpdater.downloadUpdate's `finally`), started again at once,
   * up to MAX_DOWNLOAD_RESUMES times; one more stall ends it with `stalled`.
   *
   * What a restart really resumes: electron-updater keeps no partial bytes of a cut full download
   * (executeDownload deletes its temp file on cancellation), so a full download starts over from
   * zero. A restart reuses a complete, valid installer already in its `pending\` folder, and the
   * differential download (blockmap) copies the unchanged blocks from the cached `installer.exe` of
   * the previous update, so only the missing blocks travel again.
   */
  async #downloadWatched(): Promise<string> {
    for (;;) {
      const end = await this.#downloadAttempt()
      if (end.kind === 'done') return end.file
      if (end.kind === 'stuck' || this.#resumes >= MAX_DOWNLOAD_RESUMES) {
        throw new Refusal(
          'stalled',
          `the download received nothing for ${DOWNLOAD_STALL_MS / 1000} s after ${this.#resumes} restarts; it stopped`,
        )
      }
      this.#resumes += 1
      this.#deps.log?.(`the download stalled: started again (${this.#resumes} of ${MAX_DOWNLOAD_RESUMES})`)
      const progress = this.#state.progress ?? { transferred: 0, total: 0, bytesPerSecond: 0, resumes: 0 }
      this.#patch({ progress: { ...progress, bytesPerSecond: 0, resumes: this.#resumes } })
    }
  }

  /**
   * One call of electron-updater's download, watched. The watchdog fires once: cancel, then wait for
   * the cancelled download to end (`stalled`). Should it not end within another DOWNLOAD_STALL_MS,
   * the attempt is `stuck` and the manager stops waiting for it.
   */
  #downloadAttempt(): Promise<AttemptEnd> {
    return new Promise<AttemptEnd>((resolve, reject) => {
      let cancelled = false
      let settled = false
      const settle = (end: () => void) => {
        if (settled) return
        settled = true
        this.#watchdogFire = null
        this.#clearWatchdog()
        end()
      }
      this.#watchdogFire = () => {
        if (cancelled) {
          this.#deps.log?.('the cancelled download did not end: given up')
          settle(() => resolve({ kind: 'stuck' }))
          return
        }
        cancelled = true
        this.#deps.log?.(`the download received nothing for ${DOWNLOAD_STALL_MS / 1000} s: cancelled`)
        this.#armWatchdog()
        try {
          this.#deps.updater.cancelDownload()
        } catch (error) {
          this.#deps.log?.('the download could not be cancelled', error instanceof Error ? error.message : error)
        }
      }
      this.#armWatchdog()
      this.#deps.updater.downloadUpdate().then(
        (file) => settle(() => resolve({ kind: 'done', file })),
        (error: unknown) =>
          settle(() =>
            cancelled
              ? resolve({ kind: 'stalled' })
              : reject(error instanceof Error ? error : new Error(String(error))),
          ),
      )
    })
  }

  #armWatchdog(): void {
    this.#clearWatchdog()
    this.#watchdogTimer = setTimeout(() => {
      this.#watchdogTimer = null
      this.#watchdogFire?.()
    }, DOWNLOAD_STALL_MS)
    this.#watchdogTimer.unref()
  }

  #clearWatchdog(): void {
    if (this.#watchdogTimer !== null) clearTimeout(this.#watchdogTimer)
    this.#watchdogTimer = null
  }

  /**
   * The SHA-512 of the downloaded installer, again. A mismatch (or a file that cannot be read)
   * deletes it, turns installing at quit off and shows a `hash` error; true when it matches.
   */
  async #recheckInstaller(keep: Partial<UpdateState>): Promise<boolean> {
    const file = this.#downloadedFile
    const expected = this.#verified?.sha512
    const actual = file === null ? null : await this.#deps.hashFile(file).catch(() => null)
    if (file !== null && expected !== undefined && actual === expected) return true
    if (file !== null) {
      await this.#deps
        .removeFile(file)
        .catch((error: unknown) => this.#deps.log?.('the installer could not be deleted', error))
    }
    this.#downloadedFile = null
    this.#quitVerified = false
    this.#fail(
      new Refusal('hash', 'the installer changed on disk after its download; it was deleted, download it again'),
      { ...keep, installOnQuit: false },
    )
    return false
  }

  /** Writes the installation marker; false (and a log line) when it could not be written. */
  async #writeMarker(version: string, via: 'now' | 'on-quit'): Promise<boolean> {
    const store = this.#deps.installRecord
    if (store === undefined || store === null) return false
    try {
      await store.write(installAttempt(this.#deps.installedVersion, version, this.#deps.now(), via))
      // A new installation replaces the marker of a failed one, and its notice.
      if (this.#state.installFailure !== null) this.#patch({ installFailure: null })
      return true
    } catch (error) {
      this.#deps.log?.('the installation marker could not be written', error instanceof Error ? error.message : error)
      return false
    }
  }

  async #removeMarker(): Promise<void> {
    await this.#deps.installRecord
      ?.remove()
      .catch((error: unknown) =>
        this.#deps.log?.(
          'the installation marker could not be removed',
          error instanceof Error ? error.message : error,
        ),
      )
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

  /** A new check later: at `at` (a time the server gave), or at the next step of the schedule. */
  #scheduleRetry(at: number | null = null): void {
    this.#clearRetry()
    if (this.#disposed) return
    const now = this.#deps.now().getTime()
    let delay: number
    if (at !== null) {
      delay = Math.max(0, at - now)
    } else {
      delay = RETRY_DELAYS_MS[Math.min(this.#retries, RETRY_DELAYS_MS.length - 1)]!
      this.#retries += 1
    }
    this.#state = { ...this.#state, nextRetryAt: new Date(now + delay).toISOString() }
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
