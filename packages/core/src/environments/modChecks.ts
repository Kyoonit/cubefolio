// The checks of an environment's mods for one version, before any launch (wave U6B, D-222). Fabric
// Loader 0.20.1 decides at launch which jars load and refuses to start when it cannot; these checks say
// beforehand, in the window, what it will do, with its own rules (ModResolver.findCompatibleSet,
// ModSolver.solve, ModDiscoverer, the version rules of modVersions.ts):
// - candidates: the built-in mods `minecraft` (the version McVersionLookup gives) and `java`
//   (MinecraftGameProvider.getBuiltinMods, ModDiscoverer.createJavaMod); the loader itself, a root mod
//   (its jar's fabric.mod.json) with its bundled MixinExtras; the agent; every jar of the environment
//   (roots, loaded ALWAYS) and the jars nested in them (loaded IF_POSSIBLE, only with a parent);
//   `environment: server` disables a jar and its nested jars on the client (ModDiscoverer).
// - failures (no launch, "Some of your mods are incompatible with the game or each other!"): a
//   `depends` not met, a `breaks` matched, an id shared with a built-in mod ("Mods share ID with
//   builtin mod"), two forced roots giving one id through `provides` (UNIQUE_ID). Cubefolio adds
//   errors of its own: a mod not approved (D-225), a renderer replaced (I-1, D-223), classes for a later
//   Java (D-221; the JVM stops at the first such class), and two jars giving the same id (the loader
//   would silently keep one: the images would not say which).
// - warnings (Fabric logs them and starts): `recommends` not met, `conflicts` matched. `suggests` is
//   ignored by the loader: a note here.
// - a nested jar is optional: one whose dependencies fail is dropped without a word, unless a mod
//   that is loaded depends on it, which then fails on its parent's behalf; its own failures are said.
// The SAT solver is approximated by a fixed point (see `select`): exact for every set where each id has
// one candidate, which two jars giving one id (an error here) cannot break.
import {
  type FabricModMetadata,
  type FabricModRecord,
  type KeptModLoader,
  MOD_CHECK_CODES,
  MOD_CHECK_LEVELS,
  MOD_CHECK_RULES,
  MOD_RESOURCE_LOADER_IDS,
  type ModCheck,
  type ModCheckCode,
  type ModChecks,
  type ModDependencyKind,
  modIdOf,
  type ModRecord,
  modVersionOf,
  type ModRef,
  RENDERER_REPLACING_MOD_IDS,
} from '@mas/contracts'
import {
  compareFabricVersions,
  type FabricVersion,
  FabricVersionError,
  fabricJavaVersion,
  fabricMinecraftVersion,
  parseFabricVersion,
  parseVersionPredicate,
  predicateMatches,
} from './modVersions.ts'
import { showInvisible } from './displayText.ts'
import { checkNeoForgeMods, describeNeoForgeModCheck } from './neoforgeChecks.ts'
import type { ModGame } from './types.ts'

/** One mod of the environment: the collection's reference and its record (null when no longer kept). */
export interface ModCheckEntry {
  readonly ref: ModRef
  readonly record: ModRecord | null
}

// ---------------------------------------------------------------------------------------------
// The agents and the loader

/**
 * The mod id of each agent family's capture agent, as its `src/main/resources/fabric.mod.json` declares
 * it (a test reads those files). The agent is in mods/ next to the user's mods, so its id is taken.
 */
const AGENT_MOD_IDS: Readonly<Record<string, string>> = {
  'fabric-26': 'mas_agent',
  'fabric-1.21.5-1.21.11': 'mas_agent',
  'fabric-1.21.2-1.21.4': 'mas_agent',
  'fabric-1.20.5-1.21.1': 'mas_agent',
  'fabric-1.19.3-1.20.4': 'mas_agent',
  'fabric-1.17-1.19.2': 'mas_agent_fabric_1_17_1_19_2',
  'fabric-1.15-1.16': 'mas_agent_fabric_1_15_1_16',
  'legacy-1.13-1.14': 'mas_agent_legacy_1_13_1_14',
  'legacy-1.9-1.12': 'mas_agent_legacy_1_9_1_12',
  'legacy-1.8': 'mas_agent_legacy_1_8',
  'legacy-1.7': 'mas_agent_legacy_1_7',
  'legacy-1.6': 'mas_agent_legacy_1_6',
  'legacy-1.3-1.5': 'mas_agent_legacy_1_3_1_5',
  'legacy-1.0-1.2': 'mas_agent_legacy_1_0_1_2',
  // Wave U6C: the NeoForge agents (their META-INF/neoforge.mods.toml, read by a test).
  'neoforge-26': 'mas_agent',
  'neoforge-1.21.5-1.21.11': 'mas_agent',
  'neoforge-1.21.2-1.21.4': 'mas_agent',
  'neoforge-1.20.5-1.21.1': 'mas_agent',
}

