// The commands the main process answers itself (owner `main` in the contract): what touches the
// window or the system. Electron is given through `deps`, so the tests call the handlers directly.
import path from 'node:path'
import { EXPORT_FILES, FILE_FORMATS, MAX_MOD_IMPORT_FILES } from '@mas/contracts'
import {
  IpcCallError,
  type AgentsPackActionResult,
  type AgentsPackState,
  type AppInfo,
  type EngineStatus,
  type ExternalLink,
  type IpcCommandName,
  type UpdateInstallResult,
  type UpdateOpenRequest,
  type UpdateState,
} from '@mas/contracts/ipc'
import type { OpenDialogOptions } from 'electron'
import { EXTERNAL_LINK_URLS, releasePageUrl } from '../../shared/product.ts'
import { safeNoteLink } from '../updater/releaseNotes.ts'
import type { CloseAnswer } from '../closeGuard.ts'
import { NATIVE_STRINGS } from '../nativeDialogs.ts'
import type { EngineReply } from '../engineHost.ts'
import type { MainHandlers } from '../ipcRouter.ts'
import type { WindowTheme } from './titleBar.ts'

export interface MainCommandDeps {
  readonly appInfo: () => AppInfo
  readonly engine: {
    readonly status: () => EngineStatus
    readonly restart: () => EngineStatus
    readonly request: (command: IpcCommandName, payload: unknown) => Promise<EngineReply>
  }
  /**
   * The system picker, titled for its purpose; null when the user cancels. A folder, or for
   * `pack-zip` a .zip file (wave U6A): one picker, so that index.ts needs no second one.
   */
  readonly chooseFolder: (purpose: PickerPurpose) => Promise<string | null>
  /**
   * Wave U6B: the system picker of mod jars, opened with modsDialogOptions() (several .jar files at
   * once); the paths chosen, an empty list when the user cancels.
   */
  readonly chooseModJars: () => Promise<readonly string[]>
  readonly isDirectory: (folder: string) => Promise<boolean>
  /** shell.openPath: an empty string on success, the error otherwise. */
  readonly openPath: (folder: string) => Promise<string>
  /** shell.showItemInFolder: shows a file selected in its folder (wave 08). */
  readonly showItemInFolder: (file: string) => void
  /** The file exists and is a regular file. */
  readonly isFile: (file: string) => Promise<boolean>
  /** The text of a small file (export.json, wave 09). */
  readonly readTextFile: (file: string) => Promise<string>
  readonly openExternal: (url: string) => Promise<void>
  readonly setTheme: (theme: WindowTheme) => void
  readonly answerClose: (answer: CloseAnswer) => Promise<void>
  /** The update manager of the application (wave 10). */
  readonly updates: {
    readonly status: () => UpdateState
    readonly check: () => Promise<UpdateState>
    readonly download: () => Promise<UpdateState>
    readonly install: (when: 'now' | 'on-quit') => Promise<UpdateInstallResult>
    /** Wave U2: address of a link of the notes of the version offered now; null when unknown. */
    readonly noteLink: (version: string, link: number) => string | null
    /** Wave U2: the installer's log file; null when this build keeps none. */
    readonly installerLogFile: () => string | null
    /** Wave U2: the notice of a failed installation goes, with its marker. */
    readonly dismissFailure: () => Promise<UpdateState>
  }
  /** D-247: the agents packs of this version (agentPackManager.ts). */
  readonly agentPacks: {
    readonly status: () => AgentsPackState
    readonly install: () => Promise<AgentsPackActionResult>
    readonly restartEngine: () => Promise<AgentsPackActionResult>
  }
  readonly log?: (message: string, detail?: unknown) => void
}

/** What a folder is chosen for: the title of the picker says it. */
export type FolderPurpose = 'library' | 'export'

/** What the system picker is opened for: a folder, or a resource pack, a ZIP or a folder (wave U6A, D-210). */
export type PickerPurpose = FolderPurpose | 'pack-zip' | 'pack-folder'

