// `mas collection create|list|show|rename|duplicate|delete|regenerate` (wave 06, section 6.2): the
// collections of a library. The profile is validated at creation (supported version, resolution,
// categories, variants, languages, comparison thresholds); a frozen collection refuses every change
// with the engine's explanation. `regenerate` goes the update path (update.ts).
import {
  ASSET_CATEGORIES,
  CAMERA_PRESETS,
  CLI_OUTPUT_SCHEMA_VERSION,
  COLLECTION_KINDS,
  CollectionCreateSchema,
  CollectionDeleteSchema,
  CollectionDuplicateSchema,
  CollectionIdSchema,
  CollectionListSchema,
  type CollectionManifest,
  type CollectionProfile,
  CollectionProfileSchema,
  CollectionRenameSchema,
  CollectionShowSchema,
  COMPARE_LIMITS,
  ENTITY_SCALE_MODES,
  GLINT_MODES,
  MAX_CANVAS_SIZE,
  MAX_SIZES,
  MIN_CANVAS_SIZE,
  RENDER_TYPES,
  sortedSizes,
  TRACKS_LATEST_RELEASE,
  TROPICAL_FISH_MODES,
  type CollectionKind,
} from '@mas/contracts'
import {
  collectionFolder,
  collectionListOutput,
  collectionShowOutput,
  createCollection,
  defaultProfile,
  deleteCollection,
  describeCollectionDeletion,
  type CollectionDeletionFacts,
  duplicateCollection,
  isRenderingLine,
  openLibrary,
  profileErrors,
  readCollectionManifest,
  renameCollection,
  validateProfile,
} from '@mas/core'
import {
  choiceOption,
  clock,
  LIBRARY_OPTION,
  libraryFolder,
  listOption,
  numberOption,
  openLibraryFolder,
  warningsTo,
  yesNo,
} from './libraryShared.ts'
import {
  EXIT_FAILURE,
  EXIT_OK,
  fields,
  openServices,
  parseCommand,
  printJson,
  table,
  UsageError,
  type CommandContext,
} from './shared.ts'
import { regenerateCommand } from './update.ts'

export const COLLECTION_USAGE = `Usage: mas collection <create|list|show|rename|duplicate|delete|regenerate> [options]

  mas collection create <id> --type ${COLLECTION_KINDS.join('|')} --version <version> [--name <name>]
                        [--size 512 | --sizes 32,128,512] [--supersample 1|2|4] [--glint ${GLINT_MODES.join('|')}] [--padding <percent>]
                        [--kinds ${RENDER_TYPES.join(',')}] [--categories all|<category,...>]
                        [--cameras ${CAMERA_PRESETS.join(',')}] [--entity-scale ${ENTITY_SCALE_MODES.join('|')}]
                        [--include-babies] [--tropical-fish ${TROPICAL_FISH_MODES.join('|')}] [--languages en_us,fr_fr]
                        [--max-channel-delta 3] [--max-different-pixels 0.1] [--control-sample 2]
                        [--library <folder>] [--json]
      Creates an empty collection (revision 0) with its profile, validated first: a version the
      studio can render, ${MIN_CANVAS_SIZE} to ${MAX_CANVAS_SIZE} px, renders that each keep a category, languages,
      comparison thresholds (at most ${COMPARE_LIMITS.maxChannelDelta} per channel, ${COMPARE_LIMITS.maxDifferentPixelsPercent} % of the pixels). Options left out keep
      the default profile. --sizes names the sizes the collection is wanted at (at most ${String(MAX_SIZES)}):
      the game renders the largest, the render size, and exports derive the others from it.
      Its folder is collections/<name>, named after the display name (the
      id when --name is left out); refused when another collection or folder has it (case
      ignored), with a free name suggested. Its first generation is "mas update preview --collection <id>".
  mas collection list [--library <folder>] [--json]
      The collections of the library, with their kind, version, revision and staging area.
  mas collection show <id> [--library <folder>] [--json]
      collection.json, the profile, the elements of the index, the staging area and the history.
  mas collection rename <id> <name> [--library <folder>] [--json]
      Changes the display name and moves the folder to collections/<new name>; the id never
      changes. Refused on a frozen collection, when another collection or folder has that name
      (case ignored, a free name is suggested), or while a window or program keeps a file of the
      folder open (nothing is changed then). A cut rename is finished or undone at the next opening.
  mas collection duplicate <source> <new-id> [--name <name>] [--type <kind>] [--library <folder>] [--json]
      Copies a collection, file by file, into a new one (staging area and journals stay behind),
      in a folder named after its display name.
      The copy of a frozen collection stays frozen unless it becomes current or snapshot.
  mas collection delete <id> [--yes] [--library <folder>] [--json]
      Sends the folder of the collection to the Windows Recycle Bin, then removes it from the
      library (a frozen collection too). Without --yes, says what would be deleted, changes nothing
      and exits with 1. Refused while another program holds the collection or a transaction is open;
      nothing is ever deleted for good, and exports written elsewhere are not touched. A folder
      restored from the Recycle Bin is not listed by the library again.
  mas collection regenerate --collection <id> (--keys <key,...> | --category <category,...>)
                            [--accept-license-ownership] [--library <folder>] [--json]
      Renders the elements asked for again, with the version of the collection, into its staging
      area: then "mas update show", "accept|reject" and "integrate", as for an update.

  Categories: ${ASSET_CATEGORIES.join(', ')}.
  Every command first replays or undoes a transaction left open by an interruption (on stderr).
`

