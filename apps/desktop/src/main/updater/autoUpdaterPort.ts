// The real electron-updater behind the UpdaterPort of the manager (wave 10, section 6.5). Not
// unit tested (it needs Electron); the local update test build exercises it end to end.
//
// Install and restart (NsisUpdater/BaseUpdater, electron-updater 6.8): quitAndInstall(true, true)
// spawns the installer detached with `--updated /S --force-run`, then asks the application to quit;
// the installer waits for this process to be gone. The manager stops the engine BEFORE calling it
// (prepareQuit), so the quit that follows has nothing left to wait for.
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { createReadStream } from 'node:fs'
import { get as httpGet } from 'node:http'
import { get as httpsGet } from 'node:https'
import updater from 'electron-updater'
import { FetchError, type UpdateCheckOutcome, type UpdaterPort } from './updateManager.ts'

const { autoUpdater } = updater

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
        reject(new FetchError(`HTTP ${status}`, status))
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

function isLocal(host: string): boolean {
  return host === '127.0.0.1' || host === 'localhost'
}

export function createAutoUpdaterPort(log: (message: string, detail?: unknown) => void): UpdaterPort {
  autoUpdater.autoDownload = false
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
      const files = await autoUpdater.downloadUpdate()
      const file = files[0]
      if (file === undefined) throw new Error('the update was downloaded to no file')
      return file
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
    setAutoInstallOnQuit(value) {
      autoUpdater.autoInstallOnAppQuit = value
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
