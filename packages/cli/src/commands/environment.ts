// `mas environment show|set|checks|overrides|asset|elements|diagnostics` (wave U6A, D-210, D-216,
// D-218; wave U6B, D-219 to D-227; wave U6C, D-228 to D-234): the resource packs and the Fabric or
// NeoForge mods a collection renders with, over the engine's workflows (workflows/environment.ts). `set`
// changes the collection only with --yes (I-6) and says first what would change: when the packs, their
// order or the mods change, the next generation or update renders every element again; an acceptance
// alone (a standing permission, D-216) renders nothing again. Before a mod's first launch it prints the
// warning of D-225, and --yes approves the mods of the new list. A refusal (frozen, staged, a pack
// missing, refused by the version or not accepted, mods on a version without an agent of their loader,
// mods of two loaders, a mod not kept) is printed with its code and what to do; nothing is written then.
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import {
  AssetSourceIdSchema,
  AssetSourcesViewSchema,
  CollectionIdSchema,
  collectionModLoader,
  ELEMENT_ORIGINS,
  EnvironmentDiagnosticsSchema,
  EnvironmentElementsSchema,
  EnvironmentOverridesSchema,
  EnvironmentViewSchema,
  GAME_SOURCE_ID,
  GameNamespaceSchema,
  isAssetKey,
  MAX_RESOURCE_PACKS,
  ModChecksSchema,
  modIdOf,
  modVersionOf,
  packFormatText,
  sortModRefs,
  type AssetSource,
  type AssetSourcesView,
  type CollectionManifest,
  type ElementOrigin,
  type ElementOriginCounts,
  type EnvironmentElements,
  type EnvironmentOverrides,
  type EnvironmentView,
  type KeptModLoader,
  type ModChecks,
  type ModRecord,
  type ModRef,
  type ResourcePackRef,
} from '@mas/contracts'
import {
  collectionFolder,
  dataFolders,
  describeModCheck,
  environmentAsset,
  environmentDiagnostics,
  environmentElements,
  EnvironmentError,
  environmentHistoryParams,
  environmentModChecks,
  environmentModSupport,
  environmentOverrides,
  environmentView,
  fabricLogTail,
  modLoaderOfRecords,
  neoforgeLogTail,
  openLibrary,
  readCollectionManifest,
  readLogTail,
  resolveEnvironment,
  safeJoin,
  setEnvironment,
  showInvisible,
  type EnvironmentAccess,
  type ModStore,
  type PackStore,
} from '@mas/core'
import {
  compatibilityText,
  environmentInstance,
  explainEnvironmentError,
  installedClientJar,
  loaderName,
  modChecksSummary,
  modChecksText,
  modLoadersText,
  modStoreOf,
  modSupportText,
  orderingLoaderName,
  packStoreOf,
  shortSha,
  versionModGames,
} from './environmentShared.ts'
import { clock, LIBRARY_OPTION, libraryFolder, numberOption, openLibraryFolder } from './libraryShared.ts'
import {
  cliLogger,
  describeError,
  EXIT_FAILURE,
  EXIT_OK,
  fields,
  formatBytes,
  locations,
  openServices,
  parseCommand,
  printJson,
  table,
  UsageError,
  type CommandContext,
} from './shared.ts'

export const ENVIRONMENT_USAGE = `Usage: mas environment <show|set|checks|overrides|asset|elements|diagnostics> --collection <id> [options]

  mas environment show --collection <id> [--library <folder>] [--json]
      The environment of a collection: the pack format of its version, its resource packs top first
      (the first wins) with their compatibility, the packs kept that it does not use, whether it can
      change now, the instance its game runs in, what the integrated images were drawn with, and per
      source the elements it wins and the files it holds. With mods (Fabric or NeoForge): whether the
      version takes them and the loaders it offers, the collection's mods with their elements by class,
      the mods kept, and their checks.
  mas environment set --collection <id> [--packs <sha256>[:accept],...] [--mod <mod> ... | --no-mods]
                      [--yes] [--library <folder>] [--json]
      Sets the resource packs of the collection, top first, and its mods. A pack is named by its
      SHA-256 or its first digits (8 at least; "pack-<12 hex>" too, as mas packs list shows). ":accept"
      loads a pack that a version's game says was made for another version (partial): required for such
      a pack, and allowed on any pack, for a later version (an update) that would call it partial.
      "--packs none" leaves the game alone; without --packs the packs stay as they are.
      --mod (repeated) gives the whole set of mods: a mod kept, by its SHA-256 or its first digits (8 at
      least; "mod-<12 hex>" too), or its jar file once imported (mas mods import). --no-mods removes
      them all; without either the mods stay as they are. All Fabric mods or all NeoForge mods (both
      together are refused, wrong-loader); their loader orders them: their order means nothing.
      Without --yes, says what would change, the checks of the mods and, for a mod never launched, the
      warning that it runs its own code on this computer; changes nothing and exits with 1. With --yes
      the warning is printed again and the mods of the new list are approved to run. Refused on a frozen
      collection, while images wait in its staging area, for a pack not kept, one the version cannot
      use, a partial one not accepted, beyond the version's limit (one pack in 1.6.x, none before 1.6.1,
      ${MAX_RESOURCE_PACKS} at most), for mods on a version without a capture agent of their loader, and for a
      mod not kept. Other problems of the mods (a dependency still to import...) are saved and shown: a
      generation refuses them until they are solved. When the packs, their order or the mods change, the
      next generation or update renders every element again, then compares each image; an acceptance
      alone renders nothing again.
  mas environment checks --collection <id> [--mod <mod> ... | --no-mods] [--library <folder>] [--json]
      The checks a generation runs before launching the game with the collection's mods (or the mods
      given), as Fabric Loader or NeoForge (FancyModLoader) checks them: each with its level, the file,
      what is expected and found, what it does to the images and what to do. Changes nothing. Exits with 1 when a check is an error
      (a generation would be refused).
  mas environment overrides --collection <id> [--source <source id>] [--offset 0] [--limit 50]
                            [--library <folder>] [--json]
      The integrated elements whose image depends on a file a pack holds (or the source given:
      pack-<12 hex>, mod-<12 hex>, minecraft), sorted by key, one page (limit 1 to 500).
  mas environment asset --collection <id> --key <key> [--library <folder>] [--json]
      The sources of one element: each file its image depends on and the sources holding it (top
      first), the winner, and the same element drawn by the game alone in another collection of the
      same version, compared pixel by pixel.
  mas environment elements --collection <id> [--namespace <namespace>] [--origin <origin>] [--offset 0]
                           [--limit 50] [--library <folder>] [--json]
      The elements of the last integrated generation, sorted by key, with what each comes from:
      ${ELEMENT_ORIGINS.join(', ')}; per origin the count of the namespace kept (minecraft, a mod's
      id...), then one page (limit 1 to 500).
  mas environment diagnostics --collection <id> [--library <folder>] [--json]
      A plain-text report of the environment for a bug report or a forum: versions, family, loader,
      Java, packs, mods with their file, SHA-256 and dependencies, the checks, the instance and the end
      of the game's log (its loader's lines and the errors). Your home folder is written ~, the data
      folder <data>.

  The packs kept: mas packs list; a new one: mas packs import <zip or folder>.
  The mods kept: mas mods list; new ones: mas mods import <jar>...
  Exit codes: 0 done, 1 refused or failed (or not confirmed), 2 usage.
`

