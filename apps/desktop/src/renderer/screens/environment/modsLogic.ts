// The rules of the Mods section of the Environment screen (wave U6B, D-219 to D-227): the draft set of
// mods and what environment.set carries, why a list cannot be saved (the engine's refusals, said before
// sending), the checks in words (D-222), the jars dropped on the section and the refusals of an import
// (D-220), the support of the version, and the classes of the elements (D-226). Pure: the screen and the
// tests agree. Keys are in the `environment` namespace.
// Wave U6C: NeoForge mods too (D-228 to D-231): the loaders a version offers, the loader of a list (one
// per collection), the loader the collection launches, and the sentences of the NeoForge checks.
import {
  ELEMENT_ORIGINS,
  type ElementOrigin,
  type ElementOriginCounts,
  type EnvironmentLock,
  type EnvironmentView,
  GAME_SOURCE_ID,
  KEPT_MOD_LOADERS,
  type KeptModLoader,
  MAX_MOD_IMPORT_FILES,
  MAX_MODS,
  type ModCheck,
  type ModCheckLevel,
  modIdOf as recordIdOf,
  type ModImportRefusal,
  type ModRecord,
  type ModRef,
  type ModSupport,
  sortModRefs,
} from '@mas/contracts'
import { type StatusKind } from '../../components/StatusBadge.tsx'
import { type EnvLine } from './environmentLogic.ts'

const line = (key: string, values: Record<string, string | number> = {}): EnvLine => ({ key, values })

/**
 * A name read from a file a user imported (a mod's), isolated between FIRST STRONG ISOLATE and POP
 * DIRECTIONAL ISOLATE: a right-to-left override or embedding inside it (U+202E…) then stays inside it and
 * cannot reorder the sentence around it, the text equivalent of `<bdi>` (U6B review P3-6).
 */
export const isolated = (name: string): string => `\u2068${name}\u2069`

/** A mod of the list, as environment.get gives it: what the screen edits. */
export type EnvironmentMod = EnvironmentView['mods'][number]

// ---------------------------------------------------------------------------------------------
// The draft set (D-219: a set; Fabric Loader resolves the load order, so the screen sorts by mod id)

/**
 * The id a mod is sorted and named by: its fabric.mod.json id or its first `[[mods]]` modId (contracts'
 * modIdOf), else the name it was saved under.
 */
export const modIdOf = (mod: Pick<EnvironmentMod, 'ref' | 'record'>): string =>
  mod.record === null ? mod.ref.name : recordIdOf(mod.record)

const byModId = (a: EnvironmentMod, b: EnvironmentMod): number =>
  modIdOf(a).localeCompare(modIdOf(b)) || a.ref.sha256.localeCompare(b.ref.sha256)

/**
 * The namespaces of a mod just added, before any generation drew it: the folders of its `assets/`,
 * sorted. Its ids, what it provides and its nested mods are not namespaces of elements (U6B review R):
 * once drawn, environment.get adds the registry namespaces that hold its elements.
 */
export function modNamespaces(record: ModRecord): string[] {
  return [...new Set(record.assetNamespaces)].sort()
}

/** A mod kept, as a row of the draft: its elements are not known before a generation draws it. */
export function modOfRecord(record: ModRecord): EnvironmentMod {
  return {
    ref: { sha256: record.sha256, name: record.name },
    record,
    namespaces: modNamespaces(record),
    elements: null,
  }
}

/** The draft with the mods given added (a mod already there stays once), sorted by mod id. */
export function addMods(mods: readonly EnvironmentMod[], records: readonly ModRecord[]): EnvironmentMod[] {
  const present = new Set(mods.map((mod) => mod.ref.sha256))
  const added = records.filter((record) => {
    if (present.has(record.sha256)) return false
    present.add(record.sha256)
    return true
  })
  return [...mods, ...added.map(modOfRecord)].sort(byModId)
}

/** Removes a mod from the list; its jar stays kept (I-5: nothing is deleted). */
export function removeMod(mods: readonly EnvironmentMod[], sha256: string): EnvironmentMod[] {
  return mods.filter((mod) => mod.ref.sha256 !== sha256)
}

