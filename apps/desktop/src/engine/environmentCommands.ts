// The environments of collections (wave U6A, D-210 to D-218): the resource packs kept under
// <data>/environments/packs/ (the list, and the import of a ZIP or a folder as untrusted input, an
// operation that can be cancelled), and the environment of one collection (its view, its change after
// approval, I-6, the elements a pack touches, the sources of one element), through the workflows of
// @mas/core (workflows/environment.ts), as `mas packs` and `mas environment` do. The engine adds what
// only it knows: whether an operation works on the collection (lock `busy`; a change is then refused
// `locked` by core, the code the command line gives too), the client jar of the version when it is
// installed, and the instance the environment launches in with its disk use. Errors keep their codes
// (errors.ts: an EnvironmentError gives its problem, a refused import the store's code).
//
// Wave U6B (D-219 to D-227): the Fabric mods kept under <data>/environments/mods/ (the list, the import
// of jars, each kept or refused on its own, an operation that can be cancelled), and per collection
// the checks of a list being edited, the change of its mods with the packs (approved by the same
// confirmation, D-225), the class of each element (D-226) and the diagnostics (D-227). The engine adds
// what the game gives mods (ModGame, from the agent and the installed version), the instance named by
// the environment of the packs and the mods, its logs/ folder and the Fabric lines of its latest.log.
//
// Wave U6C (D-228, D-231, D-233): a collection of NeoForge mods (profile.modLoader) is checked against
// the version's NeoForge agent (`neoforgeModGame`), its instance is the one of that agent's family, and
// its diagnostics read NeoForge's lines of latest.log (neoforgeLogTail). Other collections: as before.
import { lstat, readdir } from 'node:fs/promises'
import path from 'node:path'
import {
  collectionModLoader,
  type CollectionProfile,
  type KeptModLoader,
  type ModRef,
  type ResourcePackRef,
} from '@mas/contracts'
import {
  collectionAgentLoader,
  createLogger,
  dataFolders,
  environmentAsset,
  environmentDiagnostics,
  environmentElements,
  environmentId,
  environmentModChecks,
  environmentOverrides,
  environmentView,
  errorCode,
  fabricLogTail,
  instanceFolderName,
  modLoaderOfRecords,
  neoforgeLogTail,
  noModGame,
  readCollectionManifest,
  readLogTail,
  resolveEnvironment,
  safeJoin,
  setEnvironment,
  type EnvironmentAccess,
  type EnvironmentInstance,
  type Logger,
} from '@mas/core'
import { agentOfLoader, gameEnvironment, modStoreOf, packStoreOf } from './backend.ts'
import { runningOn } from './collectionCommands.ts'
import type { CommandHandlers, EngineContext } from './context.ts'
import { EngineError, withModLoader } from './errors.ts'
import { collectionDir, openReadyLibrary, readyLibraryRoot, summaryOf } from './libraryAccess.ts'

/** The records of core (the pack store, the search for a vanilla image) in the engine's log. */
function engineLogger(ctx: EngineContext): Logger {
  return createLogger({
    scope: 'engine.environments',
    level: 'info',
    sink: ({ message, ...fields }) => ctx.log(message, fields),
  })
}

async function dataDirOf(ctx: EngineContext): Promise<string> {
  return (await ctx.locations()).paths.dataDir.path
}

/**
 * An operation works on the collection (an export, which only reads its latest revision, does not
 * count), the library is verified, or a command holds it: its environment cannot change (lock `busy`).
 */
function isBusy(ctx: EngineContext, collectionId: string): boolean {
  return runningOn(ctx, collectionId) !== undefined || ctx.operations.heldBy(collectionId) !== undefined
}

/** Bytes of the regular files under `dir`, links never followed; null when there is no such folder. */
async function folderBytes(dir: string): Promise<number | null> {
  let info
  try {
    info = await lstat(dir)
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return null
    throw error
  }
  if (!info.isDirectory()) return null
  let bytes = 0
  const pending = [dir]
  for (let folder = pending.pop(); folder !== undefined; folder = pending.pop()) {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const child = safeJoin(folder, entry.name)
      if (entry.isDirectory()) pending.push(child)
      else if (entry.isFile()) bytes += (await lstat(child)).size
    }
  }
  return bytes
}

/**
 * The folder name of the instance a game of `version` launches in for these packs and mods
 * (instanceFolderName: the shared `<version>__<family>` for the game alone,
 * `<version>__<family>__<env-id>` for an environment; environmentId keeps the U6A id of a packs-only
 * environment, D-223), as the launch names it (backend.ts instanceEnvironmentOf).
 */
