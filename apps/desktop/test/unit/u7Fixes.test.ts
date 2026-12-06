// The fixes of the independent review of wave U7, window side: the update review reads the use of the
// shared render cache from the plan on disk (UpdateShow), the window's own operation only before the
// plan arrives (I-1); the plural of the mismatch warning (M-2); a side of a PNG that exists but cannot
// be read (M-1); a locked render cache that no longer blocks the cleaning of the other parts (M-3);
// the versions of a comparison running counted in use (M-6); the simulated engine that plays cached
// entries and a mismatch (M-5) and refuses a version compared with itself as the engine does (N-3);
// the size of one version's game files said from its parameter (N-4); an unknown source kind on the
// sheet and the export refused after an environment change (contract changes of the fix wave).
import { readFileSync } from 'node:fs'
import { EXPORT_PROBLEM_CODES, type UpdateShowOutput, type VersionsDiffFile } from '@mas/contracts'
import {
  IPC_COMMANDS,
  type CacheDetail,
  type ExplorerProvenance,
  type IpcCommandName,
  type IpcPayload,
  type IpcResult,
  type OperationSnapshot,
} from '@mas/contracts/ipc'
import i18next, { type TFunction } from 'i18next'
import { afterEach, describe, expect, it } from 'vitest'
import { provenanceRows } from '../../src/renderer/screens/explorer/explorerLogic.ts'
import { imageSide } from '../../src/renderer/screens/versions/compareLogic.ts'
import { versionsInUse } from '../../src/renderer/screens/versions/versionsLogic.ts'
import { EMPTY_CHOICE, keepExisting, togglePart } from '../../src/renderer/screens/settings/settingsLogic.ts'
import { cacheUseLine, planCacheUse } from '../../src/renderer/screens/updates/updatesLogic.ts'
import { createSimulatedEngine, type SimulatedEngine } from '../../src/renderer/testing/simulatedEngine.ts'

const LOCALES = new URL('../../src/renderer/i18n/locales/en/', import.meta.url)
const locale = (name: string): Record<string, unknown> =>
  JSON.parse(readFileSync(new URL(`${name}.json`, LOCALES), 'utf8')) as Record<string, unknown>

type ShowPlan = NonNullable<UpdateShowOutput['plan']>

const CREATED = '2026-12-01T10:00:30Z'

function plan(patch: Partial<ShowPlan> = {}, cachedKeys: readonly string[] = [], unchanged = 0): ShowPlan {
  const entry = (key: string, cached: boolean) => ({
    key,
    class: 'updated' as const,
    decision: 'pending' as const,
    category: 'inventory' as const,
    path: `inventory/${key}.png`,
    reasons: ['fingerprint-changed' as const],
    staged: null,
    comparison: null,
    failure: null,
    ...(cached ? { cached: true as const } : {}),
  })
  return {
    version: '26.3',
    path: 'P',
    mode: 'update',
    status: 'staged',
    fromVersion: '26.2',
    full: false,
    scope: { keys: null, categories: null },
    createdAt: CREATED,
    updatedAt: CREATED,
    counts: { new: 0, updated: 4, removed: 0, failed: 0, unchanged, pending: 4, accepted: 0, rejected: 0 },
    controlSample: { percent: 5, drawn: 0, mismatches: [] },
    entries: [
      ...cachedKeys.map((key) => entry(key, true)),
      ...['x', 'y', 'z', 'w'].slice(cachedKeys.length).map((key) => entry(key, false)),
    ],
    ...patch,
  } as unknown as ShowPlan
}

const BUCKET = 'c'.repeat(64)

function preview(
  started: string,
  finished: string,
  cache?: { served: number; checked: number; mismatches: number },
): OperationSnapshot {
  return {
    kind: 'preview',
    id: `p-${finished}`,
    collectionId: 'vanilla',
    state: 'succeeded',
    stage: 'reporting',
    progress: null,
    startedAt: started,
    updatedAt: finished,
    finishedAt: finished,
    error: null,
    result: {
      collections: [{ collectionId: 'vanilla', version: '26.3', result: cache === undefined ? {} : { cache } }],
    },
  } as unknown as OperationSnapshot
}