const SHOW_OPTIONS = { ...LIBRARY_OPTION, collection: { type: 'string' } } as const
const MOD_OPTIONS = { mod: { type: 'string', multiple: true }, 'no-mods': { type: 'boolean', default: false } } as const
const SET_OPTIONS = {
  ...SHOW_OPTIONS,
  ...MOD_OPTIONS,
  packs: { type: 'string' },
  yes: { type: 'boolean', default: false },
} as const
const CHECKS_OPTIONS = { ...SHOW_OPTIONS, ...MOD_OPTIONS } as const
const OVERRIDES_OPTIONS = {
  ...SHOW_OPTIONS,
  source: { type: 'string' },
  offset: { type: 'string' },
  limit: { type: 'string' },
} as const
const ASSET_OPTIONS = { ...SHOW_OPTIONS, key: { type: 'string' } } as const
const ELEMENTS_OPTIONS = {
  ...SHOW_OPTIONS,
  namespace: { type: 'string' },
  origin: { type: 'string' },
  offset: { type: 'string' },
  limit: { type: 'string' },
} as const

const DEFAULT_PAGE = 50
const MAX_PAGE = 500
/** Digits of a SHA-256 enough to name a pack in --packs or a mod in --mod. */
const MIN_SHA_DIGITS = 8
/** Lines of the game log's tail the diagnostics carry (fabricLogTail; the engine gives the same). */
const DIAGNOSTICS_LOG_LINES = 200

// ---------------------------------------------------------------------------------------------
// Shared pieces

function collectionOption(value: string | undefined): string {
  if (value === undefined) throw new UsageError('missing --collection <id>', ENVIRONMENT_USAGE)
  if (!CollectionIdSchema.safeParse(value).success) {
    throw new UsageError(
      `--collection: "${value}" is not a collection id (lower-case letters, digits, ".", "_" and "-")`,
      ENVIRONMENT_USAGE,
    )
  }
  return value
}

interface Target {
  readonly root: string
  readonly manifest: CollectionManifest
  readonly store: PackStore
  readonly modStore: ModStore
  readonly access: EnvironmentAccess
}

/** The game folder of an instance (instanceManager: `<instance>/game`), its logs in `logs/`. */
function instanceLogsFolder(dataDir: string, instanceId: string): string {
  return safeJoin(dataFolders(dataDir).instances, instanceId, 'game', 'logs')
}

async function isDirectory(dir: string): Promise<boolean> {
  return (await stat(dir).catch(() => null))?.isDirectory() === true
}

/**
 * The library (its interrupted transactions recovered first), the collection, and what only the
 * command line knows of its environment: the pack and mod stores, the client jar when the version is
 * installed, what the version's game gives mods (the agent listed for it in agents.json and the Java of
 * its version file, as the engine reads them; nothing is launched nor downloaded), the instance, and
 * for the diagnostics its logs folder and the tail of its game log (D-227). `busy` stays false: the
 * command line runs no other operation on the collection, and the collection's lock refuses a change
 * while another process writes it.
 */
async function openTarget(ctx: CommandContext, libraryOption: string | undefined, id: string): Promise<Target> {
  const root = await libraryFolder(ctx, libraryOption, ENVIRONMENT_USAGE)
  await openLibraryFolder(ctx, root)
  const manifest = await readCollectionManifest(collectionFolder(await openLibrary(root), id))
  const { dataDir } = await locations(ctx.deps)
  const logger = cliLogger(ctx.io)
  const store = packStoreOf(dataDir, logger)
  const modStore = modStoreOf(dataDir, logger)
  const version = manifest.minecraftVersion
  // Wave U6C (D-228): the version's own agent and its NeoForge agent, as the engine builds them.
  const { modGame, neoforgeModGame } = await versionModGames((await openServices(ctx)).agents, dataDir, version)
  const instance = (refs: readonly ResourcePackRef[], mods: readonly ModRef[], loader: KeptModLoader = 'fabric') =>
    environmentInstance(dataDir, version, refs, mods, loader)
  const profileMods = manifest.profile.mods ?? []
  const prepared = await instance(manifest.profile.resourcePacks, profileMods, collectionModLoader(manifest.profile))
  const logs = prepared === null ? null : instanceLogsFolder(dataDir, prepared.id)
  const logFolder = logs !== null && (await isDirectory(logs)) ? logs : null
  const access: EnvironmentAccess = {
    store,
    clientJar: await installedClientJar(dataDir, version),
    busy: false,
    instance,
    logger,
    modStore,
    modGame,
    neoforgeModGame,
    logFolder,
    // The lines of the collection's loader: FancyModLoader's for NeoForge (D-233), Fabric Loader's otherwise.
    logTail: async (loader) => {
      if (logFolder === null) return null
      const text = await readLogTail(safeJoin(logFolder, 'latest.log')).catch(() => null)
      if (text === null) return null
      return loader === 'neoforge'
        ? neoforgeLogTail(text, DIAGNOSTICS_LOG_LINES)
        : fabricLogTail(text, DIAGNOSTICS_LOG_LINES)
    },
    dataDir,
    homeDir: ctx.deps.pathContext().homeDir,
  }
  return { root, manifest, store, modStore, access }
}

/** Runs a sub-command; an error of environments is printed with its code and advice (exit 1). */
async function explained(
  ctx: CommandContext,
  label: string,
  work: () => Promise<number>,
  collectionId?: string,
): Promise<number> {
  try {
    return await work()
  } catch (error) {
    const text = explainEnvironmentError(
      error,
      describeError(error),
      collectionId === undefined ? undefined : { collectionId, resourcePacks: [] },
    )
    if (text === null) throw error
    ctx.io.stderr(`mas ${label}: ${text}\n`)
    return EXIT_FAILURE
  }
}

function sourceName(sources: readonly AssetSource[] | null, id: string | null): string {
  if (id === null) return 'none'
  const source = sources?.find((item) => item.id === id)
  return source === undefined ? id : `${id} (${source.name})`
}

function lockText(view: EnvironmentView): string {
  switch (view.locked) {
    case null:
      return 'allowed (mas environment set)'
    case 'frozen':
      return 'refused: the collection is frozen (read and verify only)'
    case 'staged':
      return 'refused: images wait in its staging area; integrate or discard them first (mas update show)'
    case 'busy':
      return 'refused: an operation works on it'
  }
}

function packListLines(view: EnvironmentView): string {
  if (view.packs.length === 0) return '  none: the game alone\n'
  return view.packs
    .map(({ ref, record, compatibility }, index) => {
      const state =
        record === null
          ? 'not kept any more (pack-missing): import it again with mas packs import, or leave it out'
          : compatibilityText(compatibility, view.minecraftVersion)
      return (
        `  ${index + 1}. ${ref.name}  pack-${shortSha(ref.sha256)}  ${state}` +
        `${ref.allowIncompatible ? '; accepted for another version' : ''}\n`
      )
    })
    .join('')
}

function renderedText(view: EnvironmentView): string {
  if (view.revision === 0) return 'nothing integrated yet'
  if (view.renderedWith === null) return 'the game alone'
  const packs = view.renderedWith.filter((source) => source.kind !== 'game').map((source) => source.name)
  const game = view.renderedWith.find((source) => source.kind === 'game')?.name ?? `Minecraft ${view.minecraftVersion}`
  return packs.length === 0 ? game : `${packs.join(', ')}, then ${game}`
}