const CREATE_OPTIONS = {
  ...LIBRARY_OPTION,
  type: { type: 'string' },
  version: { type: 'string' },
  name: { type: 'string' },
  size: { type: 'string' },
  sizes: { type: 'string' },
  supersample: { type: 'string' },
  glint: { type: 'string' },
  padding: { type: 'string' },
  kinds: { type: 'string' },
  categories: { type: 'string' },
  cameras: { type: 'string' },
  'entity-scale': { type: 'string' },
  'include-babies': { type: 'boolean' },
  'tropical-fish': { type: 'string' },
  languages: { type: 'string' },
  'max-channel-delta': { type: 'string' },
  'max-different-pixels': { type: 'string' },
  'control-sample': { type: 'string' },
} as const

function collectionId(text: string, what: string): string {
  const parsed = CollectionIdSchema.safeParse(text)
  if (!parsed.success) {
    throw new UsageError(
      `${what} "${text}" is not a collection id: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`,
      COLLECTION_USAGE,
    )
  }
  return parsed.data
}

function kindOption(text: string): CollectionKind {
  return choiceOption('type', text, COLLECTION_KINDS, COLLECTION_USAGE)
}

function nameOption(text: string): string {
  const name = text.trim()
  if (name === '' || name.length > 200) throw new UsageError('a name holds 1 to 200 characters', COLLECTION_USAGE)
  return name
}

export type CreateValues = {
  readonly [K in keyof typeof CREATE_OPTIONS]?:
    ((typeof CREATE_OPTIONS)[K] extends { type: 'boolean' } ? boolean : string) | undefined
}

/** The default profile, with what the options change. The engine validates the result. */
export function profileFrom(kind: CollectionKind, values: CreateValues): unknown {
  const base = defaultProfile(kind)
  const render: Record<string, unknown> = { ...base.render }
  const include: Record<string, unknown> = { ...base.include }
  const compare: Record<string, unknown> = { ...base.compare }
  const profile: Record<string, unknown> = { ...base, render, include, compare }
  const usage = COLLECTION_USAGE
  if (values.size !== undefined) render['size'] = numberOption('size', values.size, usage, true)
  if (values.sizes !== undefined) {
    // The largest is the render size (D-153); one size is a collection of one size, without `sizes`.
    const sizes = sortedSizes(listOption(values.sizes).map((text) => numberOption('sizes', text, usage, true)))
    const largest = sizes.at(-1)
    if (largest === undefined) throw new UsageError('--sizes names no size', usage)
    if (values.size !== undefined && render['size'] !== largest) {
      throw new UsageError('--size is the largest of --sizes, the size the game renders: leave --size out', usage)
    }
    render['size'] = largest
    if (sizes.length > 1) profile['sizes'] = sizes
  }
  if (values.supersample !== undefined) {
    render['supersample'] = Number(choiceOption('supersample', values.supersample, ['1', '2', '4'], usage))
  }
  if (values.glint !== undefined) render['glint'] = choiceOption('glint', values.glint, GLINT_MODES, usage)
  if (values.padding !== undefined) render['paddingPercent'] = numberOption('padding', values.padding, usage)
  if (values.cameras !== undefined) {
    render['cameras'] = listOption(values.cameras).map((camera) =>
      choiceOption('cameras', camera, CAMERA_PRESETS, usage),
    )
  }
  if (values['entity-scale'] !== undefined) {
    render['entityScale'] = choiceOption('entity-scale', values['entity-scale'], ENTITY_SCALE_MODES, usage)
  }
  if (values.kinds !== undefined) {
    const kinds = listOption(values.kinds).map((kind) => choiceOption('kinds', kind, RENDER_TYPES, usage))
    if (kinds.length === 0) throw new UsageError('--kinds names no render', usage)
    for (const render of RENDER_TYPES) include[render] = kinds.includes(render)
  }
  if (values.categories !== undefined) {
    const categories = listOption(values.categories)
    include['categories'] =
      categories.length === 1 && categories[0] === 'all'
        ? 'all'
        : categories.map((category) => choiceOption('categories', category, ASSET_CATEGORIES, usage))
  }
  if (values['include-babies'] === true) include['includeBabies'] = true
  if (values['tropical-fish'] !== undefined) {
    include['tropicalFish'] = choiceOption('tropical-fish', values['tropical-fish'], TROPICAL_FISH_MODES, usage)
  }
  if (values.languages !== undefined) profile['languages'] = listOption(values.languages)
  if (values['max-channel-delta'] !== undefined) {
    compare['maxChannelDelta'] = numberOption('max-channel-delta', values['max-channel-delta'], usage, true)
  }
  if (values['max-different-pixels'] !== undefined) {
    compare['maxDifferentPixelsPercent'] = numberOption('max-different-pixels', values['max-different-pixels'], usage)
  }
  if (values['control-sample'] !== undefined) {
    compare['controlSamplePercent'] = numberOption('control-sample', values['control-sample'], usage)
  }
  return profile
}

