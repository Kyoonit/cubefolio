// `mas render run` renders the items, blocks and entities of a version with the real game into a session
// folder (session.json, images/); `mas render check` replays the quality checks on its images and
// compares the witnesses with their visual expectations (tests/visual/expectations/<version>.json).
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import {
  CAMERA_PRESETS,
  CLI_OUTPUT_SCHEMA_VERSION,
  DEFAULT_RENDER_SETTINGS,
  ENTITY_SCALE_MODES,
  GLINT_MODES,
  MAX_CANVAS_SIZE,
  MAX_OUTSTANDING_JOBS,
  MIN_CANVAS_SIZE,
  RenderCheckSchema,
  RenderRequestSchema,
  RenderRunSchema,
  TROPICAL_FISH_MODES,
  type QualityCheck,
  type RenderCheck,
  type RenderRequest,
  type RenderSettings,
  type RenderType,
  type SessionManifest,
} from '@mas/contracts'
import {
  findIdenticalVariants,
  isNoVisual,
  qualityInputFor,
  type ExpectationReport,
  type RenderProgress,
  type RenderRunResult,
  type RgbaImage,
} from '@mas/core'
import { openGameSession, prepareGame, Interrupts } from './game.ts'
import { ACCEPT_LICENSE_OPTION } from './license.ts'
import {
  compileFilter,
  failureGroups,
  jobKeyOf,
  openSessionFolder,
  readManifest,
  sessionDirOf,
  targetKey,
} from './sessionFiles.ts'
import {
  describeError,
  EXIT_FAILURE,
  EXIT_OK,
  fields,
  formatDuration,
  mapPool,
  parseCommand,
  printJson,
  sessionIdAt,
  UsageError,
  type CliIo,
  type CommandContext,
} from './shared.ts'

export const RENDER_USAGE = `Usage: mas render <run|check> [options]

  mas render run --version <version> [--kinds inventory,blockstate,entity] [--filter <patterns>]
                 [--size 512] [--supersample 4] [--glint off|frozen] [--${ACCEPT_LICENSE_OPTION}] [--json]
                 [--cameras default,front,side,back] [--entity-scale fit|shared]
                 [--include-babies] [--tropical-fish named|all|none] [--villager-levels]
  mas render run --resume <session> [--json]
      Launches the game with its capture agent, lists its items (icons, "inventory"), blocks
      (block views, "blockstate") and, when asked, entities (portraits, "entity"; default kinds:
      inventory,blockstate), renders each one with ${MAX_OUTSTANDING_JOBS} jobs in flight at most, checks every file
      and keeps the session in <data>/sessions/<session>/ (session.json, images/, rejected/).
      A crash restarts the game; an element that crashes it three times is quarantined. --filter
      keeps the elements one comma-separated pattern matches (* any run, ? one character), compared
      with the identifier (minecraft:oak_door), its path (oak_door) and, for a pattern holding __,
      <path>__<variant> (potion__swiftness). --resume continues an interrupted session: the images
      already rendered and verified are kept. Ctrl+C stops the game; the session can be resumed.
      Entity portraits only (--kinds must hold entity): --cameras renders each entity once per
      camera (default: default; another camera adds @<camera> to the key and the file name);
      --entity-scale shared measures every entity first, then renders all of them at the scale of
      the largest (default: fit, each portrait fills the image); --include-babies, --tropical-fish
      (default: named) and --villager-levels choose the optional variants. Elements without visual
      (empty_render) are listed apart, outside the success rate; entity variants that give the
      same image at the same scale are listed (a sign of a wrong variant catalog, not an error).
      Exit code 1 when two elements would share a file name (nothing is rendered), when the
      session fails, or when a job failed or was quarantined (elements without visual excepted).

  mas render check <session> [--expectations <file>|none] [--json]
      Runs the quality checks again on every rendered image of the session, then measures the
      witnesses against tests/visual/expectations/<version>.json (from the current folder) when it
      exists, or against the file given; "none" skips them. The expectations hold for one size and
      supersample: a session rendered with others is an error. Exit code 1 when an image fails a
      check or a witness misses its expectations.

<session> is a session identifier (a folder of <data>/sessions) or the path of a session folder.
`