function limitText(view: EnvironmentView): string {
  if (view.packLimit === 'texture-packs')
    return `none: ${view.minecraftVersion} uses texture packs, which Cubefolio does not load`
  if (view.packLimit === 'one-pack') return `one pack at a time (${view.minecraftVersion} applies one)`
  return `up to ${MAX_RESOURCE_PACKS}, top first (the first wins)`
}

function printView(ctx: CommandContext, view: EnvironmentView, head: string): void {
  const id = view.collectionId
  let text =
    `${head}\n` +
    fields([
      ['collection', `${id} "${view.name}" (${view.kind}, ${view.minecraftVersion}, revision ${view.revision})`],
      [
        'pack format',
        view.versionFormat === null
          ? view.packLimit === 'texture-packs'
            ? 'none (texture packs)'
            : `not known: install ${view.minecraftVersion} first (mas versions install ${view.minecraftVersion})`
          : packFormatText(view.versionFormat),
      ],
      ['packs', limitText(view)],
      ['changes', lockText(view)],
      [
        'instance',
        view.instance === null ? 'not prepared yet' : `${view.instance.id} (${formatBytes(view.instance.bytes)})`,
      ],
      ['last render', renderedText(view)],
      [
        'next render',
        view.revision === 0
          ? // U6B R-5: the sources the first generation renders with; packs alone stay the U6A text.
            `the first generation, with the ${view.mods.length === 0 ? 'packs' : view.packs.length === 0 ? 'mods' : 'packs and mods'} below`
          : view.changedSinceRender
            ? 'other packs than the integrated images: every element is rendered again, then compared'
            : 'the same packs as the integrated images',
      ],
    ]) +
    'Resource packs, top first (the first wins):\n' +
    packListLines(view)
  if (view.available.length > 0) {
    text += 'Packs kept, not used (newest import first):\n'
    for (const { record, compatibility } of view.available) {
      text += `  ${record.name}  pack-${shortSha(record.sha256)}  ${compatibilityText(compatibility, view.minecraftVersion)}\n`
    }
  }
  if (view.conflicts !== null) {
    text += 'Sources of the integrated images:\n'
    text += table(
      ['  source', 'name', 'elements won', 'files held', 'files overridden'],
      view.conflicts.map((conflict) => [
        `  ${conflict.source}`,
        view.renderedWith?.find((source) => source.id === conflict.source)?.name ?? '',
        String(conflict.wins),
        String(conflict.files),
        String(conflict.overrides),
      ]),
    )
  }
  text += modsText(view)
  ctx.io.stdout(text)
}

/** True when the view has anything about mods to print: a collection without mods, no mod kept, prints as in U6A. */
const showsMods = (view: EnvironmentView) => view.mods.length > 0 || view.availableMods.length > 0

/** `in-files 12, registered 1`: the counts of the origins present, in ELEMENT_ORIGINS order. */
export function originCountsText(counts: ElementOriginCounts): string {
  const parts = ELEMENT_ORIGINS.flatMap((origin) => {
    const count = counts[origin] ?? 0
    return count === 0 ? [] : [`${origin} ${count}`]
  })
  return parts.length === 0 ? 'none' : parts.join(', ')
}

/**
 * `id version`, `(servers only)`, and `not approved yet` for one mod record. Wave U6C: a NeoForge
 * mod by its first `[[mods]]` entry (modIdOf, modVersionOf) and its loader, in a list of both loaders.
 */
function modState(record: ModRecord): string {
  return (
    `${modIdOf(record)} ${showInvisible(modVersionOf(record))}` +
    `${record.loader === 'fabric' && record.fabric.environment === 'server' ? ', servers only' : ''}` +
    `${record.loader === 'neoforge' ? ', NeoForge' : ''}` +
    `${record.approvedAt === null ? ', not approved yet (never launched)' : ''}`
  )
}

/**
 * The mods part of the view (wave U6B): support, the collection's mods, the mods kept, the checks. Wave
 * U6C (D-228, D-231): named by the collection's loader (`modSupport.modLoader`), with the loaders the
 * version takes when NeoForge is one of them; a Fabric collection on a Fabric-only version prints as in U6B.
 */
function modsText(view: EnvironmentView): string {
  if (!showsMods(view)) return ''
  const loader = view.modSupport.modLoader
  let text = `${loaderName(loader)} mods: ${modSupportText(view.modSupport, view.minecraftVersion)}\n`
  const loaders = modLoadersText(view.modSupport)
  if (loaders !== null) text += `Mod loaders of ${view.minecraftVersion}: ${loaders}\n`
  text += `Mods of the collection (a set; ${orderingLoaderName(loader)} orders them):\n`
  if (view.mods.length === 0) text += '  none\n'
  for (const mod of view.mods) {
    const state =
      mod.record === null
        ? 'not kept any more (mod-missing): import the same jar again with mas mods import, or leave it out'
        : modState(mod.record)
    text += `  ${showInvisible(mod.ref.name)}  mod-${shortSha(mod.ref.sha256)}  ${state}\n`
    if (mod.namespaces.length > 0) text += `      namespaces: ${mod.namespaces.join(', ')}\n`
    if (mod.elements !== null) text += `      elements of the last images: ${originCountsText(mod.elements)}\n`
  }
  if (view.availableMods.length > 0) {
    text += 'Mods kept, not used (newest import first):\n'
    for (const record of view.availableMods) {
      text += `  ${showInvisible(record.name)}  mod-${shortSha(record.sha256)}  ${modState(record)}\n`
    }
  }
  if (view.mods.length > 0) {
    text += `Checks of the mods: ${modChecksSummary(view.modChecks)}\n${modChecksText(view.modChecks, '  ', loader)}`
  }
  return text
}

// ---------------------------------------------------------------------------------------------
// show

async function showCommand(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values } = parseCommand(args, SHOW_OPTIONS, ENVIRONMENT_USAGE)
  if (values.help) {
    ctx.io.stdout(ENVIRONMENT_USAGE)
    return EXIT_OK
  }
  const id = collectionOption(values.collection)
  return explained(
    ctx,
    'environment show',
    async () => {
      const { root, access } = await openTarget(ctx, values.library, id)
      const view = await environmentView(root, id, access)
      if (ctx.json || values.json) {
        printJson(ctx.io, EnvironmentViewSchema, view)
        return EXIT_OK
      }
      printView(ctx, view, `Environment of ${id}`)
      ctx.io.stdout(
        `Change it: mas environment set --collection ${id} --packs <sha256>[:accept],... --yes (top first; none for the game alone)\n`,
      )
      if (showsMods(view)) {
        ctx.io.stdout(
          `Its mods: mas environment set --collection ${id} --mod <sha256> ... --yes (the whole set; --no-mods for none)\n`,
        )
      }
      return EXIT_OK
    },
    id,
  )
}

// ---------------------------------------------------------------------------------------------
// set

interface PackItem {
  readonly digits: string
  readonly accept: boolean
  readonly given: string
}

const PACK_ITEM = /^(?:pack-)?([0-9a-fA-F]+)(?::(accept))?$/