/**
 * The system picker of mod jars (wave U6B, D-220): several files at once, filtered on `.jar`. The picker
 * only names the files; the engine checks each one as untrusted input (a file typed past the filter is
 * refused there as `not-a-jar`). Its texts are the main process's own (NATIVE_STRINGS: the main process
 * has no i18n; the window's texts live in its locale files).
 */
export function modsDialogOptions(): OpenDialogOptions {
  return {
    title: NATIVE_STRINGS.chooseMods,
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: NATIVE_STRINGS.modFilter, extensions: ['jar'] }],
  }
}

/** export.json larger than this is not an export's manifest (a few kilobytes in practice). */
const MANIFEST_MAX_BYTES = 1_000_000

/** True when the folder holds an export.json of format mas.export (D-93: what a previous export is). */
async function isExportFolder(deps: MainCommandDeps, folder: string): Promise<boolean> {
  const manifest = path.join(folder, EXPORT_FILES.manifest)
  if (!(await deps.isFile(manifest).catch(() => false))) return false
  try {
    const text = await deps.readTextFile(manifest)
    if (text.length > MANIFEST_MAX_BYTES) return false
    const value: unknown = JSON.parse(text)
    return (
      typeof value === 'object' &&
      value !== null &&
      'format' in value &&
      value.format === FILE_FORMATS.exportManifest.format
    )
  } catch {
    return false
  }
}

/**
 * A path of this computer that is absolute and local: `D:\x` or `/x`. Anything else is refused
 * before any disk access: relative paths, UNC shares (`\\host\share`, which would reach the
 * network), device paths (`\\?\`, `\\.\`) and NUL characters.
 */
export function isLocalAbsolutePath(target: string): boolean {
  if (target.includes('\0')) return false
  return /^[A-Za-z]:[\\/]/.test(target) || /^\/(?![\\/])/.test(target)
}

/** The address of a named link, checked again before the system browser opens it. */
export function externalLinkUrl(link: ExternalLink): string {
  const url = Object.hasOwn(EXTERNAL_LINK_URLS, link) ? EXTERNAL_LINK_URLS[link] : undefined
  if (url === undefined || new URL(url).protocol !== 'https:') {
    throw new IpcCallError({ code: 'invalid-request', message: `unknown external link: ${String(link)}` })
  }
  return url
}

/** Opens what the updates panel names (wave U2): never an address the window gave. */
async function openUpdateTarget(deps: MainCommandDeps, request: UpdateOpenRequest): Promise<{ opened: boolean }> {
  if (request.target === 'installer-log') {
    const file = deps.updates.installerLogFile()
    if (file === null || !(await deps.isFile(file).catch(() => false))) return { opened: false }
    const problem = await deps.openPath(file)
    if (problem !== '') deps.log?.('the installer log could not be opened', problem)
    return { opened: problem === '' }
  }
  const url =
    request.target === 'release-page'
      ? releasePageUrl(request.version)
      : deps.updates.noteLink(request.version, request.link)
  // Checked again as the notes were (D-145): https, a host, no credentials, bounded.
  if (url === null || safeNoteLink(url) === null) return { opened: false }
  try {
    await deps.openExternal(url)
    return { opened: true }
  } catch (error) {
    deps.log?.('the link could not be opened', error instanceof Error ? error.message : error)
    return { opened: false }
  }
}