describe('the use of the render cache comes from the plan on disk (I-1)', () => {
  it('says a mismatch the plan keeps, with no operation seen by this window (restart, CLI)', () => {
    const shown = plan({ cache: { bucketIds: [BUCKET], checkKeys: ['x', 'y'], mismatches: ['y'] } })
    const use = planCacheUse(shown, [], 'vanilla')
    expect(use).toEqual({ served: 0, checked: 2, mismatches: 1, atLeast: false })
    expect(use === null ? null : cacheUseLine(use)).toMatchObject({ key: 'cache.mismatch', warning: true })
  })

  it('counts the cached entries listed, "at least" when unchanged elements are not listed', () => {
    const cache = { bucketIds: [BUCKET], checkKeys: ['x'], mismatches: [] }
    expect(planCacheUse(plan({ cache }, ['x', 'y', 'z'], 5), [], 'vanilla')).toEqual({
      served: 3,
      checked: 1,
      mismatches: 0,
      atLeast: true,
    })
    const exact = planCacheUse(plan({ cache }, ['x', 'y', 'z'], 0), [], 'vanilla')
    expect(exact).toEqual({ served: 3, checked: 1, mismatches: 0, atLeast: false })
    const atLeast = planCacheUse(plan({ cache }, ['x', 'y', 'z'], 5), [], 'vanilla')
    expect(atLeast === null ? null : cacheUseLine(atLeast)).toMatchObject({
      key: 'cache.usedAtLeast',
      values: { count: 3, checked: 1 },
    })
  })

  it('takes the exact number served from the operation of this window that staged this plan', () => {
    const cache = { bucketIds: [BUCKET], checkKeys: ['x'], mismatches: [] }
    const staging = preview('2026-12-01T10:00:00.120Z', '2026-12-01T10:00:30.480Z', {
      served: 40,
      checked: 1,
      mismatches: 0,
    })
    expect(planCacheUse(plan({ cache }, ['x'], 5), [staging], 'vanilla')).toEqual({
      served: 40,
      checked: 1,
      mismatches: 0,
      atLeast: false,
    })
    // An earlier preview did not stage this plan: the plan's own count, "at least".
    const earlier = preview('2026-11-30T10:00:00Z', '2026-11-30T10:05:00Z', { served: 40, checked: 1, mismatches: 0 })
    expect(planCacheUse(plan({ cache }, ['x'], 5), [earlier], 'vanilla')?.served).toBe(1)
  })

  it('uses the operation only before its plan arrives, and nothing for a plan without cache', () => {
    const use = { served: 12, checked: 2, mismatches: 0 }
    // The show still holds the plan of before the preview that just ended.
    const newer = preview('2026-12-01T11:00:00Z', '2026-12-01T11:02:00Z', use)
    expect(planCacheUse(plan(), [newer], 'vanilla')).toEqual({ ...use, atLeast: false })
    // The show is the plan of that preview, which used no cache; an older operation does not count.
    const older = preview('2026-12-01T09:00:00Z', '2026-12-01T09:02:00Z', use)
    expect(planCacheUse(plan(), [older], 'vanilla')).toBeNull()
    expect(planCacheUse(plan(), [], 'vanilla')).toBeNull()
  })
})

describe('the words of the cache warning (M-2)', () => {
  it('puts the plural on the images checked, and keeps the number different apart', async () => {
    const i18n = i18next.createInstance()
    await i18n.init({ lng: 'en', resources: { en: { updates: locale('updates') } }, defaultNS: 'updates' })
    const say = (use: Parameters<typeof cacheUseLine>[0]) => {
      const line = cacheUseLine(use)
      return i18n.t(line.key, line.values)
    }
    const five = say({ served: 0, checked: 5, mismatches: 1 })
    expect(five).toContain('5 cached images again to check them')
    expect(five).toContain('1 came out different')
    expect(say({ served: 0, checked: 1, mismatches: 1 })).toContain('1 cached image again to check it')
    expect(say({ served: 3, checked: 1, mismatches: 0, atLeast: true })).toMatch(/^At least 3 images/)
  })
})