/** Renders the command knows how to make. */
const AVAILABLE_RENDERS: readonly RenderType[] = ['inventory', 'blockstate', 'entity']
type GlintMode = RenderSettings['glint']
type EntitySettings = RenderSettings['entity']
const SUPERSAMPLES = ['1', '2', '4'] as const

function parseKinds(text: string): RenderType[] {
  const kinds = [
    ...new Set(
      text
        .split(',')
        .map((kind) => kind.trim())
        .filter((kind) => kind !== ''),
    ),
  ]
  if (kinds.length === 0) throw new UsageError('--kinds names no render', RENDER_USAGE)
  for (const kind of kinds) {
    if (!(AVAILABLE_RENDERS as readonly string[]).includes(kind)) {
      throw new UsageError(`--kinds: unknown render "${kind}" (${AVAILABLE_RENDERS.join(', ')})`, RENDER_USAGE)
    }
  }
  return kinds as RenderType[]
}

function parseSize(text: string): number {
  const size = /^\d+$/.test(text) ? Number(text) : Number.NaN
  if (!(size >= MIN_CANVAS_SIZE && size <= MAX_CANVAS_SIZE)) {
    throw new UsageError(
      `--size must be a whole number of pixels from ${MIN_CANVAS_SIZE} to ${MAX_CANVAS_SIZE}`,
      RENDER_USAGE,
    )
  }
  return size
}

function parseSupersample(text: string): 1 | 2 | 4 {
  if (!(SUPERSAMPLES as readonly string[]).includes(text))
    throw new UsageError('--supersample must be 1, 2 or 4', RENDER_USAGE)
  return Number(text) as 1 | 2 | 4
}

function parseGlint(text: string): GlintMode {
  if (!(GLINT_MODES as readonly string[]).includes(text))
    throw new UsageError('--glint must be off or frozen', RENDER_USAGE)
  return text as GlintMode
}

function parseFilter(text: string | undefined): string | null {
  if (text === undefined) return null
  try {
    compileFilter(text)
  } catch (error) {
    throw new UsageError(`--filter: ${error instanceof Error ? error.message : String(error)}`, RENDER_USAGE)
  }
  return text.trim()
}

/** Cameras in the order of CAMERA_PRESETS (the order of the plan), each once. */
function parseCameras(text: string): EntitySettings['cameras'] {
  const names = text
    .split(',')
    .map((camera) => camera.trim())
    .filter((camera) => camera !== '')
  if (names.length === 0) throw new UsageError('--cameras names no camera', RENDER_USAGE)
  for (const name of names) {
    if (!(CAMERA_PRESETS as readonly string[]).includes(name)) {
      throw new UsageError(`--cameras: unknown camera "${name}" (${CAMERA_PRESETS.join(', ')})`, RENDER_USAGE)
    }
  }
  return CAMERA_PRESETS.filter((camera) => names.includes(camera))
}

function parseChoice<T extends string>(option: string, text: string, choices: readonly T[]): T {
  if (!(choices as readonly string[]).includes(text)) {
    throw new UsageError(`--${option} must be ${choices.slice(0, -1).join(', ')} or ${choices.at(-1)}`, RENDER_USAGE)
  }
  return text as T
}

interface RunValues {
  readonly version?: string | undefined
  readonly kinds?: string | undefined
  readonly filter?: string | undefined
  readonly size?: string | undefined
  readonly supersample?: string | undefined
  readonly glint?: string | undefined
  readonly cameras?: string | undefined
  readonly 'entity-scale'?: string | undefined
  readonly 'include-babies'?: boolean | undefined
  readonly 'tropical-fish'?: string | undefined
  readonly 'villager-levels'?: boolean | undefined
}

/** The options of entity portraits, refused when the kinds do not hold entity. */
const ENTITY_OPTIONS = ['cameras', 'entity-scale', 'include-babies', 'tropical-fish', 'villager-levels'] as const

