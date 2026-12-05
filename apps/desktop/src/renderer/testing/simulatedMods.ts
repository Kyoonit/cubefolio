// Fabric mods in the simulated engine (wave U6B, development pages only): the mods kept, what a jar
// gives at import (`mod-import`), the support of a version, the checks of a list (D-222) and the text of
// "Copy diagnostics" (D-227). Synthetic data only: no jar is ever read, the mods and their ids are
// invented (none is a real mod), and the version predicates are read with a small subset of Fabric
// Loader's rules (`*`, `~x.y`, `>=x`, `<x`, `x.y.x`, an exact version). Close enough to the engine to
// show every state of the Mods section without a game; the engine's rules are in packages/core.
import {
  MOD_CHECK_LEVELS,
  MOD_CHECK_RULES,
  MOD_RESOURCE_LOADER_IDS,
  type ModCheck,
  type ModCheckCode,
  type ModChecks,
  type ModImportRefusal,
  type ModRecord,
  type ModRef,
  type ModSupport,
  RENDERER_REPLACING_MOD_IDS,
} from '@mas/contracts'
import { fakeSha256, fnv } from './simulatedCatalog.ts'
import { catalogEntryOf, installOf, javaOf, loaderOf, type SimWorld } from './simulatedWorld.ts'

// ---------------------------------------------------------------------------------------------
// The mods of the demonstration

type Fabric = ModRecord['fabric']

const fabric = (id: string, version: string, patch: Partial<Fabric> = {}): Fabric => ({
  id,
  version,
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
  entrypoints: ['main'],
  mixins: 0,
  ...patch,
})

function demoMod(
  fileName: string,
  importedAt: string,
  meta: Fabric,
  patch: Partial<Omit<ModRecord, 'fabric' | 'fileName' | 'importedAt'>> = {},
): ModRecord {
  return {
    format: 'mas.mod',
    formatVersion: '1.0',
    sha256: fakeSha256(`mod|${fileName}`),
    fileName,
    name: meta.name ?? meta.id,
    importedAt,
    bytes: 40_000 + (fnv(fileName) % 2_000_000),
    files: 20 + (fnv(`${fileName}|files`) % 900),
    loader: 'fabric',
    fabric: meta,
    nested: [],
    classVersion: { classMajor: 65, java: 21, file: `${meta.id}/Main.class` },
    assetNamespaces: [],
    approvedAt: '2026-11-21T09:58:00Z',
    ...patch,
  }
}

const nestedModule = (id: string, version: string) => ({
  path: [`META-INF/jars/${id}-${version}.jar`],
  sha256: fakeSha256(`nested|${id}|${version}`),
  bytes: 8_000 + (fnv(id) % 90_000),
  fabric: fabric(id, version, { name: id, entrypoints: [] }),
})

/** Holds Fabric API's modules as nested jars, the resource loader among them (D-224). */
export const FABRIC_API = demoMod(
  'fabric-api-0.140.2+26.2.jar',
  '2026-11-21T09:50:00Z',
  fabric('fabric-api', '0.140.2+26.2', {
    name: 'Fabric API',
    description: 'Core API module providing key hooks and inter-compatibility features.',
    depends: { fabricloader: ['>=0.16.0'], minecraft: ['~26.2'] },
    provides: ['fabric'],
    jars: [
      'META-INF/jars/fabric-api-base-0.4.62.jar',
      'META-INF/jars/fabric-resource-loader-v0-3.1.9.jar',
      'META-INF/jars/fabric-rendering-v1-11.0.4.jar',
    ],
  }),
  {
    nested: [
      nestedModule('fabric-api-base', '0.4.62'),
      nestedModule('fabric-resource-loader-v0', '3.1.9'),
      nestedModule('fabric-rendering-v1', '11.0.4'),
      {
        path: ['META-INF/jars/annotations-24.1.0.jar'],
        sha256: fakeSha256('nested|annotations'),
        bytes: 4_120,
        fabric: null,
      },
    ],
    assetNamespaces: ['fabric-api'],
  },
)

