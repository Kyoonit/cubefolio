// Updates of a generated collection (wave 08): the preview of a version, the decisions on what it
// staged, the summary of an integration, and the regeneration of chosen elements. Each refusal that
// needs no game (frozen, never generated, version kept by a historical collection, staging area in
// use, unsupported version, attestation, version in use) is given at once, before any download;
// the workflows of @mas/core check them again. The previews have the schema of
// `mas update preview --json` and `mas collection regenerate --json`; the summary that of
// `mas update integrate --json` without --yes. LIBRARY/ is only changed by an integration. Wave
// U6A: the game of a preview or a regeneration is prepared with the collection's resource packs,
// checked for the version rendered (D-215, D-216).
import {
  CLI_OUTPUT_SCHEMA_VERSION,
  collectionModLoader,
  type AssetCategory,
  type CollectionManifest,
  type RenderType,
  type Settings,
  type UpdateIntegrateOutput,
} from '@mas/contracts'
import {
  decideElements,
  isPendingStaging,
  listStagedVersions,
  planIntegration,
  previewCollection,
  previewOutcomeOutput,
  readCollectionIndex,
  readCollectionManifest,
  readUpdatePlan,
  regenerateCollection,
  selectStagedVersion,
  type PreviewResult,
} from '@mas/core'
import type { EngineServices } from './backend.ts'
import { changeable, downloadProgress, withPendingAccepted, workflowEnv } from './collectionOperations.ts'
import { runningOn } from './collectionCommands.ts'
import { gameMemoryMb, type CommandHandlers, type EngineContext } from './context.ts'
import { assertEnvironmentReady } from './environmentCommands.ts'
import { EngineError, launchRefusals } from './errors.ts'
import { assertNotCleaning, assertVersionFree, downloadsVersion, startWithVersion } from './gameVersions.ts'
import { collectionHasKeptOutputs } from './keptOutputs.ts'
import { hasStaged, observeGameRun, type GameOperationKind } from './studioObserver.ts'

type Changeable = Awaited<ReturnType<typeof changeable>>

/** The latest release of the catalog, remembered for the window; null (logged) when it cannot be read. */
async function latestReleaseOf(
  ctx: EngineContext,
  services: EngineServices,
  signal?: AbortSignal,
): Promise<{ release: string | null; error: unknown }> {
  try {
    const release = (await services.catalog.load(signal === undefined ? {} : { signal })).latest.release
    ctx.latestRelease = release
    return { release, error: null }
  } catch (error) {
    signal?.throwIfAborted()
    ctx.log('the latest release could not be read: the report flags no stale preview', error)
    return { release: null, error }
  }
}

function neverGenerated(id: string): EngineError {
  return new EngineError(
    'invalid-input',
    `the collection "${id}" was never generated: make its first generation from the Collections screen`,
  )
}

/** A historical or custom collection keeps its version (core: assertGameVersion). */
function assertKeepsVersion(manifest: CollectionManifest, version: string): void {
  if (manifest.kind !== 'current' && version !== manifest.minecraftVersion) {
    throw new EngineError(
      'version-mismatch',
      `the collection "${manifest.id}" is ${manifest.minecraftVersion} and a ${manifest.kind} collection keeps its ` +
        `version; ${version} was asked: create another collection for that version`,
      version,
    )
  }
}

/**
 * The staging area as the preview workflow finds it (core: waitingPlan): a pending preview of
 * another version must go first; the same version resumes when it was cut, and is refused when it
 * is rendered already or cannot be read. A staging folder of an integrated or discarded plan is
 * no obstacle. The workflow checks again, with the options and the agent (resume-mismatch).
 */
async function assertStagingFree(dir: string, id: string, version: string, mode: 'preview' | 'regeneration') {
  const staged = await listStagedVersions(dir)
  const others = staged
    .filter((item) => item.minecraftVersion !== version && isPendingStaging(item))
    .map((item) => item.minecraftVersion)
    .sort()
  if (others.length > 0) {
    throw new EngineError(
      'stale-preview',
      `the collection "${id}" has a preview of ${others.join(', ')} waiting: integrate it or discard it before a ` +
        `${mode === 'regeneration' ? 'regeneration' : `preview of ${version}`}`,
      others.join(', '),
    )
  }
  const same = staged.find((item) => item.minecraftVersion === version)
  if (same === undefined) return
  if (same.planProblem !== null) {
    throw new EngineError(
      'plan-state',
      `the plan of ${version} in "${id}" cannot be read (${same.planProblem}): discard the staging area of ${version}`,
    )
  }
  const status = same.plan?.status ?? null
  if (status === 'staged') {
    throw new EngineError(
      'preview-exists',
      `a preview of ${version} waits in the staging area of "${id}": decide on it and integrate it, or discard it`,
    )
  }
  if (status === null && same.newImages + same.updatedImages > 0) {
    throw new EngineError(
      'staging-not-empty',
      `the staging area of ${version} in "${id}" holds images without a plan: discard it first`,
    )
  }
}

