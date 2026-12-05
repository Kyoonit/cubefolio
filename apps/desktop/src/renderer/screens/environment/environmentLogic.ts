// The rules of the Environment screen (wave U6A): the draft priority list and its moves, what the
// confirmation says before `environment.set` (I-6, D-216; wave U6B adds the mods, D-225), why a list
// cannot be saved (the engine's refusals, said before sending), and the words of a compatibility verdict
// (D-212). Pure: the screen and the tests agree. Keys are in the `environment` namespace. The rules of
// the mods themselves are in modsLogic.ts.
import {
  type AssetSource,
  type AssetSourcesView,
  type EnvironmentLock,
  type EnvironmentView,
  GAME_SOURCE_ID,
  MAX_RESOURCE_PACKS,
  type ModCheck,
  type ModRef,
  type PackCompatibility,
  type PackFormatRange,
  packFormatText,
  type PackMetadata,
  type PackOverlay,
  type ResourcePackRecord,
  type ResourcePackRef,
} from '@mas/contracts'
import { type TFunction } from 'i18next'
import { type StatusKind } from '../../components/StatusBadge.tsx'
import { formatNumber, formatPercent } from '../collections/format.ts'
import {
  type EnvironmentMod,
  isolated,
  loadersOf,
  modRefsOf,
  modsRequest,
  offerOf,
  refusingErrors,
  sameModSet,
  unapprovedMods,
} from './modsLogic.ts'

/** A key of the `environment` namespace and its values. */
export interface EnvLine {
  readonly key: string
  readonly values: Readonly<Record<string, string | number>>
}

const line = (key: string, values: Record<string, string | number> = {}): EnvLine => ({ key, values })

export function envText(t: TFunction, text: EnvLine): string {
  return t(`environment:${text.key}`, text.values)
}

/** A pack of the list, as environment.get gives it: what the screen edits. */
export type EnvironmentPack = EnvironmentView['packs'][number]
export type AvailablePack = EnvironmentView['available'][number]

export const refsOf = (packs: readonly EnvironmentPack[]): ResourcePackRef[] => packs.map((pack) => pack.ref)

// ---------------------------------------------------------------------------------------------
// The draft list (top first: the first wins, Minecraft's rule)

/** The list with the pack at `index` one place up (-1) or down (+1); the same list at either end. */
export function movePack<P>(packs: readonly P[], index: number, delta: -1 | 1): readonly P[] {
  const target = index + delta
  if (index < 0 || index >= packs.length || target < 0 || target >= packs.length) return packs
  const next = [...packs]
  const [moved] = next.splice(index, 1)
  if (moved !== undefined) next.splice(target, 0, moved)
  return next
}

export function removePack(packs: readonly EnvironmentPack[], sha256: string): EnvironmentPack[] {
  return packs.filter((pack) => pack.ref.sha256 !== sha256)
}

/** A kept pack added at the top, as Minecraft adds a pack chosen in its own screen; never accepted at once. */
export function addPack(packs: readonly EnvironmentPack[], available: AvailablePack): EnvironmentPack[] {
  const ref: ResourcePackRef = {
    sha256: available.record.sha256,
    name: available.record.name,
    allowIncompatible: false,
  }
  return [{ ref, record: available.record, compatibility: available.compatibility }, ...packs]
}

export interface AcceptOption {
  /** The version calls the pack partial: it is loaded only once accepted. */
  readonly required: boolean
  readonly hint: EnvLine
}

/**
 * The acceptance toggle of a pack of the list (D-216: a standing permission, off by default). Offered
 * on every pack the version can load, not only a partial one: accepted ahead, a compatible pack stays
 * loaded by a later version (an update of the collection) that calls it made for another version. null
 * for a pack no version of the list can load now (missing, incompatible): it can only be removed.
 */