/** The capture agent's mod id for an agent family; throws for a family Cubefolio does not have. */
export function agentModIdOf(family: string): string {
  const id = Object.hasOwn(AGENT_MOD_IDS, family) ? AGENT_MOD_IDS[family] : undefined
  if (id === undefined) throw new Error(`No capture agent for the family ${family}`)
  return id
}

/** The loader's id: a root mod of its own jar, not a built-in one (fabric-loader.jar's fabric.mod.json). */
const LOADER_ID = 'fabricloader'
const MINECRAFT_ID = 'minecraft'
const JAVA_ID = 'java'

/**
 * The mods fabric-loader-<version>.jar nests (`jars` of its fabric.mod.json): 0.20.1 bundles
 * MixinExtras 0.5.5, which provides `com_github_llamalad7_mixinextras` and needs fabricloader >=0.14.25
 * (met). A loader version not listed here bundles nothing as far as the checks know.
 */
const LOADER_BUNDLED: Readonly<
  Record<string, readonly { id: string; version: string; provides: readonly string[] }[]>
> = {
  '0.20.1': [{ id: 'mixinextras', version: '0.5.5', provides: ['com_github_llamalad7_mixinextras'] }],
}

// ---------------------------------------------------------------------------------------------
// Candidates

type Origin = 'user' | 'agent' | 'loader' | 'bundled' | 'builtin'

interface Candidate {
  readonly key: string
  readonly origin: Origin
  readonly id: string
  readonly names: readonly string[]
  /** null: not known (the agent, a Minecraft id Cubefolio cannot read, an unknown Java). */
  readonly version: FabricVersion | null
  readonly versionText: string | null
  /** Roots are always loaded (ROOT_FORCELOAD); nested ones only if possible, with a parent. */
  readonly root: boolean
  readonly parents: string[]
  readonly fabric: FabricModMetadata | null
  /** For a check: the imported jar, and the file inside it. */
  readonly record: FabricModRecord | null
  readonly nestedPath: readonly string[]
}

function versionOf(text: string | null): FabricVersion | null {
  if (text === null) return null
  try {
    return parseFabricVersion(text)
  } catch (error) {
    if (error instanceof FabricVersionError) return null
    throw error
  }
}

function candidate(
  fields: Omit<Candidate, 'names' | 'version' | 'parents'> & { provides: readonly string[]; parents?: string[] },
): Candidate {
  return {
    ...fields,
    names: [fields.id, ...fields.provides.filter((name) => name !== fields.id)],
    version: versionOf(fields.versionText),
    parents: fields.parents ?? [],
  }
}

interface Environment {
  readonly all: Candidate[]
  readonly byKey: Map<string, Candidate>
  /** Every candidate the client loads, by id and provided id (ModResolver's modsById). */
  readonly byName: Map<string, Candidate[]>
  /** Candidates disabled on the client (`environment: server`), by name (envDisabledMods). */
  readonly disabled: Map<string, Candidate[]>
  /** The jars of the environment with `environment: server`, for `server-only`. */
  readonly serverOnly: FabricModRecord[]
}

function addName(map: Map<string, Candidate[]>, name: string, value: Candidate): void {
  const list = map.get(name)
  if (list === undefined) map.set(name, [value])
  else list.push(value)
}