function entitySettingsFromOptions(values: RunValues, kinds: readonly RenderType[]): EntitySettings {
  const given = ENTITY_OPTIONS.filter((option) => values[option] !== undefined)
  if (given.length > 0 && !kinds.includes('entity')) {
    throw new UsageError(
      `${given.map((option) => `--${option}`).join(', ')} only apply to entity portraits: add entity to --kinds`,
      RENDER_USAGE,
    )
  }
  const defaults = DEFAULT_RENDER_SETTINGS.entity
  const tropicalFish = values['tropical-fish']
  return {
    cameras: values.cameras === undefined ? defaults.cameras : parseCameras(values.cameras),
    scale:
      values['entity-scale'] === undefined
        ? defaults.scale
        : parseChoice('entity-scale', values['entity-scale'], ENTITY_SCALE_MODES),
    variants: {
      includeBabies: values['include-babies'] ?? defaults.variants.includeBabies,
      tropicalFish:
        tropicalFish === undefined
          ? defaults.variants.tropicalFish
          : parseChoice('tropical-fish', tropicalFish, TROPICAL_FISH_MODES),
      villagerLevels: values['villager-levels'] ?? defaults.variants.villagerLevels,
    },
  }
}

/** The request of a new session, from the options and the defaults (RenderSettings). */
function requestFromOptions(values: RunValues): RenderRequest {
  const version = values.version?.trim()
  if (version === undefined || version === '') throw new UsageError('--version <version> is required', RENDER_USAGE)
  const kinds = parseKinds(values.kinds ?? 'inventory,blockstate')
  return RenderRequestSchema.parse({
    version,
    kinds,
    filter: parseFilter(values.filter),
    settings: {
      ...DEFAULT_RENDER_SETTINGS,
      size: values.size === undefined ? DEFAULT_RENDER_SETTINGS.size : parseSize(values.size),
      supersample:
        values.supersample === undefined ? DEFAULT_RENDER_SETTINGS.supersample : parseSupersample(values.supersample),
      glint: values.glint === undefined ? DEFAULT_RENDER_SETTINGS.glint : parseGlint(values.glint),
      entity: entitySettingsFromOptions(values, kinds),
    },
  })
}

/** The entity options given on the command line that differ from the session's settings. */
function entityConflicts(values: RunValues, given: EntitySettings, session: EntitySettings): string[] {
  const conflicts: string[] = []
  const differ = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b)
  if (values.cameras !== undefined && differ(given.cameras, session.cameras)) {
    conflicts.push(`--cameras ${given.cameras.join(',')} (the session uses ${session.cameras.join(',')})`)
  }
  if (values['entity-scale'] !== undefined && given.scale !== session.scale) {
    conflicts.push(`--entity-scale ${given.scale} (the session uses ${session.scale})`)
  }
  if (values['tropical-fish'] !== undefined && given.variants.tropicalFish !== session.variants.tropicalFish) {
    conflicts.push(`--tropical-fish ${given.variants.tropicalFish} (the session uses ${session.variants.tropicalFish})`)
  }
  for (const [option, setting] of [
    ['include-babies', 'includeBabies'],
    ['villager-levels', 'villagerLevels'],
  ] as const) {
    if (values[option] !== undefined && given.variants[setting] !== session.variants[setting]) {
      conflicts.push(`--${option} (the session renders without it)`)
    }
  }
  return conflicts
}

/** --resume continues the request of the session: an option that says otherwise is refused. */
function checkResumeOptions(values: RunValues, request: RenderRequest, sessionId: string): void {
  const given = requestFromOptions({
    ...values,
    version: values.version ?? request.version,
    kinds: values.kinds ?? request.kinds.join(','),
  })
  const conflicts: string[] = []
  if (given.version !== request.version)
    conflicts.push(`--version ${given.version} (the session renders ${request.version})`)
  if (values.kinds !== undefined && given.kinds.join(',') !== request.kinds.join(',')) {
    conflicts.push(`--kinds ${given.kinds.join(',')} (the session renders ${request.kinds.join(',')})`)
  }
  if (values.filter !== undefined && given.filter !== request.filter) {
    conflicts.push(`--filter ${given.filter} (the session uses ${request.filter ?? 'no filter'})`)
  }
  for (const setting of ['size', 'supersample', 'glint'] as const) {
    if (values[setting] !== undefined && given.settings[setting] !== request.settings[setting]) {
      conflicts.push(`--${setting} ${given.settings[setting]} (the session uses ${request.settings[setting]})`)
    }
  }
  conflicts.push(...entityConflicts(values, given.settings.entity, request.settings.entity))
  if (conflicts.length > 0) {
    throw new UsageError(
      `--resume ${sessionId} continues the request of that session; drop ${conflicts.join(', ')}`,
      RENDER_USAGE,
    )
  }
}