export function acceptOption(pack: Pick<EnvironmentPack, 'record' | 'compatibility'>): AcceptOption | null {
  if (pack.record === null || pack.compatibility?.verdict === 'incompatible') return null
  return pack.compatibility?.verdict === 'partial'
    ? { required: true, hint: line('packs.acceptRequired') }
    : { required: false, hint: line('packs.acceptAhead') }
}

/** `allowIncompatible` of one pack: the user accepts it, or no longer does (D-212, D-216). */
export function acceptPack(packs: readonly EnvironmentPack[], sha256: string, allow: boolean): EnvironmentPack[] {
  return packs.map((pack) =>
    pack.ref.sha256 === sha256 ? { ...pack, ref: { ...pack.ref, allowIncompatible: allow } } : pack,
  )
}

/** Same packs, same order, same acceptance. */
export function sameRefs(a: readonly ResourcePackRef[], b: readonly ResourcePackRef[]): boolean {
  return (
    a.length === b.length &&
    a.every((ref, index) => ref.sha256 === b[index]?.sha256 && ref.allowIncompatible === b[index]?.allowIncompatible)
  )
}

/** The packs kept that the draft does not hold: the view's, plus those removed from the saved list; newest first. */
export function availableOf(view: EnvironmentView, draft: readonly EnvironmentPack[]): AvailablePack[] {
  const inDraft = new Set(draft.map((pack) => pack.ref.sha256))
  const removed = view.packs.flatMap((pack): AvailablePack[] =>
    pack.record === null || inDraft.has(pack.ref.sha256)
      ? []
      : [{ record: pack.record, compatibility: pack.compatibility }],
  )
  return [...view.available.filter((pack) => !inDraft.has(pack.record.sha256)), ...removed].sort((a, b) =>
    b.record.importedAt.localeCompare(a.record.importedAt),
  )
}

/** An incompatible pack is never loaded (D-212): it cannot be added. */
export const canAdd = (pack: AvailablePack): boolean => pack.compatibility?.verdict !== 'incompatible'

export type AddBlock = 'locked' | 'texture-packs' | 'one-pack' | 'full'

/** Why no pack can be added now; null when one can. */
export function addBlock(
  view: EnvironmentView,
  draft: readonly EnvironmentPack[],
  lock: EnvironmentLock | null,
): AddBlock | null {
  if (lock !== null) return 'locked'
  if (view.packLimit === 'texture-packs') return 'texture-packs'
  if (view.packLimit === 'one-pack' && draft.length >= 1) return 'one-pack'
  if (draft.length >= MAX_RESOURCE_PACKS) return 'full'
  return null
}

/** The engine's lock, else `busy` while an operation of this window works on the collection. */
export function effectiveLock(locked: EnvironmentLock | null, running: boolean): EnvironmentLock | null {
  return locked ?? (running ? 'busy' : null)
}

// ---------------------------------------------------------------------------------------------
// What changes

export interface PackChanges {
  /** Position from 1, in the new list. */
  readonly added: readonly { readonly ref: ResourcePackRef; readonly position: number }[]
  readonly removed: readonly ResourcePackRef[]
  /** Positions from 1. */
  readonly moved: readonly { readonly ref: ResourcePackRef; readonly from: number; readonly to: number }[]
  /** Loaded although made for another version: accepted now (added ones included). */
  readonly accepted: readonly ResourcePackRef[]
  readonly unaccepted: readonly ResourcePackRef[]
}

/**
 * Indexes (into `sequence`) of a longest strictly increasing subsequence; ties keep the later items, so
 * that the pack the user moved up is the one named as moved.
 */
function keptInOrder(sequence: readonly number[]): Set<number> {
  const length = sequence.map(() => 1)
  for (let i = 0; i < sequence.length; i += 1) {
    for (let j = 0; j < i; j += 1) {
      if ((sequence[j] ?? 0) < (sequence[i] ?? 0)) length[i] = Math.max(length[i] ?? 1, (length[j] ?? 1) + 1)
    }
  }
  const kept = new Set<number>()
  let best = Math.max(0, ...length)
  let ceiling = Number.POSITIVE_INFINITY
  for (let i = sequence.length - 1; i >= 0 && best > 0; i -= 1) {
    if (length[i] === best && (sequence[i] ?? 0) < ceiling) {
      kept.add(i)
      ceiling = sequence[i] ?? 0
      best -= 1
    }
  }
  return kept
}

