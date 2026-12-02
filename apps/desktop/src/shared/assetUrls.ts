// Addresses of the mas-asset:// protocol (wave 07, section 6.2; wave 08), shared by the window,
// which builds them, and the main process, which parses them before reading anything. Pure: no
// node, no electron. Three hosts, and nothing else:
//   mas-asset://collection/<collectionId>/<area>/<path>.png   an image of a collection folder
//   mas-asset://thumbnail/<collectionId>/<sha256>.png          its 128 px thumbnail (D-82)
//   mas-asset://session/<sessionId>/<path>.png                 a render of a running game session
// Every segment is checked; no query, no fragment, no credentials, no port.
import { ARCHIVE_DIR, CollectionIdSchema, LIBRARY_DIR, NEW_DIR, UPDATED_DIR } from '@mas/contracts'

export const ASSET_SCHEME = 'mas-asset'
export const ASSET_HOSTS = ['collection', 'thumbnail', 'session'] as const

/** Folders of a collection the window may read images from. */
export const ASSET_AREAS: readonly string[] = [LIBRARY_DIR, NEW_DIR, UPDATED_DIR, ARCHIVE_DIR]

/** A path segment: the characters of asset paths (`@` of entity cameras included), never first. */
const SEGMENT = /^[A-Za-z0-9_-][A-Za-z0-9._@-]*$/
const DOTS_ONLY = /^\.+$/
/** Windows device names, with or without an extension (`con`, `nul.png`, `lpt1.x`). */
const DEVICE_NAME = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)(\..*)?$/i
const SHA256 = /^[0-9a-f]{64}$/
const SESSION_ID = /^[A-Za-z0-9._-]{1,128}$/
const MAX_SEGMENTS = 32

export type ParsedAssetUrl =
  | {
      readonly ok: true
      readonly host: 'collection'
      readonly collectionId: string
      readonly area: string
      /** The area, then the path inside it. */
      readonly segments: readonly string[]
    }
  | { readonly ok: true; readonly host: 'thumbnail'; readonly collectionId: string; readonly sha256: string }
  | { readonly ok: true; readonly host: 'session'; readonly sessionId: string; readonly segments: readonly string[] }
  | { readonly ok: false; readonly status: 403; readonly reason: string }

function validSegment(part: string): boolean {
  return SEGMENT.test(part) && !DOTS_ONLY.test(part) && !DEVICE_NAME.test(part)
}

/** Checks the form of an address; reads nothing. */
export function parseAssetUrl(raw: string): ParsedAssetUrl {
  const refuse = (reason: string): ParsedAssetUrl => ({ ok: false, status: 403, reason })
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return refuse('not an address')
  }
  if (url.protocol !== `${ASSET_SCHEME}:`) return refuse('not a mas-asset address')
  if (url.username !== '' || url.password !== '' || url.port !== '') return refuse('credentials or port')
  if (url.search !== '' || url.hash !== '' || raw.includes('?') || raw.includes('#')) return refuse('query or fragment')
  const host = url.hostname
  if (!(ASSET_HOSTS as readonly string[]).includes(host)) return refuse(`unknown host: ${host}`)
  // The address as written, before URL normalises `..`, `.` and escapes away: it must already be clean.
  const prefix = `${ASSET_SCHEME}://${host}/`
  if (!raw.startsWith(prefix)) return refuse('not a canonical address')
  if (!raw.slice(prefix.length).split('/').every(validSegment)) return refuse('invalid path segment')
  const parts = url.pathname.split('/')
  if (parts.shift() !== '') return refuse('relative path')
  if (parts.length > MAX_SEGMENTS) return refuse('too many segments')
  for (const part of parts) {
    if (!validSegment(part)) return refuse('invalid path segment')
  }
  if (!(parts.at(-1) ?? '').endsWith('.png')) return refuse('not a PNG image')

  if (host === 'thumbnail') {
    if (parts.length !== 2) return refuse('a thumbnail is <collectionId>/<sha256>.png')
    const [collectionId, file] = parts as [string, string]
    if (!CollectionIdSchema.safeParse(collectionId).success) return refuse('invalid collection id')
    const sha256 = file.slice(0, -'.png'.length)
    if (!SHA256.test(sha256)) return refuse('invalid image fingerprint')
    return { ok: true, host, collectionId, sha256 }
  }
  if (host === 'session') {
    if (parts.length < 2) return refuse('too short: <sessionId>/<path>')
    const [sessionId, ...rest] = parts as [string, ...string[]]
    if (!SESSION_ID.test(sessionId)) return refuse('invalid session id')
    return { ok: true, host, sessionId, segments: rest }
  }
  if (parts.length < 3) return refuse('too short: <collectionId>/<area>/<path>')
  const [collectionId, area, ...rest] = parts as [string, string, ...string[]]
  if (!CollectionIdSchema.safeParse(collectionId).success) return refuse('invalid collection id')
  if (!ASSET_AREAS.includes(area)) return refuse(`not an image folder: ${area}`)
  return { ok: true, host: 'collection', collectionId, area, segments: [area, ...rest] }
}

/** Splits a relative path with `/`; null when a segment would be refused by the parser. */
function segmentsOf(relativePath: string): string[] | null {
  const parts = relativePath.split('/')
  if (parts.length === 0 || parts.length > MAX_SEGMENTS - 2) return null
  return parts.every(validSegment) ? parts : null
}

/**
 * The address of an image of a collection: `area` is LIBRARY, NEW, UPDATED or ARCHIVE, `path` is
 * relative to that folder (for NEW, UPDATED and ARCHIVE it starts with the version folder). Null
 * when the parser would refuse it.
 */
export function collectionImageUrl(collectionId: string, area: string, path: string): string | null {
  if (!CollectionIdSchema.safeParse(collectionId).success || !ASSET_AREAS.includes(area)) return null
  const parts = segmentsOf(path)
  if (parts === null || !path.endsWith('.png')) return null
  return `${ASSET_SCHEME}://collection/${collectionId}/${area}/${parts.join('/')}`
}

/** The address of the thumbnail of an image, by its fingerprint; null when it would be refused. */
export function thumbnailUrl(collectionId: string, sha256: string): string | null {
  if (!CollectionIdSchema.safeParse(collectionId).success || !SHA256.test(sha256)) return null
  return `${ASSET_SCHEME}://thumbnail/${collectionId}/${sha256}.png`
}

/** The address of a render written by a game session (studio); null when it would be refused. */
export function sessionImageUrl(sessionId: string, file: string): string | null {
  if (!SESSION_ID.test(sessionId) || !validSegment(sessionId)) return null
  const parts = segmentsOf(file)
  if (parts === null || !file.endsWith('.png')) return null
  return `${ASSET_SCHEME}://session/${sessionId}/${parts.join('/')}`
}
