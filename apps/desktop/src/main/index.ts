// Entry point of the main process (wave 07, sections 6.2 and 6.3): one sandboxed window, the engine
// in its own utility process, the typed IPC relay and the mas-asset:// protocol. Nothing heavy
// runs here: the window is created first, the engine starts beside it, and the work of
// @mas/core happens in the engine process only.
import { readFile, rm, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  BrowserWindow,
  Menu,
  app,
  dialog,
  ipcMain,
  nativeTheme,
  protocol,
  screen,
  session,
  shell,
  utilityProcess,
  type IpcMainInvokeEvent,
  type OpenDialogOptions,
} from 'electron'
import { IPC_CHANNELS, type IpcResponseEnvelope } from '@mas/contracts/ipc'
import { currentPathContext, resolvePaths } from '@mas/core/paths'
import { PRODUCT } from '../shared/product.ts'
import { AgentPackManager } from './agentPacks/agentPackManager.ts'
import { fetchPackFile, packSource } from './agentPacks/packFetch.ts'
import { prepareAgentPacks } from './agentPacks/startup.ts'
import { agentsDir, allowedEntries, devServerUrl, windowEntry } from './appPaths.ts'
import { ASSET_PRIVILEGES, ASSET_SCHEME, createAssetHandler, windowOrigins } from './assetProtocol.ts'
import { createCloseGuard, type CloseAnswer, type CloseGuard } from './closeGuard.ts'
import { createMainHandlers, modsDialogOptions } from './commands/mainCommands.ts'
import { WINDOW_BACKGROUND, titleBarColors, type WindowTheme } from './commands/titleBar.ts'
import { EngineHost, type EngineChild } from './engineHost.ts'
import { createEventSender } from './eventSender.ts'
import { createFolderCache, createSessionFolderCache, thumbnailLookup } from './folderCache.ts'
import { UNREADABLE_REQUEST_ID, createIpcRouter } from './ipcRouter.ts'
import { createLogFile, describeDetail, logsFolderOf, pipeEngineOutput, type LogFile } from './logFile.ts'
import {
  folderDialogOptions,
  nativeDialogChoice,
  nativeDialogOptions,
  type NativeDialogAnswer,
  type NativeDialogKind,
  type NativeDialogValues,
} from './nativeDialogs.ts'
import { createAutoUpdaterPort, fetchText, sha512OfFile } from './updater/autoUpdaterPort.ts'
import { feedSource, mirrorSource, parseUpdateTestConfig } from './updater/channels.ts'
import { createInstallRecordStore, installAttemptFile, installerLogFile } from './updater/installRecord.ts'
import { preferencesFromSettingsView } from './updater/preferences.ts'
import { releaseKeys, trustedKeys } from './updater/releaseKey.ts'
import { UpdateManager } from './updater/updateManager.ts'
import { createPageHealth, isEntryLoadFailure, type PageHealth } from './pageHealth.ts'
import { hardenAnyContents, hardenSession, hardenWindowContents, windowWebPreferences } from './security.ts'
import {
  boundsDrift,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  loadWindowState,
  placeWindow,
  saveWindowState,
  toWindowState,
} from './windowState.ts'

/** Time the engine has to stop its operations and game sessions when the application closes. */
const SHUTDOWN_GRACE_MS = 10_000
const SAVE_STATE_DELAY_MS = 500

const here = path.dirname(fileURLToPath(import.meta.url))
const rendererDir = path.join(here, '..', 'renderer')
const preloadFile = path.join(here, '..', 'preload', 'index.cjs')
const engineFile = path.join(here, 'engine.js')

/** logs/main.log of the data folder, opened by the instance that holds the single-instance lock. */
let mainLog: LogFile | null = null

/** Warnings of the main process: on the console (development, tests) and in logs/main.log (D-109). */
function log(message: string, detail?: unknown): void {
  console.warn(`[main] ${message}`, ...(detail === undefined ? [] : [detail]))
  mainLog?.write('main', detail === undefined ? message : `${message}: ${describeDetail(detail)}`)
}