function progressLine(progress: RenderProgress): string {
  const rate = progress.ratePerSecond === null ? '' : `, ${progress.ratePerSecond.toFixed(1)}/s`
  const memory = progress.agentMemoryMb === null ? '' : `, agent ${progress.agentMemoryMb} MB`
  const current = progress.current === null ? '' : `, waiting for ${progress.current}`
  return (
    `  ${progress.phase} (game launch ${progress.attempt}): ${progress.done}/${progress.total} answered, ` +
    `${progress.rendered} rendered, ${progress.failed} failed (${progress.noVisual} without visual), ` +
    `${progress.quarantined} quarantined${rate}${memory}${current}\n`
  )
}

/** Render progress on stderr: on each new phase, at the end, and at most once a second. */
function renderProgressPrinter(io: CliIo, now: () => Date, intervalMs = 1000): (progress: RenderProgress) => void {
  let phase = ''
  let attempt = 0
  let lastAt = 0
  let lastDone = -1
  return (progress) => {
    const at = now().getTime()
    if (progress.phase === phase && progress.attempt === attempt) {
      if (progress.done === lastDone) return
      if (progress.done < progress.total && at - lastAt < intervalMs) return
    }
    phase = progress.phase
    attempt = progress.attempt
    lastAt = at
    lastDone = progress.done
    io.stderr(progressLine(progress))
  }
}

/** True when every job rendered, or failed only for lack of visual (empty_render). */
function allRendered(manifest: SessionManifest): boolean {
  const { stats } = manifest
  return (
    manifest.status === 'completed' && stats.pending === 0 && stats.quarantined === 0 && stats.failed === stats.noVisual
  )
}

/** The keys of the elements without visual (agent empty_render), in session order. */
function noVisualKeys(manifest: SessionManifest): string[] {
  return manifest.jobs.filter(isNoVisual).map(jobKeyOf)
}

/** rendered / (total − noVisual): the elements without visual are outside the rate; null when none is left. */
function successRate(stats: SessionManifest['stats']): number | null {
  const counted = stats.total - stats.noVisual
  return counted <= 0 ? null : stats.rendered / counted
}

function entityLines(manifest: SessionManifest): (readonly [string, string])[] {
  if (!manifest.request.kinds.includes('entity')) return []
  const { cameras, scale, variants } = manifest.settings.entity
  const lines: (readonly [string, string])[] = [
    [
      'Entities',
      `cameras ${cameras.join(',')}, scale ${scale}, babies ${variants.includeBabies ? 'yes' : 'no'}, ` +
        `tropical fish ${variants.tropicalFish}, villager levels ${variants.villagerLevels ? 'yes' : 'no'}`,
    ],
  ]
  if (scale === 'shared') {
    const shared = manifest.sharedScale
    lines.push([
      'Shared scale',
      shared === null
        ? 'none (no entity measured; the portraits were fitted)'
        : `${shared.pixelsPerBlock.toFixed(2)} px per block, ${shared.measured} entities measured, largest ${shared.largest}`,
    ])
  }
  for (const group of findIdenticalVariants(manifest.jobs)) {
    lines.push(['Identical variants', `${group.keys.join(', ')} (same image, ${group.pixelsPerBlock} px per block)`])
  }
  return lines
}

