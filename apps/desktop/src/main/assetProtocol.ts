// The mas-asset:// protocol (wave 07, section 6.2; wave 08): the window shows images through three
// hosts and nothing else (shared/assetUrls.ts parses the address before anything is read):
//   collection  an image of LIBRARY, NEW, UPDATED or ARCHIVE of a collection folder (`paths.folder`);
//   thumbnail   the 128 px thumbnail of an image, made by the engine (`thumbnails.ensure`) and read
//               only inside `<data>/thumbnails/`; 404 when its image is missing or no longer current;
//   session     a render of a game session (`paths.session`), read only inside `<data>/sessions/`.
// Each path is checked segment by segment, then followed through links (realpath) and kept inside
// its folder; only PNG files are served. Pure and injected, so the tests run it on real folders
// without Electron.
//
// CORS: the comparator reads the pixels of two images in a canvas; an image of another origin
// taints the canvas unless it is loaded with crossOrigin="anonymous" and answered with an
// Access-Control-Allow-Origin header for the page. The scheme is registered `corsEnabled`
// (ASSET_PRIVILEGES) and a response carries that header only for the origins of the window
// (`file://` pages, sent as `null` or `file://`, and the development server); any other origin gets
// the image without it, so its pixels stay unreadable there. The page's CSP already allows
// `img-src mas-asset:` (contentSecurityPolicy.ts) and security.ts lets the scheme through.
import { realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import { DATA_SUBFOLDERS } from '@mas/core/paths'
import { safeJoinReal, SafePathError } from '@mas/core/safePath'
import { ASSET_AREAS, ASSET_SCHEME, parseAssetUrl } from '../shared/assetUrls.ts'

export { ASSET_SCHEME }

/** Registered before `ready`: like https (standard, secure), and CORS for the canvas of the comparator. */
export const ASSET_PRIVILEGES = { standard: true, secure: true, corsEnabled: true } as const

/** The folders of the data folder the protocol reads, named once in @mas/core/paths. */
export const DATA_THUMBNAILS_DIR = DATA_SUBFOLDERS.thumbnails
export const DATA_SESSIONS_DIR = DATA_SUBFOLDERS.sessions

/** The origins of the window's own pages: a file:// page sends `null` (or `file://`). */
export function windowOrigins(devServerOrigin: string | null): string[] {
  return ['null', 'file://', ...(devServerOrigin === null ? [] : [devServerOrigin])]
}

export type AssetStatus = 200 | 403 | 404 | 503

export interface AssetResolverDeps {
  /** The folder of a collection; null when the library has no such collection. */
  readonly collectionFolder: (collectionId: string) => Promise<string | null>
  /** The file of a ready thumbnail; null when its image is missing or no longer current. */
  readonly thumbnail?: (collectionId: string, sha256: string) => Promise<string | null>
  /** The folder of a game session; null when there is none. */
  readonly sessionFolder?: (sessionId: string) => Promise<string | null>
  /** The data folder: thumbnails and sessions are read only inside it. */
  readonly dataDir?: string
  readonly isFile?: (file: string) => Promise<boolean>
}

export type ResolvedAsset =
  { readonly status: 200; readonly file: string } | { readonly status: 403 | 404 | 503; readonly reason: string }

/** Thrown by a lookup when the engine cannot answer (starting, restarting, crashed). */
export class AssetEngineUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AssetEngineUnavailableError'
  }
}

type Refusal = Extract<ResolvedAsset, { status: 403 | 404 | 503 }>

/** Asks a lookup of the engine: 503 while the engine is away, 404 for any other failure. */
async function lookUp(ask: () => Promise<string | null>, what: string): Promise<string | Refusal> {
  try {
    const found = await ask()
    if (found === null || !path.isAbsolute(found)) return { status: 404, reason: `unknown ${what}` }
    return found
  } catch (error) {
    if (error instanceof AssetEngineUnavailableError) return { status: 503, reason: error.message }
    return { status: 404, reason: `${what} unknown` }
  }
}

/** True when `file` is `folder` itself or outside it. */
function outside(folder: string, file: string): boolean {
  const relative = path.relative(folder, file)
  return relative === '' || relative.startsWith('..') || path.isAbsolute(relative)
}

async function checkedFile(file: string, deps: AssetResolverDeps): Promise<ResolvedAsset> {
  const isFile = deps.isFile ?? (async (candidate: string) => (await stat(candidate)).isFile())
  try {
    if (!(await isFile(file))) return { status: 404, reason: 'not a file' }
  } catch {
    return { status: 404, reason: 'no such image' }
  }
  return { status: 200, file }
}

/**
 * `segments` joined to `folder` by the safe join of core (CLAUDE.md, section 4): lexical checks,
 * then links followed; the real file must stay inside the real folder (and `within`, when given).
 */
