// The live render feed of the Rendering Studio (wave U3, D-157, D-156): which tiles of a snapshot
// are new, the entry rhythm from the measured rate, the stages, the sources, the reduced-motion
// decision, and the simulated studio that feeds the development pages (seq, render, category,
// source, stages, answers spread over time at a measured rate, at most STUDIO_RECENT_MAX tiles).
import { readFileSync } from 'node:fs'
import { IMAGE_SOURCES, IPC_EVENTS, STUDIO_RECENT_MAX, type StudioSnapshot } from '@mas/contracts/ipc'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  EMPTY_FEED,
  entrySpacingMs,
  FEED_SNAPSHOT_INTERVAL_MS,
  feedMotion,
  feedSources,
  newTiles,
  nextFeed,
  stageViews,
  type RecentTile,
} from '../../src/renderer/screens/studio/feedLogic.ts'
import { overallView } from '../../src/renderer/screens/studio/studioLogic.ts'
import { reduceMotionWanted } from '../../src/renderer/styles/motion.ts'
import { createSimulatedEngine } from '../../src/renderer/testing/simulatedEngine.ts'
import { SIM_STUDIO_INTERVAL_MS, SimStudio, type StudioJob } from '../../src/renderer/testing/simulatedStudio.ts'

const AT = '2026-12-04T10:00:00.000Z'

/** The strings of the studio (studio.json), read as the window ships them. */
const studioStrings = (): { source: Record<string, unknown> } =>
  JSON.parse(readFileSync(new URL('../../src/renderer/i18n/locales/en/studio.json', import.meta.url), 'utf8')) as {
    source: Record<string, unknown>
  }

function tile(seq: number, sessionId = 'render-1'): RecentTile {
  return {
    key: `inventory/minecraft:item_${String(seq)}`,
    sessionId,
    file: `renders/item_${String(seq)}.png`,
    at: AT,
    seq,
    render: 'inventory',
    category: 'items',
    source: 'vanilla',
  }
}

/** Newest first, as the snapshot lists them. */
const recentOf = (from: number, to: number, sessionId = 'render-1'): RecentTile[] => {
  const tiles: RecentTile[] = []
  for (let seq = to; seq >= from; seq -= 1) tiles.push(tile(seq, sessionId))
  return tiles
}

const MOVING = { motion: true, ratePerSecond: null }

describe('feed: new tiles and their entry', () => {
  it('lists the tiles newer than the largest seq seen, oldest first', () => {
    expect(newTiles(recentOf(1, 6), 4).map((item) => item.seq)).toEqual([5, 6])
    expect(newTiles(recentOf(1, 3), 3)).toEqual([])
  })

  it('shows the tiles of the first snapshot in place, without motion', () => {
    const feed = nextFeed(EMPTY_FEED, { sessionId: 'render-1', recent: recentOf(1, 5) }, MOVING)
    expect(feed.started).toBe(true)
    expect(feed.maxSeq).toBe(5)
    expect(feed.tiles.map((item) => item.enterDelayMs)).toEqual([null, null, null, null, null])
  })

  it('lets only the tiles with a new seq enter, spread over the snapshot interval, newest last', () => {
    const first = nextFeed(EMPTY_FEED, { sessionId: 'render-1', recent: recentOf(1, 5) }, MOVING)
    const second = nextFeed(first, { sessionId: 'render-1', recent: recentOf(1, 9) }, MOVING)
    const delays = new Map(second.tiles.map((item) => [item.seq, item.enterDelayMs]))
    expect([6, 7, 8, 9].map((seq) => delays.get(seq))).toEqual([0, 63, 125, 188])
    expect([1, 2, 3, 4, 5].map((seq) => delays.get(seq))).toEqual([null, null, null, null, null])
    expect(second.maxSeq).toBe(9)
  })

  it('keeps the entry of a tile already shown while motion lasts, and drops every entry without motion', () => {
    const first = nextFeed(EMPTY_FEED, { sessionId: 'render-1', recent: recentOf(1, 2) }, MOVING)
    const second = nextFeed(first, { sessionId: 'render-1', recent: recentOf(1, 4) }, MOVING)
    const third = nextFeed(second, { sessionId: 'render-1', recent: recentOf(1, 4) }, MOVING)
    expect(third.tiles).toEqual(second.tiles)
    const still = nextFeed(second, { sessionId: 'render-1', recent: recentOf(1, 6) }, { ...MOVING, motion: false })
    expect(still.tiles.every((item) => item.enterDelayMs === null)).toBe(true)
    expect(still.maxSeq).toBe(6)
  })

  it('never invents a tile: an unchanged snapshot adds nothing', () => {
    const first = nextFeed(EMPTY_FEED, { sessionId: 'render-1', recent: recentOf(1, 3) }, MOVING)
    const again = nextFeed(first, { sessionId: 'render-1', recent: recentOf(1, 3) }, MOVING)
    expect(again.tiles.map((item) => item.id)).toEqual(first.tiles.map((item) => item.id))
    expect(again.tiles.every((item) => item.enterDelayMs === null)).toBe(true)
  })

  it('starts again from zero for a new run, whose tiles enter', () => {
    const first = nextFeed(EMPTY_FEED, { sessionId: 'render-1', recent: recentOf(30, 40) }, MOVING)
    const next = nextFeed(first, { sessionId: 'render-2', recent: recentOf(1, 2, 'render-2') }, MOVING)
    expect(next.maxSeq).toBe(2)
    expect(next.tiles.map((item) => item.enterDelayMs)).toEqual([125, 0])
  })

  it('keeps at most STUDIO_RECENT_MAX tiles', () => {
    const feed = nextFeed(EMPTY_FEED, { sessionId: 'render-1', recent: recentOf(1, 40) }, MOVING)
    expect(feed.tiles).toHaveLength(STUDIO_RECENT_MAX)
    expect(feed.tiles[0]?.seq).toBe(40)
  })
})

