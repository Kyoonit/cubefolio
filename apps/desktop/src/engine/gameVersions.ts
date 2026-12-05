// Which Minecraft versions each running operation uses (wave 08). The operation manager keeps one
// operation per collection and one game session at a time; an installation from the Versions
// screen and a comparison of assets (wave U4) run beside them, outside the game slot, so the engine
// also refuses to install or compare a version that an operation is preparing or playing, and to
// play a version that is being installed or compared: two downloads of the same files never run at
// once. Nothing is written here.
import type { OperationKind, OperationSnapshot } from '@mas/contracts/ipc'
import type { EngineContext } from './context.ts'
import { EngineError } from './errors.ts'
import type { OperationSpec } from './operations.ts'

interface Claim {
  readonly versions: readonly string[]
  readonly kind: OperationKind
}

const claims = new WeakMap<EngineContext, Map<string, Claim>>()

function claimsOf(ctx: EngineContext): Map<string, Claim> {
  let map = claims.get(ctx)
  if (map === undefined) {
    map = new Map()
    claims.set(ctx, map)
  }
  return map
}

/** The kinds of the running operations that use `version`. */
export function versionUsers(ctx: EngineContext, version: string): OperationKind[] {
  return [...claimsOf(ctx).values()].filter((claim) => claim.versions.includes(version)).map((claim) => claim.kind)
}

/** Refuses with `busy` when `version` is used by an operation `blocks` names. */
export function assertVersionFree(
  ctx: EngineContext,
  version: string,
  attempted: string,
  blocks: (kind: OperationKind) => boolean = () => true,
): void {
  const user = versionUsers(ctx, version).find(blocks)
  if (user !== undefined) {
    throw new EngineError('busy', `an operation (${user}) uses Minecraft ${version}: ${attempted} once it ends`)
  }
}

/** Refuses with `busy` while the data folder is being cleaned (the store of versions may be emptied). */
export function assertNotCleaning(ctx: EngineContext, attempted: string): void {
  if (ctx.operations.running().some((operation) => operation.kind === 'cache-clean')) {
    throw new EngineError('busy', `the cache is being cleaned: ${attempted} once the cleaning ends`)
  }
}

/** The operations that write the files of a version: no game is prepared for it meanwhile. */
export const downloadsVersion = (kind: OperationKind): boolean =>
  kind === 'install' || kind === 'scan' || kind === 'compare'

/** Starts an operation that uses `version`; the claim ends with the operation. */
export function startWithVersion<K extends OperationKind>(
  ctx: EngineContext,
  version: string,
  spec: OperationSpec<K>,
): OperationSnapshot {
  return startWithVersions(ctx, [version], spec)
}

/** The same for an operation that uses several versions (a comparison of assets). */
export function startWithVersions<K extends OperationKind>(
  ctx: EngineContext,
  versions: readonly string[],
  spec: OperationSpec<K>,
): OperationSnapshot {
  const map = claimsOf(ctx)
  let finished = false
  const started = ctx.operations.start({
    ...spec,
    onFinished: (snapshot) => {
      finished = true
      map.delete(snapshot.id)
      spec.onFinished?.(snapshot)
    },
  })
  // Claimed before any other command can run (the operation has not passed its first await yet).
  if (!finished) map.set(started.id, { versions, kind: spec.kind })
  return started
}