/** The refs as collection.json writes them: by SHA-256 (sortModRefs). */
export const modRefsOf = (mods: readonly EnvironmentMod[]): ModRef[] =>
  sortModRefs(mods.map((mod) => ({ sha256: mod.ref.sha256, name: mod.ref.name })))

/** The same mods, whatever their order: a set (D-219), and the settings fingerprint sorts them (D-224). */
export function sameModSet(
  a: readonly { readonly sha256: string }[],
  b: readonly { readonly sha256: string }[],
): boolean {
  const left = new Set(a.map((ref) => ref.sha256))
  return left.size === new Set(b.map((ref) => ref.sha256)).size && b.every((ref) => left.has(ref.sha256))
}

/** The mods kept that the draft does not hold: the view's, plus those removed from the saved list; newest first. */
export function availableModsOf(view: EnvironmentView, draft: readonly EnvironmentMod[]): ModRecord[] {
  const inDraft = new Set(draft.map((mod) => mod.ref.sha256))
  const removed = view.mods.flatMap((mod) => (mod.record === null || inDraft.has(mod.ref.sha256) ? [] : [mod.record]))
  return [...view.availableMods.filter((record) => !inDraft.has(record.sha256)), ...removed].sort((a, b) =>
    b.importedAt.localeCompare(a.importedAt),
  )
}

// ---------------------------------------------------------------------------------------------
// Loaders (wave U6C, D-228, D-231: one loader per collection)

/** The loader offers of a version: Fabric Loader and/or NeoForge, each with its family and version. */
export type LoaderOffer = ModSupport['loaders'][number]

/**
 * Whether the version takes mods at all: it offers a loader. `supported` alone describes the collection's
 * loader (Fabric for a collection without mods), so a version that offers only NeoForge still takes mods.
 */
export const takesMods = (view: Pick<EnvironmentView, 'modSupport'>): boolean =>
  view.modSupport.supported || view.modSupport.loaders.length > 0

/** The version's offer of a loader; undefined when it does not launch mods with it. */
export const offerOf = (support: ModSupport, loader: KeptModLoader): LoaderOffer | undefined =>
  support.loaders.find((offer) => offer.kind === loader)

/** The loaders of the kept mods of a list, each once, in KEPT_MOD_LOADERS order. */
export function loadersOf(mods: readonly Pick<EnvironmentMod, 'record'>[]): KeptModLoader[] {
  const found = new Set(mods.flatMap((mod) => (mod.record === null ? [] : [mod.record.loader])))
  return KEPT_MOD_LOADERS.filter((loader) => found.has(loader))
}

/**
 * The loader a list of mods runs on: the one its kept mods share; the collection's (`modSupport.modLoader`)
 * when the list holds none, or mods of both loaders (which cannot be saved).
 */
export function listLoader(view: Pick<EnvironmentView, 'modSupport'>, mods: readonly EnvironmentMod[]): KeptModLoader {
  const loaders = loadersOf(mods)
  return loaders.length === 1 && loaders[0] !== undefined ? loaders[0] : view.modSupport.modLoader
}

export type ModAddBlock = 'locked' | 'not-supported' | 'full'

/** Why no mod can be added now; null when one can. */
export function modAddBlock(
  view: EnvironmentView,
  draft: readonly EnvironmentMod[],
  lock: EnvironmentLock | null,
): ModAddBlock | null {
  if (lock !== null) return 'locked'
  if (!takesMods(view)) return 'not-supported'
  if (draft.length >= MAX_MODS) return 'full'
  return null
}

/**
 * What a kept mod's row says beside its Add button (wave U6C): its loader is not one the version launches
 * (it cannot be added), or it is of the other loader than the list's mods (it can be added, and the
 * checks then say `wrong-loader`: one loader per collection, D-231). Null when nothing is to say.
 */
export function keptModNote(
  view: Pick<EnvironmentView, 'modSupport' | 'minecraftVersion'>,
  draft: readonly EnvironmentMod[],
  record: ModRecord,
): EnvLine | null {
  const version = view.minecraftVersion
  if (takesMods(view) && offerOf(view.modSupport, record.loader) === undefined) {
    return line(`mods.kept.loaderNotOffered.${record.loader}`, { version })
  }
  const loaders = loadersOf(draft)
  if (loaders.length === 1 && loaders[0] !== record.loader) return line(`mods.kept.otherLoader.${record.loader}`)
  return null
}