// ---- Before `ready`: privileged scheme, sandbox everywhere, settings folder, single instance.
// corsEnabled: the comparator reads the pixels of images loaded with crossOrigin="anonymous" (assetProtocol.ts).
protocol.registerSchemesAsPrivileged([{ scheme: ASSET_SCHEME, privileges: { ...ASSET_PRIVILEGES } }])
app.enableSandbox()
const masPaths = resolvePaths(currentPathContext())
const configDir = masPaths.configDir.path
// The data folder comes from MAS_DATA_DIR or the default, never from settings.json: the engine finds the same.
const dataDir = masPaths.dataDir.path
app.setName(PRODUCT.name)
// The lock of the single instance lives in userData: set it first (MAS_CONFIG_DIR gives tests their own).
app.setPath('userData', configDir)
if (process.platform === 'win32') app.setAppUserModelId(PRODUCT.appUserModelId)

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  startApplication()
}

function startApplication(): void {
  mainLog = createLogFile({ dir: logsFolderOf(dataDir) })
  mainLog.write(
    'main',
    `${PRODUCT.name} ${app.getVersion()} started (pid ${process.pid}, ${app.isPackaged ? 'packaged' : 'not packaged'})`,
  )
  // Wave U2: registered now, so before electron-updater's own `quit` listener (BaseUpdater.addQuitHandler
  // adds it only once a download has ended): the installation marker is written before the installer starts.
  app.on('quit', (_event, exitCode) => updates?.quitting(exitCode))
  // Last event of the application: what is still queued is written at once.
  app.on('quit', () => mainLog?.flushSync())
  const devServer = devServerUrl(process.env, __MAS_DEV__, app.isPackaged)
  let mainWindow: BrowserWindow | null = null
  let engine: EngineHost | null = null
  let closeGuard: CloseGuard | null = null
  let pageHealth: PageHealth | null = null
  let engineStopped = false
  let updates: UpdateManager | null = null
  /** State of the game client of the studio, from the last `studio.updated` event. */
  let studioState = 'stopped'
  // The developer tools and their devtools:// pages: a development build only.
  const devTools = __MAS_DEV__ && !app.isPackaged
  /** Native dialogs open at the moment: one of each kind at most. */
  const openDialogs = new Set<NativeDialogKind>()

  const sendEvent = createEventSender((envelope) => {
    if (mainWindow !== null && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC_CHANNELS.event, envelope)
  }, log)

  /** Asks with a native dialog, over the window when it is shown; null when the same question is open. */
  async function askNatively<K extends NativeDialogKind>(
    kind: K,
    values?: NativeDialogValues,
    signal?: AbortSignal,
  ): Promise<NativeDialogAnswer<K> | null> {
    if (openDialogs.has(kind)) return null
    openDialogs.add(kind)
    try {
      const options = { ...nativeDialogOptions(kind, values), ...(signal === undefined ? {} : { signal }) }
      const parent = mainWindow !== null && !mainWindow.isDestroyed() && mainWindow.isVisible() ? mainWindow : null
      const { response } =
        parent === null ? await dialog.showMessageBox(options) : await dialog.showMessageBox(parent, options)
      return nativeDialogChoice(kind, response)
    } finally {
      openDialogs.delete(kind)
    }
  }

  /** Whether the page can receive `app.closeRequested` and answer it. */
  function pageAlive(): boolean {
    if (mainWindow === null || mainWindow.isDestroyed()) return false
    const contents = mainWindow.webContents
    return !contents.isDestroyed() && !contents.isCrashed() && pageHealth?.alive() === true
  }

  app.on('second-instance', () => {
    if (mainWindow === null) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
  })
  app.on('web-contents-created', (_event, contents) => hardenAnyContents(contents))
  app.on('window-all-closed', () => app.quit())
  let quitPrepared = false
  let quitPreparing = false
  // The engine stops first (when it still runs), then the update manager checks an installer planned
  // for the exit again (wave U2, beforeQuit); only then does the application really quit.
  app.on('will-quit', (event) => {
    if (quitPrepared || (engine === null && updates === null)) return
    event.preventDefault()
    if (quitPreparing) return
    quitPreparing = true
    void prepareFinalQuit().finally(() => {
      quitPrepared = true
      app.quit()
    })
  })
  async function prepareFinalQuit(): Promise<void> {
    if (!engineStopped && engine !== null) {
      await engine
        .shutdown(SHUTDOWN_GRACE_MS)
        .catch((error: unknown) =>
          log('the engine did not stop cleanly', error instanceof Error ? error.message : error),
        )
    }
    engineStopped = true
    const manager = updates
    if (manager === null) return
    await manager
      .beforeQuit()
      .catch((error: unknown) =>
        log('the update could not be checked before quitting', error instanceof Error ? error.message : error),
      )
    manager.dispose()
  }

  void app.whenReady().then(async () => {
    if (!__MAS_DEV__) Menu.setApplicationMenu(null)
    hardenSession(session.defaultSession, { rendererDir, devServerOrigin: devServer, devTools }, log)

    const updateTest = parseUpdateTestConfig(__MAS_UPDATE_TEST__, log)
    const updateKeys = trustedKeys(updateTest, releaseKeys(undefined, log)).keys
    // D-247: the newest agents pack of this version, checked again in full, or the bundled agents.
    const agentsSetup = await prepareAgentPacks({
      packaged: app.isPackaged,
      keys: updateKeys,
      dataDir,
      appVersion: app.getVersion(),
      product: PRODUCT.appUserModelId,
      bundledDir: agentsDir({
        packaged: app.isPackaged,
        appPath: app.getAppPath(),
        resourcesPath: process.resourcesPath,
      }),
      log,
    })

    const host = new EngineHost({
      fork: forkEngine,
      init: {
        appVersion: app.getVersion(),
        agentsDir: agentsSetup.kind === 'ready' ? agentsSetup.choice.dir : agentsSetup.dir,
        // The engine compares agents.json with the bytes checked here, at this start and every later one.
        ...(agentsSetup.kind === 'ready' ? { agentsSha256: agentsSetup.choice.sha256 } : {}),
        testMode: __MAS_E2E__,
      },
      emit: (event, payload) => {
        if (event === 'library.changed' || event === 'engine.status') folders.clear()
        if (event === 'engine.status') sessionFolders.clear()
        sendEvent(event, payload)
        if (event === 'studio.updated') studioState = (payload as { state: string }).state
        if (event === 'operation.updated' || event === 'studio.updated') updates?.busyChanged()
        if (event === 'engine.status' && (payload as { state: string }).state === 'ready')
          void refreshUpdatePreferences()
      },
      log,
    })
    engine = host
    // A game client that is not stopped (or failed) still runs the game: it also keeps the installer waiting.
    const busyNow = () => ({
      operations: host.runningOperations(),
      studio: studioState !== 'stopped' && studioState !== 'error',
    })
    const feed = feedSource(updateTest)
    const agentPacks = new AgentPackManager({
      setup: agentsSetup,
      dataDir,
      fetchFile: (file, maxBytes) => fetchPackFile(packSource(feed, app.getVersion()), file, maxBytes),
      busy: busyNow,
      // The engine stops cleanly, then starts again on the new agents. The host refuses while a request
      // is in flight, and the engine itself refuses while it answers one, runs an operation or has a game
      // client open (reload handshake): an operation started meanwhile is never cut.
      restartEngine: (agents) => {
        const now = busyNow()
        if (now.operations.length > 0 || now.studio) return Promise.resolve(false)
        return host.reload({ agentsDir: agents.dir, agentsSha256: agents.sha256 }, SHUTDOWN_GRACE_MS)
      },
      now: () => new Date(),
      emit: (state) => sendEvent('agentsPack.state', state),
      log,
    })
    const installRecord = createInstallRecordStore({
      markerFile: installAttemptFile(dataDir),
      // The installer writes under %LOCALAPPDATA%\<executable name> (its PRODUCT_FILENAME): see installRecord.ts.
      installerLogFile: installerLogFile(process.env, homedir(), path.parse(process.execPath).name),
    })
    const manager = new UpdateManager({
      updater: createAutoUpdaterPort(log),
      fetchText,
      hashFile: sha512OfFile,
      removeFile: (file) => rm(file, { force: true }),
      now: () => new Date(),
      busy: busyNow,
      emit: (state) => sendEvent('appUpdate.state', state),
      // The engine and its game sessions stop first; will-quit then has nothing left to do.
      prepareQuit: async () => {
        await host.shutdown(SHUTDOWN_GRACE_MS)
        engineStopped = true
      },
      packaged: app.isPackaged,
      installedVersion: app.getVersion(),
      product: PRODUCT.appUserModelId,
      feed,
      mirror: mirrorSource(updateTest, PRODUCT.updateMirror, log),
      keys: updateKeys,
      installRecord,
      alsoCheck: () => {
        agentPacks.check().catch((error: unknown) => log('the agents pack check failed', error))
      },
      log,
    })
    updates = manager
    // Did the last installation finish? (wave U2: a marker written just before the installer ran)
    if (app.isPackaged) {
      manager
        .loadInstallRecord()
        .catch((error: unknown) =>
          log('the installation marker could not be read', error instanceof Error ? error.message : error),
        )
    }
    /** Reads the update settings from the engine, once it is ready. */
    async function refreshUpdatePreferences(): Promise<void> {
      const reply = await host.request('settings.get', {})
      const preferences = reply.ok ? preferencesFromSettingsView(reply.result, app.getVersion()) : null
      if (preferences !== null) manager.setPreferences(preferences)
    }
    const folders = createFolderCache((payload) => host.request('paths.folder', payload))
    const sessionFolders = createSessionFolderCache((payload) => host.request('paths.session', payload))
    protocol.handle(
      ASSET_SCHEME,
      createAssetHandler({
        collectionFolder: folders.get,
        thumbnail: thumbnailLookup((payload) => host.request('thumbnails.ensure', payload)),
        sessionFolder: sessionFolders.get,
        dataDir,
        readFile,
        allowedOrigins: windowOrigins(devServer),
        log,
      }),
    )

    const guard = createCloseGuard({
      runningOperations: () => host.runningOperations(),
      pageAlive,
      askWindow: (operations) => sendEvent('app.closeRequested', { operations: [...operations] }),
      askNatively: async (operations): Promise<CloseAnswer> =>
        (await askNatively('closeRunning', { count: operations.length })) ?? 'keep-running',
      stopEngine: () => host.shutdown(SHUTDOWN_GRACE_MS),
      closeWindow: () => mainWindow?.close(),
      log,
    })
    closeGuard = guard

    const route = createIpcRouter({
      main: createMainHandlers({
        appInfo: () => ({
          productName: PRODUCT.name,
          version: app.getVersion(),
          versions: {
            electron: process.versions.electron,
            chrome: process.versions.chrome,
            node: process.versions.node,
          },
          platform: process.platform,
          dev: !app.isPackaged,
        }),
        engine: host,
        chooseFolder: async (purpose) => {
          const options: OpenDialogOptions = folderDialogOptions(purpose)
          const result =
            mainWindow === null
              ? await dialog.showOpenDialog(options)
              : await dialog.showOpenDialog(mainWindow, options)
          return result.canceled ? null : (result.filePaths[0] ?? null)
        },
        // Wave U6B (D-220): several .jar files at once; the engine checks each one.
        chooseModJars: async () => {
          const options = modsDialogOptions()
          const result =
            mainWindow === null
              ? await dialog.showOpenDialog(options)
              : await dialog.showOpenDialog(mainWindow, options)
          return result.canceled ? [] : result.filePaths
        },
        isDirectory: async (folder) => (await stat(folder)).isDirectory(),
        openPath: (folder) => shell.openPath(folder),
        showItemInFolder: (file) => shell.showItemInFolder(file),
        isFile: async (file) => (await stat(file)).isFile(),
        readTextFile: (file) => readFile(file, 'utf8'),
        openExternal: (url) => shell.openExternal(url),
        setTheme: (theme) => applyTheme(theme),
        answerClose: (answer) => guard.answer(answer),
        updates: {
          status: () => manager.status(),
          check: () => manager.check(),
          download: () => manager.download(),
          install: (when) => manager.install(when),
          noteLink: (version, link) => manager.noteLink(version, link),
          installerLogFile: () => manager.installerLogFile(),
          dismissFailure: () => manager.dismissFailure(),
        },
        agentPacks: {
          status: () => agentPacks.status(),
          install: () => agentPacks.install(),
          restartEngine: () => agentPacks.restartEngine(),
        },
        log,
      }),
      engine: async (command, payload) => {
        const reply = await host.request(command, payload)
        if (command === 'library.setFolder' || command === 'library.init') folders.clear()
        if (command === 'settings.update' && reply.ok) {
          const preferences = preferencesFromSettingsView(reply.result, app.getVersion())
          if (preferences !== null) manager.setPreferences(preferences)
        }
        return reply
      },
      log,
    })
    ipcMain.handle(IPC_CHANNELS.invoke, (event, raw: unknown) =>
      route(raw, isMainFrame(event)).catch((error: unknown): IpcResponseEnvelope => ({
        id: UNREADABLE_REQUEST_ID,
        ok: false,
        error: { code: 'internal', message: error instanceof Error ? error.message : 'unknown error' },
      })),
    )

    mainWindow = createWindow()
    host.start()
  })

  function isMainFrame(event: IpcMainInvokeEvent): boolean {
    return (
      mainWindow !== null &&
      !mainWindow.isDestroyed() &&
      event.sender === mainWindow.webContents &&
      event.senderFrame === mainWindow.webContents.mainFrame
    )
  }

  function applyTheme(theme: WindowTheme): void {
    if (mainWindow === null || mainWindow.isDestroyed()) return
    mainWindow.setBackgroundColor(WINDOW_BACKGROUND[theme])
    if (process.platform !== 'darwin') mainWindow.setTitleBarOverlay(titleBarColors(theme))
  }

  function createWindow(): BrowserWindow {
    const placement = placeWindow(
      loadWindowState(configDir),
      screen.getAllDisplays().map((display) => display.workArea),
      screen.getPrimaryDisplay().workArea,
    )
    const theme: WindowTheme = nativeTheme.shouldUseDarkColors ? 'dark' : 'light'
    const window = new BrowserWindow({
      x: placement.x,
      y: placement.y,
      width: placement.width,
      height: placement.height,
      minWidth: MIN_WINDOW_WIDTH,
      minHeight: MIN_WINDOW_HEIGHT,
      show: false,
      title: PRODUCT.name,
      backgroundColor: WINDOW_BACKGROUND[theme],
      titleBarStyle: 'hidden',
      titleBarOverlay: titleBarColors(theme),
      autoHideMenuBar: true,
      webPreferences: windowWebPreferences(preloadFile, devTools),
    })
    // Measured before anything else can move or resize the window.
    const drift = boundsDrift(placement, window.getBounds())
    const entries = allowedEntries(devServer, rendererDir)
    hardenWindowContents(window.webContents, entries, log)
    // The name of the window is the product's (src/shared/product.ts), whatever the page says.
    window.on('page-title-updated', (event) => event.preventDefault())

    window.once('ready-to-show', () => {
      if (placement.maximized) window.maximize()
      window.show()
    })

    let saveTimer: ReturnType<typeof setTimeout> | null = null
    const persist = () => {
      if (window.isDestroyed()) return
      try {
        saveWindowState(configDir, toWindowState(window.getNormalBounds(), window.isMaximized(), drift))
      } catch (error) {
        log('the window state could not be saved', error instanceof Error ? error.message : error)
      }
    }
    const schedule = () => {
      if (saveTimer !== null) clearTimeout(saveTimer)
      saveTimer = setTimeout(persist, SAVE_STATE_DELAY_MS)
    }
    window.on('resize', schedule)
    window.on('move', schedule)
    window.on('maximize', schedule)
    window.on('unmaximize', schedule)
    let closing = false
    window.on('close', (event) => {
      if (closeGuard?.onClose() === true) {
        event.preventDefault()
        return
      }
      closing = true
      if (saveTimer !== null) clearTimeout(saveTimer)
      persist()
    })
    window.on('closed', () => {
      mainWindow = null
      pageHealth = null
    })

    watchPage(window, entries, () => closing)
    loadEntry(window)
    return window
  }

  /** Loads the window's entry page; a failure is shown by did-fail-load, its rejection only logged. */
  function loadEntry(window: BrowserWindow): void {
    if (window.isDestroyed()) return
    const entry = windowEntry(devServer, rendererDir, process.env)
    const loading = entry.kind === 'url' ? window.loadURL(entry.url) : window.loadFile(entry.file)
    loading.catch((error: unknown) => log('the window page could not be loaded', error))
  }

  /** Quits the way the window's own close does: operations and game sessions stopped cleanly. */
  function quitCleanly(): void {
    if (closeGuard === null) app.quit()
    else void closeGuard.answer('stop-and-close')
  }

  /**
   * A page that crashes is reloaded once, then the user is asked; a hung page asks to wait or
   * reload; a failed load of the entry page is a native error (audit of wave 07, #4; I-8).
   */
  function watchPage(window: BrowserWindow, entries: readonly string[], closing: () => boolean): void {
    const health = createPageHealth()
    pageHealth = health
    const contents = window.webContents
    const failedDialog = (error: unknown) => log('a native dialog could not be shown', error)
    let hangDialog: AbortController | null = null
    let loadFailed = false

    contents.on('render-process-gone', (_event, details) => {
      const decision = health.gone(closing() || window.isDestroyed())
      log(`the window page is gone (${details.reason}, exit code ${details.exitCode}): ${decision}`)
      if (decision === 'reload') loadEntry(window)
      else if (decision === 'ask') {
        void askNatively('crashed')
          .then((choice) => {
            if (choice === 'reload') loadEntry(window)
            else if (choice === 'quit') quitCleanly()
          })
          .catch(failedDialog)
      }
    })

    window.on('unresponsive', () => {
      if (health.hung() === 'ignore') return
      log('the window page is not responding')
      const controller = new AbortController()
      hangDialog = controller
      void askNatively('unresponsive', {}, controller.signal)
        .then((choice) => {
          // A page that answered again meanwhile closed the dialog (signal): nothing to do.
          if (choice !== 'reload' || controller.signal.aborted || window.isDestroyed()) return
          health.forcedReload()
          contents.forcefullyCrashRenderer()
          contents.reload()
        })
        .catch(failedDialog)
    })
    window.on('responsive', () => {
      health.responsive()
      hangDialog?.abort()
      hangDialog = null
    })

    contents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!isEntryLoadFailure({ errorCode, isMainFrame, url: validatedURL }, entries)) return
      log(`the window page could not be loaded: ${errorDescription} (${errorCode})`, validatedURL.slice(0, 200))
      loadFailed = true
      void askNatively('loadFailed', { code: errorCode, description: errorDescription })
        .then((choice) => {
          if (choice === 'retry') loadEntry(window)
          else if (choice === 'quit') quitCleanly()
        })
        .catch(failedDialog)
    })
    contents.on('did-finish-load', () => {
      health.loaded()
      // The window waits for ready-to-show; after a failed first load, it is shown once the page is back.
      if (loadFailed && !window.isDestroyed() && !window.isVisible()) window.show()
      loadFailed = false
    })
  }
}

/** Writes a chunk of the engine's output on a stream of the main process, as `stdio: 'inherit'` did. */
const echoTo = (stream: NodeJS.WriteStream) => (chunk: Buffer) => void stream.write(chunk)
// A console that went away (a closed pipe) must not end the application; console.warn ignores it too.
for (const stream of [process.stdout, process.stderr]) stream.on('error', () => undefined)

function forkEngine(): EngineChild {
  // Piped, not inherited: an installed application has no console, so its lines go to logs/main.log too.
  const child = utilityProcess.fork(engineFile, [], { serviceName: `${PRODUCT.name} engine`, stdio: 'pipe' })
  pipeEngineOutput(child, mainLog, { stdout: echoTo(process.stdout), stderr: echoTo(process.stderr) })
  return {
    postMessage: (message) => child.postMessage(message),
    onMessage: (listener) => void child.on('message', listener),
    onExit: (listener) => void child.on('exit', listener),
    kill: () => void child.kill(),
  }
}