/** `--packs`: `none` or empty for the game alone, else `<sha256 or its first digits>[:accept]`, top first. */
export function packItems(text: string): PackItem[] {
  const trimmed = text.trim()
  if (trimmed === '' || trimmed.toLowerCase() === 'none') return []
  return trimmed.split(',').map((raw) => {
    const given = raw.trim()
    if (given === '') {
      throw new UsageError('--packs: an empty item; separate the packs with single commas', ENVIRONMENT_USAGE)
    }
    const match = PACK_ITEM.exec(given)
    const digits = match?.[1]?.toLowerCase() ?? ''
    if (match === null || digits.length < MIN_SHA_DIGITS || digits.length > 64) {
      throw new UsageError(
        `--packs: "${given}" is not <sha256>[:accept] (${MIN_SHA_DIGITS} to 64 hexadecimal digits of the SHA-256, ` +
          'as mas packs list shows; "none" for the game alone)',
        ENVIRONMENT_USAGE,
      )
    }
    return { digits, accept: match[2] !== undefined, given }
  })
}

/**
 * The refs of `items`: each names the pack kept (or of the collection) whose SHA-256 starts with its
 * digits. A full SHA-256 that names nothing known is passed on: the engine refuses it (`pack-missing`).
 * The name is the pack's; the engine keeps the name a pack was chosen under anyway (D-216).
 */
async function packRefs(
  items: readonly PackItem[],
  store: PackStore,
  manifest: CollectionManifest,
): Promise<ResourcePackRef[]> {
  const known = new Map<string, string>()
  for (const record of (await store.list()).packs) known.set(record.sha256, record.name)
  for (const ref of manifest.profile.resourcePacks) if (!known.has(ref.sha256)) known.set(ref.sha256, ref.name)
  return items.map((item) => {
    const matches = [...known.keys()].filter((sha) => sha.startsWith(item.digits))
    if (matches.length > 1) {
      throw new Error(
        `--packs: ${item.digits} starts the SHA-256 of ${matches.length} packs ` +
          `(${matches.map((sha) => known.get(sha) ?? sha).join(', ')}): give more digits`,
      )
    }
    const sha256 = matches[0] ?? (item.digits.length === 64 ? item.digits : null)
    if (sha256 === null) {
      throw new Error(`--packs: no pack kept starts with ${item.digits}: mas packs list shows the packs kept`)
    }
    return { sha256, name: known.get(sha256) ?? `pack-${shortSha(sha256)}`, allowIncompatible: item.accept }
  })
}

const sameRefs = (a: readonly ResourcePackRef[], b: readonly ResourcePackRef[]) =>
  a.length === b.length &&
  a.every((ref, index) => ref.sha256 === b[index]?.sha256 && ref.allowIncompatible === b[index]?.allowIncompatible)

/**
 * The same packs in the same order: only acceptances differ. The settings fingerprint covers the packs'
 * SHA-256 in order, not their acceptance (D-216), so such a change renders nothing again.
 */
const samePacks = (a: readonly ResourcePackRef[], b: readonly ResourcePackRef[]) =>
  a.length === b.length && a.every((ref, index) => ref.sha256 === b[index]?.sha256)

const ACCEPTANCE_ONLY =
  'the images stay as they are: an acceptance decides which packs may load, not what the game draws'

function plannedLines(refs: readonly ResourcePackRef[], view: EnvironmentView): string {
  if (refs.length === 0) return '  none: the game alone\n'
  const compatibility = new Map([
    ...view.available.map((item) => [item.record.sha256, item.compatibility] as const),
    ...view.packs.map((item) => [item.ref.sha256, item.compatibility] as const),
  ])
  return refs
    .map((ref, index) => {
      const known = compatibility.has(ref.sha256)
      const state = known
        ? compatibilityText(compatibility.get(ref.sha256) ?? null, view.minecraftVersion)
        : 'not kept (pack-missing)'
      return `  ${index + 1}. ${ref.name}  pack-${shortSha(ref.sha256)}  ${state}${ref.allowIncompatible ? '; accepted for another version' : ''}\n`
    })
    .join('')
}

// ---- Mods given on the command line (wave U6B) ----------------------------------------------------

interface ModItem {
  /** The hexadecimal digits given (`mod-` taken off), or null for a jar file. */
  readonly digits: string | null
  /** The jar file given, resolved against the working folder; null for digits. */
  readonly file: string | null
  readonly given: string
}

const MOD_ITEM = /^(?:mod-)?([0-9a-fA-F]+)$/

/**
 * `--mod` (repeated) and `--no-mods`: undefined when neither is given (the mods stay), [] for
 * `--no-mods`, else each mod as given: the first digits of its SHA-256 (8 to 64, `mod-` allowed) or the
 * path of its jar file.
 */
export function modItems(values: readonly string[] | undefined, none: boolean, cwd: string): ModItem[] | undefined {
  if (none && values !== undefined && values.length > 0) {
    throw new UsageError('--mod and --no-mods cannot be given together', ENVIRONMENT_USAGE)
  }
  if (none) return []
  if (values === undefined || values.length === 0) return undefined
  return values.map((raw) => {
    const given = raw.trim()
    if (given === '') throw new UsageError('--mod: an empty value; give a SHA-256 or a jar file', ENVIRONMENT_USAGE)
    const match = MOD_ITEM.exec(given)
    const digits = match?.[1]?.toLowerCase() ?? ''
    if (match !== null && digits.length >= MIN_SHA_DIGITS && digits.length <= 64) {
      return { digits, file: null, given }
    }
    return { digits: null, file: path.resolve(cwd, given), given }
  })
}

