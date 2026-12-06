// The checks of an environment's NeoForge mods for one version, before any launch (wave U6C, D-231).
// FancyModLoader (FML 3 to 12, NeoForge 20.6 to 26.3) decides at launch which jars load and refuses to
// start when it cannot; these checks say beforehand, in the window, what it will do, with its own rules:
// - mods: the built-in `minecraft` (MinecraftModInfo: the game's version) and `neoforge` (its jar's
//   neoforge.mods.toml: the NeoForge version); the agent; every [[mods]] entry of every jar of the
//   environment; the jars nested by Jar-in-Jar that JarJarSelector picks (with NeoForge's own nested
//   jars, NEOFORGE_JAR_JAR), a nested jar without neoforge.mods.toml being a library, not a mod.
// - failures (no launch; ModSorter.verifyDependencyVersions, ModSorter.sort, ModValidator,
//   UniqueModListBuilder, JarJarSelector): a required dependency absent or out of range, an optional one
//   present out of range, an `incompatible` one present in range, a `loaderVersion` the language
//   loader's version is outside of, an ordering cycle, two jar-in-jar ranges with no common version.
//   Only `side` BOTH and CLIENT dependencies are checked: the agent runs a client.
// - Cubefolio's own errors, as for Fabric (D-222): a mod not approved (D-225), a renderer replaced
//   (I-1, D-223, nested jars included), classes for a later Java (D-221), and one mod id given by two
//   jars, or by a jar and `minecraft`, `neoforge` or the agent. FML keeps the newest of the files sharing
//   a first mod id without a word (UniqueModListBuilder): the images would not say which one ran, so it
//   stays an error here (the M1 note, Limits).
// - warnings: a `discouraged` dependency present in range (FML loads both and warns).
// Version ranges are read with the maven-artifact of the version's FML (mavenVersions.ts): 3.8.5 up to
// FML 5, 3.9 from FML 6 on.
import {
  type JarJarEntry,
  type ModCheck,
  type ModChecks,
  type NeoForgeDependency,
  type NeoForgeModEntry,
  type NeoForgeModMetadata,
  type NeoForgeModRecord,
  RENDERER_REPLACING_MOD_IDS,
} from '@mas/contracts'
import {
  compareMavenVersions,
  type MavenDialect,
  mavenDialectOfFml,
  parseMavenVersion,
  parseVersionRange,
  rangeContains,
  restrictRanges,
  type VersionRange,
  VersionRangeError,
} from './mavenVersions.ts'
import { builder, type Builder, finish, type ModCheckEntry, wrongLoaderAbout } from './modChecks.ts'
import type { ModGame } from './types.ts'

const MINECRAFT_ID = 'minecraft'
const NEOFORGE_ID = 'neoforge'
const JAVA_ID = 'java'

/**
 * The FancyModLoader of each NeoForge release Cubefolio runs (its installer's version.json lists
 * net.neoforged.fancymodloader:loader); used when ModGame.fmlVersion is not given.
 */
const FML_OF_NEOFORGE: Readonly<Record<string, string>> = {
  '20.6.144': '3.0.45',
  '21.0.167': '4.0.23',
  '21.1.268': '4.0.45',
  '21.3.100': '5.0.8',
  '21.4.161': '6.0.18',
  '21.5.101': '7.0.13',
  '21.8.57': '9.0.18',
  '21.10.64': '10.0.32',
  '21.11.48': '10.0.36',
  '26.2.0.95': '11.0.16',
  '26.3.0.119': '12.0.17',
}

/**
 * The jars NeoForge's universal jar nests (its META-INF/jarjar/metadata.json, read in the M1 harness): they
 * take part in JarJarSelector with the mods' own, so a mod nesting another MixinExtras range competes with
 * them. Libraries, not mods.
 */