/** Blocks and items of its own, drawn from its files. */
export const RUBY_TOOLS = demoMod(
  'rubytools-2.3.0.jar',
  '2026-11-21T09:52:00Z',
  fabric('rubytools', '2.3.0', {
    name: 'Ruby Tools',
    description: 'Ruby ore, tools and a ruby golem.',
    depends: { 'fabric-api': ['*'], minecraft: ['>=26.1'] },
    mixins: 1,
  }),
  { assetNamespaces: ['rubytools'] },
)

/** Stands for a renderer replacement (`provides` sodium): refused for capture (D-223). Never accepted. */
export const FAST_FRAMES = demoMod(
  'fastframes-0.6.1.jar',
  '2026-11-24T18:10:00Z',
  fabric('fastframes', '0.6.1', {
    name: 'Fast Frames',
    description: 'A faster chunk renderer.',
    provides: ['sodium'],
    entrypoints: ['client'],
    mixins: 4,
  }),
  { approvedAt: null },
)

/**
 * Needs a library no jar gives (an error), recommends a later Ruby Tools (a warning) and suggests a mod
 * absent (a note). Never accepted: its first launch asks first (D-225).
 */
export const COPPER_PIPES = demoMod(
  'copperpipes-1.4.0.jar',
  '2026-12-02T14:30:00Z',
  fabric('copperpipes', '1.4.0', {
    name: 'Copper Pipes',
    description: 'Pipes that carry items between chests.',
    depends: { gearlib: ['>=2.0.0'], 'fabric-api': ['*'], minecraft: ['~26.2'] },
    recommends: { rubytools: ['>=3.0.0'] },
    suggests: { pipeviewer: ['*'] },
  }),
  { approvedAt: null, assetNamespaces: ['copperpipes'] },
)

/** A server mod: the client does not load it (a warning). */
export const SERVER_SENTINEL = demoMod(
  'serversentinel-5.0.jar',
  '2026-11-28T08:00:00Z',
  fabric('serversentinel', '5.0.0', { name: 'Server Sentinel', environment: 'server', entrypoints: ['server'] }),
  { classVersion: { classMajor: 61, java: 17, file: 'serversentinel/Server.class' } },
)

/** A long name and description, for the wrapping of the rows. */
export const LONG_MOD = demoMod(
  'decorative-furniture-and-lighting-collection-1.0.jar',
  '2026-11-30T11:00:00Z',
  fabric('decorfurniture', '1.0.0+build.2026.11.30', {
    name: 'Decorative furniture and lighting collection with a rather long name to check that rows wrap',
    description:
      'Chairs, tables, shelves, lamps and lanterns in every kind of wood, with their own models and textures drawn for every block of the furniture set.',
    depends: { 'fabric-api': ['*'] },
  }),
  { assetNamespaces: ['decorfurniture'] },
)

export const DEMO_MODS: readonly ModRecord[] = [
  FABRIC_API,
  RUBY_TOOLS,
  FAST_FRAMES,
  COPPER_PIPES,
  SERVER_SENTINEL,
  LONG_MOD,
]

export const modRefOf = (record: ModRecord): ModRef => ({ sha256: record.sha256, name: record.name })

/** The system picker of the simulation: a new mod, a NeoForge jar refused, and a jar kept already. */
export const CHOSEN_MODS: readonly string[] = [
  'D:\\Demo\\Mods\\lantern-lights-2.1.jar',
  'D:\\Demo\\Mods\\backpacks-neoforge-1.4.jar',
  'D:\\Demo\\Mods\\fabric-api-0.140.2+26.2.jar',
]

/** What a dropped file's path is in the simulation (the real bridge asks Electron's webUtils). */
export const DROPPED_FOLDER = 'D:\\Demo\\Dropped'

const fileOf = (path: string): string => path.split(/[\\/]/).pop() ?? path

/**
 * What the import of one path gives: the demonstration's mods are found kept again; a name holding
 * `neoforge` or `forge` is refused as its loader, `broken` as damaged, anything not `.jar` as not a jar;
 * any other jar becomes a new Fabric mod named after its file.
 */
