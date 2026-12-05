// The environment of a collection (wave U6A, D-210, D-215): its id, stable and blind to the names;
// every pack kept, compatible or accepted, within the version's limit, or an EnvironmentError that
// names the pack; the sources of its images, the game last.
import { createHash } from 'node:crypto'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { AssetSourcesSchema, modSourceId, type ResourcePackRef } from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import {
  EnvironmentError,
  environmentId,
  environmentSources,
  resolveEnvironment,
} from '../../src/environments/environment.ts'
import { createModStore } from '../../src/environments/modStore.ts'
import { createPackStore } from '../../src/environments/packStore.ts'
import type { ModGame } from '../../src/environments/types.ts'
import { fabricJar, sha256 } from './modFixtures.ts'
import { clientJar, image, mcmeta, packZip, tempDir, writeIn } from './packFixtures.ts'

const A = 'a'.repeat(64)
const B = 'b'.repeat(64)
const C = 'c'.repeat(64)
const ref = (sha256: string, allowIncompatible = false, name = 'Pack'): ResourcePackRef => ({
  sha256,
  name,
  allowIncompatible,
})

describe('the id of an environment', () => {
  it('is the SHA-256 of the ordered packs, not of their names or acceptance', () => {
    // An acceptance lets a partial pack load; what the game receives (incompatibleResourcePacks)
    // follows the version's verdict, so the instance does not depend on it.
    const id = environmentId([ref(A), ref(B, true)])
    expect(id).toMatch(/^env-[0-9a-f]{12}$/)
    expect(environmentId([ref(A, false, 'Renamed'), ref(B, true, 'Other')])).toBe(id)
    expect(environmentId([ref(A, true), ref(B, false)])).toBe(id)
    expect(environmentId([ref(B, true), ref(A)])).not.toBe(id)
    expect(environmentId([ref(A)])).not.toBe(id)
    expect(() => environmentId([])).toThrow(RangeError)
  })
})