/** Whether a kept mod can be added at all: its loader is one the version launches mods with. */
export const keptModAddable = (view: Pick<EnvironmentView, 'modSupport'>, record: ModRecord): boolean =>
  offerOf(view.modSupport, record.loader) !== undefined

/**
 * What an empty or blank Maven version range matches, as maven-artifact reads it (contracts
 * `NeoForgeDependencySchema`): `''` has no restriction and matches no version; a blank one
 * (FancyModLoader's default ` `) matches any. Null for any other range, shown as written.
 */
export function versionRangeLine(range: string): EnvLine | null {
  if (range === '') return line('mods.detail.noVersion')
  return range.trim() === '' ? line('mods.detail.anyVersion') : null
}

/** What an import did to the list: whether mods were added, and why the others were not. */
export interface ImportOutcome {
  /** Mods kept by the import joined the list. */
  readonly added: boolean
  /** The list could not change (frozen, staged, busy, being saved): nothing joined it. */
  readonly blocked: boolean
  /** Mods kept and not added, being of another loader than the list's (D-231). */
  readonly otherLoader: number
  /** Mods kept and not added, the version launching no mod of their loader (D-228). */
  readonly notOffered: number
}

/** The outcome of an import that found the list unable to change. */
export const BLOCKED_IMPORT: ImportOutcome = { added: false, blocked: true, otherLoader: 0, notOffered: 0 }

/**
 * The mods an import adds to the list (D-220, wave U6C): those of the list's loader (when the list is
 * empty, of the first mod kept whose loader the version launches); the others stay kept, counted apart
 * (another loader than the list's, or a loader the version does not launch), so that the result says
 * why they were not added.
 */
export function importedToAdd(
  view: EnvironmentView,
  draft: readonly EnvironmentMod[],
  records: readonly ModRecord[],
): { readonly add: ModRecord[]; readonly otherLoader: number; readonly notOffered: number } {
  const loaders = loadersOf(draft)
  const addable = records.filter((record) => keptModAddable(view, record))
  const target = loaders.length === 1 ? loaders[0] : loaders.length === 0 ? addable[0]?.loader : undefined
  const add = addable.filter((record) => record.loader === target)
  return { add, otherLoader: addable.length - add.length, notOffered: records.length - addable.length }
}

/**
 * The lines of an import's result about the list: added, or locked; then the mods not added and why.
 * A list that could change but took none of the mods says only why (review U6C: never "cannot change").
 */
export function importOutcomeLines(outcome: ImportOutcome): EnvLine[] {
  return [
    ...(outcome.added ? [line('mods.import.addedToList')] : []),
    ...(outcome.blocked ? [line('mods.import.notAdded')] : []),
    ...(outcome.otherLoader === 0 ? [] : [line('mods.import.otherLoader', { count: outcome.otherLoader })]),
    ...(outcome.notOffered === 0 ? [] : [line('mods.import.notOffered', { count: outcome.notOffered })]),
  ]
}

/** The mods of a list the user has never accepted to run on this computer (D-225). */
export const unapprovedMods = (mods: readonly EnvironmentMod[]): EnvironmentMod[] =>
  mods.filter((mod) => mod.record !== null && mod.record.approvedAt === null)

/**
 * The `mods` of environment.set: the draft when it changed; the saved list as it is when one of its
 * mods waits for its acceptance, so that the confirmation accepts it (D-225: environment.set accepts the
 * mods of the list it carries); absent otherwise, and the engine keeps the collection's mods.
 */
export function modsRequest(view: EnvironmentView, draft: readonly EnvironmentMod[] | null): ModRef[] | undefined {
  if (draft !== null) return modRefsOf(draft)
  if (!view.modSupport.supported) return undefined
  return unapprovedMods(view.mods).length > 0 ? modRefsOf(view.mods) : undefined
}

/**
 * Why the draft cannot be saved: the refusals of environment.set for mods (`mods-not-supported`,
 * `mod-missing`, D-222), said before sending. Every other check lets the list be saved: the generation
 * is refused until it is solved, and the screen says so.
 *
 * Wave U6C (D-231): mods of both loaders are not saved (collection.json names one loader, and the engine
 * refuses such a list with `wrong-loader`); the mods of a loader the version does not launch are refused
 * as `mods-not-supported`.
 */