function printRunSummary(ctx: CommandContext, result: RenderRunResult, prepareMs: number): void {
  const { manifest } = result
  const { stats, settings } = manifest
  const failures = failureGroups(manifest.jobs).filter(
    (group) => !(group.source === 'agent' && group.code === 'empty_render'),
  )
  const quarantined = manifest.jobs.filter((job) => job.status === 'quarantined').map(jobKeyOf)
  const noVisual = noVisualKeys(manifest)
  const rate = successRate(stats)
  ctx.io.stdout(
    `Session ${manifest.sessionId} ${manifest.status}: Minecraft ${manifest.request.version}, ` +
      `${manifest.request.kinds.join(' and ')}, ${manifest.attempts.length} game launch${manifest.attempts.length === 1 ? '' : 'es'}\n` +
      fields([
        ['Rendered', `${stats.rendered} of ${stats.total}`],
        ['Success rate', rate === null ? 'none (every element is without visual)' : `${(rate * 100).toFixed(1)} %`],
        [
          'Without visual',
          `${stats.noVisual} (empty_render, outside the success rate)${noVisual.length === 0 ? '' : `: ${noVisual.join(', ')}`}`,
        ],
        [
          'Failed',
          `${stats.failed - stats.noVisual}${failures.length === 0 ? '' : `: ${failures.map((group) => `${group.source} ${group.code} ${group.count}`).join(', ')}`}`,
        ],
        ['Quarantined', `${stats.quarantined}${quarantined.length === 0 ? '' : `: ${quarantined.join(', ')}`}`],
        ['Not rendered', String(stats.pending)],
        [
          'Settings',
          `${settings.size} px, supersample ${settings.supersample}, glint ${settings.glint}, alpha ${settings.alpha}`,
        ],
        ...manifest.adjustments.map(
          (adjustment) =>
            [
              'Adjusted',
              `${adjustment.setting} ${adjustment.requested} -> ${adjustment.used}: ${adjustment.reason}`,
            ] as const,
        ),
        ...entityLines(manifest),
        [
          'Durations',
          `prepare ${formatDuration(prepareMs)}, enumeration ${manifest.durations.enumerationMs === null ? 'none' : formatDuration(manifest.durations.enumerationMs)}, ` +
            `render ${formatDuration(manifest.durations.renderMs)}, total ${formatDuration(manifest.durations.totalMs)}`,
        ],
        ['Manifest', result.manifestPath],
      ]) +
      `Next: mas render check ${manifest.sessionId}, mas contact-sheet ${manifest.sessionId}\n`,
  )
}

function printCollisions(ctx: CommandContext, result: RenderRunResult): void {
  ctx.io.stderr(
    `mas render run: ${result.collisions.length} file name${result.collisions.length === 1 ? ' is' : 's are'} shared by several elements; nothing was rendered (docs/ASSET_FORMAT.md, A.2):\n` +
      result.collisions.map((collision) => `  ${collision.file}: ${collision.keys.join(', ')}\n`).join(''),
  )
}

