// The real electron-updater behind the UpdaterPort of the manager (wave 10, section 6.5). Not
// unit tested (it needs Electron); the local update test build exercises it end to end.
//
// Install and restart (NsisUpdater/BaseUpdater, electron-updater 6.8): quitAndInstall(true, true)
// spawns the installer detached with `--updated /S --force-run`, then asks the application to quit;
// the installer waits for this process to be gone. The manager stops the engine BEFORE calling it
// (prepareQuit), so the quit that follows has nothing left to wait for.
//
// Cancelling (wave U2, the download watchdog): each download gets its own CancellationToken.
// cancel() aborts its requests; AppUpdater.executeDownload then deletes the temporary file, emits
// update-cancelled and rejects with a CancellationError, and AppUpdater.downloadUpdate sets its
// downloadPromise back to null in a finally before our await sees the rejection, so the next
// downloadUpdate() call is a real new download, not the cancelled one joined again.
//
// Install at exit (wave U2, D-147): autoInstallOnAppQuit is never turned on, so electron-updater adds
// no quit handler of its own; installAtQuit() makes the call that handler would make, install(true,
// false) (silent, the application not run after), from the manager's `quit` listener, after the
// second SHA-512 check and the marker.
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { createReadStream } from 'node:fs'
import { get as httpGet } from 'node:http'
import { get as httpsGet } from 'node:https'
import updater, { type BaseUpdater } from 'electron-updater'
import { FetchError, KEPT_HEADERS } from './updateErrors.ts'
import type { UpdateCheckOutcome, UpdaterPort } from './updateManager.ts'

const { autoUpdater, CancellationToken } = updater

/** Text of a small file, following a few redirects (GitHub release assets redirect to a CDN). */
export function fetchText(url: string, redirects = 5, limitBytes = 64 * 1024): Promise<string> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocal(parsed.hostname))) {
      reject(new FetchError(`refused address: ${parsed.protocol}`))
      return
    }
    const request = (parsed.protocol === 'https:' ? httpsGet : httpGet)(parsed, { timeout: 30_000 }, (response) => {
      const status = response.statusCode ?? 0
      if ([301, 302, 303, 307, 308].includes(status) && response.headers.location !== undefined && redirects > 0) {
        response.resume()
        fetchText(new URL(response.headers.location, parsed).href, redirects - 1, limitBytes).then(resolve, reject)
        return
      }
      if (status < 200 || status >= 300) {
        response.resume()
        reject(new FetchError(`HTTP ${status}`, status, keptHeaders(response.headers)))
        return
      }
      const chunks: Buffer[] = []
      let size = 0
      response.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > limitBytes) request.destroy(new FetchError('the answer is too large'))
        else chunks.push(chunk)
      })
      response.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
      response.on('error', reject)
    })
    request.on('timeout', () => request.destroy(new FetchError('request timed out')))
    request.on('error', reject)
  })
}

/** The headers a rate limit is read from (Retry-After, x-ratelimit-*), lower-cased. */
function keptHeaders(headers: Readonly<Record<string, string | string[] | undefined>>): Record<string, string> {
  const kept: Record<string, string> = {}
  for (const name of KEPT_HEADERS) {
    const value = headers[name]
    const first = Array.isArray(value) ? value[0] : value
    if (first !== undefined) kept[name] = first
  }
  return kept
}

function isLocal(host: string): boolean {
  return host === '127.0.0.1' || host === 'localhost'
}

export function createAutoUpdaterPort(log: (message: string, detail?: unknown) => void): UpdaterPort {
  autoUpdater.autoDownload = false
  // Always off (wave U2, D-147): with it on while a download ends, electron-updater adds a quit
  // handler that installs without the second SHA-512 check and without the marker.
  autoUpdater.autoInstallOnAppQuit = false
  autoUpdater.autoRunAppAfterInstall = true
  autoUpdater.allowDowngrade = false
  autoUpdater.logger = {
    info: (message?: unknown) => log(`[updater] ${String(message)}`),
    warn: (message?: unknown) => log(`[updater] ${String(message)}`),
    error: (message?: unknown) => log(`[updater] ${String(message)}`),
  }
  // An `error` event without a listener would throw; the manager reads the rejected promises.
  autoUpdater.on('error', (error: Error) => log('[updater] error', error.message))

  /** The token of the download in progress; null between downloads. */
  let downloadToken: InstanceType<typeof CancellationToken> | null = null

  return {
    configure({ feed, electronChannel, allowPrerelease }) {
      if (feed.kind === 'github') {
        autoUpdater.setFeedURL({ provider: 'github', owner: feed.owner, repo: feed.repo, private: false })
      } else {
        autoUpdater.setFeedURL({ provider: 'generic', url: feed.url })
      }
      // The setter turns allowDowngrade on: it is set back off right after (never a downgrade).
      autoUpdater.channel = electronChannel
      autoUpdater.allowDowngrade = false
      autoUpdater.allowPrerelease = allowPrerelease
    },
    async checkForUpdates(): Promise<UpdateCheckOutcome | null> {
      const result = await autoUpdater.checkForUpdates()
      if (result === null) return null
      return { isUpdateAvailable: result.isUpdateAvailable, updateInfo: result.updateInfo }
    },
    async downloadUpdate() {
      const token = new CancellationToken()
      downloadToken = token
      let files: string[]
      try {
        files = await autoUpdater.downloadUpdate(token)
      } finally {
        if (downloadToken === token) downloadToken = null
      }
      const file = files[0]
      if (file === undefined) throw new Error('the update was downloaded to no file')
      return file
    },
    cancelDownload() {
      downloadToken?.cancel()
    },
    onProgress(listener) {
      autoUpdater.on('download-progress', (progress) =>
        listener({
          transferred: progress.transferred,
          total: progress.total,
          bytesPerSecond: progress.bytesPerSecond,
        }),
      )
    },
    installAtQuit() {
      // electron-updater's own quit handler is never added (autoInstallOnAppQuit stays false); this
      // is the call it would make, from our `quit` listener, once the file was checked again.
      // On Windows autoUpdater is an NsisUpdater, a BaseUpdater; its type is the wider AppUpdater.
      const installer = autoUpdater as unknown as Partial<Pick<BaseUpdater, 'install'>>
      return typeof installer.install === 'function' ? installer.install.call(autoUpdater, true, false) : false
    },
    quitAndInstall() {
      autoUpdater.quitAndInstall(true, true)
    },
  }
}

/** SHA-512 of a file in base64, streamed. */
export async function sha512OfFile(file: string): Promise<string> {
  const hash = createHash('sha512')
  const stream = createReadStream(file)
  stream.on('data', (chunk) => hash.update(chunk))
  await once(stream, 'end')
  return hash.digest('base64')
}