function instanceIdOf(
  version: string,
  family: string,
  resourcePacks: readonly ResourcePackRef[],
  mods: readonly ModRef[],
): string {
  const empty = resourcePacks.length === 0 && mods.length === 0
  return instanceFolderName({
    gameVersion: version,
    family,
    environment: empty ? undefined : { id: environmentId(resourcePacks, mods), resourcePacks: [] },
  })
}

/** The instance of these packs and mods and its disk use; null while it was never prepared. */
async function instanceOf(
  dataDir: string,
  version: string,
  family: string,
  resourcePacks: readonly ResourcePackRef[],
  mods: readonly ModRef[],
): Promise<EnvironmentInstance | null> {
  const id = instanceIdOf(version, family, resourcePacks, mods)
  const bytes = await folderBytes(safeJoin(dataFolders(dataDir).instances, id))
  return bytes === null ? null : { id, bytes }
}

/** Loader and error lines of the game log kept for the diagnostics (D-227), the last ones. */
export const DIAGNOSTICS_LOG_LINES = 200

/** A folder, links not followed; false when absent or anything else. */
async function isFolder(folder: string): Promise<boolean> {
  return lstat(folder).then(
    (info) => info.isDirectory(),
    () => false,
  )
}

/**
 * The game's logs/ folder of the instance the collection's environment launches in (the shared
 * instance for the game alone), where Fabric Loader writes latest.log; null when no agent is built
 * for the version or the game never ran there (the folder is made by the first launch, D-227). Wave
 * U6C: a collection of NeoForge mods launches in the instance of the version's NeoForge agent family.
 */
async function logFolderOf(
  ctx: EngineContext,
  dataDir: string,
  profile: Pick<CollectionProfile, 'resourcePacks' | 'mods' | 'modLoader'>,
  version: string,
): Promise<string | null> {
  const agents = (await ctx.backend.services(dataDir)).agents
  const family = agentOfLoader(agents, version, collectionAgentLoader(profile) ?? 'fabric')?.family ?? null
  if (family === null) return null
  const id = instanceIdOf(version, family, profile.resourcePacks, profile.mods ?? [])
  const folder = safeJoin(dataFolders(dataDir).instances, id, 'game', 'logs')
  return (await isFolder(folder)) ? folder : null
}

/**
 * The tail of `<logs>/latest.log` the diagnostics show (D-227): the end of the file (at most
 * FABRIC_LOG_TAIL_BYTES, readLogTail), filtered to Fabric Loader's and the error lines (fabricLogTail),
 * the last DIAGNOSTICS_LOG_LINES; null without log. Wave U6C (D-233): NeoForge's lines (neoforgeLogTail)
 * for a collection of NeoForge mods.
 */
async function logTailOf(logFolder: string | null, loader: KeptModLoader): Promise<string | null> {
  if (logFolder === null) return null
  let text: string
  try {
    text = await readLogTail(safeJoin(logFolder, 'latest.log'))
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return null
    throw error
  }
  const tail =
    loader === 'neoforge' ? neoforgeLogTail(text, DIAGNOSTICS_LOG_LINES) : fabricLogTail(text, DIAGNOSTICS_LOG_LINES)
  return tail === '' ? null : tail
}

/** What only the engine knows of the environment of a collection of `version` (busy apart). */
async function accessFor(ctx: EngineContext, dataDir: string, version: string): Promise<EnvironmentAccess> {
  const logger = engineLogger(ctx)
  const services = await ctx.backend.services(dataDir)
  // No agent of the loader for the version: no instance can exist for it (wave U6C: a NeoForge list
  // launches in the instance of the version's NeoForge agent family).
  const familyOf = (loader: KeptModLoader) => agentOfLoader(services.agents, version, loader)?.family ?? null
  return {
    store: packStoreOf(dataDir, logger),
    clientJar: await ctx.backend.installedClientJar(dataDir, version),
    instance: (resourcePacks, mods, loader) => {
      const family = familyOf(mods.length === 0 ? 'fabric' : loader)
      return family === null ? Promise.resolve(null) : instanceOf(dataDir, version, family, resourcePacks, mods)
    },
    logger,
    modStore: modStoreOf(dataDir, logger),
    modGame: await ctx.backend.modGame(dataDir, version),
    neoforgeModGame: await ctx.backend.modGame(dataDir, version, 'neoforge'),
  }
}

/**
 * The game's logs/ folder of the instance of a collection's environment (`paths.folder` target
 * `environment-logs`, D-227); EngineError `environment-not-launched` before its first launch.
 */