/** SHA-256 of a file, read as a stream; null when it is not a regular file. */
async function fileSha256(file: string): Promise<string | null> {
  if ((await stat(file).catch(() => null))?.isFile() !== true) return null
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

/**
 * The refs of `items`, a set in SHA-256 order: digits name the mod kept (or of the collection) whose
 * SHA-256 starts with them; a jar file names the mod kept with the same bytes (its SHA-256: the store
 * keeps a jar byte for byte, D-220). A full SHA-256 that names nothing known is passed on: the engine
 * refuses it (`mod-missing`). The name is the mod's; the engine keeps the name a mod was chosen under.
 */
async function modRefs(items: readonly ModItem[], store: ModStore, manifest: CollectionManifest): Promise<ModRef[]> {
  const known = new Map<string, string>()
  for (const record of (await store.list()).mods) known.set(record.sha256, record.name)
  for (const ref of manifest.profile.mods ?? []) if (!known.has(ref.sha256)) known.set(ref.sha256, ref.name)
  const refs: ModRef[] = []
  for (const item of items) {
    let sha256: string
    if (item.digits !== null) {
      const digits = item.digits
      const matches = [...known.keys()].filter((sha) => sha.startsWith(digits))
      if (matches.length > 1) {
        throw new Error(
          `--mod: ${digits} starts the SHA-256 of ${matches.length} mods ` +
            `(${matches.map((sha) => known.get(sha) ?? sha).join(', ')}): give more digits`,
        )
      }
      const found = matches[0] ?? (digits.length === 64 ? digits : null)
      if (found === null) throw new Error(`--mod: no mod kept starts with ${digits}: mas mods list shows the mods kept`)
      sha256 = found
    } else {
      const found = await fileSha256(item.file ?? item.given)
      if (found === null) {
        throw new Error(
          `--mod: "${item.given}" is neither the first digits of a kept mod's SHA-256 (${MIN_SHA_DIGITS} to 64) nor a jar file`,
        )
      }
      if (!known.has(found)) {
        throw new Error(`--mod: ${item.given} is not kept yet: import it first (mas mods import "${item.given}")`)
      }
      sha256 = found
    }
    if (refs.some((ref) => ref.sha256 === sha256)) {
      throw new Error(`--mod: the mod ${known.get(sha256) ?? sha256} is given twice`)
    }
    refs.push({ sha256, name: known.get(sha256) ?? `mod-${shortSha(sha256)}` })
  }
  return sortModRefs(refs)
}

const sameModSet = (a: readonly ModRef[], b: readonly ModRef[]) => {
  const left = new Set(a.map((ref) => ref.sha256))
  return left.size === b.length && b.every((ref) => left.has(ref.sha256))
}

/** The records of `mods` never approved to run (D-225); a mod not kept is not one of them. */
async function unapprovedMods(store: ModStore, mods: readonly ModRef[]): Promise<ModRecord[]> {
  const records: ModRecord[] = []
  for (const ref of mods) {
    const record = await store.get(ref.sha256).catch(() => null)
    if (record !== null && record.approvedAt === null) records.push(record)
  }
  return records
}

/**
 * The warning before the first launch of a mod (D-225): what the window's confirmation says, in the
 * command line's words. Printed by `set` without --yes, and again with --yes, which approves.
 */
export function firstLaunchWarning(records: readonly ModRecord[], approving: boolean): string {
  // Wave U6C: a NeoForge mod runs its own code just the same; the loader named when all share one.
  const loader = modLoaderOfRecords(records)
  const kind = loader === 'neoforge' ? 'A NeoForge mod' : loader === 'mixed' ? 'A mod' : 'A Fabric mod'
  return (
    `Warning: ${records.length === 1 ? 'this mod has' : 'these mods have'} never been launched by Cubefolio: ` +
    `${records.map((record) => `${showInvisible(record.name)} (${modIdOf(record)} ${showInvisible(modVersionOf(record))}, mod-${shortSha(record.sha256)})`).join(', ')}.\n` +
    `  ${kind} runs its own code on this computer, with your rights, each time the game is launched for\n` +
    '  this collection. The game runs in a separate folder, but that folder is not a sandbox: a mod can read\n' +
    '  and change your files. Use only mods whose authors you trust.\n' +
    (approving
      ? '  --yes approves them to run (a mod is approved once, for every collection).\n'
      : '  --yes approves them to run; nothing is launched before.\n')
  )
}

/** The checks shown before --yes: `not-approved` left out for the mods --yes approves (the warning says it). */
function plannedChecks(checks: ModChecks, approving: ReadonlySet<string>): ModChecks {
  const kept = checks.checks.filter(
    (check) => !(check.code === 'not-approved' && check.mod !== null && approving.has(check.mod.sha256)),
  )
  return { launchable: !kept.some((check) => check.level === 'error'), checks: kept }
}

function plannedModLines(mods: readonly ModRef[], view: EnvironmentView): string {
  if (mods.length === 0) return '  none\n'
  const records = new Map<string, ModRecord>([
    ...view.availableMods.map((record) => [record.sha256, record] as const),
    ...view.mods.flatMap((mod) => (mod.record === null ? [] : [[mod.ref.sha256, mod.record] as const])),
  ])
  return mods
    .map((ref) => {
      const record = records.get(ref.sha256)
      return `  ${showInvisible(ref.name)}  mod-${shortSha(ref.sha256)}  ${record === undefined ? 'not kept (mod-missing)' : modState(record)}\n`
    })
    .join('')
}

/**
 * The loader the checks of `mods` run with, as the workflow chooses it (D-231): the records' when they
 * agree; for a list of both loaders, or of none kept, the collection's own (the mods of the other
 * loader are then `wrong-loader`). `mixed`: for a list of both loaders, the sentence that names each side.
 */
async function checkedLoaderOf(
  store: ModStore,
  mods: readonly ModRef[],
  manifest: CollectionManifest,
): Promise<{ readonly loader: KeptModLoader; readonly mixed: string | null }> {
  const records: (ModRecord | null)[] = []
  for (const ref of mods) records.push(await store.get(ref.sha256).catch(() => null))
  const listed = modLoaderOfRecords(records)
  const named = (kind: KeptModLoader) =>
    mods.flatMap((ref, index) => (records[index]?.loader === kind ? [showInvisible(ref.name)] : [])).join(', ')
  return {
    loader: listed === null || listed === 'mixed' ? collectionModLoader(manifest.profile) : listed,
    mixed:
      listed === 'mixed'
        ? `the list mixes Fabric mods (${named('fabric')}) and NeoForge mods (${named('neoforge')}): ` +
          'the mods of one collection are all Fabric mods or all NeoForge mods; keep the mods of one loader'
        : null,
  }
}

const RENDERED_AGAIN =
  'the next generation or update renders every element again, then compares each image with LIBRARY/'

async function setCommand(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values } = parseCommand(args, SET_OPTIONS, ENVIRONMENT_USAGE)
  if (values.help) {
    ctx.io.stdout(ENVIRONMENT_USAGE)
    return EXIT_OK
  }
  const id = collectionOption(values.collection)
  const modOption = modItems(values.mod, values['no-mods'], ctx.deps.pathContext().cwd)
  const items = values.packs === undefined ? null : packItems(values.packs)
  const json = ctx.json || values.json
  return explained(
    ctx,
    'environment set',
    async () => {
      const { root, manifest, store, modStore, access } = await openTarget(ctx, values.library, id)
      const before = manifest.profile.resourcePacks
      const refs = items === null ? before : await packRefs(items, store, manifest)
      const beforeMods = manifest.profile.mods ?? []
      // A collection without mods, and no mod option: exactly the U6A command (D-219).
      if (modOption === undefined && beforeMods.length === 0) {
        return setPacks(ctx, { root, id, manifest, store, access, refs, items, json, yes: values.yes })
      }
      const given = modOption === undefined ? undefined : await modRefs(modOption, modStore, manifest)
      const mods = given ?? beforeMods
      const modsChanged = given !== undefined && !sameModSet(beforeMods, given)
      const unapproved = await unapprovedMods(modStore, mods)
      // Wave U6C (D-231): the loader of the new list (its checks' sentences); both loaders are refused.
      const { loader, mixed } = await checkedLoaderOf(modStore, mods, manifest)
      // U6C R-4: a collection without mods has no loader yet (its checks run with Fabric's), so a list
      // of both loaders is said as such, blaming neither side.
      const mixedOnEmpty = mixed !== null && beforeMods.length === 0 ? mixed : null
      const packsChanged = !samePacks(before, refs)
      const command =
        `mas environment set --collection ${id}` +
        `${items === null ? '' : ` --packs ${refs.length === 0 ? 'none' : items.map((item) => item.given).join(',')}`}` +
        `${modOption === undefined ? '' : modOption.length === 0 ? ' --no-mods' : modOption.map((item) => ` --mod ${item.given}`).join('')}` +
        ' --yes'

      if (sameRefs(before, refs) && !modsChanged && unapproved.length === 0) {
        const view = await environmentView(root, id, access)
        if (json) printJson(ctx.io, EnvironmentViewSchema, view)
        else printView(ctx, view, `Nothing to change: ${id} already renders with these packs and mods.`)
        return EXIT_OK
      }
      const then =
        packsChanged || modsChanged
          ? RENDERED_AGAIN
          : !sameRefs(before, refs)
            ? ACCEPTANCE_ONLY
            : 'the images stay as they are: an approval only lets the game launch with the mods'

      if (!values.yes) {
        const view = await environmentView(root, id, access)
        let text = ''
        if (!sameRefs(before, refs)) {
          const change = environmentHistoryParams(before, refs)
          text +=
            `Would set the resource packs of ${id} (${manifest.minecraftVersion}) to, top first (the first wins):\n` +
            plannedLines(refs, view) +
            fields([
              ['now', before.length === 0 ? 'none: the game alone' : before.map((ref) => ref.name).join(', ')],
              ['change', `${change.added} added, ${change.removed} removed, ${change.moved} moved`],
            ])
        }
        if (modsChanged) {
          const added = mods.filter((ref) => !beforeMods.some((other) => other.sha256 === ref.sha256)).length
          const removed = beforeMods.filter((ref) => !mods.some((other) => other.sha256 === ref.sha256)).length
          text +=
            `Would set the ${mixed ? '' : `${loaderName(loader)} `}mods of ${id} (${manifest.minecraftVersion}) to ` +
            `(a set; ${orderingLoaderName(loader)} orders them):\n` +
            plannedModLines(mods, view) +
            fields([
              ['now', beforeMods.length === 0 ? 'none' : beforeMods.map((ref) => showInvisible(ref.name)).join(', ')],
              ['change', `${added} added, ${removed} removed`],
            ])
        } else if (unapproved.length > 0) {
          text += `Would approve the mods of ${id} to run: ${unapproved.map((record) => showInvisible(record.name)).join(', ')}\n`
        }
        text += fields([['then', then]])
        let refusal: string | null = null
        if (view.locked !== null) refusal = `now: ${lockText(view).replace(/^refused: /, '')}`
        else {
          try {
            await resolveEnvironment(store, refs, manifest.minecraftVersion, access.clientJar)
          } catch (error) {
            const why = explainEnvironmentError(error, describeError(error), { collectionId: id, resourcePacks: refs })
            if (why === null) throw error
            refusal = why
          }
        }
        if (mods.length > 0) {
          const all = await environmentModChecks(root, { collectionId: id, mods }, access)
          const checks = plannedChecks(all, new Set(mods.map((ref) => ref.sha256)))
          // The checks that refuse the change itself (D-222; wave U6C, D-231: mods of two loaders); the
          // others refuse a generation only.
          const blocking = checks.checks.find(
            (check) =>
              check.code === 'mods-not-supported' ||
              check.code === 'mod-missing' ||
              (mixed !== null && check.code === 'wrong-loader'),
          )
          if (refusal === null && blocking !== undefined) {
            refusal =
              mixedOnEmpty !== null && blocking.code === 'wrong-loader'
                ? `[${blocking.code}] ${mixedOnEmpty}`
                : `[${blocking.code}] ${describeModCheck(blocking, loader)}`
          }
          // The wrong-loader checks of a list on a collection without mods name Fabric's side: left out.
          const shown =
            mixedOnEmpty === null
              ? checks
              : { ...checks, checks: checks.checks.filter((check) => check.code !== 'wrong-loader') }
          text += `Checks of the mods: ${modChecksSummary(shown)}\n${modChecksText(shown, '  ', loader)}`
          if (!checks.launchable && blocking === undefined) {
            text += '  The mods may be saved: a generation is refused until the errors above are solved.\n'
          }
        }
        if (refusal !== null) text += `  It would be refused: ${refusal}\n`
        if (unapproved.length > 0) text += firstLaunchWarning(unapproved, false)
        // --json prints the contract's view only, after a change: the plan goes to stderr then.
        if (json) ctx.io.stderr(text)
        else ctx.io.stdout(text)
        ctx.io.stderr(`mas environment set: nothing was changed; run it again with --yes to set them (${command})\n`)
        return EXIT_FAILURE
      }

      // Mods of two loaders approve nothing (refused below): no warning for them.
      if (unapproved.length > 0 && !mixed) {
        const warning = firstLaunchWarning(unapproved, true)
        if (json) ctx.io.stderr(warning)
        else ctx.io.stdout(warning)
      }
      // `mods` is sent only when they change or are approved: otherwise the request is the U6A one.
      const sendMods = modsChanged || unapproved.length > 0 || (given !== undefined && given.length > 0)
      let view: EnvironmentView
      try {
        view = await setEnvironment(
          root,
          id,
          { resourcePacks: refs, ...(sendMods ? { mods } : {}), confirm: true },
          access,
          { now: clock(ctx) },
        )
      } catch (error) {
        // D-231: a list of Fabric and NeoForge mods is refused (mod-checks), nothing written: each mod of
        // the other loader is said with its wrong-loader sentence.
        const wrong =
          error instanceof EnvironmentError && error.problem === 'mod-checks'
            ? (error.modChecks?.checks ?? []).filter((check) => check.code === 'wrong-loader')
            : []
        if (wrong.length === 0) throw error
        if (mixedOnEmpty !== null) {
          ctx.io.stderr(
            `mas environment set: [wrong-loader] ${mixedOnEmpty}\nmas environment set: nothing was changed\n`,
          )
          return EXIT_FAILURE
        }
        for (const check of wrong) {
          ctx.io.stderr(`mas environment set: [${check.code}] ${describeModCheck(check, loader)}\n`)
        }
        ctx.io.stderr(
          `mas environment set: nothing was changed: the mods of one collection are all Fabric mods or all NeoForge mods\n`,
        )
        return EXIT_FAILURE
      }
      if (json) {
        printJson(ctx.io, EnvironmentViewSchema, view)
        return EXIT_OK
      }
      const approved =
        unapproved.length === 0
          ? ''
          : `; approved to run: ${unapproved.map((record) => showInvisible(record.name)).join(', ')}`
      printView(ctx, view, `Set the environment of ${id} (history line "environment"; no image changed${approved}).`)
      ctx.io.stdout(
        then === RENDERED_AGAIN
          ? `Next: mas update preview --collection ${id} renders every element again with these packs and mods, then compares each image\n`
          : `Next: nothing to render for it; ${then}\n`,
      )
      if (!view.modChecks.launchable) {
        ctx.io.stdout(
          `Before a generation: solve the errors of the checks (mas environment checks --collection ${id}); a generation is refused until then\n`,
        )
      }
      return EXIT_OK
    },
    id,
  )
}