export function neoforgeJarJar(version: string): readonly JarJarEntry[] {
  const mixinExtras: Readonly<Record<string, string>> = {
    '20.6.144': '0.4.1',
    '21.0.167': '0.3.5',
    '21.1.268': '0.5.5',
    '21.3.100': '0.5.3',
    '21.4.161': '0.5.3',
    '21.5.101': '0.5.3',
    '21.8.57': '0.5.3',
    '21.10.64': '0.5.0',
    '21.11.48': '0.5.3',
    '26.2.0.95': '0.5.5',
    '26.3.0.119': '0.5.5',
  }
  const mixin = Object.hasOwn(mixinExtras, version) ? mixinExtras[version] : undefined
  if (mixin === undefined) return []
  const own: JarJarEntry[] = [
    { group: 'io.github.llamalad7', artifact: 'mixinextras-neoforge', version: mixin, range: `[${mixin},)` },
  ]
  // From 21.1 on (not 20.6 and 21.0), NeoForge also nests its coremods at its own version.
  if (version !== '20.6.144' && version !== '21.0.167')
    own.push({ group: 'net.neoforged', artifact: 'neoforge-coremods', version, range: `[${version},)` })
  return own
}

/**
 * The FancyModLoader of a NeoForge release Cubefolio pins (D-228), or null. A test ties every release
 * pinned in agents/adapters/neoforge-<family>/gradle.properties to this table.
 */
export function fmlVersionOfNeoForge(neoforgeVersion: string): string | null {
  return Object.hasOwn(FML_OF_NEOFORGE, neoforgeVersion) ? (FML_OF_NEOFORGE[neoforgeVersion] ?? null) : null
}

/** The FML version of the game: ModGame.fmlVersion, else the table; null when not known. */
function fmlOf(game: ModGame, neoforgeVersion: string): string | null {
  if (game.fmlVersion !== undefined && game.fmlVersion !== null) return game.fmlVersion
  return fmlVersionOfNeoForge(neoforgeVersion)
}

/**
 * The version `javafml` (and `lowcodefml`, same jar) reports to `loaderVersion` (D-231, settled from the
 * sources): FML 3 to 9 run as a module whose version securejarhandler's JarMetadata takes from the Maven
 * path libraries/net/neoforged/fancymodloader/loader/<v>/ (the full version, `4.0.45`); FML 10 on read the
 * loader jar's Implementation-Version, `<major>.0` (`10.0`). Cubefolio's launch keeps that path (lot I2).
 */
export function javaFmlVersionOf(fmlVersion: string): string {
  const major = Number.parseInt(fmlVersion, 10)
  return Number.isFinite(major) && major >= 10 ? `${major}.0` : fmlVersion
}

/**
 * VersionSupportMatrix (FML 4 to 12): a dependency on `minecraft` or `neoforge` refused by its range is
 * still met when the range accepts the earlier release this version stands in for.
 */
function matrixOverrides(game: ModGame, fmlMajor: number | null): ReadonlyMap<string, string> {
  if (fmlMajor === null) return new Map()
  if (game.version === '1.21.1' && fmlMajor >= 4 && fmlMajor <= 7)
    return new Map([
      [MINECRAFT_ID, '1.21'],
      [NEOFORGE_ID, '21.0.166'],
    ])
  if (game.version === '1.21.8' && fmlMajor >= 9 && fmlMajor <= 12)
    return new Map([
      [MINECRAFT_ID, '1.21.7'],
      [NEOFORGE_ID, '21.7.26-beta'],
    ])
  return new Map()
}

// ---------------------------------------------------------------------------------------------
// The mod files

type Origin = 'user' | 'builtin' | 'agent'

/** One mod file FML loads: a jar of the environment, a nested jar it selects, a built-in. */
interface ModFile {
  readonly key: string
  readonly origin: Origin
  readonly record: NeoForgeModRecord | null
  readonly nestedPath: readonly string[]
  /** null for the built-ins and the agent. */
  readonly metadata: NeoForgeModMetadata | null
  readonly mods: readonly {
    readonly modId: string
    readonly version: string | null
    readonly entry: NeoForgeModEntry | null
  }[]
}

function userFile(
  record: NeoForgeModRecord,
  metadata: NeoForgeModMetadata,
  nestedPath: readonly string[],
  key: string,
): ModFile {
  return {
    key,
    origin: 'user',
    record,
    nestedPath,
    metadata,
    mods: metadata.mods.map((entry) => ({ modId: entry.modId, version: entry.version, entry })),
  }
}

