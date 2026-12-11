// Downloads of an agents pack (D-247): the files of the release of this application's version only,
// from an allow-list of hosts checked on the first address and on every redirect hop, as the
// engine's downloads are (assertUrlOnHosts of @mas/core/hosts). Redirects are followed by hand,
// never by the HTTP client; a hop to any other host is refused before it is contacted. Sizes are
// bounded before and while reading, and so is time: a request idle for PACK_IDLE_TIMEOUT_MS is cut,
// and so is a file still not complete at its deadline (packDeadlineMs: a server that trickles bytes is
// never idle, yet never keeps an installation going for ever). A local test build reads its test feed instead: only the exact
// origin of that feed, on this computer (channels.ts, parseUpdateTestConfig).
import { get as httpGet, type IncomingMessage } from 'node:http'
import { get as httpsGet } from 'node:https'
import { assertUrlOnHosts, DisallowedHostError } from '@mas/core/hosts'
import { releaseAssetUrl } from '../../shared/product.ts'
import type { FeedSource } from '../updater/channels.ts'

/**
 * GitHub's hosts for a release asset: the release download address, then the storage it redirects
 * to (release-assets.githubusercontent.com since 2025, objects.githubusercontent.com before). Exact
 * names only; a suffix match would accept any subdomain.
 */
export const AGENT_PACK_HOSTS: ReadonlySet<string> = new Set([
  'github.com',
  'release-assets.githubusercontent.com',
  'objects.githubusercontent.com',
])

/** Redirect hops followed for one file; the sixth is refused. */
export const MAX_PACK_REDIRECTS = 5
/** A request that receives nothing for this long is cut. */
export const PACK_IDLE_TIMEOUT_MS = 30_000
/** Every file has at least this long, redirects included... */
export const PACK_DEADLINE_BASE_MS = 60_000
/** ...plus the time its largest allowed size takes at this rate (32 KiB/s: about 35 min for 64 MiB). */
export const PACK_MIN_BYTES_PER_SECOND = 32 * 1024

/** The time one file of at most `maxBytes` may take in all, from its first request to its last byte. */
export function packDeadlineMs(maxBytes: number): number {
  return PACK_DEADLINE_BASE_MS + Math.ceil((maxBytes / PACK_MIN_BYTES_PER_SECOND) * 1000)
}

export interface PackFetchTimes {
  /** Default PACK_IDLE_TIMEOUT_MS. */
  readonly idleMs?: number
  /** Default packDeadlineMs(maxBytes). */
  readonly deadlineMs?: number
}

export type PackFetchFailure = 'network' | 'not-found' | 'host' | 'too-large'

export class PackFetchError extends Error {
  readonly kind: PackFetchFailure
  readonly status: number | null

  constructor(kind: PackFetchFailure, message: string, status: number | null = null) {
    super(message)
    this.name = 'PackFetchError'
    this.kind = kind
    this.status = status
  }
}

/** Where the files of the pack of one version are, and which addresses may be contacted for them. */
export interface PackSource {
  /** The address of a file of the pack (agents.json, its .sig, a jar). */
  urlOf(file: string): string
  /** The parsed address when it may be contacted; throws DisallowedHostError otherwise. */
  allow(url: string): URL
}

function isLocalHost(host: string): boolean {
  return host === '127.0.0.1' || host === 'localhost'
}

/**
 * The pack of `version`: on GitHub, the assets of the release `v<version>` (PRODUCT.releases); on a
 * local test feed, its files at the feed's root, from that origin only. A generic feed that is not a
 * local http one is refused: production builds read GitHub only, never a mirror, for agents.
 */
export function packSource(feed: FeedSource, version: string): PackSource {
  if (feed.kind === 'github') {
    return {
      urlOf: (file) => releaseAssetUrl(version, file),
      allow: (url) => assertUrlOnHosts(url, AGENT_PACK_HOSTS, 'a host of GitHub releases'),
    }
  }
  const base = new URL(feed.url)
  if (base.protocol !== 'http:' || !isLocalHost(base.hostname) || base.username !== '' || base.password !== '') {
    throw new Error('agents packs are read from GitHub, or from a local test feed only')
  }
  return {
    urlOf: (file) => new URL(encodeURIComponent(file), base).href,
    allow: (url) => {
      let parsed: URL
      try {
        parsed = new URL(url)
      } catch {
        throw new DisallowedHostError(url, `Refusing to contact ${JSON.stringify(url)}: not a valid URL`)
      }
      if (parsed.origin !== base.origin || parsed.username !== '' || parsed.password !== '') {
        throw new DisallowedHostError(url, `Refusing to contact ${parsed.host}: not the test feed ${base.host}`)
      }
      return parsed
    },
  }
}

