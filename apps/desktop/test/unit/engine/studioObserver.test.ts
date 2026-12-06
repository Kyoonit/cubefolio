// The studio observer alone (wave U3, D-157): the stages it reports for a run that succeeds, fails,
// is stopped or stages nothing, the integration and export that follow, and the tiles of the feed
// (seq, render, category, source). Driven by hand: no engine, no game.
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { assetKey, DEFAULT_COLLECTION_PROFILE } from '@mas/contracts'
import { StudioSnapshotSchema, type StudioSnapshot } from '@mas/contracts/ipc'
import { planRender, renderRequestFor, type RenderBody, type RenderOutcome, type WorkflowProgress } from '@mas/core'
import { FAKE_ENTRIES } from '@mas/core/testing'
import { beforeEach, describe, expect, test } from 'vitest'
import { StudioObserver, type GameRun } from '../../../src/engine/studioObserver.ts'

const VERSION = '26.2'
let collectionDir: string
let sent: StudioSnapshot[]
let logged: string[]
let observer: StudioObserver

beforeEach(async () => {
  collectionDir = await mkdtemp(path.join(tmpdir(), 'cubefolio-studio-test-'))
  sent = []
  logged = []
  observer = new StudioObserver({
    emit: (snapshot) => sent.push(StudioSnapshotSchema.parse(snapshot)),
    now: () => new Date('2026-12-04T10:00:00Z'),
    log: (message, detail) => logged.push(`${message}: ${String(detail)}`),
    intervalMs: 0,
  })
})

function begin(kind: 'generate' | 'preview' | 'regenerate' = 'generate', hasKeptOutputs = false): GameRun {
  return observer.begin({
    operationId: 'op-test-0001',
    kind,
    collectionId: 'blocks',
    version: VERSION,
    collectionDir,
    profile: DEFAULT_COLLECTION_PROFILE,
    hasKeptOutputs,
  })
}

function stage(run: GameRun, name: WorkflowProgress['stage'], done = 0, total = 0): void {
  const render =
    name === 'rendering' || name === 'enumerating'
      ? {
          phase: 'rendering' as const,
          attempt: 1,
          total,
          done,
          rendered: done,
          failed: 0,
          noVisual: 0,
          quarantined: 0,
          current: null,
          ratePerSecond: null,
          agentMemoryMb: null,
        }
      : undefined
  run.env({ generator: { name: 'cubefolio-test', version: '1.0.0' } }).onProgress?.({
    collection: 'blocks',
    stage: name,
    ...(render === undefined ? {} : { render }),
  })
}

const stagesNow = () => observer.snapshot().stages

/** The jobs a first generation of FAKE_ENTRIES renders, as the agent receives them. */
function jobs(): RenderBody[] {
  return planRender(renderRequestFor(DEFAULT_COLLECTION_PROFILE, VERSION), FAKE_ENTRIES).jobs.map(
    (job, index) =>
      ({
        job: `j-${String(index + 1)}`,
        target: {
          render: job.render,
          id: job.entry.id,
          ...(job.entry.variant === null ? {} : { variant: job.entry.variant }),
        },
        camera: job.camera,
        out: job.file,
      }) as unknown as RenderBody,
  )
}

const rendered = (job: RenderBody): RenderOutcome =>
  ({ kind: 'rendered', body: { job: job.job, file: job.out } }) as unknown as RenderOutcome
const failed = (job: RenderBody): RenderOutcome =>
  ({
    kind: 'failed',
    body: { job: job.job, code: 'empty_render', message: 'nothing drawn' },
  }) as unknown as RenderOutcome

const settle = () => new Promise((resolve) => setTimeout(resolve, 50))