const pathOf = (file: ModFile) => (file.record === null ? null : [file.record.fileName, ...file.nestedPath].join(' › '))

function about(file: ModFile, entry: NeoForgeModEntry | null = null): Pick<ModCheck, 'mod' | 'file'> {
  const record = file.record
  if (record === null) return { mod: null, file: null }
  const mod = entry ?? file.metadata?.mods[0] ?? null
  const top = file.nestedPath.length === 0
  return {
    mod:
      mod === null
        ? null
        : {
            sha256: record.sha256,
            id: mod.modId,
            name: top && mod === file.metadata?.mods[0] ? record.name : (mod.name ?? mod.modId),
            version: mod.version,
          },
    file: pathOf(file),
  }
}

/** How shownRange writes an empty range. */
export const EMPTY_RANGE = '""'
/**
 * A range as the window shows it: FML's UNBOUNDED (absent, stored `" "`) as `*`, any version; an empty
 * range written `""` in the file accepts no version at all (maven-artifact: no restriction, u6c-N0.md Q2),
 * so it is shown `""`, never `*`.
 */
export const shownRange = (spec: string) => (spec === '' ? EMPTY_RANGE : spec.trim() === '' ? '*' : spec)
const subjectOf = (text: string) => (text.length <= 64 ? text : `${text.slice(0, 63)}…`)

// ---------------------------------------------------------------------------------------------
// Jar-in-Jar (JarJarSelector, jarjar-selector 0.4.1 and 0.5.x)

interface NestedCandidate {
  readonly record: NeoForgeModRecord | null
  readonly path: readonly string[]
  readonly sha256: string | null
  readonly metadata: NeoForgeModMetadata | null
  readonly jarJar: JarJarEntry
}

/**
 * JarJarSelector.select: every nested jar of every jar (any depth) with NeoForge's own, grouped by Maven
 * group and artifact; one candidate is taken as is; several have their ranges intersected
 * (VersionRange.restrict): no common version is VERSION_RESOLUTION_FAILED, no candidate in it
 * NO_MATCHING_JAR, both errors. Among several in range FML takes the first of a HashMultimap (an order
 * Cubefolio cannot reproduce): the newest is taken here (the M1 note, Limits). A selected jar whose
 * identification (JarInJarDependencyLocator.identifyMod: its mod ids joined) is a root jar's is dropped,
 * the root jar loading instead (JarSelector: "Strip out jars which are already included by source"), as
 * modLayers.ts does.
 */
