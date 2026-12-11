// Every store of the window, built on one client and tied together: what one learns that another
// must act on (the engine back after a crash, the library ready, an operation that ended, the
// theme of the title bar) is wired here, once. The stores themselves render nothing.
import { type IpcError, type MasBridge } from '@mas/contracts/ipc'
import { MAS_ASSET_IMAGES, type ImageUrls } from '../ipc/imageUrls.ts'
import { createIpcClient, type IpcClient } from '../ipc/ipcClient.ts'
import { createActivityStore, type ActivityStore } from './activityStore.ts'
import { createAgentPacksStore, type AgentPacksStore } from './agentPacksStore.ts'
import { createAppInfoStore, type AppInfoStore } from './appInfoStore.ts'
import { createAppUpdateStore, type AppUpdateStore } from './appUpdateStore.ts'
import { createCloseStore, type CloseStore } from './closeStore.ts'
import { createCollectionsStore, type CollectionsStore } from './collectionsStore.ts'
import { createDecisionsStore, type DecisionsStore } from './decisionsStore.ts'
import { createEngineStore, isEngineStop, type EngineStore } from './engineStore.ts'
import { createExplorerStore, type ExplorerStore } from './explorerStore.ts'
import { createLibraryStore, isLibraryReady, type LibraryStore } from './libraryStore.ts'
import { createNotificationsStore, toneOfOperation, type NotificationsStore } from './notificationsStore.ts'
import { createOperationsStore, type OperationsStore } from './operationsStore.ts'
import { createReportsStore, type ReportsStore } from './reportsStore.ts'
import { createSettingsStore, selectEffectiveTheme, type EffectiveTheme, type SettingsStore } from './settingsStore.ts'
import { type StoreContext } from './store.ts'
import { createStudioStore, type StudioStore } from './studioStore.ts'
import { createVersionsStore, type VersionsStore } from './versionsStore.ts'

export interface AppState {
  readonly client: IpcClient
  /** Addresses of the images the screens show (mas-asset:// in the real window). */
  readonly images: ImageUrls
  readonly engine: EngineStore
  readonly appInfo: AppInfoStore
  /** Wave 10: the update of the application, kept by the main process. */
  readonly appUpdate: AppUpdateStore
  /** D-247: the capture agents in use and the agents pack of this version, kept by the main process. */
  readonly agentPacks: AgentPacksStore
  readonly settings: SettingsStore
  readonly library: LibraryStore
  readonly collections: CollectionsStore
  readonly operations: OperationsStore
  readonly activity: ActivityStore
  readonly notifications: NotificationsStore
  readonly closeRequest: CloseStore
  /** Wave 08 screens: each reads when its screen asks, and again after the engine came back. */
  readonly explorer: ExplorerStore
  readonly decisions: DecisionsStore
  readonly studio: StudioStore
  readonly reports: ReportsStore
  readonly versions: VersionsStore
  /** Reads everything the first screen needs; resolves once each read has answered or failed. */
  start(): Promise<void>
  /** Reads everything again (after the engine came back). */
  refreshAll(): Promise<void>
  dispose(): void
}

export interface AppStateOptions {
  readonly now?: () => Date
  /** MAS_ASSET_IMAGES by default; synthetic images on the development pages. */
  readonly images?: ImageUrls
}