type Answer =
  | { readonly kind: 'redirect'; readonly location: string; readonly status: number }
  | { readonly kind: 'body'; readonly body: Buffer }

function getOnce(url: URL, maxBytes: number, idleMs: number, deadline: number, deadlineMs: number): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const late = () =>
      new PackFetchError('network', `the download took longer than ${String(Math.round(deadlineMs / 1000))} s: cut`)
    const left = deadline - Date.now()
    if (left <= 0) {
      reject(late())
      return
    }
    const get = url.protocol === 'https:' ? httpsGet : httpGet
    const request = get(url, { headers: { 'user-agent': 'Cubefolio', accept: '*/*' } }, (response: IncomingMessage) => {
      const status = response.statusCode ?? 0
      const location = response.headers.location
      if ([301, 302, 303, 307, 308].includes(status)) {
        response.resume()
        if (location === undefined)
          reject(new PackFetchError('network', `HTTP ${String(status)} without an address`, status))
        else resolve({ kind: 'redirect', location, status })
        return
      }
      if (status === 404) {
        response.resume()
        reject(new PackFetchError('not-found', 'HTTP 404', status))
        return
      }
      if (status < 200 || status >= 300) {
        response.resume()
        reject(new PackFetchError('network', `HTTP ${String(status)}`, status))
        return
      }
      const declared = Number(response.headers['content-length'])
      if (Number.isFinite(declared) && declared > maxBytes) {
        request.destroy(new PackFetchError('too-large', `the file is larger than ${String(maxBytes)} bytes`))
        return
      }
      const chunks: Buffer[] = []
      let size = 0
      response.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > maxBytes)
          request.destroy(new PackFetchError('too-large', `the file is larger than ${String(maxBytes)} bytes`))
        else chunks.push(chunk)
      })
      response.on('end', () => {
        if (!response.complete) reject(new PackFetchError('network', 'the connection was cut'))
        else resolve({ kind: 'body', body: Buffer.concat(chunks) })
      })
      response.on('error', (error) =>
        reject(error instanceof PackFetchError ? error : new PackFetchError('network', error.message)),
      )
    })
    request.setTimeout(idleMs, () => request.destroy(new PackFetchError('network', 'the request timed out')))
    const timer = setTimeout(() => request.destroy(late()), left)
    request.on('close', () => clearTimeout(timer))
    request.on('error', (error) =>
      reject(error instanceof PackFetchError ? error : new PackFetchError('network', error.message)),
    )
  })
}

/**
 * The bytes of one file of the pack, at most `maxBytes`, within its deadline. Every address, the
 * first included, passes `source.allow` before it is contacted. Throws PackFetchError: `not-found`
 * (HTTP 404), `host` (an address outside the allow-list), `too-large`, `network` (anything else,
 * an idle request and a missed deadline included).
 */
export async function fetchPackFile(
  source: PackSource,
  file: string,
  maxBytes: number,
  times: PackFetchTimes = {},
): Promise<Buffer> {
  const idleMs = times.idleMs ?? PACK_IDLE_TIMEOUT_MS
  const deadlineMs = times.deadlineMs ?? packDeadlineMs(maxBytes)
  const deadline = Date.now() + deadlineMs
  let current = source.urlOf(file)
  for (let hop = 0; ; hop++) {
    let url: URL
    try {
      url = source.allow(current)
    } catch (error) {
      const message = error instanceof DisallowedHostError ? error.message : `Refusing to contact ${current}`
      throw new PackFetchError('host', message)
    }
    const answer = await getOnce(url, maxBytes, idleMs, deadline, deadlineMs)
    if (answer.kind === 'body') return answer.body
    if (hop >= MAX_PACK_REDIRECTS)
      throw new PackFetchError('network', `more than ${String(MAX_PACK_REDIRECTS)} redirects`)
    try {
      current = new URL(answer.location, url).href
    } catch {
      throw new PackFetchError('host', `Refusing to follow a redirect to ${JSON.stringify(answer.location)}`)
    }
  }
}
