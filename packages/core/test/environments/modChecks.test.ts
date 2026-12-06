// The checks of an environment's mods before any launch (wave U6B, D-222): Fabric Loader 0.20.1's
// resolution (ModResolver, ModSolver) read as checks, with Cubefolio's own rules on top.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  type FabricModMetadata,
  MOD_CHECK_RULES,
  type ModCheck,
  type ModCheckCode,
  ModChecksSchema,
  type ModRecord,
  ModRecordSchema,
} from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import { agentModIdOf, checkMods, describeModCheck, type ModCheckEntry } from '../../src/environments/modChecks.ts'
import type { ModGame } from '../../src/environments/types.ts'

const REPO = join(import.meta.dirname, '..', '..', '..', '..')

const GAME: ModGame = {
  version: '1.21.4',
  family: 'fabric-1.21.2-1.21.4',
  loader: { kind: 'fabric', version: '0.20.1' },
  javaMajor: 21,
  agentModId: 'mas_agent',
}

let counter = 0
const nextSha = () => (++counter).toString(16).padStart(64, '0')

const fabric = (id: string, fields: Partial<FabricModMetadata> = {}): FabricModMetadata => ({
  id,
  version: '1.0.0',
  name: null,
  description: '',
  environment: '*',
  depends: {},
  recommends: {},
  suggests: {},
  breaks: {},
  conflicts: {},
  provides: [],
  jars: [],
  entrypoints: [],
  mixins: 0,
  ...fields,
})

interface NestedSpec {
  readonly path: readonly string[]
  readonly fabric: FabricModMetadata | null
  readonly sha256?: string
}

function record(
  id: string,
  fields: Partial<FabricModMetadata> = {},
  options: {
    nested?: readonly NestedSpec[]
    classJava?: number
    assets?: readonly string[]
    approved?: boolean
    name?: string
    sha256?: string
  } = {},
): ModRecord {
  const value: ModRecord = {
    format: 'mas.mod',
    formatVersion: '1.0',
    sha256: options.sha256 ?? nextSha(),
    fileName: `${id}-1.0.0.jar`,
    name: options.name ?? fields.name ?? id,
    importedAt: '2026-12-05T10:00:00.000Z',
    bytes: 1000,
    files: 10,
    loader: 'fabric',
    fabric: fabric(id, fields),
    nested: (options.nested ?? []).map((nested) => ({
      path: [...nested.path],
      sha256: nested.sha256 ?? nextSha(),
      bytes: 100,
      fabric: nested.fabric,
    })),
    classVersion:
      options.classJava === undefined
        ? null
        : { classMajor: options.classJava + 44, java: options.classJava, file: 'a/A.class' },
    assetNamespaces: [...(options.assets ?? [])],
    approvedAt: options.approved === false ? null : '2026-12-05T10:00:00.000Z',
  }
  return ModRecordSchema.parse(value)
}

const NEOFORGE_METADATA = {
  modLoader: 'javafml',
  loaderVersion: '[1,)',
  license: 'MIT',
  mods: [{ modId: 'demo', version: '1.0.0', name: null, description: '', dependencies: [] }],
  mixins: 0,
  accessTransformers: 0,
}

const entry = (value: ModRecord): ModCheckEntry => ({ ref: { sha256: value.sha256, name: value.name }, record: value })

function run(records: readonly (ModRecord | ModCheckEntry)[], game: ModGame = GAME) {
  const result = checkMods(
    records.map((value) => ('ref' in value ? value : entry(value))),
    game,
  )
  expect(ModChecksSchema.safeParse(result).success).toBe(true)
  return result
}
const codes = (records: readonly (ModRecord | ModCheckEntry)[], game: ModGame = GAME) =>
  run(records, game).checks.map((check) => check.code)
const only = (records: readonly (ModRecord | ModCheckEntry)[], code: ModCheckCode, game: ModGame = GAME) =>
  run(records, game).checks.filter((check) => check.code === code)

