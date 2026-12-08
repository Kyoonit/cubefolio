// The long operations on one collection (wave 07, sections 6.3 and 6.8): the first generation,
// the integration and the discarding of what waits in the staging area, the verification. Each is
// refused at once when it cannot run (frozen, licence, busy…), then runs as an operation whose
// result has the schema of the matching `mas … --json` output. Wave 08: the generation is shown by
// the rendering studio (studioObserver.ts); updates and regenerations are in updateCommands.ts. Wave
// U6A: the game of a generation is prepared with the collection's resource packs (D-215, D-216); wave
// U6B with its Fabric mods too, and a launch Fabric Loader refuses ends with the loader's sentence; wave
// U6C with its NeoForge mods and the version's NeoForge agent (modLoader), FML's refusal told the same way.
import {
  CLI_OUTPUT_SCHEMA_VERSION,
  collectionModLoader,
  computePlanCounts,
  type CollectionManifest,
  type UpdatePlan,
} from '@mas/contracts'
import type { OperationProgress } from '@mas/contracts/ipc'
import {
  decideElements,
  discardOutput,
  discardPreview,
  FrozenCollectionError,
  integrateCollection,
  integrateOutput,
  libraryVerifyOutput,
  openLibrary,
  previewCollection,
  previewOutcomeOutput,
  readCollectionManifest,
  selectDiscardTarget,
  verifyLibrary,
  type DownloadProgress,
  type RenderProgress,
  type WorkflowEnv,
} from '@mas/core'
import { gameMemoryMb, type CommandHandlers, type EngineContext } from './context.ts'
import { EngineError, launchRefusals } from './errors.ts'
import { isIntegrable, waitingPreview } from './collectionCommands.ts'
import { assertEnvironmentReady } from './environmentCommands.ts'
import { assertVersionFree, downloadsVersion, startWithVersion } from './gameVersions.ts'
import { pregenerateInBackground } from './explorerCommands.ts'
import { collectionDir, openReadyLibrary, summaryOf } from './libraryAccess.ts'
import { refreshKeptOutputs } from './exportCommands.ts'
import { collectionHasKeptOutputs } from './keptOutputs.ts'
import type { OperationContext } from './operations.ts'
import { hasStaged, observeGameRun, studioOf } from './studioObserver.ts'

/** Bytes when every size is known, files otherwise. Each download phase starts again from zero. */
export function downloadProgress(progress: DownloadProgress): OperationProgress {
  return progress.totalBytes === null
    ? { done: progress.doneFiles, total: progress.totalFiles, unit: 'files' }
    : { done: progress.doneBytes, total: progress.totalBytes, unit: 'bytes' }
}

/** Elements of the render session; the total is unknown (0) until the enumeration listed them. */
export function renderProgress(progress: RenderProgress): OperationProgress {
  return { done: progress.done, total: progress.total > 0 ? progress.total : null, unit: 'elements' }
}

/** The environment of the workflows of one operation: signal and progress; reports in English (D-134). */
export function workflowEnv(ctx: EngineContext, op: OperationContext, withSignal: boolean): WorkflowEnv {
  return {
    generator: ctx.generator,
    now: () => ctx.now(),
    ...(withSignal ? { signal: op.signal } : {}),
    onProgress: (progress) =>
      op.stage(progress.stage, progress.render === undefined ? undefined : renderProgress(progress.render)),
  }
}

const isPending = (entry: UpdatePlan['entries'][number]): boolean =>
  (entry.class === 'new' || entry.class === 'updated') && entry.decision === 'pending'

/** D-245: the new and updated elements of a plan nobody decided on yet; a rejected one is left out. */
export function pendingKeys(plan: UpdatePlan): string[] {
  return plan.entries.filter(isPending).map((entry) => entry.key)
}

/** D-246: the plan as `acceptPending` would make it, in memory only (the integration summary). */
export function withPendingAccepted(plan: UpdatePlan): UpdatePlan {
  const entries = plan.entries.map((entry) => (isPending(entry) ? { ...entry, decision: 'accepted' as const } : entry))
  return { ...plan, entries, counts: computePlanCounts(entries) }
}