describe('resolving an environment', () => {
  async function setup() {
    const dir = await tempDir('env')
    const packs = createPackStore({ dataDir: dir, now: () => new Date('2026-12-05T10:00:00Z') })
    const keep = async (name: string, pack: Record<string, unknown>) =>
      (
        await packs.import(
          await writeIn(dir, `${name}.zip`, packZip({ 'pack.mcmeta': mcmeta(pack), 'assets/x.png': image(name) })),
          'zip',
        )
      ).pack
    return {
      packs,
      made34: await keep('made34', { pack_format: 34 }),
      made15: await keep('made15', { pack_format: 15 }),
      modern: await keep('modern', { min_format: 69, max_format: 75 }),
      jar121: await clientJar(dir, { resource: 34, data: 48 }),
    }
  }

  async function problemOf(promise: Promise<unknown>) {
    const error = await promise.catch((caught: unknown) => caught)
    if (!(error instanceof EnvironmentError)) throw new Error('no EnvironmentError')
    return { problem: error.problem, pack: error.pack?.sha256 ?? null, verdict: error.compatibility?.verdict ?? null }
  }

  it('has no environment without packs', async () => {
    const { packs } = await setup()
    expect(await resolveEnvironment(packs, [], '1.21.1', null)).toBeNull()
  })

  it('resolves kept packs, compatible or accepted, top first', async () => {
    const { packs, made34, made15, jar121 } = await setup()
    const refs = [ref(made34.sha256, false, 'made34'), ref(made15.sha256, true, 'made15')]
    const environment = await resolveEnvironment(packs, refs, '1.21.1', jar121)
    expect(environment?.id).toBe(environmentId(refs))
    expect(environment?.version).toBe('1.21.1')
    expect(environment?.packs.map((pack) => [pack.sourceId, pack.compatibility.verdict, pack.zipPath])).toEqual([
      [`pack-${made34.sha256.slice(0, 12)}`, 'compatible', packs.zipPath(made34.sha256)],
      [`pack-${made15.sha256.slice(0, 12)}`, 'partial', packs.zipPath(made15.sha256)],
    ])
    const sources = environmentSources(environment as NonNullable<typeof environment>)
    expect(AssetSourcesSchema.parse(sources)).toEqual([
      { id: `pack-${made34.sha256.slice(0, 12)}`, kind: 'resource-pack', name: 'made34', sha256: made34.sha256 },
      { id: `pack-${made15.sha256.slice(0, 12)}`, kind: 'resource-pack', name: 'made15', sha256: made15.sha256 },
      { id: 'minecraft', kind: 'game', name: 'Minecraft 1.21.1', sha256: null },
    ])
  })

  it('names the first problem, top first', async () => {
    const { packs, made34, made15, modern, jar121 } = await setup()
    expect(await problemOf(resolveEnvironment(packs, [ref(made15.sha256)], '1.21.1', jar121))).toEqual({
      problem: 'pack-not-accepted',
      pack: made15.sha256,
      verdict: 'partial',
    })
    expect(await problemOf(resolveEnvironment(packs, [ref(modern.sha256, true)], '1.21.1', jar121))).toEqual({
      problem: 'pack-incompatible',
      pack: modern.sha256,
      verdict: 'incompatible',
    })
    expect(await problemOf(resolveEnvironment(packs, [ref(made34.sha256), ref(A)], '1.21.1', jar121))).toEqual({
      problem: 'pack-missing',
      pack: A,
      verdict: null,
    })
    expect(await problemOf(resolveEnvironment(packs, [ref(made34.sha256)], '1.21.1', null))).toMatchObject({
      problem: 'version-format-unknown',
    })
    expect(await problemOf(resolveEnvironment(packs, [ref(made34.sha256)], '1.5.2', null))).toMatchObject({
      problem: 'texture-packs',
    })
    const two = [ref(made34.sha256, true), ref(made15.sha256, true)]
    expect(await problemOf(resolveEnvironment(packs, two, '1.6.4', null))).toMatchObject({ problem: 'too-many-packs' })
    // One pack in 1.6.4: a format other than 1 is accepted first (the game itself does not compare).
    const one = await resolveEnvironment(packs, [ref(made34.sha256, true)], '1.6.4', null)
    expect(one?.packs[0]?.compatibility).toMatchObject({ verdict: 'partial', reason: 'newer-format' })
  })

  it('gives a packs-only environment exactly as before mods existed', async () => {
    const { packs, made34, jar121 } = await setup()
    const refs = [ref(made34.sha256, false, 'made34')]
    const mods = createModStore({ dataDir: await tempDir('nomods') })
    const before = await resolveEnvironment(packs, refs, '1.21.1', jar121)
    const withNoMods = await resolveEnvironment(packs, refs, '1.21.1', jar121, { store: mods, refs: [], game: GAME })
    expect(Object.keys(before ?? {})).toEqual(['id', 'version', 'packs'])
    expect(withNoMods).toEqual(before)
    expect(Object.keys(withNoMods ?? {})).toEqual(['id', 'version', 'packs'])
    // The U6A formula, byte for byte: the canonical JSON of the packs' SHA-256, top first.
    const u6a = `env-${createHash('sha256')
      .update(JSON.stringify([made34.sha256]), 'utf8')
      .digest('hex')
      .slice(0, 12)}`
    expect(before?.id).toBe(u6a)
    await expect(
      resolveEnvironment(packs, [], '1.21.1', null, { store: mods, refs: [], game: GAME }),
    ).resolves.toBeNull()
  })
})

const GAME: ModGame = {
  version: '1.21.1',
  family: 'fabric-1.21',
  loader: { kind: 'fabric', version: '0.20.1' },
  javaMajor: 21,
  agentModId: 'cubefolio-agent',
}

