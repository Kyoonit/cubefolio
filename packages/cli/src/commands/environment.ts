// `mas environment show|set|overrides|asset` (wave U6A, D-210, D-216, D-218): the resource packs a
// collection renders with, over the engine's workflow (workflows/environment.ts). `set` changes the
// collection only with --yes (I-6) and says first what would change: when the packs or their order
// change, the next generation or update renders every element again; an acceptance alone (a standing
// permission, D-216) renders nothing again. A refusal (frozen, staged, a pack missing, refused by the
// version or not accepted) is printed with its code and what to do; nothing is written then.
import {
  AssetSourceIdSchema,
  AssetSourcesViewSchema,
  CollectionIdSchema,
  EnvironmentOverridesSchema,
  EnvironmentViewSchema,
  GAME_SOURCE_ID,
  isAssetKey,
  MAX_RESOURCE_PACKS,
  packFormatText,
  type AssetSource,
  type AssetSourcesView,
  type CollectionManifest,
  type EnvironmentOverrides,
  type EnvironmentView,
  type ResourcePackRef,
} from '@mas/contracts'
import {
  collectionFolder,
  environmentAsset,
  environmentHistoryParams,
  environmentOverrides,
  environmentView,
  openLibrary,
  readCollectionManifest,
  resolveEnvironment,
  setEnvironment,
  type EnvironmentAccess,
  type PackStore,
} from '@mas/core'
import {
  compatibilityText,
  environmentInstance,
  explainEnvironmentError,
  installedClientJar,
  packStoreOf,
  shortSha,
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
  parseCommand,
  printJson,
  table,
  UsageError,
  type CommandContext,
} from './shared.ts'

export const ENVIRONMENT_USAGE = `Usage: mas environment <show|set|overrides|asset> --collection <id> [options]

  mas environment show --collection <id> [--library <folder>] [--json]
      The environment of a collection: the pack format of its version, its resource packs top first
      (the first wins) with their compatibility, the packs kept that it does not use, whether it can
      change now, the instance its game runs in, what the integrated images were drawn with, and per
      source the elements it wins and the files it holds.
  mas environment set --collection <id> --packs <sha256>[:accept],... [--yes] [--library <folder>] [--json]
      Sets the resource packs of the collection, top first. A pack is named by its SHA-256 or its
      first digits (8 at least; "pack-<12 hex>" too, as mas packs list shows). ":accept" loads a pack
      that a version's game says was made for another version (partial): required for such a pack,
      and allowed on any pack, for a later version (an update) that would call it partial. "--packs
      none" leaves the game alone. Without --yes, says what would change, changes nothing and exits
      with 1. Refused on a frozen collection, while images wait in its staging area, for a pack not
      kept, one the version cannot use, a partial one not accepted, or beyond the version's limit (one
      pack in 1.6.x, none before 1.6.1, ${MAX_RESOURCE_PACKS} at most). When the packs or their order change, the
      next generation or update renders every element again, then compares each image; an acceptance
      alone renders nothing again.
  mas environment overrides --collection <id> [--source <source id>] [--offset 0] [--limit 50]
                            [--library <folder>] [--json]
      The integrated elements whose image depends on a file a pack holds (or the source given:
      pack-<12 hex>, minecraft), sorted by key, one page (limit 1 to 500).
  mas environment asset --collection <id> --key <key> [--library <folder>] [--json]
      The sources of one element: each file its image depends on and the sources holding it (top
      first), the winner, and the same element drawn by the game alone in another collection of the
      same version, compared pixel by pixel.

  The packs kept: mas packs list; a new one: mas packs import <zip or folder>.
  Exit codes: 0 done, 1 refused or failed (or not confirmed), 2 usage.
`

const SHOW_OPTIONS = { ...LIBRARY_OPTION, collection: { type: 'string' } } as const
const SET_OPTIONS = { ...SHOW_OPTIONS, packs: { type: 'string' }, yes: { type: 'boolean', default: false } } as const
const OVERRIDES_OPTIONS = {
  ...SHOW_OPTIONS,
  source: { type: 'string' },
  offset: { type: 'string' },
  limit: { type: 'string' },
} as const
const ASSET_OPTIONS = { ...SHOW_OPTIONS, key: { type: 'string' } } as const

