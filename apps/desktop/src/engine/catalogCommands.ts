// Versions, watch, cache and operations (wave 07, section 6.3). The version list has the schema of
// `mas versions list --json` (releases), plus every version an agent is built for; reading Mojang's
// manifest downloads no game file. The cache is lot E's report and cleaning (minecraft/cache.ts).
import { ASSET_CHANGES_FILE_NAME, CLI_OUTPUT_SCHEMA_VERSION, type VersionsList } from '@mas/contracts'
import {
  canRender,
  currentAssetChange,
  dataFolders,
  expectedFamily,
  installStateOf,
  readAssetChanges,
  safeJoin,
  selectVersions,
  supportOf,
  versionSeries,
  watchCheckOutput,
  watchLibrary,
} from '@mas/core'
import { agentFor, type EngineServices, neoforgeAgentFor } from './backend.ts'
import type { CommandHandlers, EngineContext } from './context.ts'
import { openReadyLibrary } from './libraryAccess.ts'

/** Wave U6C: what a NeoForge agent jar that cannot be used means, for the engine's log (the CLI keeps its own copy). */
export function neoforgeAgentWarning(version: string, problem: string): string {
  return `the NeoForge agent of Minecraft ${version} cannot be used, so NeoForge mods cannot be rendered on it: ${problem}`
}

/**
 * The releases and snapshots of the catalog and every version an agent is built for, newest first.
 * Snapshots are always sent: the window shows them with the "show snapshots" preference. Each row
 * carries its series, its support status (D-158: a listed agent's jar is checked) and the kept
 * comparison of its assets that still holds (D-159), read from <data>/catalog/asset-changes.json.
 */
export async function versionsList(
  services: EngineServices,
  dataDir: string,
  refresh: boolean,
  warn: (message: string) => void,
): Promise<VersionsList> {
  const snapshot = await services.catalog.load({ refresh })
  const series = versionSeries(snapshot.versions)
  const kept = await readAssetChanges(safeJoin(dataFolders(dataDir).catalog, ASSET_CHANGES_FILE_NAME), warn)
  const supported = new Set(services.agents.supportedVersions())
  const chosen = new Set(selectVersions(snapshot, { snapshots: true }).map((version) => version.id))
  const versions = []
  for (const version of snapshot.versions) {
    if (!chosen.has(version.id) && !supported.has(version.id)) continue
    const agent = agentFor(services.agents, version.id)
    const status = await services.installStatus(version.id)
    const family = agent?.family ?? expectedFamily(version.id, snapshot)
    const problem = agent === null ? null : await services.agents.problemOf(version.id)
    const support = supportOf({ entry: agent, problem, family })
    // Wave U6C (D-228): the version's NeoForge agent jar is checked too (missing, modified); the row has
    // no NeoForge field (VersionsList), so its problem is told as a warning, the vanilla row unchanged.
    if (neoforgeAgentFor(services.agents, version.id) !== null) {
      const neoforgeProblem = await services.agents.problemOf(version.id, 'neoforge')
      if (neoforgeProblem !== null) warn(neoforgeAgentWarning(version.id, neoforgeProblem))
    }
    const previous = series.previousOf(version.id)
    versions.push({
      id: version.id,
      type: version.type,
      releaseTime: version.releaseTime,
      family,
      supported: canRender(support),
      series: series.seriesOf(version.id) ?? version.id,
      support,
      previous: previous?.id ?? null,
      changes: currentAssetChange(kept, version, previous),
      javaComponent: status.javaComponent,
      install: installStateOf(status),
    })
  }
  return {
    schema: CLI_OUTPUT_SCHEMA_VERSION,
    catalog: {
      source: snapshot.source,
      fetchedAt: snapshot.fetchedAt.toISOString(),
      warning: snapshot.warning,
      latest: snapshot.latest,
    },
    versions,
  }
}

async function dataServices(ctx: EngineContext): Promise<{ dataDir: string; services: EngineServices }> {
  const dataDir = (await ctx.locations()).paths.dataDir.path
  return { dataDir, services: await ctx.backend.services(dataDir) }
}

export const catalogCommands = {
  'versions.list': async (ctx, { refresh }) => {
    const { dataDir, services } = await dataServices(ctx)
    const list = await versionsList(services, dataDir, refresh === true, (message) => ctx.log(message))
    ctx.latestRelease = list.catalog.latest.release
    return list
  },

  'watch.check': async (ctx) => {
    const { root } = await openReadyLibrary(ctx)
    const { services } = await dataServices(ctx)
    const result = await watchLibrary(root, {
      catalog: services.catalog,
      agents: services.agents,
      now: () => ctx.now(),
    })
    ctx.latestRelease = result.latestRelease
    return watchCheckOutput(root, result)
  },

  'cache.status': async (ctx) => {
    const { dataDir } = await dataServices(ctx)
    const report = await ctx.backend.readCacheReport(dataDir)
    return {
      status: {
        schema: CLI_OUTPUT_SCHEMA_VERSION,
        dataDir: report.dataDir,
        parts: report.parts.map((part) => ({ ...part })),
        totalBytes: report.totalBytes,
      },
      versions: report.versions.map((version) => ({ ...version })),
      runtimes: report.runtimes.map((runtime) => ({ ...runtime })),
      instances: report.instances.map((instance) => ({ ...instance })),
      // Wave U7 (D-235): the render cache shared across collections; cleaning `renders` is refused
      // (LockHeldError, minecraft/cache.ts) while a preview holds it.
      renders: { ...report.renders },
    }
  },

  'cache.clean': async (ctx, { selection }) => {
    const dataDir = (await ctx.locations()).paths.dataDir.path
    const started = ctx.operations.start({
      kind: 'cache-clean',
      collectionId: null,
      game: false,
      stage: 'cleaning',
      cancellable: true,
      run: async (op) => {
        const result = await ctx.backend.cleanCache(
          dataDir,
          {
            ...(selection.versions === undefined ? {} : { versions: selection.versions }),
            ...(selection.parts === undefined ? {} : { parts: selection.parts }),
          },
          { confirm: true, signal: op.signal, onWarning: (warning) => ctx.log(warning) },
        )
        return {
          schema: CLI_OUTPUT_SCHEMA_VERSION,
          confirmed: result.confirmed,
          removed: result.removed.map((entry) => ({ path: entry.path, bytes: entry.bytes })),
          freedBytes: result.freedBytes,
        }
      },
    })
    return { operationId: started.id }
  },

  'operations.list': (ctx) => Promise.resolve({ operations: ctx.operations.list() }),

  'operations.cancel': (ctx, { operationId }) => Promise.resolve({ cancelled: ctx.operations.cancel(operationId) }),
} satisfies Pick<
  CommandHandlers,
  'versions.list' | 'watch.check' | 'cache.status' | 'cache.clean' | 'operations.list' | 'operations.cancel'
>
