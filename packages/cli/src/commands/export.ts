// `mas export run|profiles` (wave 09, section 6.10): exports a collection to a standalone folder or
// ZIP file by an export profile, and lists the profiles. No export logic here: every read and every
// write is a call to @mas/core (planExport, runExport, the profile functions).
import path from 'node:path'
import {
  CLI_OUTPUT_SCHEMA_VERSION,
  ExportPlanSchema,
  ExportProfileShowSchema,
  ExportProfilesListSchema,
  type ExportRunOutput,
  ExportRunSchema,
  type ExportProblem,
  type ExportProfile,
  ExportProfileSchema,
  type ExportSize,
  exportProfileSizes,
  MAX_SIZES,
  sizeFolder,
  withExportSizes,
} from '@mas/contracts'
import {
  ExportError,
  exportDestination,
  exportProblem,
  findExportProfile,
  listExportProfiles,
  planExport,
  readSettings,
  runExport,
} from '@mas/core'
import {
  clock,
  LIBRARY_OPTION,
  libraryFolder,
  openLibraryFolder,
  STUDIO_GENERATOR,
  warningsTo,
} from './libraryShared.ts'
import {
  EXIT_FAILURE,
  EXIT_OK,
  fields,
  formatBytes,
  formatDuration,
  INTERRUPT_EXIT_CODES,
  locations,
  parseCommand,
  printJson,
  table,
  UsageError,
  type CommandContext,
  type InterruptSignal,
} from './shared.ts'

export const EXPORT_USAGE = `Usage: mas export <run|profiles> [options]

  mas export run --collection <id> --profile <name> --out <folder> [--sizes <size,...>] [--zip]
                 [--replace] [--dry-run] [--library <folder>] [--json]
      Export a collection to a standalone folder (images, index.json, export.json, sprite sheets,
      catalogue... as the profile says), or to one ZIP file. <folder> is relative to the working
      folder and must be missing or empty. The library is only read, never changed.
        --sizes     the sizes to export instead of the profile's: pixels or "source" (the
                    collection's size), separated by commas, at most ${String(MAX_SIZES)}. One size gives an
                    export of one size; two or more give one folder per size (16px/, 32px/...),
                    each derived from the collection's images, never enlarged
        --zip       write one <folder>.zip file whatever the profile says
        --replace   replace a previous export (a folder or ZIP file with an export.json): it is
                    renamed <name>.replaced-<date> next to the destination, then sent to the Recycle
                    Bin on a fixed local drive of Windows; elsewhere, or if that fails, it stays
                    there. Never deleted for good
        --dry-run   write nothing; say what would be exported and why it cannot be, if so (exit 1)
      Progress goes to stderr; Ctrl+C cancels and leaves nothing that looks like a valid export.
  mas export profiles list [--json]
      The built-in profiles (launcher, herald, archive, web, sprites-64), then yours from settings.json.
  mas export profiles show <name> [--json]
      One profile in full.

Exit codes: 0 success, 1 the export cannot run or failed, 2 wrong usage, 130 interrupted (Ctrl+C).
`

/** Where the replaced export went (D-93), for the text output; empty when nothing was replaced. */
function previousLine(result: ExportRunOutput): string {
  if (result.previous === null) return ''
  const where = result.previousExport ?? null
  if (where?.place === 'recycle-bin') {
    return `  The previous export is in the Recycle Bin, as ${path.basename(where.path)} (nothing was deleted for good).\n`
  }
  if (where?.place === 'unconfirmed') {
    return `  The previous export, moved to ${result.previous}, is no longer there, but Windows did not confirm that it is in the Recycle Bin: look for it there (${where.detail ?? where.reason ?? 'no reason given'}).\n`
  }
  const why = where === null ? '' : ` It stays there: ${where.detail ?? where.reason ?? 'no reason given'}.`
  return `  The previous export was moved to ${result.previous} (nothing was deleted).${why}\n`
}

/** Problems shown in the text output; the total is always said. */
const SHOWN_PROBLEMS = 10
/** Keys named in a problem line of the text output. */
const SHOWN_KEYS = 10

function requiredOption(text: string | undefined, option: string): string {
  if (text === undefined || text.trim() === '') throw new UsageError(`--${option} is required`, EXPORT_USAGE)
  return text.trim()
}

