// The window side of wave U7 (lot W1): the comparator of two versions (D-236: its pair, what it
// downloads, why it is not offered, its filters and pages), Settings › Cache with the shared render
// cache (D-235), the line of an update review that says the use of that cache, and the simulated
// engine that plays them on the development pages.
import { VersionsDiffSchema, type VersionsDiffFile, type VersionSupport } from '@mas/contracts'
import {
  IPC_COMMANDS,
  type CacheDetail,
  type IpcCommandName,
  type IpcPayload,
  type IpcResult,
  type OperationSnapshot,
} from '@mas/contracts/ipc'
import { afterEach, describe, expect, it } from 'vitest'
import {
  compareBlock,
  currentCompare,
  defaultPair,
  fileCounts,
  filesPage,
  filterFiles,
  isReversed,
  missingOf,
  NO_FILTERS,
  swapped,
} from '../../src/renderer/screens/versions/compareLogic.ts'
import { CACHE_BUSY_KINDS } from '../../src/renderer/screens/versions/versionsLogic.ts'
import {
  EMPTY_CHOICE,
  rendersLocked,
  selectionLocked,
  togglePart,
} from '../../src/renderer/screens/settings/settingsLogic.ts'
import { cacheUseLine, isCachedEntry, previewCacheUse } from '../../src/renderer/screens/updates/updatesLogic.ts'
import { operationRoute } from '../../src/renderer/screens/dashboard/dashboardLinks.ts'
import { operationTarget } from '../../src/renderer/shell/operationText.ts'
import { type VersionRow } from '../../src/renderer/state/versionsStore.ts'
import { UNCOMPARABLE_VERSION, versionsDiffOf } from '../../src/renderer/testing/simulatedAssetChanges.ts'
import { createSimulatedEngine, type SimulatedEngine } from '../../src/renderer/testing/simulatedEngine.ts'

const SUPPORTED: VersionSupport = {
  status: 'supported',
  reason: null,
  coverage: ['inventory', 'blockstate', 'entity'],
  detail: null,
}

function row(id: string, day: number, patch: Partial<VersionRow> = {}): VersionRow {
  return {
    id,
    type: 'release',
    releaseTime: new Date(Date.UTC(2026, 0, day)).toISOString(),
    series: id.split('-')[0] ?? id,
    family: 'fabric-26',
    supported: true,
    support: SUPPORTED,
    previous: null,
    changes: null,
    install: 'absent',
    javaComponent: null,
    bytes: null,
    collections: [],
    latestRelease: false,
    latestSnapshot: false,
    ...patch,
  }
}

const ROWS = [
  row('26.4-snapshot-1', 30, { type: 'snapshot' }),
  row('26.3', 20, { install: 'complete', bytes: 400 }),
  row('26.2', 10),
  row('26.1', 5, { bytes: 12 }),
]

const op = (kind: OperationSnapshot['kind'], id: string, state: OperationSnapshot['state'] = 'running') =>
  ({
    kind,
    id,
    collectionId: null,
    state,
    stage: 'preparing',
    progress: null,
    startedAt: '2026-12-01T10:00:00Z',
    updatedAt: '2026-12-01T10:00:00Z',
    finishedAt: state === 'running' ? null : '2026-12-01T10:01:00Z',
    error: null,
    result: null,
  }) as OperationSnapshot

