// A complete render session (wave 03, section 6.5): launch → ready → enumeration → filter → jobs
// (at most MAX_OUTSTANDING_JOBS without an answer) → engine checks → session.json. Crashes restart
// the game and put an element that crashed it QUARANTINE_CRASHES times in quarantine; an
// interrupted session resumes without redoing verified work (D9). Wave 04: entity portraits with
// their cameras, and in shared-scale mode a measure phase before them (D-46). Rules:
// session/README.md.
import { access, mkdir, rename } from 'node:fs/promises'
import { dirname } from 'node:path'
import {
  MAX_OUTSTANDING_JOBS,
  QUALITY_CHECKS,
  QUARANTINE_CRASHES,
  REJECTED_DIR,
  RenderRequestSchema,
  SESSION_MANIFEST_SCHEMA,
  type InventoryEntry,
  type JobRecord,
  type NameCollision,
  type QualityCheck,
  type RenderRequest,
  type RenderSettings,
  type RenderType,
  type SessionManifest,
} from '@mas/contracts'
import { SESSION_LOCK } from '../minecraft/cache.ts'
import type { CrashEvidence } from '../minecraft/types.ts'
import { acquireLock } from '../platform/lock.ts'
import type { Logger } from '../platform/logger.ts'
import { safeJoin } from '../platform/safePath.ts'
import {
  checkRenderedFile,
  qualityInputFor,
  qualityInputForJob,
  type QualityInput,
  type QualityResult,
} from './qualityChecks.ts'
import {
  CanvasTooLargeError,
  enumerationFor,
  fitSettings,
  inSharedScale,
  jobKey,
  measureBodyFor,
  planRender,
  renderBodyFor,
  sharedScaleOf,
  type PlannedJob,
} from './renderPlan.ts'
import {
  createManifestWriter,
  manifestStats,
  readSessionManifest,
  sessionManifestPath,
  SessionManifestError,
} from './sessionStore.ts'
import { ABORT_DRAIN_MS } from './timeouts.ts'
import {
  SessionError,
  type ManagedRenderSession,
  type RenderOutcome,
  type RenderedBody,
  type SessionReady,
} from './types.ts'

/** Game launches of one run at most, crashes included. */
export const DEFAULT_MAX_ATTEMPTS = 6
/** Images checked at the same time when a resumed session verifies its rendered jobs. */
const VERIFY_CONCURRENCY = 8
/** Window of RenderProgress.ratePerSecond. */
const RATE_WINDOW_MS = 10_000

export type RenderFileChecker = (path: string, input: QualityInput) => Promise<QualityResult>

/**
 * Why a job of this render type cannot be asked for, or null: the agent does not announce it, or the
 * version's coverage (D-158) leaves it out.
 */
export function renderRefusal(
  render: RenderType,
  capabilities: SessionReady['hello']['capabilities'],
  coverage: readonly RenderType[] | undefined,
): string | null {
  if (!capabilities[render]) return `the capture agent does not announce the ${render} capability`
  if (coverage !== undefined && !coverage.includes(render)) {
    return `the ${render} render is not proven for this version yet: its capture agent covers ${coverage.join(', ')} (D-158)`
  }
  return null
}

export interface RenderRunDeps {
  /** A new game session writing into the session folder, not started; called again after a crash. */
  readonly openSession: (attempt: number) => ManagedRenderSession
  readonly now?: () => Date
  readonly logger?: Logger
  /** The engine's checks of a received file. Default: checkRenderedFile (session/qualityChecks.ts). */
  readonly checkFile?: RenderFileChecker
  /** Throttle of the periodic session.json writes. Default: MANIFEST_WRITE_INTERVAL_MS (2 s). */
  readonly manifestIntervalMs?: number
  /** After an interruption, wait this long for the jobs already sent. Default: ABORT_DRAIN_MS. */
  readonly abortDrainMs?: number
}

export interface RenderRunOptions {
  readonly sessionDir: string
  readonly sessionId: string
  readonly request: RenderRequest
  /** Continue the session.json found in sessionDir (D9). */
  readonly resume: boolean
  /** Game launches at most, crashes included. Default 6. */
  readonly maxAttempts?: number
  readonly signal?: AbortSignal
  readonly onProgress?: (progress: RenderProgress) => void
}

/** `measuring`: the measure renders of the shared entity scale, before the portraits (D-46). */
export type RenderPhase = 'launching' | 'enumerating' | 'measuring' | 'rendering' | 'restarting' | 'finishing'

export interface RenderProgress {
  readonly phase: RenderPhase
  readonly attempt: number
  readonly total: number
  readonly done: number
  readonly rendered: number
  readonly failed: number
  readonly noVisual: number
  readonly quarantined: number
  /** `<render>:<id>#<variant>` of the oldest job without an answer. */
  readonly current: string | null
  /** Jobs answered per second over the last 10 s, or null. */
  readonly ratePerSecond: number | null
  readonly agentMemoryMb: number | null
}