describe('studio stages (D-157)', () => {
  test('a successful run: render, then check, then integrate and export reported by the operations after it', () => {
    expect(observer.snapshot().stages).toBeNull()
    const run = begin('generate', true)
    expect(stagesNow()).toEqual({ render: 'pending', check: 'pending', integrate: 'pending', export: 'pending' })
    stage(run, 'opening')
    expect(stagesNow()?.render).toBe('pending')
    stage(run, 'rendering')
    expect(stagesNow()).toEqual({ render: 'running', check: 'pending', integrate: 'pending', export: 'pending' })
    stage(run, 'planning')
    stage(run, 'comparing')
    expect(stagesNow()).toEqual({ render: 'done', check: 'running', integrate: 'pending', export: 'pending' })
    stage(run, 'staging')
    stage(run, 'reporting')
    run.staged(true)
    run.finish(null, false)
    expect(stagesNow()).toEqual({ render: 'done', check: 'done', integrate: 'pending', export: 'pending' })

    observer.followUp('other', 'integrate', 'running')
    expect(stagesNow()?.integrate).toBe('pending')
    observer.followUp('blocks', 'integrate', 'running')
    expect(stagesNow()?.integrate).toBe('running')
    observer.followUp('blocks', 'integrate', 'done')
    observer.followUp('blocks', 'export', 'running')
    expect(stagesNow()).toEqual({ render: 'done', check: 'done', integrate: 'done', export: 'running' })
    observer.followUp('blocks', 'export', 'done')
    expect(stagesNow()).toEqual({ render: 'done', check: 'done', integrate: 'done', export: 'done' })
    // Every snapshot was sent and matched the contract (parsed in emit).
    expect(logged).toEqual([])
    expect(sent.length).toBeGreaterThan(5)
  })

  test('the export stage is none when the collection keeps no output', () => {
    const run = begin('preview', false)
    stage(run, 'enumerating')
    expect(stagesNow()?.render).toBe('running')
    stage(run, 'rendering')
    stage(run, 'comparing')
    run.staged(true)
    run.finish(null, false)
    expect(stagesNow()).toEqual({ render: 'done', check: 'done', integrate: 'pending', export: 'none' })
    observer.followUp('blocks', 'integrate', 'running')
    observer.followUp('blocks', 'integrate', 'done')
    observer.followUp('blocks', 'export', 'none')
    expect(stagesNow()).toEqual({ render: 'done', check: 'done', integrate: 'done', export: 'none' })
  })

  test('a preview that staged nothing: nothing to integrate nor export, and later reports are ignored', () => {
    const run = begin('preview', true)
    stage(run, 'rendering')
    stage(run, 'comparing')
    run.staged(false)
    run.finish(null, false)
    expect(stagesNow()).toEqual({ render: 'done', check: 'done', integrate: 'none', export: 'none' })
    observer.followUp('blocks', 'integrate', 'running')
    observer.followUp('blocks', 'export', 'running')
    expect(stagesNow()).toEqual({ render: 'done', check: 'done', integrate: 'none', export: 'none' })
  })

  test('a failure marks the running stage failed and the later ones none', () => {
    const run = begin('generate', true)
    stage(run, 'rendering')
    run.finish(new Error('the game closed'), false)
    expect(stagesNow()).toEqual({ render: 'failed', check: 'none', integrate: 'none', export: 'none' })
    expect(observer.snapshot().state).toBe('error')

    const second = begin('generate', true)
    stage(second, 'rendering')
    stage(second, 'comparing')
    second.finish(new Error('a check failed'), false)
    expect(stagesNow()).toEqual({ render: 'done', check: 'failed', integrate: 'none', export: 'none' })
  })

  test('a failure before the game rendered (download, launch) fails the render stage', () => {
    const run = begin('regenerate', false)
    run.finish(new Error('download failed'), false)
    expect(stagesNow()).toEqual({ render: 'failed', check: 'none', integrate: 'none', export: 'none' })
  })

  test('a stopped run: the stage that ran goes back to pending, the later ones keep their value', () => {
    const run = begin('generate', true)
    run.watcher('session-1', path.join(collectionDir, 'session-1'), 1)
    stage(run, 'rendering')
    run.finish(new Error('cancelled'), true)
    expect(stagesNow()).toEqual({ render: 'pending', check: 'pending', integrate: 'pending', export: 'pending' })
    expect(observer.snapshot().state).toBe('stopped')
    expect(observer.snapshot().resumable).toEqual({ collectionId: 'blocks', kind: 'generate' })
    // Nothing was staged by it: an integration reported now does not belong to it.
    observer.followUp('blocks', 'integrate', 'running')
    expect(stagesNow()?.integrate).toBe('pending')

    const second = begin('preview', false)
    stage(second, 'rendering')
    stage(second, 'comparing')
    second.finish(new Error('interrupted'), true)
    expect(stagesNow()).toEqual({ render: 'done', check: 'pending', integrate: 'pending', export: 'none' })
  })

  test('a new run starts its stages again', () => {
    const run = begin('generate', false)
    stage(run, 'rendering')
    run.finish(new Error('x'), false)
    begin('preview', true)
    expect(stagesNow()).toEqual({ render: 'pending', check: 'pending', integrate: 'pending', export: 'pending' })
  })
})