describe('a side of a PNG that exists but cannot be read (M-1)', () => {
  const file = (change: VersionsDiffFile['change'], before: boolean, after: boolean): VersionsDiffFile => ({
    path: 'assets/minecraft/textures/block/stone.png',
    change,
    image: {
      before: before ? { width: 16, height: 16, alpha: 'opaque' } : null,
      after: after ? { width: 16, height: 16, alpha: 'opaque' } : null,
      dimensions: before && after ? 'same' : null,
      transparency: before && after ? 'same' : null,
      problem: change === 'added' || change === 'removed' ? null : 'not a PNG the decoder reads',
    },
  })

  it('says "absent" only where the file is absent, "could not be read" where it exists', () => {
    expect(imageSide(file('modified', false, true), 'before')).toBe('unreadable')
    expect(imageSide(file('modified', false, true), 'after')).toEqual({ width: 16, height: 16, alpha: 'opaque' })
    expect(imageSide(file('added', false, true), 'before')).toBe('absent')
    expect(imageSide(file('removed', true, false), 'after')).toBe('absent')
  })
})

describe('a locked render cache does not block the cleaning of the rest (M-3)', () => {
  const detail = (locked: boolean) =>
    ({
      status: {
        schema: 1,
        dataDir: 'D',
        parts: [
          { part: 'renders', path: 'R', bytes: 40, files: 4 },
          { part: 'sessions', path: 'S', bytes: 10, files: 1 },
        ],
        totalBytes: 50,
      },
      versions: [],
      runtimes: [],
      instances: [],
      renders: { buckets: 2, refusedBuckets: 0, entries: 4, images: 4, bytes: 40, locked },
    }) as unknown as CacheDetail

  it('drops the render cache from the choice once it is read locked, and keeps the other parts', () => {
    const choice = togglePart(togglePart(EMPTY_CHOICE, 'renders', true), 'sessions', true)
    expect(keepExisting(choice, detail(true)).parts).toEqual(['sessions'])
    expect([...keepExisting(choice, detail(false)).parts].sort()).toEqual(['renders', 'sessions'])
  })
})

describe('the versions of a comparison running are in use (M-6)', () => {
  it('counts the pair of each comparison this window started, while it runs', () => {
    const running = { kind: 'compare', id: 'c1', state: 'running' } as unknown as OperationSnapshot
    const used = versionsInUse({
      active: [running],
      collections: [],
      installs: {},
      compares: { c1: { older: '26.1', newer: '26.3' }, c0: { older: '1.8.9', newer: '1.12.2' } },
      clientVersion: null,
    })
    expect([...used].sort()).toEqual(['26.1', '26.3'])
  })
})

describe('the size of the game files of one version comes from its parameter (N-4)', () => {
  it('names no size in the words themselves', () => {
    const text = JSON.stringify(locale('versions'))
    expect(text).not.toContain('40 MB')
  })
})

describe('an unknown source kind on the sheet', () => {
  const t = ((key: string, values?: Record<string, unknown>) =>
    values === undefined ? key : `${key}${JSON.stringify(values)}`) as unknown as TFunction

  it('shows the kind as read, under a generic label', () => {
    const provenance: ExplorerProvenance = {
      namespace: 'minecraft',
      sourceKind: null,
      source: { id: 'shader-x', kind: 'shader-pack', name: 'Shiny', sha256: null },
      mod: null,
      pack: null,
      origin: null,
      originReason: null,
      imageDate: null,
    }
    const source = provenanceRows(t, 'en', provenance).find((row) => row.id === 'source')?.value ?? ''
    expect(source).toContain('explorer:sheet.provenance.unknownKind')
    expect(source).toContain('shader-pack')
    expect(source).toContain('Shiny')
  })
})