describe('checkMods', () => {
  it('has nothing to say without mods, whatever the version', () => {
    expect(checkMods([], { ...GAME, loader: null, family: null, agentModId: null })).toEqual({
      launchable: true,
      checks: [],
    })
  })

  it('accepts a mod whose dependencies are the game, the loader, Java and the agent', () => {
    const mod = record('demo', {
      depends: { minecraft: ['~1.21.4'], fabricloader: ['>=0.16'], java: ['>=21'], mas_agent: ['*'] },
    })
    expect(run([mod])).toEqual({ launchable: true, checks: [] })
  })

  describe('the environment', () => {
    it('mods-not-supported: the family runs no Fabric Loader (Ornithe, or no agent)', () => {
      const mod = record('demo')
      const ornithe = run([mod], { ...GAME, family: 'legacy-1.8', loader: { kind: 'ornithe', version: '0.20.1' } })
      expect(ornithe.launchable).toBe(false)
      expect(ornithe.checks).toEqual([
        expect.objectContaining({ code: 'mods-not-supported', mod: null, found: 'ornithe 0.20.1' }),
      ])
      expect(codes([mod], { ...GAME, family: null, loader: null, agentModId: null })).toEqual(['mods-not-supported'])
    })

    it('mod-missing: a mod of the collection is no longer kept', () => {
      const missing: ModCheckEntry = { ref: { sha256: 'a'.repeat(64), name: 'Gone' }, record: null }
      const checks = only([missing, record('demo')], 'mod-missing')
      expect(checks).toEqual([expect.objectContaining({ mod: null, file: 'Gone', subject: 'a'.repeat(64) })])
    })

    it('not-approved: a mod never accepted to run (D-225)', () => {
      expect(only([record('demo', {}, { approved: false })], 'not-approved')).toEqual([
        expect.objectContaining({ code: 'not-approved', file: 'demo-1.0.0.jar' }),
      ])
    })
  })

  describe('ids (ModResolver, ModSolver UNIQUE_ID)', () => {
    it('renderer-replaced: a mod that replaces the renderer, by id or provides, top-level or nested', () => {
      expect(only([record('sodium')], 'renderer-replaced')[0]).toMatchObject({ subject: 'sodium' })
      expect(only([record('demo', { provides: ['iris'] })], 'renderer-replaced')[0]).toMatchObject({ subject: 'iris' })
      const nested = record('pack', {}, { nested: [{ path: ['META-INF/jars/sodium.jar'], fabric: fabric('sodium') }] })
      expect(only([nested], 'renderer-replaced')[0]).toMatchObject({
        subject: 'sodium',
        file: 'pack-1.0.0.jar › META-INF/jars/sodium.jar',
      })
    })

    it('duplicate-mod: an id of the game, Java, the loader or the agent', () => {
      for (const id of ['minecraft', 'java', 'fabricloader', 'mas_agent']) {
        expect(
          only(
            [
              record(
                id === 'minecraft' || id === 'java' ? 'demo' : id,
                id === 'minecraft' || id === 'java' ? { provides: [id] } : {},
              ),
            ],
            'duplicate-mod',
          )[0],
        ).toMatchObject({
          subject: id,
        })
      }
    })

    it('duplicate-mod: two jars giving the same id (the loader would load one of them only)', () => {
      const a = record('demo', { version: '1.0.0' })
      const b = record('demo', { version: '2.0.0' })
      expect(only([a, b], 'duplicate-mod')).toHaveLength(2)
      expect(
        only([record('one', { provides: ['shared'] }), record('two', { provides: ['shared'] })], 'duplicate-mod')[0],
      ).toMatchObject({
        subject: 'shared',
      })
    })

    it('a nested jar whose id a top-level mod gives is simply not loaded (ModSolver: one mod per id)', () => {
      const api = record(
        'fabric-api',
        {},
        { nested: [{ path: ['META-INF/jars/lib.jar'], fabric: fabric('lib', { version: '1.0.0' }) }] },
      )
      const lib = record('lib', { version: '2.0.0' })
      expect(run([api, lib])).toEqual({ launchable: true, checks: [] })
    })
  })

  describe('depends (ModSolver: a hard dependency fails the launch)', () => {
    it('missing-dependency: no jar gives the id', () => {
      const checks = only([record('demo', { depends: { 'fabric-api': ['*'] } })], 'missing-dependency')
      expect(checks).toHaveLength(1)
      expect(checks[0]).toMatchObject({ subject: 'fabric-api', expected: '*', found: null, mod: { id: 'demo' } })
    })

    it('dependency-version: the id is there at a version the predicates refuse', () => {
      const demo = record('demo', { depends: { lib: ['>=2.0.0', '1.5.x'] } })
      expect(only([demo, record('lib', { version: '1.0.0' })], 'dependency-version')[0]).toMatchObject({
        subject: 'lib',
        expected: '>=2.0.0 or 1.5.x',
        found: '1.0.0',
      })
      expect(run([demo, record('lib', { version: '1.5.3' })]).launchable).toBe(true)
    })

    it('a dependency met through provides and through a nested jar', () => {
      const api = record(
        'fabric-api',
        { version: '0.100.0' },
        { nested: [{ path: ['META-INF/jars/base.jar'], fabric: fabric('fabric-api-base', { version: '0.4.0' }) }] },
      )
      expect(run([record('demo', { depends: { 'fabric-api-base': ['>=0.4'] } }), api]).launchable).toBe(true)
      expect(
        run([record('demo', { depends: { compat: ['*'] } }), record('other', { provides: ['compat'] })]).launchable,
      ).toBe(true)
    })

    it('Fabric Loader bundles MixinExtras 0.5.5 (provides com_github_llamalad7_mixinextras)', () => {
      expect(
        run([record('demo', { depends: { mixinextras: ['>=0.4.0'], com_github_llamalad7_mixinextras: ['*'] } })])
          .launchable,
      ).toBe(true)
      expect(only([record('demo', { depends: { mixinextras: ['>=0.6.0'] } })], 'dependency-version')[0]).toMatchObject({
        found: '0.5.5',
      })
    })

    it('minecraft-version, with the version Fabric sees', () => {
      expect(only([record('demo', { depends: { minecraft: ['>=1.21.5'] } })], 'minecraft-version')[0]).toMatchObject({
        subject: 'minecraft',
        expected: '>=1.21.5',
        found: '1.21.4',
      })
      const snapshot = { ...GAME, version: '24w14a', family: 'fabric-1.20.5-1.21.1' }
      expect(
        only([record('demo', { depends: { minecraft: ['>=1.20.5'] } })], 'minecraft-version', snapshot)[0],
      ).toMatchObject({
        found: '24w14a (1.20.5-alpha.24.14.a)',
      })
      expect(run([record('demo', { depends: { minecraft: ['>=1.20.5-'] } })], snapshot).launchable).toBe(true)
    })

    it('version-not-checked: an id whose Minecraft version Cubefolio cannot compute', () => {
      const fools = { ...GAME, version: '24w14potato', family: 'fabric-1.20.5-1.21.1' }
      const result = run([record('demo', { depends: { minecraft: ['>=1.20.5'] } })], fools)
      expect(result.launchable).toBe(true)
      expect(result.checks).toEqual([
        expect.objectContaining({ code: 'version-not-checked', subject: 'minecraft', found: '24w14potato' }),
      ])
    })

    it('loader-version and java-version', () => {
      expect(only([record('demo', { depends: { fabricloader: ['>=0.21'] } })], 'loader-version')[0]).toMatchObject({
        expected: '>=0.21',
        found: '0.20.1',
      })
      expect(only([record('demo', { depends: { java: ['>=25'] } })], 'java-version')[0]).toMatchObject({
        expected: '>=25',
        found: '21',
      })
    })

    it('class-version: classes for a later Java than the runtime of the version', () => {
      expect(only([record('demo', {}, { classJava: 25 })], 'class-version')[0]).toMatchObject({
        subject: 'java',
        expected: '25',
        found: '21',
      })
      expect(run([record('demo', {}, { classJava: 21 })]).launchable).toBe(true)
    })

    it('an unknown Java runtime: one note for the environment, Java checks skipped', () => {
      const result = run([record('demo', { depends: { java: ['>=25'] } }, { classJava: 25 })], {
        ...GAME,
        javaMajor: null,
      })
      expect(result.checks).toEqual([
        expect.objectContaining({ code: 'version-not-checked', mod: null, subject: 'java' }),
      ])
    })

    it('an optional nested jar whose dependencies fail is dropped without error, unless something needs it', () => {
      const nested = {
        path: ['META-INF/jars/extra.jar'],
        fabric: fabric('extra', { depends: { minecraft: ['>=1.22'] } }),
      }
      expect(run([record('demo', {}, { nested: [nested] })]).launchable).toBe(true)
      const needed = run([record('demo', { depends: { extra: ['*'] } }, { nested: [nested] })])
      expect(needed.checks.map((check) => [check.code, check.file])).toEqual([
        ['minecraft-version', 'demo-1.0.0.jar › META-INF/jars/extra.jar'],
      ])
    })

    it('a dependency on a mod only present for the server is softened to a suggestion (ModResolver, schema 1)', () => {
      const server = record('srv', { environment: 'server', version: '1.0.0' })
      const result = run([record('demo', { depends: { srv: ['*'] } }), server])
      expect(result.launchable).toBe(true)
      expect(result.checks.map((check) => check.code)).toEqual(['server-only', 'missing-suggested'])
    })
  })

  describe('breaks, conflicts, recommends, suggests', () => {
    it('breaks: a loaded mod at a version it matches', () => {
      const demo = record('demo', { breaks: { lib: ['<2.0.0'] } })
      expect(only([demo, record('lib', { version: '1.0.0' })], 'breaks')[0]).toMatchObject({
        subject: 'lib',
        expected: '<2.0.0',
        found: '1.0.0',
      })
      expect(run([demo, record('lib', { version: '2.0.0' })]).launchable).toBe(true)
      expect(run([demo]).launchable).toBe(true)
    })

    it('breaks on a mod whose version Cubefolio does not know (U6B review P3): `*` refuses, else a note', () => {
      // ModDependencyImpl.matches: `*` (an empty predicate) matches every version, so Fabric Loader
      // refuses whatever version the agent, Java or Minecraft has (resolution.breaks.invalid).
      const fools = { ...GAME, version: '24w14potato', family: 'fabric-1.20.5-1.21.1' }
      const noJava = { ...GAME, javaMajor: null }
      const all = (name: string) => record('demo', { breaks: { [name]: ['*'] } })
      expect(only([all('mas_agent')], 'breaks')[0]).toMatchObject({ subject: 'mas_agent', expected: '*' })
      expect(run([all('mas_agent')]).launchable).toBe(false)
      expect(only([all('minecraft')], 'breaks', fools)[0]).toMatchObject({ subject: 'minecraft', found: '24w14potato' })
      expect(only([all('java')], 'breaks', noJava)[0]).toMatchObject({ subject: 'java' })
      // A range Cubefolio cannot test: never silent, the game checks it at launch.
      const some = (name: string) => record('demo', { breaks: { [name]: ['<2.0.0'] } })
      const agent = run([some('mas_agent')])
      expect(agent.launchable).toBe(true)
      expect(agent.checks).toEqual([
        expect.objectContaining({ code: 'version-not-checked', subject: 'mas_agent', expected: '<2.0.0' }),
      ])
      expect(describeModCheck(agent.checks[0] as ModCheck)).toContain('capture agent')
      expect(run([some('minecraft')], fools).checks).toEqual([
        expect.objectContaining({ code: 'version-not-checked', subject: 'minecraft', found: '24w14potato' }),
      ])
      expect(run([some('java')], noJava).checks).toEqual([
        expect.objectContaining({ code: 'version-not-checked', mod: null, subject: 'java' }),
      ])
      // A nested jar that breaks every version of the agent is not loaded (IF_POSSIBLE), silently.
      const nested = { path: ['META-INF/jars/x.jar'], fabric: fabric('xtra', { breaks: { mas_agent: ['*'] } }) }
      expect(run([record('host', {}, { nested: [nested] })])).toEqual({ launchable: true, checks: [] })
    })

    it('escapes the bidirectional and invisible characters a jar gives (U6B review P3)', () => {
      const rlo = '\u202E'
      const demo = record(
        'demo',
        { version: `1.0${rlo}`, breaks: { lib: [`<2.0${rlo}`, '*'] } },
        { name: `Old${rlo}Name` },
      )
      const lib = record('lib', { version: `1.5${rlo}` })
      const check = only([demo, lib], 'breaks')[0] as ModCheck
      expect(check.mod).toMatchObject({ name: 'Old<U+202E>Name', version: '1.0<U+202E>' })
      expect(check.expected).toBe('<2.0<U+202E> or *')
      expect(check.found).toBe('1.5<U+202E>')
      expect(describeModCheck(check)).not.toContain(rlo)
    })

    it('conflicts: a warning, both are loaded', () => {
      const result = run([record('demo', { conflicts: { lib: ['*'] } }), record('lib')])
      expect(result.launchable).toBe(true)
      expect(result.checks).toEqual([expect.objectContaining({ code: 'conflicts', level: 'warning', subject: 'lib' })])
    })

    it('missing-recommended (warning) and missing-suggested (note)', () => {
      const result = run([
        record('demo', { recommends: { modmenu: ['*'] }, suggests: { lib: ['>=2'] } }),
        record('lib', { version: '1.0.0' }),
      ])
      expect(result.launchable).toBe(true)
      expect(result.checks).toEqual([
        expect.objectContaining({ code: 'missing-recommended', subject: 'modmenu', found: null }),
        expect.objectContaining({ code: 'missing-suggested', subject: 'lib', found: '1.0.0' }),
      ])
    })
  })

  describe('environment and resources', () => {
    it('server-only: the client does not load it, nor its nested jars', () => {
      const server = record(
        'srv',
        { environment: 'server' },
        { nested: [{ path: ['META-INF/jars/sodium.jar'], fabric: fabric('sodium') }] },
      )
      expect(codes([server])).toEqual(['server-only'])
    })

    it('no-resource-loader: mods with assets and no Fabric resource loader', () => {
      const assets = record('demo', {}, { assets: ['demo'] })
      expect(only([assets], 'no-resource-loader')[0]).toMatchObject({ mod: { id: 'demo' } })
      const api = record(
        'fabric-api',
        {},
        { nested: [{ path: ['META-INF/jars/rl.jar'], fabric: fabric('fabric-resource-loader-v0') }] },
      )
      expect(run([assets, api]).checks).toEqual([])
    })
  })

  it('orders errors first, then by mod name and code, and never repeats a check', () => {
    const b = record('bmod', { depends: { x: ['*'] }, recommends: { y: ['*'] } }, { approved: false })
    const a = record('amod', { depends: { x: ['*'] }, suggests: { z: ['*'] } })
    const result = run([b, a])
    expect(result.checks.map((check) => `${check.level} ${check.mod?.id ?? '-'} ${check.code}`)).toEqual([
      'error amod missing-dependency',
      'error bmod not-approved',
      'error bmod missing-dependency',
      'warning bmod missing-recommended',
      'info amod missing-suggested',
    ])
    expect(run([a, b])).toEqual(result)
  })

  it('gives every check its level and effect from MOD_CHECK_RULES', () => {
    const result = run([
      record(
        'demo',
        { depends: { missing: ['*'], minecraft: ['>=2'] }, breaks: { lib: ['*'] }, conflicts: { lib: ['*'] } },
        { approved: false, classJava: 30, assets: ['demo'] },
      ),
      record('lib'),
      record('srv', { environment: 'server' }),
      record('sodium'),
    ])
    for (const check of result.checks) {
      expect([check.level, check.effect]).toEqual([
        MOD_CHECK_RULES[check.code].level,
        MOD_CHECK_RULES[check.code].effect,
      ])
    }
    expect(new Set(result.checks.map((check) => check.code)).size).toBeGreaterThanOrEqual(8)
  })
})

