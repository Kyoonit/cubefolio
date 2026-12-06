// Fabric mods in the simulated engine (wave U6B, development pages only): the mods kept, what a jar
// gives at import (`mod-import`), the support of a version, the checks of a list (D-222) and the text of
// "Copy diagnostics" (D-227). Synthetic data only: no jar is ever read, the mods and their ids are
// invented (none is a real mod), and the version predicates are read with a small subset of Fabric
// Loader's rules (`*`, `~x.y`, `>=x`, `<x`, `x.y.x`, an exact version). Close enough to the engine to
// show every state of the Mods section without a game; the engine's rules are in packages/core.
// Wave U6C: NeoForge mods (D-228 to D-231): the versions with a NeoForge agent and their pinned NeoForge
// (D-228), NeoForge mods kept with their neoforge.mods.toml and Jar-in-Jar jars (D-230), Forge and
// two-loader jars refused (D-229, D-230), and the NeoForge checks (D-231) with a subset of Maven version
// ranges (`[a,b)`, `(,b]`, `[a]`, unions; a bare version matches any, as maven-artifact reads it).
import {
  type FabricModRecord,
  type KeptModLoader,
  MOD_CHECK_LEVELS,
  MOD_CHECK_RULES,
  MOD_RESOURCE_LOADER_IDS,
  type ModCheck,
  type ModCheckCode,
  type ModChecks,
  modIdOf,
  type ModImportRefusal,
  type ModRecord,
  modRecordFormatVersion,
  type ModRef,
  type ModSupport,
  modVersionOf,
  NEOFORGE_BUILTIN_MOD_IDS,
  type NeoForgeDependency,
  type NeoForgeModEntry,
  type NeoForgeModRecord,
  RENDERER_REPLACING_MOD_IDS,
} from '@mas/contracts'
import { fakeSha256, fnv } from './simulatedCatalog.ts'
import { catalogEntryOf, installOf, javaOf, loaderOf, type SimWorld } from './simulatedWorld.ts'

// ---------------------------------------------------------------------------------------------
// The mods of the demonstration