const DEFAULT_PAGE = 50
const MAX_PAGE = 500
/** Digits of a SHA-256 enough to name a pack in --packs. */
const MIN_SHA_DIGITS = 8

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
  readonly access: EnvironmentAccess
}

/**
 * The library (its interrupted transactions recovered first), the collection, and what only the
 * command line knows of its environment: the pack store, the client jar when the version is installed,
 * the instance. `busy` stays false: the command line runs no other operation on the collection, and
 * the collection's lock refuses a change while another process writes it.
 */
async function openTarget(ctx: CommandContext, libraryOption: string | undefined, id: string): Promise<Target> {
  const root = await libraryFolder(ctx, libraryOption, ENVIRONMENT_USAGE)
  await openLibraryFolder(ctx, root)
  const manifest = await readCollectionManifest(collectionFolder(await openLibrary(root), id))
  const { dataDir } = await locations(ctx.deps)
  const logger = cliLogger(ctx.io)
  const store = packStoreOf(dataDir, logger)
  const version = manifest.minecraftVersion
  const access: EnvironmentAccess = {
    store,
    clientJar: await installedClientJar(dataDir, version),
    busy: false,
    instance: (refs) => environmentInstance(dataDir, version, refs),
    logger,
  }
  return { root, manifest, store, access }
}

/** Runs a sub-command; an error of environments is printed with its code and advice (exit 1). */
async function explained(ctx: CommandContext, label: string, work: () => Promise<number>): Promise<number> {
  try {
    return await work()
  } catch (error) {
    const text = explainEnvironmentError(error, describeError(error))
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
          ? 'the first generation, with the packs below'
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
  ctx.io.stdout(text)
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
  return explained(ctx, 'environment show', async () => {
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
    return EXIT_OK
  })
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

async function setCommand(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values } = parseCommand(args, SET_OPTIONS, ENVIRONMENT_USAGE)
  if (values.help) {
    ctx.io.stdout(ENVIRONMENT_USAGE)
    return EXIT_OK
  }
  const id = collectionOption(values.collection)
  if (values.packs === undefined) {
    throw new UsageError('missing --packs <sha256>[:accept],... (none for the game alone)', ENVIRONMENT_USAGE)
  }
  const items = packItems(values.packs)
  const json = ctx.json || values.json
  return explained(ctx, 'environment set', async () => {
    const { root, manifest, store, access } = await openTarget(ctx, values.library, id)
    const refs = await packRefs(items, store, manifest)
    const before = manifest.profile.resourcePacks
    const command = `mas environment set --collection ${id} --packs ${refs.length === 0 ? 'none' : items.map((item) => item.given).join(',')} --yes`

    if (sameRefs(before, refs)) {
      const view = await environmentView(root, id, access)
      if (json) printJson(ctx.io, EnvironmentViewSchema, view)
      else printView(ctx, view, `Nothing to change: ${id} already renders with these packs.`)
      return EXIT_OK
    }

    if (!values.yes) {
      const view = await environmentView(root, id, access)
      const change = environmentHistoryParams(before, refs)
      let text =
        `Would set the resource packs of ${id} (${manifest.minecraftVersion}) to, top first (the first wins):\n` +
        plannedLines(refs, view) +
        fields([
          ['now', before.length === 0 ? 'none: the game alone' : before.map((ref) => ref.name).join(', ')],
          ['change', `${change.added} added, ${change.removed} removed, ${change.moved} moved`],
          [
            'then',
            samePacks(before, refs)
              ? ACCEPTANCE_ONLY
              : 'the next generation or update renders every element again, then compares each image with LIBRARY/',
          ],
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
  })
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
      `--source: "${source}" is not a source id (pack-<12 hex> or ${GAME_SOURCE_ID})`,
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
  throw new UsageError(sub === undefined ? 'missing sub-command' : `unknown sub-command "${sub}"`, ENVIRONMENT_USAGE)
}