/** Why a run ended without completing; also the error of its last attempt in session.json. */
export interface RenderRunFailure {
  readonly code: string
  readonly message: string
  /** `target_not_found`: every target of the request that is no job of the plan (the message names a few). */
  readonly keys?: readonly string[]
  /**
   * `game_crashed` before the game was ready: the kind of the crash evidence (wave U6B, D-227; a
   * `fabric-loader` refusal is not cured by a new run). Not written to session.json.
   */
  readonly crash?: CrashEvidence['kind']
}

export interface RenderRunResult {
  readonly manifest: SessionManifest
  readonly manifestPath: string
  /** Non-empty: the run failed before rendering (ASSET_FORMAT A.2), no image written. */
  readonly collisions: readonly NameCollision[]
  /** Null when the run completed or was interrupted; otherwise why it failed (status `failed`). */
  readonly failure: RenderRunFailure | null
}

/** Failures of the plan itself: nothing was rendered, and no job was written to session.json. */
const PLAN_FAILURE_CODES: ReadonlySet<string> = new Set(['name_collision', 'target_not_found'])

export const RENDER_RUN_ERROR_CODES = ['invalid_request', 'manifest_unreadable', 'resume_mismatch'] as const
export type RenderRunErrorCode = (typeof RENDER_RUN_ERROR_CODES)[number]

/** A run that cannot start: nothing was launched and session.json was left as it was. */
export class RenderRunError extends Error {
  readonly code: RenderRunErrorCode

  constructor(code: RenderRunErrorCode, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'RenderRunError'
    this.code = code
  }
}

type Attempt = SessionManifest['attempts'][number]
type AttemptOutcome = Attempt['outcome']

interface RunJob {
  readonly record: JobRecord
  readonly key: string
  /** The entry of the current enumeration, null until the game listed it. */
  entry: InventoryEntry | null
}

/** Ends one attempt: retry launches the game again, stop ends the run. */
type AttemptEnd =
  | { readonly next: 'done' }
  | { readonly next: 'retry' }
  | { readonly next: 'interrupted' }
  | { readonly next: 'fail'; readonly failure: RenderRunFailure }

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function canonical(value: unknown): string {
  return JSON.stringify(value)
}

function newRecord(job: PlannedJob): JobRecord {
  return {
    job: job.job,
    render: job.render,
    id: job.entry.id,
    variant: job.entry.variant,
    camera: job.camera,
    file: job.file,
    status: 'pending',
    result: null,
    failure: null,
    attempts: 0,
    crashes: 0,
    checks: null,
    rejectedFile: null,
    finishedAt: null,
  }
}

function resetToPending(record: JobRecord): void {
  record.status = 'pending'
  record.result = null
  record.failure = null
  record.checks = null
  record.finishedAt = null
}

function listSome(items: readonly string[], limit = 5): string {
  return items.length <= limit
    ? items.join(', ')
    : `${items.slice(0, limit).join(', ')} and ${items.length - limit} more`
}

function describeMissingTargets(keys: readonly string[]): string {
  return (
    `${keys.length} target(s) of the request are no job of this session (absent from the enumeration of the game, ` +
    `or left out by kinds, filter or cameras), nothing was rendered: ${listSome(keys, 10)}`
  )
}

/** Two lists of targets ask for the same jobs: both absent, or the same keys in any order. */
function sameTargets(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  if (a === undefined || b === undefined) return a === b
  if (a.length !== b.length) return false
  const keys = new Set(a)
  return b.every((key) => keys.has(key))
}