describe('the comparator of two versions (D-236)', () => {
  it('opens on the latest release and the release before it', () => {
    expect(defaultPair(ROWS, '26.3')).toEqual({ older: '26.2', newer: '26.3' })
    expect(defaultPair(ROWS, null)).toEqual({ older: '26.3', newer: '26.4-snapshot-1' })
    // A latest release the catalog does not know falls back to the newest rows.
    expect(defaultPair(ROWS, '9.9')).toEqual({ older: '26.3', newer: '26.4-snapshot-1' })
    expect(defaultPair(ROWS.slice(0, 1), '26.3')).toBeNull()
  })

  it('swaps, says a reversed pair and what it downloads', () => {
    const pair = { older: '26.3', newer: '26.1' }
    expect(isReversed(ROWS, pair)).toBe(true)
    expect(isReversed(ROWS, swapped(pair))).toBe(false)
    // 26.3 is installed and 26.1 has bytes in the store: nothing to download; 26.2 is absent.
    expect(missingOf(ROWS, pair)).toEqual([])
    expect(missingOf(ROWS, { older: '26.2', newer: '26.4-snapshot-1' })).toEqual(['26.2', '26.4-snapshot-1'])
  })

  it('is not offered for the same version, without attestation, during a cleaning, a check or a use', () => {
    const pair = { older: '26.2', newer: '26.3' }
    const context = { licensed: true, active: [] as OperationSnapshot[], inUse: new Set<string>() }
    expect(compareBlock(context, pair)).toBeNull()
    expect(compareBlock(context, { older: '26.3', newer: '26.3' })).toBe('same')
    expect(compareBlock({ ...context, licensed: false }, pair)).toBe('license')
    expect(compareBlock({ ...context, active: [op('cache-clean', 'a')] }, pair)).toBe('cleaning')
    expect(compareBlock({ ...context, active: [op('scan', 'a')] }, pair)).toBe('comparing')
    expect(compareBlock({ ...context, active: [op('compare', 'a')] }, pair)).toBe('comparing')
    expect(compareBlock({ ...context, inUse: new Set(['26.2']) }, pair)).toBe('inUse')
    // A comparison writes the store: no removal from the cache meanwhile.
    expect(CACHE_BUSY_KINDS.has('compare')).toBe(true)
  })

  it('shows the comparison running, else the last one ended unless put away', () => {
    const running = op('compare', 'c2')
    const ended = op('compare', 'c1', 'succeeded')
    expect(currentCompare([running], [ended])?.id).toBe('c2')
    expect(currentCompare([], [op('scan', 's1', 'succeeded'), ended])?.id).toBe('c1')
    expect(currentCompare([], [ended], 'c1')).toBeNull()
  })

  it('filters by change, by dimension and by transparency change, and pages', () => {
    const diff = versionsDiffOf('26.2', '26.3', '2026-12-01T10:00:00Z')
    const files = diff.files
    const counts = fileCounts(files)
    expect(counts.all).toBe(files.length)
    expect(counts.added + counts.modified + counts.removed).toBe(counts.all)
    const only = (keep: (file: VersionsDiffFile) => boolean) => files.filter(keep).length
    expect(filterFiles(files, { ...NO_FILTERS, change: 'removed' })).toHaveLength(counts.removed)
    expect(filterFiles(files, { ...NO_FILTERS, dimensions: true })).toHaveLength(counts.dimensions)
    expect(filterFiles(files, { ...NO_FILTERS, transparency: true })).toHaveLength(counts.transparency)
    expect(filterFiles(files, { change: 'modified', dimensions: true, transparency: true })).toHaveLength(
      only((file) => file.image?.dimensions === 'changed' && file.image.transparency === 'changed'),
    )
    const last = filesPage(files, NO_FILTERS, 10_000)
    expect(last.page).toBe(last.pageCount)
    expect(last.total).toBe(files.length)
    expect(last.items.length).toBeLessThanOrEqual(50)
  })
})

describe('the simulated comparator', () => {
  it('gives a valid, deterministic diff whose files add up to the summary', () => {
    const pairs: [string, string][] = [
      ['26.2', '26.3'],
      ['1.21.11', '26.1'],
      ['26.3', '26.4-snapshot-1'],
      ['1.20.4', '26.3'],
      ['26.1', '26.2'],
    ]
    const classes = new Set<string>()
    for (const [older, newer] of pairs) {
      const diff = VersionsDiffSchema.parse(versionsDiffOf(older, newer, '2026-12-01T10:00:00Z'))
      expect(versionsDiffOf(older, newer, '2026-12-01T10:00:00Z')).toEqual(diff)
      expect(diff.summary.version).toBe(newer)
      expect(diff.summary.against).toBe(older)
      const counts = fileCounts(diff.files)
      expect([counts.added, counts.modified, counts.removed]).toEqual([
        diff.summary.visual.added,
        diff.summary.visual.modified,
        diff.summary.visual.removed,
      ])
      expect(new Set(diff.files.map((file) => file.path)).size).toBe(diff.files.length)
      for (const file of diff.files) expect(file.image !== undefined).toBe(file.path.endsWith('.png'))
      classes.add(diff.summary.class)
    }
    expect(classes.size).toBeGreaterThan(1)
  })
})

// ---- the simulated engine

let engine: SimulatedEngine | null = null
afterEach(() => {
  engine?.dispose()
  engine = null
})

function start(): SimulatedEngine {
  engine = createSimulatedEngine({ scenario: 'populated', stepMs: 1 })
  return engine
}

async function call<C extends IpcCommandName>(sim: SimulatedEngine, command: C, payload: IpcPayload<C>) {
  const envelope = await sim.invoke(command, payload)
  if (!envelope.ok) throw new Error(`${command}: ${envelope.error.code} ${envelope.error.message}`)
  return IPC_COMMANDS[command].result.parse(envelope.result) as IpcResult<C>
}

async function refused<C extends IpcCommandName>(sim: SimulatedEngine, command: C, payload: IpcPayload<C>) {
  const envelope = await sim.invoke(command, payload)
  if (envelope.ok) throw new Error(`${command} was not refused`)
  return envelope.error
}

function ended(sim: SimulatedEngine, operationId: string): Promise<OperationSnapshot> {
  return new Promise((resolve) => {
    const off = sim.on('operation.updated', (payload) => {
      const snapshot = payload as OperationSnapshot
      if (snapshot.id === operationId && snapshot.state !== 'running') {
        off()
        resolve(snapshot)
      }
    })
  })
}