/** `set` of a collection without mods and no mod option: the U6A command, its output byte for byte. */
async function setPacks(
  ctx: CommandContext,
  target: {
    readonly root: string
    readonly id: string
    readonly manifest: CollectionManifest
    readonly store: PackStore
    readonly access: EnvironmentAccess
    readonly refs: readonly ResourcePackRef[]
    readonly items: readonly PackItem[] | null
    readonly json: boolean
    readonly yes: boolean
  },
): Promise<number> {
  const { root, id, manifest, store, access, refs, items, json } = target
  const before = manifest.profile.resourcePacks
  const command = `mas environment set --collection ${id} --packs ${refs.length === 0 ? 'none' : (items ?? []).map((item) => item.given).join(',')} --yes`

  if (sameRefs(before, refs)) {
    const view = await environmentView(root, id, access)
    if (json) printJson(ctx.io, EnvironmentViewSchema, view)
    else printView(ctx, view, `Nothing to change: ${id} already renders with these packs.`)
    return EXIT_OK
  }

  if (!target.yes) {
    const view = await environmentView(root, id, access)
    const change = environmentHistoryParams(before, refs)
    let text =
      `Would set the resource packs of ${id} (${manifest.minecraftVersion}) to, top first (the first wins):\n` +
      plannedLines(refs, view) +
      fields([
        ['now', before.length === 0 ? 'none: the game alone' : before.map((ref) => ref.name).join(', ')],
        ['change', `${change.added} added, ${change.removed} removed, ${change.moved} moved`],
        ['then', samePacks(before, refs) ? ACCEPTANCE_ONLY : RENDERED_AGAIN],
      ])
    if (view.locked !== null) text += `  It would be refused now: ${lockText(view).replace(/^refused: /, '')}\n`
    else {
      try {
        await resolveEnvironment(store, refs, manifest.minecraftVersion, access.clientJar)
      } catch (error) {
        const why = explainEnvironmentError(error, describeError(error))
        if (why === null) throw error
        text += `  It would be refused: ${why}\n`
      }
    }
    // --json prints the contract's view only, after a change: the plan goes to stderr then.
    if (json) ctx.io.stderr(text)
    else ctx.io.stdout(text)
    ctx.io.stderr(`mas environment set: nothing was changed; run it again with --yes to set them (${command})\n`)
    return EXIT_FAILURE
  }

  const view = await setEnvironment(root, id, { resourcePacks: refs, confirm: true }, access, { now: clock(ctx) })
  if (json) {
    printJson(ctx.io, EnvironmentViewSchema, view)
    return EXIT_OK
  }
  printView(ctx, view, `Set the resource packs of ${id} (history line "environment"; no image changed).`)
  ctx.io.stdout(
    samePacks(before, refs)
      ? `Next: nothing to render for it; ${ACCEPTANCE_ONLY}\n`
      : `Next: mas update preview --collection ${id} renders every element again with these packs, then compares each image\n`,
  )
  return EXIT_OK
}