function describeProfile(profile: CollectionProfile): string {
  const { render, include, compare } = profile
  const renders = RENDER_TYPES.filter((type) => include[type])
  const categories = include.categories === 'all' ? 'all' : include.categories.join(', ')
  return fields([
    [
      'Render',
      `${render.size} px, supersample ${render.supersample}, glint ${render.glint}, padding ${render.paddingPercent} %`,
    ],
    ...(profile.sizes === undefined
      ? []
      : [
          ['Sizes', `${profile.sizes.join(', ')} px; the largest rendered, the others derived by exports`] as [
            string,
            string,
          ],
        ]),
    ['Renders', `${renders.join(', ')}; categories ${categories}`],
    [
      'Entities',
      `cameras ${render.cameras.join(', ')}, scale ${render.entityScale}, babies ${yesNo(include.includeBabies)}, tropical fish ${include.tropicalFish}`,
    ],
    ['Languages', profile.languages.join(', ')],
    // Wave U6A (D-210): top first; the detail is `mas environment show`.
    [
      'Resource packs',
      profile.resourcePacks.length === 0
        ? 'none, the game alone'
        : `${profile.resourcePacks.map((ref) => `${ref.name} (pack-${ref.sha256.slice(0, 12)}${ref.allowIncompatible ? ', accepted' : ''})`).join(', ')}, top first`,
    ],
    // Wave U6B (D-219): a set, only when there are some (a collection without mods prints as before).
    ...(profile.mods === undefined || profile.mods.length === 0
      ? []
      : [
          [
            'Mods',
            `${profile.mods.map((ref) => `${ref.name} (mod-${ref.sha256.slice(0, 12)})`).join(', ')}; ${profile.modLoader === 'neoforge' ? 'NeoForge' : 'Fabric Loader'} orders them`,
          ] as [string, string],
        ]),
    [
      'Comparison',
      `at most ${compare.maxChannelDelta} per channel, ${compare.maxDifferentPixelsPercent} % of the pixels; control sample ${compare.controlSamplePercent} %`,
    ],
  ])
}

function describeManifest(manifest: CollectionManifest, dir: string): string {
  const tracks =
    manifest.tracks === TRACKS_LATEST_RELEASE ? 'follows the latest release' : `fixed at ${manifest.tracks}`
  const last = manifest.lastGeneration
  return fields([
    ['Name', manifest.name],
    ['Kind', `${manifest.kind} (${tracks})`],
    ['Version', manifest.minecraftVersion],
    ['Revision', String(manifest.revision)],
    ['Frozen', manifest.frozen ? 'yes (read and verify only)' : 'no'],
    ['Created', manifest.createdAt],
    ['Last integration', last === null ? 'none yet' : `${last.at} (${last.report})`],
    ['Folder', dir],
  ])
}

// ---------------------------------------------------------------------------------------------

