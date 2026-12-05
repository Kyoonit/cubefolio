// `mas mods list|import` (wave U6B, D-220; wave U6C, D-229, D-230): the Fabric and NeoForge mods kept
// under <data>/environments/mods/, one jar and one record per SHA-256, never deleted. A jar is untrusted input: checked whole and kept byte
// for byte, its nested jars extracted (the engine's mod store, environments/modStore.ts). Several jars
// per import, each kept or refused on its own; a refusal says its code and what to do. Nothing is
// downloaded, ever (D-37): a missing dependency is the user's own import.
import path from 'node:path'
import {
  MAX_MOD_IMPORT_FILES,
  ModImportSchema,
  ModsListSchema,
  type FabricModRecord,
  type ModDependencyMap,
  type ModImport,
  type ModRecord,
  type NeoForgeDependency,
  type NeoForgeModRecord,
} from '@mas/contracts'
import { showInvisible } from '@mas/core'
import { modImportAdvice, modStoreOf, shortSha, withAdvice } from './environmentShared.ts'
import { Interrupts } from './game.ts'
import {
  cliLogger,
  EXIT_FAILURE,
  EXIT_OK,
  fields,
  formatBytes,
  locations,
  parseCommand,
  printJson,
  UsageError,
  type CommandContext,
} from './shared.ts'

export const MODS_USAGE = `Usage: mas mods <list|import> [options]

  mas mods list [--json]
      The Fabric and NeoForge mods kept in the data folder (<data>/environments/mods/), newest import
      first: name, loader, id and version, SHA-256, file, size, what fabric.mod.json or
      neoforge.mods.toml declares (dependencies, nested jars), the Java its classes need, the namespaces
      of its textures and models, and whether it was approved to run. Exits with 1 when a record cannot
      be read (it is named on stderr).
  mas mods import <jar>... [--json]
      Checks each jar (${MAX_MOD_IMPORT_FILES} at most) and keeps it by its SHA-256, byte for byte, with the
      jars it nests. A jar is untrusted input: links, encrypted or unsafe entries, files beyond the limits,
      a missing or unreadable fabric.mod.json or META-INF/neoforge.mods.toml are refused, with a code in
      brackets; a jar with both is refused (several-loaders), and a Forge mod (META-INF/mods.toml) is
      recognised and refused (Forge is not supported). Each jar is kept or refused on its own; a jar
      already kept is not written again. Ctrl+C cancels the jars not done yet. Mods are never deleted,
      and never downloaded: import the dependencies yourself.

  Then: mas environment set --collection <id> --mod <sha256> ... --yes
  A mod runs its own code with your rights when the game is launched: it is approved by
  mas environment set --yes, after a warning, before its first launch.
  Exit codes: 0 every jar kept, 1 a jar refused or a record unreadable, 2 usage, 130/143 interrupted.
`

const LIST_OPTIONS = {} as const
const IMPORT_OPTIONS = {} as const

/** `id predicate or predicate`, by dependency, or "none"; a predicate as the jar gives it, escaped. */
function dependencyText(map: ModDependencyMap): string {
  const items = Object.entries(map).map(([id, predicates]) => `${id} ${showInvisible(predicates.join(' or '))}`)
  return items.length === 0 ? 'none' : items.join(', ')
}

/**
 * A Maven version range as maven-artifact reads it (contracts `NeoForgeDependencySchema`): `''` has no
 * restriction and matches no version; a blank one (FancyModLoader's default ` `) matches any; others escaped.
 */
export function versionRangeText(range: string): string {
  if (range === '') return 'no version'
  return range.trim() === '' ? 'any version' : showInvisible(range)
}

/** A NeoForge dependency: `id range (type[, ordering][, side])`, defaults left out, range escaped. */
function neoforgeDependencyText(dependency: NeoForgeDependency): string {
  const range = versionRangeText(dependency.versionRange)
  const how = [
    dependency.type,
    ...(dependency.ordering === 'NONE' ? [] : [`loads ${dependency.ordering.toLowerCase()} it`]),
    ...(dependency.side === 'BOTH' ? [] : [`${dependency.side.toLowerCase()} side`]),
  ]
  return `${dependency.modId} ${range} (${how.join(', ')})`
}