export function importOf(path: string, at: string): ModRecord | ModImportRefusal {
  const file = fileOf(path)
  const refused = (code: ModImportRefusal['code'], message: string, patch: Partial<ModImportRefusal> = {}) => ({
    file: path,
    code,
    message,
    loader: null,
    modId: null,
    detail: null,
    ...patch,
  })
  const known = DEMO_MODS.find((record) => record.fileName === file)
  if (known !== undefined) return known
  if (!file.toLowerCase().endsWith('.jar')) return refused('not-a-jar', `${path} is not a .jar file`)
  const base = file.replace(/\.jar$/i, '')
  const id =
    base
      .replace(/-[0-9].*$/, '')
      .replace(/[^a-z0-9_-]/gi, '')
      .toLowerCase()
      .slice(0, 40) || 'mod'
  if (/neoforge/i.test(file)) {
    const modId = id.replace(/-?neoforge-?/, '') || id
    return refused('loader-not-supported', `${path} is a NeoForge mod (${modId}): not supported yet`, {
      loader: 'neoforge',
      modId,
    })
  }
  if (/forge/i.test(file)) {
    return refused('loader-not-supported', `${path} is a Forge mod: not supported yet`, { loader: 'forge' })
  }
  if (/broken/i.test(file)) {
    return refused('corrupt', `${path} cannot be read to the end`, { detail: 'central directory' })
  }
  const version = /-([0-9][0-9A-Za-z.+-]*)$/.exec(base)?.[1] ?? '1.0.0'
  const name = id
    .split(/[-_]/)
    .filter((part) => part !== '')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
  return demoMod(
    file,
    at,
    fabric(/^[a-z][a-z0-9_-]{1,63}$/.test(id) ? id : `mod-${id}`, version, {
      name,
      depends: { 'fabric-api': ['*'] },
    }),
    { approvedAt: null, assetNamespaces: [id.replace(/[^a-z0-9_.-]/g, '')].filter((ns) => ns.length > 0) },
  )
}

// ---------------------------------------------------------------------------------------------
// What a version gives mods

/** `25.0.1` → 25, `1.8.0_202` → 8. */
function javaMajor(version: string): number {
  const [first = '0', second = '0'] = version.split('.')
  return first === '1' ? Number(second) : Number(first)
}

/**
 * The families `fabric-*` run Fabric Loader; the `legacy-*` ones run Ornithe (on Fabric Loader 0.20.1,
 * which Cubefolio does not give mods); a version without agent takes none. The Java is known once the
 * version is installed.
 */
export function modSupportOf(world: SimWorld, version: string): ModSupport {
  const entry = catalogEntryOf(version)
  const family = entry?.family ?? null
  if (entry === undefined || family === null) return { supported: false, family, loader: null, java: null }
  const onFabric = family.startsWith('fabric-')
  return {
    supported: onFabric && entry.supported,
    family,
    loader: onFabric ? { kind: 'fabric', version: loaderOf(family).version } : { kind: 'ornithe', version: '0.20.1' },
    java: installOf(world, version) === 'absent' ? null : javaMajor(javaOf(family).version),
  }
}

// ---------------------------------------------------------------------------------------------
// Version predicates (a subset of Fabric Loader's VersionPredicateParser)

function numbers(version: string): number[] {
  return (version.split(/[+-]/)[0] ?? '').split('.').map((part) => Number.parseInt(part, 10) || 0)
}

function compare(a: string, b: string): number {
  const left = numbers(a)
  const right = numbers(b)
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0)
    if (difference !== 0) return difference
  }
  return 0
}

function matches(predicate: string, version: string): boolean {
  const text = predicate.trim()
  if (text === '*' || text === '') return true
  if (text.startsWith('~')) return version === text.slice(1) || version.startsWith(`${text.slice(1)}.`)
  if (text.startsWith('>=')) return compare(version, text.slice(2)) >= 0
  if (text.startsWith('<=')) return compare(version, text.slice(2)) <= 0
  if (text.startsWith('>')) return compare(version, text.slice(1)) > 0
  if (text.startsWith('<')) return compare(version, text.slice(1)) < 0
  if (text.endsWith('.x')) return version.startsWith(text.slice(0, -1))
  return compare(version, text.replace(/^=/, '')) === 0 && !/[a-z]/i.test(text.replace(/^=/, ''))
}

