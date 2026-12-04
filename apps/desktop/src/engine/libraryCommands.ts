// The library folder (wave 07, section 6.3): its state, its creation, the choice of another folder
// and the verification of every collection. The old folder is never touched when another is chosen.
import type { LibraryStatus } from '@mas/contracts/ipc'
import {
  initLibrary,
  libraryVerifyOutput,
  openLibrary,
  updateSettings,
  verifyLibraryCollection,
  type CollectionVerification,
} from '@mas/core'
import { type CommandHandlers, type EngineContext } from './context.ts'
import { EngineError } from './errors.ts'
import { assertLibraryFolder } from './folderPolicy.ts'
import { libraryStatusOf, openReadyLibrary, recoverOpenJournals } from './libraryAccess.ts'
import { isAbsoluteFolder } from './settingsCommands.ts'

/** The state of the library; a ready library is opened, its open transactions recovered. */
async function currentStatus(ctx: EngineContext): Promise<LibraryStatus> {
  const root = (await ctx.locations()).paths.libraryDir.path
  const status = await libraryStatusOf(root)
  if (status.state === 'ready') {
    try {
      await recoverOpenJournals(ctx, root)
    } catch (error) {
      ctx.log('the open transactions of the library could not be looked at', error)
    }
  }
  return status
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

export const libraryCommands = {
  'library.status': (ctx) => currentStatus(ctx),

  'library.init': async (ctx) => {
    const { paths } = await ctx.locations()
    const root = paths.libraryDir.path
    // Whoever chose the folder (the window, settings.json, MAS_LIBRARY_DIR), nothing is written in a refused one.
    await assertLibraryFolder(ctx.pathContext, paths, root)
    await initLibrary(root)
    ctx.emit('library.changed', { collectionIds: [] })
    return libraryStatusOf(root)
  },

  'library.setFolder': async (ctx, payload) => {
    const { paths } = await ctx.locations()
    if (paths.libraryDir.source === 'env') {
      throw new EngineError(
        'env-override',
        `the library folder is set by MAS_LIBRARY_DIR (${paths.libraryDir.path}): the window cannot change it`,
      )
    }
    if (!isAbsoluteFolder(ctx, payload.path)) {
      throw new EngineError('invalid-request', `${payload.path} is not an absolute folder`)
    }
    // The path comes from the window: nothing proves it came from the folder picker.
    await assertLibraryFolder(ctx.pathContext, paths, payload.path)
    const running = ctx.operations.running()
    if (running.length > 0 || ctx.operations.holdsAny()) {
      throw new EngineError('busy', 'operations run on the current library: choose another folder once they end')
    }
    await updateSettings(paths.settingsFile, (current) => ({ ...current, libraryDir: payload.path }))
    ctx.emit('library.changed', { collectionIds: [] })
    return currentStatus(ctx)
  },

  'library.verify': async (ctx) => {
    // No recovery here: a transaction left open is one of the anomalies the verification reports.
    const { root, listing } = await openReadyLibrary(ctx, { recover: false })
    const ids = listing.collections.map((collection) => collection.id)
    const started = ctx.operations.start({
      kind: 'verify',
      collectionId: null,
      game: false,
      stage: 'verifying',
      // Read only: the verification may stop between two collections.
      cancellable: true,
      run: async (op) => {
        const collections: CollectionVerification[] = []
        op.stage('verifying', { done: 0, total: ids.length, unit: 'collections' })
        for (const id of ids) {
          op.signal.throwIfAborted()
          try {
            collections.push(
              await verifyLibraryCollection(root, id, {
                generator: ctx.generator,
                now: () => ctx.now(),
                onWarning: (warning) => ctx.log(warning),
              }),
            )
          } catch (error) {
            const summary = listing.collections.find((collection) => collection.id === id)
            collections.push({
              collectionId: id,
              minecraftVersion: summary?.minecraftVersion ?? null,
              frozen: summary?.frozen ?? null,
              result: null,
              error: message(error),
              report: null,
              reportError: null,
              actions: [],
            })
          }
          op.progress({ done: collections.length, total: ids.length, unit: 'collections' })
        }
        const findings = collections.reduce((total, item) => total + (item.result?.findings.length ?? 0), 0)
        return libraryVerifyOutput(await openLibrary(root, { recover: false }), {
          collections,
          orphans: listing.orphans,
          findings,
        })
      },
      onFinished: () => ctx.emit('library.changed', { collectionIds: ids }),
    })
    return { operationId: started.id }
  },
} satisfies Pick<CommandHandlers, 'library.status' | 'library.init' | 'library.setFolder' | 'library.verify'>
