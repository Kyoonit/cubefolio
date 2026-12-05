// The environments of collections (wave U6A, D-210 to D-218): the resource packs kept under
// <data>/environments/packs/ (the list, and the import of a ZIP or a folder as untrusted input, an
// operation that can be cancelled), and the environment of one collection (its view, its change after
// approval, I-6, the elements a pack touches, the sources of one element), through the workflows of
// @mas/core (workflows/environment.ts), as `mas packs` and `mas environment` do. The engine adds what
// only it knows: whether an operation works on the collection (lock `busy`; a change is then refused
// `locked` by core, the code the command line gives too), the client jar of the version when it is
// installed, and the instance the environment launches in with its disk use. Errors keep their codes
// (errors.ts: an EnvironmentError gives its problem, a refused import the store's code).
import { lstat, readdir } from 'node:fs/promises'
import path from 'node:path'
import type { ResourcePackRef } from '@mas/contracts'
import {
  createLogger,
  dataFolders,
  environmentAsset,
  environmentId,
  environmentOverrides,
  environmentView,
  errorCode,
  instanceFolderName,
  readCollectionManifest,
  resolveEnvironment,
  safeJoin,
  setEnvironment,
  type EnvironmentAccess,
  type EnvironmentInstance,
  type Logger,
} from '@mas/core'
import { agentFor, packStoreOf } from './backend.ts'
import { runningOn } from './collectionCommands.ts'
import type { CommandHandlers, EngineContext } from './context.ts'
import { EngineError } from './errors.ts'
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
 * The instance a game of `version` launches in for these packs (instanceFolderName: the shared
 * `<version>__<family>` for the game alone, `<version>__<family>__<env-id>` for an environment) and
 * its disk use; null while it was never prepared.
 */
async function instanceOf(
  dataDir: string,
  version: string,
  family: string,
  resourcePacks: readonly ResourcePackRef[],
): Promise<EnvironmentInstance | null> {
  const id = instanceFolderName({
    gameVersion: version,
    family,
    environment: resourcePacks.length === 0 ? undefined : { id: environmentId(resourcePacks), resourcePacks: [] },
  })
  const bytes = await folderBytes(safeJoin(dataFolders(dataDir).instances, id))
  return bytes === null ? null : { id, bytes }
}

/** What only the engine knows of the environment of a collection of `version` (busy apart). */
async function accessFor(ctx: EngineContext, dataDir: string, version: string): Promise<EnvironmentAccess> {
  const logger = engineLogger(ctx)
  const services = await ctx.backend.services(dataDir)
  // No agent for the version: no instance can exist for it.
  const family = agentFor(services.agents, version)?.family ?? null
  return {
    store: packStoreOf(dataDir, logger),
    clientJar: await ctx.backend.installedClientJar(dataDir, version),
    instance: (resourcePacks) =>
      family === null ? Promise.resolve(null) : instanceOf(dataDir, version, family, resourcePacks),
    logger,
  }
}

/** The library and collection.json of a collection the window names (`not-found` otherwise). */
async function collectionOf(ctx: EngineContext, collectionId: string) {
  const { root, listing } = await openReadyLibrary(ctx)
  const manifest = await readCollectionManifest(collectionDir(root, summaryOf(listing, collectionId)))
  return { root, manifest }
}

/**
 * Refuses at once, before any operation or download, a game for these packs that could not be
 * prepared (EnvironmentError: a pack no longer kept, incompatible, not accepted, too many…), when
 * the version is installed already. Otherwise the same check runs once the version is prepared,
 * before any launch (backend.ts, gameEnvironment).
 */
export async function assertEnvironmentReady(
  ctx: EngineContext,
  dataDir: string,
  resourcePacks: readonly ResourcePackRef[],
  version: string,
): Promise<void> {
  if (resourcePacks.length === 0) return
  const clientJar = await ctx.backend.installedClientJar(dataDir, version)
  if (clientJar === null) return
  await resolveEnvironment(packStoreOf(dataDir, engineLogger(ctx)), resourcePacks, version, clientJar)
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

  'environment.set': async (ctx, { collectionId, resourcePacks, confirm }) => {
    const { root, manifest } = await collectionOf(ctx, collectionId)
    const access = await accessFor(ctx, await dataDirOf(ctx), manifest.minecraftVersion)
    // Read and held with no await in between: while the change is written no operation starts on the
    // collection (D-216). When busy, core refuses it (`locked`) after the frozen and staged locks.
    const busy = isBusy(ctx, collectionId)
    const release = busy ? () => undefined : ctx.operations.hold(collectionId, 'its resource packs are being changed')
    const options = { now: () => ctx.now() }
    let view
    try {
      view = await setEnvironment(root, collectionId, { resourcePacks, confirm }, { ...access, busy }, options)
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
} satisfies Pick<
  CommandHandlers,
  'packs.list' | 'packs.import' | 'environment.get' | 'environment.set' | 'environment.overrides' | 'environment.asset'
>