/** The problems of an export in text: at most 10 of them, each with at most 10 element keys. */
function problemLines(problems: readonly ExportProblem[]): string {
  const lines = problems.slice(0, SHOWN_PROBLEMS).map((problem) => {
    const keys = problem.keys.slice(0, SHOWN_KEYS)
    const rest = problem.count - keys.length
    const about =
      keys.length === 0
        ? ''
        : `\n      ${problem.count} element${problem.count === 1 ? '' : 's'}: ${keys.join(', ')}${rest > 0 ? `, and ${rest} more` : ''}`
    return `  - [${problem.code}] ${problem.message.replaceAll('\n', ' ')}${about}\n`
  })
  const more = problems.length - SHOWN_PROBLEMS
  return `${lines.join('')}${more > 0 ? `  ... and ${more} more problem${more === 1 ? '' : 's'}\n` : ''}`
}

function failure(ctx: CommandContext, error: ExportError): number {
  const count = error.problems.length
  ctx.io.stderr(
    `error: the export failed (${error.code}); ${count} problem${count === 1 ? '' : 's'}:\n${problemLines(error.problems)}`,
  )
  return EXIT_FAILURE
}

function unknownProfile(name: string): ExportError {
  return new ExportError(
    exportProblem('unknown-profile', `no export profile named "${name}"; "mas export profiles list" lists them`),
  )
}

/** `source` or `16 px`. */
function sizeText(size: ExportSize): string {
  return size === 'source' ? 'source' : `${size} px`
}

/** Sides in pixels as a list: `16, 32 and 64 px`. */
function sidesText(sides: readonly number[]): string {
  const values = sides.map(String)
  const last = values.pop() ?? ''
  return `${values.length === 0 ? last : `${values.join(', ')} and ${last}`} px`
}

/**
 * `--sizes`: each value a whole number of pixels or `source`, separated by commas, in the order
 * given (the export sorts them once `source` is known).
 */
export function sizesOption(text: string): ExportSize[] {
  const items = text.split(',').map((item) => item.trim())
  if (items.some((item) => item === '')) throw new UsageError('--sizes holds an empty value', EXPORT_USAGE)
  if (items.length > MAX_SIZES) {
    throw new UsageError(`--sizes names ${String(items.length)} sizes, at most ${String(MAX_SIZES)}`, EXPORT_USAGE)
  }
  return items.map((item): ExportSize => {
    if (item === 'source') return item
    if (!/^\d+$/.test(item)) {
      throw new UsageError(`--sizes: "${item}" is neither a whole number of pixels nor "source"`, EXPORT_USAGE)
    }
    return Number(item)
  })
}

/** The profile with the sizes of --sizes (withExportSizes), or an invalid-profile ExportError. */
function profileWithSizes(profile: ExportProfile, sizes: readonly ExportSize[]): ExportProfile {
  const parsed = ExportProfileSchema.safeParse(withExportSizes(profile, sizes))
  if (parsed.success) return parsed.data
  const rules = parsed.error.issues.map((issue) =>
    issue.path.length === 0 ? issue.message : `${issue.path.map(String).join('.')}: ${issue.message}`,
  )
  throw new ExportError(
    exportProblem('invalid-profile', `--sizes does not fit the profile "${profile.name}": ${rules.join('; ')}`),
  )
}

function profileSummary(profile: ExportProfile): string {
  const size =
    profile.sizes === undefined
      ? profile.size === 'source'
        ? 'source size'
        : `${profile.size} px`
      : `sizes ${profile.sizes.map(sizeText).join(', ')}`
  return `${size}, ${profile.layout} layout, ${profile.formats.join('+')}${profile.zip ? ', ZIP' : ''}`
}

async function listProfiles(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values } = parseCommand(args, {}, EXPORT_USAGE)
  if (values.help) {
    ctx.io.stdout(EXPORT_USAGE)
    return EXIT_OK
  }
  const settings = await readSettings((await locations(ctx.deps)).settingsFile)
  const profiles = listExportProfiles(settings)
  if (ctx.json || values.json) {
    printJson(ctx.io, ExportProfilesListSchema, { schema: CLI_OUTPUT_SCHEMA_VERSION, profiles: [...profiles] })
    return EXIT_OK
  }
  ctx.io.stdout(
    table(
      ['NAME', 'KIND', 'LABEL', 'SETTINGS'],
      profiles.map(({ builtIn, profile }) => [
        profile.name,
        builtIn ? 'built-in' : 'personal',
        profile.label ?? '',
        profileSummary(profile),
      ]),
    ),
  )
  return EXIT_OK
}