/** What fabric.mod.json declares, as field lines (wave U6B, unchanged). */
function fabricFields(mod: FabricModRecord): (readonly [string, string])[] {
  const { fabric } = mod
  const containers = mod.nested.filter((nested) => nested.fabric !== null).length
  return [
    ['loader', 'Fabric (fabric.mod.json)'],
    ['mod', `${fabric.id} ${showInvisible(fabric.version)}${fabric.environment === 'server' ? ' (servers only)' : ''}`],
    ['sha256', mod.sha256],
    ['source id', `mod-${shortSha(mod.sha256)}`],
    ['file', `${showInvisible(mod.fileName)}, ${mod.files} files, ${formatBytes(mod.bytes)}`],
    ['depends', dependencyText(fabric.depends)],
    ...(Object.keys(fabric.recommends).length === 0
      ? []
      : [['recommends', dependencyText(fabric.recommends)] as const]),
    ...(Object.keys(fabric.breaks).length === 0 ? [] : [['breaks', dependencyText(fabric.breaks)] as const]),
    ...(Object.keys(fabric.conflicts).length === 0 ? [] : [['conflicts', dependencyText(fabric.conflicts)] as const]),
    ...(fabric.provides.length === 0 ? [] : [['provides', fabric.provides.join(', ')] as const]),
    [
      'nested jars',
      mod.nested.length === 0
        ? 'none'
        : `${mod.nested.length} (${containers} Fabric mod${containers === 1 ? '' : 's'}: ${
            mod.nested.flatMap((nested) => (nested.fabric === null ? [] : [nested.fabric.id])).join(', ') || 'none'
          })`,
    ],
  ]
}

/**
 * What neoforge.mods.toml declares (wave U6C, D-230), as field lines: the language loader and its range,
 * the licence, every `[[mods]]` entry with its id and version (`modIdOf`/`modVersionOf` name the first),
 * the dependencies of each, and the Jar-in-Jar jars, mods and plain libraries.
 */
function neoforgeFields(mod: NeoForgeModRecord): (readonly [string, string])[] {
  const { neoforge } = mod
  const license = neoforge.license === null ? '' : `, license ${showInvisible(neoforge.license)}`
  const dependencies = neoforge.mods.flatMap((entry) =>
    entry.dependencies.map((dependency) =>
      neoforge.mods.length === 1
        ? neoforgeDependencyText(dependency)
        : `${entry.modId}: ${neoforgeDependencyText(dependency)}`,
    ),
  )
  const nestedMods = mod.nested.flatMap((nested) =>
    nested.neoforge === null || nested.neoforge === undefined ? [] : nested.neoforge.mods.map((entry) => entry.modId),
  )
  const libraries = mod.nested.filter((nested) => nested.neoforge === null || nested.neoforge === undefined).length
  return [
    [
      'loader',
      `NeoForge (neoforge.mods.toml, ${showInvisible(neoforge.modLoader)} ${versionRangeText(neoforge.loaderVersion)}${license})`,
    ],
    ...neoforge.mods.map(
      (entry, index) => [index === 0 ? 'mod' : 'also', `${entry.modId} ${showInvisible(entry.version)}`] as const,
    ),
    ['sha256', mod.sha256],
    ['source id', `mod-${shortSha(mod.sha256)}`],
    ['file', `${showInvisible(mod.fileName)}, ${mod.files} files, ${formatBytes(mod.bytes)}`],
    ...(dependencies.length === 0
      ? [['depends', 'none'] as const]
      : dependencies.map((text, index) => [index === 0 ? 'depends' : '', text] as const)),
    ...(neoforge.mixins + neoforge.accessTransformers === 0
      ? []
      : [
          [
            'code changes',
            `${neoforge.mixins} mixin configuration${neoforge.mixins === 1 ? '' : 's'}, ${neoforge.accessTransformers} access transformer${neoforge.accessTransformers === 1 ? '' : 's'}`,
          ] as const,
        ]),
    [
      'nested jars',
      mod.nested.length === 0
        ? 'none'
        : `${mod.nested.length} by Jar-in-Jar (${nestedMods.length} NeoForge mod${nestedMods.length === 1 ? '' : 's'}${
            nestedMods.length === 0 ? '' : `: ${nestedMods.join(', ')}`
          }; ${libraries} librar${libraries === 1 ? 'y' : 'ies'})`,
    ],
  ]
}

