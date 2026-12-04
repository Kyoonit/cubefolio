// A simulated electron-updater and feed for the update manager's tests (wave U2): a real Ed25519
// key signs the update files, the port records what the manager asks of it.
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import {
  CHANNEL_FILES,
  RELEASE_FORMATS,
  updateSignatureMessage,
  type InstallAttempt,
  type UpdateChannel,
} from '@mas/contracts'
import type { UpdateState } from '@mas/contracts/ipc'
import type { FeedSource } from '../../../src/main/updater/channels.ts'
import type { InstallRecordStore } from '../../../src/main/updater/installRecord.ts'
import { FetchError } from '../../../src/main/updater/updateErrors.ts'
import { keyIdOf } from '../../../src/main/updater/updateSignature.ts'
import {
  UpdateManager,
  type DownloadProgress,
  type UpdateCheckOutcome,
  type UpdateManagerDeps,
  type UpdaterPort,
} from '../../../src/main/updater/updateManager.ts'

export const PRODUCT_ID = 'io.github.kyoonit.cubefolio'
export const PRIMARY: FeedSource = { kind: 'github', owner: 'Kyoonit', repo: 'cubefolio' }
export const MIRROR: FeedSource = { kind: 'generic', url: 'https://mirror.example/updates/' }

export function sha512Of(text: string): string {
  return createHash('sha512').update(text).digest('base64')
}

export function createSigner() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const x = publicKey.export({ format: 'jwk' }).x!
  const raw = Buffer.from(x, 'base64url').toString('base64')
  return {
    publicKey: raw,
    signature(channel: UpdateChannel, version: string, file: string, sha512: string): string {
      const message = updateSignatureMessage({ product: PRODUCT_ID, version, channel, file, sha512 })
      return JSON.stringify({
        format: RELEASE_FORMATS.updateSignature.format,
        version: RELEASE_FORMATS.updateSignature.version,
        algorithm: 'ed25519',
        keyId: keyIdOf(raw),
        product: PRODUCT_ID,
        appVersion: version,
        channel,
        file,
        sha512,
        signature: sign(null, Buffer.from(message, 'utf8'), privateKey).toString('base64'),
      })
    },
  }
}

export interface Deferred<T> {
  readonly promise: Promise<T>
  resolve: (value: T) => void
  reject: (error: unknown) => void
  settled: boolean
}

export function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  const d: Deferred<T> = {
    promise,
    settled: false,
    resolve: (value) => {
      d.settled = true
      resolve(value)
    },
    reject: (error) => {
      d.settled = true
      reject(error)
    },
  }
  return d
}

/** An update file of one installer. */
export function updateInfo(version: string, extra: { releaseNotes?: unknown } = {}): UpdateCheckOutcome {
  const path = `Cubefolio-Setup-${version}.exe`
  const sha512 = sha512Of(`installer ${version}`)
  return {
    isUpdateAvailable: true,
    updateInfo: {
      version,
      path,
      sha512,
      releaseDate: '2026-12-01T10:00:00.000Z',
      files: [{ url: path, sha512, size: 1000 }],
      ...(extra.releaseNotes === undefined ? {} : { releaseNotes: extra.releaseNotes as never }),
    },
  }
}

export class FakePort implements UpdaterPort {
  feed: FeedSource | null = null
  readonly configured: FeedSource[] = []
  readonly checkedFeeds: FeedSource[] = []
  /** Answers a check of the configured feed. */
  onCheck: (feed: FeedSource) => Promise<UpdateCheckOutcome | null> = () => Promise.resolve(null)
  readonly downloads: Deferred<string>[] = []
  /** Whether cancelDownload rejects the pending download (as electron-updater does). */
  cancelRejects = true
  cancels = 0
  /** Calls of installAtQuit, and what it answers (electron-updater's install()). */
  installAtQuitCalls = 0
  installAtQuitResult = true
  quitAndInstallCalls = 0
  quitAndInstallError: Error | null = null
  #progress: ((progress: DownloadProgress) => void) | null = null

  /** The electron-updater channel of each configure() call (latest or beta). */
  readonly electronChannels: string[] = []