export async function environmentLogFolder(ctx: EngineContext, collectionId: string): Promise<string> {
  const { manifest } = await collectionOf(ctx, collectionId)
  const folder = await logFolderOf(ctx, await dataDirOf(ctx), manifest.profile, manifest.minecraftVersion)
  if (folder === null) {
    throw new EngineError(
      'environment-not-launched',
      `the game was never launched with the environment of "${collectionId}": it has no logs folder yet`,
    )
  }
  return folder
}

/** The library and collection.json of a collection the window names (`not-found` otherwise). */
async function collectionOf(ctx: EngineContext, collectionId: string) {
  const { root, listing } = await openReadyLibrary(ctx)
  const manifest = await readCollectionManifest(collectionDir(root, summaryOf(listing, collectionId)))
  return { root, manifest }
}

/**
 * Refuses at once, before any operation or download, a game for this environment that could not be
 * prepared (EnvironmentError: a pack no longer kept, incompatible, not accepted, too many…), when
 * the version is installed already. Otherwise the same check runs once the version is prepared,
 * before any launch (backend.ts, gameEnvironment). Wave U6B (D-222): the mods are checked now even
 * when the version is not installed (their checks need no game file; the Java checks then wait for
 * the launch), so that a list that cannot launch never starts a download. Wave U6C (D-231): a list of
 * NeoForge mods is checked with FancyModLoader's rules against the version's NeoForge agent.
 */
export async function assertEnvironmentReady(
  ctx: EngineContext,
  dataDir: string,
  profile: Pick<CollectionProfile, 'resourcePacks' | 'mods' | 'modLoader'>,
  version: string,
): Promise<void> {
  const mods = profile.mods ?? []
  if (profile.resourcePacks.length === 0 && mods.length === 0) return
  const clientJar = await ctx.backend.installedClientJar(dataDir, version)
  if (clientJar === null && mods.length === 0) return
  const loader = collectionAgentLoader(profile)
  const modGame = mods.length === 0 ? null : await ctx.backend.modGame(dataDir, version, loader ?? 'fabric')
  const logger = engineLogger(ctx)
  if (clientJar === null) {
    // The packs wait for the version's files; the mods are checked alone.
    await resolveEnvironment(packStoreOf(dataDir, logger), [], version, null, {
      store: modStoreOf(dataDir, logger),
      refs: mods,
      game: modGame ?? noModGame(version),
      ...(loader === undefined ? {} : { loader }),
    }).catch((error: unknown) => {
      throw withModLoader(error, loader ?? 'fabric')
    })
    return
  }
  await gameEnvironment(dataDir, profile.resourcePacks, mods, version, clientJar, modGame, logger, loader)
}

