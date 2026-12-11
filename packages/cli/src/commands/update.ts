// `mas update preview|show|accept|reject|integrate|discard` and `mas collection regenerate` (wave 06,
// sections 6.4 to 6.8 and 6.10): the differential update of a collection over the engine's workflows
// (packages/core/src/workflows). A preview renders into the staging area only (NEW/, UPDATED/) and
// writes its report; decisions change the plan only; `integrate` and `discard` change the collection
// only with --yes, and say what they would do otherwise. Several --collection make a queue: one game
// at a time, a refusal or a failure does not stop the next one, Ctrl+C stops the render cleanly and
// the same command resumes it. Every refusal of the engine (frozen collection, stale preview…) is
// printed with its explanation.
import {
  ASSET_CATEGORIES,
  CLI_OUTPUT_SCHEMA_VERSION,
  CollectionIdSchema,
  collectionModLoader,
  isAssetKey,
  MinecraftVersionSchema,
  UpdateDecideSchema,
  UpdateDiscardSchema,
  UpdateIntegrateSchema,
  UpdatePreviewSchema,
  UpdateShowSchema,
  type AssetCategory,
  type CollectionManifest,
  type PlanCounts,
  type UpdateIntegrateOutput,
  type UpdatePlan,
  type UpdatePreviewOutput,
  type UpdateShowOutput,
} from '@mas/contracts'
import {
  assertNotFrozen,
  collectionAgentLoader,
  collectionFolder,
  decideElements,
  discardOutput,
  discardPreview,
  FrozenCollectionError,
  freezesOnIntegration,
  inCollectionFolder,
  integrateCollection,
  integrateOutput,
  isPendingStaging,
  openLibrary,
  planIntegration,
  previewOutcomeOutput,
  readCollectionIndex,
  readCollectionManifest,
  readShownPreview,
  readUpdatePlan,
  reportFilesOutput,
  runCollectionQueue,
  selectDiscardTarget,
  selectStagedVersion,
  updateShowOutput,
  WorkflowError,
  type GameAccess,
  type Logger,
  type PreviewResult,
  type QueueTask,
  type ResolvedEnvironment,
  type StagedVersion,
  type WorkflowEnv,
  type WorkflowProgress,
} from '@mas/core'
import {
  ENVIRONMENT_ERROR_CODES_BY_NAME,
  ENVIRONMENT_ERROR_NAMES,
  environmentErrorAdvice,
  environmentErrorCode,
  loaderName,
  type EnvironmentErrorContext,
  withAdvice,
} from './environmentShared.ts'
import { prepareGame, Interrupts, type PreparedGame } from './game.ts'
import { gameAccess, preparedEnvironment } from './gameAccess.ts'
import { ACCEPT_LICENSE_OPTION } from './license.ts'
import {
  choiceOption,
  clock,
  LIBRARY_OPTION,
  libraryFolder,
  listOption,
  openLibraryFolder,
  STUDIO_GENERATOR,
} from './libraryShared.ts'
import {
  cliLogger,
  describeError,
  EXIT_FAILURE,
  EXIT_OK,
  fields,
  formatDuration,
  openServices,
  parseCommand,
  printJson,
  UsageError,
  type CommandContext,
} from './shared.ts'

export const UPDATE_USAGE = `Usage: mas update <preview|show|accept|reject|integrate|discard> --collection <id> [options]

  mas update preview --collection <id> [--collection <id>...] [--version <version>] [--full]
                     [--${ACCEPT_LICENSE_OPTION}] [--library <folder>] [--json]
      Plans the update of each collection to <version> (default: the version of the collection),
      renders only what changed into NEW/<version>/ and UPDATED/<version>/ and writes the report
      (REPORTS/<id>.html). LIBRARY/ is not touched. --full renders and compares every element.
      Several --collection: one after the other; a refusal does not stop the next one. The first
      preview of a collection is its generation. Ctrl+C stops cleanly: the same command resumes.
  mas update show --collection <id> [--version <version>] [--library <folder>] [--json]
      The preview waiting: counts by class, the elements to decide on, alerts, report, stale or not.
  mas update accept|reject --collection <id> (<key or pattern>... | --all-new | --all-updated)
                           [--version <version>] [--library <folder>] [--json]
      Decides on new and updated elements. A key is <render>/<id>[#<variant>] (inventory/minecraft:apple);
      a pattern has * or ? and matches the key or the path (quote it). A rejected element stays in
      the staging area and out of the index.
  mas update integrate --collection <id> [--yes] [--version <version>] [--library <folder>] [--json]
      Integrates the accepted elements by one transaction; replaced images go to ARCHIVE/. Without
      --yes, says what would be done, changes nothing and exits with 1.
  mas update discard --collection <id> [--yes] [--version <version>] [--library <folder>] [--json]
      Empties the staging area of the preview (images, plan, difference images); LIBRARY/ is not
      touched. Without --yes, changes nothing and exits with 1.
  mas collection regenerate --collection <id> (--keys <key,...> | --category <category,...>)
                            [--${ACCEPT_LICENSE_OPTION}] [--library <folder>] [--json]
      Renders the chosen elements again with the version of the collection, into its staging area;
      then show, accept or reject, and integrate them as an update.

  --version of show, accept, reject, integrate and discard names the staged version when several wait.
  A frozen collection (a historical one after its first integration) refuses all of them.
  Categories: ${ASSET_CATEGORIES.join(', ')}.
  Exit codes: 0 done, 1 refused or failed (or not confirmed), 2 usage, 130/143 interrupted.
`