async function renderRun(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values } = parseCommand(
    args,
    {
      version: { type: 'string' },
      kinds: { type: 'string' },
      filter: { type: 'string' },
      size: { type: 'string' },
      supersample: { type: 'string' },
      glint: { type: 'string' },
      cameras: { type: 'string' },
      'entity-scale': { type: 'string' },
      'include-babies': { type: 'boolean' },
      'tropical-fish': { type: 'string' },
      'villager-levels': { type: 'boolean' },
      resume: { type: 'string' },
      [ACCEPT_LICENSE_OPTION]: { type: 'boolean', default: false },
    },
    RENDER_USAGE,
  )
  if (values.help) {
    ctx.io.stdout(RENDER_USAGE)
    return EXIT_OK
  }
  const { io, deps } = ctx
  const json = ctx.json || values.json

  // The request: from the options, or from the session to resume (checked before any download).
  let request: RenderRequest
  let sessionId: string
  let sessionDir: string
  const resume = values.resume !== undefined
  if (values.resume !== undefined) {
    if (values.resume.trim() === '') throw new UsageError('--resume needs a session', RENDER_USAGE)
    sessionDir = await sessionDirOf(ctx, values.resume)
    const manifest = await readManifest(sessionDir)
    checkResumeOptions(values, manifest.request, manifest.sessionId)
    request = manifest.request
    sessionId = manifest.sessionId
  } else {
    request = requestFromOptions(values)
    sessionId = sessionIdAt('render', deps.now(), randomBytes(2).toString('hex'))
    sessionDir = ''
  }

  const interrupts = new Interrupts(ctx, 'stopping the render session')
  try {
    let game
    try {
      game = await prepareGame(
        ctx,
        'render run',
        request.version,
        values[ACCEPT_LICENSE_OPTION] === true,
        interrupts.controller.signal,
      )
    } catch (error) {
      if (interrupts.exitCode !== null) {
        io.stderr(`mas render run: interrupted while preparing (${describeError(error)}).\n`)
        return interrupts.exitCode
      }
      throw error
    }
    if (game === null) return EXIT_FAILURE
    if (interrupts.exitCode !== null) return interrupts.exitCode
    if (!resume) sessionDir = game.services.sessionDir(sessionId)
    io.stderr(`${resume ? 'Resuming' : 'Session'} ${sessionId}: ${sessionDir}\n`)

    const startedAt = performance.now()
    let result: RenderRunResult
    try {
      result = await deps.render.runRender(
        {
          openSession: (attempt) =>
            openGameSession(ctx, game, {
              sessionDir,
              sessionId,
              events: {
                onState: (state) =>
                  io.stderr(`  [${formatDuration(performance.now() - startedAt)}] game launch ${attempt}: ${state}\n`),
                onLog: (log) => {
                  if (log.level === 'warn' || log.level === 'error') io.stderr(`  agent ${log.level}: ${log.message}\n`)
                },
              },
            }),
          now: () => deps.now(),
          logger: game.logger,
        },
        {
          sessionDir,
          sessionId,
          request,
          resume,
          signal: interrupts.controller.signal,
          onProgress: renderProgressPrinter(io, () => deps.now()),
        },
      )
    } catch (error) {
      if (interrupts.exitCode !== null) {
        io.stderr(
          `mas render run: interrupted (${describeError(error)}); resume with: mas render run --resume ${sessionId}\n`,
        )
        return interrupts.exitCode
      }
      throw error
    }
    if (interrupts.exitCode !== null) {
      io.stderr(
        `mas render run: interrupted; session ${result.manifest.status}, ${result.manifest.stats.rendered} of ` +
          `${result.manifest.stats.total} rendered. Resume with: mas render run --resume ${sessionId}\n`,
      )
      return interrupts.exitCode
    }

    const { manifest } = result
    if (json) {
      printJson(io, RenderRunSchema, {
        schema: CLI_OUTPUT_SCHEMA_VERSION,
        version: manifest.request.version,
        sessionId,
        sessionDir,
        manifest: result.manifestPath,
        resumed: resume,
        status: manifest.status,
        request: manifest.request,
        settings: manifest.settings,
        adjustments: manifest.adjustments,
        stats: manifest.stats,
        failures: failureGroups(manifest.jobs),
        quarantined: manifest.jobs.filter((job) => job.status === 'quarantined').map(jobKeyOf),
        noVisual: noVisualKeys(manifest),
        successRate: successRate(manifest.stats),
        identicalVariants: findIdenticalVariants(manifest.jobs).map((group) => ({ ...group, keys: [...group.keys] })),
        sharedScale: manifest.sharedScale,
        collisions: result.collisions.map((collision) => ({ file: collision.file, keys: [...collision.keys] })),
        attempts: manifest.attempts.length,
        failure: result.failure,
        durations: {
          prepareMs: Math.round(game.prepareMs),
          enumerationMs: manifest.durations.enumerationMs,
          renderMs: manifest.durations.renderMs,
          totalMs: manifest.durations.totalMs,
        },
      })
    } else if (result.collisions.length === 0) {
      printRunSummary(ctx, result, game.prepareMs)
    }
    if (result.collisions.length > 0) {
      printCollisions(ctx, result)
      return EXIT_FAILURE
    }
    if (result.failure !== null) {
      io.stderr(
        `mas render run: the session failed (${result.failure.code}): ${result.failure.message}
` +
          `  session log: ${join(sessionDir, 'session.log')}
  game log: ${join(sessionDir, 'game.log')}
` +
          `  resume with: mas render run --resume ${sessionId}
`,
      )
      return EXIT_FAILURE
    }
    if (!allRendered(manifest)) {
      const { stats } = manifest
      io.stderr(
        `mas render run: session ${manifest.status}; ${stats.failed - stats.noVisual} failed, ${stats.quarantined} quarantined, ` +
          `${stats.pending} not rendered (details in ${result.manifestPath})\n`,
      )
      return EXIT_FAILURE
    }
    return EXIT_OK
  } finally {
    interrupts.dispose()
  }
}