export function modSaveProblems(view: EnvironmentView, draft: readonly EnvironmentMod[]): EnvLine[] {
  if (draft.length === 0) return []
  const version = view.minecraftVersion
  if (!takesMods(view)) return [line('mods.problem.notSupported', { version })]
  const problems: EnvLine[] = []
  const loaders = loadersOf(draft)
  if (loaders.length > 1) problems.push(line('mods.problem.severalLoaders'))
  else if (loaders[0] !== undefined && offerOf(view.modSupport, loaders[0]) === undefined) {
    problems.push(line(`mods.problem.loaderNotOffered.${loaders[0]}`, { version }))
  }
  if (draft.length > MAX_MODS) problems.push(line('mods.problem.tooMany', { max: MAX_MODS }))
  for (const mod of draft) if (mod.record === null) problems.push(line('mods.problem.missing', { name: mod.ref.name }))
  return problems
}

// ---------------------------------------------------------------------------------------------
// The checks (D-222)

export type CheckGroups = { readonly [L in ModCheckLevel]: readonly ModCheck[] }

/** Errors, warnings and notes, each in the engine's order. */
export function groupChecks(checks: readonly ModCheck[]): CheckGroups {
  return {
    error: checks.filter((check) => check.level === 'error'),
    warning: checks.filter((check) => check.level === 'warning'),
    info: checks.filter((check) => check.level === 'info'),
  }
}

/**
 * The errors that still refuse a generation once the list is saved: every error but `not-approved`,
 * which the confirmation of the save solves (D-225).
 */
export const refusingErrors = (checks: readonly ModCheck[]): ModCheck[] =>
  checks.filter((check) => check.level === 'error' && check.code !== 'not-approved')

export interface CheckText {
  readonly problem: EnvLine
  readonly solution: EnvLine
  readonly effect: EnvLine
  /** The jar, then the nested jar inside it; null for the environment as a whole. */
  readonly file: string | null
  /** What the mod asks, and what the environment has; null when not applicable or nothing. */
  readonly expected: string | null
  /**
   * Wave U6C: what `expected` means when core cannot write it plainly: `""`, an empty NeoForge range
   * (core's `shownRange`), matches no version. Null otherwise.
   */
  readonly expectedNote: EnvLine | null
  readonly found: string | null
  /**
   * Wave U6C: `expected` and `found` in words, shown instead of the raw values: for `wrong-loader`, the
   * collection's loader and the mod's own ("NeoForge mod", "Fabric mod"; the mod's is its subject when
   * `found` is absent). Null otherwise.
   */
  readonly expectedWords: EnvLine | null
  readonly foundWords: EnvLine | null
}

/** A loader kind a check names, as the words of its mods; null for anything else. */
const loaderModLine = (kind: string | null): EnvLine | null =>
  kind === 'fabric' || kind === 'neoforge' ? line(`mods.loaderMod.${kind}`) : null

/** How core writes an empty Maven range in a check's `expected` (neoforgeChecks `EMPTY_RANGE`). */
const EMPTY_RANGE = '""'

/**
 * Wave U6C: the variant of a check's sentences that names the loader, or null for the sentences every
 * loader shares. `mods-not-supported` and `duplicate-mod` name the list's loader; `loader-version` on
 * NeoForge is about NeoForge itself (subject `neoforge`) or the mod's language loader (`javafml`…, from
 * `loaderVersion`); `wrong-loader` names the mod's own loader (its subject), the collection's being the
 * other one.
 */
export function checkVariant(check: ModCheck, loader: KeptModLoader): string | null {
  switch (check.code) {
    case 'mods-not-supported':
      return loader
    case 'duplicate-mod':
      return loader === 'neoforge' ? 'neoforge' : null
    case 'loader-version':
      return loader === 'neoforge' ? (check.subject === 'neoforge' ? 'neoforge' : 'language') : null
    case 'wrong-loader':
      return check.subject === 'fabric' || check.subject === 'neoforge' ? check.subject : null
    default:
      return null
  }
}

/**
 * A check in words: the problem and the solution by code (never a download: the user imports the jar,
 * D-37), the effect on the images, and the facts the engine gives, shown apart from the sentences so that
 * a value the engine leaves out never leaves a hole in one. `loader`: the loader of the list checked
 * (wave U6C), which some sentences name (checkVariant).
 */
