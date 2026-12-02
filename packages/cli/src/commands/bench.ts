// `mas bench render --version <v>`: throughput and agent memory of inventory icons (wave 03, D8) or
// of entity portraits (--kinds entity, wave 04) with the real game (docs/TEST_PLAN.md, section 6).
// It drives one game session directly, with MAX_OUTSTANDING_JOBS jobs in flight, and measures the
// answers; no quality check, no manifest.
import { randomBytes } from 'node:crypto'
import {
  BENCH_RENDERS,
  BenchRenderSchema,
  CLI_OUTPUT_SCHEMA_VERSION,
  DEFAULT_RENDER_SETTINGS,
  ENTITY_RATE_BUDGET,
  ICON_RATE_BUDGET,
  MAX_CANVAS_SIZE,
  MAX_OUTSTANDING_JOBS,
  MIN_CANVAS_SIZE,
  RATE_BUDGETS,
  sessionImagePath,
  type BenchRender,
  type InventoryEntry,
} from '@mas/contracts'
import { renderBodyFor, SessionError, type RenderBody, type RenderOutcome, type SessionReady } from '@mas/core'
import { Interrupts, openGameSession, prepareGame } from './game.ts'
import { ACCEPT_LICENSE_OPTION } from './license.ts'
import {
  describeError,
  EXIT_FAILURE,
  EXIT_OK,
  fields,
  formatDuration,
  parseCommand,
  printJson,
  sessionIdAt,
  UsageError,
  type CommandContext,
} from './shared.ts'

const DEFAULT_COUNT = 500
const MAX_COUNT = 100_000
/** Jobs left out of the steady rate: the first answers include the warm-up of the game. */
const MAX_WARMUP_JOBS = 32

export const BENCH_USAGE = `Usage: mas bench render --version <version> [options]

  mas bench render --version <version> [--kinds inventory|entity] [--count ${DEFAULT_COUNT}]
                   [--size 512] [--supersample 4] [--${ACCEPT_LICENSE_OPTION}] [--json]
      Launches the game, lists its items and renders <count> inventory icons (the creative ones
      first, in the game's order, reused in turn when the game has fewer) with ${MAX_OUTSTANDING_JOBS} jobs in
      flight; with --kinds entity, lists its entities and renders <count> entity portraits (camera
      default, fitted, by identifier and variant, reused in turn). Prints the throughput (images per
      second, over all jobs and after the warm-up), the render time the agent reported per image,
      and the agent's memory from its heartbeats (first, last, lowest, highest, slope per 1000
      images). Budgets of docs/TEST_PLAN.md, section 6, at 512 px and supersample 4: ${ICON_RATE_BUDGET} icons or
      ${ENTITY_RATE_BUDGET} portraits per second, and a stable memory over 5000 icons (--count 5000). The images
      go to <data>/sessions/bench-<date>/ and are not checked. Exit code 1 when the session fails,
      no image is rendered, or the game does not stop cleanly.
`

type BenchKind = (typeof BENCH_RENDERS)[number]
const ENTRY_KIND: { readonly [K in BenchKind]: InventoryEntry['kind'] } = { inventory: 'item', entity: 'entity' }
/** The image and the element of a bench, as the text output names them. */
const NOUNS: { readonly [K in BenchKind]: { readonly image: string; readonly elements: string } } = {
  inventory: { image: 'icon', elements: 'items' },
  entity: { image: 'portrait', elements: 'entities' },
}

function parsePositive(name: string, text: string | undefined, fallback: number, min: number, max: number): number {
  if (text === undefined) return fallback
  const value = /^\d+$/.test(text) ? Number(text) : Number.NaN
  if (!(value >= min && value <= max))
    throw new UsageError(`--${name} must be a whole number from ${min} to ${max}`, BENCH_USAGE)
  return value
}