function buildEnvironment(
  records: readonly FabricModRecord[],
  game: ModGame & { loader: { version: string } },
): Environment {
  const all: Candidate[] = []
  const disabled: Candidate[] = []
  const serverOnly: FabricModRecord[] = []
  const nestedBySha = new Map<string, Candidate>()

  all.push(
    candidate({
      key: `builtin:${MINECRAFT_ID}`,
      origin: 'builtin',
      id: MINECRAFT_ID,
      provides: [],
      versionText: fabricMinecraftVersion(game.version),
      root: true,
      fabric: null,
      record: null,
      nestedPath: [],
    }),
  )
  all.push(
    candidate({
      key: `builtin:${JAVA_ID}`,
      origin: 'builtin',
      id: JAVA_ID,
      provides: [],
      versionText: game.javaMajor === null ? null : fabricJavaVersion(game.javaMajor),
      root: true,
      fabric: null,
      record: null,
      nestedPath: [],
    }),
  )
  const loaderKey = `loader:${LOADER_ID}`
  all.push(
    candidate({
      key: loaderKey,
      origin: 'loader',
      id: LOADER_ID,
      provides: [],
      versionText: game.loader.version,
      root: true,
      fabric: null,
      record: null,
      nestedPath: [],
    }),
  )
  const bundled = Object.hasOwn(LOADER_BUNDLED, game.loader.version) ? (LOADER_BUNDLED[game.loader.version] ?? []) : []
  for (const mod of bundled) {
    all.push(
      candidate({
        key: `bundled:${mod.id}`,
        origin: 'bundled',
        id: mod.id,
        provides: mod.provides,
        versionText: mod.version,
        root: false,
        parents: [loaderKey],
        fabric: null,
        record: null,
        nestedPath: [],
      }),
    )
  }
  if (game.agentModId !== null) {
    all.push(
      candidate({
        key: `agent:${game.agentModId}`,
        origin: 'agent',
        id: game.agentModId,
        provides: [],
        versionText: null,
        root: true,
        fabric: null,
        record: null,
        nestedPath: [],
      }),
    )
  }

  for (const record of records) {
    const top = candidate({
      key: `mod:${record.sha256}`,
      origin: 'user',
      id: record.fabric.id,
      provides: record.fabric.provides,
      versionText: record.fabric.version,
      root: true,
      fabric: record.fabric,
      record,
      nestedPath: [],
    })
    // ModDiscoverer: a mod disabled for the client is set aside with everything it nests.
    if (record.fabric.environment === 'server') {
      serverOnly.push(record)
      disabled.push(top)
      continue
    }
    all.push(top)
    // record.nested lists every level depth first; a parent precedes its children. A nested jar the
    // loader does not load (no fabric.mod.json: ModDiscoverer returns no candidate; a server one) takes
    // its children with it. The same jar nested twice is one candidate with two parents (by hash).
    const keyOfPath = new Map<string, string | null>([['', top.key]])
    for (const nested of record.nested) {
      const parentKey = keyOfPath.get(nested.path.slice(0, -1).join('\n')) ?? null
      const pathKey = nested.path.join('\n')
      if (parentKey === null || nested.fabric === null) {
        keyOfPath.set(pathKey, null)
        continue
      }
      const existing = nestedBySha.get(nested.sha256)
      if (existing !== undefined) {
        if (!existing.parents.includes(parentKey)) existing.parents.push(parentKey)
        keyOfPath.set(pathKey, existing.key)
        continue
      }
      const value = candidate({
        key: `nested:${nested.sha256}`,
        origin: 'user',
        id: nested.fabric.id,
        provides: nested.fabric.provides,
        versionText: nested.fabric.version,
        root: false,
        parents: [parentKey],
        fabric: nested.fabric,
        record,
        nestedPath: nested.path,
      })
      if (nested.fabric.environment === 'server') {
        disabled.push(value)
        keyOfPath.set(pathKey, null)
        continue
      }
      nestedBySha.set(nested.sha256, value)
      keyOfPath.set(pathKey, value.key)
      all.push(value)
    }
  }

  const byKey = new Map(all.map((value) => [value.key, value]))
  const byName = new Map<string, Candidate[]>()
  for (const value of all) for (const name of value.names) addName(byName, name, value)
  const disabledByName = new Map<string, Candidate[]>()
  for (const value of disabled) for (const name of value.names) addName(disabledByName, name, value)
  // ModPrioSorter: roots first, then the newest version, then the shallowest.
  for (const list of byName.values()) list.sort(byPriority)
  return { all, byKey, byName, disabled: disabledByName, serverOnly }
}

function byPriority(a: Candidate, b: Candidate): number {
  if (a.root !== b.root) return a.root ? -1 : 1
  if (a.version !== null && b.version !== null) {
    const order = compareFabricVersions(b.version, a.version)
    if (order !== 0) return order
  }
  if (a.nestedPath.length !== b.nestedPath.length) return a.nestedPath.length - b.nestedPath.length
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0
}

// ---------------------------------------------------------------------------------------------
// Dependencies

const parsedPredicates = new Map<string, ReturnType<typeof parseVersionPredicate> | null>()

function predicate(text: string): ReturnType<typeof parseVersionPredicate> | null {
  if (!parsedPredicates.has(text)) {
    let parsed: ReturnType<typeof parseVersionPredicate> | null = null
    try {
      parsed = parseVersionPredicate(text)
    } catch (error) {
      if (!(error instanceof FabricVersionError)) throw error
    }
    if (parsedPredicates.size > 4096) parsedPredicates.clear()
    parsedPredicates.set(text, parsed)
  }
  return parsedPredicates.get(text) ?? null
}

/**
 * ModDependencyImpl.matches: any predicate matches. The record only keeps predicates the loader
 * parsed (fabricModJson.ts), so one that does not parse here matches nothing. A version Cubefolio does
 * not know (the agent's) is met by presence: the agent's id is reserved, nothing else gives it.
 */
function matches(value: Candidate, predicates: readonly string[]): boolean {
  if (value.version === null) return true
  const version = value.version
  return predicates.some((text) => {
    const parsed = predicate(text)
    return parsed !== null && predicateMatches(version, parsed)
  })
}