async function create(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values, positionals } = parseCommand(args, CREATE_OPTIONS, COLLECTION_USAGE, {
    min: 1,
    max: 1,
    names: 'collection id',
  })
  if (values.help) {
    ctx.io.stdout(COLLECTION_USAGE)
    return EXIT_OK
  }
  const id = collectionId(positionals[0] ?? '', 'the id')
  if (values.type === undefined)
    throw new UsageError(`--type is required (${COLLECTION_KINDS.join(', ')})`, COLLECTION_USAGE)
  const kind = kindOption(values.type)
  const version = values.version?.trim()
  if (version === undefined || version === '') throw new UsageError('--version is required', COLLECTION_USAGE)
  const name = values.name === undefined ? id : nameOption(values.name)
  const profile = profileFrom(kind, values)

  const root = await libraryFolder(ctx, values.library, COLLECTION_USAGE)
  await openLibraryFolder(ctx, root)
  const services = await openServices(ctx)
  const problems = validateProfile(profile, {
    minecraftVersion: version,
    supportedVersions: services.agents.supportedVersions(),
  })
  const errors = profileErrors(problems)
  if (errors.length > 0) {
    ctx.io.stderr(
      `mas collection create: the profile of "${id}" is not valid, nothing was created:\n` +
        errors.map((problem) => `  ${problem.field}: ${problem.message}\n`).join(''),
    )
    return EXIT_FAILURE
  }
  const warnings = problems
    .filter((problem) => problem.severity === 'warning')
    .map((problem) => ({ field: problem.field, message: problem.message }))
  for (const warning of warnings) ctx.io.stderr(`warning: ${warning.field}: ${warning.message}\n`)

  const manifest = await createCollection(
    root,
    { id, name, kind, minecraftVersion: version, profile: CollectionProfileSchema.parse(profile) },
    { now: clock(ctx), onWarning: warningsTo(ctx) },
  )
  const dir = collectionFolder(await openLibrary(root), id)
  if (ctx.json || values.json) {
    printJson(ctx.io, CollectionCreateSchema, {
      schema: CLI_OUTPUT_SCHEMA_VERSION,
      library: root,
      dir,
      collection: manifest,
      warnings,
    })
    return EXIT_OK
  }
  ctx.io.stdout(
    `Collection ${id} created in the folder ${dir} (revision 0, nothing rendered yet).\n${describeManifest(manifest, dir)}` +
      `Profile\n${describeProfile(manifest.profile)}` +
      `Next: mas update preview --collection ${id}\n`,
  )
  return EXIT_OK
}

async function list(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values } = parseCommand(args, LIBRARY_OPTION, COLLECTION_USAGE)
  if (values.help) {
    ctx.io.stdout(COLLECTION_USAGE)
    return EXIT_OK
  }
  const root = await libraryFolder(ctx, values.library, COLLECTION_USAGE)
  const listing = await openLibraryFolder(ctx, root)
  const output = collectionListOutput(root, listing)
  const { collections } = output
  if (ctx.json || values.json) {
    printJson(ctx.io, CollectionListSchema, output)
    return EXIT_OK
  }
  let text = `Library: ${root}\n`
  if (collections.length === 0) {
    text += 'No collection yet: mas collection create <id> --type current --version <version>\n'
  } else {
    text += `\n${table(
      ['ID', 'KIND', 'VERSION', 'REVISION', 'FROZEN', 'STAGED', 'NAME'],
      collections.map((c) => [
        c.id,
        c.kind,
        c.minecraftVersion ?? '?',
        c.revision === null ? '?' : String(c.revision),
        yesNo(c.frozen),
        c.staged.length === 0 ? '-' : c.staged.join(', '),
        c.name ?? '?',
      ]),
    )}`
    for (const c of collections) {
      if (c.problem !== null) text += `  ${c.id}: ${c.problem}\n`
      if (c.transactionOpen) text += `  ${c.id}: a transaction is still open\n`
    }
  }
  if (listing.orphans.length > 0) {
    text += `\nFolders that library.json does not list (never deleted): ${listing.orphans.join(', ')}\n`
  }
  ctx.io.stdout(text)
  return EXIT_OK
}