function selectNested(
  records: readonly NeoForgeModRecord[],
  neoforgeVersion: string,
  dialect: MavenDialect,
  out: Builder,
  rootIdentifications: ReadonlySet<string> = new Set(),
): NestedCandidate[] {
  const groups = new Map<string, NestedCandidate[]>()
  const add = (candidate: NestedCandidate) => {
    const key = `${candidate.jarJar.group}:${candidate.jarJar.artifact}`
    const list = groups.get(key)
    if (list === undefined) groups.set(key, [candidate])
    else list.push(candidate)
  }
  for (const jarJar of neoforgeJarJar(neoforgeVersion))
    add({ record: null, path: [], sha256: null, metadata: null, jarJar })
  for (const record of records)
    for (const nested of record.nested) {
      if (nested.jarJar === undefined) continue
      add({
        record,
        path: nested.path,
        sha256: nested.sha256,
        metadata: nested.neoforge ?? null,
        jarJar: nested.jarJar,
      })
    }

  const selected: NestedCandidate[] = []
  const rootShas = new Set(records.map((record) => record.sha256))
  for (const [identity, candidates] of groups) {
    const distinct = new Map<string, NestedCandidate>()
    for (const candidate of candidates) {
      const key = `${candidate.sha256 ?? 'neoforge'}\n${candidate.jarJar.version}\n${candidate.jarJar.range}`
      if (!distinct.has(key)) distinct.set(key, candidate)
    }
    const unique = [...distinct.values()]
    let chosen: NestedCandidate
    if (unique.length === 1) chosen = unique[0] as NestedCandidate
    else {
      const failed = (expected: string) => {
        const found = unique.map((candidate) => candidate.jarJar.version).join(', ')
        const holders = unique.filter((candidate) => candidate.record !== null)
        // Said on each jar of the environment that nests one of them, with the nested jar's path.
        for (const candidate of holders) {
          const record = candidate.record as NeoForgeModRecord
          out.add('dependency-version', {
            ...about(userFile(record, record.neoforge, [], `mod:${record.sha256}`)),
            file: [record.fileName, ...candidate.path].join(' › '),
            subject: subjectOf(identity),
            expected,
            found,
          })
        }
      }
      let range: VersionRange | null = null
      try {
        for (const candidate of unique) {
          const own = parseVersionRange(candidate.jarJar.range, dialect)
          range = range === null ? own : restrictRanges(range, own)
        }
      } catch (error) {
        if (!(error instanceof VersionRangeError)) throw error
        range = null
      }
      const expected = unique.map((candidate) => shownRange(candidate.jarJar.range)).join(' and ')
      if (range === null || range.restrictions.length === 0) {
        failed(expected)
        continue
      }
      const fitting = unique
        .filter((candidate) => rangeContains(range, candidate.jarJar.version))
        .sort((a, b) =>
          compareMavenVersions(
            parseMavenVersion(b.jarJar.version, dialect),
            parseMavenVersion(a.jarJar.version, dialect),
          ),
        )
      if (fitting.length === 0) {
        failed(expected)
        continue
      }
      chosen = fitting[0] as NestedCandidate
    }
    // A nested jar that is also a jar of the environment, or that gives the same mod ids as a root jar
    // (the game, NeoForge, the agent, an imported jar), is not loaded: the root one is.
    if (chosen.sha256 !== null && rootShas.has(chosen.sha256)) continue
    const identification = chosen.metadata?.mods.map((mod) => mod.modId).join('') ?? null
    if (identification !== null && rootIdentifications.has(identification)) continue
    selected.push(chosen)
  }
  return selected
}

function nestedFile(candidate: NestedCandidate): ModFile {
  const record = candidate.record
  if (record === null || candidate.metadata === null)
    return {
      key: `lib:${candidate.sha256 ?? candidate.jarJar.artifact}`,
      origin: 'user',
      record,
      nestedPath: candidate.path,
      metadata: null,
      mods: [],
    }
  return userFile(record, candidate.metadata, candidate.path, `nested:${candidate.sha256 ?? ''}`)
}

// ---------------------------------------------------------------------------------------------
// Ordering cycles (ModSorter.buildSorter, TopologicalSort)

/** One mod of the sort's graph: a mod id of a file. */
interface ModNode {
  readonly file: ModFile
  readonly modId: string
}

/**
 * Edges between mods (ModSorter.sort, FML 3 to 12: a MutableGraph<ModInfo>, D-231): `ordering` BEFORE
 * puts the mod before the target, AFTER after; a dependency of any type and side counts when the target
 * is present; only a mod against itself is skipped (`self == target`), so two mods of one jar are ordered
 * like any others. A cycle (CyclePresentException) is an error in every FML. One check per strongly
 * connected component, its path written with the mod ids.
 */