const anyMatches = (predicates: readonly string[], version: string): boolean =>
  predicates.some((predicate) => matches(predicate, version))

// ---------------------------------------------------------------------------------------------
// The checks (D-222)

/**
 * The checks of a list of mods for a version, errors first, as the engine gives them. Rules applied:
 * support, kept, accepted, renderer, duplicate ids, depends (the builtin `minecraft`, `fabricloader`,
 * `java` included), class version, breaks, server side, conflicts, recommends, the resource loader,
 * suggests.
 */
export function modChecksOf(
  support: ModSupport,
  version: string,
  refs: readonly ModRef[],
  kept: ReadonlyMap<string, ModRecord>,
): ModChecks {
  if (refs.length === 0) return { launchable: true, checks: [] }
  const checks: ModCheck[] = []
  const add = (code: ModCheckCode, record: ModRecord | null, patch: Partial<ModCheck> = {}): void => {
    checks.push({
      code,
      ...MOD_CHECK_RULES[code],
      mod:
        record === null
          ? null
          : { sha256: record.sha256, id: record.fabric.id, name: record.name, version: record.fabric.version },
      file: record?.fileName ?? null,
      subject: null,
      expected: null,
      found: null,
      ...patch,
    })
  }
  if (!support.supported) {
    add('mods-not-supported', null, { found: version })
    return finish(checks)
  }
  const records: ModRecord[] = []
  for (const ref of refs) {
    const record = kept.get(ref.sha256)
    if (record === undefined) add('mod-missing', null, { subject: ref.name.slice(0, 64) })
    else records.push(record)
  }
  // Every id the environment gives, with its version: the jars, what they provide, their nested mods.
  const given = new Map<string, { readonly version: string; readonly record: ModRecord }[]>()
  const give = (id: string, version: string, record: ModRecord): void => {
    given.set(id, [...(given.get(id) ?? []), { version, record }])
  }
  for (const record of records) {
    give(record.fabric.id, record.fabric.version, record)
    for (const id of record.fabric.provides) give(id, record.fabric.version, record)
    for (const nested of record.nested)
      if (nested.fabric !== null) give(nested.fabric.id, nested.fabric.version, record)
  }
  const builtin = new Map<string, string | null>([
    ['minecraft', version],
    ['fabricloader', support.loader?.version ?? null],
    ['java', support.java === null ? null : String(support.java)],
  ])
  // The MixinExtras the loader's jar nests (BUILTIN_MOD_IDS), as core's environments/modChecks.ts
  // LOADER_BUNDLED: 0.20.1 nests 0.5.5; another loader nests nothing the checks know of (U6B review P3-5).
  const bundled = new Map<string, string>(
    support.loader?.version === '0.20.1'
      ? [
          ['mixinextras', '0.5.5'],
          ['com_github_llamalad7_mixinextras', '0.5.5'],
        ]
      : [],
  )
  const versionOf = (id: string): string | null =>
    builtin.get(id) ?? given.get(id)?.[0]?.version ?? bundled.get(id) ?? null
  const expected = (predicates: readonly string[]): string => predicates.join(' || ')

  for (const record of records) {
    if (record.approvedAt === null) add('not-approved', record)
    const renderer = [record.fabric.id, ...record.fabric.provides].find((id) =>
      (RENDERER_REPLACING_MOD_IDS as readonly string[]).includes(id),
    )
    if (renderer !== undefined) add('renderer-replaced', record, { subject: renderer })
    if ((given.get(record.fabric.id)?.length ?? 0) > 1 || builtin.has(record.fabric.id)) {
      add('duplicate-mod', record, { subject: record.fabric.id })
    }
    for (const [id, predicates] of Object.entries(record.fabric.depends)) {
      const found = versionOf(id)
      if (found === null) {
        // `minecraft`, `java` and `fabricloader` are always there, their version maybe not known yet.
        if (!builtin.has(id)) add('missing-dependency', record, { subject: id, expected: expected(predicates) })
        continue
      }
      if (anyMatches(predicates, found)) continue
      const code: ModCheckCode =
        id === 'minecraft'
          ? 'minecraft-version'
          : id === 'fabricloader'
            ? 'loader-version'
            : id === 'java'
              ? 'java-version'
              : 'dependency-version'
      add(code, record, { subject: id, expected: expected(predicates), found })
    }
    if (record.classVersion !== null && support.java !== null && record.classVersion.java > support.java) {
      add('class-version', record, {
        subject: 'java',
        expected: String(record.classVersion.java),
        found: String(support.java),
      })
    }
    for (const [id, predicates] of Object.entries(record.fabric.breaks)) {
      const found = versionOf(id)
      if (found !== null && anyMatches(predicates, found))
        add('breaks', record, { subject: id, expected: expected(predicates), found })
    }
    if (record.fabric.environment === 'server') add('server-only', record)
    for (const [id, predicates] of Object.entries(record.fabric.conflicts)) {
      const found = versionOf(id)
      if (found !== null && anyMatches(predicates, found)) {
        add('conflicts', record, { subject: id, expected: expected(predicates), found })
      }
    }
    for (const [id, predicates] of Object.entries(record.fabric.recommends)) {
      const found = versionOf(id)
      if (found === null || !anyMatches(predicates, found)) {
        add('missing-recommended', record, { subject: id, expected: expected(predicates), found })
      }
    }
  }
  const withAssets = records.some((record) => record.assetNamespaces.length > 0)
  if (withAssets && !MOD_RESOURCE_LOADER_IDS.some((id) => given.has(id))) add('no-resource-loader', null)
  for (const record of records) {
    for (const [id, predicates] of Object.entries(record.fabric.suggests)) {
      if (versionOf(id) === null) add('missing-suggested', record, { subject: id, expected: expected(predicates) })
    }
  }
  return finish(checks)
}