async function show(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values, positionals } = parseCommand(args, LIBRARY_OPTION, COLLECTION_USAGE, {
    min: 1,
    max: 1,
    names: 'collection id',
  })
  if (values.help) {
    ctx.io.stdout(COLLECTION_USAGE)
    return EXIT_OK
  }
  const id = positionals[0] ?? ''
  const root = await libraryFolder(ctx, values.library, COLLECTION_USAGE)
  const listing = await openLibraryFolder(ctx, root)
  const dir = collectionFolder(await openLibrary(root), id)
  const summary = listing.collections.find((collection) => collection.id === id)
  const output = await collectionShowOutput(root, dir, summary)
  if (ctx.json || values.json) {
    printJson(ctx.io, CollectionShowSchema, output)
    return EXIT_OK
  }
  const { collection: manifest, elements, staged, transactionOpen } = output
  const { total, recent, environmentChanges } = output.history
  // Wave U7 (D-239): under a rendering line, the environment changes since the previous one.
  const changesOf = new Map(environmentChanges.map((change) => [`${change.at} ${change.revision}`, change.changes]))
  let text = `Collection ${id}\n${describeManifest(manifest, dir)}`
  text += fields([
    ['Elements', elements === null ? 'none yet (no index)' : `${elements.active} active, ${elements.removed} removed`],
    ['Staging area', staged.length === 0 ? 'empty' : `${staged.join(', ')} (mas update show --collection ${id})`],
    ['Transaction', transactionOpen ? 'one is still open' : 'none open'],
  ])
  text += `Profile\n${describeProfile(manifest.profile)}`
  text += `History (${recent.length === total ? total : `last ${recent.length} of ${total}`})\n`
  if (recent.length === 0) text += '  nothing yet\n'
  for (const entry of recent) {
    text += `  ${entry.at}  ${entry.operation}  r${entry.revision}  ${entry.minecraftVersion}  ${entry.summary}\n`
    const changes = isRenderingLine(entry) ? changesOf.get(`${entry.at} ${entry.revision}`) : undefined
    for (const change of changes ?? []) {
      text += `      environment changed since the previous rendering (${change.at}): ${change.summary}\n`
    }
  }
  ctx.io.stdout(text)
  return EXIT_OK
}

async function rename(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values, positionals } = parseCommand(args, LIBRARY_OPTION, COLLECTION_USAGE, {
    min: 2,
    max: 2,
    names: 'collection id and new name',
  })
  if (values.help) {
    ctx.io.stdout(COLLECTION_USAGE)
    return EXIT_OK
  }
  const id = positionals[0] ?? ''
  const name = nameOption(positionals[1] ?? '')
  const root = await libraryFolder(ctx, values.library, COLLECTION_USAGE)
  await openLibraryFolder(ctx, root)
  const before = await readCollectionManifest(collectionFolder(await openLibrary(root), id))
  const renamed = await renameCollection(root, id, name, { now: clock(ctx), onWarning: warningsTo(ctx) })
  if (ctx.json || values.json) {
    printJson(ctx.io, CollectionRenameSchema, {
      schema: CLI_OUTPUT_SCHEMA_VERSION,
      library: root,
      previousName: before.name,
      previousPath: renamed.previousPath,
      path: renamed.path,
      collection: renamed.manifest,
    })
    return EXIT_OK
  }
  const folder =
    renamed.path === renamed.previousPath
      ? `folder unchanged: ${renamed.path}`
      : `folder moved: ${renamed.previousPath} → ${renamed.path}`
  ctx.io.stdout(`Collection ${id} renamed: "${before.name}" → "${renamed.manifest.name}" (id unchanged, ${folder}).\n`)
  return EXIT_OK
}

async function duplicate(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values, positionals } = parseCommand(
    args,
    { ...LIBRARY_OPTION, name: { type: 'string' }, type: { type: 'string' } },
    COLLECTION_USAGE,
    { min: 2, max: 2, names: 'source collection and new id' },
  )
  if (values.help) {
    ctx.io.stdout(COLLECTION_USAGE)
    return EXIT_OK
  }
  const source = positionals[0] ?? ''
  const id = collectionId(positionals[1] ?? '', 'the new id')
  const name = values.name === undefined ? id : nameOption(values.name)
  const kind = values.type === undefined ? undefined : kindOption(values.type)
  const root = await libraryFolder(ctx, values.library, COLLECTION_USAGE)
  await openLibraryFolder(ctx, root)
  const manifest = await duplicateCollection(
    root,
    source,
    { id, name, ...(kind === undefined ? {} : { kind }) },
    { now: clock(ctx), onWarning: warningsTo(ctx) },
  )
  const dir = collectionFolder(await openLibrary(root), id)
  if (ctx.json || values.json) {
    printJson(ctx.io, CollectionDuplicateSchema, {
      schema: CLI_OUTPUT_SCHEMA_VERSION,
      library: root,
      source,
      dir,
      collection: manifest,
    })
    return EXIT_OK
  }
  ctx.io.stdout(
    `Collection ${source} copied to ${id} in the folder ${dir} (${manifest.kind}, revision ${manifest.revision}${manifest.frozen ? ', frozen' : ''}).\n` +
      describeManifest(manifest, dir),
  )
  return EXIT_OK
}