// ---- render check ---------------------------------------------------------------------------

/** Images checked at the same time. */
const CHECK_CONCURRENCY = 8

interface ExpectationsChoice {
  readonly file: string | null
  /** Why no expectations are evaluated. */
  readonly note: string | null
}

function expectationsFile(ctx: CommandContext, option: string | undefined, version: string): ExpectationsChoice {
  const cwd = ctx.deps.pathContext().cwd
  if (option === 'none') return { file: null, note: 'skipped (--expectations none)' }
  if (option !== undefined) return { file: resolve(cwd, option), note: null }
  const fallback = join(cwd, 'tests', 'visual', 'expectations', `${version}.json`)
  if (existsSync(fallback)) return { file: fallback, note: null }
  return { file: null, note: `no expectations file for ${version} (looked for ${fallback})` }
}

async function evaluateWitnesses(
  ctx: CommandContext,
  file: string,
  sessionDir: string,
  manifest: SessionManifest,
): Promise<ExpectationReport & { readonly notInSession: readonly string[] }> {
  const { render: engine } = ctx.deps
  const expectations = await engine.loadExpectations(file)
  if (expectations.version !== manifest.request.version) {
    throw new Error(
      `the expectations ${file} are for Minecraft ${expectations.version}; session ${manifest.sessionId} renders ${manifest.request.version}`,
    )
  }
  const { size, supersample } = manifest.settings
  if (expectations.settings.size !== size || expectations.settings.supersample !== supersample) {
    throw new Error(
      `the expectations ${file} hold for ${expectations.settings.size} px, supersample ${expectations.settings.supersample}; ` +
        `session ${manifest.sessionId} was rendered at ${size} px, supersample ${supersample} (pass --expectations none to skip them)`,
    )
  }
  // A witness of a render the session does not hold, or of an entity camera it does not use, is
  // not in this session: listed apart, never counted missing. Entity witnesses hold for fitted
  // portraits only (scale `fit`): a shared-scale session does not hold them either (D-55). A witness
  // of a requested render and camera without image (filter, failure) stays missing.
  const { kinds } = manifest.request
  const { cameras, scale } = manifest.settings.entity
  const inSession = (witness: (typeof expectations.witnesses)[number]) =>
    kinds.includes(witness.render) &&
    (witness.render !== 'entity' || (scale === 'fit' && cameras.includes(witness.camera)))
  const notInSession = expectations.witnesses.filter((witness) => !inSession(witness)).map((w) => w.witness)
  const jobs = new Map(manifest.jobs.map((job) => [jobKeyOf(job), job]))
  const images = new Map<string, RgbaImage>()
  for (const witness of expectations.witnesses.filter(inSession)) {
    const key = targetKey(witness.render, witness.id, witness.variant, witness.camera)
    const job = jobs.get(key)
    if (job === undefined || job.status !== 'rendered' || images.has(key)) continue
    try {
      images.set(key, engine.decodePng(await readFile(join(sessionDir, job.file))))
    } catch {
      // Left out: the evaluation reports the witness without image; the quality checks say why.
    }
  }
  return { ...engine.evaluateExpectations(expectations, images, new Set(notInSession)), notInSession }
}