export function checkText(
  check: ModCheck,
  view: Pick<EnvironmentView, 'minecraftVersion'>,
  loader: KeptModLoader = 'fabric',
): CheckText {
  const values = {
    name: check.mod === null ? (check.subject ?? '') : isolated(check.mod.name),
    id: check.mod?.id ?? '',
    subject: check.subject ?? check.mod?.id ?? '',
    minecraft: view.minecraftVersion,
  }
  const variant = checkVariant(check, loader)
  const base = variant === null ? `mods.check.${check.code}` : `mods.check.${check.code}.${variant}`
  return {
    problem: line(`${base}.problem`, values),
    solution: line(`${base}.solution`, values),
    effect: line(`mods.effect.${check.effect}`),
    file: check.file,
    expected: check.expected,
    expectedNote: loader === 'neoforge' && check.expected === EMPTY_RANGE ? line('mods.checks.emptyRange') : null,
    found: check.found,
    expectedWords: check.code === 'wrong-loader' ? loaderModLine(check.expected) : null,
    foundWords: check.code === 'wrong-loader' ? loaderModLine(check.found ?? check.subject) : null,
  }
}

/** The badge of a check level. */
export const LEVEL_BADGE: { readonly [L in ModCheckLevel]: StatusKind } = {
  error: 'error',
  warning: 'warning',
  info: 'info',
}

// ---------------------------------------------------------------------------------------------
// What the version gives mods

export interface SupportLines {
  /** Why the version takes no mod; null when it takes some. */
  readonly reason: EnvLine | null
  /** Wave U6C: each loader the version launches mods with, its version and its agent family. */
  readonly loaders: readonly EnvLine[]
  /** Wave U6C: the loader of the list shown (one per collection), or that the first mod decides it. */
  readonly modLoader: EnvLine | null
  readonly java: EnvLine | null
}

/**
 * The loaders and the Java of a version that takes mods, and the loader of the list shown; or why it takes
 * no mod: its agent runs Ornithe (the families before 1.15), or it has no capture agent at all.
 */
export function modSupportLines(
  view: Pick<EnvironmentView, 'modSupport' | 'minecraftVersion' | 'mods'>,
  mods: readonly EnvironmentMod[] = view.mods,
): SupportLines {
  const { modSupport: support, minecraftVersion: version } = view
  if (!takesMods(view)) {
    const reason =
      support.loader?.kind === 'ornithe'
        ? line('mods.support.ornithe', { version, family: support.family ?? '' })
        : line('mods.support.noAgent', { version })
    return { reason, loaders: [], modLoader: null, java: null }
  }
  // A collection's loader whose offer the engine leaves out (older engine): its own `loader` line.
  const offers =
    support.loaders.length > 0 || support.loader === null || support.loader.kind === 'ornithe'
      ? support.loaders
      : [{ kind: support.modLoader, family: support.family ?? '', version: support.loader.version }]
  const loaders = loadersOf(mods)
  const loader = loaders[0]
  return {
    reason: null,
    loaders: offers.map((offer) =>
      line(`mods.support.offer.${offer.kind}`, { version: offer.version, family: offer.family }),
    ),
    modLoader:
      loaders.length > 1
        ? line('mods.support.modLoader.several')
        : loader === undefined
          ? line(
              offers.length > 1
                ? 'mods.support.modLoader.none'
                : `mods.support.modLoader.only.${offers[0]?.kind ?? 'fabric'}`,
            )
          : line(`mods.support.modLoader.${loader}`),
    java:
      support.java === null
        ? line('mods.support.javaUnknown', { version })
        : line('mods.support.java', { java: support.java, version }),
  }
}

/**
 * Wave U6C: what the collection launches, for the Game version part: the game alone (no mod), Fabric
 * Loader x with Fabric mods, NeoForge x with NeoForge mods (`profile.modLoader`, D-231), from the list
 * saved. A loader the version does not launch says so (the generation is refused, `mods-not-supported`).
 */