type Fabric = FabricModRecord['fabric']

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
  patch: Partial<Omit<FabricModRecord, 'fabric' | 'fileName' | 'importedAt' | 'loader'>> = {},
): FabricModRecord {
  return {
    format: 'mas.mod',
    formatVersion: modRecordFormatVersion('fabric'),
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

// NeoForge mods (wave U6C, D-230): neoforge.mods.toml as core reads it, FancyModLoader's defaults applied.

type NeoForge = NeoForgeModRecord['neoforge']

/** A `[[dependencies.<modId>]]` entry: required, any order, both sides unless patched. */
const needs = (modId: string, versionRange: string, patch: Partial<NeoForgeDependency> = {}): NeoForgeDependency => ({
  modId,
  type: 'required',
  versionRange,
  ordering: 'NONE',
  side: 'BOTH',
  reason: null,
  ...patch,
})

const entry = (modId: string, version: string, patch: Partial<NeoForgeModEntry> = {}): NeoForgeModEntry => ({
  modId,
  version,
  name: null,
  description: '',
  dependencies: [],
  ...patch,
})

const neoforge = (mods: NeoForgeModEntry[], patch: Partial<NeoForge> = {}): NeoForge => ({
  modLoader: 'javafml',
  loaderVersion: '[1,)',
  license: 'MIT',
  mods,
  mixins: 0,
  accessTransformers: 0,
  ...patch,
})

function neoMod(
  fileName: string,
  importedAt: string,
  meta: NeoForge,
  patch: Partial<Omit<NeoForgeModRecord, 'neoforge' | 'fileName' | 'importedAt' | 'loader'>> = {},
): NeoForgeModRecord {
  const first = meta.mods[0]
  return {
    format: 'mas.mod',
    formatVersion: modRecordFormatVersion('neoforge'),
    sha256: fakeSha256(`mod|${fileName}`),
    fileName,
    name: first?.name ?? first?.modId ?? fileName,
    importedAt,
    bytes: 40_000 + (fnv(fileName) % 2_000_000),
    files: 20 + (fnv(`${fileName}|files`) % 900),
    loader: 'neoforge',
    neoforge: meta,
    nested: [],
    classVersion: { classMajor: 65, java: 21, file: `${first?.modId ?? 'mod'}/Main.class` },
    assetNamespaces: [],
    approvedAt: '2026-12-03T16:20:00Z',
    ...patch,
  }
}

/** A library mod other mods need; holds a plain library through Jar-in-Jar (META-INF/jarjar/). */
export const GLOW_LIB = neoMod(
  'glowlib-neoforge-3.2.0.jar',
  '2026-12-03T16:00:00Z',
  neoforge([
    entry('glowlib', '3.2.0', {
      name: 'Glow Lib',
      description: 'Shared lighting helpers for blocks that glow.',
      dependencies: [needs('neoforge', '[21.1,)'), needs('minecraft', '[1.21.1,1.22)')],
    }),
  ]),
  {
    nested: [
      {
        path: ['META-INF/jarjar/tomlkit-1.4.2.jar'],
        sha256: fakeSha256('nested|tomlkit'),
        bytes: 61_204,
        fabric: null,
        neoforge: null,
        jarJar: { group: 'dev.example.glow', artifact: 'tomlkit', version: '1.4.2', range: '[1.4,2.0)' },
      },
    ],
  },
)

/**
 * Blocks, items and an entity of its own; needs Glow Lib (loaded after it), an optional client mod absent
 * and a server-side mod (skipped by a client launch, D-231); nests a NeoForge mod through Jar-in-Jar.
 */
export const COPPER_GOLEMS = neoMod(
  'coppergolems-neoforge-2.0.1.jar',
  '2026-12-03T16:05:00Z',
  neoforge(
    [
      entry('coppergolems', '2.0.1', {
        name: 'Copper Golems',
        description: 'Copper golems that press buttons, and the blocks they are built from.',
        dependencies: [
          needs('neoforge', '[21.1.200,)'),
          needs('minecraft', '[1.21.1,1.22)'),
          needs('glowlib', '[3.0,4.0)', { ordering: 'AFTER' }),
          needs('golemguide', '[1.0,)', { type: 'optional', side: 'CLIENT' }),
          needs('golemdebug', '[1.0,)', { side: 'SERVER', reason: 'Server commands for golem debugging.' }),
        ],
      }),
    ],
    { mixins: 2, accessTransformers: 1 },
  ),
  {
    nested: [
      {
        path: ['META-INF/jarjar/golemcore-1.1.0.jar'],
        sha256: fakeSha256('nested|golemcore'),
        bytes: 98_340,
        fabric: null,
        neoforge: neoforge([entry('golemcore', '1.1.0', { name: 'Golem Core' })]),
        jarJar: { group: 'dev.example.golems', artifact: 'golemcore', version: '1.1.0', range: '[1.1,)' },
      },
    ],
    assetNamespaces: ['coppergolems'],
  },
)

/**
 * Every NeoForge error and warning at once (D-231): a language loader and a NeoForge too recent, an
 * `incompatible` mod present, a `discouraged` one present, and orderings that loop with Copper Golems
 * (Quarrel Tweaks before Glow Lib, Copper Golems after Glow Lib, Quarrel Tweaks after Copper Golems).
 * Never accepted.
 */
export const QUARREL_TWEAKS = neoMod(
  'quarreltweaks-neoforge-0.4.0.jar',
  '2026-12-04T09:00:00Z',
  neoforge(
    [
      entry('quarreltweaks', '0.4.0', {
        name: 'Quarrel Tweaks',
        description: 'Tweaks that do not get along with the other mods.',
        dependencies: [
          needs('neoforge', '[26.2,)'),
          needs('golemcore', '[1.0,2.0)', { type: 'incompatible', reason: 'Replaces the golem AI.' }),
          needs('coppergolems', ' ', { type: 'discouraged', ordering: 'AFTER' }),
          needs('glowlib', ' ', { type: 'optional', ordering: 'BEFORE' }),
        ],
      }),
    ],
    { loaderVersion: '[99,)' },
  ),
  { approvedAt: null },
)

/** Stands for a NeoForge renderer replacement (`xenon`, D-232): refused for capture. Never accepted. */
export const XENON_DEMO = neoMod(
  'xenon-neoforge-0.9.2.jar',
  '2026-12-04T09:10:00Z',
  neoforge([entry('xenon', '0.9.2', { name: 'Xenon', description: 'A faster chunk renderer.' })], { mixins: 6 }),
  { approvedAt: null },
)

export const NEOFORGE_DEMO_MODS: readonly NeoForgeModRecord[] = [GLOW_LIB, COPPER_GOLEMS, QUARREL_TWEAKS, XENON_DEMO]

export const DEMO_MODS: readonly ModRecord[] = [
  FABRIC_API,
  RUBY_TOOLS,
  FAST_FRAMES,
  COPPER_PIPES,
  SERVER_SENTINEL,
  LONG_MOD,
  ...NEOFORGE_DEMO_MODS,
]

export const modRefOf = (record: ModRecord): ModRef => ({ sha256: record.sha256, name: record.name })

/**
 * The system picker of the simulation: a new Fabric mod, a new NeoForge mod (kept since wave U6C), a Forge
 * jar and a jar of two loaders refused (D-229, D-230), and a jar kept already.
 */
export const CHOSEN_MODS: readonly string[] = [
  'D:\\Demo\\Mods\\lantern-lights-2.1.jar',
  'D:\\Demo\\Mods\\backpacks-neoforge-1.4.jar',
  'D:\\Demo\\Mods\\ironchests-forge-5.0.jar',
  'D:\\Demo\\Mods\\waystones-multiloader-3.0.jar',
  'D:\\Demo\\Mods\\fabric-api-0.140.2+26.2.jar',
]

/** What a dropped file's path is in the simulation (the real bridge asks Electron's webUtils). */
export const DROPPED_FOLDER = 'D:\\Demo\\Dropped'

const fileOf = (path: string): string => path.split(/[\\/]/).pop() ?? path

/**
 * What the import of one path gives: the demonstration's mods are found kept again; a name holding
 * `multiloader` is refused `several-loaders`, `neoforge` becomes a new NeoForge mod (wave U6C), `forge` is
 * refused as a Forge mod (D-229), `broken` as damaged, anything not `.jar` as not a jar; any other jar
 * becomes a new Fabric mod named after its file.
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
  const version = /-([0-9][0-9A-Za-z.+-]*)$/.exec(base)?.[1] ?? '1.0.0'
  const nameOf = (modId: string): string =>
    modId
      .split(/[-_]/)
      .filter((part) => part !== '')
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(' ')
  if (/multiloader/i.test(file)) {
    return refused('several-loaders', `${path} holds fabric.mod.json and neoforge.mods.toml`, {
      modId: id.replace(/-?multiloader-?/, '') || id,
      detail: 'fabric.mod.json, META-INF/neoforge.mods.toml',
    })
  }
  if (/neoforge/i.test(file)) {
    // A NeoForge mod id has no hyphen (NeoForgeModIdSchema).
    const raw = (id.replace(/-?neoforge-?/, '') || id).replace(/-/g, '_')
    const modId = /^[a-z][a-z0-9_]{1,63}$/.test(raw) ? raw : `mod_${raw.replace(/[^a-z0-9_]/g, '')}`
    return neoMod(
      file,
      at,
      neoforge([entry(modId, version, { name: nameOf(modId), dependencies: [needs('neoforge', '[21.1,)')] })]),
      { approvedAt: null, assetNamespaces: [modId] },
    )
  }
  if (/forge/i.test(file)) {
    const modId = id.replace(/-?forge-?/, '') || id
    return refused('loader-not-supported', `${path} is a Forge mod (${modId}): Forge is not supported`, {
      loader: 'forge',
      modId,
    })
  }
  if (/broken/i.test(file)) {
    return refused('corrupt', `${path} cannot be read to the end`, { detail: 'central directory' })
  }
  const name = nameOf(id)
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
 * D-228: the versions offered with NeoForge, each pinned to its latest stable NeoForge release of
 * 2 December 2026. The simulated catalog lists some of them (1.21.11, 26.2, 26.3); a version is offered
 * only when its agents are usable (`supported`), as an agent is listed only once a real trial proved it.
 */
export const NEOFORGE_VERSIONS: Readonly<Record<string, string>> = {
  '1.20.6': '20.6.144',
  '1.21': '21.0.167',
  '1.21.1': '21.1.268',
  '1.21.3': '21.3.100',
  '1.21.4': '21.4.161',
  '1.21.5': '21.5.101',
  '1.21.8': '21.8.57',
  '1.21.10': '21.10.64',
  '1.21.11': '21.11.48',
  '26.2': '26.2.0.95',
  '26.3': '26.3.0.119',
}

/** The NeoForge agent family of a version (D-228). */
export function neoforgeFamilyOf(version: string): string {
  if (!version.startsWith('1.')) return 'neoforge-26'
  const minor = numbers(version)[2] ?? 0
  if (version.startsWith('1.20.') || (version.startsWith('1.21') && minor <= 1)) return 'neoforge-1.20.5-1.21.1'
  return minor <= 4 ? 'neoforge-1.21.2-1.21.4' : 'neoforge-1.21.5-1.21.11'
}

/**
 * The FancyModLoader version each NeoForge agent family's NeoForge gives (`loaderVersion` of `javafml` is
 * read against it, D-231). Synthetic values of the simulation, not read from NeoForge.
 */
const SIMULATED_FML: Readonly<Record<string, string>> = {
  'neoforge-1.20.5-1.21.1': '4.0.42',
  'neoforge-1.21.2-1.21.4': '5.0.14',
  'neoforge-1.21.5-1.21.11': '10.0.33',
  'neoforge-26': '11.0.4',
}

/** Every loader a version launches mods with (ModSupport.loaders, D-228): Fabric Loader, NeoForge. */
export function loaderOffersOf(version: string): ModSupport['loaders'] {
  const entry = catalogEntryOf(version)
  const family = entry?.family ?? null
  if (entry === undefined || family === null || !entry.supported) return []
  const neoforgeVersion = NEOFORGE_VERSIONS[version]
  return [
    ...(family.startsWith('fabric-') ? [{ kind: 'fabric' as const, family, version: loaderOf(family).version }] : []),
    ...(neoforgeVersion === undefined
      ? []
      : [{ kind: 'neoforge' as const, family: neoforgeFamilyOf(version), version: neoforgeVersion }]),
  ]
}

/**
 * The families `fabric-*` run Fabric Loader; the `legacy-*` ones run Ornithe (on Fabric Loader 0.20.1,
 * which Cubefolio does not give mods); a version without agent takes none. The Java is known once the
 * version is installed. Wave U6C: `modLoader` is the loader of the collection's mods, which `supported`,
 * `family` and `loader` describe; `loaders` every loader the version offers (D-228).
 */
export function modSupportOf(world: SimWorld, version: string, modLoader: KeptModLoader = 'fabric'): ModSupport {
  const entry = catalogEntryOf(version)
  const family = entry?.family ?? null
  if (entry === undefined || family === null) {
    return { supported: false, family, loader: null, java: null, modLoader, loaders: [] }
  }
  const loaders = loaderOffersOf(version)
  const java = installOf(world, version) === 'absent' ? null : javaMajor(javaOf(family).version)
  if (modLoader === 'neoforge') {
    const offer = loaders.find((item) => item.kind === 'neoforge')
    return {
      supported: offer !== undefined,
      family: offer?.family ?? null,
      loader: offer === undefined ? null : { kind: 'neoforge', version: offer.version },
      java,
      modLoader,
      loaders,
    }
  }
  const onFabric = family.startsWith('fabric-')
  return {
    supported: onFabric && entry.supported,
    family,
    loader: onFabric ? { kind: 'fabric', version: loaderOf(family).version } : { kind: 'ornithe', version: '0.20.1' },
    java,
    modLoader,
    loaders,
  }
}

/**
 * The loader a list of mods runs on (D-231, one per collection): the one its kept mods share; when they
 * mix loaders, the collection's saved loader (`collectionModLoader`), which the `wrong-loader` checks
 * then measure the others against.
 */
export function listLoaderOf(
  refs: readonly ModRef[],
  kept: ReadonlyMap<string, ModRecord>,
  saved: KeptModLoader,
): KeptModLoader {
  const loaders = new Set(refs.flatMap((ref) => kept.get(ref.sha256)?.loader ?? []))
  const [only] = loaders
  return loaders.size === 1 && only !== undefined ? only : saved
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

type AddCheck = (code: ModCheckCode, record: ModRecord | null, patch?: Partial<ModCheck>) => void

/**
 * The checks of a list of mods for a version, errors first, as the engine gives them. Rules applied:
 * support, kept, accepted, renderer, duplicate ids, depends (the builtin `minecraft`, `fabricloader`,
 * `java` included), class version, breaks, server side, conflicts, recommends, the resource loader,
 * suggests.
 *
 * Wave U6C: `support.modLoader` is the list's loader (listLoaderOf); a mod of the other loader is
 * `wrong-loader` (D-231) and is not checked further; NeoForge mods are checked with neoforgeChecks.
 */
export function modChecksOf(
  support: ModSupport,
  version: string,
  refs: readonly ModRef[],
  kept: ReadonlyMap<string, ModRecord>,
): ModChecks {
  if (refs.length === 0) return { launchable: true, checks: [] }
  const checks: ModCheck[] = []
  const add: AddCheck = (code, record, patch = {}) => {
    checks.push({
      code,
      ...MOD_CHECK_RULES[code],
      mod:
        record === null
          ? null
          : { sha256: record.sha256, id: modIdOf(record), name: record.name, version: modVersionOf(record) },
      file: record?.fileName ?? null,
      subject: null,
      expected: null,
      found: null,
      ...patch,
    })
  }
  if (!support.supported) {
    add('mods-not-supported', null, { subject: support.modLoader, found: version })
    return finish(checks)
  }
  const records: ModRecord[] = []
  for (const ref of refs) {
    const record = kept.get(ref.sha256)
    if (record === undefined) add('mod-missing', null, { subject: ref.name.slice(0, 64) })
    else if (record.loader !== support.modLoader) {
      add('wrong-loader', record, { subject: record.loader, expected: support.modLoader, found: record.loader })
    } else records.push(record)
  }
  if (support.modLoader === 'neoforge') {
    neoforgeChecks(add, support, version, records as NeoForgeModRecord[])
    return finish(checks)
  }
  fabricChecks(add, support, version, records as FabricModRecord[])
  return finish(checks)
}

function fabricChecks(add: AddCheck, support: ModSupport, version: string, records: readonly FabricModRecord[]): void {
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
}

// ---------------------------------------------------------------------------------------------
// NeoForge checks (wave U6C, D-231): a subset of FancyModLoader's rules on the same records

/** One restriction of a Maven version range: bounds (null: open) and whether each is included. */
function inRestriction(text: string, version: string): boolean {
  const lowIncluded = text.startsWith('[')
  const highIncluded = text.endsWith(']')
  const inner = text.slice(1, -1)
  if (!inner.includes(',')) return compare(version, inner.trim()) === 0
  const [low = '', high = ''] = inner.split(',').map((part) => part.trim())
  if (low !== '') {
    const order = compare(version, low)
    if (order < 0 || (order === 0 && !lowIncluded)) return false
  }
  if (high !== '') {
    const order = compare(version, high)
    if (order > 0 || (order === 0 && !highIncluded)) return false
  }
  return true
}

/**
 * Whether a Maven version range holds a version: '' none (no restriction), blank or `*` any; a bare version
 * is a recommendation,
 * which maven-artifact's VersionRange matches with any version; else any of its restrictions.
 */
export function rangeContains(range: string, version: string): boolean {
  if (range === '') return false
  const text = range.trim()
  if (text === '' || text === '*' || !/^[[(]/.test(text)) return true
  return (text.match(/[[(][^\])]*[\])]/g) ?? []).some((restriction) => inRestriction(restriction, version))
}

/** The ids a NeoForge jar gives: its `[[mods]]` entries and those of its Jar-in-Jar mods. */
function neoforgeIdsOf(record: NeoForgeModRecord): { readonly id: string; readonly version: string }[] {
  return [
    ...record.neoforge.mods.map((item) => ({ id: item.modId, version: item.version })),
    ...record.nested.flatMap((nested) =>
      (nested.neoforge?.mods ?? []).map((item) => ({ id: item.modId, version: item.version })),
    ),
  ]
}

function neoforgeChecks(
  add: AddCheck,
  support: ModSupport,
  version: string,
  records: readonly NeoForgeModRecord[],
): void {
  const neoforgeVersion = support.loader?.version ?? null
  const fml = support.family === null ? null : (SIMULATED_FML[support.family] ?? null)
  const given = new Map<string, { readonly version: string; readonly record: NeoForgeModRecord }[]>()
  for (const record of records) {
    for (const item of neoforgeIdsOf(record)) {
      given.set(item.id, [...(given.get(item.id) ?? []), { version: item.version, record }])
    }
  }
  const builtin = new Map<string, string | null>([
    ['minecraft', version],
    ['neoforge', neoforgeVersion],
  ])
  const versionOf = (id: string): string | null => builtin.get(id) ?? given.get(id)?.[0]?.version ?? null
  const codeOf = (id: string): ModCheckCode =>
    id === 'minecraft' ? 'minecraft-version' : id === 'neoforge' ? 'loader-version' : 'dependency-version'
  // The load order the dependencies ask (ordering BEFORE / AFTER), between mods of the list only.
  const edges = new Map<string, Set<string>>()
  const edge = (from: string, to: string): void => {
    edges.set(from, new Set([...(edges.get(from) ?? []), to]))
  }

  for (const record of records) {
    if (record.approvedAt === null) add('not-approved', record)
    const ids = neoforgeIdsOf(record).map((item) => item.id)
    const renderer = ids.find((id) => (RENDERER_REPLACING_MOD_IDS as readonly string[]).includes(id))
    if (renderer !== undefined) add('renderer-replaced', record, { subject: renderer })
    for (const item of record.neoforge.mods) {
      if (
        (given.get(item.modId)?.length ?? 0) > 1 ||
        (NEOFORGE_BUILTIN_MOD_IDS as readonly string[]).includes(item.modId)
      ) {
        add('duplicate-mod', record, { subject: item.modId })
      }
    }
    if (fml !== null && !rangeContains(record.neoforge.loaderVersion, fml)) {
      add('loader-version', record, {
        subject: record.neoforge.modLoader,
        expected: record.neoforge.loaderVersion,
        found: fml,
      })
    }
    for (const item of record.neoforge.mods) {
      for (const dependency of item.dependencies) {
        // A client launch skips the dependencies of the server side (D-231).
        if (dependency.side === 'SERVER') continue
        const id = dependency.modId
        const found = versionOf(id)
        // As core's shownRange: '' (matches none) is written `""`, a blank range `*`.
        const range =
          dependency.versionRange === '' ? '""' : dependency.versionRange.trim() === '' ? '*' : dependency.versionRange
        const facts = { subject: id, expected: range, found }
        if (dependency.type === 'required' || dependency.type === 'optional') {
          if (found === null) {
            if (dependency.type === 'required' && !builtin.has(id)) add('missing-dependency', record, facts)
          } else if (!rangeContains(dependency.versionRange, found)) add(codeOf(id), record, facts)
        } else if (found !== null && rangeContains(dependency.versionRange, found)) {
          add(dependency.type === 'incompatible' ? 'incompatible' : 'discouraged', record, facts)
        }
        if (given.has(id) && dependency.ordering === 'BEFORE') edge(item.modId, id)
        if (given.has(id) && dependency.ordering === 'AFTER') edge(id, item.modId)
      }
    }
    if (record.classVersion !== null && support.java !== null && record.classVersion.java > support.java) {
      add('class-version', record, {
        subject: 'java',
        expected: String(record.classVersion.java),
        found: String(support.java),
      })
    }
  }

  const cycle = cycleOf(edges)
  if (cycle !== null) {
    const record = given.get(cycle[0] ?? '')?.[0]?.record ?? null
    add('dependency-cycle', record, { found: cycle.join(' → ') })
  }
}

/** A cycle of the order graph, its first id repeated at the end; null when the mods can be sorted. */
function cycleOf(edges: ReadonlyMap<string, ReadonlySet<string>>): string[] | null {
  const done = new Set<string>()
  const path: string[] = []
  const visit = (id: string): string[] | null => {
    const at = path.indexOf(id)
    if (at >= 0) return [...path.slice(at), id]
    if (done.has(id)) return null
    path.push(id)
    for (const next of [...(edges.get(id) ?? [])].sort()) {
      const found = visit(next)
      if (found !== null) return found
    }
    path.pop()
    done.add(id)
    return null
  }
  for (const id of [...edges.keys()].sort()) {
    const found = visit(id)
    if (found !== null) return found
  }
  return null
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

/**
 * Ruby Tools' elements in the last generation of a collection: every class at least once; Copper Golems'
 * (a NeoForge mod, wave U6C: NeoForge always loads the mods' assets, D-234).
 */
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
  coppergolems: [
    { key: 'blockstate/coppergolems:golem_head', origin: 'in-files' },
    { key: 'inventory/coppergolems:copper_button_press', origin: 'in-files' },
    {
      key: 'entity/coppergolems:copper_golem',
      origin: 'generated',
      reason: 'Drawn by the game code: an entity portrait names no file.',
    },
  ],
}