function cycles(files: readonly ModFile[], ownerOf: ReadonlyMap<string, ModFile>): ModNode[][] {
  const nodeKey = (file: ModFile, modId: string) => `${file.key}\n${modId}`
  const byKey = new Map<string, ModNode>()
  for (const file of files) for (const mod of file.mods) byKey.set(nodeKey(file, mod.modId), { file, modId: mod.modId })
  const edges = new Map<string, Set<string>>([...byKey.keys()].map((key) => [key, new Set<string>()]))
  for (const file of files)
    for (const mod of file.mods)
      for (const dependency of mod.entry?.dependencies ?? []) {
        const target = ownerOf.get(dependency.modId)
        if (target === undefined || dependency.ordering === 'NONE') continue
        const self = nodeKey(file, mod.modId)
        const other = nodeKey(target, dependency.modId)
        if (self === other) continue
        if (dependency.ordering === 'BEFORE') edges.get(self)?.add(other)
        else edges.get(other)?.add(self)
      }
  // Tarjan's strongly connected components.
  const index = new Map<string, number>()
  const low = new Map<string, number>()
  const stack: string[] = []
  const onStack = new Set<string>()
  const components: string[][] = []
  let counter = 0
  const visit = (key: string) => {
    index.set(key, counter)
    low.set(key, counter)
    counter++
    stack.push(key)
    onStack.add(key)
    for (const next of edges.get(key) ?? []) {
      if (!index.has(next)) {
        visit(next)
        low.set(key, Math.min(low.get(key) as number, low.get(next) as number))
      } else if (onStack.has(next)) low.set(key, Math.min(low.get(key) as number, index.get(next) as number))
    }
    if (low.get(key) === index.get(key)) {
      const component: string[] = []
      let top: string
      do {
        top = stack.pop() as string
        onStack.delete(top)
        component.push(top)
      } while (top !== key)
      if (component.length > 1) components.push(component)
    }
  }
  for (const key of [...byKey.keys()].sort()) if (!index.has(key)) visit(key)
  // A path through each component: from its first file, along edges inside it, back to the start.
  return components.map((component) => {
    const inside = new Set(component)
    const start = [...component].sort()[0] as string
    const path = [start]
    const seen = new Set([start])
    const walk = (key: string): boolean => {
      for (const next of [...(edges.get(key) ?? [])].sort()) {
        if (!inside.has(next)) continue
        if (next === start) return true
        if (seen.has(next)) continue
        seen.add(next)
        path.push(next)
        if (walk(next)) return true
        path.pop()
      }
      return false
    }
    walk(start)
    return path.map((key) => byKey.get(key) as ModNode)
  })
}

// ---------------------------------------------------------------------------------------------
// The checks

/**
 * The checks of an environment's NeoForge mods for the game of a version (ModChecks), with
 * FancyModLoader's rules: errors (no generation), warnings, notes, errors first. No mods: nothing to say.
 */
