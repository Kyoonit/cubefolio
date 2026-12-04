// Exports of a collection from the window (wave 09, docs/ASSET_FORMAT.md, part C): the profiles of
// settings.json, the plan (what an export would write, nothing written) and the export itself, a
// cancellable operation. Every read and write is a call to @mas/core's export module; this file only
// resolves the request (profile, sizes, scope, destination) and turns ExportError into readable IPC
// errors. Wave U3: a request may replace the profile's sizes (D-154), an export of a whole
// collection may be kept in step with it (D-155, keptOutputs.ts), and after each integration in the
// window the kept outputs of that collection are exported again, one normal export operation each.
import {
  CLI_OUTPUT_SCHEMA_VERSION,
  ExportProfileSchema,
  MAX_EXPORT_KEYS,
  withExportSizes,
  type ExportProfile,
  type ExportProfilesListOutput,
  type ExportScope,
  type ExportSize,
  type KeptOutput,
  type Settings,
} from '@mas/contracts'
import type { ExportRequest, ExportRequestScope, KeptOutputsList, OperationSnapshot } from '@mas/contracts/ipc'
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
import { EngineError, ipcErrorOf } from './errors.ts'
import { explorerKeys } from './explorerCommands.ts'
import {
  destinationRefusal,
  forgetKeptOutput,
  keepRefusal,
  keptOutputsOf,
  libraryKeyOf,
  previousExportCollection,
  recordKeptOutput,
  recordLastRun,
} from './keptOutputs.ts'
import { openReadyLibrary, summaryOf } from './libraryAccess.ts'
import { isAbsoluteFolder } from './settingsCommands.ts'
import { studioOf } from './studioObserver.ts'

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

/**
 * The profile with the sizes a request names instead of its own (D-154). A combination the profile
 * refuses (a size twice, several sizes with sprite sheets) is an `invalid-request` that says why;
 * the planner of core then judges the sizes against the collection (upscale…).
 */
export function sizedProfile(profile: ExportProfile, sizes: readonly ExportSize[]): ExportProfile {
  const parsed = ExportProfileSchema.safeParse(withExportSizes(profile, sizes))
  if (parsed.success) return parsed.data
  const rules = parsed.error.issues.map((issue) =>
    issue.path.length === 0 ? issue.message : `${issue.path.map(String).join('.')}: ${issue.message}`,
  )
  throw new EngineError(
    'invalid-request',
    `the profile "${profile.name}" cannot export the sizes ${sizes.map(String).join(', ')}: ${rules.join('; ')}`,
  )
}

/** The options of the core for a request of the window: library, profile, sizes, scope and destination. */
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
  const sized = request.sizes === undefined ? found.profile : sizedProfile(found.profile, request.sizes)
  const zip = request.zip ?? sized.zip
  // The profile as used: sizes and `zip` changed when the window chose otherwise (export.json records them).
  const profile: ExportProfile = zip === sized.zip ? sized : { ...sized, zip }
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

  'exports.run': (ctx, { replace, keepInStep, ...request }) =>
    startExport(ctx, request, { replace, keepInStep: keepInStep === true }),

  'exports.kept': async (ctx, { collectionId }) => {
    const { paths, settings } = await ctx.locations()
    return { outputs: keptOutputsOf(settings, await libraryKeyOf(paths.libraryDir.path), collectionId) }
  },

  'exports.forget': async (ctx, { collectionId, destination }): Promise<KeptOutputsList> => {
    const { paths } = await ctx.locations()
    const library = await libraryKeyOf(paths.libraryDir.path)
    const settings = await forgetKeptOutput(paths.settingsFile, { library, collectionId, destination })
    return { outputs: keptOutputsOf(settings, library, collectionId) }
  },
} satisfies Pick<
  CommandHandlers,
  | 'exports.profiles'
  | 'exports.saveProfile'
  | 'exports.deleteProfile'
  | 'exports.plan'
  | 'exports.run'
  | 'exports.kept'
  | 'exports.forget'
>

interface StartExportOptions {
  /** Replace a previous export at the destination (moved aside, never deleted). */
  readonly replace: boolean
  /** Record the export as kept in step once it succeeded (D-155): the whole collection only. */
  readonly keepInStep: boolean
  readonly onFinished?: ((snapshot: OperationSnapshot) => void) | undefined
}

/**
 * Starts an export operation. Resolved before the operation starts: an unknown profile, sizes the
 * profile refuses, an empty search, a destination in the user's Minecraft folder (I-3), a keep of
 * anything but the whole collection, or one kept output too many is refused at once; runExport
 * checks the destination again.
 */
export function startExport(
  ctx: EngineContext,
  request: ExportRequest,
  start: StartExportOptions,
): Promise<{ operationId: string }> {
  return exportCall(async () => {
    const options = await exportOptionsOf(ctx, request)
    const minecraft = await minecraftDestinationReason(options.destination, options.pathContext)
    if (minecraft !== null) throw new ExportError(exportProblem('destination-in-minecraft', minecraft))
    const keep = start.keepInStep ? await keptOutputFor(ctx, request, options) : null
    const started = ctx.operations.start({
      kind: 'export',
      collectionId: request.collectionId,
      game: false,
      stage: 'exporting',
      // Written to a temporary folder renamed at the end: cancelling leaves nothing that looks valid.
      cancellable: true,
      run: (op) =>
        exportCall(async () => {
          const output = await runExport({
            ...options,
            replace: start.replace,
            ...(ctx.recycle === undefined ? {} : { recycle: ctx.recycle }),
            signal: op.signal,
            onProgress: ({ done, total }) => {
              op.stage('exporting', { done, total, unit: 'elements' })
            },
          })
          if (keep !== null) await keepRecorded(ctx, keep)
          return output
        }),
      onFinished: start.onFinished,
    })
    return { operationId: started.id }
  })
}