async function renderCheck(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values, positionals } = parseCommand(args, { expectations: { type: 'string' } }, RENDER_USAGE, {
    min: 1,
    max: 1,
    names: '<session>',
  })
  if (values.help) {
    ctx.io.stdout(RENDER_USAGE)
    return EXIT_OK
  }
  const { io, deps } = ctx
  const json = ctx.json || values.json
  const { sessionDir, manifest } = await openSessionFolder(ctx, positionals[0] ?? '')
  const version = manifest.request.version
  const choice = expectationsFile(ctx, values.expectations, version)

  const rendered = manifest.jobs.filter((job) => job.status === 'rendered')
  io.stderr(`Checking ${rendered.length} images of session ${manifest.sessionId}...\n`)
  const results = await mapPool(rendered, CHECK_CONCURRENCY, (job) =>
    deps.render.checkRenderedFile(
      join(sessionDir, job.file),
      qualityInputFor(
        job.render,
        manifest.settings,
        job.result === null
          ? null
          : { width: job.result.width, height: job.result.height, pixelHash: job.result.pixelHash },
      ),
    ),
  )
  const failures: RenderCheck['failures'] = []
  rendered.forEach((job, index) => {
    const result = results[index]
    if (result === undefined || result.failed.length === 0) return
    failures.push({
      key: jobKeyOf(job),
      file: job.file,
      checks: [...result.failed] as [QualityCheck, ...QualityCheck[]],
      messages: [...result.messages],
    })
  })

  const report = choice.file === null ? null : await evaluateWitnesses(ctx, choice.file, sessionDir, manifest)
  const ok = failures.length === 0 && (report === null || report.failed === 0)

  if (json) {
    printJson(io, RenderCheckSchema, {
      schema: CLI_OUTPUT_SCHEMA_VERSION,
      version,
      sessionId: manifest.sessionId,
      sessionDir,
      settings: { size: manifest.settings.size, supersample: manifest.settings.supersample },
      images: {
        checked: rendered.length,
        passed: rendered.length - failures.length,
        failed: failures.length,
        notRendered: manifest.jobs.length - rendered.length,
      },
      failures,
      expectations:
        report === null || choice.file === null
          ? null
          : {
              file: choice.file,
              passed: report.passed,
              failed: report.failed,
              results: report.results.map((result) => ({ ...result, failures: [...result.failures] })),
              notInSession: [...report.notInSession],
            },
      expectationsNote: choice.note,
      ok,
    })
  } else {
    io.stdout(
      `Checked ${rendered.length} images of session ${manifest.sessionId} (Minecraft ${version}, ${manifest.settings.size} px, ` +
        `supersample ${manifest.settings.supersample}): ${rendered.length - failures.length} passed, ${failures.length} failed` +
        `${manifest.jobs.length > rendered.length ? `; ${manifest.jobs.length - rendered.length} jobs have no image to check` : ''}\n` +
        failures
          .map(
            (failure) =>
              `  FAILED ${failure.key} ${failure.file}: ${failure.checks.join(', ')}${failure.messages.length === 0 ? '' : ` (${failure.messages.join(' ')})`}\n`,
          )
          .join(''),
    )
    if (report === null || choice.file === null) io.stdout(`Expectations: ${choice.note ?? 'none'}\n`)
    else {
      io.stdout(
        `Expectations ${choice.file}: ${report.results.length} witnesses, ${report.passed} passed, ${report.failed} failed\n` +
          (report.notInSession.length === 0
            ? ''
            : `  Not in this session: ${report.notInSession.length} witness${report.notInSession.length === 1 ? '' : 'es'} ` +
              `(render, camera or entity scale the session does not hold): ${report.notInSession.join(', ')}\n`) +
          report.results
            .filter((result) => !result.passed)
            .map((result) => `  FAILED ${result.witness} (${result.target}): ${result.failures.join('; ')}\n`)
            .join(''),
      )
    }
  }
  return ok ? EXIT_OK : EXIT_FAILURE
}

export async function renderCommand(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const [sub, ...rest] = args
  if (sub === '--help' || sub === '-h') {
    ctx.io.stdout(RENDER_USAGE)
    return EXIT_OK
  }
  if (sub === 'run') return renderRun(ctx, rest)
  if (sub === 'check') return renderCheck(ctx, rest)
  throw new UsageError(sub === undefined ? 'missing sub-command' : `unknown sub-command "${sub}"`, RENDER_USAGE)
}