describe('describeModCheck', () => {
  const sentence = (check: ModCheck) => describeModCheck(check)

  it('says the problem, the file, what is expected and found, the effect and the remedy', () => {
    const [check] = only(
      [record('demo', { name: 'Demo Mod', depends: { 'fabric-api': ['>=0.100'] } })],
      'missing-dependency',
    )
    const text = sentence(check as ModCheck)
    expect(text).toContain('Demo Mod')
    expect(text).toContain('demo-1.0.0.jar')
    expect(text).toContain('fabric-api')
    expect(text).toContain('>=0.100')
    expect(text).toContain('import fabric-api >=0.100 yourself')
    expect(text).not.toMatch(/download(s|ed)? automatically/i)
  })

  it('has a sentence for every code, without line breaks', () => {
    const result = run([
      record(
        'demo',
        {
          depends: { missing: ['*'], minecraft: ['>=2'], fabricloader: ['>=1'], java: ['>=99'], lib: ['>=5'] },
          breaks: { lib: ['*'] },
          conflicts: { lib: ['*'] },
          recommends: { r: ['*'] },
          suggests: { s: ['*'] },
        },
        { approved: false, classJava: 30, assets: ['demo'] },
      ),
      record('lib'),
      record('srv', { environment: 'server' }),
      record('sodium'),
      record('one', { provides: ['shared'] }),
      record('two', { provides: ['shared'] }),
      { ref: { sha256: 'b'.repeat(64), name: 'Gone' }, record: null },
    ])
    const extra: ModCheck[] = [
      ...run([record('demo', { depends: { minecraft: ['*'] } })], { ...GAME, version: '20w14infinite' }).checks,
      ...run([record('demo')], { ...GAME, loader: null }).checks,
      // Wave U6C: a NeoForge record among Fabric ones (the other new codes are NeoForge's: neoforgeChecks.test.ts).
      ...run([{ ...record('demo'), loader: 'neoforge', neoforge: NEOFORGE_METADATA } as unknown as ModRecord]).checks,
    ]
    const all = [...result.checks, ...extra]
    const neoforgeOnly = ['incompatible', 'discouraged', 'dependency-cycle']
    expect(new Set(all.map((check) => check.code))).toEqual(
      new Set(Object.keys(MOD_CHECK_RULES).filter((code) => !neoforgeOnly.includes(code))),
    )
    for (const check of all) {
      const text = sentence(check)
      expect(text.length).toBeGreaterThan(40)
      expect(text).not.toMatch(/[\n\r]/)
      expect(text).not.toMatch(/undefined|null|\[object/)
    }
  })
})

describe('agentModIdOf', () => {
  // Wave U6C: the neoforge-* agents declare their id in META-INF/neoforge.mods.toml and run no Fabric Loader.
  const fabricFamilies = (adapters: string) =>
    readdirSync(adapters, { withFileTypes: true }).filter(
      (dirent) => dirent.isDirectory() && !dirent.name.startsWith('neoforge-'),
    )

  it("gives the id each agent's own fabric.mod.json declares", () => {
    const adapters = join(REPO, 'agents', 'adapters')
    const families = fabricFamilies(adapters)
    expect(families.length).toBeGreaterThanOrEqual(14)
    for (const { name: family } of families) {
      const declared = JSON.parse(
        readFileSync(join(adapters, family, 'src', 'main', 'resources', 'fabric.mod.json'), 'utf8'),
      ) as { id: string }
      expect([family, agentModIdOf(family)]).toEqual([family, declared.id])
    }
  })

  it('every agent family runs Fabric Loader 0.20.1, whose bundled mods the checks know', () => {
    const adapters = join(REPO, 'agents', 'adapters')
    for (const { name: family } of fabricFamilies(adapters)) {
      const properties = readFileSync(join(adapters, family, 'gradle.properties'), 'utf8')
      expect([family, /^loader_version=(.+)$/m.exec(properties)?.[1]?.trim()]).toEqual([family, '0.20.1'])
    }
  })

  it('refuses a family it does not know', () => {
    expect(() => agentModIdOf('fabric-9.9')).toThrow()
  })
})