// ---------------------------------------------------------------------------------------------
// checks

async function checksCommand(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values } = parseCommand(args, CHECKS_OPTIONS, ENVIRONMENT_USAGE)
  if (values.help) {
    ctx.io.stdout(ENVIRONMENT_USAGE)
    return EXIT_OK
  }
  const id = collectionOption(values.collection)
  const modOption = modItems(values.mod, values['no-mods'], ctx.deps.pathContext().cwd)
  return explained(
    ctx,
    'environment checks',
    async () => {
      const { root, manifest, modStore, access } = await openTarget(ctx, values.library, id)
      const mods =
        modOption === undefined ? (manifest.profile.mods ?? []) : await modRefs(modOption, modStore, manifest)
      const checks = await environmentModChecks(root, { collectionId: id, mods }, access)
      if (ctx.json || values.json) {
        printJson(ctx.io, ModChecksSchema, checks)
      } else if (mods.length === 0) {
        ctx.io.stdout(`No mod to check: ${id} renders without mods.\n`)
      } else {
        const version = manifest.minecraftVersion
        // Wave U6C (D-231): what the agent of the checked loader gives, and that loader's sentences; a
        // Fabric list prints as in U6B.
        const { loader } = await checkedLoaderOf(modStore, mods, manifest)
        ctx.io.stdout(
          `Checks of ${mods.length} ${loader === 'neoforge' ? 'NeoForge ' : ''}mod${mods.length === 1 ? '' : 's'} ` +
            `${modOption === undefined ? `of ${id}` : `given for ${id}`} ` +
            `(Minecraft ${version}; ${modSupportText(environmentModSupport(access, loader), version)}):\n` +
            `  ${modChecksSummary(checks)}\n` +
            modChecksText(checks, '  ', loader),
        )
      }
      return checks.launchable ? EXIT_OK : EXIT_FAILURE
    },
    id,
  )
}

// ---------------------------------------------------------------------------------------------
// overrides

function printOverrides(ctx: CommandContext, page: EnvironmentOverrides, source: string | null, offset: number): void {
  const id = page.collectionId
  const what = source === null ? 'a file a pack holds' : `a file ${source} holds`
  if (page.total === 0) {
    ctx.io.stdout(
      `No integrated element of ${id} depends on ${what} (none when its images were drawn by the game alone, or before the first integration).\n`,
    )
    return
  }
  if (page.items.length === 0) {
    ctx.io.stdout(`${page.total} element(s) of ${id} depend on ${what}; none from --offset ${offset}.\n`)
    return
  }
  ctx.io.stdout(
    `${page.total} element(s) of ${id} depend on ${what}; ${offset + 1} to ${offset + page.items.length}, sorted by key:\n` +
      table(
        ['  key', 'winner', 'sources (top first)', 'image'],
        page.items.map((item) => [`  ${item.key}`, item.winner ?? 'none', item.sources.join(', '), item.path]),
      ),
  )
  if (offset + page.items.length < page.total) {
    ctx.io.stdout(`  More: --offset ${offset + page.items.length}\n`)
  }
}

async function overridesCommand(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values } = parseCommand(args, OVERRIDES_OPTIONS, ENVIRONMENT_USAGE)
  if (values.help) {
    ctx.io.stdout(ENVIRONMENT_USAGE)
    return EXIT_OK
  }
  const id = collectionOption(values.collection)
  const source = values.source ?? null
  if (source !== null && !AssetSourceIdSchema.safeParse(source).success) {
    throw new UsageError(
      `--source: "${source}" is not a source id (pack-<12 hex>, mod-<12 hex> or ${GAME_SOURCE_ID})`,
      ENVIRONMENT_USAGE,
    )
  }
  const offset = values.offset === undefined ? 0 : numberOption('offset', values.offset, ENVIRONMENT_USAGE, true)
  const limit = values.limit === undefined ? DEFAULT_PAGE : numberOption('limit', values.limit, ENVIRONMENT_USAGE, true)
  if (limit < 1 || limit > MAX_PAGE) throw new UsageError(`--limit: 1 to ${MAX_PAGE}`, ENVIRONMENT_USAGE)
  return explained(ctx, 'environment overrides', async () => {
    const root = await libraryFolder(ctx, values.library, ENVIRONMENT_USAGE)
    await openLibraryFolder(ctx, root)
    const page = await environmentOverrides(root, id, { source, offset, limit })
    if (ctx.json || values.json) printJson(ctx.io, EnvironmentOverridesSchema, page)
    else printOverrides(ctx, page, source, offset)
    return EXIT_OK
  })
}

// ---------------------------------------------------------------------------------------------
// asset

function printAsset(ctx: CommandContext, view: AssetSourcesView): void {
  const winner =
    view.winner === null
      ? 'none: the resource graph names no file for this image (drawn by code)'
      : sourceName(view.sources, view.winner)
  let text =
    `Element ${view.key} of ${view.collectionId}\n` +
    fields([
      ['image', view.path === null ? 'none in LIBRARY/ (removed)' : `LIBRARY/${view.path}`],
      ['winner', winner],
      ...(view.codeDriven ? [['drawn by', `code${view.reason === null ? '' : `: ${view.reason}`}`] as const] : []),
    ]) +
    'Sources of the last generation, top first (the first wins):\n' +
    table(
      ['  source', 'name', 'sha256'],
      view.sources.map((source) => [`  ${source.id}`, source.name, source.sha256 ?? '']),
    )
  text += 'Files the image depends on, with the sources holding them (top first):\n'
  text +=
    view.files.length === 0
      ? '  none\n'
      : table(
          ['  file', 'held by'],
          view.files.map((file) => [`  ${file.path}`, file.providers.join(', ')]),
        )
  const vanilla = view.vanilla
  if (vanilla === null) {
    text += 'Drawn by the game alone: no collection of the same version has this element without packs\n'
  } else {
    const compared =
      vanilla.differentPixels === null || vanilla.pixels === null
        ? 'not compared (another size, or an image missing)'
        : `${vanilla.differentPixels} of ${vanilla.pixels} pixels differ`
    text += `Drawn by the game alone: ${vanilla.collectionId} "${vanilla.name}", LIBRARY/${vanilla.path}; ${compared}\n`
  }
  ctx.io.stdout(text)
}