export const environmentCommands = {
  'packs.list': async (ctx) => {
    // A record that cannot be read is not listed: the store says which in the engine's log.
    const { packs } = await packStoreOf(await dataDirOf(ctx), engineLogger(ctx)).list()
    return { packs }
  },

  'packs.import': async (ctx, { path: input, origin }) => {
    // A pack is read from where the user chose it; a relative path would depend on the engine's folder.
    if (!path.isAbsolute(input)) {
      throw new EngineError('invalid-path', `the pack to import must be given by its full path: ${input}`)
    }
    const store = packStoreOf(await dataDirOf(ctx), engineLogger(ctx))
    // Outside any collection and the store of versions: it runs beside the other operations.
    const started = ctx.operations.start({
      kind: 'pack-import',
      collectionId: null,
      game: false,
      stage: 'importing',
      cancellable: true,
      run: (op) =>
        store.import(input, origin, {
          signal: op.signal,
          onProgress: (progress) =>
            op.progress({ done: progress.doneBytes, total: progress.totalBytes, unit: 'bytes' }),
        }),
    })
    return { operationId: started.id }
  },

  'environment.get': async (ctx, { collectionId }) => {
    const { root, manifest } = await collectionOf(ctx, collectionId)
    const access = await accessFor(ctx, await dataDirOf(ctx), manifest.minecraftVersion)
    return environmentView(root, collectionId, { ...access, busy: isBusy(ctx, collectionId) })
  },

  'environment.set': async (ctx, { collectionId, resourcePacks, mods, confirm }) => {
    const { root, manifest } = await collectionOf(ctx, collectionId)
    const access = await accessFor(ctx, await dataDirOf(ctx), manifest.minecraftVersion)
    // Read and held with no await in between: while the change is written no operation starts on the
    // collection (D-216). When busy, core refuses it (`locked`) after the frozen and staged locks.
    const busy = isBusy(ctx, collectionId)
    const release = busy ? () => undefined : ctx.operations.hold(collectionId, 'its environment is being changed')
    const options = { now: () => ctx.now() }
    // Wave U6B: `mods` absent keeps the collection's mods (a packs-only change writes exactly as U6A).
    const request = { resourcePacks, confirm, ...(mods === undefined ? {} : { mods }) }
    let view
    try {
      view = await setEnvironment(root, collectionId, request, { ...access, busy }, options)
    } catch (error) {
      // D-231: a refused list is told in the words of the loader it was checked with, as core chose it:
      // its records' loader, else (none kept, or both) the collection's.
      const wanted = mods ?? manifest.profile.mods ?? []
      const records = await Promise.all(wanted.map((ref) => access.modStore.get(ref.sha256).catch(() => null)))
      const listed = modLoaderOfRecords(records)
      throw withModLoader(error, listed === null || listed === 'mixed' ? collectionModLoader(manifest.profile) : listed)
    } finally {
      release()
    }
    // Core does not say whether it wrote (the same packs write nothing): the change is announced anyway.
    ctx.emit('library.changed', { collectionIds: [collectionId] })
    return view
  },

  'environment.overrides': async (ctx, { collectionId, source, offset, limit }) =>
    environmentOverrides(await readyLibraryRoot(ctx), collectionId, { source, offset, limit }),

  'environment.asset': async (ctx, { collectionId, key }) =>
    environmentAsset(await readyLibraryRoot(ctx), collectionId, key, { logger: engineLogger(ctx) }),

  // ---- Wave U6B: Fabric mods

  'mods.list': async (ctx) => {
    // A record that cannot be read is not listed: the store says which in the engine's log.
    const { mods } = await modStoreOf(await dataDirOf(ctx), engineLogger(ctx)).list()
    return { mods }
  },

  'mods.import': async (ctx, { paths }) => {
    // A jar is read from where the user chose it; a relative path would depend on the engine's folder.
    const relative = paths.find((input) => !path.isAbsolute(input))
    if (relative !== undefined) {
      throw new EngineError('invalid-path', `each mod to import must be given by its full path: ${relative}`)
    }
    const store = modStoreOf(await dataDirOf(ctx), engineLogger(ctx))
    // Outside any collection and the store of versions: it runs beside the other operations. Each jar
    // is kept or refused on its own (D-220); only a cancellation ends the operation early.
    const started = ctx.operations.start({
      kind: 'mod-import',
      collectionId: null,
      game: false,
      stage: 'importing',
      cancellable: true,
      run: (op) =>
        store.importJars(paths, {
          signal: op.signal,
          onProgress: (progress) =>
            op.progress({ done: progress.doneFiles, total: progress.totalFiles, unit: 'files' }),
        }),
    })
    return { operationId: started.id }
  },

  'environment.modChecks': async (ctx, { collectionId, mods }) => {
    const { root, manifest } = await collectionOf(ctx, collectionId)
    const access = await accessFor(ctx, await dataDirOf(ctx), manifest.minecraftVersion)
    return environmentModChecks(root, { collectionId, mods }, access)
  },

  'environment.elements': async (ctx, { collectionId, namespace, origin, offset, limit }) => {
    const root = await readyLibraryRoot(ctx)
    const logger = engineLogger(ctx)
    return environmentElements(
      root,
      { collectionId, namespace, origin, offset, limit },
      { modStore: modStoreOf(await dataDirOf(ctx), logger), logger },
    )
  },

  'environment.diagnostics': async (ctx, { collectionId }) => {
    const { root, manifest } = await collectionOf(ctx, collectionId)
    const dataDir = await dataDirOf(ctx)
    const access = await accessFor(ctx, dataDir, manifest.minecraftVersion)
    const logFolder = await logFolderOf(ctx, dataDir, manifest.profile, manifest.minecraftVersion)
    return environmentDiagnostics(
      root,
      { collectionId },
      {
        ...access,
        busy: isBusy(ctx, collectionId),
        logFolder,
        logTail: (loader) => logTailOf(logFolder, loader),
        dataDir,
        homeDir: ctx.pathContext.homeDir,
      },
    )
  },
} satisfies Pick<
  CommandHandlers,
  | 'packs.list'
  | 'packs.import'
  | 'environment.get'
  | 'environment.set'
  | 'environment.overrides'
  | 'environment.asset'
  | 'mods.list'
  | 'mods.import'
  | 'environment.modChecks'
  | 'environment.elements'
  | 'environment.diagnostics'
>