function describeCollisions(collisions: readonly NameCollision[]): string {
  const shown = collisions.slice(0, 10).map((collision) => `${collision.file} (${collision.keys.join(', ')})`)
  const more = collisions.length > shown.length ? `; and ${collisions.length - shown.length} more` : ''
  return `${collisions.length} file name(s) would be shared by several elements, nothing was rendered: ${shown.join('; ')}${more}`
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

/** Runs `task` on every item, at most `limit` at a time. */
async function eachLimited<T>(items: readonly T[], limit: number, task: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  const worker = async () => {
    for (let index = next++; index < items.length; index = next++) await task(items[index] as T)
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
}

export async function runRender(deps: RenderRunDeps, options: RenderRunOptions): Promise<RenderRunResult> {
  const now = deps.now ?? (() => new Date())
  const iso = () => now().toISOString()
  const log = deps.logger?.child('render', { session: options.sessionId })
  const checkFile = deps.checkFile ?? checkRenderedFile
  const abortDrainMs = deps.abortDrainMs ?? ABORT_DRAIN_MS
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS
  const { sessionDir, sessionId, signal } = options
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    throw new RenderRunError('invalid_request', `maxAttempts must be a positive integer, not ${maxAttempts}`)
  }
  const parsedRequest = RenderRequestSchema.safeParse(options.request)
  if (!parsedRequest.success) {
    throw new RenderRunError('invalid_request', `invalid render request: ${parsedRequest.error.message}`, {
      cause: parsedRequest.error,
    })
  }
  const request = parsedRequest.data
  const manifestPath = sessionManifestPath(sessionDir)

  // ----- the manifest, new or resumed --------------------------------------------------------

  let previous: SessionManifest | null = null
  if (options.resume) {
    try {
      previous = await readSessionManifest(sessionDir)
    } catch (error) {
      if (error instanceof SessionManifestError) {
        throw new RenderRunError('manifest_unreadable', `cannot resume: ${error.message}`, { cause: error })
      }
      throw error
    }
    if (previous.sessionId !== sessionId) {
      throw new RenderRunError(
        'resume_mismatch',
        `cannot resume: ${manifestPath} belongs to session ${previous.sessionId}, not ${sessionId}`,
      )
    }
    const { targets: previousTargets, ...previousRequest } = previous.request
    const { targets: requestTargets, ...requestRest } = request
    if (canonical(previousRequest) !== canonical(requestRest)) {
      throw new RenderRunError(
        'resume_mismatch',
        `cannot resume session ${sessionId}: the request differs from the one in ${manifestPath}`,
      )
    }
    if (!sameTargets(previousTargets, requestTargets)) {
      const describe = (targets: readonly string[] | undefined) =>
        targets === undefined ? 'every job' : `${targets.length} target(s)`
      throw new RenderRunError(
        'resume_mismatch',
        `cannot resume session ${sessionId}: the targets differ from those in ${manifestPath} ` +
          `(${describe(previousTargets)} there, ${describe(requestTargets)} asked for)`,
      )
    }
  }
  await mkdir(sessionDir, { recursive: true })

  const createdAt = previous?.createdAt ?? iso()
  let status: SessionManifest['status'] = 'running'
  let settings: RenderSettings = previous?.settings ?? request.settings
  let adjustments: SessionManifest['adjustments'] = previous?.adjustments ?? []
  let settingsFixed = previous !== null && previous.agent !== null
  let agent: SessionManifest['agent'] = previous?.agent ?? null
  let enumeration: SessionManifest['enumeration'] = previous?.enumeration ?? null
  const attempts: Attempt[] = (previous?.attempts ?? []).map((attempt) =>
    attempt.outcome === 'running'
      ? { ...attempt, outcome: 'interrupted', endedAt: attempt.endedAt ?? previous?.updatedAt ?? null }
      : { ...attempt },
  )
  const jobs: RunJob[] = (previous?.jobs ?? []).map((record) => ({
    record: { ...record },
    key: jobKey(record.render, record.id, record.variant, record.camera),
    entry: null,
  }))
  /** Shared entity scale: set once by the measure phase, kept across a resume (D-46). */
  let sharedScale: SessionManifest['sharedScale'] = previous?.sharedScale ?? null
  /**
   * The jobs whose measure sets the shared scale, in plan order (RenderPlan.measureJobs): the jobs of
   * the session, and, with targets, the other entities the request keeps, whose records live only in
   * this run (never in session.json); known once this run planned.
   */
  let measureJobs: RunJob[] = []
  /** Pixels per block at the measure size, by job key, measured in this run. */
  const measured = new Map<string, number>()
  /** Keys whose measure is over in this run: measured, or failed (left out of the shared scale). */
  const measureOver = new Set<string>()
  let measureFinished = false
  /**
   * The jobs are known: from the manifest of a resumed session, or once this run planned them. A
   * session whose plan failed (name collision, target not found) has an enumeration but no jobs:
   * its resume plans again, and fails again unless the game now lists other elements.
   */
  const lastAttempt = previous?.attempts.at(-1)
  const planFailed = lastAttempt?.outcome === 'failed' && PLAN_FAILURE_CODES.has(lastAttempt.error?.code ?? '')
  let planned = previous !== null && previous.enumeration !== null && !planFailed
  const durationBase = previous?.durations ?? { enumerationMs: null, renderMs: 0, totalMs: 0 }
  let enumerationMs = durationBase.enumerationMs
  let renderMs = durationBase.renderMs
  const runStartedAt = performance.now()

  const records = () => jobs.map((job) => job.record)
  const snapshot = (): SessionManifest => ({
    schema: SESSION_MANIFEST_SCHEMA,
    sessionId,
    createdAt,
    updatedAt: iso(),
    status,
    request,
    settings,
    adjustments,
    agent,
    enumeration,
    jobs: records(),
    sharedScale,
    attempts,
    stats: manifestStats(records()),
    durations: {
      enumerationMs,
      renderMs: Math.round(renderMs),
      totalMs: Math.round(durationBase.totalMs + performance.now() - runStartedAt),
    },
  })
  const writer = createManifestWriter({
    sessionDir,
    snapshot,
    ...(deps.manifestIntervalMs === undefined ? {} : { intervalMs: deps.manifestIntervalMs }),
    onError: (error) => log?.error('could not write session.json; trying again', { error }),
  })

  let collisions: readonly NameCollision[] = []
  let enumeratedThisRun = false
  let everReady = false

  // ----- progress --------------------------------------------------------------------------------

  let phase: RenderPhase = 'launching'
  let currentAttempt = attempts.length
  let session: ManagedRenderSession | null = null
  /** Jobs sent in the current attempt and not answered, in sending order. */
  const inFlight = new Map<string, RunJob>()
  const answeredAt: number[] = []
  let renderingSince: number | null = null

  const ratePerSecond = (): number | null => {
    if (renderingSince === null) return null
    const at = now().getTime()
    while (answeredAt.length > 0 && (answeredAt[0] as number) < at - RATE_WINDOW_MS) answeredAt.shift()
    const windowSeconds = Math.min(RATE_WINDOW_MS, at - renderingSince) / 1000
    return windowSeconds < 1 ? null : answeredAt.length / windowSeconds
  }

  const progress = (next?: RenderPhase) => {
    if (next !== undefined) phase = next
    if (options.onProgress === undefined) return
    const stats = manifestStats(records())
    const oldest = inFlight.values().next().value
    try {
      options.onProgress({
        phase,
        attempt: currentAttempt,
        total: stats.total,
        done: stats.rendered + stats.failed + stats.quarantined,
        rendered: stats.rendered,
        failed: stats.failed,
        noVisual: stats.noVisual,
        quarantined: stats.quarantined,
        current: oldest === undefined ? null : oldest.key,
        ratePerSecond: ratePerSecond(),
        agentMemoryMb: session?.lastHeartbeat?.memoryMb ?? null,
      })
    } catch (error) {
      log?.warn('a progress listener threw', { error })
    }
  }

  const changed = () => {
    writer.touch()
    progress()
  }

  const pendingCount = () => jobs.reduce((count, job) => count + (job.record.status === 'pending' ? 1 : 0), 0)

  // ----- interruption ------------------------------------------------------------------------------

  let abortRequested = signal?.aborted === true
  let wake: () => void = () => undefined
  const onAbort = () => {
    if (abortRequested) return
    abortRequested = true
    log?.info('interruption requested', { phase })
    // While rendering, the loop cancels and drains first; otherwise nothing is worth waiting for.
    if (phase !== 'rendering') void session?.stop('render run interrupted')
    wake()
  }
  // The session folder is held while the run lasts: `cache clean --sessions` refuses to remove it,
  // and a second run of the same session is refused (TEC-13). A lock left by a dead process is taken over.
  const sessionLock = await acquireLock(safeJoin(sessionDir, SESSION_LOCK), {
    onWarning: (message) => log?.warn(message),
  })
  signal?.addEventListener('abort', onAbort)

  // ----- answers and checks ------------------------------------------------------------------------

  const finish = (job: RunJob) => {
    job.record.finishedAt = iso()
    answeredAt.push(now().getTime())
  }

  const moveToRejected = async (job: RunJob): Promise<string | null> => {
    const source = safeJoin(sessionDir, job.record.file)
    let relative = `${REJECTED_DIR}/${job.record.file}`
    let target = safeJoin(sessionDir, relative)
    // Never replace an earlier rejected image: number the new one.
    for (let index = 1; await exists(target); index++) {
      relative = `${REJECTED_DIR}/${job.record.file.replace(/\.png$/, `.${index}.png`)}`
      target = safeJoin(sessionDir, relative)
    }
    try {
      await mkdir(dirname(target), { recursive: true })
      await rename(source, target)
      return relative
    } catch (error) {
      log?.error('could not move a rejected image', { job: job.record.job, file: job.record.file, error })
      return null
    }
  }

  const checkJob = async (job: RunJob, body: RenderedBody): Promise<void> => {
    const record = job.record
    const { job: _job, file: _file, ...result } = body
    record.result = result
    let quality: QualityResult
    try {
      quality = await checkFile(
        safeJoin(sessionDir, record.file),
        qualityInputFor(
          record.render,
          settings,
          { width: body.width, height: body.height, pixelHash: body.pixelHash },
          { entry: job.entry, version: request.version },
        ),
      )
    } catch (error) {
      record.status = 'failed'
      record.checks = null
      record.failure = {
        source: 'session',
        code: 'check_error',
        message: `the engine could not check ${record.file}: ${errorMessage(error)}`,
        detail: null,
      }
      finish(job)
      changed()
      return
    }
    const failedChecks = new Set<QualityCheck>(quality.failed)
    const messages = [...quality.messages]
    // The agent saw the missing-texture checkerboard: the engine classes the image as failed too.
    if (body.warnings.includes('missing_texture') && !failedChecks.has('missing_texture')) {
      failedChecks.add('missing_texture')
      messages.push('The agent warned that the image shows the missing-texture checkerboard.')
    }
    const checks = QUALITY_CHECKS.filter((check) => failedChecks.has(check))
    record.checks = checks
    if (checks.length === 0) {
      record.status = 'rendered'
      record.failure = null
    } else {
      const first = checks[0] as QualityCheck
      record.status = 'failed'
      record.failure = {
        source: 'quality',
        code: first,
        message: messages.length > 0 ? messages.join(' ') : `failed checks: ${checks.join(', ')}`,
        detail: checks.join(', '),
      }
      if (!failedChecks.has('missing_file')) record.rejectedFile = await moveToRejected(job)
      // The element is named in the message itself: the command line prints only the message (REC-13).
      log?.warn(`the image of ${job.key} failed its checks (${checks.join(', ')})`, {
        job: record.job,
        key: job.key,
        file: record.file,
        checks,
      })
    }
    finish(job)
    changed()
  }

  // ----- one game launch ---------------------------------------------------------------------------

  const endAttempt = (attempt: Attempt, outcome: AttemptOutcome, error: RenderRunFailure | null) => {
    attempt.outcome = outcome
    attempt.endedAt = iso()
    attempt.error = error === null ? null : { code: error.code, message: error.message }
    writer.touch()
  }

  /** After ready: settings, enumeration and plan. Returns a failure that ends the run, or null. */
  const prepare = async (
    current: ManagedRenderSession,
    ready: SessionReady,
  ): Promise<RenderRunFailure | 'retry' | 'interrupted' | null> => {
    const { hello } = ready
    agent = {
      protocol: ready.protocol,
      agent: hello.agent,
      game: hello.game,
      gpu: hello.gpu,
      capabilities: hello.capabilities,
    }
    let fitted: ReturnType<typeof fitSettings>
    try {
      fitted = fitSettings(request.settings, hello.capabilities)
    } catch (error) {
      if (error instanceof CanvasTooLargeError) return { code: 'canvas_too_large', message: error.message }
      throw error
    }
    if (!settingsFixed) {
      settings = fitted.settings
      adjustments = [...fitted.adjustments]
      settingsFixed = true
      for (const adjustment of adjustments) log?.warn('setting adjusted', { ...adjustment })
    } else if (canonical(fitted.settings) !== canonical(settings)) {
      return {
        code: 'settings_changed',
        message: `this game can only honour ${canonical(fitted.settings)}, not the settings of the session (${canonical(settings)}); start a new session`,
      }
    }
    writer.touch()

    // Restarted after a crash: the enumeration of this run is still valid (same game, same version).
    if (enumeratedThisRun) return null

    progress('enumerating')
    const startedAt = performance.now()
    const asked = enumerationFor(request)
    let entries: readonly InventoryEntry[]
    try {
      entries = await current.enumerate(asked)
    } catch (error) {
      if (abortRequested) return 'interrupted'
      if (error instanceof SessionError && current.failure === null) {
        return { code: error.code, message: error.message }
      }
      if (error instanceof SessionError) return 'retry'
      throw error
    }
    enumerationMs = Math.round(performance.now() - startedAt)
    enumeratedThisRun = true
    enumeration = { kinds: asked.kinds, includeVariants: asked.includeVariants, entries: [...entries] }
    log?.info('enumeration done', { entries: entries.length, ms: enumerationMs })

    const plan = planRender(request, entries)
    if (plan.collisions.length > 0) {
      collisions = plan.collisions
      return { code: 'name_collision', message: describeCollisions(plan.collisions) }
    }
    if (plan.missingTargets.length > 0) {
      return {
        code: 'target_not_found',
        message: describeMissingTargets(plan.missingTargets),
        keys: [...plan.missingTargets],
      }
    }
    if (planned) {
      // Resumed: the same keys, the job identifiers of the manifest, the data of this game.
      const byKey = new Map(plan.jobs.map((job) => [job.key, job]))
      const known = new Set(jobs.map((job) => job.key))
      const added = plan.jobs.filter((job) => !known.has(job.key)).map((job) => job.key)
      const removed = jobs.filter((job) => !byKey.has(job.key)).map((job) => job.key)
      if (added.length > 0 || removed.length > 0) {
        return {
          code: 'enumeration_changed',
          message:
            `the game lists other elements than the session: ${added.length} new (${listSome(added)}), ` +
            `${removed.length} gone (${listSome(removed)}); start a new session`,
        }
      }
      for (const job of jobs) job.entry = byKey.get(job.key)?.entry ?? null
    } else {
      for (const job of plan.jobs) jobs.push({ record: newRecord(job), key: job.key, entry: job.entry })
      planned = true
    }
    // Measured with the jobs of the session; an entity outside the targets gets a record of its own.
    const sessionJobs = new Map(jobs.map((job) => [job.key, job]))
    measureJobs = plan.measureJobs.map(
      (job) => sessionJobs.get(job.key) ?? { record: newRecord(job), key: job.key, entry: job.entry },
    )
    // A render the agent does not announce cannot be asked for, nor one its version's trial did not
    // prove (a coverage declared in agents.json, D-158): the measures of the shared scale included.
    for (const job of new Set([...jobs, ...measureJobs])) {
      if (job.record.status !== 'pending') continue
      const refusal = renderRefusal(job.record.render, hello.capabilities, ready.coverage)
      if (refusal === null) continue
      job.record.status = 'failed'
      job.record.failure = { source: 'session', code: 'unsupported', message: refusal, detail: null }
      job.record.finishedAt = iso()
    }
    writer.touch()
    return null
  }

  /** An entity job that takes part in the shared scale: measured first, then sent that scale (D-46, D-55). */
  const measuresFor = (job: RunJob): boolean => job.record.render === 'entity' && inSharedScale(job.entry)

  /** The measures still to render in this run: pending (not quarantined), not answered yet. */
  const measureQueue = (): RunJob[] =>
    measureJobs.filter((job) => job.record.status === 'pending' && !measureOver.has(job.key))

  /**
   * Shared-scale mode: a pending portrait of the session waits for the shared scale, not settled yet
   * in this run (D-46). The measure covers measureJobs, targeted or not.
   */
  const needsSharedScale = (): boolean =>
    settings.entity.scale === 'shared' &&
    sharedScale === null &&
    !measureFinished &&
    jobs.some((job) => measuresFor(job) && job.record.status === 'pending')

  /** After the measure: the shared scale over every job measured with a visual, in plan order. */
  const settleSharedScale = () => {
    measureFinished = true
    const inPlanOrder = measureJobs.flatMap((job) => {
      const ppb = measured.get(job.key)
      return ppb === undefined ? [] : [[job.key, ppb] as const]
    })
    sharedScale = sharedScaleOf(inPlanOrder, settings)
    if (sharedScale === null) {
      log?.warn('no entity could be measured: the portraits are fitted one by one', { measures: measureOver.size })
    } else {
      log?.info('shared entity scale measured', { ...sharedScale, failedMeasures: measureOver.size - measured.size })
    }
    writer.touch()
  }

  /**
   * Sends the pending jobs, at most MAX_OUTSTANDING_JOBS without an answer, until done or crash.
   * `measure`: the measure renders of the entity jobs (shared scale), whose answers only feed
   * `measured`; a job whose measure fails is left out of the scale and rendered normally after.
   */
  const renderJobs = async (
    current: ManagedRenderSession,
    mode: 'render' | 'measure',
  ): Promise<SessionError | null> => {
    const measuring = mode === 'measure'
    const queue = measuring ? measureQueue() : jobs.filter((job) => job.record.status === 'pending')
    let next = 0
    let crash: SessionError | null = null
    let draining = false
    let drainUntil = Number.POSITIVE_INFINITY
    const checks = new Set<Promise<void>>()
    const phaseStartedAt = performance.now()
    inFlight.clear()
    renderingSince = now().getTime()
    answeredAt.length = 0
    progress(measuring ? 'measuring' : 'rendering')

    const measureOutcome = (job: RunJob, outcome: RenderOutcome) => {
      if (outcome.kind === 'failed' && outcome.body.code === 'cancelled') {
        if (!draining) queue.push(job)
        return
      }
      measureOver.add(job.key)
      answeredAt.push(now().getTime())
      if (outcome.kind === 'rendered') measured.set(job.key, outcome.body.scale.pixelsPerBlock)
      else log?.warn('an entity could not be measured', { key: job.key, code: outcome.body.code })
      progress()
    }

    const onCrash = (error: SessionError) => {
      if (crash !== null) return
      crash = error
      const [oldest, ...others] = [...inFlight.values()]
      inFlight.clear()
      for (const job of others) resetToPending(job.record)
      if (oldest !== undefined) {
        const record = oldest.record
        record.crashes += 1
        if (record.crashes >= QUARANTINE_CRASHES) {
          record.status = 'quarantined'
          record.failure = {
            source: 'session',
            code: 'quarantined',
            message: `the game failed ${record.crashes} times while this job was the oldest waiting (latest: ${error.code}: ${error.message})`,
            detail: error.crash?.summary ?? null,
          }
          record.finishedAt = iso()
          log?.error('job quarantined', { job: record.job, key: oldest.key, crashes: record.crashes })
        } else {
          resetToPending(record)
        }
      }
      log?.warn('the session failed while rendering', {
        code: error.code,
        oldest: oldest?.key ?? null,
        waiting: others.length + (oldest === undefined ? 0 : 1),
      })
      changed()
    }

    const onAnswer = (job: RunJob, outcome: RenderOutcome) => {
      if (inFlight.get(job.record.job) !== job) return
      inFlight.delete(job.record.job)
      if (measuring) {
        measureOutcome(job, outcome)
        return
      }
      const record = job.record
      if (outcome.kind === 'failed') {
        const { code, message, detail } = outcome.body
        if (code === 'cancelled') {
          resetToPending(record)
          if (!draining) queue.push(job)
        } else {
          record.status = 'failed'
          record.checks = null
          record.failure = { source: 'agent', code, message, detail }
          finish(job)
        }
        changed()
        return
      }
      if (outcome.body.file !== record.file) {
        const { job: _job, file: _file, ...result } = outcome.body
        record.status = 'failed'
        record.result = result
        record.failure = {
          source: 'session',
          code: 'wrong_file',
          message: `the capture agent announced ${outcome.body.file} instead of ${record.file}`,
          detail: null,
        }
        finish(job)
        changed()
        return
      }
      const checking = checkJob(job, outcome.body).finally(() => {
        checks.delete(checking)
        wake()
      })
      checks.add(checking)
    }

    const onRejection = (job: RunJob, error: unknown) => {
      if (inFlight.get(job.record.job) !== job) return
      if (error instanceof SessionError && current.failure !== null) {
        onCrash(current.failure)
        return
      }
      inFlight.delete(job.record.job)
      if (error instanceof SessionError && error.code === 'session_stopped') {
        resetToPending(job.record)
      } else if (measuring) {
        measureOver.add(job.key)
        log?.warn('an entity could not be measured', { key: job.key, error })
      } else {
        job.record.status = 'failed'
        job.record.failure = {
          source: 'session',
          code: error instanceof SessionError ? error.code : 'render_error',
          message: errorMessage(error),
          detail: null,
        }
        finish(job)
      }
      changed()
    }

    const send = (job: RunJob) => {
      const entry = job.entry
      if (entry === null) throw new Error(`job ${job.record.job} has no enumerated entry`)
      const target = {
        job: job.record.job,
        render: job.record.render,
        entry,
        file: job.record.file,
        camera: job.record.camera,
      }
      const body = measuring
        ? measureBodyFor(target, settings)
        : renderBodyFor(target, settings, measuresFor(job) ? (sharedScale?.pixelsPerBlock ?? null) : null)
      const answer = current.render(body)
      if (!measuring) job.record.attempts += 1
      inFlight.set(job.record.job, job)
      answer.then(
        (outcome) => {
          onAnswer(job, outcome)
          wake()
        },
        (error: unknown) => {
          onRejection(job, error)
          wake()
        },
      )
    }

    for (;;) {
      if (crash !== null || current.failure !== null) {
        if (crash === null) onCrash(current.failure as SessionError)
        break
      }
      if (abortRequested && !draining) {
        draining = true
        drainUntil = performance.now() + abortDrainMs
        current.cancel('all')
        setTimeout(() => wake(), abortDrainMs).unref()
      }
      while (!draining && inFlight.size < MAX_OUTSTANDING_JOBS && next < queue.length) {
        const job = queue[next++] as RunJob
        if (job.record.status === 'pending' && !inFlight.has(job.record.job)) send(job)
      }
      if (inFlight.size === 0 && (draining || next >= queue.length)) break
      if (draining && performance.now() >= drainUntil) break
      await new Promise<void>((resolve) => {
        wake = resolve
      })
      wake = () => undefined
    }
    // Jobs still waiting (drain over, or sent as the session failed) stay pending.
    inFlight.clear()
    await Promise.all(checks)
    renderMs += performance.now() - phaseStartedAt
    renderingSince = null
    return crash
  }

  const runAttempt = async (): Promise<AttemptEnd> => {
    currentAttempt = attempts.length + 1
    const attempt: Attempt = {
      attempt: currentAttempt,
      startedAt: iso(),
      endedAt: null,
      outcome: 'running',
      error: null,
    }
    attempts.push(attempt)
    progress(currentAttempt === (previous?.attempts.length ?? 0) + 1 ? 'launching' : 'restarting')
    writer.touch()
    const current = deps.openSession(currentAttempt)
    session = current
    let reachedReady = false
    try {
      let ready: SessionReady
      try {
        if (abortRequested) throw new SessionError('session_stopped', 'interrupted before the launch')
        ready = await current.start()
      } catch (error) {
        if (abortRequested) {
          endAttempt(attempt, 'interrupted', null)
          return { next: 'interrupted' }
        }
        if (!(error instanceof SessionError)) throw error
        const failure = { code: error.code, message: error.message }
        // A game that never got ready in this run will not get ready by trying again.
        if (!everReady) {
          endAttempt(attempt, 'failed', failure)
          return { next: 'fail', failure: error.crash === null ? failure : { ...failure, crash: error.crash.kind } }
        }
        endAttempt(attempt, 'crashed', failure)
        return { next: 'retry' }
      }
      reachedReady = true
      everReady = true
      const prepared = await prepare(current, ready)
      if (prepared === 'interrupted') {
        endAttempt(attempt, 'interrupted', null)
        return { next: 'interrupted' }
      }
      if (prepared === 'retry') {
        const error = current.failure as SessionError
        endAttempt(attempt, 'crashed', { code: error.code, message: error.message })
        return { next: 'retry' }
      }
      if (prepared !== null) {
        endAttempt(attempt, 'failed', prepared)
        return { next: 'fail', failure: prepared }
      }
      if (needsSharedScale()) {
        if (measureQueue().length > 0) {
          const measureCrash = await renderJobs(current, 'measure')
          if (measureCrash !== null) {
            endAttempt(attempt, 'crashed', { code: measureCrash.code, message: measureCrash.message })
            return { next: 'retry' }
          }
          if (abortRequested) {
            endAttempt(attempt, 'interrupted', null)
            return { next: 'interrupted' }
          }
        }
        settleSharedScale()
      }
      const crash = await renderJobs(current, 'render')
      if (crash !== null) {
        endAttempt(attempt, 'crashed', { code: crash.code, message: crash.message })
        return { next: 'retry' }
      }
      if (abortRequested) {
        endAttempt(attempt, 'interrupted', null)
        return { next: 'interrupted' }
      }
      endAttempt(attempt, 'completed', null)
      return { next: 'done' }
    } finally {
      const stop = await current.stop(abortRequested ? 'render run interrupted' : 'render run finished')
      log?.info('game stopped', { attempt: currentAttempt, clean: stop.clean, reachedReady })
      session = null
    }
  }

  // ----- the run -------------------------------------------------------------------------------------

  let failure: RenderRunFailure | null = null
  let interrupted = false
  try {
    if (previous !== null) {
      // D9: keep a rendered job only if its file is there and its pixels hash to the recorded value.
      const rendered = jobs.filter((job) => job.record.status === 'rendered')
      let kept = 0
      await eachLimited(rendered, VERIFY_CONCURRENCY, async (job) => {
        const record = job.record
        const announced = record.result
        const result =
          announced === null
            ? null
            : // The entry of the job (its hints) is the one of the recorded enumeration.
              await checkFile(
                safeJoin(sessionDir, record.file),
                qualityInputForJob(record, { settings, enumeration, request }),
              ).catch((error: unknown) => {
                // Not a wrong image: the check itself failed. Said, then rendered again like one (TEC-09 c).
                log?.warn(`the recorded image of ${job.key} could not be checked; it is rendered again`, {
                  job: record.job,
                  key: job.key,
                  file: record.file,
                  error,
                })
                return null
              })
        if (result !== null && result.failed.length === 0 && result.pixelHash === announced?.pixelHash) kept++
        else {
          // An invalid or changed image is moved aside, never left in place next to a job that may fail.
          if (await exists(safeJoin(sessionDir, record.file))) record.rejectedFile = await moveToRejected(job)
          resetToPending(record)
        }
      })
      // Failures of the session itself (not of the element) are tried again.
      for (const job of jobs) {
        if (job.record.status === 'failed' && job.record.failure?.source === 'session') resetToPending(job.record)
      }
      log?.info('resuming the session', { kept, redo: rendered.length - kept, pending: pendingCount() })
    }
    await writer.flush()

    for (;;) {
      if (abortRequested) {
        interrupted = true
        break
      }
      if (planned && pendingCount() === 0) break
      if (attempts.length - (previous?.attempts.length ?? 0) >= maxAttempts) {
        failure = {
          code: 'attempts_exhausted',
          message: `the game was launched ${maxAttempts} time(s) in this run and ${pendingCount()} job(s) are still pending; resume the session to continue`,
        }
        break
      }
      const end = await runAttempt()
      if (end.next === 'retry') continue
      if (end.next === 'interrupted') {
        interrupted = true
        break
      }
      if (end.next === 'fail') failure = end.failure
      break
    }
    if (!interrupted && failure === null && pendingCount() > 0) {
      failure = { code: 'incomplete', message: `${pendingCount()} job(s) are still pending although the run ended` }
    }
    status = interrupted ? 'interrupted' : failure !== null ? 'failed' : 'completed'
    progress('finishing')
    writer.close()
    const manifest = await writer.flush()
    log?.info('render run over', { status, stats: manifest.stats, failure })
    return { manifest, manifestPath, collisions, failure }
  } catch (error) {
    status = 'failed'
    writer.close()
    await writer.flush().catch(() => undefined)
    throw error
  } finally {
    signal?.removeEventListener('abort', onAbort)
    await sessionLock.release().catch((error: unknown) => log?.warn('could not release the session lock', { error }))
  }
}
