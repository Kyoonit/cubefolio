// The render cache shared across collections (wave U7, D-235): its key and bucket id, which elements it
// may serve, and the previews that fill it, serve from it, check it and refuse it, on the fake game
// (I-1: no real render here). Cleaning it never touches a library.
import { chmodSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import path from 'node:path'
import {
  assetKey,
  DEFAULT_RENDER_SETTINGS,
  NEW_DIR,
  type PlanEntry,
  type RenderCacheKey,
  stagedAssetPath,
  type UpdatePlan,
  updatePlanPath,
} from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import { renderRequestFor } from '../../src/library/profiles.ts'
import { cleanCache, readCacheReport } from '../../src/minecraft/cache.ts'
import { LockHeldError } from '../../src/platform/lock.ts'
import { createLogger, type Logger } from '../../src/platform/logger.ts'
import { createRenderSession } from '../../src/session/renderSession.ts'
import { createFakeGame, iconImage } from '../../src/session/testing/index.ts'
import { previewCollection } from '../../src/workflows/preview.ts'
import { regenerateCollection } from '../../src/workflows/regenerate.ts'
import {
  cacheableEntry,
  cacheCheckSample,
  openRenderCache,
  readRenderCacheBucket,
  renderCacheAccessOf,
  renderCacheBucketId,
  renderCacheKey,
} from '../../src/workflows/renderCache.ts'
import type { GameAccess } from '../../src/workflows/types.ts'
import {
  addCollection,
  collectionDir,
  DIAMOND,
  ENTRIES,
  ENV,
  filesOf,
  gameAccess,
  previewAndIntegrate,
  readJson,
  readText,
  STONE,
  testProfile,
  VERSION,
  type WorkflowFixture,
  workflowFixture,
  ZOMBIE,
} from './workflowFixture.ts'

const TIMEOUT = 60_000
const AGENT_ENTRY = {
  family: 'fake',
  agentVersion: '1.0.0',
  renderRevision: 0,
  loader: { kind: 'fabric', version: '0.20.1' },
  jar: { file: 'fake-agent.jar', sha256: 'a'.repeat(64) },
} as const

function withCache(fixture: WorkflowFixture, game: GameAccess): GameAccess {
  return { ...game, renderCache: renderCacheAccessOf(fixture.dataDir, AGENT_ENTRY) }
}

const ACCESS = renderCacheAccessOf('/data', AGENT_ENTRY)
const CONTEXT = { minecraftVersion: VERSION, settings: DEFAULT_RENDER_SETTINGS, resourcePacks: [], mods: [] }

function stagedPlan(dir: string): Promise<UpdatePlan> {
  return readJson<UpdatePlan>(dir, updatePlanPath(VERSION))
}

/** The fake game, drawing `keys` as a red square (a valid icon, other bytes than the default drawing). */
function redrawingGame(
  fixture: WorkflowFixture,
  keys: readonly string[],
  onRender: (key: string) => void,
  options: { readonly cut?: (sessionId: string) => boolean } = {},
): GameAccess {
  const redrawn = new Set(keys)
  const fake = createFakeGame({
    heartbeatMs: 20,
    agent: {
      entries: ENTRIES,
      renderer: (body) => {
        const key = assetKey(body.target.render, body.target.id, body.target.variant ?? null, body.camera)
        onRender(key)
        return redrawn.has(key)
          ? { kind: 'image', image: iconImage(body.canvas.size, [250, 30, 30]) }
          : { kind: 'image' }
      },
    },
  })
  return {
    ...gameAccess(fixture),
    ...(options.cut === undefined ? {} : { run: { maxAttempts: 1 } }),
    openSession: (attempt, sessionDir, sessionId) => {
      // The game cannot start for the sessions `cut` names (a cut).
      if (options.cut?.(sessionId) === true) {
        throw new Error('the game could not start (test cut)')
      }
      return createRenderSession({
        launcher: fake,
        sessionDir,
        id: `${sessionId}-${attempt}`,
        timeouts: { helloMs: 2000, readyMs: 2000, heartbeatSilenceMs: 1000, stopMs: 500 },
        exitGraceMs: 200,
      })
    },
  }
}

/** A logger that keeps the warnings' messages in `warnings`. */
function warningLogger(warnings: string[]): Logger {
  return createLogger({
    scope: 'test',
    sink: (record) => {
      if (record.level === 'warn') warnings.push(record.message)
    },
  })
}

/** The inventory bucket of the fixture's collections (testProfile: 32 px, supersample 1). */
function inventoryBucketId(): string {
  const settings = renderRequestFor(testProfile(), VERSION).settings
  return renderCacheBucketId(renderCacheKey(ACCESS, { ...CONTEXT, settings }, 'inventory'))
}

describe('render cache key (D-235)', () => {
  it('gives the same bucket id for the same context, and another for any part that differs', () => {
    const base = renderCacheKey(ACCESS, CONTEXT, 'inventory')
    const id = renderCacheBucketId(base)
    expect(id).toMatch(/^[0-9a-f]{64}$/)
    expect(renderCacheBucketId(renderCacheKey(ACCESS, { ...CONTEXT }, 'inventory'))).toBe(id)
    // Mods are a set: their order does not change the key; packs are ordered: it does.
    const a = 'b'.repeat(64)
    const b = 'c'.repeat(64)
    expect(renderCacheBucketId(renderCacheKey(ACCESS, { ...CONTEXT, mods: [a, b] }, 'inventory'))).toBe(
      renderCacheBucketId(renderCacheKey(ACCESS, { ...CONTEXT, mods: [b, a] }, 'inventory')),
    )
    const variants: RenderCacheKey[] = [
      renderCacheKey(ACCESS, { ...CONTEXT, minecraftVersion: '1.21.3' }, 'inventory'),
      renderCacheKey(ACCESS, CONTEXT, 'blockstate'),
      renderCacheKey(ACCESS, { ...CONTEXT, settings: { ...DEFAULT_RENDER_SETTINGS, size: 256 } }, 'inventory'),
      renderCacheKey(ACCESS, { ...CONTEXT, settings: { ...DEFAULT_RENDER_SETTINGS, glint: 'frozen' } }, 'inventory'),
      renderCacheKey({ ...ACCESS, agent: { ...ACCESS.agent, jarSha256: 'd'.repeat(64) } }, CONTEXT, 'inventory'),
      renderCacheKey({ ...ACCESS, agent: { ...ACCESS.agent, agentVersion: '1.0.1' } }, CONTEXT, 'inventory'),
      renderCacheKey({ ...ACCESS, agent: { ...ACCESS.agent, renderRevision: 1 } }, CONTEXT, 'inventory'),
      renderCacheKey({ ...ACCESS, agent: { ...ACCESS.agent, family: 'other' } }, CONTEXT, 'inventory'),
      renderCacheKey({ ...ACCESS, loader: { kind: 'neoforge', version: '0.20.1' } }, CONTEXT, 'inventory'),
      renderCacheKey({ ...ACCESS, loader: { kind: 'fabric', version: '0.20.2' } }, CONTEXT, 'inventory'),
      renderCacheKey(ACCESS, { ...CONTEXT, resourcePacks: [a] }, 'inventory'),
      renderCacheKey(ACCESS, { ...CONTEXT, resourcePacks: [a, b] }, 'inventory'),
      renderCacheKey(ACCESS, { ...CONTEXT, resourcePacks: [b, a] }, 'inventory'),
      renderCacheKey(ACCESS, { ...CONTEXT, mods: [a] }, 'inventory'),
    ]
    const ids = variants.map(renderCacheBucketId)
    expect(new Set([id, ...ids]).size).toBe(ids.length + 1)
  })

  it('serves and stores only new or changed elements that are neither code-driven, asked for, sampled nor portraits', () => {
    const entry = (fields: Partial<PlanEntry>) =>
      ({
        class: 'candidate',
        render: 'inventory',
        reasons: ['fingerprint-changed'],
        codeDriven: false,
        toRender: true,
        fingerprint: { old: 'e'.repeat(64), new: 'f'.repeat(64) },
        ...fields,
      }) as PlanEntry
    expect(cacheableEntry(entry({}))).toBe(true)
    expect(cacheableEntry(entry({ class: 'new', reasons: ['absent-from-collection'] }))).toBe(true)
    expect(
      cacheableEntry(entry({ reasons: ['fingerprint-equal', 'settings-changed', 'agent-revision-changed'] })),
    ).toBe(true)
    expect(cacheableEntry(entry({ reasons: ['fingerprint-changed', 'reappeared'] }))).toBe(true)
    expect(cacheableEntry(entry({ reasons: ['fingerprint-changed', 'requested'] }))).toBe(false)
    expect(cacheableEntry(entry({ reasons: ['fingerprint-changed', 'full'] }))).toBe(false)
    expect(cacheableEntry(entry({ reasons: ['fingerprint-equal', 'control-sample'] }))).toBe(false)
    expect(cacheableEntry(entry({ codeDriven: true, reasons: ['fingerprint-changed', 'code-driven'] }))).toBe(false)
    expect(cacheableEntry(entry({ render: 'entity' }))).toBe(false)
    expect(cacheableEntry(entry({ toRender: false }))).toBe(false)
  })

  it('checks at least one served image, reproducibly', () => {
    const one = (keys: string[]) => new Map([['bucket', keys]])
    expect(cacheCheckSample(new Map(), 2, 's')).toEqual([])
    expect(cacheCheckSample(one([]), 2, 's')).toEqual([])
    expect(cacheCheckSample(one(['a', 'b', 'c']), 0, 's')).toHaveLength(1)
    expect(cacheCheckSample(one(['a', 'b', 'c']), 2, 's')).toEqual(cacheCheckSample(one(['c', 'b', 'a']), 2, 's'))
    expect(cacheCheckSample(one(['a', 'b', 'c']), 100, 's')).toEqual(['a', 'b', 'c'])
  })

  it('checks every bucket that serves: the share is drawn per bucket, at least one each', () => {
    // 400 inventory images and 10 blockstate images at 5 %: drawn over all keys, the small bucket would
    // very likely serve unchecked.
    const inventory = Array.from({ length: 400 }, (_, i) => `inventory/minecraft:item_${String(i).padStart(3, '0')}`)
    const blockstate = Array.from({ length: 10 }, (_, i) => `blockstate/minecraft:block_${String(i)}`)
    for (const seed of ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8']) {
      const sample = cacheCheckSample(
        new Map([
          ['inventory-bucket', inventory],
          ['blockstate-bucket', blockstate],
        ]),
        5,
        seed,
      )
      expect(sample.filter((key) => key.startsWith('inventory/'))).toHaveLength(20)
      expect(sample.filter((key) => key.startsWith('blockstate/'))).toHaveLength(1)
      expect(sample).toEqual([...sample].sort())
    }
  })
})

describe('previews with the render cache (D-235)', () => {
  it(
    'fills the cache from a generation, serves another collection of the same context byte for byte, and keeps plans without a bucket at 1.0',
    async () => {
      const fixture = await workflowFixture()
      await addCollection(fixture, 'first')
      const first = await previewCollection(
        { library: fixture.root, collection: 'first', game: withCache(fixture, gameAccess(fixture)) },
        ENV,
      )
      // No bucket matched: the plan is the one of before the wave, format 1.0 without `cache`.
      const firstDir = await collectionDir(fixture, 'first')
      const firstText = await readText(firstDir, updatePlanPath(VERSION))
      expect(first.cache).toBeUndefined()
      expect(JSON.parse(firstText)).toMatchObject({ formatVersion: '1.0' })
      expect(firstText).not.toContain('"cache"')
      expect(firstText).not.toContain('"cached"')
      // The same preview without any cache writes the same bytes (session names aside).
      const plain = await workflowFixture()
      await addCollection(plain, 'first')
      const without = await previewCollection(
        { library: plain.root, collection: 'first', game: gameAccess(plain) },
        ENV,
      )
      const plainText = await readText(await collectionDir(plain, 'first'), updatePlanPath(VERSION))
      const neutral = (text: string, sessions: { enumeration: string | null; render: string | null }) =>
        text.replaceAll(sessions.enumeration ?? '\0', 'SESSION').replaceAll(sessions.render ?? '\0', 'SESSION')
      expect(neutral(firstText, first.sessions)).toBe(neutral(plainText, without.sessions))

      // The cache holds stone and diamond, never the zombie (an entity portrait, drawn by code).
      const bucketId = inventoryBucketId()
      const bucket = await readRenderCacheBucket(path.join(fixture.dataDir, 'render-cache'), bucketId)
      expect(
        Object.values(bucket?.entries ?? {})
          .map((entry) => entry.key)
          .sort(),
      ).toEqual([DIAMOND, STONE])
      const report = await readCacheReport(fixture.dataDir)
      // The fake agent draws stone and diamond alike: one image file, written once (content-addressed).
      expect(report.renders).toMatchObject({ buckets: 1, refusedBuckets: 0, entries: 2, images: 1, locked: false })
      expect(report.parts.find((part) => part.part === 'renders')?.files).toBe(2)

      // A second collection of the same context: enumeration, then a targeted render of the zombie and
      // of the check sample; the other image comes from the cache.
      await addCollection(fixture, 'second')
      const rendered: string[] = []
      const second = await previewCollection(
        {
          library: fixture.root,
          collection: 'second',
          game: withCache(fixture, gameAccess(fixture, { onRender: (key) => rendered.push(key) })),
        },
        ENV,
      )
      const secondDir = await collectionDir(fixture, 'second')
      const plan = await stagedPlan(secondDir)
      expect(plan.formatVersion).toBe('1.1')
      expect(plan.cache?.bucketIds).toEqual([bucketId])
      expect(plan.cache?.checkKeys).toHaveLength(1)
      expect(plan.cache?.mismatches).toEqual([])
      expect(plan.sessions.enumeration).not.toBe(plan.sessions.render)
      const cached = plan.entries.filter((entry) => entry.cached === true).map((entry) => entry.key)
      expect(cached.sort()).toEqual([DIAMOND, STONE])
      expect(second.cache).toEqual({ served: 2, checked: 1, mismatches: 0 })
      const check = plan.cache?.checkKeys[0] ?? ''
      const notChecked = check === STONE ? DIAMOND : STONE
      expect(rendered).toContain(ZOMBIE)
      expect(rendered).toContain(check)
      expect(rendered).not.toContain(notChecked)
      // Every staged image is byte for byte the first collection's.
      for (const key of [STONE, DIAMOND]) {
        const one = (await stagedPlan(firstDir)).entries.find((entry) => entry.key === key)
        const two = plan.entries.find((entry) => entry.key === key)
        expect(two?.staged?.sha256).toBe(one?.staged?.sha256)
        const bytes = await readFile(
          path.join(secondDir, ...stagedAssetPath(NEW_DIR, VERSION, two?.path ?? '').split('/')),
        )
        const original = await readFile(
          path.join(firstDir, ...stagedAssetPath(NEW_DIR, VERSION, one?.path ?? '').split('/')),
        )
        expect(Buffer.compare(bytes, original)).toBe(0)
      }
    },
    TIMEOUT,
  )

  it(
    'serves nothing after a check mismatch, renders every element and refuses the bucket',
    async () => {
      const fixture = await workflowFixture()
      await addCollection(fixture, 'first')
      await previewCollection(
        { library: fixture.root, collection: 'first', game: withCache(fixture, gameAccess(fixture)) },
        ENV,
      )
      const bucketId = inventoryBucketId()
      // The game now draws stone and diamond otherwise: whichever is checked differs from the cache.
      await addCollection(fixture, 'second')
      const rendered: string[] = []
      const second = await previewCollection(
        {
          library: fixture.root,
          collection: 'second',
          game: withCache(
            fixture,
            redrawingGame(fixture, [STONE, DIAMOND], (key) => rendered.push(key)),
          ),
        },
        ENV,
      )
      const dir = await collectionDir(fixture, 'second')
      const plan = await stagedPlan(dir)
      expect(plan.cache?.mismatches).toHaveLength(1)
      expect(plan.entries.some((entry) => entry.cached === true)).toBe(false)
      expect(second.cache).toEqual({ served: 0, checked: 1, mismatches: 1 })
      expect(rendered).toEqual(expect.arrayContaining([STONE, DIAMOND, ZOMBIE]))
      // The staged images are the game's renders, not the cached ones.
      const first = await stagedPlan(await collectionDir(fixture, 'first'))
      for (const key of [STONE, DIAMOND]) {
        expect(plan.entries.find((entry) => entry.key === key)?.staged?.sha256).not.toBe(
          first.entries.find((entry) => entry.key === key)?.staged?.sha256,
        )
      }
      const sessions = await readdir(fixture.sessionsDir)
      expect(sessions.some((name) => name.endsWith('-uncached'))).toBe(true)
      const bucket = await readRenderCacheBucket(path.join(fixture.dataDir, 'render-cache'), bucketId)
      expect(bucket?.refused).not.toBeNull()
      expect(Object.keys(bucket?.entries ?? {})).toHaveLength(2)

      // A refused bucket is never served again: a third collection plans as without a cache.
      await addCollection(fixture, 'third')
      const third = await previewCollection(
        { library: fixture.root, collection: 'third', game: withCache(fixture, gameAccess(fixture)) },
        ENV,
      )
      expect(third.cache).toBeUndefined()
      expect(third.plan.formatVersion).toBe('1.0')
      expect((await readCacheReport(fixture.dataDir)).renders).toMatchObject({ buckets: 1, refusedBuckets: 1 })
    },
    TIMEOUT,
  )

  it(
    'keeps the mismatch across a resume when the render of what is no longer served was cut',
    async () => {
      const fixture = await workflowFixture()
      await addCollection(fixture, 'first')
      await previewCollection(
        { library: fixture.root, collection: 'first', game: withCache(fixture, gameAccess(fixture)) },
        ENV,
      )
      await addCollection(fixture, 'second')
      const cut = previewCollection(
        {
          library: fixture.root,
          collection: 'second',
          game: withCache(
            fixture,
            redrawingGame(fixture, [STONE, DIAMOND], () => {}, { cut: (id) => id.endsWith('-uncached') }),
          ),
        },
        ENV,
      )
      await expect(cut).rejects.toThrow()
      const dir = await collectionDir(fixture, 'second')
      // The plan waiting to be resumed already records the mismatch.
      expect((await stagedPlan(dir)).cache?.mismatches).toHaveLength(1)
      const resumed = await previewCollection(
        {
          library: fixture.root,
          collection: 'second',
          game: withCache(
            fixture,
            redrawingGame(fixture, [STONE, DIAMOND], () => {}),
          ),
        },
        ENV,
      )
      expect(resumed.resumed).toBe(true)
      expect(resumed.cache).toEqual({ served: 0, checked: 1, mismatches: 1 })
      expect(resumed.plan.cache?.mismatches).toHaveLength(1)
      expect(resumed.plan.entries.some((entry) => entry.cached === true)).toBe(false)
      expect(resumed.counts.failed).toBe(0)
    },
    TIMEOUT,
  )

  it(
    'renders everything for real, with a warning, when the refusal of a bucket cannot be written',
    async () => {
      const fixture = await workflowFixture()
      await addCollection(fixture, 'first')
      await previewCollection(
        { library: fixture.root, collection: 'first', game: withCache(fixture, gameAccess(fixture)) },
        ENV,
      )
      const bucketFile = path.join(fixture.dataDir, 'render-cache', 'buckets', `${inventoryBucketId()}.json`)
      const before = await readFile(bucketFile)
      await addCollection(fixture, 'second')
      const warnings: string[] = []
      // While the game renders the check sample, the bucket file becomes read-only: the refusal (and
      // the store after it) cannot replace it.
      const game = redrawingGame(fixture, [STONE, DIAMOND], () => chmodSync(bucketFile, 0o444))
      try {
        const second = await previewCollection(
          { library: fixture.root, collection: 'second', game: withCache(fixture, game) },
          { ...ENV, logger: warningLogger(warnings) },
        )
        expect(second.cache).toEqual({ served: 0, checked: 1, mismatches: 1 })
        expect(second.plan.entries.some((entry) => entry.cached === true)).toBe(false)
        expect(second.counts.failed).toBe(0)
        expect(warnings.some((text) => text.includes('could not be refused'))).toBe(true)
        expect(Buffer.compare(await readFile(bucketFile), before)).toBe(0)
      } finally {
        chmodSync(bucketFile, 0o644)
      }
    },
    TIMEOUT,
  )

  it(
    'serves nothing, without refusing the bucket, when the check sample cannot be rendered',
    async () => {
      const fixture = await workflowFixture()
      await addCollection(fixture, 'first')
      await previewCollection(
        { library: fixture.root, collection: 'first', game: withCache(fixture, gameAccess(fixture)) },
        ENV,
      )
      await addCollection(fixture, 'second')
      const second = await previewCollection(
        {
          library: fixture.root,
          collection: 'second',
          // The missing-texture checkerboard fails the quality checks: the checked render fails.
          game: withCache(fixture, gameAccess(fixture, { checkerboard: [STONE, DIAMOND] })),
        },
        ENV,
      )
      expect(second.cache).toEqual({ served: 0, checked: 1, mismatches: 0 })
      expect(second.plan.entries.some((entry) => entry.cached === true)).toBe(false)
      expect(second.counts.failed).toBe(2)
      const bucket = await readRenderCacheBucket(path.join(fixture.dataDir, 'render-cache'), inventoryBucketId())
      expect(bucket?.refused).toBeNull()
    },
    TIMEOUT,
  )

  it(
    'never serves a regeneration (the person asked for a fresh render)',
    async () => {
      const fixture = await workflowFixture()
      await addCollection(fixture, 'first')
      await previewAndIntegrate(fixture, 'first', withCache(fixture, gameAccess(fixture)))
      const rendered: string[] = []
      const result = await regenerateCollection(
        {
          library: fixture.root,
          collection: 'first',
          game: withCache(fixture, gameAccess(fixture, { onRender: (key) => rendered.push(key) })),
          scope: { keys: [STONE] },
        },
        ENV,
      )
      expect(result.plan.entries.some((entry) => entry.cached === true)).toBe(false)
      expect(result.cache?.served ?? 0).toBe(0)
      expect(rendered).toContain(STONE)
      // R-1: nothing can be served, so the cache is not consulted: plan 1.0 without `cache`, and the
      // sessions of a regeneration of before the wave (enumeration, then the render of what was asked).
      expect(result.cache).toBeUndefined()
      expect(result.plan.formatVersion).toBe('1.0')
      expect(result.plan.cache).toBeUndefined()
      expect(await readText(await collectionDir(fixture, 'first'), updatePlanPath(VERSION))).not.toContain('"cache')
    },
    TIMEOUT,
  )

  it(
    'never consults the cache for a full generation: one session, plan 1.0 (R-1)',
    async () => {
      const fixture = await workflowFixture()
      await addCollection(fixture, 'first')
      await previewCollection(
        { library: fixture.root, collection: 'first', game: withCache(fixture, gameAccess(fixture)) },
        ENV,
      )
      await addCollection(fixture, 'second')
      const before = await readdir(fixture.sessionsDir)
      const second = await previewCollection(
        { library: fixture.root, collection: 'second', game: withCache(fixture, gameAccess(fixture)), full: true },
        ENV,
      )
      expect(second.cache).toBeUndefined()
      expect(second.plan.formatVersion).toBe('1.0')
      expect(second.sessions.enumeration).toBe(second.sessions.render)
      const added = (await readdir(fixture.sessionsDir)).filter((name) => !before.includes(name))
      expect(added.some((name) => name.includes('enumeration'))).toBe(false)
    },
    TIMEOUT,
  )

  it(
    'leaves the plan at 1.0 when a bucket matches but serves nothing (R-1)',
    async () => {
      const fixture = await workflowFixture()
      await addCollection(fixture, 'first')
      await previewCollection(
        { library: fixture.root, collection: 'first', game: withCache(fixture, gameAccess(fixture)) },
        ENV,
      )
      // The bucket of this context exists but holds no entry of these fingerprints.
      const bucketFile = path.join(fixture.dataDir, 'render-cache', 'buckets', `${inventoryBucketId()}.json`)
      const bucket = JSON.parse(await readFile(bucketFile, 'utf8')) as { entries: Record<string, unknown> }
      await writeFile(bucketFile, `${JSON.stringify({ ...bucket, entries: {} }, null, 2)}\n`)
      await addCollection(fixture, 'second')
      const second = await previewCollection(
        { library: fixture.root, collection: 'second', game: withCache(fixture, gameAccess(fixture)) },
        ENV,
      )
      expect(second.cache).toBeUndefined()
      expect(second.plan.formatVersion).toBe('1.0')
      expect(second.plan.cache).toBeUndefined()
      expect(second.plan.entries.some((entry) => entry.cached === true)).toBe(false)
      expect(second.counts.failed).toBe(0)
      expect(await readText(await collectionDir(fixture, 'second'), updatePlanPath(VERSION))).not.toContain('"cache')
    },
    TIMEOUT,
  )

  it(
    'renders for real an element whose cached image file is gone',
    async () => {
      const fixture = await workflowFixture()
      await addCollection(fixture, 'first')
      await previewCollection(
        { library: fixture.root, collection: 'first', game: withCache(fixture, gameAccess(fixture)) },
        ENV,
      )
      // Stone and diamond share one image file (same bytes): remove it.
      const bucket = await readRenderCacheBucket(path.join(fixture.dataDir, 'render-cache'), inventoryBucketId())
      const sha = Object.values(bucket?.entries ?? {})[0]?.sha256 ?? ''
      await rm(path.join(fixture.dataDir, 'render-cache', 'images', sha.slice(0, 2), `${sha}.png`))
      await addCollection(fixture, 'second')
      const rendered: string[] = []
      const second = await previewCollection(
        {
          library: fixture.root,
          collection: 'second',
          game: withCache(fixture, gameAccess(fixture, { onRender: (key) => rendered.push(key) })),
        },
        ENV,
      )
      // The check (rendered, compared with the bucket's SHA-256) passes; the other element is rendered.
      expect(second.cache).toEqual({ served: 1, checked: 1, mismatches: 0 })
      expect(second.counts.failed).toBe(0)
      expect(rendered).toEqual(expect.arrayContaining([STONE, DIAMOND, ZOMBIE]))
      expect((await readdir(fixture.sessionsDir)).some((name) => name.endsWith('-uncached'))).toBe(true)
    },
    TIMEOUT,
  )

  it(
    'resumes a preview whose plan has cached entries, cut during its targeted render',
    async () => {
      const fixture = await workflowFixture()
      await addCollection(fixture, 'first')
      await previewCollection(
        { library: fixture.root, collection: 'first', game: withCache(fixture, gameAccess(fixture)) },
        ENV,
      )
      await addCollection(fixture, 'second')
      await expect(
        previewCollection(
          {
            library: fixture.root,
            collection: 'second',
            game: withCache(
              fixture,
              redrawingGame(fixture, [], () => {}, { cut: (id) => !id.includes('enumeration') }),
            ),
          },
          ENV,
        ),
      ).rejects.toThrow()
      const dir = await collectionDir(fixture, 'second')
      const waiting = await stagedPlan(dir)
      expect(waiting.status).toBe('rendering')
      expect(waiting.entries.filter((entry) => entry.cached === true)).toHaveLength(2)
      const rendered: string[] = []
      const resumed = await previewCollection(
        {
          library: fixture.root,
          collection: 'second',
          game: withCache(fixture, gameAccess(fixture, { onRender: (key) => rendered.push(key) })),
        },
        ENV,
      )
      expect(resumed.resumed).toBe(true)
      expect(resumed.cache).toEqual({ served: 2, checked: 1, mismatches: 0 })
      expect(resumed.plan.cache?.checkKeys).toEqual(waiting.cache?.checkKeys)
      const check = waiting.cache?.checkKeys[0] ?? ''
      expect(rendered).toContain(check)
      expect(rendered).not.toContain(check === STONE ? DIAMOND : STONE)
    },
    TIMEOUT,
  )

  it(
    'serves two previews at once from the same bucket',
    async () => {
      const fixture = await workflowFixture()
      await addCollection(fixture, 'first')
      await previewCollection(
        { library: fixture.root, collection: 'first', game: withCache(fixture, gameAccess(fixture)) },
        ENV,
      )
      await addCollection(fixture, 'second')
      await addCollection(fixture, 'third')
      const [second, third] = await Promise.all(
        ['second', 'third'].map((collection) =>
          previewCollection({ library: fixture.root, collection, game: withCache(fixture, gameAccess(fixture)) }, ENV),
        ),
      )
      expect(second?.cache).toEqual({ served: 2, checked: 1, mismatches: 0 })
      expect(third?.cache).toEqual({ served: 2, checked: 1, mismatches: 0 })
      const bucket = await readRenderCacheBucket(path.join(fixture.dataDir, 'render-cache'), inventoryBucketId())
      expect(bucket?.refused).toBeNull()
      expect(Object.keys(bucket?.entries ?? {})).toHaveLength(2)
      expect((await readCacheReport(fixture.dataDir)).renders.locked).toBe(false)
    },
    TIMEOUT,
  )

  it(
    'evicts the use locks left by a dead process when the cache is opened or cleaned',
    async () => {
      const fixture = await workflowFixture()
      const access = renderCacheAccessOf(fixture.dataDir, AGENT_ENTRY)
      const locks = path.join(access.dir, 'locks')
      // A preview that crashed: its use lock names a process that no longer exists.
      const leave = async (name: string) => {
        await mkdir(locks, { recursive: true })
        await writeFile(
          path.join(locks, name),
          `${JSON.stringify({ pid: 2_000_000_000, host: hostname(), createdAt: '2026-01-01T00:00:00.000Z', token: 't' })}\n`,
        )
      }
      await leave('use-2000000000-aaaaaaaaaaaa.lock')
      const opened = await openRenderCache(access)
      const names = await readdir(locks)
      expect(names).not.toContain('use-2000000000-aaaaaaaaaaaa.lock')
      expect(names.filter((name) => name.startsWith('use-'))).toHaveLength(1)
      await opened?.release()
      expect((await readdir(locks)).filter((name) => name.startsWith('use-'))).toEqual([])

      await leave('use-2000000000-bbbbbbbbbbbb.lock')
      await mkdir(path.join(access.dir, 'buckets'), { recursive: true })
      await cleanCache(fixture.dataDir, { parts: ['renders'] }, { confirm: true })
      expect((await readdir(locks)).filter((name) => name.startsWith('use-'))).toEqual([])
    },
    TIMEOUT,
  )

  it(
    'cleans the renders part only while no preview holds the cache, and never touches a library',
    async () => {
      const fixture = await workflowFixture()
      await addCollection(fixture, 'first')
      await previewAndIntegrate(fixture, 'first', withCache(fixture, gameAccess(fixture)))
      const library = await filesOf(fixture.root)
      const access = renderCacheAccessOf(fixture.dataDir, AGENT_ENTRY)

      const opened = await openRenderCache(access)
      expect(opened).not.toBeNull()
      expect((await readCacheReport(fixture.dataDir)).renders.locked).toBe(true)
      await expect(cleanCache(fixture.dataDir, { parts: ['renders'] }, { confirm: true })).rejects.toBeInstanceOf(
        LockHeldError,
      )
      await opened?.release()

      const dry = await cleanCache(fixture.dataDir, { parts: ['renders'] }, { confirm: false })
      expect(dry.removed.map((entry) => path.basename(entry.path)).sort()).toEqual(['buckets', 'images'])
      const done = await cleanCache(fixture.dataDir, { parts: ['renders'] }, { confirm: true })
      expect(done.confirmed).toBe(true)
      expect((await readCacheReport(fixture.dataDir)).renders).toMatchObject({
        buckets: 0,
        entries: 0,
        images: 0,
        locked: false,
      })
      expect(await filesOf(fixture.root)).toEqual(library)
    },
    TIMEOUT,
  )
})