const COLLECTION_OPTION = { collection: { type: 'string', multiple: true } } as const
const VERSION_OPTION = { version: { type: 'string' } } as const
const PREVIEW_OPTIONS = {
  ...LIBRARY_OPTION,
  ...COLLECTION_OPTION,
  ...VERSION_OPTION,
  full: { type: 'boolean', default: false },
  [ACCEPT_LICENSE_OPTION]: { type: 'boolean', default: false },
} as const
const REGENERATE_OPTIONS = {
  ...LIBRARY_OPTION,
  ...COLLECTION_OPTION,
  keys: { type: 'string' },
  category: { type: 'string' },
  [ACCEPT_LICENSE_OPTION]: { type: 'boolean', default: false },
} as const
const SHOW_OPTIONS = { ...LIBRARY_OPTION, ...COLLECTION_OPTION, ...VERSION_OPTION } as const
const DECIDE_OPTIONS = {
  ...SHOW_OPTIONS,
  'all-new': { type: 'boolean', default: false },
  'all-updated': { type: 'boolean', default: false },
} as const
const CONFIRM_OPTIONS = { ...SHOW_OPTIONS, yes: { type: 'boolean', default: false } } as const

/** Elements listed per class by the text output of `show` (the JSON lists them all). */
const SHOWN_PER_CLASS = 50

/** The engine's warning for each failed task of a queue: the commands print the failure themselves. */
const QUEUE_FAILURE_WARNING = 'a queued operation failed; the queue goes on'

// ---------------------------------------------------------------------------------------------
// Options

function collectionIds(values: readonly string[] | undefined, multiple: boolean): string[] {
  const ids = [...(values ?? [])]
  if (ids.length === 0) throw new UsageError('missing --collection <id>', UPDATE_USAGE)
  if (!multiple && ids.length > 1) throw new UsageError('this command works on one --collection', UPDATE_USAGE)
  for (const id of ids) {
    if (!CollectionIdSchema.safeParse(id).success) {
      throw new UsageError(
        `--collection: "${id}" is not a collection id (lower-case letters, digits, ".", "_" and "-")`,
        UPDATE_USAGE,
      )
    }
  }
  const twice = ids.find((id, index) => ids.indexOf(id) !== index)
  if (twice !== undefined) throw new UsageError(`--collection ${twice} is given twice`, UPDATE_USAGE)
  return ids
}

function singleCollection(values: readonly string[] | undefined): string {
  return collectionIds(values, false)[0] as string
}

function versionOption(text: string | undefined): string | null {
  if (text === undefined) return null
  if (!MinecraftVersionSchema.safeParse(text).success) {
    throw new UsageError(`--version: "${text}" is not a Minecraft version id`, UPDATE_USAGE)
  }
  return text
}

// ---------------------------------------------------------------------------------------------
// Shared pieces

/** The library of this run, its interrupted transactions recovered first, and the folder of `id`. */
async function openTarget(
  ctx: CommandContext,
  option: string | undefined,
  id: string,
): Promise<{ readonly root: string; readonly dir: string }> {
  const root = await libraryFolder(ctx, option, UPDATE_USAGE)
  await openLibraryFolder(ctx, root)
  return { root, dir: collectionFolder(await openLibrary(root), id) }
}

/** The CLI's logger without the queue's warning for each failure (the command prints the failure). */
function workflowLogger(base: Logger): Logger {
  return {
    scope: base.scope,
    debug: (message, extra) => base.debug(message, extra),
    info: (message, extra) => base.info(message, extra),
    warn: (message, extra) => {
      if (message !== QUEUE_FAILURE_WARNING) base.warn(message, extra)
    },
    error: (message, extra) => base.error(message, extra),
    child: (name, extra) => base.child(name, extra),
  }
}

function workflowEnv(ctx: CommandContext, extra: Partial<WorkflowEnv> = {}): WorkflowEnv {
  return { generator: STUDIO_GENERATOR, now: clock(ctx), logger: workflowLogger(cliLogger(ctx.io)), ...extra }
}

/** The stages of each collection on stderr, and the render progress at most once a second. */
function stagePrinter(ctx: CommandContext): (progress: WorkflowProgress) => void {
  let stage = ''
  let phase = ''
  let lastAt = 0
  return (progress) => {
    const key = `${progress.collection} ${progress.stage}`
    if (key !== stage) {
      stage = key
      phase = ''
      ctx.io.stderr(`${progress.collection}: ${progress.stage}\n`)
    }
    const render = progress.render
    if (render === undefined) return
    const at = performance.now()
    const finished = render.total > 0 && render.done === render.total
    if (render.phase === phase && !finished && at - lastAt < 1000) return
    phase = render.phase
    lastAt = at
    const failed = render.failed > 0 ? `, ${render.failed} failed` : ''
    ctx.io.stderr(
      render.total === 0 ? `  ${render.phase}\n` : `  ${render.phase}: ${render.done} of ${render.total}${failed}\n`,
    )
  }
}

/**
 * The counts of a plan as field lines, then `extra`, aligned together; `expected`: of the failures,
 * those the collection acknowledged as expected (D-248), said apart.
 */