async function assetCommand(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values } = parseCommand(args, ASSET_OPTIONS, ENVIRONMENT_USAGE)
  if (values.help) {
    ctx.io.stdout(ENVIRONMENT_USAGE)
    return EXIT_OK
  }
  const id = collectionOption(values.collection)
  const key = values.key
  if (key === undefined) throw new UsageError('missing --key <key>', ENVIRONMENT_USAGE)
  if (!isAssetKey(key)) {
    throw new UsageError(`--key: "${key}" is not an element key (<render>/<id>[#<variant>])`, ENVIRONMENT_USAGE)
  }
  return explained(ctx, 'environment asset', async () => {
    const root = await libraryFolder(ctx, values.library, ENVIRONMENT_USAGE)
    await openLibraryFolder(ctx, root)
    const view = await environmentAsset(root, id, key, { logger: cliLogger(ctx.io) })
    if (ctx.json || values.json) printJson(ctx.io, AssetSourcesViewSchema, view)
    else printAsset(ctx, view)
    return EXIT_OK
  })
}

// ---------------------------------------------------------------------------------------------
// elements

const clipText = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1)}…`)

function printElements(
  ctx: CommandContext,
  page: EnvironmentElements,
  origin: ElementOrigin | null,
  offset: number,
): void {
  const id = page.collectionId
  const where = page.namespace === null ? '' : ` in the namespace ${page.namespace}`
  const counts = originCountsText(page.counts)
  if (counts === 'none') {
    ctx.io.stdout(
      `No element of ${id}${where} in its last integrated generation (none before the first integration).\n`,
    )
    return
  }
  let text = `Elements of ${id}${where} by origin: ${counts}\n`
  const what = `${page.total} element(s)${origin === null ? '' : ` ${origin}`}`
  if (page.items.length === 0) {
    text += `${what}; none from --offset ${offset}.\n`
  } else {
    text +=
      `${what}; ${offset + 1} to ${offset + page.items.length}, sorted by key:\n` +
      table(
        ['  key', 'origin', 'mod', 'why'],
        page.items.map((item) => [
          `  ${item.key}`,
          item.origin,
          item.mod === null ? (item.namespace === 'minecraft' ? 'the game' : '') : `mod-${shortSha(item.mod)}`,
          clipText(
            [
              ...(item.failureCode === null ? [] : [`[${item.failureCode}]`]),
              ...(item.reason === null ? [] : [item.reason.replace(/\s+/g, ' ')]),
              ...(item.origin === 'environment' && item.winner !== null ? [`file won by ${item.winner}`] : []),
            ].join(' '),
            160,
          ),
        ]),
      )
    if (offset + page.items.length < page.total) text += `  More: --offset ${offset + page.items.length}\n`
  }
  ctx.io.stdout(text)
}

async function elementsCommand(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values } = parseCommand(args, ELEMENTS_OPTIONS, ENVIRONMENT_USAGE)
  if (values.help) {
    ctx.io.stdout(ENVIRONMENT_USAGE)
    return EXIT_OK
  }
  const id = collectionOption(values.collection)
  const namespace = values.namespace ?? null
  if (namespace !== null && !GameNamespaceSchema.safeParse(namespace).success) {
    throw new UsageError(
      `--namespace: "${namespace}" is not a namespace (lower-case letters, digits, ".", "_" and "-", as minecraft or a mod's id)`,
      ENVIRONMENT_USAGE,
    )
  }
  const originText = values.origin ?? null
  const origin = originText === null ? null : (ELEMENT_ORIGINS.find((item) => item === originText) ?? undefined)
  if (origin === undefined) {
    throw new UsageError(`--origin: "${originText}" is not one of ${ELEMENT_ORIGINS.join(', ')}`, ENVIRONMENT_USAGE)
  }
  const offset = values.offset === undefined ? 0 : numberOption('offset', values.offset, ENVIRONMENT_USAGE, true)
  const limit = values.limit === undefined ? DEFAULT_PAGE : numberOption('limit', values.limit, ENVIRONMENT_USAGE, true)
  if (limit < 1 || limit > MAX_PAGE) throw new UsageError(`--limit: 1 to ${MAX_PAGE}`, ENVIRONMENT_USAGE)
  return explained(
    ctx,
    'environment elements',
    async () => {
      const { root, access } = await openTarget(ctx, values.library, id)
      const page = await environmentElements(root, { collectionId: id, namespace, origin, offset, limit }, access)
      if (ctx.json || values.json) printJson(ctx.io, EnvironmentElementsSchema, page)
      else printElements(ctx, page, origin, offset)
      return EXIT_OK
    },
    id,
  )
}

// ---------------------------------------------------------------------------------------------
// diagnostics

async function diagnosticsCommand(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values } = parseCommand(args, SHOW_OPTIONS, ENVIRONMENT_USAGE)
  if (values.help) {
    ctx.io.stdout(ENVIRONMENT_USAGE)
    return EXIT_OK
  }
  const id = collectionOption(values.collection)
  return explained(
    ctx,
    'environment diagnostics',
    async () => {
      const { root, access } = await openTarget(ctx, values.library, id)
      const diagnostics = await environmentDiagnostics(root, { collectionId: id }, access)
      if (ctx.json || values.json) {
        printJson(ctx.io, EnvironmentDiagnosticsSchema, diagnostics)
        return EXIT_OK
      }
      // The report alone on stdout (to paste or redirect); where the logs are on stderr.
      ctx.io.stdout(diagnostics.text.endsWith('\n') ? diagnostics.text : `${diagnostics.text}\n`)
      ctx.io.stderr(
        diagnostics.logFolder === null
          ? `The game of this environment has not been launched yet: no log.\n`
          : `The game's logs: ${diagnostics.logFolder}\n`,
      )
      return EXIT_OK
    },
    id,
  )
}

// ---------------------------------------------------------------------------------------------

export async function environmentCommand(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const [sub, ...rest] = args
  if (sub === '--help' || sub === '-h') {
    ctx.io.stdout(ENVIRONMENT_USAGE)
    return EXIT_OK
  }
  if (sub === 'show') return showCommand(ctx, rest)
  if (sub === 'set') return setCommand(ctx, rest)
  if (sub === 'overrides') return overridesCommand(ctx, rest)
  if (sub === 'asset') return assetCommand(ctx, rest)
  if (sub === 'checks') return checksCommand(ctx, rest)
  if (sub === 'elements') return elementsCommand(ctx, rest)
  if (sub === 'diagnostics') return diagnosticsCommand(ctx, rest)
  throw new UsageError(sub === undefined ? 'missing sub-command' : `unknown sub-command "${sub}"`, ENVIRONMENT_USAGE)
}