export function createAppState(bridge: MasBridge, options: AppStateOptions = {}): AppState {
  // The activity store is built after the others, which report to it through this indirection.
  let reportError: (source: string, error: IpcError) => void = () => undefined
  const client = createIpcClient(bridge, {
    onProblem: (problem) => reportError(problem.event, problem.error),
  })
  const context: StoreContext = {
    client,
    now: options.now ?? (() => new Date()),
    onError: (source, error) => reportError(source, error),
  }

  const engine = createEngineStore(context)
  const appInfo = createAppInfoStore(context)
  const appUpdate = createAppUpdateStore(context)
  const agentPacks = createAgentPacksStore(context)
  const settings = createSettingsStore(context)
  const library = createLibraryStore(context)
  const collections = createCollectionsStore(context)
  const operations = createOperationsStore(context)
  const notifications = createNotificationsStore(context)
  const closeRequest = createCloseStore(context)
  const activity = createActivityStore(context, { operations, library, engine })
  const explorer = createExplorerStore(context)
  const decisions = createDecisionsStore(context)
  const studio = createStudioStore(context)
  const reports = createReportsStore(context)
  const versions = createVersionsStore(context, { collections, settings, operations })
  reportError = (source, error) => activity.reportError(source, error)

  const cleanups: (() => void)[] = []

  // The colours of the title bar buttons follow the theme drawn.
  let sentTheme: EffectiveTheme | null = null
  const syncTheme = (): void => {
    if (settings.getState().view.data === null) return
    const theme = selectEffectiveTheme(settings.getState())
    if (theme === sentTheme) return
    sentTheme = theme
    void context.client.call('window.setTheme', { theme }).then((outcome) => {
      if (!outcome.ok) {
        sentTheme = null
        reportError('window.setTheme', outcome.error)
      }
    })
  }
  cleanups.push(settings.subscribe(syncTheme))

  // The library becomes ready (initialized, another folder chosen): read its collections.
  let libraryWasReady = false
  let listRead: Promise<void> | null = null
  cleanups.push(
    library.subscribe(() => {
      const ready = isLibraryReady(library.getState())
      if (ready && !libraryWasReady) listRead = collections.loadList()
      libraryWasReady = ready
    }),
  )

  // The engine crashes: running operations are interrupted; it comes back: everything is read again.
  // It restarts on other capture agents (D-247: ready, starting, ready): everything is read again too,
  // the versions it supports first of all.
  let engineState = engine.getState().status?.state ?? null
  let engineWasReady = engineState === 'ready'
  cleanups.push(
    engine.subscribe(() => {
      const status = engine.getState().status
      if (status === null || status.state === engineState) return
      const previous = engineState
      engineState = status.state
      if (isEngineStop(previous, status.state)) {
        operations.markInterrupted(status)
        notifications.notify('error', { type: 'engine-crashed', status })
      } else if (status.state === 'ready' && (previous === 'crashed' || previous === 'restarting')) {
        notifications.notify('info', { type: 'engine-restarted', status })
        void refreshAll()
      } else if (status.state === 'ready' && previous === 'starting' && engineWasReady) {
        void refreshAll()
      }
      if (status.state === 'ready') engineWasReady = true
    }),
  )

  // An operation ends: say so once, if it ended while the window was open (an operation listed at
  // start that had finished before is not announced).
  const openedAt = context.now().getTime()
  const announced = new Set<string>()
  let running = new Set<string>()
  cleanups.push(
    operations.subscribe(() => {
      const state = operations.getState()
      for (const operation of state.recent) {
        if (announced.has(operation.id)) continue
        announced.add(operation.id)
        const finishedAt = Date.parse(operation.finishedAt ?? operation.updatedAt)
        if (running.has(operation.id) || finishedAt >= openedAt) {
          notifications.notify(toneOfOperation(operation), { type: 'operation-finished', operation })
        }
      }
      running = new Set(state.active.map((operation) => operation.id))
    }),
  )

  // A journal replayed or undone: a notice besides the activity band.
  let seenRecoveries = new Set<string>()
  cleanups.push(
    library.subscribe(() => {
      const recoveries = library.getState().recoveries
      for (const recovery of recoveries) {
        if (!seenRecoveries.has(recovery.id)) notifications.notify('info', { type: 'recovered', recovery })
      }
      seenRecoveries = new Set(recoveries.map((recovery) => recovery.id))
    }),
  )

  // A newer version is published: one discreet notice per version. The operations that delayed an
  // installation are over: one proposal, until the user installs or a new check runs. The last
  // installation did not finish (wave U2): one notice per failure.
  let announcedVersion: string | null = null
  let proposed = false
  let announcedFailure: string | null = null
  cleanups.push(
    appUpdate.subscribe(() => {
      const update = appUpdate.getState().state.data
      if (update === null) return
      const version = update.available?.version ?? null
      if (version !== null && version !== announcedVersion) {
        announcedVersion = version
        notifications.notify('info', {
          type: 'update-available',
          version,
          prerelease: update.available?.prerelease ?? false,
        })
      }
      if (update.proposeInstall && !proposed && version !== null) {
        notifications.notify('info', { type: 'update-install-proposed', version })
      }
      proposed = update.proposeInstall
      const failure = update.installFailure
      const failureKey = failure === null ? null : `${failure.version}@${failure.startedAt}`
      if (failure !== null && failureKey !== announcedFailure) {
        announcedFailure = failureKey
        notifications.notify('warning', {
          type: 'update-install-failed',
          version: failure.version,
          installedVersion: failure.installedVersion,
        })
      }
    }),
  )

  async function refreshAll(): Promise<void> {
    await Promise.all([settings.load(), library.load(), operations.load()])
    const reads: Promise<void>[] = []
    if (isLibraryReady(library.getState())) reads.push(collections.loadList())
    for (const id of Object.keys(collections.getState().details)) reads.push(collections.loadDetail(id))
    // The wave 08 stores read again only what their screens had read.
    reads.push(explorer.refresh(), decisions.refresh(), studio.refresh(), reports.refresh(), versions.refresh())
    await Promise.all(reads)
  }

  return {
    client,
    images: options.images ?? MAS_ASSET_IMAGES,
    engine,
    appInfo,
    appUpdate,
    agentPacks,
    settings,
    library,
    collections,
    operations,
    activity,
    notifications,
    closeRequest,
    explorer,
    decisions,
    studio,
    reports,
    versions,
    async start() {
      await Promise.all([
        engine.load(),
        appInfo.load(),
        appUpdate.load(),
        agentPacks.load(),
        settings.load(),
        library.load(),
        operations.load(),
      ])
      // The list of collections is read as soon as the library is known to be ready.
      if (listRead !== null) await listRead
    },
    refreshAll,
    dispose() {
      for (const cleanup of cleanups) cleanup()
      for (const store of [
        engine,
        appUpdate,
        agentPacks,
        library,
        collections,
        operations,
        closeRequest,
        activity,
        explorer,
        decisions,
        studio,
        reports,
        versions,
      ]) {
        store.dispose()
      }
    },
  }
}
