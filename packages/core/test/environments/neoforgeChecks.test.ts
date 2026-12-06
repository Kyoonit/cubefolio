// The checks of an environment's NeoForge mods before any launch (wave U6C, D-231): FancyModLoader's own
// rules (ModSorter, ModValidator, UniqueModListBuilder, JarJarSelector, VersionSupportMatrix) read as
// checks, with Cubefolio's own on top. The behaviours were read in FML 3.0.45 to 12.0.17 (M1 note).
import {
  type FabricModMetadata,
  MOD_CHECK_RULES,
  type ModCheck,
  type ModCheckCode,
  ModChecksSchema,
  type ModRecord,
  ModRecordSchema,
  type NeoForgeDependency,
  type NeoForgeModEntry,
  type NestedMod,
} from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import { checkMods, describeModCheck, type ModCheckEntry } from '../../src/environments/modChecks.ts'
import { checkNeoForgeMods, javaFmlVersionOf, shownRange } from '../../src/environments/neoforgeChecks.ts'
import type { ModGame } from '../../src/environments/types.ts'

const GAME: ModGame = {
  version: '1.21.1',
  family: 'neoforge-1.20.5-1.21.1',
  loader: { kind: 'neoforge', version: '21.1.268' },
  javaMajor: 21,
  agentModId: 'mas_agent',
  fmlVersion: '4.0.45',
}
const GAME_26: ModGame = {
  version: '26.3',
  family: 'neoforge-26',
  loader: { kind: 'neoforge', version: '26.3.0.119' },
  javaMajor: 25,
  agentModId: 'mas_agent',
  fmlVersion: '12.0.17',
}

let counter = 0
const nextSha = () => (++counter).toString(16).padStart(64, '0')

const dep = (modId: string, fields: Partial<NeoForgeDependency> = {}): NeoForgeDependency => ({
  modId,
  type: 'required',
  versionRange: ' ',
  ordering: 'NONE',
  side: 'BOTH',
  reason: null,
  ...fields,
})
const mod = (modId: string, dependencies: NeoForgeDependency[] = [], version = '1.0.0'): NeoForgeModEntry => ({
  modId,
  version,
  name: null,
  description: '',
  dependencies,
})
const metadata = (mods: NeoForgeModEntry[], fields: { modLoader?: string; loaderVersion?: string } = {}) => ({
  modLoader: fields.modLoader ?? 'javafml',
  loaderVersion: fields.loaderVersion ?? '[1,)',
  license: 'MIT',
  mods,
  mixins: 0,
  accessTransformers: 0,
})

interface NestedSpec {
  readonly name: string
  readonly group?: string
  readonly version: string
  readonly range: string
  readonly mods?: NeoForgeModEntry[]
  readonly sha256?: string
}

function record(
  mods: NeoForgeModEntry | NeoForgeModEntry[],
  options: {
    nested?: readonly NestedSpec[]
    classJava?: number
    approved?: boolean
    modLoader?: string
    loaderVersion?: string
  } = {},
): ModRecord {
  const list = Array.isArray(mods) ? mods : [mods]
  const first = list[0] as NeoForgeModEntry
  const nested: NestedMod[] = (options.nested ?? []).map((spec) => ({
    path: [`META-INF/jarjar/${spec.name}-${spec.version}.jar`],
    sha256: spec.sha256 ?? nextSha(),
    bytes: 100,
    fabric: null,
    neoforge: spec.mods === undefined ? null : metadata(spec.mods),
    jarJar: { group: spec.group ?? 'org.example', artifact: spec.name, version: spec.version, range: spec.range },
  }))
  return ModRecordSchema.parse({
    format: 'mas.mod',
    formatVersion: '1.1',
    sha256: nextSha(),
    fileName: `${first.modId}-${first.version}.jar`,
    name: first.modId,
    importedAt: '2026-12-05T10:00:00.000Z',
    bytes: 1000,
    files: 10,
    loader: 'neoforge',
    neoforge: metadata(list, options),
    nested,
    classVersion:
      options.classJava === undefined
        ? null
        : { classMajor: options.classJava + 44, java: options.classJava, file: 'a/A.class' },
    assetNamespaces: [],
    approvedAt: options.approved === false ? null : '2026-12-05T10:00:00.000Z',
  })
}