/** What a new list changes against the saved one. A pack counts as moved only when its order against the packs kept in both changed. */
export function packChanges(saved: readonly ResourcePackRef[], draft: readonly ResourcePackRef[]): PackChanges {
  const savedIndex = new Map(saved.map((ref, index) => [ref.sha256, index]))
  const draftIndex = new Map(draft.map((ref, index) => [ref.sha256, index]))
  const common = draft.filter((ref) => savedIndex.has(ref.sha256))
  const kept = keptInOrder(common.map((ref) => savedIndex.get(ref.sha256) ?? 0))
  const byId = new Map(saved.map((ref) => [ref.sha256, ref]))
  return {
    added: draft.flatMap((ref, index) => (savedIndex.has(ref.sha256) ? [] : [{ ref, position: index + 1 }])),
    removed: saved.filter((ref) => !draftIndex.has(ref.sha256)),
    moved: common.flatMap((ref, index) =>
      kept.has(index)
        ? []
        : [{ ref, from: (savedIndex.get(ref.sha256) ?? 0) + 1, to: (draftIndex.get(ref.sha256) ?? 0) + 1 }],
    ),
    accepted: draft.filter((ref) => ref.allowIncompatible && byId.get(ref.sha256)?.allowIncompatible !== true),
    unaccepted: draft.filter((ref) => !ref.allowIncompatible && byId.get(ref.sha256)?.allowIncompatible === true),
  }
}

export interface Confirmation {
  readonly title: EnvLine
  readonly description: EnvLine
  readonly affects: readonly EnvLine[]
  readonly untouched: readonly EnvLine[]
  /**
   * Wave U6B (D-225): the warning before the first launch of a mod, when the list saved holds mods never
   * accepted (its title names them, then three sentences); null otherwise.
   */
  readonly warning: readonly EnvLine[] | null
}

/** Wave U6B: the mods of the confirmation: the draft (null: unchanged) and the checks of what is saved. */
export interface ModsToConfirm {
  readonly draft: readonly EnvironmentMod[] | null
  /** The checks of the list saved (the draft's, else the view's); null while they are read. */
  readonly checks: readonly ModCheck[] | null
}

/**
 * The same packs in the same order: at most acceptances differ. The settings fingerprint covers the
 * packs' SHA-256 in order, not their acceptance (D-216), so such a change renders nothing again.
 */
export function samePacks(a: readonly ResourcePackRef[], b: readonly ResourcePackRef[]): boolean {
  return a.length === b.length && a.every((ref, index) => ref.sha256 === b[index]?.sha256)
}

/**
 * What the confirmation before `environment.set` says (I-6, D-216): each change, the file written,
 * that no image is touched now, and what the next generation or update renders again: every element
 * when the packs or their order change, nothing for an acceptance alone. An acceptance of a pack the
 * version calls compatible is said as one for later versions (an update) that call it partial.
 *
 * Wave U6B: when the save carries mods (modsRequest), the mods added and removed, each mod accepted to
 * run on this computer with the warning before its first launch (D-225), the errors the checks still
 * find (the list may be saved, the generation is refused until they are solved, D-222), and every
 * element rendered again when the set of mods changes (the settings fingerprint covers it, D-224).
 */
