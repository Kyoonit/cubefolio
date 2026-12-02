// Where the updates come from and how the channels map onto electron-updater (wave 10, D-13):
// `stable` reads latest.yml, `beta` reads beta.yml and accepts pre-releases; a downgrade is never
// allowed, so leaving beta for stable waits for a stable version above the installed one.
import { CHANNEL_FILES, SIGNATURE_SUFFIX, type UpdateChannel } from '@mas/contracts'

export type FeedSource =
  | { readonly kind: 'github'; readonly owner: string; readonly repo: string }
  | { readonly kind: 'generic'; readonly url: string }

/** A local test of the updates, from the build constant __MAS_UPDATE_TEST__ once checked. */
export interface UpdateTestConfig {
  readonly publicKeys: readonly string[]
  /** http://127.0.0.1:<port>/ or http://localhost:<port>/, with a trailing slash. */
  readonly feedUrl: string
}

const PUBLIC_KEY = /^[A-Za-z0-9+/]{43}=$/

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
  const { publicKeys, feedUrl } = raw as { publicKeys?: unknown; feedUrl?: unknown }
  if (!Array.isArray(publicKeys) || publicKeys.length === 0) return refuse('no public key')
  if (!publicKeys.every((key) => typeof key === 'string' && PUBLIC_KEY.test(key))) {
    return refuse('a public key is malformed')
  }
  if (typeof feedUrl !== 'string') return refuse('no feed address')
  let url: URL
  try {
    url = new URL(feedUrl)
  } catch {
    return refuse('the feed address is not an address')
  }
  const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost'
  if (url.protocol !== 'http:' || !local || url.username !== '' || url.password !== '') {
    return refuse('the feed must be http on 127.0.0.1 or localhost')
  }
  return { publicKeys: [...(publicKeys as string[])], feedUrl: url.href.endsWith('/') ? url.href : `${url.href}/` }
}

/** The feed of the build: the test one when there is one, the public releases repository otherwise. */
export function feedSource(
  test: UpdateTestConfig | null,
  releases: { readonly owner: string; readonly repo: string },
): FeedSource {
  return test === null
    ? { kind: 'github', owner: releases.owner, repo: releases.repo }
    : { kind: 'generic', url: test.feedUrl }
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

/** Address of the signature of the update file of a version on a channel. */
export function signatureUrl(feed: FeedSource, channel: UpdateChannel, version: string): string {
  const file = `${CHANNEL_FILES[channel]}${SIGNATURE_SUFFIX}`
  if (feed.kind === 'generic') return `${feed.url}${file}`
  return `https://github.com/${feed.owner}/${feed.repo}/releases/download/v${version}/${file}`
}