/** The output of `delete --json` (D-243), before (`deleted: false`) or after the deletion. */
function deleteOutput(root: string, facts: CollectionDeletionFacts, deleted: boolean) {
  const { folder, ...collection } = facts
  return { schema: CLI_OUTPUT_SCHEMA_VERSION, library: root, deleted, collection, folder } as const
}

/** `name (id)`, or the id alone when collection.json cannot be read or names it the same. */
function namedCollection(facts: CollectionDeletionFacts): string {
  return facts.name === null || facts.name === facts.id ? facts.id : `"${facts.name}" (${facts.id})`
}

async function remove(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values, positionals } = parseCommand(
    args,
    { ...LIBRARY_OPTION, yes: { type: 'boolean', default: false } },
    COLLECTION_USAGE,
    { min: 1, max: 1, names: 'collection id' },
  )
  if (values.help) {
    ctx.io.stdout(COLLECTION_USAGE)
    return EXIT_OK
  }
  const id = positionals[0] ?? ''
  const json = ctx.json || values.json
  const root = await libraryFolder(ctx, values.library, COLLECTION_USAGE)
  await openLibraryFolder(ctx, root)
  if (!values.yes) {
    const facts = await describeCollectionDeletion(root, id, { onWarning: warningsTo(ctx) })
    if (json) printJson(ctx.io, CollectionDeleteSchema, deleteOutput(root, facts, false))
    else {
      const what = [
        facts.kind,
        facts.minecraftVersion === null ? null : `Minecraft ${facts.minecraftVersion}`,
        facts.revision === null ? null : `revision ${facts.revision}`,
        facts.frozen === true ? 'frozen' : null,
        facts.elements === null ? null : `${facts.elements} element(s)`,
      ].filter((part) => part !== null)
      ctx.io.stdout(
        facts.folder === 'missing'
          ? `Would remove the collection ${namedCollection(facts)} from the library: its folder ${facts.path} is ` +
              'already missing, so nothing goes to the Recycle Bin.\n'
          : `Would send the folder ${facts.path} of the collection ${namedCollection(facts)} (${what.join(', ')}) ` +
              `to the Windows Recycle Bin, then remove the collection from the library.\n` +
              `  Folder: ${facts.dir}\n` +
              '  It can be restored from the Recycle Bin, but the library does not list a restored folder again.\n' +
              '  Exports written elsewhere are not touched.\n',
      )
    }
    ctx.io.stderr(
      `mas collection delete: nothing was changed; run it again with --yes to delete it ` +
        `(mas collection delete ${id} --yes)\n`,
    )
    return EXIT_FAILURE
  }
  const deleted = await deleteCollection(root, id, {
    confirm: true,
    onWarning: warningsTo(ctx),
    ...(ctx.deps.recycle === undefined ? {} : { recycle: ctx.deps.recycle }),
  })
  if (json) {
    printJson(ctx.io, CollectionDeleteSchema, deleteOutput(root, deleted, true))
    return EXIT_OK
  }
  ctx.io.stdout(
    deleted.folder === 'recycle-bin'
      ? `Collection ${namedCollection(deleted)} deleted: its folder ${deleted.path} is in the Windows Recycle Bin, ` +
          'and the library no longer lists it. Exports written elsewhere were not touched.\n'
      : `Collection ${namedCollection(deleted)} deleted: its folder ${deleted.path} was already missing; the ` +
          'library no longer lists it.\n',
  )
  return EXIT_OK
}

export async function collectionCommand(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const [sub, ...rest] = args
  if (sub === '--help' || sub === '-h') {
    ctx.io.stdout(COLLECTION_USAGE)
    return EXIT_OK
  }
  if (sub === 'create') return create(ctx, rest)
  if (sub === 'list') return list(ctx, rest)
  if (sub === 'show') return show(ctx, rest)
  if (sub === 'rename') return rename(ctx, rest)
  if (sub === 'duplicate') return duplicate(ctx, rest)
  if (sub === 'delete') return remove(ctx, rest)
  if (sub === 'regenerate') return regenerateCommand(ctx, rest)
  throw new UsageError(sub === undefined ? 'missing sub-command' : `unknown sub-command "${sub}"`, COLLECTION_USAGE)
}