describe('tiles of the feed and progress of a first generation', () => {
  test('tiles carry an increasing seq, their render, their category and their source; byRender and byCategory count the jobs', async () => {
    const run = begin('generate')
    const watch = run.watcher('session-1', path.join(collectionDir, 'session-1'), 1)
    stage(run, 'rendering', 0, 9)
    watch.events.onState?.('ready')
    watch.enumerated(FAKE_ENTRIES)
    await settle()
    const all = jobs()
    expect(all.length).toBeGreaterThan(4)
    // One failure among the answers: it takes a seq, it shows no tile.
    all.forEach((job, index) => watch.answered(job, index === 2 ? failed(job) : rendered(job)))
    stage(run, 'rendering', all.length, all.length)

    const snapshot = observer.snapshot()
    expect(StudioSnapshotSchema.safeParse(snapshot).success).toBe(true)
    const seqs = snapshot.recent.map((tile) => tile.seq)
    expect(seqs).toEqual([...seqs].sort((a, b) => b - a))
    expect(seqs).not.toContain(3)
    expect(Math.max(...seqs)).toBe(all.length)
    for (const tile of snapshot.recent) {
      expect(tile.source).toBe('vanilla')
      expect(tile.category).not.toBeNull()
      expect(tile.key.startsWith(`${tile.render}/`)).toBe(true)
    }
    const progress = snapshot.progress
    expect(progress).not.toBeNull()
    const totalByRender = progress?.byRender.reduce((sum, part) => sum + (part.total ?? 0), 0)
    const totalByCategory = progress?.byCategory.reduce((sum, part) => sum + (part.total ?? 0), 0)
    expect(totalByRender).toBe(all.length)
    expect(totalByCategory).toBe(all.length)
    expect(progress?.byRender.every((part) => part.done === part.total)).toBe(true)
  })

  // Wave U6A (D-157, D-211): a collection rendered with resource packs says so on its tiles.
  test('tiles of a collection with resource packs say they come from the game with its packs', () => {
    const run = observer.begin({
      operationId: 'op-test-0002',
      kind: 'preview',
      collectionId: 'crisp',
      version: VERSION,
      collectionDir,
      profile: {
        ...DEFAULT_COLLECTION_PROFILE,
        resourcePacks: [{ sha256: 'a'.repeat(64), name: 'Crisp', allowIncompatible: false }],
      },
    })
    const watch = run.watcher('session-2', path.join(collectionDir, 'session-2'), 1)
    stage(run, 'rendering', 0, 1)
    const first = jobs()[0] as RenderBody
    watch.answered(first, rendered(first))
    const snapshot = observer.snapshot()
    expect(StudioSnapshotSchema.safeParse(snapshot).success).toBe(true)
    expect(snapshot.recent.map((tile) => tile.source)).toEqual(['resource-packs'])
  })

  test('tiles answered before the targets were known learn their category once they are', async () => {
    const run = begin('generate')
    const watch = run.watcher('session-1', path.join(collectionDir, 'session-1'), 1)
    stage(run, 'rendering', 0, 9)
    const first = jobs()[0] as RenderBody
    watch.answered(first, rendered(first))
    expect(observer.snapshot().recent[0]?.category).toBeNull()
    watch.enumerated(FAKE_ENTRIES)
    await settle()
    const tile = observer.snapshot().recent[0]
    const job = first.target
    expect(tile?.key).toBe(assetKey(job.render, job.id, job.variant ?? null, first.camera))
    expect(tile?.category).not.toBeNull()
  })

  test('an update never counts its enumeration: without its plan, no progress by type is invented', async () => {
    const run = begin('preview')
    const watch = run.watcher('session-1', path.join(collectionDir, 'session-1'), 1)
    stage(run, 'enumerating', 0, 0)
    watch.enumerated(FAKE_ENTRIES)
    stage(run, 'rendering', 0, 3)
    watch.enumerated(FAKE_ENTRIES)
    await settle()
    expect(observer.snapshot().progress?.byRender).toEqual([])
  })

  test('at most STUDIO_RECENT_MAX tiles are kept', () => {
    const run = begin('generate')
    const watch = run.watcher('session-1', path.join(collectionDir, 'session-1'), 1)
    stage(run, 'rendering', 0, 100)
    const job = jobs()[0] as RenderBody
    for (let i = 0; i < 30; i++) watch.answered(job, rendered(job))
    const recent = observer.snapshot().recent
    expect(recent).toHaveLength(24)
    expect(recent[0]?.seq).toBe(30)
  })
})