describe('feed: rhythm from the measured rate', () => {
  it('spreads the tiles over the snapshot interval when the rate is unknown', () => {
    expect(FEED_SNAPSHOT_INTERVAL_MS).toBe(250)
    expect(entrySpacingMs(0, null)).toBe(0)
    expect(entrySpacingMs(1, 40)).toBe(0)
    expect(entrySpacingMs(5, null)).toBe(50)
  })

  it('follows one answer every 1 / rate seconds, never past the interval', () => {
    expect(entrySpacingMs(2, 20)).toBe(50) // 1 / 20 s, the two entries end within 250 ms
    expect(entrySpacingMs(10, 2)).toBe(25) // a slow rate would overrun the interval: capped
    expect(entrySpacingMs(4, 0)).toBe(62.5) // a rate of zero says nothing: the interval
  })
})

describe('feed: motion', () => {
  it('moves only while the client renders and motion is wanted', () => {
    expect(feedMotion('rendering', false)).toBe(true)
    expect(feedMotion('rendering', true)).toBe(false)
    for (const state of ['stopped', 'preparing', 'starting', 'ready', 'stopping', 'error'] as const) {
      expect(feedMotion(state, false)).toBe(false)
    }
  })

  it('reduces motion for the setting or for the system', () => {
    expect(reduceMotionWanted(undefined, false)).toBe(false)
    expect(reduceMotionWanted(false, false)).toBe(false)
    expect(reduceMotionWanted(true, false)).toBe(true)
    expect(reduceMotionWanted(false, true)).toBe(true)
    expect(reduceMotionWanted(undefined, true)).toBe(true)
  })
})

describe('feed: stages, sources and counters', () => {
  it('lists the four stages in order with their badge', () => {
    expect(stageViews(null)).toEqual([])
    const views = stageViews({ render: 'done', check: 'running', integrate: 'pending', export: 'none' })
    expect(views.map((view) => [view.stage, view.state, view.badge])).toEqual([
      ['render', 'done', 'ok'],
      ['check', 'running', 'running'],
      ['integrate', 'pending', 'idle'],
      ['export', 'none', 'idle'],
    ])
    expect(stageViews({ render: 'failed', check: 'none', integrate: 'none', export: 'none' })[0]?.badge).toBe('error')
  })

  it('names the sources of the tiles shown', () => {
    expect(feedSources([])).toEqual([])
    expect(feedSources(recentOf(1, 3))).toEqual(['vanilla'])
    // Wave U6A: a collection rendered with resource packs; each source has its words.
    const packed = recentOf(4, 5).map((item): RecentTile => ({ ...item, source: 'resource-packs' }))
    expect(feedSources(packed)).toEqual(['resource-packs'])
    expect(feedSources([...packed, ...recentOf(1, 3)])).toEqual(['vanilla', 'resource-packs'])
    const studio = studioStrings()
    for (const source of IMAGE_SOURCES) expect(typeof studio.source[source], source).toBe('string')
  })

  it('counts planned, rendered, failed, remaining, rate and time left', () => {
    const view = overallView({
      total: 100,
      done: 40,
      rendered: 37,
      failed: 3,
      ratePerSecond: 20,
      etaSeconds: 3,
      byRender: [],
      byCategory: [],
    })
    expect(view).toMatchObject({ total: 100, done: 40, rendered: 37, failed: 3, remaining: 60, ratePerSecond: 20 })
    expect(view?.etaMs).toBe(3000)
  })
})