describe('the simulated engine, wave U7', () => {
  it('compares two versions as an operation, refuses what the engine refuses, and fails a broken download', async () => {
    const sim = start()
    expect((await refused(sim, 'versions.compare', { older: '26.3', newer: '26.3' })).code).toBe('invalid-request')
    const { operationId } = await call(sim, 'versions.compare', { older: '26.2', newer: '26.3' })
    const done = ended(sim, operationId)
    expect((await refused(sim, 'versions.compare', { older: '26.1', newer: '26.2' })).code).toBe('busy')
    expect((await refused(sim, 'cache.clean', { selection: { parts: ['store'] }, confirm: true })).code).toBe('busy')
    const snapshot = await done
    expect(snapshot.kind).toBe('compare')
    expect(snapshot.state).toBe('succeeded')
    const result = VersionsDiffSchema.parse(snapshot.result)
    expect(result.summary.against).toBe('26.2')

    const broken = await call(sim, 'versions.compare', { older: '26.3', newer: UNCOMPARABLE_VERSION })
    const failed = await ended(sim, broken.operationId)
    expect(failed.state).toBe('failed')
    expect(failed.error?.message).toContain('fingerprint does not match')
    expect(sim.defects).toEqual([])
  })

  it('reports the shared render cache and cleans it on its own', async () => {
    const sim = start()
    const before: CacheDetail = await call(sim, 'cache.status', {})
    expect(before.renders.buckets).toBeGreaterThan(0)
    expect(before.renders.locked).toBe(false)
    const part = before.status.parts.find((item) => item.part === 'renders')
    expect(part?.bytes).toBe(before.renders.bytes)
    const { operationId } = await call(sim, 'cache.clean', { selection: { parts: ['renders'] }, confirm: true })
    const snapshot = await ended(sim, operationId)
    expect(snapshot.state).toBe('succeeded')
    const after: CacheDetail = await call(sim, 'cache.status', {})
    expect(after.renders).toMatchObject({ buckets: 0, entries: 0, images: 0, bytes: 0 })
    // The other parts are kept.
    expect(after.versions).toEqual(before.versions)
    expect(sim.defects).toEqual([])
  })

  it('routes a comparison to the comparator', () => {
    expect(operationTarget(op('compare', 'c1', 'succeeded'))).toEqual({ screen: 'versions-compare' })
    expect(operationRoute(op('compare', 'c1', 'succeeded'))).toEqual({ screen: 'versions-compare' })
  })
})

describe('Settings › Cache, the shared render cache (D-235)', () => {
  const detail = (locked: boolean) =>
    ({
      status: { schema: 1, dataDir: 'D', parts: [], totalBytes: 0 },
      versions: [],
      runtimes: [],
      instances: [],
      renders: { buckets: 2, refusedBuckets: 0, entries: 4, images: 4, bytes: 40, locked },
    }) as CacheDetail

  it('cannot be chosen nor cleaned while an operation renders with it', () => {
    const choice = togglePart(EMPTY_CHOICE, 'renders', true)
    expect(rendersLocked(detail(true))).toBe(true)
    expect(selectionLocked(detail(true), choice)).toBe(true)
    expect(selectionLocked(detail(false), choice)).toBe(false)
    expect(selectionLocked(detail(true), togglePart(EMPTY_CHOICE, 'sessions', true))).toBe(false)
  })
})

describe('the update review and the shared render cache (D-235)', () => {
  const preview = (id: string, version: string, cache?: { served: number; checked: number; mismatches: number }) =>
    ({
      ...op('preview', id, 'succeeded'),
      collectionId: 'vanilla',
      result: {
        collections: [
          { collectionId: 'vanilla', version, result: cache === undefined ? { cache: undefined } : { cache } },
        ],
      },
    }) as unknown as OperationSnapshot

  it('reads the use of the cache of the preview that staged the plan, and nothing without cache', () => {
    const use = { served: 40, checked: 4, mismatches: 0 }
    expect(previewCacheUse([preview('p2', '26.3', use)], 'vanilla', '26.3')).toEqual(use)
    expect(previewCacheUse([preview('p2', '26.3')], 'vanilla', '26.3')).toBeNull()
    // The latest game operation staged another version: its cache use is not this plan's.
    expect(previewCacheUse([preview('p2', '26.2', use)], 'vanilla', '26.3')).toBeNull()
    expect(previewCacheUse([], 'vanilla', '26.3')).toBeNull()
  })

  it('says the images served and checked, or warns when the check found other bytes', () => {
    expect(cacheUseLine({ served: 40, checked: 4, mismatches: 0 })).toEqual({
      key: 'cache.used',
      values: { count: 40, checked: 4 },
      warning: false,
    })
    expect(cacheUseLine({ served: 0, checked: 4, mismatches: 1 })).toMatchObject({
      key: 'cache.mismatch',
      warning: true,
    })
    expect(isCachedEntry({ cached: true })).toBe(true)
    expect(isCachedEntry({})).toBe(false)
  })
})
