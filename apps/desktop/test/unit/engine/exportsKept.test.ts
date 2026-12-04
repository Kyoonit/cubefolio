// Exports of the engine in wave U3: the sizes a request names instead of the profile's (D-154), the
// exports kept in step with their collection (D-155: keep, list, forget, export again after each
// integration), and settings.json kept whole by every write. The real engine over the fake agent.
import { mkdir, readdir, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { keptOutputKey, type KeptOutput, type Settings } from '@mas/contracts'
import type { ExportRequest } from '@mas/contracts/ipc'
import { realPathOf } from '@mas/core'
import { describe, expect, test } from 'vitest'
import { startTestEngine, type TestEngine } from './engineHarness.ts'

const exists = (file: string) =>
  stat(file).then(
    () => true,
    () => false,
  )

function request(engine: TestEngine, name: string, extra: Partial<ExportRequest> = {}): ExportRequest {
  return {
    collectionId: 'blocks',
    profile: 'launcher',
    scope: { kind: 'collection' },
    destination: path.join(engine.root, name),
    ...extra,
  }
}

async function exportOnce(
  engine: TestEngine,
  payload: ExportRequest,
  options: { replace?: boolean; keepInStep?: boolean } = {},
) {
  const { operationId } = await engine.call('exports.run', {
    ...payload,
    replace: options.replace ?? false,
    ...(options.keepInStep === undefined ? {} : { keepInStep: options.keepInStep }),
  })
  return engine.finished(operationId)
}

async function generatedEngine(kind: 'custom' | 'current' = 'custom'): Promise<TestEngine> {
  const engine = await startTestEngine()
  await engine.newCollection('blocks', { kind })
  await engine.generateAndIntegrate('blocks')
  return engine
}

const keptOf = (settings: Settings) => settings.exports?.keptOutputs ?? []

describe('sizes of a request (D-154)', () => {
  test(
    'one size replaces the profile size; refused combinations are invalid-request, never a crash',
    { timeout: 60_000 },
    async () => {
      const engine = await generatedEngine()
      const one = await engine.call('exports.plan', request(engine, 'one', { sizes: [64] }))
      expect(one.profile.size).toBe(64)
      expect(one.profile.sizes).toBeUndefined()
      expect(one.size).toBe(64)

      const twice = await engine.refusal('exports.plan', request(engine, 'twice', { sizes: [64, 64] }))
      expect(twice.code).toBe('invalid-request')
      expect(twice.message).toContain('listed twice')

      const sprites = await engine.refusal(
        'exports.plan',
        request(engine, 'sprites', { profile: 'sprites-64', sizes: [32, 64] }),
      )
      expect(sprites.code).toBe('invalid-request')

      const runRefused = await engine.refusal('exports.run', {
        ...request(engine, 'twice-run', { sizes: [32, 32] }),
        replace: false,
      })
      expect(runRefused.code).toBe('invalid-request')
      expect(await exists(path.join(engine.root, 'twice-run'))).toBe(false)
    },
  )

  test("several sizes reach the planner of core as the profile's sizes", { timeout: 60_000 }, async () => {
    const engine = await generatedEngine()
    const plan = await engine.call('exports.plan', request(engine, 'several', { sizes: [64, 32] }))
    expect(plan.profile.sizes).toEqual([64, 32])
    expect(plan.profile.size).toBe('source')
    expect(plan.sizes).toEqual([32, 64])
    expect(plan.problems).toEqual([])

    // Sprite sheets keep one size: the engine refuses the override before the planner, plainly.
    const sprites = await engine.refusal(
      'exports.plan',
      request(engine, 'sprites-several', { profile: 'sprites-64', sizes: [32, 64] }),
    )
    expect(sprites.code).toBe('invalid-request')
    expect(sprites.message).toContain('sprite sheets')
  })
})

describe('kept outputs (D-155)', () => {
  test(
    'only an export of the whole collection can be kept; it is recorded once it succeeded',
    { timeout: 60_000 },
    async () => {
      const engine = await generatedEngine()
      const refused = await engine.refusal('exports.run', {
        ...request(engine, 'chosen', {
          scope: { kind: 'explorer', text: 'stone', language: 'en', filters: {} },
        }),
        replace: false,
        keepInStep: true,
      })
      expect(refused.code).toBe('invalid-request')
      expect(keptOf(await engine.readSettings())).toEqual([])

      // An export that fails (a folder that is not an export) keeps nothing.
      const foreign = path.join(engine.root, 'foreign')
      await mkdir(foreign, { recursive: true })
      await writeFile(path.join(foreign, 'notes.txt'), 'mine')
      const failed = await exportOnce(engine, request(engine, 'foreign'), { keepInStep: true })
      expect(failed.state).toBe('failed')
      expect(keptOf(await engine.readSettings())).toEqual([])

      const kept = await exportOnce(engine, request(engine, 'kept', { sizes: [128] }), { keepInStep: true })
      expect(kept.state).toBe('succeeded')
      const [line] = keptOf(await engine.readSettings())
      expect(line).toMatchObject({
        library: await realPathOf(engine.dirs.library),
        collectionId: 'blocks',
        profile: 'launcher',
        sizes: [128],
        destination: path.resolve(engine.root, 'kept'),
        zip: false,
        lastRun: null,
      })

      // A second keep of the same destination updates the line, keeps when it was first asked.
      const again = await exportOnce(engine, request(engine, 'kept', { profile: 'web' }), {
        keepInStep: true,
        replace: true,
      })
      expect(again.state).toBe('succeeded')
      const lines = keptOf(await engine.readSettings())
      expect(lines).toHaveLength(1)
      expect(lines[0]?.profile).toBe('web')
      expect(lines[0]?.sizes).toBeUndefined()
      expect(lines[0]?.since).toBe(line?.since)
    },
  )

  test(
    'exports.kept lists the current library; exports.forget removes the line and never the files',
    { timeout: 60_000 },
    async () => {
      const engine = await generatedEngine()
      expect((await exportOnce(engine, request(engine, 'kept'), { keepInStep: true })).state).toBe('succeeded')
      const other: KeptOutput = {
        library: path.join(engine.root, 'another-library'),
        collectionId: 'blocks',
        profile: 'launcher',
        destination: path.join(engine.root, 'elsewhere'),
        zip: false,
        since: '2026-12-01T10:00:00.000Z',
        lastRun: null,
      }
      const settings = await engine.readSettings()
      await engine.writeSettings({
        ...settings,
        exports: { ...settings.exports, keptOutputs: [...keptOf(settings), other] },
      })

      expect((await engine.call('exports.kept', { collectionId: null })).outputs).toHaveLength(1)
      expect((await engine.call('exports.kept', { collectionId: 'blocks' })).outputs).toHaveLength(1)
      expect((await engine.call('exports.kept', { collectionId: 'nothing-here' })).outputs).toEqual([])

      const destination = path.resolve(engine.root, 'kept')
      const before = await readdir(destination)
      const after = await engine.call('exports.forget', { collectionId: 'blocks', destination, confirm: true })
      expect(after.outputs).toEqual([])
      expect(await readdir(destination)).toEqual(before)
      // The other library's line stays.
      expect(keptOf(await engine.readSettings()).map((output) => keptOutputKey(output))).toEqual([keptOutputKey(other)])

      const missing = await engine.refusal('exports.forget', { collectionId: 'blocks', destination, confirm: true })
      expect(missing.code).toBe('not-found')
      const unconfirmed = await engine.refusal('exports.forget', { collectionId: 'blocks', destination } as never)
      expect(unconfirmed.code).toBe('not-confirmed')
    },
  )

  test(
    'after an integration each kept output is exported again as an operation, and its last run recorded',
    { timeout: 90_000 },
    async () => {
      const engine = await generatedEngine('current')
      expect((await exportOnce(engine, request(engine, 'kept'), { keepInStep: true })).state).toBe('succeeded')
      // A second kept output whose folder holds something else: refused by core, recorded as failed.
      const foreign = path.join(engine.root, 'foreign')
      await mkdir(foreign, { recursive: true })
      await writeFile(path.join(foreign, 'notes.txt'), 'mine')
      const settings = await engine.readSettings()
      const line = keptOf(settings)[0] as KeptOutput
      await engine.writeSettings({
        ...settings,
        exports: { ...settings.exports, keptOutputs: [line, { ...line, destination: foreign, profile: 'web' }] },
      })
      // Other fields of settings.json that must survive every write.
      await engine.call('exports.saveProfile', {
        profile: { name: 'mine', label: 'Mine', size: 32 },
        replaces: null,
      })
      await engine.call('settings.update', { desktop: { reduceMotion: true } })

      const preview = await engine.finished(
        (await engine.call('updates.preview', { id: 'blocks', version: '26.3' })).operationId,
      )
      expect(preview.state).toBe('succeeded')
      expect(engine.studio.at(-1)?.stages?.export).toBe('pending')
      await engine.call('updates.decide', {
        id: 'blocks',
        selection: { allNew: true, allUpdated: true },
        decision: 'accepted',
      })
      const exportsBefore = new Set(engine.operations.filter((op) => op.kind === 'export').map((op) => op.id))
      const integrated = await engine.finished(
        (await engine.call('collections.integrate', { id: 'blocks', confirm: true })).operationId,
      )
      expect(integrated.state).toBe('succeeded')

      await engine.until(() => engine.studio.at(-1)?.stages?.export === 'failed', 30_000, 'the export stage to end')
      const after = await engine.readSettings()
      const [kept, refused] = keptOf(after)
      expect(kept?.lastRun).toMatchObject({ ok: true, message: null })
      expect(refused?.lastRun?.ok).toBe(false)
      expect(refused?.lastRun?.message).toEqual(expect.any(String))
      expect(await readdir(foreign)).toEqual(['notes.txt'])

      // Two normal export operations, after the integration, the window's list shows them.
      const started = engine.operations.filter((op) => op.kind === 'export' && !exportsBefore.has(op.id))
      expect(new Set(started.map((op) => op.id)).size).toBe(2)
      const succeeded = started.find((op) => op.state === 'succeeded')
      expect(succeeded === undefined ? null : engine.exportResult(succeeded).previous).toEqual(expect.any(String))
      expect(engine.studio.at(-1)?.stages?.integrate).toBe('done')

      // Nothing else of settings.json was lost.
      expect(after.exports?.profiles?.map((profile) => profile.name)).toEqual(['mine'])
      expect(after.desktop?.reduceMotion).toBe(true)
      expect(after.licenseOwnership).toBeDefined()
    },
  )
})

describe('kept destinations never replace another collection (review I-2)', () => {
  test(
    'a destination kept for another collection, or inside or around another kept one, is refused',
    { timeout: 90_000 },
    async () => {
      const engine = await generatedEngine()
      await engine.newCollection('other', { kind: 'custom' })
      await engine.generateAndIntegrate('other')
      expect((await exportOnce(engine, request(engine, 'kept'), { keepInStep: true })).state).toBe('succeeded')

      const same = await engine.refusal('exports.run', {
        ...request(engine, 'kept', { collectionId: 'other' }),
        replace: true,
        keepInStep: true,
      })
      expect(same.code).toBe('kept-destination-taken')
      expect(same.message).toContain('"blocks"')

      const inside = await engine.refusal('exports.run', {
        ...request(engine, path.join('kept', 'inner'), { collectionId: 'other' }),
        replace: false,
        keepInStep: true,
      })
      expect(inside.code).toBe('kept-destination-taken')

      await mkdir(path.join(engine.root, 'nest'), { recursive: true })
      expect((await exportOnce(engine, request(engine, path.join('nest', 'a')), { keepInStep: true })).state).toBe(
        'succeeded',
      )
      const around = await engine.refusal('exports.run', {
        ...request(engine, 'nest', { collectionId: 'other' }),
        replace: false,
        keepInStep: true,
      })
      expect(around.code).toBe('kept-destination-taken')

      // The same collection keeping the same destination again is still an update of its line.
      const again = await exportOnce(engine, request(engine, 'kept', { profile: 'web' }), {
        keepInStep: true,
        replace: true,
      })
      expect(again.state).toBe('succeeded')
      expect(keptOf(await engine.readSettings())).toHaveLength(2)
      // Nothing was written for the refused requests.
      expect(await exists(path.join(engine.root, 'kept', 'inner'))).toBe(false)
    },
  )

  test(
    "a refresh finds another collection's export at its destination: it fails and replaces nothing",
    { timeout: 90_000 },
    async () => {
      const engine = await generatedEngine('current')
      await engine.newCollection('other', { kind: 'custom' })
      await engine.generateAndIntegrate('other')
      // An export of "other", written there without keeping it; then a line of "blocks" pointing at
      // it, as a hand-edited settings.json or an older version could leave.
      expect((await exportOnce(engine, request(engine, 'shared', { collectionId: 'other' }))).state).toBe('succeeded')
      const destination = path.resolve(engine.root, 'shared')
      const settings = await engine.readSettings()
      const line: KeptOutput = {
        library: await realPathOf(engine.dirs.library),
        collectionId: 'blocks',
        profile: 'launcher',
        destination,
        zip: false,
        since: '2026-12-01T10:00:00.000Z',
        lastRun: null,
      }
      await engine.writeSettings({ ...settings, exports: { ...settings.exports, keptOutputs: [line] } })
      const before = await readdir(destination)

      await engine.finished((await engine.call('updates.preview', { id: 'blocks', version: '26.3' })).operationId)
      await engine.call('updates.decide', {
        id: 'blocks',
        selection: { allNew: true, allUpdated: true },
        decision: 'accepted',
      })
      const integrated = await engine.finished(
        (await engine.call('collections.integrate', { id: 'blocks', confirm: true })).operationId,
      )
      expect(integrated.state).toBe('succeeded')
      await engine.until(() => engine.studio.at(-1)?.stages?.export === 'failed', 30_000, 'the export stage to end')

      const [after] = keptOf(await engine.readSettings())
      expect(after?.lastRun?.ok).toBe(false)
      expect(after?.lastRun?.message).toContain('holds an export of the collection "other"')
      expect(await readdir(destination)).toEqual(before)
    },
  )
})

describe('settings.json kept whole', () => {
  test(
    'saving and deleting a profile or updating settings never drops kept outputs; reduceMotion round-trips',
    { timeout: 60_000 },
    async () => {
      const engine = await startTestEngine()
      const line: KeptOutput = {
        library: await realPathOf(engine.dirs.library),
        collectionId: 'blocks',
        profile: 'launcher',
        sizes: [32, 'source'],
        destination: path.join(engine.root, 'out'),
        zip: true,
        since: '2026-12-01T10:00:00.000Z',
        lastRun: { at: '2026-12-02T10:00:00.000Z', ok: false, message: 'refused' },
      }
      await engine.writeSettings({
        schema: 1,
        exports: { keptOutputs: [line] },
        updates: { channel: 'beta' },
      })

      await engine.call('exports.saveProfile', { profile: { name: 'first', size: 64 }, replaces: null })
      await engine.call('exports.saveProfile', { profile: { name: 'second', size: 32 }, replaces: null })
      await engine.call('exports.deleteProfile', { name: 'first', confirm: true })
      await engine.call('settings.update', { desktop: { reduceMotion: true }, game: { memoryMb: 4096 } })

      const view = await engine.call('settings.get', {})
      expect(view.settings.desktop?.reduceMotion).toBe(true)
      expect(view.settings.exports?.keptOutputs).toEqual([line])
      expect(view.settings.exports?.profiles?.map((profile) => profile.name)).toEqual(['second'])
      expect(view.settings.updates?.channel).toBe('beta')

      await engine.call('settings.update', { desktop: { reduceMotion: false } })
      expect((await engine.call('settings.get', {})).settings.desktop?.reduceMotion).toBe(false)
      expect((await engine.readSettings()).exports?.keptOutputs).toEqual([line])
    },
  )
})
