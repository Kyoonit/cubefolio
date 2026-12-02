// Where the main process finds what it loads: the window page (built files, or Vite's server in
// development), the engine bundle and the capture agents. Pure: the Electron values are given.
import path from 'node:path'
import { pathToFileURL } from 'node:url'

/** Environment variable set by electron-vite in `npm run dev`: the address of Vite's server. */
export const DEV_SERVER_ENV = 'ELECTRON_RENDERER_URL'
/**
 * In development only: `MAS_DEV_PAGE=components` opens the component demonstration page,
 * `MAS_DEV_PAGE=app` the whole window over the simulated engine.
 */
export const DEV_PAGE_ENV = 'MAS_DEV_PAGE'
export const DEV_PAGES = { components: 'dev/components.html', app: 'dev/app.html' } as const

/**
 * The address of Vite's development server, only in a development build that is not packaged, and
 * only on this computer: an environment variable can never make the application load a remote page.
 */
export function devServerUrl(
  env: Readonly<Record<string, string | undefined>>,
  devBuild: boolean,
  packaged: boolean,
): string | null {
  const value = env[DEV_SERVER_ENV]
  if (!devBuild || packaged || value === undefined || value === '') return null
  try {
    const url = new URL(value)
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
    return url.protocol === 'http:' && local && url.username === '' && url.password === '' ? url.origin : null
  } catch {
    return null
  }
}

export type WindowEntry =
  { readonly kind: 'url'; readonly url: string } | { readonly kind: 'file'; readonly file: string }

/** The page the window opens: index.html, or a development page named by MAS_DEV_PAGE. */
export function windowEntry(
  devServer: string | null,
  rendererDir: string,
  env: Readonly<Record<string, string | undefined>>,
): WindowEntry {
  if (devServer === null) return { kind: 'file', file: path.join(rendererDir, 'index.html') }
  const page = env[DEV_PAGE_ENV]
  const devPage = page !== undefined && Object.hasOwn(DEV_PAGES, page) ? DEV_PAGES[page as keyof typeof DEV_PAGES] : ''
  return { kind: 'url', url: new URL(devPage, `${devServer}/`).href }
}

/** Pages the window may navigate to (a reload): its entry and, in development, the dev pages. */
export function allowedEntries(devServer: string | null, rendererDir: string): string[] {
  if (devServer === null) {
    return [pathToFileURL(path.join(rendererDir, 'index.html')).href]
  }
  return [
    new URL('/', `${devServer}/`).href,
    new URL('/index.html', `${devServer}/`).href,
    ...Object.values(DEV_PAGES).map((page) => new URL(page, `${devServer}/`).href),
  ]
}

export interface AgentsDirContext {
  readonly packaged: boolean
  /** app.getAppPath(): apps/desktop in development. */
  readonly appPath: string
  /** process.resourcesPath of the installed application. */
  readonly resourcesPath: string
}

/** agents/dist/ of the repository in development; the resources of the installer later (wave 10). */
export function agentsDir(context: AgentsDirContext): string {
  return context.packaged
    ? path.join(context.resourcesPath, 'agents')
    : path.resolve(context.appPath, '..', '..', 'agents', 'dist')
}