  configure(options: { feed: FeedSource; electronChannel: string }): void {
    this.feed = options.feed
    this.configured.push(options.feed)
    this.electronChannels.push(options.electronChannel)
  }
  checkForUpdates(): Promise<UpdateCheckOutcome | null> {
    this.checkedFeeds.push(this.feed!)
    return this.onCheck(this.feed!)
  }
  downloadUpdate(): Promise<string> {
    const d = deferred<string>()
    this.downloads.push(d)
    return d.promise
  }
  cancelDownload(): void {
    this.cancels += 1
    const pending = this.downloads.at(-1)
    if (this.cancelRejects && pending !== undefined && !pending.settled) pending.reject(new Error('cancelled'))
  }
  onProgress(listener: (progress: DownloadProgress) => void): void {
    this.#progress = listener
  }
  progress(transferred: number, total = 1000): void {
    this.#progress?.({ transferred, total, bytesPerSecond: 10 })
  }
  installAtQuit(): boolean {
    this.installAtQuitCalls += 1
    return this.installAtQuitResult
  }
  quitAndInstall(): void {
    this.quitAndInstallCalls += 1
    if (this.quitAndInstallError !== null) throw this.quitAndInstallError
  }
}

/** A store of the marker held in memory. */
export function memoryRecord(logFile = 'C:\\Local\\Cubefolio\\logs\\installer.log') {
  const record = {
    marker: null as string | null,
    writes: 0,
    removes: 0,
    store: null as unknown as InstallRecordStore,
  }
  record.store = {
    installerLogFile: logFile,
    read: () =>
      Promise.resolve(
        record.marker === null
          ? { kind: 'absent' as const }
          : { kind: 'ok' as const, attempt: JSON.parse(record.marker) as InstallAttempt },
      ),
    write: (attempt) => {
      record.writes += 1
      record.marker = JSON.stringify(attempt)
      return Promise.resolve()
    },
    writeSync: (attempt) => {
      record.writes += 1
      record.marker = JSON.stringify(attempt)
    },
    remove: () => {
      record.removes += 1
      record.marker = null
      return Promise.resolve()
    },
    removeSync: () => {
      record.removes += 1
      record.marker = null
    },
    installerLog: () => Promise.resolve({ exists: true, lines: ['2026-12-04 10:00:00 start version=1.1.0'] }),
  }
  return record
}

export interface Harness {
  readonly manager: UpdateManager
  readonly port: FakePort
  readonly signer: ReturnType<typeof createSigner>
  readonly fetched: string[]
  /** Texts served by fetchText; an error to throw for an address. */
  readonly served: Map<string, string | Error>
  readonly states: UpdateState[]
  readonly logs: string[]
  readonly removed: string[]
  /** SHA-512 answered for a file. */
  readonly hashes: Map<string, string>
}

export function createHarness(
  options: {
    installed?: string
    mirror?: FeedSource | null
    deps?: Partial<UpdateManagerDeps>
  } = {},
): Harness {
  const port = new FakePort()
  const signer = createSigner()
  const fetched: string[] = []
  const served = new Map<string, string | Error>()
  const states: UpdateState[] = []
  const logs: string[] = []
  const removed: string[] = []
  const hashes = new Map<string, string>()
  const manager = new UpdateManager({
    updater: port,
    fetchText: (url) => {
      fetched.push(url)
      const answer = served.get(url)
      if (answer === undefined) return Promise.reject(new FetchError('HTTP 404', 404))
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer)
    },
    hashFile: (file) => {
      const hash = hashes.get(file)
      return hash === undefined ? Promise.reject(new Error('ENOENT')) : Promise.resolve(hash)
    },
    removeFile: (file) => {
      removed.push(file)
      hashes.delete(file)
      return Promise.resolve()
    },
    now: () => new Date(),
    busy: () => ({ operations: [], studio: false }),
    emit: (state) => states.push(state),
    prepareQuit: () => Promise.resolve(),
    packaged: true,
    installedVersion: options.installed ?? '1.0.0',
    product: PRODUCT_ID,
    feed: PRIMARY,
    mirror: options.mirror ?? null,
    keys: [signer.publicKey],
    log: (message, detail) => logs.push(detail === undefined ? message : `${message}: ${JSON.stringify(detail)}`),
    ...options.deps,
  })
  return { manager, port, signer, fetched, served, states, logs, removed, hashes }
}

/** Serves the signature of an update file at the address the manager will read. */
export function serveSignature(
  h: Harness,
  url: string,
  outcome: UpdateCheckOutcome,
  channel: UpdateChannel = 'stable',
) {
  const info = outcome.updateInfo
  h.served.set(url, h.signer.signature(channel, info.version, info.path!, info.sha512!))
}

export function githubSignatureUrl(version: string, channel: UpdateChannel = 'stable'): string {
  return `https://github.com/Kyoonit/cubefolio/releases/download/v${version}/${CHANNEL_FILES[channel]}.sig`
}
