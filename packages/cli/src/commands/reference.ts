// `mas reference bless|compare <session>`: the local reference gallery of a version, outside the
// repository (I-4; D-43): <dataDir>/references/<version>/references.json and images/<render>/….
// A reference is never overwritten nor removed silently: a bless that would change one is refused,
// and --replace moves every replaced file to superseded/<date>/ instead of deleting it.
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, mkdir, readFile, rename, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  CLI_OUTPUT_SCHEMA_VERSION,
  REFERENCE_GALLERY_FILE,
  REFERENCE_GALLERY_SCHEMA,
  REFERENCE_SUPERSEDED_DIR,
  ReferenceBlessSchema,
  ReferenceCompareSchema,
  ReferenceGallerySchema,
  type JobRecord,
  type ReferenceBless,
  type ReferenceCompare,
  type ReferenceEntry,
  type ReferenceGallery,
  type RenderSettings,
  type SessionManifest,
} from '@mas/contracts'
import { atomicWriteFile, errorCode, qualityInputFor, safeJoin } from '@mas/core'
import { compileFilter, issues, jobKeyOf, openSessionFolder } from './sessionFiles.ts'
import {
  EXIT_FAILURE,
  EXIT_OK,
  locations,
  mapPool,
  parseCommand,
  printJson,
  timeStamp,
  UsageError,
  type CommandContext,
} from './shared.ts'

export const REFERENCE_USAGE = `Usage: mas reference <bless|compare> <session> [options]

  mas reference bless <session> [--filter <patterns>] [--replace] [--json]
      Copies the rendered images of the session, once their quality checks pass again, into the
      local reference gallery of its version: <data>/references/<version>/, never in the
      repository. A reference never changes silently: when an image differs from its reference,
      or the session used other render settings, nothing is written and the conflicts are listed;
      --replace then replaces them and keeps every replaced file in <gallery>/superseded/<date>/.
      References the session does not render are kept.

  mas reference compare <session> [--filter <patterns>] [--json]
      Compares each reference of the version with the image of the session: identical, within the
      reproducibility tolerance (at most 0.1 % of the pixels off by more than 3/255), different,
      incomparable (other dimensions), missing (not rendered by the session), absent (not in the
      session). Exit code 1 when one is different, incomparable, missing or absent.

--filter uses the syntax of "mas render run". <session> is a session identifier or folder.
`

/** Folder of the galleries in the data folder. */
export const REFERENCES_DIR = 'references'
/** Lines of a list printed before "and N more". */
const LIST_LIMIT = 50

export async function galleryDirOf(ctx: CommandContext, version: string): Promise<string> {
  const { dataDir } = await locations(ctx.deps)
  return safeJoin(dataDir, REFERENCES_DIR, version)
}

/** The gallery's index, or null when the gallery does not exist yet. */
export async function readGallery(galleryDir: string): Promise<ReferenceGallery | null> {
  const path = join(galleryDir, REFERENCE_GALLERY_FILE)
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return null
    throw new Error(`cannot read the reference gallery index ${path}`, { cause: error })
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    throw new Error(`the reference gallery index ${path} is not valid JSON`, { cause: error })
  }
  const parsed = ReferenceGallerySchema.safeParse(raw)
  if (!parsed.success) {
    throw new Error(
      `the reference gallery index ${path} is not a ${REFERENCE_GALLERY_SCHEMA} file: ${issues(parsed.error.issues)}`,
    )
  }
  return parsed.data
}

function settingsText(settings: RenderSettings): string {
  const { padding } = settings
  return (
    `${settings.size} px, supersample ${settings.supersample}, glint ${settings.glint}, alpha ${settings.alpha}, ` +
    `padding ${padding.inventory}/${padding.blockstate}/${padding.entity} %, entity scale ${settings.entity.scale}`
  )
}

export function sameSettings(a: RenderSettings, b: RenderSettings): boolean {
  return settingsText(a) === settingsText(b)
}

async function sha256Of(path: string): Promise<string> {
  return createHash('sha256')
    .update(await readFile(path))
    .digest('hex')
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return false
    throw error
  }
}