/** What playing `version` needs: an agent built for it, the attestation, no cleaning, no install of it. */
function assertCanPlay(
  ctx: EngineContext,
  services: EngineServices,
  settings: Settings,
  version: string,
  attempted: string,
): void {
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
  assertNotCleaning(ctx, attempted)
  assertVersionFree(ctx, version, attempted, downloadsVersion)
}

interface GameRunPlan {
  readonly kind: Extract<GameOperationKind, 'preview' | 'regenerate'>
  readonly target: Changeable
  readonly version: string
  readonly dataDir: string
  readonly settings: Settings
  readonly services: EngineServices
  /** The workflow, once the game is prepared. */
  readonly render: (
    game: Awaited<ReturnType<EngineContext['backend']['prepareGame']>>,
    env: Awaited<ReturnType<typeof workflowEnv>>,
    signal: AbortSignal,
  ) => Promise<PreviewResult>
}

/** Prepares the game, runs the workflow in the studio, and answers like `mas … --json`. */
async function startGameRun(ctx: EngineContext, plan: GameRunPlan): Promise<{ operationId: string }> {
  const { kind, target, version, dataDir, settings } = plan
  const id = target.summary.id
  // Read before the operation starts: whether the export stage may follow this run's integration.
  const hasKeptOutputs = await collectionHasKeptOutputs(settings, target.root, id)
  const refusals = launchRefusals(version)
  const started = startWithVersion(ctx, version, {
    kind,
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
          kind,
          collectionId: id,
          version,
          collectionDir: target.dir,
          profile: target.manifest.profile,
          hasKeptOutputs,
        },
        async (studio) => {
          const startedAt = Date.now()
          // Read once the operation holds the collection: its packs and mods can no longer change (D-216).
          const { profile } = await readCollectionManifest(target.dir)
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
          const env = studio.env(workflowEnv(ctx, op, true))
          // Wave U6B (D-227): a launch Fabric Loader refused ends with the loader's own sentence; wave U6C
          // (D-233): FancyModLoader's too. The game of NeoForge mods runs the version's NeoForge agent.
          const preview = await plan.render(game, env, op.signal).catch((error: unknown) => {
            throw refusals.explain(error)
          })
          // Rendered and staged: nothing is left to cut.
          op.commit()
          studio.staged(hasStaged(preview.counts))
          return {
            schema: CLI_OUTPUT_SCHEMA_VERSION,
            library: target.root,
            operation: kind,
            ok: true,
            interrupted: false,
            collections: [
              {
                collectionId: id,
                version: game.version,
                status: 'done' as const,
                result: previewOutcomeOutput(target.dir, preview),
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
}

/** Keys of the active elements of the index rendered as one of `renders`, sorted. */
async function keysRenderedAs(dir: string, renders: readonly RenderType[]): Promise<string[]> {
  const index = await readCollectionIndex(dir)
  if (index === null) return []
  const wanted = new Set<string>(renders)
  return index.assets
    .filter((asset) => asset.status === 'active' && wanted.has(asset.render))
    .map((asset) => asset.key)
    .sort()
}

export const updateCommands = {
  'updates.preview': async (ctx, { id, version, full }) => {
    const target = await changeable(ctx, id, `preview an update of "${id}"`)
    const { manifest } = target
    if (manifest.revision === 0) throw neverGenerated(id)
    const { paths, settings } = await ctx.locations()
    const dataDir = paths.dataDir.path
    const services = await ctx.backend.services(dataDir)
    let latest: string | null = null
    if (manifest.kind === 'current') {
      const read = await latestReleaseOf(ctx, services)
      latest = read.release
      if (version === undefined && latest === null) {
        throw new EngineError(
          'catalog-unavailable',
          `the latest release of Minecraft could not be read: choose the version to preview for "${id}"`,
          undefined,
          { cause: read.error },
        )
      }
    }
    const wanted = version ?? latest ?? manifest.minecraftVersion
    assertKeepsVersion(manifest, wanted)
    await assertStagingFree(target.dir, id, wanted, 'preview')
    assertCanPlay(ctx, services, settings, wanted, `preview ${wanted} for "${id}"`)
    // Wave U6A: the packs are checked for the version previewed, now when it is installed.
    await assertEnvironmentReady(ctx, dataDir, manifest.profile, wanted)
    return startGameRun(ctx, {
      kind: 'preview',
      target,
      version: wanted,
      dataDir,
      settings,
      services,
      render: (game, env) =>
        previewCollection(
          {
            library: target.root,
            collection: id,
            game,
            full: full === true,
            latestVersion: manifest.kind === 'current' ? latest : null,
          },
          env,
        ),
    })
  },

  'collections.regenerate': async (ctx, { id, keys, categories, renders }) => {
    const target = await changeable(ctx, id, `regenerate elements of "${id}"`)
    const { manifest } = target
    if (manifest.revision === 0) throw neverGenerated(id)
    // Render types are not a scope of the workflow: they become the keys of the index rendered so.
    const fromRenders = renders === undefined ? [] : await keysRenderedAs(target.dir, renders)
    const scopeKeys = [...new Set([...(keys ?? []), ...fromRenders])].sort()
    const scopeCategories: AssetCategory[] = categories === undefined ? [] : [...categories]
    if (scopeKeys.length === 0 && scopeCategories.length === 0) {
      throw new EngineError(
        'invalid-input',
        `no element of "${id}" is rendered as ${(renders ?? []).join(', ')}: choose other render types, keys or categories`,
      )
    }
    const version = manifest.minecraftVersion
    await assertStagingFree(target.dir, id, version, 'regeneration')
    const { paths, settings } = await ctx.locations()
    const dataDir = paths.dataDir.path
    const services = await ctx.backend.services(dataDir)
    assertCanPlay(ctx, services, settings, version, `regenerate elements of "${id}"`)
    await assertEnvironmentReady(ctx, dataDir, manifest.profile, version)
    return startGameRun(ctx, {
      kind: 'regenerate',
      target,
      version,
      dataDir,
      settings,
      services,
      render: (game, env) =>
        regenerateCollection(
          {
            library: target.root,
            collection: id,
            game,
            scope: {
              keys: scopeKeys.length === 0 ? null : scopeKeys,
              categories: scopeCategories.length === 0 ? null : scopeCategories,
            },
          },
          env,
        ),
    })
  },

  'updates.decide': async (ctx, { id, selection, decision }) => {
    const target = await changeable(ctx, id, `decide on the preview of "${id}"`)
    const running = runningOn(ctx, id)
    if (running !== undefined) {
      throw new EngineError(
        'busy',
        `an operation (${running.kind}) runs on the collection "${id}": decide once it ends`,
      )
    }
    const decided = await decideElements(
      {
        library: target.root,
        collection: id,
        selection: {
          ...(selection.keys === undefined ? {} : { keys: selection.keys }),
          ...(selection.allNew === true ? { allNew: true } : {}),
          ...(selection.allUpdated === true ? { allUpdated: true } : {}),
        },
        decision,
      },
      {
        generator: ctx.generator,
        now: () => ctx.now(),
      },
    )
    ctx.emit('library.changed', { collectionIds: [id] })
    return {
      collectionId: id,
      version: decided.version,
      decision,
      selected: [...decided.selected].sort(),
      counts: decided.counts,
    }
  },

  'updates.integrationSummary': async (ctx, { id, acceptPending }) => {
    // The checks of the integration before its transaction, then its plan: nothing is written.
    const target = await changeable(ctx, id, `integrate a preview into "${id}"`)
    const { dir, manifest } = target
    const staged = await selectStagedVersion(dir, id, null, isPendingStaging, 'preview to integrate')
    const version = staged.minecraftVersion
    const plan = staged.planProblem === null ? await readUpdatePlan(dir, version) : null
    if (plan === null || plan.status !== 'staged') {
      throw new EngineError(
        'plan-state',
        `the ${version} preview of "${id}" is ${plan === null ? 'without a readable plan' : plan.status}: only a ` +
          'rendered preview is integrated (run the preview again to finish it)',
      )
    }
    if (plan.collection.revision !== manifest.revision) {
      throw new EngineError(
        'plan-state',
        `the ${version} preview was made at revision ${plan.collection.revision} and "${id}" is at ` +
          `${manifest.revision}: discard it and make a new one`,
      )
    }
    const index = plan.mode === 'generation' ? null : await readCollectionIndex(dir)
    const integration = planIntegration(acceptPending === true ? withPendingAccepted(plan) : plan, index)
    const output: UpdateIntegrateOutput = {
      schema: CLI_OUTPUT_SCHEMA_VERSION,
      library: target.root,
      collectionId: id,
      version: plan.toVersion,
      mode: plan.mode,
      confirmed: false,
      counts: integration.counts,
      archived: integration.archive.map((copy) => copy.to),
      removed: [...integration.removed],
      revision: null,
      frozen: null,
      report: null,
      journal: null,
    }
    return output
  },
} satisfies Pick<
  CommandHandlers,
  'updates.preview' | 'updates.decide' | 'updates.integrationSummary' | 'collections.regenerate'
>