describe('the export refused after an environment change', () => {
  it('explains every export problem, environment-changed included', () => {
    const problems = locale('exports').problem as Record<string, string>
    const codes = (locale('errors').codes ?? {}) as Record<string, string>
    for (const code of EXPORT_PROBLEM_CODES) expect(problems[code], code).toBeTruthy()
    expect(problems['environment-changed']).toContain('generate or update the collection again')
    expect(codes['environment-changed']).toBeTruthy()
  })
})

// ---- the simulated engine

let engine: SimulatedEngine | null = null
afterEach(() => {
  engine?.dispose()
  engine = null
})

async function call<C extends IpcCommandName>(sim: SimulatedEngine, command: C, payload: IpcPayload<C>) {
  const envelope = await sim.invoke(command, payload)
  if (!envelope.ok) throw new Error(`${command}: ${envelope.error.code} ${envelope.error.message}`)
  return IPC_COMMANDS[command].result.parse(envelope.result) as IpcResult<C>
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

async function previewWithCache(renderCache?: 'mismatch') {
  const sim = createSimulatedEngine({
    scenario: 'populated',
    stepMs: 1,
    ...(renderCache === undefined ? {} : { renderCache }),
  })
  engine = sim
  const before = await call(sim, 'cache.status', {})
  const { operationId } = await call(sim, 'updates.preview', { id: 'vanilla-current', version: '26.3' })
  const snapshot = await ended(sim, operationId)
  const detail = await call(sim, 'collections.get', { id: 'vanilla-current' })
  const after = await call(sim, 'cache.status', {})
  return { sim, before, snapshot, show: detail.staged, after }
}

describe('the simulated engine plays the cache in the plan (M-5) and refuses as the engine (N-3)', () => {
  it('marks the entries taken from the cache and keeps the cache use in the plan', async () => {
    const { sim, show } = await previewWithCache()
    const cache = show?.plan?.cache
    expect(cache?.mismatches).toEqual([])
    expect(cache?.checkKeys.length).toBeGreaterThan(0)
    const cached = show?.plan?.entries.filter((entry) => entry.cached === true) ?? []
    expect(cached.length).toBeGreaterThan(0)
    expect(cached.every((entry) => entry.failure === null)).toBe(true)
    expect(sim.defects).toEqual([])
  })

  it('plays a check that found other bytes: nothing served, the context refused', async () => {
    const { sim, before, snapshot, show, after } = await previewWithCache('mismatch')
    const cache = show?.plan?.cache
    expect(cache?.mismatches.length).toBe(1)
    expect(show?.plan?.entries.some((entry) => entry.cached === true)).toBe(false)
    const item = snapshot.kind === 'preview' ? snapshot.result?.collections[0]?.result : null
    expect(item?.cache).toMatchObject({ served: 0, mismatches: 1 })
    expect(after.renders.refusedBuckets).toBe(before.renders.refusedBuckets + 1)
    expect(sim.defects).toEqual([])
  })

  it('refuses the export of a collection whose environment changed after its last integration', async () => {
    const sim = createSimulatedEngine({ scenario: 'populated', stepMs: 1 })
    engine = sim
    const plan = async (collectionId: string) =>
      (
        await call(sim, 'exports.plan', {
          collectionId,
          profile: 'web',
          scope: { kind: 'collection' },
          destination: 'C:\\Exports\\fx-apps',
        })
      ).problems.map((problem) => problem.code)
    // Crisp 26.2: its resource packs were reordered after its generation was integrated.
    expect(await plan('crisp-26.2')).toContain('environment-changed')
    expect(await plan('vanilla-1.8.9')).not.toContain('environment-changed')
  })

  it('refuses a version compared with itself first, with the engine code', async () => {
    const sim = createSimulatedEngine({ scenario: 'first-run', stepMs: 1 })
    engine = sim
    const envelope = await sim.invoke('versions.compare', { older: '26.3', newer: '26.3' })
    expect(envelope.ok ? null : envelope.error.code).toBe('invalid-request')
  })
})
