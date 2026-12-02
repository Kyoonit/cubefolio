// Security settings of the window (wave 07, section 6.2; SECURITY.md, "Application window"):
// isolated and sandboxed renderer, no navigation, no new window, no permission but writing text to
// the clipboard, no download, and no request leaving the application (its own files, mas-asset://,
// and in development Vite's server and the developer tools).
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Session, WebContents, WebPreferences } from 'electron'
import { allowedEntries } from './appPaths.ts'

/** The webPreferences of the main window. `devTools` only in development. */
export function windowWebPreferences(preload: string, dev: boolean): WebPreferences {
  return {
    preload,
    contextIsolation: true,
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false,
    sandbox: true,
    webSecurity: true,
    allowRunningInsecureContent: false,
    webviewTag: false,
    navigateOnDragDrop: false,
    experimentalFeatures: false,
    enableWebSQL: false,
    spellcheck: false,
    safeDialogs: true,
    devTools: dev,
  }
}

export interface RequestPolicy {
  /** out/renderer: the only folder the window may load files from. */
  readonly rendererDir: string
  /** Vite's development server (`http://localhost:5173`); null outside `npm run dev`. */
  readonly devServerOrigin: string | null
  /** A development build with the developer tools: their devtools:// pages may load. */
  readonly devTools: boolean
}

/** Schemes that never leave the computer: inline data and the image protocol. */
const LOCAL_SCHEMES = new Set(['data:', 'blob:', 'mas-asset:'])
/** The developer tools, in a development build only (audit of wave 07, #11). */
const DEVTOOLS_SCHEME = 'devtools:'

function isInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate)
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
}

/** Whether a request of the window may go through. Everything remote is refused. */
export function isAllowedRequest(raw: string, policy: RequestPolicy): boolean {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return false
  }
  if (LOCAL_SCHEMES.has(url.protocol)) return true
  if (url.protocol === DEVTOOLS_SCHEME) return policy.devTools
  if (url.protocol === 'file:') {
    try {
      return isInside(path.resolve(policy.rendererDir), path.resolve(fileURLToPath(url)))
    } catch {
      return false
    }
  }
  if (policy.devServerOrigin === null) return false
  const dev = new URL(policy.devServerOrigin)
  if (url.protocol !== 'http:' && url.protocol !== 'ws:') return false
  return url.hostname === dev.hostname && url.port === dev.port
}

/** Same page, ignoring query and fragment: how a navigation is compared to the allowed entries. */
function pageOf(raw: string): string | null {
  try {
    const url = new URL(raw)
    return `${url.protocol}//${url.host}${url.pathname}`
  } catch {
    return null
  }
}

/**
 * Whether the window may navigate to `target`: only to one of its own entry pages (a reload of
 * the development server). Links to the Internet go through `shell.openExternal`.
 */
export function isAllowedNavigation(target: string, entries: readonly string[]): boolean {
  const page = pageOf(target)
  return page !== null && entries.some((entry) => pageOf(entry) === page)
}

/**
 * The only permission the window gets: writing text to the clipboard ("Copy commands" uses
 * navigator.clipboard.writeText). Reading the clipboard, and everything else, stays refused.
 */
export const GRANTED_PERMISSIONS: ReadonlySet<string> = new Set(['clipboard-sanitized-write'])

/** Who asks for a permission, as Electron describes it. */
export interface PermissionAsker {
  /** The page of the frame that asks; absent for a cross-origin frame. */
  readonly requestingUrl?: string | undefined
  readonly isMainFrame: boolean
}

/** A granted permission, asked by the main frame of one of the window's own entry pages. */
export function isAllowedPermission(permission: string, asker: PermissionAsker, entries: readonly string[]): boolean {
  return (
    GRANTED_PERMISSIONS.has(permission) &&
    asker.isMainFrame &&
    asker.requestingUrl !== undefined &&
    isAllowedNavigation(asker.requestingUrl, entries)
  )
}

/** No permission is granted to the window (camera, notifications, clipboard reading…) but clipboard writing. */
export function hardenSession(session: Session, policy: RequestPolicy, log?: (message: string) => void): void {
  // The same pages as navigation: the window's entry, and the development pages in development.
  const entries = allowedEntries(policy.devServerOrigin, policy.rendererDir)
  session.setPermissionRequestHandler((_contents, permission, callback, details) => {
    const allowed = isAllowedPermission(permission, details, entries)
    if (!allowed) log?.(`permission refused: ${permission}`)
    callback(allowed)
  })
  session.setPermissionCheckHandler((_contents, permission, _origin, details) =>
    isAllowedPermission(permission, details, entries),
  )
  session.setDevicePermissionHandler(() => false)
  session.on('will-download', (event) => event.preventDefault())
  session.webRequest.onBeforeRequest((details, callback) => {
    const allowed = isAllowedRequest(details.url, policy)
    if (!allowed) log?.(`request refused: ${details.url.slice(0, 200)}`)
    callback({ cancel: !allowed })
  })
}

/** Every web contents: no new window, no <webview>. */
export function hardenAnyContents(contents: WebContents): void {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-attach-webview', (event) => event.preventDefault())
}

/** The main window: no navigation away from its entry pages, no redirect. */
export function hardenWindowContents(
  contents: WebContents,
  entries: readonly string[],
  log?: (message: string) => void,
): void {
  hardenAnyContents(contents)
  contents.on('will-navigate', (event) => {
    if (isAllowedNavigation(event.url, entries)) return
    log?.(`navigation refused: ${event.url.slice(0, 200)}`)
    event.preventDefault()
  })
  contents.on('will-redirect', (event) => {
    if (isAllowedNavigation(event.url, entries)) return
    log?.(`redirect refused: ${event.url.slice(0, 200)}`)
    event.preventDefault()
  })
}