// ---- the simulated studio

function jobs(count: number): StudioJob[] {
  return Array.from({ length: count }, (_, index) => ({
    key: `${index % 3 === 0 ? 'blockstate' : 'inventory'}/minecraft:element_${String(index)}`,
    render: index % 3 === 0 ? ('blockstate' as const) : ('inventory' as const),
    category: index % 2 === 0 ? ('items' as const) : ('blocks' as const),
    path: `element_${String(index)}.png`,
    failure: index === 7 ? { code: 'render-timeout', message: 'The agent did not answer in time.' } : null,
  }))
}

describe('simulated studio', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(AT))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  function started(count: number) {
    const emitted: StudioSnapshot[] = []
    const studio = new SimStudio(AT, (snapshot) => emitted.push(snapshot))
    studio.begin(
      {
        operation: { id: 'op-generate-1', kind: 'generate', collectionId: 'vanilla-current' },
        sessionId: 'render-1',
        version: '26.3',
        family: 'fabric-26',
        jobs: jobs(count),
      },
      AT,
    )
    return { studio, emitted }
  }

  const iso = (): string => new Date(Date.now()).toISOString()

  it('carries stages from the start, every snapshot valid against the contract', () => {
    const { studio, emitted } = started(10)
    expect(studio.snapshot().stages).toEqual({
      render: 'pending',
      check: 'pending',
      integrate: 'pending',
      export: 'none',
    })
    studio.step('planning', null, iso())
    expect(studio.snapshot().stages?.render).toBe('running')
    for (const snapshot of emitted) {
      const checked = IPC_EVENTS['studio.updated'].safeParse(snapshot)
      expect(checked.success, JSON.stringify(checked.error?.issues)).toBe(true)
    }
  })

  it('spreads the answers of a step until the next one, a snapshot every 250 ms, at a measured rate', () => {
    const { studio, emitted } = started(400)
    studio.step('planning', null, iso())
    studio.step('rendering', { done: 0, total: 400, unit: 'elements' }, iso())
    vi.advanceTimersByTime(1000)
    studio.step('rendering', { done: 50, total: 400, unit: 'elements' }, iso())
    expect(studio.snapshot().progress?.done).toBe(0)
    const before = emitted.length
    vi.advanceTimersByTime(SIM_STUDIO_INTERVAL_MS)
    const quarter = studio.snapshot().progress?.done ?? 0
    expect(quarter).toBeGreaterThan(0)
    expect(quarter).toBeLessThan(50)
    vi.advanceTimersByTime(1000)
    expect(studio.snapshot().progress?.done).toBe(50)
    expect(emitted.length - before).toBe(4)
    // Steps every second, 50 answers each: the rate measured over the last seconds is about 50.
    studio.step('rendering', { done: 100, total: 400, unit: 'elements' }, iso())
    vi.advanceTimersByTime(1000)
    studio.step('rendering', { done: 150, total: 400, unit: 'elements' }, iso())
    vi.advanceTimersByTime(1000)
    expect(studio.snapshot().progress?.done).toBe(150)
    const rate = studio.snapshot().progress?.ratePerSecond ?? 0
    expect(rate).toBeGreaterThan(40)
    expect(rate).toBeLessThanOrEqual(60)
    expect(studio.snapshot().progress?.etaSeconds).toBe(Math.ceil(250 / rate))
    for (const snapshot of emitted) expect(IPC_EVENTS['studio.updated'].safeParse(snapshot).success).toBe(true)
  })

  it('numbers the answers, gives each tile its render, category and source, keeps at most 24', () => {
    const { studio } = started(60)
    studio.step('rendering', { done: 0, total: 60, unit: 'elements' }, iso())
    vi.advanceTimersByTime(500)
    studio.step('rendering', { done: 60, total: 60, unit: 'elements' }, iso())
    vi.advanceTimersByTime(2000)
    const snapshot = studio.snapshot()
    expect(snapshot.recent).toHaveLength(STUDIO_RECENT_MAX)
    expect(snapshot.recent[0]).toMatchObject({ seq: 60, render: 'inventory', category: 'blocks', source: 'vanilla' })
    const seqs = snapshot.recent.map((item) => item.seq)
    expect(seqs).toEqual([...seqs].sort((a, b) => b - a))
    expect(snapshot.progress?.failed).toBe(1)
    expect(snapshot.progress?.byRender).toEqual([
      { render: 'blockstate', done: 20, total: 20 },
      { render: 'inventory', done: 40, total: 40 },
    ])
    expect(snapshot.progress?.byCategory).toEqual([
      { category: 'items', done: 30, total: 30 },
      { category: 'blocks', done: 30, total: 30 },
    ])
  })

  it('the failed answer keeps its number: no tile for it, the next tile carries the next seq', () => {
    const { studio } = started(10)
    studio.step('rendering', { done: 0, total: 10, unit: 'elements' }, iso())
    studio.step('staging', null, iso())
    const seqs = studio.snapshot().recent.map((item) => item.seq)
    expect(seqs).not.toContain(8) // job 7 (seq 8) failed
    expect(seqs).toContain(9)
  })

  it('moves the stages as the run goes: check, then integrate waiting; a failure stops the later ones', () => {
    const { studio } = started(5)
    studio.step('rendering', { done: 0, total: 5, unit: 'elements' }, iso())
    studio.step('staging', null, iso())
    expect(studio.snapshot().stages).toEqual({ render: 'done', check: 'running', integrate: 'pending', export: 'none' })
    studio.end({ state: 'succeeded' }, iso())
    expect(studio.snapshot().stages).toEqual({ render: 'done', check: 'done', integrate: 'pending', export: 'none' })
    studio.followUp('vanilla-current', 'integrate', 'running', iso())
    studio.followUp('another', 'integrate', 'failed', iso())
    expect(studio.snapshot().stages?.integrate).toBe('running')
    studio.followUp('vanilla-current', 'integrate', 'done', iso())
    expect(studio.snapshot().stages?.integrate).toBe('done')

    const failing = started(5).studio
    failing.step('rendering', { done: 0, total: 5, unit: 'elements' }, iso())
    failing.end({ state: 'failed', error: { code: 'client-crashed', message: 'The game closed.' } }, iso())
    expect(failing.snapshot().stages).toEqual({ render: 'failed', check: 'none', integrate: 'none', export: 'none' })

    const stopped = started(5).studio
    stopped.step('rendering', { done: 0, total: 5, unit: 'elements' }, iso())
    stopped.end({ state: 'cancelled' }, iso())
    expect(stopped.snapshot().stages).toEqual({
      render: 'pending',
      check: 'pending',
      integrate: 'pending',
      export: 'none',
    })
  })

  it('stops spreading answers when the run ends', () => {
    const { studio, emitted } = started(100)
    studio.step('rendering', { done: 0, total: 100, unit: 'elements' }, iso())
    vi.advanceTimersByTime(1000)
    studio.step('rendering', { done: 50, total: 100, unit: 'elements' }, iso())
    studio.end({ state: 'cancelled' }, iso())
    const count = emitted.length
    vi.advanceTimersByTime(5000)
    expect(emitted.length).toBe(count)
  })
})

describe('scenario "rendering"', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('renders from the start, tiles arriving at a steady rate, every event valid', () => {
    const engine = createSimulatedEngine({ scenario: 'rendering', stepMs: 1000 })
    const snapshots: StudioSnapshot[] = []
    engine.on('studio.updated', (payload) => snapshots.push(payload as StudioSnapshot))
    vi.advanceTimersByTime(12_000)
    const rendering = snapshots.filter((snapshot) => snapshot.state === 'rendering')
    expect(rendering.length).toBeGreaterThan(8)
    const last = rendering.at(-1)
    expect(last?.progress?.total).toBeGreaterThan(200)
    expect(last?.recent.length).toBe(STUDIO_RECENT_MAX)
    expect(last?.progress?.ratePerSecond).not.toBeNull()
    expect(last?.stages?.render).toBe('running')
    // Steady: the answers grow at every snapshot of the render once it started.
    const dones = rendering.map((snapshot) => snapshot.progress?.done ?? 0).filter((done) => done > 0)
    for (let i = 1; i < dones.length; i += 1) expect(dones[i]).toBeGreaterThanOrEqual(dones[i - 1] ?? 0)
    expect(engine.defects).toEqual([])
    engine.dispose()
  })
})