export function confirmationOf(
  view: EnvironmentView,
  draft: readonly EnvironmentPack[],
  mods: ModsToConfirm | null = null,
): Confirmation {
  const saved = refsOf(view.packs)
  const changes = packChanges(saved, refsOf(draft))
  const partial = new Set(
    draft.filter((pack) => pack.compatibility?.verdict === 'partial').map((pack) => pack.ref.sha256),
  )
  const version = view.minecraftVersion
  const sentMods = mods === null ? undefined : modsRequest(view, mods.draft)
  const modLines = sentMods === undefined || mods === null ? null : modConfirmation(view, sentMods, mods)
  const sameMods = sentMods === undefined || sameModSet(modRefsOf(view.mods), sentMods)
  return {
    title: line(modLines === null ? 'confirm.title' : 'confirm.titleEnvironment', { name: view.name }),
    description: line(modLines === null ? 'confirm.description' : 'confirm.descriptionEnvironment', {
      name: view.name,
      version,
    }),
    affects: [
      ...changes.added.map(({ ref, position }) => line('confirm.added', { name: ref.name, position })),
      ...changes.removed.map((ref) => line('confirm.removed', { name: ref.name })),
      ...changes.moved.map(({ ref, from, to }) => line('confirm.moved', { name: ref.name, from, to })),
      ...changes.accepted.map((ref) =>
        partial.has(ref.sha256)
          ? line('confirm.accepted', { name: ref.name })
          : line('confirm.acceptedAhead', { name: ref.name, version }),
      ),
      ...changes.unaccepted.map((ref) =>
        partial.has(ref.sha256)
          ? line('confirm.unaccepted', { name: ref.name })
          : line('confirm.unacceptedAhead', { name: ref.name, version }),
      ),
      ...(modLines?.affects ?? []),
      line('confirm.file'),
      view.revision === 0
        ? line(modLines === null ? 'confirm.rerenderFirst' : 'confirm.rerenderFirstEnvironment')
        : samePacks(saved, refsOf(draft)) && sameMods
          ? line('confirm.noRerender')
          : line('confirm.rerender'),
    ],
    untouched: [
      line('confirm.untouched.images'),
      line('confirm.untouched.packs'),
      ...(modLines === null ? [] : [line('confirm.untouched.mods')]),
      line('confirm.untouched.minecraft'),
    ],
    warning: modLines?.warning ?? null,
  }
}

/** The lines of the mods saved: added, removed, accepted (with the warning, D-225), errors left (D-222). */
function modConfirmation(
  view: EnvironmentView,
  sent: readonly ModRef[],
  mods: ModsToConfirm,
): { readonly affects: EnvLine[]; readonly warning: EnvLine[] | null } {
  const before = new Set(view.mods.map((mod) => mod.ref.sha256))
  const after = new Set(sent.map((ref) => ref.sha256))
  const list = mods.draft ?? view.mods
  const accepted = unapprovedMods(list)
  const errors = refusingErrors(mods.checks ?? [])
  const names = accepted.map((mod) => mod.ref.name)
  // Wave U6C (D-231): the loader the game starts with, when the save gives the collection its first mods
  // or mods of another loader (collection.json then names `modLoader` neoforge, or no longer names it).
  const loaders = loadersOf(list)
  const loader = loaders.length === 1 ? loaders[0] : undefined
  const offer = loader === undefined ? undefined : offerOf(view.modSupport, loader)
  const loaderChanged =
    sent.length > 0 && offer !== undefined && (view.mods.length === 0 || offer.kind !== view.modSupport.modLoader)
  return {
    affects: [
      ...(loaderChanged && offer !== undefined
        ? [line(`confirm.modLoader.${offer.kind}`, { version: offer.version })]
        : []),
      ...list
        .filter((mod) => !before.has(mod.ref.sha256))
        .map((mod) => line('confirm.modAdded', { name: isolated(mod.ref.name) })),
      ...view.mods
        .filter((mod) => !after.has(mod.ref.sha256))
        .map((mod) => line('confirm.modRemoved', { name: isolated(mod.ref.name) })),
      ...names.map((name) => line('confirm.modApproved', { name: isolated(name) })),
      ...(errors.length === 0 ? [] : [line('confirm.modErrors', { count: errors.length })]),
    ],
    warning: firstLaunchWarning(names),
  }
}

