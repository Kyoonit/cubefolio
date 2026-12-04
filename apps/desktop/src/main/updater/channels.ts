// Where the updates come from and how the channels map onto electron-updater (wave 10, D-13):
// `stable` reads latest.yml, `beta` reads beta.yml and accepts pre-releases; a downgrade is never
// allowed, so leaving beta for stable waits for a stable version above the installed one.
// Wave U2: the repository is written in product.ts only (PRODUCT.releases, releaseAssetUrl), and
// an optional mirror (PRODUCT.updateMirror, decision T-3) can serve the same signed files.
import { CHANNEL_FILES, SIGNATURE_SUFFIX, type UpdateChannel } from '@mas/contracts'
import { PRODUCT, releaseAssetUrl } from '../../shared/product.ts'

export type FeedSource =
  | { readonly kind: 'github'; readonly owner: string; readonly repo: string }
  | { readonly kind: 'generic'; readonly url: string }

/** A local test of the updates, from the build constant __MAS_UPDATE_TEST__ once checked. */
export interface UpdateTestConfig {
  readonly publicKeys: readonly string[]
  /** http://127.0.0.1:<port>/ or http://localhost:<port>/, with a trailing slash. */
  readonly feedUrl: string
  /** Wave U2: an optional local mirror (same rule as feedUrl), so that a trial exercises the fallback. */
  readonly mirrorUrl: string | null
}

const PUBLIC_KEY = /^[A-Za-z0-9+/]{43}=$/

/** A local http address with a trailing slash; null when it is not one. */
function localFeedUrl(value: string): string | null {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }
  const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost'
  if (url.protocol !== 'http:' || !local || url.username !== '' || url.password !== '') return null
  return url.href.endsWith('/') ? url.href : `${url.href}/`
}

/** The test configuration when it is well formed and local; null (and a log line) otherwise. */
export function parseUpdateTestConfig(
  raw: unknown,
  log?: (message: string, detail?: unknown) => void,
): UpdateTestConfig | null {
  const refuse = (why: string): null => {
    log?.(`the update test configuration is ignored: ${why}`)
    return null
  }
  if (raw === null || raw === undefined) return null
  if (typeof raw !== 'object') return refuse('not an object')
  const { publicKeys, feedUrl, mirrorUrl } = raw as { publicKeys?: unknown; feedUrl?: unknown; mirrorUrl?: unknown }
  if (!Array.isArray(publicKeys) || publicKeys.length === 0) return refuse('no public key')
  if (!publicKeys.every((key) => typeof key === 'string' && PUBLIC_KEY.test(key))) {
    return refuse('a public key is malformed')
  }
  if (typeof feedUrl !== 'string') return refuse('no feed address')
  const feed = localFeedUrl(feedUrl)
  if (feed === null) return refuse('the feed must be http on 127.0.0.1 or localhost')
  let mirror: string | null = null
  if (mirrorUrl !== undefined && mirrorUrl !== null) {
    mirror = typeof mirrorUrl === 'string' ? localFeedUrl(mirrorUrl) : null
    if (mirror === null) return refuse('the mirror must be http on 127.0.0.1 or localhost')
  }
  return { publicKeys: [...(publicKeys as string[])], feedUrl: feed, mirrorUrl: mirror }
}

/**
 * The feed of the build: the test one when there is one, the public releases repository otherwise
 * (PRODUCT.releases, the one place the repository is written).
 */
export function feedSource(test: UpdateTestConfig | null): FeedSource {
  return test === null
    ? { kind: 'github', owner: PRODUCT.releases.owner, repo: PRODUCT.releases.repo }
    : { kind: 'generic', url: test.feedUrl }
}

/**
 * The mirror of the build (wave U2, T-3): a test build's `mirrorUrl` (a test build never reads the
 * product's mirror), otherwise PRODUCT.updateMirror. '' is no mirror; anything but an https address
 * without credentials, query or fragment that ends with `/` is ignored with a log line.
 */
export function mirrorSource(
  test: UpdateTestConfig | null,
  configured: string,
  log?: (message: string, detail?: unknown) => void,
): FeedSource | null {
  if (test !== null) return test.mirrorUrl === null ? null : { kind: 'generic', url: test.mirrorUrl }
  if (configured === '') return null
  let url: URL | null
  try {
    url = new URL(configured)
  } catch {
    url = null
  }
  if (
    url === null ||
    url.protocol !== 'https:' ||
    url.username !== '' ||
    url.password !== '' ||
    url.search !== '' ||
    url.hash !== '' ||
    !configured.endsWith('/') ||
    !url.href.endsWith('/')
  ) {
    log?.('the update mirror is ignored: it must be an https address ending with / and without credentials')
    return null
  }
  return { kind: 'generic', url: url.href }
}

export interface ChannelSettings {
  /** The `channel` of electron-updater: the update file it reads is <channel>.yml. */
  readonly electronChannel: 'latest' | 'beta'
  readonly allowPrerelease: boolean
  readonly allowDowngrade: false
}

export function channelSettings(channel: UpdateChannel): ChannelSettings {
  return channel === 'beta'
    ? { electronChannel: 'beta', allowPrerelease: true, allowDowngrade: false }
    : { electronChannel: 'latest', allowPrerelease: false, allowDowngrade: false }
}

/**
 * Address of the signature of the update file of a version on a channel: beside the update file
 * on a generic feed (test feed, mirror), an asset of the version's GitHub release otherwise. The
 * GitHub feed's repository is PRODUCT.releases (releaseAssetUrl), the one place it is written.
 */
export function signatureUrl(feed: FeedSource, channel: UpdateChannel, version: string): string {
  const file = `${CHANNEL_FILES[channel]}${SIGNATURE_SUFFIX}`
  if (feed.kind === 'generic') return `${feed.url}${file}`
  return releaseAssetUrl(version, file)
}
