// An environment of NeoForge mods (wave U6C, D-231, D-234): `modLoader` neoforge, mod resources always
// loaded (NeoForge gives every mod its pack), the mods refused without the version's NeoForge agent, the
// sources in FancyModLoader's order. A Fabric environment keeps U6B's shape (no `modLoader`). Every jar
// here is written by the test.
import { AssetSourcesSchema } from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import { EnvironmentError, environmentSources, resolveEnvironment } from '../../src/environments/environment.ts'
import { createModStore } from '../../src/environments/modStore.ts'
import { createPackStore } from '../../src/environments/packStore.ts'
import type { ModGame } from '../../src/environments/types.ts'
import { fabricJar, sha256 } from './modFixtures.ts'
import { neoforgeJar } from './neoforgeFixtures.ts'
import { tempDir, writeIn } from './packFixtures.ts'

const NEOFORGE: ModGame = {
  version: '1.21.1',
  family: 'neoforge-21.1',
  loader: { kind: 'neoforge', version: '21.1.268' },
  javaMajor: 21,
  agentModId: 'cubefolio_agent',
  fmlVersion: '4.0.45',
}
const FABRIC: ModGame = {
  version: '1.21.1',
  family: 'fabric-1.21',
  loader: { kind: 'fabric', version: '0.20.1' },
  javaMajor: 21,
  agentModId: 'cubefolio-agent',
}

async function setup() {
  const dir = await tempDir('neoforgeenv')
  const store = createModStore({ dataDir: dir, now: () => new Date('2026-12-05T10:00:00Z') })
  const keep = async (bytes: Buffer) => {
    const { mod } = await store.importJar(await writeIn(dir, `${sha256(bytes)}.jar`, bytes))
    await store.approve([mod.sha256], new Date('2026-12-05T10:00:00Z'))
    return { sha256: mod.sha256, name: mod.name }
  }
  return { store, keep, packs: createPackStore({ dataDir: await tempDir('neoforgeenvpacks') }) }
}

describe('an environment of NeoForge mods', () => {
  it('says its loader, loads mod resources, and lists the mods in FancyModLoader order', async () => {
    const { store, keep, packs } = await setup()
    const refs = [
      await keep(neoforgeJar({ modId: 'alpha', displayName: 'Alpha' }, { 'assets/alpha/x.png': 'a' })),
      await keep(neoforgeJar({ modId: 'beta' }, { 'assets/beta/x.png': 'b' })),
      await keep(neoforgeJar({ modId: 'codeonly' })),
    ]
    const environment = await resolveEnvironment(packs, [], '1.21.1', null, {
      store,
      refs,
      game: NEOFORGE,
      loader: 'neoforge',
    })
    if (environment === null) throw new Error('no environment')
    expect(environment.modLoader).toBe('neoforge')
    // No mod provides a resource loader: NeoForge loads every mod's resources itself.
    expect(environment.modResourcesLoaded).toBe(true)
    const sources = AssetSourcesSchema.parse(environmentSources(environment))
    // Loaded alpha, codeonly, beta: the latest first.
    expect(sources.map((source) => [source.kind, source.name])).toEqual([
      ['mod', 'beta'],
      ['mod', 'codeonly'],
      ['mod', 'Alpha'],
      ['game', 'Minecraft 1.21.1'],
    ])
  })

  it('refuses NeoForge mods without the NeoForge agent, and Fabric mods with it', async () => {
    const { store, keep, packs } = await setup()
    const neoforge = [await keep(neoforgeJar({ modId: 'alpha' }))]
    for (const game of [FABRIC, { ...NEOFORGE, loader: null, family: null }]) {
      const error = await resolveEnvironment(packs, [], '1.21.1', null, {
        store,
        refs: neoforge,
        game,
        loader: 'neoforge',
      }).catch((caught: unknown) => caught)
      expect(error).toBeInstanceOf(EnvironmentError)
      expect((error as EnvironmentError).problem).toBe('mods-not-supported')
    }
    const fabric = [await keep(fabricJar({ id: 'zeta' }))]
    const refused = await resolveEnvironment(packs, [], '1.21.1', null, { store, refs: fabric, game: NEOFORGE }).catch(
      (caught: unknown) => caught,
    )
    expect((refused as EnvironmentError).problem).toBe('mods-not-supported')
  })

  it('keeps a Fabric environment as U6B made it: no modLoader', async () => {
    const { store, keep, packs } = await setup()
    const refs = [await keep(fabricJar({ id: 'zeta' }, { 'assets/zeta/x.png': 'z' }))]
    const environment = await resolveEnvironment(packs, [], '1.21.1', null, { store, refs, game: FABRIC })
    expect(environment).not.toBeNull()
    expect(Object.keys(environment ?? {})).not.toContain('modLoader')
    expect(environment?.modResourcesLoaded).toBe(false)
  })

  it("refuses with NeoForge's words, never Fabric Loader's (the real checks)", async () => {
    const { store, keep, packs } = await setup()
    const refused = async (refs: { sha256: string; name: string }[], game: ModGame = NEOFORGE) =>
      (await resolveEnvironment(packs, [], '1.21.1', null, { store, refs, game, loader: 'neoforge' }).catch(
        (caught: unknown) => caught,
      )) as EnvironmentError
    const missing = await refused([
      await keep(neoforgeJar({ modId: 'alpha', dependencies: [{ modId: 'missinglib', versionRange: '[1,)' }] })),
    ])
    expect(missing).toBeInstanceOf(EnvironmentError)
    expect(missing.problem).toBe('mod-checks')
    expect(missing.message).toContain('NeoForge refuses to start')
    expect(missing.message).not.toContain('Fabric')
    const newer = await refused([
      await keep(neoforgeJar({ modId: 'beta', dependencies: [{ modId: 'neoforge', versionRange: '[99,)' }] })),
    ])
    expect(newer.message).toContain('needs NeoForge [99,)')
    expect(newer.message).not.toContain('Fabric')
    // mods-not-supported from the checks: a NeoForge agent that the checks do not see (loader null).
    const unsupported = await refused([await keep(neoforgeJar({ modId: 'gamma' }))], {
      ...NEOFORGE,
      loader: null,
      family: null,
    })
    expect(unsupported.problem).toBe('mods-not-supported')
    expect(unsupported.message).toContain('NeoForge')
    expect(unsupported.message).not.toContain('Fabric')
  })
})