describe('the id of an environment with mods', () => {
  const mod = (sha256: string, name = 'Mod') => ({ sha256, name })
  it('covers the packs in order and the mods as a set', () => {
    const id = environmentId([ref(A)], [mod(B), mod(C)])
    expect(id).toMatch(/^env-[0-9a-f]{12}$/)
    expect(environmentId([ref(A, true, 'Renamed')], [mod(C, 'x'), mod(B, 'y')])).toBe(id)
    const identity = JSON.stringify({ mods: [B, C], resourcePacks: [A] })
    expect(id).toBe(`env-${createHash('sha256').update(identity, 'utf8').digest('hex').slice(0, 12)}`)
    expect(environmentId([ref(A)], [mod(B)])).not.toBe(id)
    expect(environmentId([], [mod(B), mod(C)])).not.toBe(id)
    expect(environmentId([ref(A)], [])).toBe(environmentId([ref(A)]))
    expect(environmentId([ref(A)], [mod(B)])).not.toBe(environmentId([ref(A)]))
    expect(() => environmentId([], [])).toThrow(RangeError)
  })
})

describe('resolving an environment with mods', () => {
  async function setup() {
    const dir = await tempDir('envmods')
    const store = createModStore({ dataDir: dir, now: () => new Date('2026-12-05T10:00:00Z') })
    const keep = async (bytes: Buffer, approve = true) => {
      const { mod } = await store.importJar(await writeIn(dir, `${sha256(bytes)}.jar`, bytes))
      if (approve) await store.approve([mod.sha256], new Date('2026-12-05T10:00:00Z'))
      return { sha256: mod.sha256, name: mod.name }
    }
    const loader = fabricJar({ id: 'fabric-resource-loader-v0', version: '3.0.0' })
    return {
      store,
      keep,
      api: await keep(fabricJar({ id: 'fabric-api', version: '0.100.0' }, {}, { 'META-INF/jars/loader.jar': loader })),
      zeta: await keep(fabricJar({ id: 'zeta' }, { 'assets/zeta/x.png': 'z' })),
      alpha: await keep(fabricJar({ id: 'alpha', name: 'Alpha Mod' }, { 'assets/alpha/x.png': 'a' })),
    }
  }

  async function problemOf(promise: Promise<unknown>) {
    const error = await promise.catch((caught: unknown) => caught)
    if (!(error instanceof EnvironmentError)) throw error instanceof Error ? error : new Error('no EnvironmentError')
    return { problem: error.problem, mod: error.mod?.sha256 ?? null, checks: error.modChecks, message: error.message }
  }

  it('resolves kept, approved mods as a set, with their checks and sources', async () => {
    const { store, api, zeta, alpha } = await setup()
    const packs = createPackStore({ dataDir: await tempDir('nopacks') })
    const refs = [zeta, alpha, api]
    const environment = await resolveEnvironment(packs, [], '1.21.1', null, { store, refs, game: GAME })
    if (environment === null) throw new Error('no environment')
    expect(environment.id).toBe(environmentId([], refs))
    expect(environment.packs).toEqual([])
    expect(environment.mods?.map((mod) => mod.ref.sha256)).toEqual([zeta, alpha, api].map((m) => m.sha256).sort())
    const apiMod = environment.mods?.find((mod) => mod.ref.sha256 === api.sha256)
    expect(apiMod).toMatchObject({ jarPath: store.jarPath(api.sha256), sourceId: modSourceId(api.sha256) })
    const nested = apiMod?.record.nested[0]?.sha256 ?? ''
    expect(apiMod?.nestedJarPaths).toEqual({ [nested]: store.nestedJarPath(nested) })
    expect(environment.modChecks?.launchable).toBe(true)
    expect(environment.modResourcesLoaded).toBe(true)
    const sources = AssetSourcesSchema.parse(environmentSources(environment))
    expect(sources.map((source) => [source.kind, source.name])).toEqual([
      ['mod', 'zeta'],
      ['mod', 'fabric-api'],
      ['mod', 'Alpha Mod'],
      ['game', 'Minecraft 1.21.1'],
    ])
    const without = await resolveEnvironment(packs, [], '1.21.1', null, { store, refs: [zeta, alpha], game: GAME })
    expect(without?.modResourcesLoaded).toBe(false)
  })

  it('lists the packs first, then the mods, then the game', async () => {
    const { store, alpha } = await setup()
    const dir = await tempDir('packsmods')
    const packs = createPackStore({ dataDir: dir })
    const { pack } = await packs.import(
      await writeIn(dir, 'p.zip', packZip({ 'pack.mcmeta': mcmeta({ pack_format: 34 }), 'assets/x.png': image('x') })),
      'zip',
    )
    const packRef = ref(pack.sha256, false, 'p')
    const environment = await resolveEnvironment(packs, [packRef], '1.21.1', await clientJar(dir, 34), {
      store,
      refs: [alpha],
      game: GAME,
    })
    if (environment === null) throw new Error('no environment')
    expect(environment.id).toBe(environmentId([packRef], [alpha]))
    expect(environmentSources(environment).map((source) => source.kind)).toEqual(['resource-pack', 'mod', 'game'])
  })

  it('names the first problem of the mods, with every check attached', async () => {
    const { store, keep, alpha } = await setup()
    const packs = createPackStore({ dataDir: await tempDir('nopacks') })
    const resolve = (refs: { sha256: string; name: string }[], game: ModGame = GAME) =>
      resolveEnvironment(packs, [], '1.21.1', null, { store, refs, game })

    const unsupported = await problemOf(resolve([alpha], { ...GAME, loader: null, family: null }))
    expect(unsupported).toMatchObject({ problem: 'mods-not-supported', mod: null })
    expect(unsupported.checks?.launchable).toBe(false)

    const absent = { sha256: '0'.repeat(64), name: 'Gone' }
    expect(await problemOf(resolve([alpha, absent]))).toMatchObject({ problem: 'mod-missing', mod: absent.sha256 })

    const fresh = await keep(fabricJar({ id: 'fresh' }), false)
    expect(await problemOf(resolve([alpha, fresh]))).toMatchObject({ problem: 'mod-not-approved', mod: fresh.sha256 })

    const renderer = await keep(fabricJar({ id: 'sodium' }))
    const checks = await problemOf(resolve([alpha, renderer]))
    expect(checks).toMatchObject({ problem: 'mod-checks', mod: renderer.sha256 })
    expect(checks.checks?.checks.some((check) => check.code === 'renderer-replaced')).toBe(true)
  })

  it('refuses a mod whose nested jar is no longer kept', async () => {
    const { store, api } = await setup()
    const packs = createPackStore({ dataDir: await tempDir('nopacks') })
    const record = await store.get(api.sha256)
    await rm(store.nestedJarPath(record?.nested[0]?.sha256 ?? ''))
    const problem = await problemOf(resolveEnvironment(packs, [], '1.21.1', null, { store, refs: [api], game: GAME }))
    expect(problem).toMatchObject({ problem: 'mod-missing', mod: api.sha256 })
    expect(problem.message).toMatch(/nested jar/)
  })

  it('refuses a mod whose kept nested jar was changed, even at the same size (U6B review P3)', async () => {
    const { store, api } = await setup()
    const packs = createPackStore({ dataDir: await tempDir('nopacks') })
    const record = await store.get(api.sha256)
    const file = store.nestedJarPath(record?.nested[0]?.sha256 ?? '')
    const bytes = await readFile(file)
    bytes[bytes.length - 1] = (bytes[bytes.length - 1] ?? 0) ^ 0xff
    await writeFile(file, bytes)
    const problem = await problemOf(resolveEnvironment(packs, [], '1.21.1', null, { store, refs: [api], game: GAME }))
    expect(problem).toMatchObject({ problem: 'mod-missing', mod: api.sha256 })
    expect(problem.message).toMatch(/nested jar .* changed .*import the mod again/)
  })
})