function countLines(counts: PlanCounts, extra: readonly (readonly [string, string])[] = [], expected = 0): string {
  const lines: [string, string][] = [
    ['new', `${counts.new}`],
    ['updated', `${counts.updated}`],
    ['unchanged', `${counts.unchanged}`],
    ['removed', `${counts.removed}`],
    [
      'failed',
      expected === 0
        ? `${counts.failed}`
        : `${counts.failed - expected} new, ${expected} expected (acknowledged for this collection)`,
    ],
  ]
  if (counts.candidate > 0) lines.push(['candidate', `${counts.candidate} (not compared yet)`])
  lines.push(
    ['decisions', `${counts.accepted} accepted, ${counts.rejected} rejected, ${counts.pending} pending`],
    ['rendered', `${counts.toRender} of ${counts.total} element(s)`],
  )
  return fields([...lines, ...extra])
}

function modeLine(mode: UpdatePlan['mode'], fromVersion: string | null, toVersion: string): string {
  if (mode === 'generation') return `generation of ${toVersion}`
  if (mode === 'regeneration') return `regeneration of ${toVersion}`
  return `update from ${fromVersion ?? '?'} to ${toVersion}`
}

// ---------------------------------------------------------------------------------------------
// preview and regenerate

type PreviewOperation = UpdatePreviewOutput['operation']
type CollectionOutcome = UpdatePreviewOutput['collections'][number]

interface PreviewRequest {
  readonly operation: PreviewOperation
  readonly ids: readonly string[]
  readonly version: string | null
  readonly full: boolean
  readonly scope: { readonly keys: string[] | null; readonly categories: AssetCategory[] | null } | null
  readonly accept: boolean
  readonly library: string | undefined
  readonly json: boolean
}

interface PreviewTarget {
  readonly id: string
  readonly dir: string
  readonly manifest: CollectionManifest
  readonly version: string
  /** Why the engine would refuse it: found before any game is prepared. */
  readonly refusal: Error | null
}

/** The engine's refusals that need no game (context.ts, preview.ts), checked before any preparation. */
function refusalOf(operation: PreviewOperation, manifest: CollectionManifest, version: string): Error | null {
  if (manifest.frozen) {
    return new FrozenCollectionError(
      manifest,
      operation === 'regenerate' ? 'regenerate elements' : `preview ${version}`,
    )
  }
  if (operation === 'regenerate' && manifest.revision === 0) {
    return new WorkflowError(
      'invalid-input',
      `the collection "${manifest.id}" was never integrated: make its first generation with a preview`,
    )
  }
  if (manifest.kind !== 'current' && version !== manifest.minecraftVersion) {
    return new WorkflowError(
      'version-mismatch',
      `the collection "${manifest.id}" is ${manifest.minecraftVersion} and a ${manifest.kind} collection keeps its ` +
        `version; ${version} was asked: create another collection for that version`,
      [version],
    )
  }
  return null
}

/**
 * An error as an outcome. Errors of environments (wave U6A) carry the code the window shows (an
 * EnvironmentError its problem, never a generic one) and what to do in their message; with the
 * collection given, a pack not accepted for the version names the command that accepts it (D-216).
 */
function errorOf(error: unknown, context?: EnvironmentErrorContext): NonNullable<CollectionOutcome['error']> {
  if (error instanceof Error) {
    const own = (error as { code?: unknown }).code
    const advice = environmentErrorAdvice(error, context)
    return {
      name: error.name,
      code: typeof own === 'string' ? own : environmentErrorCode(error),
      message: withAdvice(describeError(error), advice),
    }
  }
  return { name: 'Error', code: null, message: String(error) }
}

/** The queue's outcome of a failure, its code given when the queue knew only the error's name. */
function queueErrorOf(error: NonNullable<CollectionOutcome['error']>): NonNullable<CollectionOutcome['error']> {
  if (error.code !== null) return error
  const code = ENVIRONMENT_ERROR_CODES_BY_NAME[error.name]
  return code === undefined ? error : { ...error, code }
}

/** The game a collection is rendered by: its version, and the NeoForge agent for NeoForge mods (D-228). */
function gameKey(target: Pick<PreviewTarget, 'version' | 'manifest'>): string {
  return `${target.version}\n${collectionAgentLoader(target.manifest.profile) ?? ''}`
}

/** What the game of a collection renders with, on stderr before the queue starts. */
function environmentLine(id: string, environment: ResolvedEnvironment): string {
  const packs = environment.packs.map(
    (pack) =>
      `${pack.record.name} (${pack.sourceId}${pack.compatibility.verdict === 'partial' ? ', accepted for another version' : ''})`,
  )
  const mods = environment.mods ?? []
  if (mods.length === 0) {
    return `${id}: renders with ${packs.join(', ')}, then Minecraft ${environment.version}; instance of environment ${environment.id}\n`
  }
  // Wave U6B: the mods, a set (their loader orders them), and the warnings the checks left (D-222).
  // Wave U6C: named by their loader (D-231).
  const warnings = (environment.modChecks?.checks ?? []).filter((check) => check.level === 'warning').length
  return (
    `${id}: renders with ${packs.length === 0 ? '' : `${packs.join(', ')}, then `}Minecraft ${environment.version} ` +
    `and ${mods.length} ${loaderName(environment.modLoader ?? 'fabric')} mod${mods.length === 1 ? '' : 's'} (${mods.map((mod) => `${mod.record.name} ${mod.sourceId}`).join(', ')})` +
    `${environment.modResourcesLoaded === true ? '' : ', their textures and models not loaded (no resource loader)'}; ` +
    `instance of environment ${environment.id}` +
    `${warnings === 0 ? '' : `; ${warnings} warning${warnings === 1 ? '' : 's'} in the checks (mas environment checks --collection ${id})`}\n`
  )
}