async function insideFolder(
  folder: string,
  segments: readonly string[],
  what: string,
  within: string | null,
): Promise<{ readonly real: string; readonly relative: string } | Refusal> {
  let realFolder: string
  let realFile: string
  try {
    realFolder = await realpath(folder)
    realFile = await safeJoinReal(folder, ...segments)
  } catch (error) {
    if (error instanceof SafePathError) return { status: 403, reason: `the path leads outside the ${what}` }
    return { status: 404, reason: 'no such image' }
  }
  if (outside(realFolder, realFile)) return { status: 403, reason: `the path leads outside the ${what}` }
  if (within !== null) {
    let realWithin: string
    try {
      realWithin = await realpath(within)
    } catch {
      return { status: 404, reason: `no ${what} folder` }
    }
    if (outside(realWithin, realFolder)) return { status: 403, reason: `the ${what} is outside the data folder` }
  }
  if (!realFile.endsWith('.png')) return { status: 403, reason: 'not a PNG image' }
  return { real: realFile, relative: path.relative(realFolder, realFile) }
}

/** Resolves an address to the real path of an image inside its folder. */
export async function resolveAsset(raw: string, deps: AssetResolverDeps): Promise<ResolvedAsset> {
  const parsed = parseAssetUrl(raw)
  if (!parsed.ok) return parsed

  if (parsed.host === 'collection') {
    const folder = await lookUp(() => deps.collectionFolder(parsed.collectionId), 'collection')
    if (typeof folder !== 'string') return folder
    const found = await insideFolder(folder, parsed.segments, 'collection', null)
    if ('status' in found) return found
    const [area] = found.relative.split(path.sep)
    if (area === undefined || !ASSET_AREAS.includes(area)) {
      return { status: 403, reason: 'the path leads to something other than an image of the collection' }
    }
    return checkedFile(found.real, deps)
  }

  if (deps.dataDir === undefined || !path.isAbsolute(deps.dataDir)) {
    return { status: 404, reason: 'no data folder' }
  }

  if (parsed.host === 'thumbnail') {
    const ask = deps.thumbnail
    if (ask === undefined) return { status: 404, reason: 'no thumbnails' }
    const file = await lookUp(() => ask(parsed.collectionId, parsed.sha256), 'thumbnail')
    if (typeof file !== 'string') return file
    if (path.basename(file) !== `${parsed.sha256}.png`) return { status: 403, reason: 'not the thumbnail asked for' }
    const root = path.join(deps.dataDir, DATA_THUMBNAILS_DIR)
    let realRoot: string
    let realFile: string
    try {
      realRoot = await realpath(root)
      realFile = await realpath(file)
    } catch {
      return { status: 404, reason: 'no such thumbnail' }
    }
    if (outside(realRoot, realFile) || !realFile.endsWith('.png')) {
      return { status: 403, reason: 'the thumbnail is outside the thumbnails folder' }
    }
    return checkedFile(realFile, deps)
  }

  const ask = deps.sessionFolder
  if (ask === undefined) return { status: 404, reason: 'no sessions' }
  const folder = await lookUp(() => ask(parsed.sessionId), 'session')
  if (typeof folder !== 'string') return folder
  const found = await insideFolder(folder, parsed.segments, 'session', path.join(deps.dataDir, DATA_SESSIONS_DIR))
  if ('status' in found) return found
  return checkedFile(found.real, deps)
}

export interface AssetHandlerDeps extends AssetResolverDeps {
  readonly readFile: (file: string) => Promise<Uint8Array<ArrayBuffer>>
  /** Origins that may read the pixels (Access-Control-Allow-Origin); none by default. */
  readonly allowedOrigins?: readonly string[]
  readonly log?: (message: string) => void
}

/** The protocol handler given to protocol.handle: a PNG, or an empty 403, 404 or 503. */
export function createAssetHandler(deps: AssetHandlerDeps): (request: Request) => Promise<Response> {
  const allowed = new Set(deps.allowedOrigins ?? [])
  return async (request) => {
    const origin = request.headers.get('origin')
    const cors: Record<string, string> =
      origin !== null && allowed.has(origin) ? { 'access-control-allow-origin': origin, vary: 'Origin' } : {}
    const empty = (status: number) => new Response(null, { status, headers: { 'cache-control': 'no-store', ...cors } })
    if (request.method !== 'GET') return empty(403)
    const resolved = await resolveAsset(request.url, deps)
    if (resolved.status !== 200) {
      deps.log?.(`mas-asset ${resolved.status}: ${resolved.reason}`)
      return empty(resolved.status)
    }
    try {
      const body = await deps.readFile(resolved.file)
      return new Response(body, {
        status: 200,
        headers: {
          'content-type': 'image/png',
          'cache-control': 'no-cache',
          'x-content-type-options': 'nosniff',
          ...cors,
        },
      })
    } catch {
      return empty(404)
    }
  }
}
