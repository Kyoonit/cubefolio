// The rules of the Mods section of the Environment screen (wave U6B, D-219 to D-227): the draft set of
// mods and what environment.set carries, why a list cannot be saved (the engine's refusals, said before
// sending), the checks in words (D-222), the jars dropped on the section and the refusals of an import
// (D-220), the support of the version, and the classes of the elements (D-226). Pure: the screen and the
// tests agree. Keys are in the `environment` namespace.
import {
  ELEMENT_ORIGINS,
  type ElementOrigin,
  type ElementOriginCounts,
  type EnvironmentLock,
  type EnvironmentView,
  GAME_SOURCE_ID,
  MAX_MOD_IMPORT_FILES,
  MAX_MODS,
  type ModCheck,
  type ModCheckLevel,
  type ModImportRefusal,
  type ModRecord,
  type ModRef,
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

/** The id a mod is sorted and named by: its fabric.mod.json id, else the name it was saved under. */
export const modIdOf = (mod: Pick<EnvironmentMod, 'ref' | 'record'>): string => mod.record?.fabric.id ?? mod.ref.name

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

export type ModAddBlock = 'locked' | 'not-supported' | 'full'

/** Why no mod can be added now; null when one can. */
export function modAddBlock(
  view: EnvironmentView,
  draft: readonly EnvironmentMod[],
  lock: EnvironmentLock | null,
): ModAddBlock | null {
  if (lock !== null) return 'locked'
  if (!view.modSupport.supported) return 'not-supported'
  if (draft.length >= MAX_MODS) return 'full'
  return null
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
 */
export function modSaveProblems(view: EnvironmentView, draft: readonly EnvironmentMod[]): EnvLine[] {
  if (draft.length === 0) return []
  if (!view.modSupport.supported) return [line('mods.problem.notSupported', { version: view.minecraftVersion })]
  const problems: EnvLine[] = []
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
  readonly found: string | null
}

/**
 * A check in words: the problem and the solution by code (never a download: the user imports the jar,
 * D-37), the effect on the images, and the facts the engine gives, shown apart from the sentences so that
 * a value the engine leaves out never leaves a hole in one.
 */
export function checkText(check: ModCheck, view: Pick<EnvironmentView, 'minecraftVersion'>): CheckText {
  const values = {
    name: check.mod === null ? (check.subject ?? '') : isolated(check.mod.name),
    id: check.mod?.id ?? '',
    subject: check.subject ?? check.mod?.id ?? '',
    minecraft: view.minecraftVersion,
  }
  return {
    problem: line(`mods.check.${check.code}.problem`, values),
    solution: line(`mods.check.${check.code}.solution`, values),
    effect: line(`mods.effect.${check.effect}`),
    file: check.file,
    expected: check.expected,
    found: check.found,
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
  readonly loader: EnvLine | null
  readonly java: EnvLine | null
}

/**
 * The loader and the Java of a version on Fabric Loader, or why it takes no mod: its agent runs Ornithe
 * (the families before 1.15), or it has no capture agent at all.
 */
export function modSupportLines(view: EnvironmentView): SupportLines {
  const { modSupport: support, minecraftVersion: version } = view
  if (!support.supported) {
    const reason =
      support.loader?.kind === 'ornithe'
        ? line('mods.support.ornithe', { version, family: support.family ?? '' })
        : line('mods.support.noAgent', { version })
    return { reason, loader: null, java: null }
  }
  return {
    reason: null,
    loader:
      support.loader === null
        ? line('mods.support.loaderUnknown')
        : line('mods.support.loader', { version: support.loader.version }),
    java:
      support.java === null
        ? line('mods.support.javaUnknown', { version })
        : line('mods.support.java', { java: support.java, version }),
  }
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