/**
 * True when one of the predicates matches every version (`*` or ``: no term). A `breaks` on a mod whose
 * version Cubefolio does not know (the agent's, Java not known yet, a Minecraft id it cannot read) is
 * matched by Fabric Loader whatever that version is only then (ModDependencyImpl.matches with
 * VersionPredicate.any; U6B review P3: the loader refuses, so do the checks).
 */
function matchesEveryVersion(predicates: readonly string[]): boolean {
  return predicates.some((text) => predicate(text)?.terms.length === 0)
}

/** A `breaks` matched for Fabric Loader: by the version, or by every version when it is not known. */
function breaksMatch(value: Candidate, predicates: readonly string[]): boolean {
  return value.version === null ? matchesEveryVersion(predicates) : matches(value, predicates)
}

type Dependencies = Readonly<Record<string, readonly string[]>>
const entriesOf = (map: Dependencies) => Object.entries(map)

/** The candidate a name resolves to among the loaded ones (one per name: UNIQUE_ID). */
function providerOf(env: Environment, loaded: ReadonlySet<string>, name: string): Candidate | null {
  return env.byName.get(name)?.find((value) => loaded.has(value.key)) ?? null
}

function dependsMet(env: Environment, loaded: ReadonlySet<string>, fabric: FabricModMetadata): boolean {
  for (const [name, predicates] of entriesOf(fabric.depends)) {
    const provider = providerOf(env, loaded, name)
    if (provider === null || !matches(provider, predicates)) {
      if (!softened(env, name, predicates)) return false
    }
  }
  for (const [name, predicates] of entriesOf(fabric.breaks)) {
    const provider = providerOf(env, loaded, name)
    if (provider !== null && breaksMatch(provider, predicates)) return false
  }
  return true
}

/**
 * ModResolver.findCompatibleSet: a positive dependency (not `suggests`) of a schema 0 or 1 mod (all
 * of them: fabricModJson.ts reads 1 only) on an id no enabled mod gives, while a mod disabled on this
 * side gives it at a matching version, becomes a suggestion.
 */
function softened(env: Environment, name: string, predicates: readonly string[]): boolean {
  if (env.byName.has(name)) return false
  return (env.disabled.get(name) ?? []).some((value) => matches(value, predicates))
}

/**
 * The mods the client loads. Roots always; then, until nothing changes, the nested jars in priority
 * order whose parent is loaded, whose names no loaded mod gives yet, whose `depends` the loaded mods
 * meet and whose `breaks` none matches (IF_POSSIBLE: a nested jar that cannot load is dropped).
 */
function select(env: Environment): Set<string> {
  const loaded = new Set(env.all.filter((value) => value.root).map((value) => value.key))
  const nested = env.all.filter((value) => !value.root).sort(byPriority)
  let changed = true
  while (changed) {
    changed = false
    for (const value of nested) {
      if (loaded.has(value.key)) continue
      if (!value.parents.some((parent) => loaded.has(parent))) continue
      if (value.names.some((name) => providerOf(env, loaded, name) !== null)) continue
      if (value.fabric !== null && !dependsMet(env, loaded, value.fabric)) continue
      loaded.add(value.key)
      changed = true
    }
  }
  return loaded
}

// ---------------------------------------------------------------------------------------------
// Checks

