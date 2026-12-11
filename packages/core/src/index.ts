// Public API of the engine. Each folder of src/ follows the boundaries of docs/ARCHITECTURE.md, 3.2.
// session/testing/ (fake agent, fake game) is for tests only and is never exported here.
export * from './platform/archive.ts'
export * from './platform/atomicWrite.ts'
export * from './platform/lock.ts'
export * from './platform/logger.ts'
export * from './platform/minecraftFolder.ts'
export * from './platform/paths.ts'
export * from './platform/processTree.ts'
export * from './platform/safePath.ts'
export * from './platform/settings.ts'
export * from './platform/zipWriter.ts'

export * from './minecraft/types.ts'
export * from './minecraft/agentCatalog.ts'
export * from './minecraft/download.ts'
export * from './minecraft/families.ts'
export * from './minecraft/gameProcess.ts'
export * from './minecraft/installer.ts'
export * from './minecraft/instanceManager.ts'
export * from './minecraft/resourcePackOptions.ts'
export * from './minecraft/javaRuntimes.ts'
export * from './minecraft/loaderInstaller.ts'
export * from './minecraft/minecraftRuntime.ts'
export * from './minecraft/officialHosts.ts'
export * from './minecraft/offlineProfile.ts'
export * from './minecraft/services.ts'
export * from './minecraft/versionCatalog.ts'
export * from './minecraft/versionSeries.ts'
export * from './minecraft/versionSupport.ts'
export * from './minecraft/versionAssets.ts'
export * from './minecraft/versionSetup.ts'
export * from './minecraft/cache.ts'
export * from './minecraft/fabricLog.ts'
export * from './minecraft/neoforgeLog.ts'
export * from './minecraft/neoforgeInstaller.ts'

export * from './imaging/index.ts'

export * from './session/types.ts'
export * from './session/agentLink.ts'
export * from './session/agentServer.ts'
export * from './session/gameLauncher.ts'
export * from './session/renderSession.ts'
export * from './session/timeouts.ts'
export * from './session/renderPlan.ts'
export * from './session/sessionStore.ts'
export * from './session/qualityChecks.ts'
export * from './session/renderRun.ts'
export * from './session/expectations.ts'

export * from './library/library.ts'
export * from './library/collection.ts'
export * from './library/deletion.ts'
export {
  checkCollectionName,
  chooseCollectionFolder,
  type CollectionFolderChoice,
  type CollectionRenamed,
  FOLDER_MOVE_RETRY_DELAYS_MS,
  type FolderRenameOptions,
  hasOpenLibraryJournal,
  type LibraryFaultInjector,
  type LibraryFaultPoint,
  type LibraryJournalProblem,
  libraryJournalProblem,
  type LibraryRecoveryOptions,
  type LibraryRecoveryResult,
  recoverLibrary,
} from './library/folderRename.ts'
export * from './library/transaction.ts'
export * from './library/staging.ts'
export * from './library/archive.ts'
export * from './library/profiles.ts'
export * from './library/naming.ts'
export * from './library/categories.ts'
export * from './library/indexBuilder.ts'
export * from './library/history.ts'
export * from './library/verifier.ts'
export * from './library/search.ts'

export * from './resources/resourceReader.ts'
export * from './resources/resourceGraph.ts'
export * from './resources/fingerprinter.ts'
export * from './resources/assetDiff.ts'
export * from './resources/layeredSource.ts'

export * from './environments/types.ts'
export * from './environments/packMetadata.ts'
export * from './environments/packFormats.ts'
export * from './environments/compatibility.ts'
export * from './environments/packStore.ts'
export * from './environments/environment.ts'
export * from './environments/packLayers.ts'
// Wave U6B: Fabric mods.
export * from './environments/fabricModJson.ts'
export * from './environments/modVersions.ts'
export * from './environments/classVersion.ts'
export * from './environments/modStore.ts'
export * from './environments/modChecks.ts'
export * from './environments/modLayers.ts'
export * from './environments/displayText.ts'
export * from './environments/neoforgeModsToml.ts'
export * from './environments/mavenVersions.ts'
export * from './environments/neoforgeChecks.ts'

export * from './diff/controlSample.ts'
export * from './diff/updatePlanner.ts'
export * from './diff/integrationPlan.ts'
export * from './diff/reportWriter.ts'

export * from './watch/versionWatcher.ts'

export * from './export/index.ts'

export * from './workflows/find.ts'
export * from './workflows/mappings.ts'
export * from './workflows/expectedFailures.ts'
export * from './workflows/verify.ts'
export * from './workflows/watch.ts'
export * from './workflows/versionScan.ts'
// Both define a DiscardResult: library/staging.ts's (files removed) keeps the name, the workflow's
// (files, report) is DiscardPreviewResult.
export type { DiscardResult } from './library/staging.ts'
export type { DiscardResult as DiscardPreviewResult } from './workflows/types.ts'
export * from './workflows/types.ts'
export { isPendingStaging, selectStagedVersion, stagedImageCount } from './workflows/context.ts'
export * from './workflows/preview.ts'
export * from './workflows/renderCache.ts'
export * from './workflows/decisions.ts'
export * from './workflows/integrate.ts'
export * from './workflows/discard.ts'
export * from './workflows/regenerate.ts'
export * from './workflows/environment.ts'
export * from './workflows/modElements.ts'
export * from './workflows/environmentDiagnostics.ts'
export * from './workflows/thumbnails.ts'
export * from './workflows/queue.ts'
export * from './workflows/outputs.ts'