/** The latest release of the catalog the preparation just read (cached), or null with a warning. */
async function latestRelease(ctx: CommandContext, game: PreparedGame): Promise<string | null> {
  try {
    return (await game.services.catalog.load()).latest.release
  } catch (error) {
    ctx.io.stderr(
      `warning: the latest release could not be read (${describeError(error)}); the report flags no stale preview\n`,
    )
    return null
  }
}

async function runPreviews(ctx: CommandContext, request: PreviewRequest): Promise<number> {
  const { io } = ctx
  const command = request.operation === 'regenerate' ? 'collection regenerate' : 'update preview'
  const root = await libraryFolder(ctx, request.library, UPDATE_USAGE)
  await openLibraryFolder(ctx, root)
  const library = await openLibrary(root)
  // Every collection is resolved first: an unknown id refuses the whole command.
  const targets: PreviewTarget[] = []
  for (const id of request.ids) {
    const dir = collectionFolder(library, id)
    const manifest = await readCollectionManifest(dir)
    const version = request.version ?? manifest.minecraftVersion
    targets.push({ id, dir, manifest, version, refusal: refusalOf(request.operation, manifest, version) })
  }

  const outcomes = new Map<string, CollectionOutcome>()
  for (const target of targets) {
    if (target.refusal !== null) {
      outcomes.set(target.id, {
        collectionId: target.id,
        version: null,
        status: 'failed',
        result: null,
        error: errorOf(target.refusal),
        durationMs: 0,
      })
    }
  }

  const interrupts = new Interrupts(ctx, 'stopping the render session (the same command resumes it)')
  try {
    // One preparation per version, before any render: downloads come first, one game at a time after.
    // Wave U6C (D-228): per version and agent loader, a collection of NeoForge mods being prepared with
    // the version's NeoForge agent (collectionAgentLoader); the others with its own agent, as before.
    const games = new Map<string, { game: PreparedGame; latest: string | null } | Error>()
    for (const target of targets) {
      const key = gameKey(target)
      if (target.refusal !== null || games.has(key)) continue
      let game
      try {
        game = await prepareGame(
          ctx,
          command,
          target.version,
          request.accept,
          interrupts.controller.signal,
          collectionAgentLoader(target.manifest.profile),
        )
      } catch (error) {
        if (interrupts.exitCode !== null) {
          io.stderr(`mas ${command}: interrupted while preparing ${target.version} (${describeError(error)}).\n`)
          return interrupts.exitCode
        }
        games.set(key, error instanceof Error ? error : new Error(String(error)))
        continue
      }
      if (game === null) return EXIT_FAILURE
      if (interrupts.exitCode !== null) return interrupts.exitCode
      const needsLatest =
        request.operation === 'preview' &&
        targets.some((item) => item.version === target.version && item.manifest.kind === 'current')
      games.set(key, { game, latest: needsLatest ? await latestRelease(ctx, game) : null })
    }

    const tasks: QueueTask[] = []
    for (const target of targets) {
      if (target.refusal !== null) continue
      const prepared = games.get(gameKey(target))
      // Each collection's environment for the version prepared (wave U6A, D-215): its packs checked and
      // opened once here, so that a pack missing, refused or unreadable stops this collection, with its
      // name, before any game is launched; the queue goes on with the next one. Wave U6B: so do its
      // mods (D-222, D-225): missing, never approved, or any check that is an error.
      let access: GameAccess
      let latest: string | null
      try {
        if (prepared === undefined || prepared instanceof Error) {
          throw prepared ?? new Error(`${target.version} was not prepared`)
        }
        const environment = await preparedEnvironment(
          prepared.game,
          target.manifest.profile.resourcePacks,
          target.manifest.profile.mods ?? [],
          collectionModLoader(target.manifest.profile),
        )
        if (environment !== null) io.stderr(environmentLine(target.id, environment))
        access = gameAccess(ctx, prepared.game, environment)
        latest = prepared.latest
      } catch (error) {
        outcomes.set(target.id, {
          collectionId: target.id,
          version: target.version,
          status: 'failed',
          result: null,
          error: errorOf(error, { collectionId: target.id, resourcePacks: target.manifest.profile.resourcePacks }),
          durationMs: 0,
        })
        continue
      }
      tasks.push(
        request.scope === null
          ? {
              kind: 'preview',
              options: {
                library,
                collection: target.id,
                game: access,
                full: request.full,
                latestVersion: target.manifest.kind === 'current' ? latest : null,
              },
            }
          : {
              kind: 'regenerate',
              options: { library, collection: target.id, game: access, scope: request.scope },
            },
      )
    }

    const results = await runCollectionQueue(
      tasks,
      workflowEnv(ctx, { signal: interrupts.controller.signal, onProgress: stagePrinter(ctx) }),
    )
    for (const outcome of results) {
      const target = targets.find((item) => item.id === outcome.collection)
      if (target === undefined) continue
      outcomes.set(target.id, {
        collectionId: target.id,
        version: target.version,
        status: outcome.status,
        // The tasks are previews and regenerations: their result is a PreviewResult.
        result: outcome.status === 'done' ? previewOutcomeOutput(target.dir, outcome.result as PreviewResult) : null,
        error:
          outcome.status === 'failed'
            ? outcome.error === null
              ? errorOf(new Error('failed'))
              : queueErrorOf(outcome.error)
            : null,
        durationMs: outcome.durationMs,
      })
    }

    const collections = targets.map(
      (target) =>
        outcomes.get(target.id) ?? {
          collectionId: target.id,
          version: target.version,
          status: 'skipped' as const,
          result: null,
          error: null,
          durationMs: 0,
        },
    )
    const interrupted = interrupts.exitCode !== null
    const ok = collections.every((item) => item.status === 'done')
    if (request.json) {
      printJson(io, UpdatePreviewSchema, {
        schema: CLI_OUTPUT_SCHEMA_VERSION,
        library: root,
        operation: request.operation,
        ok,
        interrupted,
        collections,
      })
    } else {
      printPreviews(ctx, collections, request.operation)
    }
    for (const item of collections) {
      if (item.status === 'failed' && item.error !== null) {
        const what =
          item.error.code === 'interrupted'
            ? `interrupted, run the same command again to resume it (${item.error.message})`
            : ENVIRONMENT_ERROR_NAMES.has(item.error.name) && item.error.code !== null
              ? `[${item.error.code}] ${item.error.message}`
              : item.error.message
        io.stderr(`mas ${command}: collection "${item.collectionId}": ${what}\n`)
      } else if (item.status === 'skipped') {
        io.stderr(`mas ${command}: collection "${item.collectionId}": skipped, the queue was stopped before it\n`)
      }
    }
    if (interrupts.exitCode !== null) return interrupts.exitCode
    return ok ? EXIT_OK : EXIT_FAILURE
  } finally {
    interrupts.dispose()
  }
}