/** Creative items first in the game's order, then the others (and the entities) by identifier and variant. */
function sampleOrder(entries: readonly InventoryEntry[], kind: BenchKind): InventoryEntry[] {
  const text = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
  return entries
    .filter((entry) => entry.kind === ENTRY_KIND[kind])
    .sort(
      (a, b) =>
        (a.creative.order ?? Number.POSITIVE_INFINITY) - (b.creative.order ?? Number.POSITIVE_INFINITY) ||
        text(a.id, b.id) ||
        text(a.variant ?? '', b.variant ?? ''),
    )
}

function percentile(sorted: readonly number[], fraction: number): number {
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(fraction * sorted.length) - 1))] ?? 0
}

/** Least-squares slope of y over x, or null with fewer than 3 points or no spread of x. */
export function slope(points: readonly { readonly x: number; readonly y: number }[]): number | null {
  if (points.length < 3) return null
  const meanX = points.reduce((sum, point) => sum + point.x, 0) / points.length
  const meanY = points.reduce((sum, point) => sum + point.y, 0) / points.length
  let numerator = 0
  let denominator = 0
  for (const point of points) {
    numerator += (point.x - meanX) * (point.y - meanY)
    denominator += (point.x - meanX) ** 2
  }
  return denominator === 0 ? null : numerator / denominator
}

interface HeartbeatSample {
  readonly answered: number
  readonly memoryMb: number
}

export interface BenchMeasures {
  readonly count: number
  /** performance.now() when the first job was sent. */
  readonly startedAt: number
  /** performance.now() of each answer, in order. */
  readonly answeredAt: readonly number[]
  readonly outcomes: readonly RenderOutcome[]
  readonly heartbeats: readonly HeartbeatSample[]
}

/** Rates, agent times and memory of a bench run. */
export function benchFigures(
  measures: BenchMeasures,
): Pick<BenchRender, 'rendered' | 'failures' | 'rate' | 'jobMs' | 'memory'> & { readonly renderMs: number } {
  const { answeredAt, outcomes, startedAt } = measures
  const answers = answeredAt.length
  const last = answeredAt[answers - 1] ?? startedAt
  const renderMs = Math.max(0, last - startedAt)
  const warmupJobs = Math.min(MAX_WARMUP_JOBS, Math.floor(answers / 10))
  const overall = answers === 0 || renderMs === 0 ? null : answers / (renderMs / 1000)
  const warmEnd = warmupJobs === 0 ? startedAt : (answeredAt[warmupJobs - 1] ?? startedAt)
  const steady =
    answers - warmupJobs <= 0 || last - warmEnd <= 0 ? overall : (answers - warmupJobs) / ((last - warmEnd) / 1000)
  const durations = outcomes
    .filter((outcome) => outcome.kind === 'rendered')
    .map((outcome) => outcome.body.durationMs)
    .sort((a, b) => a - b)
  const failures = new Map<string, number>()
  for (const outcome of outcomes) {
    if (outcome.kind === 'failed') failures.set(outcome.body.code, (failures.get(outcome.body.code) ?? 0) + 1)
  }
  const samples = measures.heartbeats
  const memories = samples.map((sample) => sample.memoryMb)
  const trend = slope(
    samples.filter((sample) => sample.answered >= warmupJobs).map((s) => ({ x: s.answered, y: s.memoryMb })),
  )
  return {
    renderMs,
    rendered: durations.length,
    failures: [...failures]
      .map(([code, count]) => ({ code, count }))
      .sort((a, b) => b.count - a.count || (a.code < b.code ? -1 : 1)),
    rate: { overall, steady, warmupJobs },
    jobMs:
      durations.length === 0
        ? null
        : {
            mean: durations.reduce((sum, ms) => sum + ms, 0) / durations.length,
            p50: percentile(durations, 0.5),
            p95: percentile(durations, 0.95),
            max: durations[durations.length - 1] ?? 0,
          },
    memory:
      samples.length === 0
        ? null
        : {
            samples: samples.length,
            firstMb: memories[0] ?? 0,
            lastMb: memories[memories.length - 1] ?? 0,
            minMb: Math.min(...memories),
            maxMb: Math.max(...memories),
            slopeMbPer1000Jobs: trend === null ? null : trend * 1000,
          },
  }
}