export function createMainHandlers(deps: MainCommandDeps): MainHandlers {
  return {
    'app.info': () => deps.appInfo(),
    'engine.status': () => deps.engine.status(),
    'engine.restart': () => deps.engine.restart(),
    'dialog.chooseFolder': async ({ purpose }) => ({ path: await deps.chooseFolder(purpose) }),
    // The engine checks the pack as untrusted input (D-210): the picker only names it.
    'dialog.choosePack': async ({ origin }) => ({
      path: await deps.chooseFolder(origin === 'zip' ? 'pack-zip' : 'pack-folder'),
    }),
    // One import takes MAX_MOD_IMPORT_FILES jars at most: more is refused whole, never cut silently.
    'dialog.chooseMods': async () => {
      const paths = await deps.chooseModJars()
      if (paths.length > MAX_MOD_IMPORT_FILES) {
        throw new IpcCallError({
          code: 'too-many-files',
          message: `at most ${String(MAX_MOD_IMPORT_FILES)} jars can be imported at once (${String(paths.length)} chosen)`,
        })
      }
      return { paths: [...paths] }
    },
    'shell.openFolder': async (payload) => {
      const reply = await deps.engine.request('paths.folder', payload)
      if (!reply.ok) throw new IpcCallError(reply.error)
      const folder = (reply.result as { path: string }).path
      if (!(await deps.isDirectory(folder).catch(() => false))) {
        throw new IpcCallError({ code: 'not-found', message: 'the folder does not exist', detail: folder })
      }
      const problem = await deps.openPath(folder)
      if (problem !== '') deps.log?.('the folder could not be opened', problem)
      return { opened: problem === '' }
    },
    'shell.openImage': async ({ action, ...image }) => {
      const reply = await deps.engine.request('paths.image', image)
      if (!reply.ok) throw new IpcCallError(reply.error)
      const file = (reply.result as { path: string }).path
      if (!(await deps.isFile(file).catch(() => false))) {
        throw new IpcCallError({ code: 'not-found', message: 'the image does not exist', detail: file })
      }
      if (action === 'reveal') {
        deps.showItemInFolder(file)
        return { opened: true }
      }
      const problem = await deps.openPath(file)
      if (problem !== '') deps.log?.('the image could not be opened', problem)
      return { opened: problem === '' }
    },
    'shell.openReport': async (payload) => {
      const reply = await deps.engine.request('paths.report', payload)
      if (!reply.ok) throw new IpcCallError(reply.error)
      const file = (reply.result as { html: string }).html
      if (!(await deps.isFile(file).catch(() => false))) {
        throw new IpcCallError({ code: 'not-found', message: 'the report page does not exist', detail: file })
      }
      const problem = await deps.openPath(file)
      if (problem !== '') deps.log?.('the report could not be opened', problem)
      return { opened: problem === '' }
    },
    'shell.openExport': async ({ path: target }) => {
      // Only what an export wrote: a .zip file shown in its folder, or a folder with its export.json.
      if (!isLocalAbsolutePath(target)) return { opened: false }
      if (target.toLowerCase().endsWith('.zip')) {
        if (!(await deps.isFile(target).catch(() => false))) return { opened: false }
        deps.showItemInFolder(target)
        return { opened: true }
      }
      if (!(await deps.isDirectory(target).catch(() => false)) || !(await isExportFolder(deps, target))) {
        return { opened: false }
      }
      const problem = await deps.openPath(target)
      if (problem !== '') deps.log?.('the export could not be opened', problem)
      return { opened: problem === '' }
    },
    'shell.openExternal': async ({ link }) => {
      const url = externalLinkUrl(link)
      try {
        await deps.openExternal(url)
        return { opened: true }
      } catch (error) {
        deps.log?.('the link could not be opened', error instanceof Error ? error.message : error)
        return { opened: false }
      }
    },
    'window.setTheme': ({ theme }) => {
      deps.setTheme(theme)
      return {}
    },
    'appUpdate.status': () => deps.updates.status(),
    'appUpdate.check': () => deps.updates.check(),
    'appUpdate.download': () => deps.updates.download(),
    'appUpdate.install': ({ when }) => deps.updates.install(when),
    'appUpdate.open': (request) => openUpdateTarget(deps, request),
    'appUpdate.dismissFailure': () => deps.updates.dismissFailure(),
    'agentsPack.status': () => deps.agentPacks.status(),
    'agentsPack.install': () => deps.agentPacks.install(),
    'agentsPack.restartEngine': () => deps.agentPacks.restartEngine(),
    'app.answerClose': ({ answer }) => {
      // Answered at once: with `stop-and-close` the window goes away once the engine has stopped.
      void deps.answerClose(answer)
      return {}
    },
  }
}