async function showProfile(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values, positionals } = parseCommand(args, {}, EXPORT_USAGE, { min: 1, max: 1, names: '<name>' })
  if (values.help) {
    ctx.io.stdout(EXPORT_USAGE)
    return EXIT_OK
  }
  const name = positionals[0] ?? ''
  const settings = await readSettings((await locations(ctx.deps)).settingsFile)
  const found = findExportProfile(settings, name)
  if (found === null) return failure(ctx, unknownProfile(name))
  const { builtIn, profile } = found
  if (ctx.json || values.json) {
    printJson(ctx.io, ExportProfileShowSchema, {
      schema: CLI_OUTPUT_SCHEMA_VERSION,
      name: profile.name,
      builtIn,
      profile,
    })
    return EXIT_OK
  }
  const list = (items: readonly string[] | null): string => (items === null ? 'all' : items.join(', '))
  const rows: [string, string][] = [
    ['name', profile.name],
    ['kind', builtIn ? 'built-in' : 'personal'],
    ['label', profile.label ?? '-'],
    profile.sizes === undefined
      ? ['size', profile.size === 'source' ? 'source (the collection size)' : `${profile.size} px`]
      : ['sizes', `${exportProfileSizes(profile).map(sizeText).join(', ')}, one folder each`],
    ['layout', profile.layout],
    ['formats', profile.formats.join(', ')],
    ['zip', profile.zip ? 'yes' : 'no'],
    ['types', list(profile.include.types)],
    ['renders', list(profile.include.renders)],
    ['categories', list(profile.include.categories)],
    ['statuses', profile.include.statuses.join(', ')],
    ['variants', profile.include.variants ? 'included' : 'left out'],
    ['languages', profile.languages === null ? 'those of the collection' : profile.languages.join(', ')],
  ]
  if (profile.sprites !== null) {
    const { tile, columns, maxSheetSize, groupBy } = profile.sprites
    rows.push([
      'sprites',
      `${tile} px tiles, ${columns} columns, sheets up to ${maxSheetSize} px, grouped by ${groupBy}`,
    ])
  }
  ctx.io.stdout(fields(rows, ''))
  return EXIT_OK
}

/** Progress lines on stderr: at most one a second, and the last one. */
function progressLines(ctx: CommandContext): (progress: { done: number; total: number }) => void {
  let lastAt = 0
  return ({ done, total }) => {
    const at = ctx.deps.now().getTime()
    if (done < total && at - lastAt < 1000) return
    lastAt = at
    const percent = total === 0 ? 100 : Math.floor((done * 100) / total)
    ctx.io.stderr(`  exporting: ${done}/${total} (${percent}%)\n`)
  }
}