function parseFilterOption(text: string | undefined): string | null {
  if (text === undefined) return null
  try {
    compileFilter(text)
  } catch (error) {
    throw new UsageError(`--filter: ${error instanceof Error ? error.message : String(error)}`, REFERENCE_USAGE)
  }
  return text.trim()
}

function listed<T>(items: readonly T[], line: (item: T) => string): string {
  const shown = items.slice(0, LIST_LIMIT).map((item) => `  ${line(item)}\n`)
  return `${shown.join('')}${items.length > LIST_LIMIT ? `  ... and ${items.length - LIST_LIMIT} more (--json lists them all)\n` : ''}`
}

/** A rendered job with its answer: the only kind of job a gallery takes. */
type RenderedJob = JobRecord & { readonly result: NonNullable<JobRecord['result']> }

function renderedJobs(manifest: SessionManifest, filter: string | null): RenderedJob[] {
  const keep = compileFilter(filter)
  return manifest.jobs.filter(
    (job): job is RenderedJob => job.status === 'rendered' && job.result !== null && keep(job.id, job.variant),
  )
}

// ---- bless ----------------------------------------------------------------------------------

async function bless(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values, positionals } = parseCommand(
    args,
    { filter: { type: 'string' }, replace: { type: 'boolean', default: false } },
    REFERENCE_USAGE,
    { min: 1, max: 1, names: '<session>' },
  )
  if (values.help) {
    ctx.io.stdout(REFERENCE_USAGE)
    return EXIT_OK
  }
  const { io, deps } = ctx
  const json = ctx.json || values.json
  const filter = parseFilterOption(values.filter)
  const replace = values.replace === true
  const { sessionDir, manifest } = await openSessionFolder(ctx, positionals[0] ?? '')
  const version = manifest.request.version
  if (manifest.status === 'running') {
    throw new Error(
      `session ${manifest.sessionId} is still running, or was cut off: let it finish, or resume it (mas render run --resume ${manifest.sessionId})`,
    )
  }
  const jobs = renderedJobs(manifest, filter)
  if (jobs.length === 0)
    throw new Error(
      `session ${manifest.sessionId} has no rendered image${filter === null ? '' : ` that matches ${filter}`} to bless`,
    )

  // Only images that pass their checks again become references.
  io.stderr(`Checking ${jobs.length} images of session ${manifest.sessionId}...\n`)
  const checks = await mapPool(jobs, 8, (job) =>
    deps.render.checkRenderedFile(
      join(sessionDir, job.file),
      qualityInputFor(job.render, manifest.settings, {
        width: job.result.width,
        height: job.result.height,
        pixelHash: job.result.pixelHash,
      }),
    ),
  )
  const unfit = jobs.filter((_, index) => (checks[index]?.failed.length ?? 1) > 0)
  if (unfit.length > 0) {
    throw new Error(
      `${unfit.length} image${unfit.length === 1 ? ' of session ' + manifest.sessionId + ' fails its' : 's of session ' + manifest.sessionId + ' fail their'} quality checks ` +
        `(${unfit
          .slice(0, 5)
          .map((job) => jobKeyOf(job))
          .join(
            ', ',
          )}${unfit.length > 5 ? ', ...' : ''}); nothing was blessed. See mas render check ${manifest.sessionId}`,
    )
  }

  const galleryDir = await galleryDirOf(ctx, version)
  const gallery = await readGallery(galleryDir)
  const settingsChanged = gallery !== null && !sameSettings(gallery.settings, manifest.settings)
  const byKey = new Map((gallery?.entries ?? []).map((entry) => [entry.key, entry]))
  const added: RenderedJob[] = []
  const changed: RenderedJob[] = []
  let unchanged = 0
  for (const job of jobs) {
    const entry = settingsChanged ? undefined : byKey.get(jobKeyOf(job))
    if (entry === undefined) added.push(job)
    else if (entry.pixelHash === job.result.pixelHash) unchanged++
    else changed.push(job)
  }
  const sessionKeys = new Set(jobs.map(jobKeyOf))
  const conflicts: ReferenceBless['conflicts'] = [
    ...(settingsChanged ? [{ key: 'settings', reason: 'settings' as const }] : []),
    ...changed.map((job) => ({ key: jobKeyOf(job), reason: 'changed' as const })),
  ]
  // What a bless writes: the replaced references move out, then the new images come in.
  const outgoing: ReferenceEntry[] = settingsChanged
    ? [...(gallery?.entries ?? [])]
    : changed.map((job) => byKey.get(jobKeyOf(job))).filter((entry) => entry !== undefined)
  const incoming = settingsChanged ? jobs : [...added, ...changed]
  // A file of the gallery its index does not list (a bless cut off between its copies and its
  // index) is reused when it is the same image; otherwise the bless stops before writing anything.
  const leaving = new Set(outgoing.map((entry) => entry.file))
  const strays: string[] = []
  for (const job of incoming) {
    const target = join(galleryDir, job.file)
    if (leaving.has(job.file) || !(await exists(target))) continue
    if ((await sha256Of(target)) !== (await sha256Of(join(sessionDir, job.file)))) strays.push(target)
  }
  if (strays.length > 0) {
    throw new Error(
      `the gallery ${galleryDir} holds files its index does not list, and they differ from this session's images: ` +
        `${strays.slice(0, 5).join(', ')}${strays.length > 5 ? ', ...' : ''}. Move them out of the gallery, then bless again`,
    )
  }

  const report = (blessed: boolean, superseded: string | null, replacedCount: number): ReferenceBless => ({
    schema: CLI_OUTPUT_SCHEMA_VERSION,
    version,
    sessionId: manifest.sessionId,
    gallery: galleryDir,
    filter,
    blessed,
    added: blessed ? added.length : 0,
    unchanged: blessed ? unchanged : 0,
    replaced: replacedCount,
    kept:
      settingsChanged && blessed ? 0 : (gallery?.entries ?? []).filter((entry) => !sessionKeys.has(entry.key)).length,
    superseded,
    conflicts: blessed ? [] : conflicts,
  })

  if (conflicts.length > 0 && !replace) {
    const out = report(false, null, 0)
    if (json) printJson(io, ReferenceBlessSchema, out)
    io.stderr(
      `mas reference bless: refused, nothing was written. ` +
        (settingsChanged && gallery !== null
          ? `The references of Minecraft ${version} were rendered with ${settingsText(gallery.settings)}; ` +
            `session ${manifest.sessionId} used ${settingsText(manifest.settings)}. `
          : '') +
        (changed.length > 0
          ? `${changed.length} image${changed.length === 1 ? ' differs' : 's differ'} from ${changed.length === 1 ? 'its reference' : 'their references'}:\n` +
            listed(changed, (job) => `${jobKeyOf(job)} ${job.file}`)
          : '\n') +
        `Rerun with --replace to replace them (the old files are kept in ${join(galleryDir, REFERENCE_SUPERSEDED_DIR)}).\n`,
    )
    return EXIT_FAILURE
  }

  // Writing: replaced files move to superseded/<date>/ first, new files are copied without ever
  // overwriting one (COPYFILE_EXCL), the index comes last (atomically).
  const now = deps.now()
  let superseded: string | null = null
  if (outgoing.length > 0) {
    const stamp = timeStamp(now)
    let folder = `${REFERENCE_SUPERSEDED_DIR}/${stamp}`
    for (let n = 2; await exists(join(galleryDir, folder)); n++) folder = `${REFERENCE_SUPERSEDED_DIR}/${stamp}-${n}`
    superseded = folder
    for (const entry of outgoing) {
      const from = join(galleryDir, entry.file)
      if (!(await exists(from))) continue
      const to = join(galleryDir, folder, entry.file)
      await mkdir(dirname(to), { recursive: true })
      await rename(from, to)
    }
    if (gallery !== null) {
      await copyFile(
        join(galleryDir, REFERENCE_GALLERY_FILE),
        join(galleryDir, folder, REFERENCE_GALLERY_FILE),
        constants.COPYFILE_EXCL,
      )
    }
  }
  const blessedAt = now.toISOString()
  for (const job of incoming) {
    const target = join(galleryDir, job.file)
    await mkdir(dirname(target), { recursive: true })
    try {
      await copyFile(join(sessionDir, job.file), target, constants.COPYFILE_EXCL)
    } catch (error) {
      // Checked above: an existing file here is the same image, left by a bless cut off.
      if (errorCode(error) !== 'EEXIST') throw error
    }
  }
  const entries = new Map(settingsChanged ? [] : byKey)
  for (const job of incoming) {
    entries.set(jobKeyOf(job), {
      key: jobKeyOf(job),
      render: job.render,
      id: job.id,
      variant: job.variant,
      camera: job.camera,
      file: job.file,
      pixelHash: job.result.pixelHash,
      width: job.result.width,
      height: job.result.height,
      session: manifest.sessionId,
      blessedAt,
    })
  }
  const index: ReferenceGallery = {
    schema: REFERENCE_GALLERY_SCHEMA,
    version,
    settings: manifest.settings,
    entries: [...entries.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)),
    history: [
      ...(gallery?.history ?? []),
      {
        at: blessedAt,
        session: manifest.sessionId,
        added: added.length,
        replaced: outgoing.length,
        unchanged,
        superseded,
      },
    ],
  }
  await mkdir(galleryDir, { recursive: true })
  await atomicWriteFile(
    join(galleryDir, REFERENCE_GALLERY_FILE),
    `${JSON.stringify(ReferenceGallerySchema.parse(index), null, 2)}\n`,
  )

  const out = report(true, superseded, outgoing.length)
  if (json) printJson(io, ReferenceBlessSchema, out)
  else {
    io.stdout(
      `Blessed session ${manifest.sessionId} into ${galleryDir}: ${out.added} added, ${out.unchanged} unchanged, ` +
        `${out.replaced} replaced, ${out.kept} other references kept\n` +
        (superseded === null ? '' : `  Replaced references kept in ${join(galleryDir, superseded)}\n`),
    )
  }
  return EXIT_OK
}