function printPreviews(
  ctx: CommandContext,
  collections: readonly CollectionOutcome[],
  operation: PreviewOperation,
): void {
  for (const item of collections) {
    const result = item.result
    if (result === null) continue
    const id = item.collectionId
    ctx.io.stdout(
      `${id}: ${modeLine(result.mode, result.fromVersion, result.toVersion)}, ${result.status}` +
        `${result.resumed ? ' (resumed)' : ''} in ${formatDuration(item.durationMs)}\n` +
        countLines(result.counts, [
          ['report', result.report.html],
          ['plan', result.plan],
        ]),
    )
    for (const alert of result.alerts) ctx.io.stdout(`  alert ${alert.code}: ${alert.message}\n`)
    const decide = result.counts.new + result.counts.updated > 0
    ctx.io.stdout(
      decide
        ? `  Next: mas update show --collection ${id}; mas update accept --collection ${id} --all-new --all-updated ` +
            `(or keys, patterns, reject); then mas update integrate --collection ${id} --yes\n`
        : `  Nothing to decide on${operation === 'regenerate' ? '' : ' (no new or changed image)'}: ` +
            `mas update integrate --collection ${id} --yes records the check, mas update discard --collection ${id} --yes drops it\n`,
    )
  }
}

async function previewCommand(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values } = parseCommand(args, PREVIEW_OPTIONS, UPDATE_USAGE)
  if (values.help) {
    ctx.io.stdout(UPDATE_USAGE)
    return EXIT_OK
  }
  return runPreviews(ctx, {
    operation: 'preview',
    ids: collectionIds(values.collection, true),
    version: versionOption(values.version),
    full: values.full,
    scope: null,
    accept: values[ACCEPT_LICENSE_OPTION],
    library: values.library,
    json: values.json,
  })
}

/** `mas collection regenerate --collection <id> (--keys <key,...> | --category <category,...>)`. */
export async function regenerateCommand(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values } = parseCommand(args, REGENERATE_OPTIONS, UPDATE_USAGE)
  if (values.help) {
    ctx.io.stdout(UPDATE_USAGE)
    return EXIT_OK
  }
  const id = singleCollection(values.collection)
  const keys = values.keys === undefined ? null : listOption(values.keys)
  for (const key of keys ?? []) {
    if (!isAssetKey(key)) {
      throw new UsageError(`--keys: "${key}" is not an element key (<render>/<id>[#<variant>])`, UPDATE_USAGE)
    }
  }
  const categories =
    values.category === undefined
      ? null
      : listOption(values.category).map((category) =>
          choiceOption('category', category, ASSET_CATEGORIES, UPDATE_USAGE),
        )
  if ((keys ?? []).length === 0 && (categories ?? []).length === 0) {
    throw new UsageError(
      'name the elements to render again: --keys <key,...> or --category <category,...>',
      UPDATE_USAGE,
    )
  }
  return runPreviews(ctx, {
    operation: 'regenerate',
    ids: [id],
    version: null,
    full: false,
    scope: {
      keys: keys === null || keys.length === 0 ? null : keys,
      categories: categories === null || categories.length === 0 ? null : categories,
    },
    accept: values[ACCEPT_LICENSE_OPTION],
    library: values.library,
    json: values.json,
  })
}

// ---------------------------------------------------------------------------------------------
// show