export function launchLine(view: Pick<EnvironmentView, 'modSupport' | 'minecraftVersion' | 'mods'>): EnvLine {
  if (view.mods.length === 0) return line('version.launch.game')
  const loader = view.modSupport.modLoader
  const offer = offerOf(view.modSupport, loader)
  const version =
    offer?.version ?? (view.modSupport.loader?.kind === loader ? view.modSupport.loader.version : undefined)
  return version === undefined
    ? line(`version.launch.notOffered.${loader}`, { version: view.minecraftVersion })
    : line(`version.launch.${loader}`, { version })
}

// ---------------------------------------------------------------------------------------------
// Import (D-220)

/** The last part of a path, `\` or `/`. */
export function fileName(path: string): string {
  return (
    path
      .split(/[\\/]/)
      .filter((part) => part !== '')
      .pop() ?? path
  )
}

export interface DroppedFile {
  readonly name: string
  /** From bridge.pathForFile: '' for a file that is not on disk. */
  readonly path: string
}

export interface DropSplit {
  /** The paths to import, each once, at most MAX_MOD_IMPORT_FILES. */
  readonly jars: readonly string[]
  /** Names of the files that are not .jar files: refused here, with a message. */
  readonly notJar: readonly string[]
  /** Names of the files that have no path on disk (dragged from a web page). */
  readonly noPath: readonly string[]
  /** Jars left out because one import takes MAX_MOD_IMPORT_FILES at most. */
  readonly beyond: number
}

/** The files dropped on the section: the .jar files with a path are imported; the others are named. */
export function splitDropped(files: readonly DroppedFile[]): DropSplit {
  const jars: string[] = []
  const notJar: string[] = []
  const noPath: string[] = []
  let beyond = 0
  for (const file of files) {
    if (!file.name.toLowerCase().endsWith('.jar')) notJar.push(file.name)
    else if (file.path === '') noPath.push(file.name)
    else if (jars.includes(file.path)) continue
    else if (jars.length >= MAX_MOD_IMPORT_FILES) beyond += 1
    else jars.push(file.path)
  }
  return { jars, notJar, noPath, beyond }
}

export interface RefusalText {
  readonly file: string
  readonly path: string
  readonly line: EnvLine
  /** The field or the entry the engine names; null when none. */
  readonly detail: string | null
}

/** A jar refused at import, in words: by its code, and for a NeoForge or Forge mod its loader and its id. */
export function refusalText(refusal: ModImportRefusal): RefusalText {
  const file = fileName(refusal.file)
  const values: Record<string, string> = { file }
  let key = `mods.refusal.${refusal.code}`
  if (refusal.code === 'loader-not-supported') {
    const loader = refusal.loader === 'neoforge' || refusal.loader === 'forge' ? refusal.loader : 'unknown'
    key = `${key}.${loader}${refusal.modId === null ? '-unnamed' : ''}`
    if (refusal.modId !== null) values['modId'] = refusal.modId
  }
  return { file, path: refusal.file, line: line(key, values), detail: refusal.detail }
}

// ---------------------------------------------------------------------------------------------
// Classes of the elements (D-226)

/** The badge of each class: drawn from files, drawn with the game's fallback, by code, by another source, failed. */
export const ORIGIN_BADGE: { readonly [O in ElementOrigin]: StatusKind } = {
  'in-files': 'ok',
  registered: 'warning',
  generated: 'info',
  environment: 'changed',
  'not-renderable': 'error',
}

/**
 * The namespaces the filter asks environment.elements about: the game's, then each one a mod of the list
 * names, once. The engine's `namespaces` may name ids that hold no element; `elementNamespaces` keeps
 * only those whose elements exist (U6B review R).
 */
export function namespaceCandidates(mods: readonly Pick<EnvironmentMod, 'namespaces'>[]): string[] {
  return [...new Set([GAME_SOURCE_ID, ...mods.flatMap((mod) => mod.namespaces)])]
}

/** The namespaces with at least one element (`totals` from environment.elements), the one chosen kept. */
export function elementNamespaces(totals: ReadonlyMap<string, number>, chosen: string | null): string[] {
  return [...totals].filter(([name, total]) => total > 0 || name === chosen).map(([name]) => name)
}

/** Every class in ELEMENT_ORIGINS order, with zero for a class the counts leave out. */
export function originRows(counts: ElementOriginCounts): { readonly origin: ElementOrigin; readonly count: number }[] {
  return ELEMENT_ORIGINS.map((origin) => ({ origin, count: counts[origin] ?? 0 }))
}