/** The kept output an export asks for, refused at once when it cannot be kept. */
async function keptOutputFor(ctx: EngineContext, request: ExportRequest, options: ExportOptions): Promise<KeptOutput> {
  if (options.scope.kind !== 'collection') {
    throw new EngineError(
      'invalid-request',
      'only an export of the whole collection can be kept in step with it: clear the search of the explorer, or do not keep this export',
    )
  }
  const keep: KeptOutput = {
    library: await libraryKeyOf(options.libraryDir),
    collectionId: request.collectionId,
    profile: request.profile,
    ...(request.sizes === undefined ? {} : { sizes: [...request.sizes] }),
    destination: options.destination,
    zip: options.zip,
    since: ctx.now().toISOString(),
    lastRun: null,
  }
  const { settings } = await ctx.locations()
  const taken = destinationRefusal(settings, keep)
  if (taken !== null) throw new EngineError('kept-destination-taken', taken)
  const refusal = keepRefusal(settings, keep)
  if (refusal !== null) throw new EngineError('too-many-kept-outputs', refusal)
  return keep
}

/** Records the kept output after its export succeeded; a failure says the export itself is written. */
async function keepRecorded(ctx: EngineContext, keep: KeptOutput): Promise<void> {
  try {
    const { paths } = await ctx.locations()
    await recordKeptOutput(paths.settingsFile, keep)
  } catch (error) {
    const failure = ipcErrorOf(error)
    throw new EngineError(
      failure.code === 'internal' ? 'settings-not-written' : failure.code,
      `the export was written to ${keep.destination}, but it could not be kept in step with the collection: ${failure.message}`,
      failure.detail,
      { cause: error },
    )
  }
}

/** How one kept output's export went, for its `lastRun`. */
interface KeptRunOutcome {
  readonly ok: boolean
  readonly message: string | null
}

/**
 * Exports one kept output again through the normal export operation and waits for its end. The
 * previous export found at the destination must be one of the same collection: another one (written
 * there by hand, or by an older version) is never replaced, and the run fails.
 */
async function exportKeptOutput(ctx: EngineContext, output: KeptOutput): Promise<KeptRunOutcome> {
  // The export reads the library open now: it must still be the one this output was kept for
  // (another library chosen meanwhile would export its own collection of the same id there).
  const library = await libraryKeyOf((await ctx.locations()).paths.libraryDir.path)
  if (library.toLowerCase() !== output.library.toLowerCase()) {
    return {
      ok: false,
      message: `the library open in the studio is ${library}, not ${output.library}: this export was not made again`,
    }
  }
  const found = await previousExportCollection(output.destination, output.zip)
  if (found !== null && found.toLowerCase() !== output.collectionId.toLowerCase()) {
    return {
      ok: false,
      message: `${output.destination} holds an export of the collection "${found}", not of "${output.collectionId}": it was not replaced`,
    }
  }
  return new Promise((resolve) => {
    const request: ExportRequest = {
      collectionId: output.collectionId,
      profile: output.profile,
      scope: { kind: 'collection' },
      destination: output.destination,
      zip: output.zip,
      ...(output.sizes === undefined ? {} : { sizes: [...output.sizes] }),
    }
    // `replace`: core replaces only a previous export (moved aside); a destination that is absent
    // or empty is written, anything else is refused and recorded as a failed run.
    startExport(ctx, request, {
      replace: true,
      keepInStep: false,
      onFinished: (snapshot) => {
        if (snapshot.state === 'succeeded') resolve({ ok: true, message: null })
        else resolve({ ok: false, message: snapshot.error?.message ?? `the export ended ${snapshot.state}` })
      },
    }).catch((error: unknown) => {
      resolve({ ok: false, message: ipcErrorOf(error).message || 'the export could not start' })
    })
  })
}

/**
 * After a successful integration of a collection in the window (D-155): one normal export
 * operation per kept output of the current library and that collection, one after the other (an
 * export of a collection runs alone), each `lastRun` recorded in settings.json. The studio shows
 * the `export` stage when that collection is the one of its run.
 */
export async function refreshKeptOutputs(ctx: EngineContext, collectionId: string): Promise<void> {
  const studio = studioOf(ctx)
  let outputs: KeptOutput[]
  let settingsFile: string
  try {
    const { paths, settings } = await ctx.locations()
    settingsFile = paths.settingsFile
    outputs = keptOutputsOf(settings, await libraryKeyOf(paths.libraryDir.path), collectionId)
  } catch (error) {
    ctx.log(`the kept outputs of "${collectionId}" could not be read: they are not exported again`, error)
    studio.followUp(collectionId, 'export', 'failed')
    return
  }
  if (outputs.length === 0) {
    studio.followUp(collectionId, 'export', 'none')
    return
  }
  studio.followUp(collectionId, 'export', 'running')
  let failed = 0
  for (const output of outputs) {
    const outcome = await exportKeptOutput(ctx, output)
    if (!outcome.ok) {
      failed++
      ctx.log(
        `the kept output ${output.destination} of "${collectionId}" was not exported again: ${outcome.message ?? ''}`,
      )
    }
    try {
      await recordLastRun(settingsFile, output, { at: ctx.now().toISOString(), ...outcome })
    } catch (error) {
      ctx.log(`the last run of the kept output ${output.destination} could not be recorded`, error)
    }
  }
  studio.followUp(collectionId, 'export', failed === 0 ? 'done' : 'failed')
}