const MAX_TEXT = 1024
/** ModCheckSchema bounds of `mod.name`, `mod.version` and `file`. */
const MAX_NAME = 200
const MAX_VERSION = 256
const MAX_FILE = 4096
const truncate = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1)}…`)
const shown = (predicates: readonly string[]) =>
  truncate(predicates.map((text) => (text.trim() === '' ? '*' : text)).join(' or '), MAX_TEXT)

/** Shared with neoforgeChecks.ts (wave U6C): one way to bound, escape, order and deduplicate checks. */
export interface Builder {
  readonly checks: ModCheck[]
  add(code: ModCheckCode, fields: Partial<Omit<ModCheck, 'code' | 'level' | 'effect'>>): void
}

export function builder(): Builder {
  const checks: ModCheck[] = []
  return {
    checks,
    add(code, fields) {
      const { level, effect } = MOD_CHECK_RULES[code]
      // What a jar gives is shown escaped (U6B review P3): a bidirectional or invisible character of a
      // version, a predicate or a file name never reaches the window, the command line or the diagnostics.
      const text = (value: string | null | undefined, max: number) =>
        value === undefined || value === null ? null : truncate(showInvisible(value), max)
      const mod = fields.mod ?? null
      checks.push({
        code,
        level,
        effect,
        mod:
          mod === null
            ? null
            : {
                ...mod,
                name: text(mod.name, MAX_NAME) ?? mod.name,
                version: text(mod.version, MAX_VERSION) ?? mod.version,
              },
        file: text(fields.file, MAX_FILE),
        subject: fields.subject ?? null,
        expected: text(fields.expected, MAX_TEXT),
        found: text(fields.found, MAX_TEXT),
      })
    },
  }
}

function modOf(value: Candidate): ModCheck['mod'] {
  const record = value.record
  if (record === null || value.fabric === null) return null
  const isTop = value.nestedPath.length === 0
  return {
    sha256: record.sha256,
    id: value.fabric.id,
    name: isTop ? record.name : (value.fabric.name ?? value.fabric.id),
    version: value.fabric.version,
  }
}

/** `wrong-loader` (D-231): subject the mod's loader, expected the collection's. Shared with neoforgeChecks.ts. */
export function wrongLoaderAbout(record: ModRecord, expected: KeptModLoader) {
  return {
    mod: { sha256: record.sha256, id: modIdOf(record), name: record.name, version: modVersionOf(record) },
    file: record.fileName,
    subject: record.loader,
    expected,
    // What the list has: this mod's own loader (review U6C: never "nothing found" for a mod that is there).
    found: record.loader,
  }
}

const fileOf = (value: Candidate) =>
  value.record === null ? null : [value.record.fileName, ...value.nestedPath].join(' › ')
const about = (value: Candidate) => ({ mod: modOf(value), file: fileOf(value) })
const recordAbout = (record: FabricModRecord) => ({
  mod: { sha256: record.sha256, id: record.fabric.id, name: record.name, version: record.fabric.version },
  file: record.fileName,
})

/** What the environment has for a name, as the window shows it. */
function foundOf(value: Candidate, game: ModGame): string | null {
  if (value.origin === 'builtin' && value.id === MINECRAFT_ID) {
    return value.versionText === null || value.versionText === game.version
      ? game.version
      : `${game.version} (${value.versionText})`
  }
  return value.versionText
}

/** The code of a `depends` not met, by the id it names. */
function dependsCode(name: string): ModCheckCode {
  if (name === MINECRAFT_ID) return 'minecraft-version'
  if (name === LOADER_ID) return 'loader-version'
  if (name === JAVA_ID) return 'java-version'
  return 'dependency-version'
}

function compareChecks(a: ModCheck, b: ModCheck): number {
  const text = (x: string | null, y: string | null) => {
    const left = x ?? ''
    const right = y ?? ''
    return left < right ? -1 : left > right ? 1 : 0
  }
  return (
    MOD_CHECK_LEVELS.indexOf(a.level) - MOD_CHECK_LEVELS.indexOf(b.level) ||
    text(a.mod?.name ?? null, b.mod?.name ?? null) ||
    text(a.mod?.sha256 ?? null, b.mod?.sha256 ?? null) ||
    MOD_CHECK_CODES.indexOf(a.code) - MOD_CHECK_CODES.indexOf(b.code) ||
    text(a.subject, b.subject) ||
    text(a.file, b.file) ||
    text(a.expected, b.expected) ||
    text(a.found, b.found)
  )
}

export function finish(checks: readonly ModCheck[]): ModChecks {
  const seen = new Set<string>()
  const unique: ModCheck[] = []
  for (const check of [...checks].sort(compareChecks)) {
    const key = JSON.stringify(check)
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(check)
  }
  return { launchable: !unique.some((check) => check.level === 'error'), checks: unique.slice(0, 8192) }
}

/**
 * The checks of an environment's mods for the game of a version (ModChecks): errors (the generation is
 * refused), warnings, notes, errors first, then by mod name and code. No mods: nothing to say.
 * `loader` is the collection's mod loader (wave U6C, D-231): `neoforge` gives FancyModLoader's checks
 * (neoforgeChecks.ts); absent or `fabric`, Fabric Loader's, as in U6B, a NeoForge record being
 * `wrong-loader`.
 */
export function checkMods(
  entries: readonly ModCheckEntry[],
  game: ModGame,
  loader: KeptModLoader = 'fabric',
): ModChecks {
  if (loader === 'neoforge') return checkNeoForgeMods(entries, game)
  return checkFabricMods(entries, game)
}

function checkFabricMods(entries: readonly ModCheckEntry[], game: ModGame): ModChecks {
  if (entries.length === 0) return { launchable: true, checks: [] }
  const out = builder()
  const sorted = [...entries].sort((a, b) => (a.ref.sha256 < b.ref.sha256 ? -1 : a.ref.sha256 > b.ref.sha256 ? 1 : 0))
  const records: FabricModRecord[] = []
  for (const { ref, record } of sorted) {
    // The record cannot name a jar it no longer has: the collection's name for it, and its SHA-256.
    if (record === null) out.add('mod-missing', { file: ref.name, subject: ref.sha256 })
    // D-231: a NeoForge mod among Fabric ones is refused, and not read further.
    else if (record.loader !== 'fabric') out.add('wrong-loader', wrongLoaderAbout(record, 'fabric'))
    else records.push(record)
  }
  const loader = game.loader
  if (loader === null || loader.kind !== 'fabric') {
    // D-219: only the Fabric families take Fabric mods (the Ornithe ones use other intermediary names).
    out.add('mods-not-supported', { found: loader === null ? null : `${loader.kind} ${loader.version}` })
    return finish(out.checks)
  }
  for (const record of records) if (record.approvedAt === null) out.add('not-approved', recordAbout(record))
  for (const record of records) if (record.fabric.environment === 'server') out.add('server-only', recordAbout(record))

  const env = buildEnvironment(records, { ...game, loader })
  const users = env.all.filter((value) => value.origin === 'user')

  // I-1, D-223: a mod replacing the renderer is refused wherever it is (top-level or nested).
  for (const value of users) {
    for (const name of value.names) {
      if ((RENDERER_REPLACING_MOD_IDS as readonly string[]).includes(name))
        out.add('renderer-replaced', { ...about(value), subject: name })
    }
  }

  // Ids that are taken: the built-ins ("Mods share ID with builtin mod"), the loader and the agent
  // (forced roots: UNIQUE_ID cannot hold), and one id given by two jars of the environment.
  const reserved = new Set([MINECRAFT_ID, JAVA_ID, LOADER_ID, ...(game.agentModId === null ? [] : [game.agentModId])])
  for (const value of users) {
    for (const name of value.names) if (reserved.has(name)) out.add('duplicate-mod', { ...about(value), subject: name })
  }
  for (const [name, list] of env.byName) {
    const roots = list.filter((value) => value.root && value.origin === 'user')
    if (roots.length > 1) for (const value of roots) out.add('duplicate-mod', { ...about(value), subject: name })
  }

  const loaded = select(env)
  let javaUnchecked = false

  // The mods that must load: the roots, and what they depend on, recursively. A nested jar a loaded
  // mod depends on, but that could not load, is pulled in so that its own failure is said.
  const required = new Set<string>()
  const queue = env.all.filter((value) => value.root && value.origin === 'user')
  const requireWithParents = (value: Candidate) => {
    let current: Candidate | undefined = value
    while (current !== undefined && !required.has(current.key)) {
      required.add(current.key)
      queue.push(current)
      current = current.parents
        .map((key) => env.byKey.get(key))
        .find((parent) => parent !== undefined && (loaded.has(parent.key) || parent.origin === 'user'))
    }
  }
  for (const value of [...queue]) required.add(value.key)

  while (queue.length > 0) {
    const value = queue.shift() as Candidate
    const fabric = value.fabric
    if (fabric === null) continue
    for (const [name, predicates] of entriesOf(fabric.depends)) {
      const expected = shown(predicates)
      const provider = providerOf(env, loaded, name)
      if (provider !== null && provider.origin === 'builtin' && provider.version === null) {
        // Minecraft at an id Cubefolio cannot read, or Java not known yet: the game checks it at launch.
        if (name === JAVA_ID) javaUnchecked = true
        else out.add('version-not-checked', { ...about(value), subject: name, expected, found: game.version })
        continue
      }
      if (provider !== null && matches(provider, predicates)) {
        if (provider.origin === 'user' && !required.has(provider.key)) requireWithParents(provider)
        continue
      }
      if (softened(env, name, predicates)) continue
      if (provider !== null) {
        out.add(dependsCode(name), { ...about(value), subject: name, expected, found: foundOf(provider, game) })
        continue
      }
      // Not loaded: a nested jar that could not load and matches is pulled in to say why.
      const candidates = env.byName.get(name) ?? []
      const fitting = candidates.find((other) => matches(other, predicates))
      if (fitting !== undefined) {
        if (!required.has(fitting.key)) requireWithParents(fitting)
        continue
      }
      if (candidates.length > 0) {
        out.add(dependsCode(name), {
          ...about(value),
          subject: name,
          expected,
          found: foundOf(candidates[0] as Candidate, game),
        })
        continue
      }
      out.add('missing-dependency', { ...about(value), subject: name, expected })
    }
    for (const [name, predicates] of entriesOf(fabric.breaks)) {
      const provider = providerOf(env, loaded, name)
      if (provider === null) continue
      if (provider.version === null && !matchesEveryVersion(predicates)) {
        // A range on a version Cubefolio does not know: the game checks it at launch, said as a note.
        if (name === JAVA_ID) javaUnchecked = true
        else {
          const found = name === MINECRAFT_ID ? game.version : foundOf(provider, game)
          out.add('version-not-checked', { ...about(value), subject: name, expected: shown(predicates), found })
        }
        continue
      }
      if (breaksMatch(provider, predicates))
        out.add('breaks', {
          ...about(value),
          subject: name,
          expected: shown(predicates),
          found: foundOf(provider, game),
        })
    }
  }

  // D-221: the JVM refuses a class of a later release; the record holds the highest of the jar and
  // of all its nested jars.
  for (const record of records) {
    if (record.fabric.environment === 'server' || record.classVersion === null) continue
    if (game.javaMajor === null) {
      javaUnchecked = true
      continue
    }
    if (record.classVersion.java > game.javaMajor) {
      out.add('class-version', {
        ...recordAbout(record),
        subject: JAVA_ID,
        expected: String(record.classVersion.java),
        found: String(game.javaMajor),
      })
    }
  }
  if (javaUnchecked) out.add('version-not-checked', { subject: JAVA_ID })

  // Soft dependencies, on every mod that loads (ModSolver.gatherWarnings; suggests are not read).
  const soft = (value: Candidate, kind: ModDependencyKind, code: ModCheckCode) => {
    const fabric = value.fabric as FabricModMetadata
    for (const [name, predicates] of entriesOf(fabric[kind])) {
      const provider = providerOf(env, loaded, name)
      if (provider !== null && (provider.version === null || matches(provider, predicates))) continue
      if (kind === 'recommends' && softened(env, name, predicates)) {
        out.add('missing-suggested', { ...about(value), subject: name, expected: shown(predicates) })
        continue
      }
      out.add(code, {
        ...about(value),
        subject: name,
        expected: shown(predicates),
        found: provider === null ? null : foundOf(provider, game),
      })
    }
  }
  const loadedUsers = users.filter((value) => loaded.has(value.key) || required.has(value.key))
  for (const value of loadedUsers) {
    const fabric = value.fabric as FabricModMetadata
    soft(value, 'recommends', 'missing-recommended')
    soft(value, 'suggests', 'missing-suggested')
    for (const [name, predicates] of entriesOf(fabric.conflicts)) {
      const provider = providerOf(env, loaded, name)
      if (provider === null || provider.version === null || !matches(provider, predicates)) continue
      out.add('conflicts', {
        ...about(value),
        subject: name,
        expected: shown(predicates),
        found: foundOf(provider, game),
      })
    }
    // A depends softened by a server-only mod: a suggestion (see softened).
    for (const [name, predicates] of entriesOf(fabric.depends)) {
      if (providerOf(env, loaded, name) === null && softened(env, name, predicates)) {
        out.add('missing-suggested', { ...about(value), subject: name, expected: shown(predicates) })
      }
    }
  }

  // D-224: the game reads mods' assets/ only through Fabric API's resource loader.
  const resourceLoader = (MOD_RESOURCE_LOADER_IDS as readonly string[]).some(
    (name) => providerOf(env, loaded, name) !== null,
  )
  if (!resourceLoader) {
    for (const record of records) {
      if (record.fabric.environment !== 'server' && record.assetNamespaces.length > 0)
        out.add('no-resource-loader', recordAbout(record))
    }
  }
  return finish(out.checks)
}

// ---------------------------------------------------------------------------------------------
// The sentences

const quoted = (text: string | null) => (text === null ? '' : `"${text}"`)

/**
 * One paragraph of plain English for a check (the command line, the diagnostics of D-227): what is
 * wrong, in which file, what is expected and found, what it does to the images, and what to do.
 * Cubefolio never downloads a mod (D-37): the remedy is always the user's own import. `loader` is the
 * collection's mod loader (wave U6C): `neoforge` names FancyModLoader and NeoForge's rules.
 */
export function describeModCheck(check: ModCheck, loader: KeptModLoader = 'fabric'): string {
  if (loader === 'neoforge') return describeNeoForgeModCheck(check)
  const name =
    check.mod === null ? 'The environment' : `The mod ${quoted(check.mod.name)} (${check.mod.id} ${check.mod.version})`
  const where = check.file === null ? '' : ` (file ${check.file})`
  const subject = check.subject ?? 'it'
  const expected = check.expected ?? '*'
  const found = check.found
  const subjectAt = (text: string | null) => (text === null ? subject : `${subject} ${text}`)
  switch (check.code) {
    case 'mods-not-supported':
      return `This version's capture agent does not run Fabric Loader${found === null ? '' : ` (it runs ${found})`}, so it cannot load Fabric mods. Nothing is rendered with these mods: remove them from the environment, or use a version from Minecraft 1.15 on.`
    case 'mod-missing':
      return `The mod ${quoted(check.file)} of this collection is no longer kept by Cubefolio${check.subject === null ? '' : ` (SHA-256 ${check.subject})`}. Nothing can be rendered without it: import the same jar again, or remove it from the environment.`
    case 'not-approved':
      return `${name}${where} has not been approved to run on this computer yet. A mod runs its own code with your rights, and the game is not launched before you accept it: confirm the environment again to see the warning and approve it.`
    case 'renderer-replaced':
      return `${name}${where} replaces the game's renderer (${subject}). Cubefolio only keeps images drawn by the game's own engine, so no generation can run with it: remove it from the environment.`
    case 'duplicate-mod':
      return `${name}${where} gives the mod id ${subject}, which ${
        ['minecraft', 'java', 'fabricloader'].includes(subject)
          ? 'is the game, Java or Fabric Loader itself'
          : 'another jar of the environment or the capture agent also gives'
      }. Fabric Loader would refuse to start or load only one of them, so the images could not say which: keep a single jar giving ${subject}.`
    case 'missing-dependency':
      return `${name}${where} needs ${subject} ${expected}, and no mod of the environment gives it. Fabric Loader refuses to start, so nothing is rendered: import ${subject} ${expected} yourself and add it to the environment.`
    case 'dependency-version':
      return `${name}${where} needs ${subject} ${expected}, but the environment has ${subjectAt(found)}. Fabric Loader refuses to start, so nothing is rendered: import ${subject} ${expected} yourself and use it instead.`
    case 'minecraft-version':
      return `${name}${where} needs Minecraft ${expected}, and this collection's version is ${found ?? 'another one'}. Fabric Loader refuses to start, so nothing is rendered: use a version of the mod made for this Minecraft version, or remove it.`
    case 'loader-version':
      return `${name}${where} needs Fabric Loader ${expected}, and this version's capture agent runs Fabric Loader ${found ?? 'of another version'}. Fabric Loader refuses to start, so nothing is rendered: use a version of the mod that accepts this loader, or remove it.`
    case 'java-version':
      return `${name}${where} needs Java ${expected}, and this version runs on Java ${found ?? 'of another release'}. Fabric Loader refuses to start, so nothing is rendered: use a version of the mod made for this Java release, or remove it.`
    case 'class-version':
      return `${name}${where} holds classes for Java ${expected}, and this version runs on Java ${found ?? 'of an older release'}. Java cannot load them, so the game stops at launch and nothing is rendered: use a version of the mod built for this Java release, or remove it.`
    case 'breaks':
      return `${name}${where} declares that it breaks ${subject} ${expected}, and the environment has ${subjectAt(found)}. Fabric Loader refuses to start, so nothing is rendered: remove one of them, or import another version of ${subject} yourself.`
    case 'server-only':
      return `${name}${where} is made for servers only, so the game does not load it, nor the jars it holds. Its elements are absent from the images: remove it from the environment if it is not needed.`
    case 'conflicts':
      return `${name}${where} declares a conflict with ${subjectAt(found)} (${expected}). Fabric Loader warns and loads both, so the images may differ from what each mod draws alone: remove one of them if the images look wrong.`
    case 'missing-recommended':
      return `${name}${where} recommends ${subject} ${expected}, and the environment has ${found === null ? 'no such mod' : subjectAt(found)}. The game starts without it, but the images may differ from what the mod draws with it: import ${subject} ${expected} yourself if you want it.`
    case 'no-resource-loader':
      return `${name}${where} holds textures or models, but no mod of the environment loads mod resources (Fabric API's resource loader). The game does not read them, so its elements are drawn without their models or textures: import Fabric API yourself and add it to the environment.`
    case 'version-not-checked':
      if (check.subject === JAVA_ID)
        return `The Java release of this version is not known yet (its version file is not installed), so the mods' Java requirements are not checked here. The game checks them at launch; nothing changes in the images.`
      if (check.subject === MINECRAFT_ID || check.subject === null)
        return `${name}${where} names Minecraft ${expected}, and Cubefolio cannot tell which version Fabric Loader sees for ${found ?? 'this version'}. The game checks it at launch; nothing changes in the images if it starts.`
      return found === null
        ? `${name}${where} names ${subject} ${expected}, the capture agent, whose version Cubefolio does not check here. The game checks it at launch; nothing changes in the images if it starts.`
        : `${name}${where} names ${subject} ${expected}, and Cubefolio cannot read its version ${found} exactly. The game checks it at launch; nothing changes in the images if it starts.`
    case 'missing-suggested':
      return `${name}${where} suggests ${subject} ${expected}, and the environment has ${found === null ? 'no such mod' : subjectAt(found)}. Nothing changes in the images; import ${subject} ${expected} yourself if you want it.`
    // Wave U6C (D-231): only wrong-loader occurs with Fabric mods; the other three are NeoForge's.
    case 'wrong-loader':
      return `${name}${where} is a ${subject === 'neoforge' ? 'NeoForge' : subject} mod, and this collection's mods are ${expected === 'neoforge' ? 'NeoForge' : 'Fabric'} mods. It cannot be loaded with them, so nothing is rendered: remove it from the environment.`
    case 'incompatible':
    case 'discouraged':
    case 'dependency-cycle':
      return describeNeoForgeModCheck(check)
  }
}