async function showCommand(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values } = parseCommand(args, SHOW_OPTIONS, UPDATE_USAGE)
  if (values.help) {
    ctx.io.stdout(UPDATE_USAGE)
    return EXIT_OK
  }
  const id = singleCollection(values.collection)
  const version = versionOption(values.version)
  const { root, dir } = await openTarget(ctx, values.library, id)
  const shown = await readShownPreview(dir, id, version)
  const { manifest, plan, selected } = shown
  let latest: string | null = null
  if (plan !== null && manifest.kind === 'current') {
    try {
      const snapshot = await (await openServices(ctx)).catalog.load()
      if (snapshot.warning !== null) ctx.io.stderr(`warning: ${snapshot.warning}\n`)
      latest = snapshot.latest.release
    } catch (error) {
      ctx.io.stderr(`warning: the latest release could not be read (${describeError(error)}); staleness not checked\n`)
    }
  }
  const output = await updateShowOutput(root, id, dir, shown, latest)
  if (values.json) {
    printJson(ctx.io, UpdateShowSchema, output)
    return EXIT_OK
  }
  printShow(ctx, output, selected)
  return EXIT_OK
}

function printShow(ctx: CommandContext, output: UpdateShowOutput, selected: StagedVersion | null): void {
  const { io } = ctx
  const id = output.collectionId
  io.stdout(
    `Collection ${id} (${output.kind}, ${output.minecraftVersion}, revision ${output.revision}` +
      `${output.frozen ? ', frozen' : ''})\n`,
  )
  const plan = output.plan
  if (plan === null) {
    if (selected !== null) {
      io.stdout(
        `The staging area of ${selected.minecraftVersion} has no readable plan` +
          `${selected.planProblem === null ? '' : ` (${selected.planProblem})`}: ` +
          `mas update discard --collection ${id} --version ${selected.minecraftVersion} --yes\n`,
      )
      return
    }
    io.stdout(`Nothing waits in the staging area of ${id}.\n`)
    for (const item of output.staged) {
      const images = item.newImages + item.updatedImages
      if (images > 0) {
        io.stdout(
          `  ${images} image(s) of an earlier preview of ${item.minecraftVersion} are still staged: ` +
            `mas update discard --collection ${id} --version ${item.minecraftVersion} --yes\n`,
        )
      }
    }
    return
  }
  const expected = plan.entries.filter((entry) => entry.class === 'failed' && entry.expected === true)
  io.stdout(
    `Preview: ${modeLine(plan.mode, plan.fromVersion, plan.version)}, ${plan.status}${plan.full ? ' (--full)' : ''}\n` +
      countLines(
        plan.counts,
        [
          ['plan', plan.path],
          ['report', output.report?.html ?? 'none yet (the preview is not finished)'],
          ['made', `${plan.createdAt}, changed ${plan.updatedAt}`],
        ],
        expected.length,
      ),
  )
  if (plan.scope.keys !== null || plan.scope.categories !== null) {
    io.stdout(
      `  scope: ${[...(plan.scope.keys ?? []), ...(plan.scope.categories ?? []).map((category) => `category ${category}`)].join(', ')}\n`,
    )
  }
  if (plan.controlSample.drawn > 0) {
    io.stdout(
      `  control sample: ${plan.controlSample.drawn} element(s) drawn (${plan.controlSample.percent} %), ` +
        `${plan.controlSample.mismatches.length} mismatch(es)\n`,
    )
  }
  // D-248: the new failures, then those the collection acknowledged as expected, listed apart.
  const lists = [
    ...(['new', 'updated', 'candidate', 'removed'] as const).map((kind) => ({
      title: `${kind[0]?.toUpperCase()}${kind.slice(1)}`,
      entries: plan.entries.filter((entry) => entry.class === kind),
    })),
    {
      title: 'Failed',
      entries: plan.entries.filter((entry) => entry.class === 'failed' && entry.expected !== true),
    },
    { title: 'Expected failures, acknowledged', entries: expected },
  ]
  for (const { title, entries } of lists) {
    if (entries.length === 0) continue
    io.stdout(`${title} (${entries.length}):\n`)
    for (const entry of entries.slice(0, SHOWN_PER_CLASS)) {
      const decision = entry.decision === null ? '' : `  ${entry.decision}`
      const detail =
        entry.failure !== null
          ? `  ${entry.failure.code}: ${entry.failure.message}`
          : entry.comparison?.differentPercent !== null && entry.comparison?.differentPercent !== undefined
            ? `  ${entry.comparison.differentPercent} % different`
            : ''
      io.stdout(`  ${entry.key}${decision}${detail}\n`)
    }
    if (entries.length > SHOWN_PER_CLASS)
      io.stdout(`  and ${entries.length - SHOWN_PER_CLASS} more (--json lists them all)\n`)
  }
  const unused = plan.noLongerExpected ?? []
  if (unused.length > 0) {
    io.stdout(
      `No longer expected (${unused.length}): these elements rendered; their acknowledgement stays until it is ` +
        'taken back in the window:\n',
    )
    for (const key of unused.slice(0, SHOWN_PER_CLASS)) io.stdout(`  ${key}\n`)
    if (unused.length > SHOWN_PER_CLASS)
      io.stdout(`  and ${unused.length - SHOWN_PER_CLASS} more (--json lists them all)\n`)
  }
  for (const alert of output.alerts) io.stdout(`Alert ${alert.code}: ${alert.message}\n`)
  if (output.stale) {
    io.stdout(
      `This preview targets ${plan.version} but the latest release is ${output.latestRelease ?? '?'}: integrate it ` +
        `or discard it (mas update discard --collection ${id} --yes) before a preview of the new release.\n`,
    )
  }
  if (plan.status === 'staged') {
    io.stdout(
      `Next: mas update accept|reject --collection ${id} (<keys or patterns> | --all-new | --all-updated), ` +
        `then mas update integrate --collection ${id} --yes\n`,
    )
  } else if (plan.status === 'planned' || plan.status === 'rendering') {
    io.stdout(`The preview was interrupted: run it again to resume it (mas update preview --collection ${id}).\n`)
  }
}

