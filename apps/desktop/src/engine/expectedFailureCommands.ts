// Failures acknowledged as expected (D-248): the window marks a failure of a collection as expected for
// its code, one element or every failure of one code, and takes one back ("No longer expected"). Sent
// only after a confirmation that says no image is produced or replaced (I-1). The workflow of @mas/core
// writes METADATA/expected-failures.json through a transaction and refuses a frozen collection and a
// failure the collection does not show; the engine refuses at once while an operation runs on the
// collection, as a decision on its preview is.
import type { ExpectedFailure } from '@mas/contracts'
import { expectedFailuresOf, expectFailures, unexpectFailures } from '@mas/core'
import { runningOn } from './collectionCommands.ts'
import type { CommandHandlers, EngineContext } from './context.ts'
import { EngineError } from './errors.ts'
import { openReadyLibrary, summaryOf } from './libraryAccess.ts'

function assertNotRunning(ctx: EngineContext, id: string): void {
  const running = runningOn(ctx, id)
  if (running !== undefined) {
    throw new EngineError(
      'busy',
      `an operation (${running.kind}) runs on the collection "${id}": change its expected failures once it ends`,
    )
  }
}

/**
 * The acknowledgements of a collection folder for the window; none, said in the log, when the file
 * cannot be read: every failure then shows as new, never the other way round.
 */
export async function expectedFailuresForWindow(
  ctx: EngineContext,
  dir: string,
  id: string,
): Promise<ExpectedFailure[]> {
  try {
    return [...(await expectedFailuresOf(dir))]
  } catch (error) {
    ctx.log(`the expected failures of "${id}" cannot be read: every failure shows as new`, error)
    return []
  }
}

export const expectedFailureCommands = {
  'collections.expectFailures': async (ctx, { id, failures }) => {
    const { root, listing } = await openReadyLibrary(ctx)
    summaryOf(listing, id)
    assertNotRunning(ctx, id)
    const result = await expectFailures(root, id, failures, { now: () => ctx.now() })
    if (result.changed > 0) ctx.emit('library.changed', { collectionIds: [id] })
    return { collectionId: id, changed: result.changed, failures: [...result.failures] }
  },

  'collections.unexpectFailures': async (ctx, { id, keys }) => {
    const { root, listing } = await openReadyLibrary(ctx)
    summaryOf(listing, id)
    assertNotRunning(ctx, id)
    const result = await unexpectFailures(root, id, keys, { now: () => ctx.now() })
    if (result.changed > 0) ctx.emit('library.changed', { collectionIds: [id] })
    return { collectionId: id, changed: result.changed, failures: [...result.failures] }
  },
} satisfies Pick<CommandHandlers, 'collections.expectFailures' | 'collections.unexpectFailures'>