/** collection.json of a collection the engine may change: not frozen, no operation on it. */
export async function changeable(ctx: EngineContext, id: string, attempted: string) {
  const opened = await openReadyLibrary(ctx)
  const summary = summaryOf(opened.listing, id)
  const dir = collectionDir(opened.root, summary)
  const manifest: CollectionManifest = await readCollectionManifest(dir)
  if (manifest.frozen) throw new FrozenCollectionError(manifest, attempted)
  return { ...opened, summary, dir, manifest }
}

export const collectionOperations = {
  'collections.generate': async (ctx, { id }) => {
    const { root, summary, dir, manifest } = await changeable(ctx, id, `generate the collection "${id}"`)
    if (manifest.revision > 0) {
      throw new EngineError(
        'unavailable',
        `the collection "${id}" was generated already (revision ${manifest.revision}): preview its update ` +
          'from the Updates screen instead',
      )
    }
    if (isIntegrable(await waitingPreview(ctx, dir, summary), manifest)) {
      throw new EngineError(
        'preview-exists',
        `the generation of "${id}" waits in the staging area: integrate it or discard it first`,
      )
    }
    const version = manifest.minecraftVersion
    const { paths, settings } = await ctx.locations()
    const dataDir = paths.dataDir.path
    const services = await ctx.backend.services(dataDir)
    if (!services.agents.supportedVersions().includes(version)) {
      throw new EngineError('unsupported-version', `no capture agent is built for Minecraft ${version} yet`)
    }
    // D-06: nothing is downloaded nor launched before the attestation.
    if (settings.licenseOwnership === undefined) {
      throw new EngineError(
        'license-required',
        'Minecraft: Java Edition is downloaded and launched only for people who own it: attest it first',
      )
    }
    assertVersionFree(ctx, version, `generate "${id}"`, downloadsVersion)
    // Wave U6A: packs the version cannot take are refused now when the version is installed; U6B: mods
    // that cannot launch, always.
    await assertEnvironmentReady(ctx, dataDir, manifest.profile, version)
    const refusals = launchRefusals(version)
    const hasKeptOutputs = await collectionHasKeptOutputs(settings, root, id)
    const started = startWithVersion(ctx, version, {
      kind: 'generate',
      collectionId: id,
      game: true,
      stage: 'preparing',
      cancellable: true,
      run: (op) =>
        observeGameRun(
          ctx,
          op.signal,
          {
            operationId: op.id,
            kind: 'generate',
            collectionId: id,
            version,
            collectionDir: dir,
            profile: manifest.profile,
            hasKeptOutputs,
          },
          async (studio) => {
            const startedAt = Date.now()
            // Read once the operation holds the collection: its packs and mods can no longer change (D-216).
            const { profile } = await readCollectionManifest(dir)
            const game = await ctx.backend.prepareGame({
              dataDir,
              version,
              resourcePacks: profile.resourcePacks,
              mods: profile.mods ?? [],
              modLoader: collectionModLoader(profile),
              memoryMb: gameMemoryMb(settings),
              signal: op.signal,
              onProgress: (progress) => op.stage('preparing', downloadProgress(progress)),
              watcher: studio.watcher,
              onLaunchRefused: refusals.onLaunchRefused,
            })
            op.signal.throwIfAborted()
            let latest: string | null = null
            if (manifest.kind === 'current') {
              try {
                latest = (await services.catalog.load({ signal: op.signal })).latest.release
                ctx.latestRelease = latest
              } catch (error) {
                op.signal.throwIfAborted()
                ctx.log('the latest release could not be read: the report flags no stale preview', error)
              }
            }
            const env = studio.env(workflowEnv(ctx, op, true))
            const preview = await previewCollection(
              { library: root, collection: id, game, latestVersion: latest },
              env,
            ).catch((error: unknown) => {
              throw refusals.explain(error)
            })
            // Rendered and staged: what follows is short and is finished, never cut.
            op.commit()
            let status = preview.plan.status
            let counts = preview.counts
            if (preview.counts.new + preview.counts.updated > 0) {
              const decided = await decideElements(
                { library: root, collection: id, selection: { allNew: true, allUpdated: true }, decision: 'accepted' },
                workflowEnv(ctx, op, false),
              )
              status = decided.plan.status
              counts = decided.counts
            }
            studio.staged(hasStaged(preview.counts))
            return {
              schema: CLI_OUTPUT_SCHEMA_VERSION,
              library: root,
              operation: 'preview' as const,
              ok: true,
              interrupted: false,
              collections: [
                {
                  collectionId: id,
                  version: game.version,
                  status: 'done' as const,
                  result: { ...previewOutcomeOutput(dir, preview), status, counts },
                  error: null,
                  durationMs: Math.max(0, Math.round(Date.now() - startedAt)),
                },
              ],
            }
          },
        ),
      onFinished: () => ctx.emit('library.changed', { collectionIds: [id] }),
    })
    return { operationId: started.id }
  },

  'collections.integrate': async (ctx, { id, acceptPending }) => {
    const { root, dir, summary, manifest } = await changeable(ctx, id, `integrate images into the collection "${id}"`)
    if (summary.staged.length === 0) {
      throw new EngineError('no-preview', `nothing waits in the staging area of "${id}"`)
    }
    const shown = await waitingPreview(ctx, dir, summary)
    if (!isIntegrable(shown, manifest)) {
      throw new EngineError(
        'plan-state',
        `the preview of "${id}" is not ready to integrate (interrupted, or made at another revision): ` +
          'generate again to finish it, or discard it',
      )
    }
    const started = ctx.operations.start({
      kind: 'integrate',
      collectionId: id,
      game: false,
      stage: 'integrating',
      // A journaled transaction: once started it is finished (or undone at the next opening).
      cancellable: false,
      run: async (op) => {
        op.commit()
        studioOf(ctx).followUp(id, 'integrate', 'running')
        const env = workflowEnv(ctx, op, false)
        // D-245: "Integrate all" accepts what is still pending, in the same operation, so nothing that
        // was shown as waiting is left behind by an integration that advances the revision.
        const plan = shown?.plan ?? null
        const keys = acceptPending === true && plan !== null ? pendingKeys(plan) : []
        if (keys.length > 0) {
          await decideElements({ library: root, collection: id, selection: { keys }, decision: 'accepted' }, env)
        }
        const result = await integrateCollection({ library: root, collection: id, confirm: true }, env)
        return integrateOutput(root, dir, result)
      },
      onFinished: (snapshot) => {
        ctx.emit('library.changed', { collectionIds: [id] })
        const integrated = snapshot.state === 'succeeded'
        studioOf(ctx).followUp(id, 'integrate', integrated ? 'done' : 'failed')
        // The explorer's thumbnails of the new images, made while the user looks elsewhere (D-82).
        void pregenerateInBackground(ctx, id)
        // Wave U3 (D-155): the exports kept in step with the collection are made again.
        if (integrated) {
          refreshKeptOutputs(ctx, id).catch((error: unknown) => {
            ctx.log(`the kept outputs of "${id}" could not be exported again`, error)
          })
        }
      },
    })
    return { operationId: started.id }
  },

  'collections.discard': async (ctx, { id }) => {
    const { root, dir } = await changeable(ctx, id, `discard the staged images of "${id}"`)
    // The same choice as the workflow (no-preview, ambiguous-preview), refused before the operation.
    const target = await selectDiscardTarget(dir, id, null)
    const started = ctx.operations.start({
      kind: 'discard',
      collectionId: id,
      game: false,
      stage: 'discarding',
      cancellable: false,
      run: async (op) => {
        op.commit()
        const result = await discardPreview(
          { library: root, collection: id, version: target.staged.minecraftVersion, confirm: true },
          workflowEnv(ctx, op, false),
        )
        return discardOutput(root, dir, target, result)
      },
      onFinished: () => ctx.emit('library.changed', { collectionIds: [id] }),
    })
    return { operationId: started.id }
  },

  'collections.verify': async (ctx, { id }) => {
    // No recovery: a transaction left open is one of the anomalies the verification reports.
    const { root, listing } = await openReadyLibrary(ctx, { recover: false })
    summaryOf(listing, id)
    const started = ctx.operations.start({
      kind: 'verify',
      collectionId: id,
      game: false,
      stage: 'verifying',
      cancellable: false,
      run: async () => {
        const verification = await verifyLibrary(root, {
          generator: ctx.generator,
          collectionId: id,
          now: () => ctx.now(),
          onWarning: (warning) => ctx.log(warning),
        })
        return libraryVerifyOutput(await openLibrary(root, { recover: false }), verification)
      },
      onFinished: () => ctx.emit('library.changed', { collectionIds: [id] }),
    })
    return { operationId: started.id }
  },
} satisfies Pick<
  CommandHandlers,
  'collections.generate' | 'collections.integrate' | 'collections.discard' | 'collections.verify'
>