/**
 * One mod as field lines: what the list and the import print. What the jar gives is printed with its
 * bidirectional and invisible characters escaped (showInvisible, U6B review): a version, a predicate, a
 * class path, and a name, file or description of a record kept before the import removed them. Wave
 * U6C: the loader first, then what its descriptor declares.
 */
export function modLines(mod: ModRecord): string {
  const rawDescription = mod.loader === 'fabric' ? mod.fabric.description : (mod.neoforge.mods[0]?.description ?? '')
  const description = showInvisible(rawDescription.replace(/\s+/g, ' ').trim())
  return fields(
    [
      ...(mod.loader === 'fabric' ? fabricFields(mod) : neoforgeFields(mod)),
      [
        'classes',
        mod.classVersion === null
          ? 'none'
          : `need Java ${mod.classVersion.java} (class file ${mod.classVersion.classMajor}, ${showInvisible(mod.classVersion.file)})`,
      ],
      [
        'assets',
        mod.assetNamespaces.length === 0 ? 'none' : `textures and models of ${mod.assetNamespaces.join(', ')}`,
      ],
      ['imported', mod.importedAt],
      [
        'approved',
        mod.approvedAt === null ? 'not yet: approved by mas environment set --yes, after a warning' : mod.approvedAt,
      ],
      ...(description === '' ? [] : [['description', description] as const]),
    ],
    '    ',
  )
}

/** `2 Fabric mods`, `1 NeoForge mod`, `3 mods (2 Fabric, 1 NeoForge)`: the mods kept, by loader. */
function keptText(mods: readonly ModRecord[]): string {
  const plural = (count: number) => (count === 1 ? '' : 's')
  const fabric = mods.filter((mod) => mod.loader === 'fabric').length
  const neoforge = mods.length - fabric
  if (neoforge === 0) return `${fabric} Fabric mod${plural(fabric)}`
  if (fabric === 0) return `${neoforge} NeoForge mod${plural(neoforge)}`
  return `${mods.length} mods (${fabric} Fabric, ${neoforge} NeoForge)`
}

async function listCommand(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values } = parseCommand(args, LIST_OPTIONS, MODS_USAGE)
  if (values.help) {
    ctx.io.stdout(MODS_USAGE)
    return EXIT_OK
  }
  const { dataDir } = await locations(ctx.deps)
  // No logger: the problems are printed below, once.
  const store = modStoreOf(dataDir)
  const { mods, problems } = await store.list()
  if (ctx.json || values.json) {
    printJson(ctx.io, ModsListSchema, { mods })
  } else if (mods.length === 0) {
    ctx.io.stdout(
      `No mod is kept yet in ${store.dir}${problems.length === 0 ? '' : ' that can be read'}.\n` +
        '  Import one (Fabric or NeoForge): mas mods import <jar>...\n',
    )
  } else {
    let text = `${keptText(mods)} kept in ${store.dir}, newest import first:\n`
    for (const mod of mods) text += `  ${showInvisible(mod.name)}\n${modLines(mod)}`
    ctx.io.stdout(text)
  }
  for (const problem of problems) ctx.io.stderr(`warning: ${problem}\n`)
  if (problems.length > 0) {
    ctx.io.stderr(
      `mas mods list: ${problems.length} mod record(s) cannot be read; they are not listed and nothing was changed\n`,
    )
    return EXIT_FAILURE
  }
  return EXIT_OK
}