export function checkNeoForgeMods(entries: readonly ModCheckEntry[], game: ModGame): ModChecks {
  if (entries.length === 0) return { launchable: true, checks: [] }
  const out = builder()
  const sorted = [...entries].sort((a, b) => (a.ref.sha256 < b.ref.sha256 ? -1 : a.ref.sha256 > b.ref.sha256 ? 1 : 0))
  const records: NeoForgeModRecord[] = []
  for (const { ref, record } of sorted) {
    if (record === null) out.add('mod-missing', { file: ref.name, subject: ref.sha256 })
    // D-231: a Fabric mod among NeoForge ones is refused, and not read further.
    else if (record.loader !== 'neoforge') out.add('wrong-loader', wrongLoaderAbout(record, 'neoforge'))
    else records.push(record)
  }
  const loader = game.loader
  if (loader === null || loader.kind !== 'neoforge') {
    // D-231: only a NeoForge agent loads NeoForge mods.
    out.add('mods-not-supported', { found: loader === null ? null : `${loader.kind} ${loader.version}` })
    return finish(out.checks)
  }
  for (const record of records)
    if (record.approvedAt === null)
      out.add('not-approved', about(userFile(record, record.neoforge, [], `mod:${record.sha256}`)))

  const fml = fmlOf(game, loader.version)
  const fmlMajor = fml === null ? null : Number.parseInt(fml, 10)
  const dialect: MavenDialect = fml === null ? '3.9' : mavenDialectOfFml(fml)
  const overrides = matrixOverrides(game, fmlMajor)

  // The mod files FML loads.
  const files: ModFile[] = [
    {
      key: `builtin:${MINECRAFT_ID}`,
      origin: 'builtin',
      record: null,
      nestedPath: [],
      metadata: null,
      mods: [{ modId: MINECRAFT_ID, version: game.version, entry: null }],
    },
    {
      key: `builtin:${NEOFORGE_ID}`,
      origin: 'builtin',
      record: null,
      nestedPath: [],
      metadata: null,
      mods: [{ modId: NEOFORGE_ID, version: loader.version, entry: null }],
    },
  ]
  if (game.agentModId !== null)
    files.push({
      key: `agent:${game.agentModId}`,
      origin: 'agent',
      record: null,
      nestedPath: [],
      metadata: null,
      mods: [{ modId: game.agentModId, version: null, entry: null }],
    })
  for (const record of records) files.push(userFile(record, record.neoforge, [], `mod:${record.sha256}`))
  const rootIdentifications = new Set(files.map((file) => file.mods.map((mod) => mod.modId).join('')))
  for (const candidate of selectNested(records, loader.version, dialect, out, rootIdentifications)) {
    const file = nestedFile(candidate)
    if (file.metadata !== null) files.push(file)
  }
  const users = files.filter((file) => file.origin === 'user')

  // I-1, D-223: a renderer replaced, wherever it is (nested jars too, selected or not).
  for (const file of users)
    for (const mod of file.mods)
      if ((RENDERER_REPLACING_MOD_IDS as readonly string[]).includes(mod.modId))
        out.add('renderer-replaced', { ...about(file, mod.entry), subject: mod.modId })
  for (const record of records)
    for (const nested of record.nested)
      for (const entry of nested.neoforge?.mods ?? [])
        if ((RENDERER_REPLACING_MOD_IDS as readonly string[]).includes(entry.modId))
          out.add('renderer-replaced', {
            ...about(
              userFile(record, nested.neoforge as NeoForgeModMetadata, nested.path, `nested:${nested.sha256}`),
              entry,
            ),
            subject: entry.modId,
          })

  // One mod id, one file: the built-ins, the agent, and every [[mods]] entry (UniqueModListBuilder keeps
  // one file silently; ModFileInfo keeps one entry per id in a file: errors here, see the header).
  const ownerOf = new Map<string, ModFile>()
  const providers = new Map<string, { file: ModFile; entry: NeoForgeModEntry | null }[]>()
  for (const file of files)
    for (const mod of file.mods) {
      const list = providers.get(mod.modId)
      if (list === undefined) providers.set(mod.modId, [{ file, entry: mod.entry }])
      else list.push({ file, entry: mod.entry })
      if (!ownerOf.has(mod.modId)) ownerOf.set(mod.modId, file)
    }
  for (const [modId, list] of providers) {
    if (list.length < 2) continue
    for (const { file, entry } of list)
      if (file.origin === 'user') out.add('duplicate-mod', { ...about(file, entry), subject: modId })
  }
  const versionOfId = new Map<string, string | null>()
  for (const [modId, list] of providers) {
    const first = list[0]
    versionOfId.set(modId, first?.file.mods.find((mod) => mod.modId === modId)?.version ?? null)
  }

  // ModValidator / LanguageProviderLoader: every mod file's `modLoader` must be a language FML has, at a
  // version its `loaderVersion` accepts.
  const javaFml = fml === null ? null : javaFmlVersionOf(fml)
  for (const file of users) {
    const metadata = file.metadata as NeoForgeModMetadata
    const subject = subjectOf(metadata.modLoader)
    const expected = shownRange(metadata.loaderVersion)
    if (metadata.modLoader !== 'javafml' && metadata.modLoader !== 'lowcodefml') {
      out.add('loader-version', { ...about(file), subject, expected, found: null })
      continue
    }
    if (javaFml === null) {
      out.add('version-not-checked', { ...about(file), subject, expected, found: null })
      continue
    }
    if (!inRange(metadata.loaderVersion, javaFml, dialect))
      out.add('loader-version', { ...about(file), subject, expected, found: javaFml })
  }

  // ModSorter.verifyDependencyVersions: BOTH and CLIENT dependencies only (the agent runs a client).
  const codeFor = (modId: string) =>
    modId === MINECRAFT_ID ? 'minecraft-version' : modId === NEOFORGE_ID ? 'loader-version' : 'dependency-version'
  const accepts = (dependency: NeoForgeDependency, version: string): boolean => {
    if (version === '0.0NONE' || inRange(dependency.versionRange, version, dialect)) return true
    const override = overrides.get(dependency.modId)
    return override !== undefined && inRange(dependency.versionRange, override, dialect)
  }
  for (const file of users)
    for (const mod of file.mods) {
      const entry = mod.entry as NeoForgeModEntry
      for (const dependency of entry.dependencies) {
        if (dependency.side === 'SERVER') continue
        const subject = subjectOf(dependency.modId)
        const expected = shownRange(dependency.versionRange)
        const present = versionOfId.has(dependency.modId)
        const version = versionOfId.get(dependency.modId) ?? null
        const fields = { ...about(file, entry), subject, expected }
        if (!present) {
          if (dependency.type === 'required') out.add('missing-dependency', fields)
          continue
        }
        if (version === null) {
          // The agent: its version is not checked here (FML reads it at launch).
          if (dependency.type === 'incompatible' || dependency.type === 'discouraged' || expected !== '*')
            out.add('version-not-checked', { ...fields, found: null })
          continue
        }
        const found = version
        const fits = accepts(dependency, version)
        if ((dependency.type === 'required' || dependency.type === 'optional') && !fits)
          out.add(codeFor(dependency.modId), { ...fields, found })
        else if (dependency.type === 'incompatible' && fits) out.add('incompatible', { ...fields, found })
        else if (dependency.type === 'discouraged' && fits) out.add('discouraged', { ...fields, found })
      }
    }

  // The ordering cycles.
  for (const cycle of cycles(files, ownerOf)) {
    const first = cycle.find((node) => node.file.origin === 'user') ?? cycle[0]
    if (first === undefined) continue
    const ids = cycle.map((node) => node.modId)
    const entry = first.file.mods.find((mod) => mod.modId === first.modId)?.entry ?? null
    out.add('dependency-cycle', { ...about(first.file, entry), found: [...ids, ids[0]].join(' → ') })
  }

  // D-221: the JVM refuses a class of a later release.
  let javaUnchecked = false
  for (const record of records) {
    if (record.classVersion === null) continue
    if (game.javaMajor === null) {
      javaUnchecked = true
      continue
    }
    if (record.classVersion.java > game.javaMajor)
      out.add('class-version', {
        ...about(userFile(record, record.neoforge, [], `mod:${record.sha256}`)),
        subject: JAVA_ID,
        expected: String(record.classVersion.java),
        found: String(game.javaMajor),
      })
  }
  if (javaUnchecked) out.add('version-not-checked', { subject: JAVA_ID })
  return finish(out.checks)
}