/** Errors first, then warnings, then notes, each in the order found. */
function finish(checks: readonly ModCheck[]): ModChecks {
  const sorted = MOD_CHECK_LEVELS.flatMap((level) => checks.filter((check) => check.level === level))
  return { launchable: !sorted.some((check) => check.level === 'error'), checks: sorted }
}

// ---------------------------------------------------------------------------------------------
// The elements a demonstration mod registers (D-226)

export interface ModElement {
  readonly key: string
  readonly origin: 'in-files' | 'registered' | 'generated' | 'environment' | 'not-renderable'
  readonly failureCode?: string
  readonly reason?: string
}

/** Ruby Tools' elements in the last generation of a collection: every class at least once. */
export const MOD_ELEMENTS: Readonly<Record<string, readonly ModElement[]>> = {
  rubytools: [
    { key: 'blockstate/rubytools:ruby_ore', origin: 'in-files' },
    { key: 'inventory/rubytools:ruby', origin: 'in-files' },
    { key: 'inventory/rubytools:ruby_pickaxe', origin: 'in-files' },
    { key: 'inventory/rubytools:ruby_sword', origin: 'in-files' },
    { key: 'inventory/rubytools:ruby_block', origin: 'environment' },
    {
      key: 'inventory/rubytools:ruby_lens',
      origin: 'registered',
      // As the resource graph writes it (resources/resourceGraph.ts): long paths without spaces, which
      // overflowed the page at 375 px in the real trial (U6B R-3).
      reason:
        'missing model rubytools:item/ruby_lens_overlay; missing texture ' +
        'assets/rubytools/textures/trims/items/ruby_lens_leggings_trim_quartz.png',
    },
    {
      key: 'entity/rubytools:ruby_golem',
      origin: 'generated',
      reason: 'Drawn by the game code: an entity portrait names no file.',
    },
    {
      key: 'inventory/rubytools:charged_ruby',
      origin: 'not-renderable',
      failureCode: 'render_timeout',
      reason: 'The agent gave no image of rubytools:charged_ruby within the time allowed.',
    },
  ],
}