// ---- compare --------------------------------------------------------------------------------

type Outcome = ReferenceCompare['differences'][number]['outcome']
const SEVERITY: readonly Outcome[] = ['absent', 'missing', 'incomparable', 'different', 'within_tolerance']

async function compare(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values, positionals } = parseCommand(args, { filter: { type: 'string' } }, REFERENCE_USAGE, {
    min: 1,
    max: 1,
    names: '<session>',
  })
  if (values.help) {
    ctx.io.stdout(REFERENCE_USAGE)
    return EXIT_OK
  }
  const { io, deps } = ctx
  const engine = deps.render
  const json = ctx.json || values.json
  const filter = parseFilterOption(values.filter)
  const { sessionDir, manifest } = await openSessionFolder(ctx, positionals[0] ?? '')
  const version = manifest.request.version
  const galleryDir = await galleryDirOf(ctx, version)
  const gallery = await readGallery(galleryDir)
  if (gallery === null) {
    throw new Error(
      `there are no references for Minecraft ${version} in ${galleryDir}: bless a reviewed session first (mas reference bless <session>)`,
    )
  }
  if (!sameSettings(gallery.settings, manifest.settings)) {
    throw new Error(
      `the references of Minecraft ${version} were rendered with ${settingsText(gallery.settings)}; session ` +
        `${manifest.sessionId} used ${settingsText(manifest.settings)}: the images are not comparable`,
    )
  }
  // References out of the scope of the session (its renders and filter) or of --filter are left out.
  const inSession = compileFilter(manifest.request.filter)
  const keep = compileFilter(filter)
  const references = gallery.entries.filter(
    (entry) =>
      manifest.request.kinds.includes(entry.render) &&
      inSession(entry.id, entry.variant) &&
      keep(entry.id, entry.variant),
  )
  const jobs = new Map(manifest.jobs.map((job) => [jobKeyOf(job), job]))
  const { threshold, maxRatio } = engine.reproducibility
  io.stderr(`Comparing ${references.length} references with session ${manifest.sessionId}...\n`)

  const results = await mapPool(
    references,
    8,
    async (entry): Promise<ReferenceCompare['differences'][number] | null> => {
      const job = jobs.get(entry.key)
      const none = { key: entry.key, file: entry.file, differingPixels: null, ratio: null, maxDelta: null }
      if (job === undefined) return { ...none, outcome: 'absent' }
      if (job.status !== 'rendered' || job.result === null || !(await exists(join(sessionDir, job.file)))) {
        return { ...none, outcome: 'missing' }
      }
      if (job.result.pixelHash === entry.pixelHash) return null
      const [reference, image] = await Promise.all([
        readFile(join(galleryDir, entry.file)).then((bytes) => engine.decodePng(bytes)),
        readFile(join(sessionDir, job.file)).then((bytes) => engine.decodePng(bytes)),
      ])
      const difference = engine.compareImages(reference, image, threshold)
      const outcome: Outcome = !difference.comparable
        ? 'incomparable'
        : difference.ratio <= maxRatio
          ? 'within_tolerance'
          : 'different'
      return {
        key: entry.key,
        file: entry.file,
        outcome,
        differingPixels: difference.differingPixels,
        ratio: difference.ratio,
        maxDelta: difference.maxDelta,
      }
    },
  )
  const differences = results
    .filter((result) => result !== null)
    .sort((a, b) => SEVERITY.indexOf(a.outcome) - SEVERITY.indexOf(b.outcome) || (b.ratio ?? 1) - (a.ratio ?? 1))
  const count = (outcome: Outcome) => differences.filter((difference) => difference.outcome === outcome).length
  const referenced = new Set(gallery.entries.map((entry) => entry.key))
  const unreferenced = renderedJobs(manifest, filter)
    .map(jobKeyOf)
    .filter((key) => !referenced.has(key))
  const counts: ReferenceCompare['counts'] = {
    identical: references.length - differences.length,
    withinTolerance: count('within_tolerance'),
    different: count('different'),
    incomparable: count('incomparable'),
    missing: count('missing'),
    absent: count('absent'),
    unreferenced: unreferenced.length,
  }
  const ok = counts.different + counts.incomparable + counts.missing + counts.absent === 0
  if (json) {
    printJson(io, ReferenceCompareSchema, {
      schema: CLI_OUTPUT_SCHEMA_VERSION,
      version,
      sessionId: manifest.sessionId,
      gallery: galleryDir,
      filter,
      tolerance: { threshold, maxRatio },
      counts,
      differences,
      unreferenced,
      ok,
    })
  } else {
    io.stdout(
      `Compared ${references.length} references of Minecraft ${version} with session ${manifest.sessionId}: ` +
        `${counts.identical} identical, ${counts.withinTolerance} within tolerance, ${counts.different} different, ` +
        `${counts.incomparable} incomparable, ${counts.missing} missing, ${counts.absent} absent; ` +
        `${counts.unreferenced} images without reference\n` +
        `  Tolerance: at most ${(maxRatio * 100).toFixed(1)} % of the pixels off by more than ${threshold}/255\n` +
        listed(
          differences,
          (difference) =>
            `${difference.outcome.toUpperCase().replace('_', ' ')} ${difference.key} ${difference.file}` +
            (difference.ratio === null
              ? ''
              : `: ${difference.differingPixels} pixels (${(difference.ratio * 100).toFixed(3)} %), max delta ${difference.maxDelta}`),
        ),
    )
  }
  return ok ? EXIT_OK : EXIT_FAILURE
}

export async function referenceCommand(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const [sub, ...rest] = args
  if (sub === '--help' || sub === '-h') {
    ctx.io.stdout(REFERENCE_USAGE)
    return EXIT_OK
  }
  if (sub === 'bless') return bless(ctx, rest)
  if (sub === 'compare') return compare(ctx, rest)
  throw new UsageError(sub === undefined ? 'missing sub-command' : `unknown sub-command "${sub}"`, REFERENCE_USAGE)
}