const entry = (value: ModRecord): ModCheckEntry => ({ ref: { sha256: value.sha256, name: value.name }, record: value })
function run(records: readonly ModRecord[], game: ModGame = GAME) {
  const result = checkNeoForgeMods(records.map(entry), game)
  expect(ModChecksSchema.safeParse(result).success).toBe(true)
  return result
}
const only = (records: readonly ModRecord[], code: ModCheckCode, game: ModGame = GAME) =>
  run(records, game).checks.filter((check) => check.code === code)
const pick = (check: ModCheck) => ({ subject: check.subject, expected: check.expected, found: check.found })

describe('checkNeoForgeMods', () => {
  it('accepts mods whose dependencies are the game, NeoForge, the agent and each other', () => {
    const a = record(
      mod('alpha', [
        dep('minecraft', { versionRange: '[1.21.1,1.22)' }),
        dep('neoforge', { versionRange: '[21.1,)' }),
        dep('mas_agent'),
        dep('beta', { versionRange: '[1.0,)', ordering: 'AFTER' }),
      ]),
    )
    const b = record(mod('beta'))
    expect(run([a, b])).toEqual({ launchable: true, checks: [] })
    expect(checkMods([a, b].map(entry), GAME, 'neoforge')).toEqual(run([a, b]))
  })

  it('says a required dependency missing, and ignores optional and SERVER ones', () => {
    const a = record(mod('alpha', [dep('gone'), dep('maybe', { type: 'optional' }), dep('server', { side: 'SERVER' })]))
    expect(only([a], 'missing-dependency').map(pick)).toEqual([{ subject: 'gone', expected: '*', found: null }])
    expect(run([a]).checks).toHaveLength(1)
  })

  it('checks the range of a required dependency, and of an optional one that is present', () => {
    const a = record(
      mod('alpha', [dep('beta', { versionRange: '[2.0,)' }), dep('gamma', { type: 'optional', versionRange: '[3,)' })]),
    )
    expect(only([a, record(mod('beta')), record(mod('gamma'))], 'dependency-version').map(pick)).toEqual([
      { subject: 'beta', expected: '[2.0,)', found: '1.0.0' },
      { subject: 'gamma', expected: '[3,)', found: '1.0.0' },
    ])
  })

  it('names minecraft-version and loader-version for the game and NeoForge', () => {
    const a = record(
      mod('alpha', [dep('minecraft', { versionRange: '[1.21.4]' }), dep('neoforge', { versionRange: '[21.4,)' })]),
    )
    expect(only([a], 'minecraft-version').map(pick)).toEqual([
      { subject: 'minecraft', expected: '[1.21.4]', found: '1.21.1' },
    ])
    expect(only([a], 'loader-version').map(pick)).toEqual([
      { subject: 'neoforge', expected: '[21.4,)', found: '21.1.268' },
    ])
  })

  it('lets 1.21.1 stand in for 1.21 and NeoForge 21.0.166 (VersionSupportMatrix, FML 4 to 7)', () => {
    const a = record(
      mod('alpha', [dep('minecraft', { versionRange: '[1.21]' }), dep('neoforge', { versionRange: '[21.0.166]' })]),
    )
    expect(run([a]).checks).toEqual([])
    const other: ModGame = {
      ...GAME,
      version: '1.21.4',
      loader: { kind: 'neoforge', version: '21.4.161' },
      fmlVersion: '6.0.18',
    }
    expect(only([a], 'minecraft-version', other)).toHaveLength(1)
  })

  it('accepts any range for a version FML reads as 0.0NONE (no Implementation-Version)', () => {
    const a = record(mod('alpha', [dep('beta', { versionRange: '[5,)' })]))
    expect(only([a, record(mod('beta', [], '0.0NONE'))], 'dependency-version')).toEqual([])
  })

  it('checks loaderVersion against the javafml version of each FML era', () => {
    // FML 3 to 9: the full FML version; FML 10 on: "<major>.0" (D-231).
    expect(['3.0.45', '4.0.45', '9.0.18', '10.0.32', '12.0.17'].map(javaFmlVersionOf)).toEqual([
      '3.0.45',
      '4.0.45',
      '9.0.18',
      '10.0',
      '12.0',
    ])
    const needs = (range: string) => record(mod('alpha'), { loaderVersion: range })
    expect(only([needs('[4,)')], 'loader-version')).toEqual([])
    expect(only([needs('[5,)')], 'loader-version').map(pick)).toEqual([
      { subject: 'javafml', expected: '[5,)', found: '4.0.45' },
    ])
    expect(only([needs('[12.0.17,)')], 'loader-version', GAME_26).map(pick)).toEqual([
      { subject: 'javafml', expected: '[12.0.17,)', found: '12.0' },
    ])
    expect(only([needs('[12,)')], 'loader-version', GAME_26)).toEqual([])
    expect(only([record(mod('alpha'), { modLoader: 'kotlinforforge' })], 'loader-version').map(pick)).toEqual([
      { subject: 'kotlinforforge', expected: '[1,)', found: null },
    ])
  })

  it('takes the FML version from the NeoForge version when the game does not give it', () => {
    const { fmlVersion: _, ...game } = GAME
    expect(only([record(mod('alpha'), { loaderVersion: '[5,)' })], 'loader-version', game).map(pick)).toEqual([
      { subject: 'javafml', expected: '[5,)', found: '4.0.45' },
    ])
  })

  it('says incompatible (error) and discouraged (warning) with the other mod as subject', () => {
    const a = record(
      mod('alpha', [
        dep('beta', { type: 'incompatible', versionRange: '[1,)' }),
        dep('gamma', { type: 'discouraged' }),
        dep('delta', { type: 'incompatible', versionRange: '[9,)' }),
      ]),
    )
    const result = run([a, record(mod('beta')), record(mod('gamma')), record(mod('delta'))])
    expect(result.checks.map((check) => [check.code, check.level, check.subject])).toEqual([
      ['incompatible', 'error', 'beta'],
      ['discouraged', 'warning', 'gamma'],
    ])
  })

  it('says an ordering cycle with its path of mod ids', () => {
    const a = record(mod('alpha', [dep('beta', { ordering: 'BEFORE' })]))
    const b = record(mod('beta', [dep('alpha', { ordering: 'BEFORE', type: 'optional' })]))
    const cycle = only([a, b], 'dependency-cycle')
    expect(cycle).toHaveLength(1)
    expect(cycle[0]?.found).toMatch(/^(alpha → beta → alpha|beta → alpha → beta)$/)
  })

  it('orders mods, not jars (ModSorter.addDependency: only a mod against itself is skipped)', () => {
    // Two mods of one jar that each want to load first: FML refuses the cycle.
    const same = only(
      [record([mod('mx', [dep('my', { ordering: 'BEFORE' })]), mod('my', [dep('mx', { ordering: 'BEFORE' })])])],
      'dependency-cycle',
    )
    expect(same.map((check) => check.found)).toEqual(['mx → my → mx'])
    // A jar {ma, mb} and a jar {mc}, ma before mc before mb: FML sorts ma, mc, mb; no cycle.
    const split = [
      record([mod('ma', [dep('mc', { ordering: 'BEFORE' })]), mod('mb')]),
      record(mod('mc', [dep('mb', { ordering: 'BEFORE' })])),
    ]
    expect(run(split)).toEqual({ launchable: true, checks: [] })
    // A mod ordered against itself: no edge.
    expect(run([record(mod('self', [dep('self', { ordering: 'AFTER' })]))]).checks).toEqual([])
  })

  it('refuses one mod id given twice: two jars, a jar and NeoForge or the agent, two [[mods]]', () => {
    expect(only([record(mod('alpha')), record(mod('alpha', [], '2.0'))], 'duplicate-mod')).toHaveLength(2)
    expect(only([record(mod('neoforge', [], '99'))], 'duplicate-mod').map((check) => check.subject)).toEqual([
      'neoforge',
    ])
    expect(only([record(mod('mas_agent'))], 'duplicate-mod')).toHaveLength(1)
    // Two identical entries of one jar: one check (the same words twice are said once).
    expect(only([record([mod('alpha'), mod('alpha')])], 'duplicate-mod')).toHaveLength(1)
  })

  it('refuses a renderer, top-level or nested', () => {
    expect(only([record(mod('embeddium'))], 'renderer-replaced').map((check) => check.subject)).toEqual(['embeddium'])
    const nests = record(mod('pack'), {
      nested: [{ name: 'sodium-neoforge', version: '0.6.0', range: '[0.6,)', mods: [mod('sodium')] }],
    })
    const checks = only([nests], 'renderer-replaced')
    expect(checks.map((check) => [check.subject, check.file])).toEqual([
      ['sodium', 'pack-1.0.0.jar › META-INF/jarjar/sodium-neoforge-0.6.0.jar'],
    ])
  })

  it('reads the mods of the nested jars JarJarSelector picks, and says ranges with no common version', () => {
    const lib = (version: string, range: string) => ({
      name: 'shared',
      version,
      range,
      mods: [mod('shared', [], version)],
    })
    const needsShared = (range: string) => dep('shared', { versionRange: range })
    // One candidate: taken; its mod meets the dependency.
    expect(run([record(mod('alpha', [needsShared('[1,)')]), { nested: [lib('1.2', '[1,)')] })]).checks).toEqual([])
    // Two candidates with a common range: the newest in it is taken.
    const two = [
      record(mod('alpha', [needsShared('[1.5,)')]), { nested: [lib('1.2', '[1,)')] }),
      record(mod('beta'), { nested: [lib('1.6', '[1.1,)')] }),
    ]
    expect(run(two).checks).toEqual([])
    // No common version: VERSION_RESOLUTION_FAILED, said on both jars.
    const clash = only(
      [
        record(mod('alpha'), { nested: [lib('1.0', '[1.0,1.1)')] }),
        record(mod('beta'), { nested: [lib('2.0', '[2.0,)')] }),
      ],
      'dependency-version',
    )
    expect(clash.map((check) => [check.mod?.id, check.subject, check.expected, check.found])).toEqual([
      ['alpha', 'org.example:shared', '[1.0,1.1) and [2.0,)', '1.0, 2.0'],
      ['beta', 'org.example:shared', '[1.0,1.1) and [2.0,)', '1.0, 2.0'],
    ])
  })

  it('drops a selected nested jar identified as a root jar: the root one loads (JarSelector)', () => {
    // usermod nests libmod 1.0.0; libmod 2.0.0 is imported at the root: FML keeps the root jar.
    const user = record(mod('usermod', [dep('libmod', { versionRange: '[2,)' })]), {
      nested: [{ name: 'libmod', version: '1.0.0', range: '[1,)', mods: [mod('libmod', [], '1.0.0')] }],
    })
    expect(run([user, record(mod('libmod', [], '2.0.0'))])).toEqual({ launchable: true, checks: [] })
    // The identification is every mod id joined: a nested {libmod, extra} is another jar, and one mod id
    // in two kept jars stays Cubefolio's error.
    const pair = record(mod('pairmod'), {
      nested: [{ name: 'libpair', version: '1.0.0', range: '[1,)', mods: [mod('libmod'), mod('extra')] }],
    })
    expect(only([pair, record(mod('libmod', [], '2.0.0'))], 'duplicate-mod')).toHaveLength(2)
  })

  it('shows an empty range "" (no version) apart from an absent one (any version)', () => {
    const a = record(mod('alpha', [dep('beta', { versionRange: '' }), dep('gamma', { versionRange: ' ' })]))
    const result = run([a, record(mod('beta')), record(mod('gamma'))])
    expect(result.checks.map(pick)).toEqual([{ subject: 'beta', expected: '""', found: '1.0.0' }])
    const sentence = describeModCheck(result.checks[0] as ModCheck, 'neoforge')
    expect(sentence).toContain('no version matches')
    // The diagnostics report shows ranges the same way.
    expect(['', ' ', '[1,)'].map(shownRange)).toEqual(['""', '*', '[1,)'])
    expect(only([record(mod('alpha', [dep('gone', { versionRange: ' ' })]))], 'missing-dependency').map(pick)).toEqual([
      { subject: 'gone', expected: '*', found: null },
    ])
  })

  it("competes with NeoForge's own nested MixinExtras", () => {
    const old = {
      name: 'mixinextras-neoforge',
      group: 'io.github.llamalad7',
      version: '0.3.0',
      range: '[0.3.0,0.4)',
    }
    // NeoForge 21.1.268 nests [0.5.5,): no common version with [0.3.0,0.4).
    expect(only([record(mod('alpha'), { nested: [old] })], 'dependency-version').map((check) => check.subject)).toEqual(
      ['io.github.llamalad7:mixinextras-neoforge'],
    )
  })

  it('says classes for a later Java, an unapproved mod, a Fabric mod and a version without NeoForge agent', () => {
    expect(only([record(mod('alpha'), { classJava: 25 })], 'class-version').map(pick)).toEqual([
      { subject: 'java', expected: '25', found: '21' },
    ])
    expect(only([record(mod('alpha'), { approved: false })], 'not-approved')).toHaveLength(1)
    const fabricRecord = ModRecordSchema.parse({
      ...record(mod('fab')),
      formatVersion: '1.0',
      loader: 'fabric',
      neoforge: undefined,
      fabric: {
        id: 'fab',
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
      } satisfies FabricModMetadata,
    })
    expect(only([fabricRecord], 'wrong-loader').map(pick)).toEqual([
      { subject: 'fabric', expected: 'neoforge', found: 'fabric' },
    ])
    // And the reverse, through checkMods without a loader (Fabric, as in U6B).
    const neo = record(mod('alpha'))
    expect(
      checkMods([entry(neo)], { ...GAME, loader: { kind: 'fabric', version: '0.20.1' } }).checks.map(pick),
    ).toEqual([{ subject: 'neoforge', expected: 'fabric', found: 'neoforge' }])
    expect(only([neo], 'mods-not-supported', { ...GAME, loader: { kind: 'fabric', version: '0.20.1' } })).toHaveLength(
      1,
    )
  })

  it('has a NeoForge sentence for every code it gives, without line breaks', () => {
    const fabricRecord = {
      ...record(mod('fab')),
      loader: 'fabric',
      fabric: { id: 'fab', version: '1' },
    } as unknown as ModRecord
    const all = [
      ...run([
        record(
          mod('alpha', [
            dep('gone'),
            dep('beta', { versionRange: '[2,)', ordering: 'BEFORE' }),
            dep('minecraft', { versionRange: '[1.20]' }),
            dep('neoforge', { versionRange: '[22,)' }),
            dep('gamma', { type: 'incompatible' }),
            dep('delta', { type: 'discouraged' }),
            dep('mas_agent', { versionRange: '[1,)' }),
          ]),
          { classJava: 30, approved: false },
        ),
        record(mod('beta', [dep('alpha', { ordering: 'BEFORE' })])),
        record(mod('gamma')),
        record(mod('delta')),
        record(mod('embeddium')),
        record(mod('embeddium')),
        record(mod('kt'), { modLoader: 'kotlinforforge', loaderVersion: '[4,)' }),
        record(mod('old'), { loaderVersion: '[5,)' }),
      ]).checks,
      ...checkNeoForgeMods([entry(fabricRecord), { ref: { sha256: 'b'.repeat(64), name: 'Gone' }, record: null }], GAME)
        .checks,
      ...run([record(mod('alpha'))], { ...GAME, loader: null }).checks,
      ...run([record(mod('alpha'), { classJava: 21 })], { ...GAME, javaMajor: null }).checks,
    ]
    const fabricOnly = [
      'breaks',
      'server-only',
      'conflicts',
      'missing-recommended',
      'no-resource-loader',
      'missing-suggested',
      'java-version',
    ]
    expect(new Set(all.map((check) => check.code))).toEqual(
      new Set(Object.keys(MOD_CHECK_RULES).filter((code) => !fabricOnly.includes(code))),
    )
    for (const check of all) {
      const text = describeModCheck(check, 'neoforge')
      expect(text.length).toBeGreaterThan(40)
      expect(text).not.toMatch(/[\n\r]/)
      expect(text).not.toMatch(/undefined|null|\[object/)
      if (check.code !== 'wrong-loader') expect(text).not.toMatch(/Fabric/)
    }
  })
})