/** The text of an import: each jar kept, then each refused with its code and what to do. */
function importText(result: ModImport): string {
  let text = ''
  for (const { mod, alreadyPresent } of result.imported) {
    const name = showInvisible(mod.name)
    text += `${alreadyPresent ? `The mod "${name}" is already kept: nothing was written` : `Kept the mod "${name}"`}\n${modLines(mod)}`
  }
  if (result.imported.length > 0) {
    text += `  Use ${result.imported.length === 1 ? 'it' : 'them'}: mas environment set --collection <id> ${result.imported
      .map(({ mod }) => `--mod ${shortSha(mod.sha256)}`)
      .join(' ')} --yes\n`
  }
  return text
}

function refusalText(refusal: ModImport['refused'][number]): string {
  const advice = modImportAdvice(refusal)
  // A refusal quotes what the jar gives (a predicate, a name): escaped as everything a jar gives.
  return showInvisible(`[${refusal.code}] ${refusal.file}: ${withAdvice(refusal.message, advice)}`)
}

async function importCommand(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values, positionals } = parseCommand(args, IMPORT_OPTIONS, MODS_USAGE, {
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
    names: 'path of each mod jar',
  })
  if (values.help) {
    ctx.io.stdout(MODS_USAGE)
    return EXIT_OK
  }
  if (positionals.length > MAX_MOD_IMPORT_FILES) {
    throw new UsageError(
      `${positionals.length} jars given: at most ${MAX_MOD_IMPORT_FILES} are imported at once`,
      MODS_USAGE,
    )
  }
  if (positionals.some((given) => given.trim() === '')) {
    throw new UsageError('a path names no file', MODS_USAGE)
  }
  const cwd = ctx.deps.pathContext().cwd
  const inputs = positionals.map((given) => path.resolve(cwd, given))
  const json = ctx.json || values.json
  const { dataDir } = await locations(ctx.deps)
  const store = modStoreOf(dataDir, cliLogger(ctx.io))
  const interrupts = new Interrupts(ctx, 'cancelling the import (the jars not done yet are not kept)')
  let result: ModImport
  try {
    if (!json) ctx.io.stderr(`Checking ${inputs.length} jar${inputs.length === 1 ? '' : 's'}...\n`)
    result = await store.importJars(inputs, {
      signal: interrupts.controller.signal,
      ...(json
        ? {}
        : {
            onProgress: (progress) =>
              ctx.io.stderr(`  importing: ${progress.doneFiles} of ${progress.totalFiles} jars\n`),
          }),
    })
  } catch (error) {
    // importJars lists a refused jar in its result. It throws when cancelled (ModImportError `cancelled`:
    // nothing of the jar in work is kept) and for what no single jar explains (the store cannot be written).
    if (interrupts.exitCode !== null) {
      ctx.io.stderr(`mas mods import: cancelled; the jars not done yet are not kept\n`)
      return interrupts.exitCode
    }
    throw error
  } finally {
    interrupts.dispose()
  }
  if (json) printJson(ctx.io, ModImportSchema, result)
  else ctx.io.stdout(importText(result))
  for (const refusal of result.refused) ctx.io.stderr(`mas mods import: ${refusalText(refusal)}\n`)
  if (interrupts.exitCode !== null) return interrupts.exitCode
  return result.refused.length === 0 ? EXIT_OK : EXIT_FAILURE
}

export async function modsCommand(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const [sub, ...rest] = args
  if (sub === '--help' || sub === '-h') {
    ctx.io.stdout(MODS_USAGE)
    return EXIT_OK
  }
  if (sub === 'list') return listCommand(ctx, rest)
  if (sub === 'import') return importCommand(ctx, rest)
  throw new UsageError(sub === undefined ? 'missing sub-command' : `unknown sub-command "${sub}"`, MODS_USAGE)
}