function printBench(ctx: CommandContext, report: BenchRender): void {
  const { rate, jobMs, memory } = report
  const perSecond = (value: number | null) => (value === null ? 'n/a' : `${value.toFixed(1)}/s`)
  const met = report.budget.met === null ? 'not applicable at these settings' : report.budget.met ? 'met' : 'NOT met'
  const { image, elements } = NOUNS[report.render]
  const kindText = report.render === 'inventory' ? 'inventory icons' : 'entity portraits'
  ctx.io.stdout(
    `Bench of Minecraft ${report.version}: ${report.sample.jobs} ${kindText} at ${report.settings.size} px, ` +
      `supersample ${report.settings.supersample}, ${report.inFlight} jobs in flight (${report.sample.distinctTargets} distinct ${elements} of ${report.sample.enumerated})\n` +
      fields([
        [
          'Throughput',
          `${perSecond(rate.steady)} after ${rate.warmupJobs} warm-up jobs, ${perSecond(rate.overall)} overall; budget ${report.budget.perSecond}/s: ${met}`,
        ],
        [
          'Agent time',
          jobMs === null
            ? `no ${image} rendered`
            : `mean ${jobMs.mean.toFixed(1)} ms per ${image} (p50 ${jobMs.p50}, p95 ${jobMs.p95}, max ${jobMs.max})`,
        ],
        [
          'Agent memory',
          memory === null
            ? 'no heartbeat received'
            : `${memory.firstMb} MB -> ${memory.lastMb} MB (lowest ${memory.minMb}, highest ${memory.maxMb}) over ${memory.samples} heartbeats; ` +
              `slope ${memory.slopeMbPer1000Jobs === null ? 'n/a (fewer than 3 heartbeats)' : `${memory.slopeMbPer1000Jobs >= 0 ? '+' : ''}${memory.slopeMbPer1000Jobs.toFixed(1)} MB per 1000 ${image}s`}`,
        ],
        [
          'Answers',
          `${report.rendered} rendered, ${report.sample.jobs - report.rendered} failed${report.failures.length === 0 ? '' : ` (${report.failures.map((f) => `${f.code} ${f.count}`).join(', ')})`}`,
        ],
        [
          'Durations',
          `prepare ${formatDuration(report.durations.prepareMs)}, ready ${formatDuration(report.durations.readyMs)}, ` +
            `enumeration ${formatDuration(report.durations.enumerationMs)}, render ${formatDuration(report.durations.renderMs)}, stop ${formatDuration(report.durations.stopMs)}`,
        ],
        ['Images', report.sessionDir],
      ]),
  )
}