// ---------------------------------------------------------------------------------------------
// accept, reject

async function decideCommand(
  ctx: CommandContext,
  args: readonly string[],
  decision: 'accepted' | 'rejected',
): Promise<number> {
  const { values, positionals } = parseCommand(args, DECIDE_OPTIONS, UPDATE_USAGE, {
    min: 0,
    max: Number.MAX_SAFE_INTEGER,
  })
  if (values.help) {
    ctx.io.stdout(UPDATE_USAGE)
    return EXIT_OK
  }
  const id = singleCollection(values.collection)
  const version = versionOption(values.version)
  const keys: string[] = []
  const patterns: string[] = []
  for (const argument of positionals) {
    if (/[*?]/.test(argument)) patterns.push(argument)
    else if (isAssetKey(argument)) keys.push(argument)
    else {
      throw new UsageError(
        `"${argument}" is neither an element key (<render>/<id>[#<variant>]) nor a pattern with * or ?`,
        UPDATE_USAGE,
      )
    }
  }
  const allNew = values['all-new']
  const allUpdated = values['all-updated']
  if (keys.length === 0 && patterns.length === 0 && !allNew && !allUpdated) {
    throw new UsageError('name the elements: keys, patterns, --all-new or --all-updated', UPDATE_USAGE)
  }
  const { root, dir } = await openTarget(ctx, values.library, id)
  const result = await decideElements(
    {
      library: root,
      collection: id,
      version,
      selection: { keys, pattern: patterns, allNew, allUpdated },
      decision,
    },
    workflowEnv(ctx),
  )
  const plan = inCollectionFolder(dir, result.planPath)
  if (values.json) {
    printJson(ctx.io, UpdateDecideSchema, {
      schema: CLI_OUTPUT_SCHEMA_VERSION,
      library: root,
      collectionId: id,
      version: result.version,
      decision,
      selected: [...result.selected],
      counts: result.counts,
      plan,
    })
    return EXIT_OK
  }
  const { counts } = result
  ctx.io.stdout(
    `${result.selected.length} element(s) ${decision} in the ${result.version} preview of ${id}.\n` +
      fields([
        ['decisions', `${counts.accepted} accepted, ${counts.rejected} rejected, ${counts.pending} pending`],
        ['plan', plan],
      ]) +
      `Next: mas update integrate --collection ${id} (says what it would do), then with --yes\n`,
  )
  return EXIT_OK
}

// ---------------------------------------------------------------------------------------------
// integrate

/** What `integrate --yes` would do, read only: the engine's checks before its transaction, then its plan. */
async function integrationPreview(
  dir: string,
  id: string,
  version: string | null,
): Promise<{ plan: UpdatePlan; integration: ReturnType<typeof planIntegration>; frozen: boolean }> {
  const manifest = await readCollectionManifest(dir)
  assertNotFrozen(manifest, 'integrate a preview')
  const staged = await selectStagedVersion(dir, id, version, isPendingStaging, 'preview to integrate')
  const target = staged.minecraftVersion
  const plan = staged.planProblem === null ? await readUpdatePlan(dir, target) : null
  if (plan === null || plan.status !== 'staged') {
    throw new WorkflowError(
      'plan-state',
      `the ${target} preview of "${id}" is ${plan === null ? 'without a readable plan' : plan.status}: only a rendered ` +
        'preview is integrated (run the preview again to finish it)',
      [target],
    )
  }
  if (plan.collection.revision !== manifest.revision) {
    throw new WorkflowError(
      'plan-state',
      `the ${target} preview was made at revision ${plan.collection.revision} and "${id}" is at ${manifest.revision}: ` +
        'discard it and make a new one',
      [target],
    )
  }
  const index = plan.mode === 'generation' ? null : await readCollectionIndex(dir)
  const integration = planIntegration(plan, index)
  const freezes = freezesOnIntegration(manifest, integration.counts, target)
  return { plan, integration, frozen: manifest.frozen || freezes }
}

function printIntegration(ctx: CommandContext, output: UpdateIntegrateOutput, freezes = false): void {
  const { counts } = output
  const head = output.confirmed
    ? `Integrated the ${output.version} preview of ${output.collectionId}: revision ${output.revision ?? '?'}` +
      `${output.frozen === true ? ', now frozen' : ''}.\n`
    : `Would integrate the ${output.version} preview (${output.mode}) of ${output.collectionId}` +
      `${freezes ? ', then freeze it: a historical collection no longer changes after its first integration' : ''}:\n`
  ctx.io.stdout(
    head +
      fields([
        ['added', `${counts.added}`],
        ['replaced', `${counts.replaced} (old images archived)`],
        ['verified', `${counts.verified}`],
        ['removed', `${counts.removed} (their image is kept)`],
        ['reappeared', `${counts.reappeared}`],
        ['relocated', `${counts.relocated}`],
        ['not integrated', `${counts.rejected} rejected, ${counts.pending} pending, ${counts.failed} failed`],
        ['index', `${counts.assets} record(s)`],
        ...(output.report === null ? [] : [['report', output.report.html] as const]),
      ]),
  )
  for (const file of output.archived.slice(0, SHOWN_PER_CLASS)) {
    ctx.io.stdout(`  ${output.confirmed ? 'archived' : 'to archive'}: ${file}\n`)
  }
  if (output.archived.length > SHOWN_PER_CLASS) {
    ctx.io.stdout(`  and ${output.archived.length - SHOWN_PER_CLASS} more archive copies\n`)
  }
}