/** ArtifactVersion in VersionRange, in the version's maven-artifact; a range it cannot read never fits. */
function inRange(spec: string, version: string, dialect: MavenDialect): boolean {
  try {
    return rangeContains(parseVersionRange(spec, dialect), version)
  } catch (error) {
    if (error instanceof VersionRangeError) return false
    throw error
  }
}

// ---------------------------------------------------------------------------------------------
// The sentences

const quoted = (text: string | null) => (text === null ? '' : `"${text}"`)

/** describeModCheck for a collection of NeoForge mods: FancyModLoader's words. */
export function describeNeoForgeModCheck(check: ModCheck): string {
  const name =
    check.mod === null ? 'The environment' : `The mod ${quoted(check.mod.name)} (${check.mod.id} ${check.mod.version})`
  const where = check.file === null ? '' : ` (file ${check.file})`
  const subject = check.subject ?? 'it'
  const expected =
    check.expected === EMPTY_RANGE
      ? `${EMPTY_RANGE} (an empty range, which no version matches)`
      : (check.expected ?? '*')
  const found = check.found
  const subjectAt = (text: string | null) => (text === null ? subject : `${subject} ${text}`)
  const refuses = 'NeoForge refuses to start, so nothing is rendered'
  switch (check.code) {
    case 'mods-not-supported':
      return `This version has no NeoForge capture agent${found === null ? '' : ` (its agent runs ${found})`}, so it cannot load NeoForge mods. Nothing is rendered with these mods: remove them from the environment, or use a version NeoForge supports.`
    case 'mod-missing':
      return `The mod ${quoted(check.file)} of this collection is no longer kept by Cubefolio${check.subject === null ? '' : ` (SHA-256 ${check.subject})`}. Nothing can be rendered without it: import the same jar again, or remove it from the environment.`
    case 'not-approved':
      return `${name}${where} has not been approved to run on this computer yet. A mod runs its own code with your rights, and the game is not launched before you accept it: confirm the environment again to see the warning and approve it.`
    case 'renderer-replaced':
      return `${name}${where} replaces the game's renderer (${subject}). Cubefolio only keeps images drawn by the game's own engine, so no generation can run with it: remove it from the environment.`
    case 'wrong-loader':
      return `${name}${where} is a ${subject === 'fabric' ? 'Fabric' : subject} mod, and this collection's mods are NeoForge mods. It cannot be loaded with them, so nothing is rendered: remove it from the environment.`
    case 'duplicate-mod':
      return `${name}${where} gives the mod id ${subject}, which ${
        [MINECRAFT_ID, NEOFORGE_ID].includes(subject)
          ? 'is the game or NeoForge itself'
          : 'another jar of the environment, another mod of the same jar or the capture agent also gives'
      }. NeoForge would refuse to start or keep only one of them, so the images could not say which: keep a single jar giving ${subject}.`
    case 'missing-dependency':
      return `${name}${where} needs ${subject} ${expected}, and no mod of the environment gives it. ${refuses}: import ${subject} ${expected} yourself and add it to the environment.`
    case 'dependency-version':
      return `${name}${where} needs ${subject} ${expected}, but the environment has ${subjectAt(found)}. ${refuses}: import ${subject} ${expected} yourself and use it instead.`
    case 'minecraft-version':
      return `${name}${where} needs Minecraft ${expected}, and this collection's version is ${found ?? 'another one'}. ${refuses}: use a version of the mod made for this Minecraft version, or remove it.`
    case 'loader-version':
      if (check.subject === NEOFORGE_ID)
        return `${name}${where} needs NeoForge ${expected}, and this version's capture agent runs NeoForge ${found ?? 'of another version'}. ${refuses}: use a version of the mod that accepts this NeoForge, or remove it.`
      return found === null
        ? `${name}${where} is written for the language loader ${subject}, which NeoForge does not have. ${refuses}: remove it from the environment.`
        : `${name}${where} needs the language loader ${subject} ${expected}, and this NeoForge has ${subject} ${found}. ${refuses}: use a version of the mod made for this NeoForge, or remove it.`
    case 'java-version':
    case 'class-version':
      return `${name}${where} holds classes for Java ${expected}, and this version runs on Java ${found ?? 'of an older release'}. Java cannot load them, so the game stops at launch and nothing is rendered: use a version of the mod built for this Java release, or remove it.`
    case 'incompatible':
      return `${name}${where} declares that it is incompatible with ${subject} ${expected}, and the environment has ${subjectAt(found)}. ${refuses}: remove one of them, or import another version of ${subject} yourself.`
    case 'discouraged':
      return `${name}${where} discourages ${subject} ${expected}, and the environment has ${subjectAt(found)}. NeoForge warns and loads both, so the images may differ from what each mod draws alone: remove one of them if the images look wrong.`
    case 'dependency-cycle':
      return `${name}${where} must load both before and after other mods (${found ?? 'a cycle'}). NeoForge cannot order them and refuses to start, so nothing is rendered: remove one of the mods of the cycle.`
    case 'version-not-checked':
      if (check.subject === JAVA_ID)
        return `The Java release of this version is not known yet (its version file is not installed), so the mods' Java requirements are not checked here. The game checks them at launch; nothing changes in the images.`
      return `${name}${where} names ${subject} ${expected}, whose version Cubefolio does not check here. The game checks it at launch; nothing changes in the images if it starts.`
    case 'breaks':
    case 'server-only':
    case 'conflicts':
    case 'missing-recommended':
    case 'no-resource-loader':
    case 'missing-suggested':
      // Fabric's checks: never given for NeoForge mods, said in general words if one reaches here.
      return `${name}${where}: ${check.code} (${subjectAt(found)}, ${expected}).`
  }
}