/**
 * D-225: the warning before the first launch of mods never accepted: their names, that a mod runs its
 * own code with this Windows account's rights, that the separate game folder is no sandbox, and to add
 * only mods from trusted sources. Null without such a mod.
 */
export function firstLaunchWarning(names: readonly string[]): EnvLine[] | null {
  if (names.length === 0) return null
  return [
    line('confirm.warning.title', { names: names.map(isolated).join(', '), count: names.length }),
    line('confirm.warning.code'),
    line('confirm.warning.sandbox'),
    line('confirm.warning.trust'),
  ]
}

/**
 * The banner once `saved` replaced the list of `before`: what the next generation or update renders.
 * Wave U6B: `savedMods`, the mods environment.set carried (absent: unchanged); a new set of mods renders
 * every element again, an acceptance alone nothing.
 */
export function savedLine(
  before: EnvironmentView,
  saved: readonly ResourcePackRef[],
  savedMods?: readonly ModRef[],
): EnvLine {
  const sameMods = savedMods === undefined || sameModSet(modRefsOf(before.mods), savedMods)
  if (before.revision > 0 && samePacks(refsOf(before.packs), saved) && sameMods) return line('save.savedAcceptance')
  return line(savedMods === undefined || savedMods.length === 0 ? 'save.savedBody' : 'save.savedBodyMods')
}

/**
 * Why the draft cannot be saved: the refusals of environment.set (ENVIRONMENT_PROBLEMS of the core),
 * said before sending. Empty when it can be.
 */
export function saveProblems(view: EnvironmentView, draft: readonly EnvironmentPack[]): EnvLine[] {
  if (draft.length === 0) return []
  if (view.packLimit === 'texture-packs') return [line('problem.texturePacks', { version: view.minecraftVersion })]
  const problems: EnvLine[] = []
  if (view.packLimit === 'one-pack' && draft.length > 1) {
    problems.push(line('problem.onePack', { version: view.minecraftVersion }))
  }
  if (draft.length > MAX_RESOURCE_PACKS) problems.push(line('problem.tooMany', { max: MAX_RESOURCE_PACKS }))
  if (view.versionFormat === null)
    problems.push(line('problem.versionFormatUnknown', { version: view.minecraftVersion }))
  for (const pack of draft) {
    const name = pack.ref.name
    if (pack.record === null) problems.push(line('problem.missing', { name }))
    else if (pack.compatibility?.verdict === 'incompatible') problems.push(line('problem.incompatible', { name }))
    else if (pack.compatibility?.verdict === 'partial' && !pack.ref.allowIncompatible) {
      problems.push(line('problem.notAccepted', { name }))
    }
  }
  return problems
}

// ---------------------------------------------------------------------------------------------
// Words of a verdict (D-212)

export interface VerdictView {
  readonly badge: StatusKind
  readonly label: EnvLine
  readonly reason: EnvLine
}

const BADGE: { readonly [V in PackCompatibility['verdict']]: StatusKind } = {
  compatible: 'ok',
  partial: 'warning',
  incompatible: 'error',
}

/** The badge of a pack and its reason, the formats written as the game writes them (`22`, `69.0`). */
export function verdictView(
  compatibility: PackCompatibility | null,
  record: ResourcePackRecord | null,
  version: string,
): VerdictView {
  if (record === null) return { badge: 'error', label: line('verdict.missing'), reason: line('reason.missing') }
  if (compatibility === null) {
    return { badge: 'info', label: line('verdict.unchecked'), reason: line('reason.unchecked', { version }) }
  }
  const format = compatibility.versionFormat === null ? '' : packFormatText(compatibility.versionFormat)
  const range = compatibility.packFormats
  const shape = range === null ? 'none' : packFormatText(range.min) === packFormatText(range.max) ? 'one' : 'range'
  return {
    badge: BADGE[compatibility.verdict],
    label: line(`verdict.${compatibility.verdict}`),
    reason: line(`reason.${compatibility.reason}.${shape}`, {
      version,
      format,
      ...(range === null ? {} : { min: packFormatText(range.min), max: packFormatText(range.max) }),
    }),
  }
}

