// The environment of a collection (wave U6A, D-210, D-215): its id, stable and blind to the names;
// every pack kept, compatible or accepted, within the version's limit, or an EnvironmentError that
// names the pack; the sources of its images, the game last.
import { AssetSourcesSchema, type ResourcePackRef } from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import {
  EnvironmentError,
  environmentId,
  environmentSources,
  resolveEnvironment,
} from '../../src/environments/environment.ts'
import { createPackStore } from '../../src/environments/packStore.ts'
import { clientJar, image, mcmeta, packZip, tempDir, writeIn } from './packFixtures.ts'

const A = 'a'.repeat(64)
const B = 'b'.repeat(64)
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
})