async function runCommand(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values } = parseCommand(
    args,
    {
      ...LIBRARY_OPTION,
      collection: { type: 'string' },
      profile: { type: 'string' },
      out: { type: 'string' },
      sizes: { type: 'string' },
      zip: { type: 'boolean', default: false },
      replace: { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
    },
    EXPORT_USAGE,
  )
  if (values.help) {
    ctx.io.stdout(EXPORT_USAGE)
    return EXIT_OK
  }
  const collectionId = requiredOption(values.collection, 'collection')
  const profileName = requiredOption(values.profile, 'profile')
  const out = requiredOption(values.out, 'out')
  const json = ctx.json || values.json
  const dryRun = values['dry-run']
  const sizes = values.sizes === undefined ? null : sizesOption(values.sizes)
  if (dryRun && values.replace) {
    throw new UsageError('--replace has no effect with --dry-run: a plan writes and moves nothing', EXPORT_USAGE)
  }

  const context = ctx.deps.pathContext()
  const found = findExportProfile(await readSettings((await locations(ctx.deps)).settingsFile), profileName)
  if (found === null) return failure(ctx, unknownProfile(profileName))
  let chosen: ExportProfile
  try {
    chosen = sizes === null ? found.profile : profileWithSizes(found.profile, sizes)
  } catch (error) {
    if (error instanceof ExportError) return failure(ctx, error)
    throw error
  }
  const profile: ExportProfile = values.zip ? { ...chosen, zip: true } : chosen
  const root = await libraryFolder(ctx, values.library, EXPORT_USAGE)
  await openLibraryFolder(ctx, root)
  const destination = exportDestination(path.resolve(context.cwd, out), profile.zip)
  const options = {
    libraryDir: root,
    collectionId,
    profile,
    scope: { kind: 'collection' } as const,
    destination,
    zip: profile.zip,
    generator: STUDIO_GENERATOR,
    // Where the user's Minecraft folder is, which the destination may never be in (I-3).
    pathContext: context,
    now: clock(ctx),
  }

  try {
    if (dryRun) {
      const plan = await planExport(options)
      if (json) {
        printJson(ctx.io, ExportPlanSchema, plan)
      } else {
        ctx.io.stdout(
          `Export plan of ${collectionId} with the profile ${profile.name} (nothing written):\n` +
            fields([
              ['destination', `${plan.destination.path} (${plan.destination.state})`],
              ['elements', String(plan.assets)],
              plan.sizes === null
                ? ['image size', plan.size === null ? 'unknown' : `${plan.size} px`]
                : ['image sizes', `${sidesText(plan.sizes)}, folders ${plan.sizes.map(sizeFolder).join(', ')}`],
              ['files', String(plan.files)],
              ['estimated size', formatBytes(plan.estimatedBytes)],
              ['revision', String(plan.revision)],
            ]) +
            (plan.problems.length === 0
              ? 'The export can run.\n'
              : `${plan.problems.length} problem${plan.problems.length === 1 ? '' : 's'} block the export:\n${problemLines(plan.problems)}`),
        )
      }
      return plan.problems.length === 0 ? EXIT_OK : EXIT_FAILURE
    }

    const controller = new AbortController()
    const interruption: { signal: InterruptSignal | null } = { signal: null }
    const release = ctx.deps.onInterrupt((signal) => {
      if (interruption.signal !== null) return
      interruption.signal = signal
      ctx.io.stderr(`\n${signal}: cancelling the export; nothing that looks like a valid export is left.\n`)
      controller.abort()
    })
    try {
      if (!json) ctx.io.stderr(`Exporting ${collectionId} with the profile ${profile.name} to ${destination}...\n`)
      const result = await runExport({
        ...options,
        replace: values.replace,
        ...(ctx.deps.recycle === undefined ? {} : { recycle: ctx.deps.recycle }),
        signal: controller.signal,
        ...(json ? {} : { onProgress: progressLines(ctx) }),
      })
      for (const warning of result.warnings) warningsTo(ctx)(warning)
      if (json) {
        printJson(ctx.io, ExportRunSchema, result)
      } else {
        const { counts } = result.manifest
        ctx.io.stdout(
          `Exported ${counts.assets} element${counts.assets === 1 ? '' : 's'} of ${collectionId} ` +
            `(${sidesText(result.manifest.sizes ?? [result.manifest.size])}, ${counts.files} files, ${formatBytes(counts.bytes)}) ` +
            `in ${formatDuration(result.durationMs)}.\n` +
            `  ${result.zip ? 'ZIP file' : 'folder'}: ${result.destination}\n` +
            (result.manifest.sizes === undefined
              ? ''
              : `  one folder per size: ${result.manifest.sizes.map(sizeFolder).join(', ')}\n`) +
            previousLine(result),
        )
      }
      return EXIT_OK
    } catch (error) {
      if (error instanceof ExportError && error.code === 'cancelled' && interruption.signal !== null) {
        return INTERRUPT_EXIT_CODES[interruption.signal]
      }
      throw error
    } finally {
      release()
    }
  } catch (error) {
    if (error instanceof ExportError) return failure(ctx, error)
    throw error
  }
}

export async function exportCommand(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const [sub, ...rest] = args
  if (sub === '--help' || sub === '-h') {
    ctx.io.stdout(EXPORT_USAGE)
    return EXIT_OK
  }
  if (sub === 'run') return runCommand(ctx, rest)
  if (sub === 'profiles') {
    const [action, ...more] = rest
    if (action === '--help' || action === '-h') {
      ctx.io.stdout(EXPORT_USAGE)
      return EXIT_OK
    }
    if (action === 'list') return listProfiles(ctx, more)
    if (action === 'show') return showProfile(ctx, more)
    throw new UsageError(
      action === undefined ? 'missing profiles sub-command (list or show)' : `unknown profiles sub-command "${action}"`,
      EXPORT_USAGE,
    )
  }
  throw new UsageError(sub === undefined ? 'missing sub-command' : `unknown sub-command "${sub}"`, EXPORT_USAGE)
}