async function benchRender(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values } = parseCommand(
    args,
    {
      version: { type: 'string' },
      kinds: { type: 'string' },
      count: { type: 'string' },
      size: { type: 'string' },
      supersample: { type: 'string' },
      [ACCEPT_LICENSE_OPTION]: { type: 'boolean', default: false },
    },
    BENCH_USAGE,
  )
  if (values.help) {
    ctx.io.stdout(BENCH_USAGE)
    return EXIT_OK
  }
  const version = values.version?.trim()
  if (version === undefined || version === '') throw new UsageError('--version <version> is required', BENCH_USAGE)
  const kind = (values.kinds ?? 'inventory').trim()
  if (!(BENCH_RENDERS as readonly string[]).includes(kind)) {
    throw new UsageError(`--kinds must be ${BENCH_RENDERS.join(' or ')} (one kind per bench)`, BENCH_USAGE)
  }
  const render = kind as BenchKind
  const { image, elements } = NOUNS[render]
  const count = parsePositive('count', values.count, DEFAULT_COUNT, 1, MAX_COUNT)
  const size = parsePositive('size', values.size, DEFAULT_RENDER_SETTINGS.size, MIN_CANVAS_SIZE, MAX_CANVAS_SIZE)
  if (values.supersample !== undefined && !['1', '2', '4'].includes(values.supersample)) {
    throw new UsageError('--supersample must be 1, 2 or 4', BENCH_USAGE)
  }
  const supersample = (
    values.supersample === undefined ? DEFAULT_RENDER_SETTINGS.supersample : Number(values.supersample)
  ) as 1 | 2 | 4
  const { io, deps } = ctx
  const json = ctx.json || values.json

  const interrupts = new Interrupts(ctx, 'stopping the bench')
  try {
    let game
    try {
      game = await prepareGame(
        ctx,
        'bench render',
        version,
        values[ACCEPT_LICENSE_OPTION] === true,
        interrupts.controller.signal,
      )
    } catch (error) {
      if (interrupts.exitCode !== null) return interrupts.exitCode
      throw error
    }
    if (game === null) return EXIT_FAILURE
    if (interrupts.exitCode !== null) return interrupts.exitCode

    const sessionId = sessionIdAt('bench', deps.now(), randomBytes(2).toString('hex'))
    const sessionDir = game.services.sessionDir(sessionId)
    const heartbeats: HeartbeatSample[] = []
    let answered = 0
    let rendering = false
    const session = openGameSession(ctx, game, {
      sessionDir,
      sessionId,
      events: {
        onHeartbeat: (heartbeat) => {
          if (rendering) heartbeats.push({ answered, memoryMb: heartbeat.memoryMb })
        },
        onLog: (log) => {
          if (log.level === 'warn' || log.level === 'error') io.stderr(`  agent ${log.level}: ${log.message}\n`)
        },
      },
    })
    interrupts.onSignal(() => void session.stop(`interrupted by ${interrupts.signal ?? 'signal'}`))
    io.stderr(`Bench session ${sessionId}: ${sessionDir}\n`)

    const failed = async (error: unknown): Promise<number> => {
      if (interrupts.exitCode !== null) {
        const stop = await session.stop('interrupted')
        io.stderr(`mas bench render: interrupted; game stopped (exit code ${stop.exit.code ?? 'none'}).\n`)
        return interrupts.exitCode
      }
      if (!(error instanceof SessionError)) {
        await session.stop('bench failed')
        throw error
      }
      io.stderr(
        `mas bench render: the session failed (${error.code}): ${error.message}\n` +
          `  session log: ${sessionDir}/session.log\n  game log: ${sessionDir}/game.log\n`,
      )
      await session.stop('bench failed')
      return EXIT_FAILURE
    }

    let ready: SessionReady
    let entries: readonly InventoryEntry[]
    let enumerationMs: number
    try {
      ready = await session.start()
      const { maxCanvas } = ready.hello.capabilities
      if (size * supersample > maxCanvas) {
        await session.stop('bench settings too large')
        throw new Error(
          `${size} px × supersample ${supersample} = ${size * supersample} px exceeds the largest render target of the agent (maxCanvas ${maxCanvas} px); choose a smaller --size or --supersample`,
        )
      }
      io.stderr(`Listing the ${elements} of Minecraft ${version}...\n`)
      const enumerationStart = performance.now()
      entries = sampleOrder(await session.enumerate({ kinds: [ENTRY_KIND[render]], includeVariants: true }), render)
      enumerationMs = performance.now() - enumerationStart
    } catch (error) {
      return await failed(error)
    }
    if (entries.length === 0) {
      await session.stop('nothing to render')
      throw new Error(`the game listed no ${render === 'inventory' ? 'item' : 'entity'} for Minecraft ${version}`)
    }

    const settings = { ...DEFAULT_RENDER_SETTINGS, size, supersample }
    const bodyFor = (index: number): RenderBody => {
      const entry = entries[index % entries.length] as InventoryEntry
      const job = `b-${String(index + 1).padStart(6, '0')}`
      return renderBodyFor({ job, render, entry, file: sessionImagePath(render, entry.id, entry.variant) }, settings)
    }

    io.stderr(`Rendering ${count} ${image}s, ${MAX_OUTSTANDING_JOBS} in flight...\n`)
    const answeredAt: number[] = []
    const outcomes: RenderOutcome[] = []
    let inFlight = 0
    let next = 0
    let lastPrinted = performance.now()
    const startedAt = performance.now()
    rendering = true
    try {
      await new Promise<void>((resolve, reject) => {
        const pump = () => {
          while (next < count && inFlight < MAX_OUTSTANDING_JOBS) {
            const body = bodyFor(next++)
            inFlight++
            let answer: Promise<RenderOutcome>
            try {
              answer = session.render(body)
            } catch (error) {
              reject(error instanceof Error ? error : new Error(String(error)))
              return
            }
            answer.then((outcome) => {
              inFlight--
              answered++
              answeredAt.push(performance.now())
              outcomes.push(outcome)
              const at = performance.now()
              if (at - lastPrinted >= 5000) {
                lastPrinted = at
                io.stderr(`  ${answered}/${count} answered, ${(answered / ((at - startedAt) / 1000)).toFixed(1)}/s\n`)
              }
              if (answered === count) resolve()
              else pump()
            }, reject)
          }
        }
        pump()
      })
    } catch (error) {
      rendering = false
      return await failed(error)
    }
    rendering = false
    const stopStart = performance.now()
    const stop = await session.stop('bench finished')
    const stopMs = performance.now() - stopStart
    if (interrupts.exitCode !== null) return interrupts.exitCode

    const figures = benchFigures({ count, startedAt, answeredAt, outcomes, heartbeats })
    const report: BenchRender = {
      schema: CLI_OUTPUT_SCHEMA_VERSION,
      version,
      sessionId,
      sessionDir,
      render,
      settings: { size, supersample },
      inFlight: MAX_OUTSTANDING_JOBS,
      sample: {
        requested: count,
        enumerated: entries.length,
        jobs: outcomes.length,
        distinctTargets: Math.min(count, entries.length),
      },
      rendered: figures.rendered,
      failures: figures.failures,
      durations: {
        prepareMs: Math.round(game.prepareMs),
        readyMs: Math.round(ready.durations.totalMs),
        enumerationMs: Math.round(enumerationMs),
        renderMs: Math.round(figures.renderMs),
        stopMs: Math.round(stopMs),
      },
      rate: figures.rate,
      jobMs: figures.jobMs,
      memory: figures.memory,
      budget: {
        perSecond: RATE_BUDGETS[render],
        met:
          size === 512 && supersample === 4 && figures.rate.steady !== null
            ? figures.rate.steady >= RATE_BUDGETS[render]
            : null,
      },
      stop: { clean: stop.clean, exitCode: stop.exit.code },
    }
    if (json) printJson(io, BenchRenderSchema, report)
    else printBench(ctx, report)
    if (figures.rendered === 0) {
      io.stderr(`mas bench render: no ${image} was rendered; see ${sessionDir}/session.log\n`)
      return EXIT_FAILURE
    }
    if (!stop.clean) {
      io.stderr(`mas bench render: the game did not stop cleanly; see ${sessionDir}/session.log\n`)
      return EXIT_FAILURE
    }
    return EXIT_OK
  } catch (error) {
    if (interrupts.exitCode !== null) {
      io.stderr(`mas bench render: interrupted (${describeError(error)}).\n`)
      return interrupts.exitCode
    }
    throw error
  } finally {
    interrupts.dispose()
  }
}

export async function benchCommand(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const [sub, ...rest] = args
  if (sub === '--help' || sub === '-h') {
    ctx.io.stdout(BENCH_USAGE)
    return EXIT_OK
  }
  if (sub === 'render') return benchRender(ctx, rest)
  throw new UsageError(sub === undefined ? 'missing sub-command' : `unknown sub-command "${sub}"`, BENCH_USAGE)
}