async function integrateCommand(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values } = parseCommand(args, CONFIRM_OPTIONS, UPDATE_USAGE)
  if (values.help) {
    ctx.io.stdout(UPDATE_USAGE)
    return EXIT_OK
  }
  const id = singleCollection(values.collection)
  const version = versionOption(values.version)
  const { root, dir } = await openTarget(ctx, values.library, id)
  if (!values.yes) {
    const { plan, integration, frozen } = await integrationPreview(dir, id, version)
    const output: UpdateIntegrateOutput = {
      schema: CLI_OUTPUT_SCHEMA_VERSION,
      library: root,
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
    if (values.json) printJson(ctx.io, UpdateIntegrateSchema, output)
    else printIntegration(ctx, output, frozen)
    ctx.io.stderr(
      `mas update integrate: nothing was changed; run it again with --yes to integrate ` +
        `(mas update integrate --collection ${id} --yes)` +
        `${frozen ? '; that integration freezes the collection for good' : ''}\n`,
    )
    return EXIT_FAILURE
  }
  // The transaction is short and journaled: a signal does not cut it, it is finished first.
  const interrupts = new Interrupts(ctx, 'the integration transaction is finished first')
  try {
    const result = await integrateCollection(
      { library: root, collection: id, version, confirm: true },
      workflowEnv(ctx),
    )
    const output = integrateOutput(root, dir, result)
    if (values.json) printJson(ctx.io, UpdateIntegrateSchema, output)
    else printIntegration(ctx, output)
    if (interrupts.exitCode !== null)
      ctx.io.stderr('mas update integrate: the integration was finished before stopping\n')
    return EXIT_OK
  } finally {
    interrupts.dispose()
  }
}

// ---------------------------------------------------------------------------------------------
// discard

async function discardCommand(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values } = parseCommand(args, CONFIRM_OPTIONS, UPDATE_USAGE)
  if (values.help) {
    ctx.io.stdout(UPDATE_USAGE)
    return EXIT_OK
  }
  const id = singleCollection(values.collection)
  const version = versionOption(values.version)
  const { root, dir } = await openTarget(ctx, values.library, id)
  const manifest = await readCollectionManifest(dir)
  assertNotFrozen(manifest, 'discard a preview')
  const target = await selectDiscardTarget(dir, id, version)
  const { staged, held } = target
  if (!values.yes) {
    if (values.json) {
      printJson(ctx.io, UpdateDiscardSchema, {
        schema: CLI_OUTPUT_SCHEMA_VERSION,
        library: root,
        collectionId: id,
        version: staged.minecraftVersion,
        confirmed: false,
        staged: held,
        files: null,
        report: null,
      })
    } else {
      ctx.io.stdout(
        `Would discard the staging area of ${staged.minecraftVersion} in ${id}` +
          `${staged.plan === null ? '' : ` (${staged.plan.mode} plan ${staged.plan.status})`}: ` +
          `${held.newImages} new image(s), ${held.updatedImages} updated, ${held.diffImages} difference image(s). ` +
          'LIBRARY/ is not touched.\n',
      )
    }
    ctx.io.stderr(
      `mas update discard: nothing was changed; run it again with --yes to discard ` +
        `(mas update discard --collection ${id} --yes)\n`,
    )
    return EXIT_FAILURE
  }
  const result = await discardPreview(
    { library: root, collection: id, version: staged.minecraftVersion, confirm: true },
    workflowEnv(ctx),
  )
  const output = discardOutput(root, dir, target, result)
  if (values.json) {
    printJson(ctx.io, UpdateDiscardSchema, output)
    return EXIT_OK
  }
  ctx.io.stdout(
    `Discarded the staging area of ${result.version} in ${id}: ${result.files} file(s) removed; LIBRARY/ untouched.\n` +
      fields([['report', reportFilesOutput(dir, result.report).html]]),
  )
  return EXIT_OK
}

// ---------------------------------------------------------------------------------------------

export async function updateCommand(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const [sub, ...rest] = args
  if (sub === '--help' || sub === '-h') {
    ctx.io.stdout(UPDATE_USAGE)
    return EXIT_OK
  }
  if (sub === 'preview') return previewCommand(ctx, rest)
  if (sub === 'show') return showCommand(ctx, rest)
  if (sub === 'accept') return decideCommand(ctx, rest, 'accepted')
  if (sub === 'reject') return decideCommand(ctx, rest, 'rejected')
  if (sub === 'integrate') return integrateCommand(ctx, rest)
  if (sub === 'discard') return discardCommand(ctx, rest)
  throw new UsageError(sub === undefined ? 'missing sub-command' : `unknown sub-command "${sub}"`, UPDATE_USAGE)
}
