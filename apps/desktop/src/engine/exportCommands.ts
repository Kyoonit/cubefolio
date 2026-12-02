// Exports of a collection from the window (wave 09, docs/ASSET_FORMAT.md, part C): the profiles of
// settings.json, the plan (what an export would write, nothing written) and the export itself, a
// cancellable operation. Every read and write is a call to @mas/core's export module; this file only
// resolves the request (profile, scope, destination) and turns ExportError into readable IPC errors.
import {
  CLI_OUTPUT_SCHEMA_VERSION,
  MAX_EXPORT_KEYS,
  type ExportProfile,
  type ExportProfilesListOutput,
  type ExportScope,
  type Settings,
} from '@mas/contracts'
import type { ExportRequest, ExportRequestScope } from '@mas/contracts/ipc'
import {
  deleteExportProfile,
  exportDestination,
  ExportError,
  exportProblem,
  findExportProfile,
  listExportProfiles,
  minecraftDestinationReason,
  planExport,
  runExport,
  saveExportProfile,
  type ExportOptions,
} from '@mas/core'
import type { CommandHandlers, EngineContext } from './context.ts'
import { EngineError } from './errors.ts'
import { explorerKeys } from './explorerCommands.ts'
import { openReadyLibrary, summaryOf } from './libraryAccess.ts'
import { isAbsoluteFolder } from './settingsCommands.ts'

/** Elements a problem names in the detail of an error; the count says how many in all. */
const DETAIL_KEYS = 10

/** The problems of an ExportError, one per line, for the detail of an IPC error. */
export function exportErrorDetail(error: ExportError): string {
  return error.problems
    .map((problem) => {
      if (problem.keys.length === 0) return `${problem.code}: ${problem.message}`
      const shown = problem.keys.slice(0, DETAIL_KEYS).join(', ')
      const more = problem.count > DETAIL_KEYS ? ` (${String(problem.count)} in all)` : ''
      return `${problem.code}: ${problem.message} [${shown}${more}]`
    })
    .join('\n')
}

/** An ExportError as the engine's error: its code, its message, its problems in the detail. */
function engineErrorOf(error: unknown): unknown {
  if (!(error instanceof ExportError)) return error
  return new EngineError(error.code, error.message, exportErrorDetail(error), { cause: error.cause })
}

async function exportCall<T>(task: () => Promise<T>): Promise<T> {
  try {
    return await task()
  } catch (error) {
    throw engineErrorOf(error)
  }
}

function profilesOf(settings: Settings): ExportProfilesListOutput {
  return { schema: CLI_OUTPUT_SCHEMA_VERSION, profiles: listExportProfiles(settings) }
}

const hasFilters = (filters: object): boolean => Object.values(filters).some((value) => value !== undefined)

/**
 * The scope the core exports: the explorer's search becomes the keys of every element it matches
 * (no grouping, index order), at most MAX_EXPORT_KEYS; an empty search is the whole collection.
 */
async function exportScopeOf(
  ctx: EngineContext,
  collectionId: string,
  scope: ExportRequestScope,
): Promise<ExportScope> {
  if (scope.kind !== 'explorer') return scope
  if (scope.text.trim() === '' && !hasFilters(scope.filters)) return { kind: 'collection' }
  const found = await explorerKeys(
    ctx,
    collectionId,
    { text: scope.text, language: scope.language, filters: scope.filters },
    MAX_EXPORT_KEYS + 1,
  )
  if (found === null) {
    throw new ExportError(
      exportProblem(
        'not-generated',
        `the collection "${collectionId}" was never generated: there is nothing to export`,
      ),
    )
  }
  if (found.total === 0) {
    throw new ExportError(exportProblem('nothing-selected', 'the search of the explorer matches no element'))
  }
  if (found.total > MAX_EXPORT_KEYS) {
    throw new EngineError(
      'too-many-elements',
      `the search of the explorer matches ${String(found.total)} elements, more than the ${String(MAX_EXPORT_KEYS)} an export of chosen elements takes: narrow it, or export the whole collection`,
    )
  }
  return { kind: 'keys', keys: found.keys }
}

/** The options of the core for a request of the window: library, profile, scope and destination. */
async function exportOptionsOf(ctx: EngineContext, request: ExportRequest): Promise<ExportOptions> {
  if (!isAbsoluteFolder(ctx, request.destination)) {
    throw new EngineError(
      'invalid-path',
      `the destination of an export must be an absolute path: ${request.destination}`,
    )
  }
  const { root, listing } = await openReadyLibrary(ctx)
  summaryOf(listing, request.collectionId)
  const { settings } = await ctx.locations()
  const found = findExportProfile(settings, request.profile)
  if (found === null) {
    throw new ExportError(exportProblem('unknown-profile', `no export profile is named "${request.profile}"`))
  }
  const zip = request.zip ?? found.profile.zip
  // The profile as used: `zip` changed when the window chose otherwise (export.json records it).
  const profile: ExportProfile = zip === found.profile.zip ? found.profile : { ...found.profile, zip }
  return {
    libraryDir: root,
    collectionId: request.collectionId,
    profile,
    scope: await exportScopeOf(ctx, request.collectionId, request.scope),
    destination: exportDestination(request.destination, zip),
    zip,
    generator: ctx.generator,
    // Where the user's Minecraft folder is, which the destination may never be in (I-3).
    pathContext: ctx.pathContext,
    now: () => ctx.now(),
  }
}

export const exportCommands = {
  'exports.profiles': async (ctx) => profilesOf((await ctx.locations()).settings),

  'exports.saveProfile': (ctx, { profile, replaces }) =>
    exportCall(async () => {
      const { paths } = await ctx.locations()
      return profilesOf(await saveExportProfile(paths.settingsFile, profile, replaces))
    }),

  'exports.deleteProfile': (ctx, { name }) =>
    exportCall(async () => {
      const { paths } = await ctx.locations()
      return profilesOf(await deleteExportProfile(paths.settingsFile, name))
    }),

  'exports.plan': (ctx, request) => exportCall(async () => planExport(await exportOptionsOf(ctx, request))),

  'exports.run': (ctx, { replace, ...request }) =>
    exportCall(async () => {
      // Resolved before the operation starts: an unknown profile, an empty search or a destination in
      // the user's Minecraft folder (I-3) is refused at once; runExport checks the destination again.
      const options = await exportOptionsOf(ctx, request)
      const minecraft = await minecraftDestinationReason(options.destination, options.pathContext)
      if (minecraft !== null) throw new ExportError(exportProblem('destination-in-minecraft', minecraft))
      const started = ctx.operations.start({
        kind: 'export',
        collectionId: request.collectionId,
        game: false,
        stage: 'exporting',
        // Written to a temporary folder renamed at the end: cancelling leaves nothing that looks valid.
        cancellable: true,
        run: (op) =>
          exportCall(() =>
            runExport({
              ...options,
              replace,
              ...(ctx.recycle === undefined ? {} : { recycle: ctx.recycle }),
              signal: op.signal,
              onProgress: ({ done, total }) => {
                op.stage('exporting', { done, total, unit: 'elements' })
              },
            }),
          ),
      })
      return { operationId: started.id }
    }),
} satisfies Pick<
  CommandHandlers,
  'exports.profiles' | 'exports.saveProfile' | 'exports.deleteProfile' | 'exports.plan' | 'exports.run'
>