/** The pack format of the version, or why it is not known. */
export function versionFormatLine(view: EnvironmentView): EnvLine {
  if (view.packLimit === 'texture-packs') return line('version.format.texturePacks', { version: view.minecraftVersion })
  if (view.versionFormat === null) return line('version.format.unknown', { version: view.minecraftVersion })
  return line('version.format.known', { format: packFormatText(view.versionFormat) })
}

/** What the version allows (D-213, D-214). */
export function limitLine(view: EnvironmentView): EnvLine {
  if (view.packLimit === 'texture-packs') return line('limit.texturePacks', { version: view.minecraftVersion })
  if (view.packLimit === 'one-pack') return line('limit.onePack', { version: view.minecraftVersion })
  return line('limit.many', { max: MAX_RESOURCE_PACKS })
}

/** What pack.mcmeta declares, field by field, in the game's own names (D-212). */
export function declaredLines(metadata: PackMetadata): EnvLine[] {
  const lines: EnvLine[] = []
  if (metadata.packFormat !== null) lines.push(line('details.declared.packFormat', { format: metadata.packFormat }))
  if (metadata.supportedFormats !== null) {
    lines.push(line('details.declared.supported', rangeValues(metadata.supportedFormats)))
  }
  if (metadata.formatRange !== null) lines.push(line('details.declared.range', rangeValues(metadata.formatRange)))
  return lines.length === 0 ? [line('details.declared.none')] : lines
}

const rangeValues = (range: PackFormatRange): Record<string, string> => ({
  min: packFormatText(range.min),
  max: packFormatText(range.max),
})

/** An overlay folder and the formats it applies to (1.20.2 on). */
export function overlayLine(overlay: PackOverlay): EnvLine {
  const range = overlay.formatRange ?? overlay.formats
  if (range === null) return line('details.overlayAlways', { directory: overlay.directory })
  return line('details.overlay', { directory: overlay.directory, ...rangeValues(range) })
}

// ---------------------------------------------------------------------------------------------
// Sources and conflicts (D-218)

/** The name of a source of the last generation; its id when the list does not hold it. */
export function sourceName(sources: readonly AssetSource[] | null, id: string): string {
  return sources?.find((source) => source.id === id)?.name ?? id
}

/** The packs among the sources (the game left out), top first. */
export const packSources = (sources: readonly AssetSource[] | null): AssetSource[] =>
  (sources ?? []).filter((source) => source.id !== GAME_SOURCE_ID && source.kind !== 'game')

export interface AssetFacts {
  /** The source under every other: the game. */
  readonly base: string | null
  /** The packs that hold one of the files of the image, top first. */
  readonly overriding: readonly string[]
  /** null: the resource graph names no file for the image (no known winner). */
  readonly winner: string | null
}

export function assetFacts(view: AssetSourcesView): AssetFacts {
  const holders = new Set(view.files.flatMap((file) => file.providers))
  const game = view.sources.find((source) => source.kind === 'game' || source.id === GAME_SOURCE_ID)
  return {
    base: game?.name ?? null,
    overriding: packSources(view.sources)
      .filter((source) => holders.has(source.id))
      .map((source) => source.name),
    winner: view.winner === null ? null : sourceName(view.sources, view.winner),
  }
}

/** How far the image is from the same element drawn by the game alone. */
export function differenceLine(vanilla: NonNullable<AssetSourcesView['vanilla']>, language: string): EnvLine {
  const { differentPixels, pixels } = vanilla
  if (differentPixels === null || pixels === null || pixels === 0) return line('vanilla.notCompared')
  if (differentPixels === 0) return line('vanilla.same', { pixels: formatNumber(language, pixels) })
  return line('vanilla.different', {
    count: differentPixels,
    pixels: formatNumber(language, pixels),
    percent: formatPercent(language, differentPixels / pixels),
  })
}
