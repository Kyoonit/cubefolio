// `mas mods list|import` (wave U6B, D-220): the Fabric mods kept under <data>/environments/mods/, one
// jar and one record per SHA-256, never deleted. A jar is untrusted input: checked whole and kept byte
// for byte, its nested jars extracted (the engine's mod store, environments/modStore.ts). Several jars
// per import, each kept or refused on its own; a refusal says its code and what to do. Nothing is
// downloaded, ever (D-37): a missing dependency is the user's own import.
import path from 'node:path'
import {
  MAX_MOD_IMPORT_FILES,
  ModImportSchema,
  ModsListSchema,
  type ModDependencyMap,
  type ModImport,
  type ModRecord,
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
      The Fabric mods kept in the data folder (<data>/environments/mods/), newest import first: name,
      id and version, SHA-256, file, size, what fabric.mod.json declares (dependencies, nested jars),
      the Java its classes need, the namespaces of its textures and models, and whether it was approved
      to run. Exits with 1 when a record cannot be read (it is named on stderr).
  mas mods import <jar>... [--json]
      Checks each jar (${MAX_MOD_IMPORT_FILES} at most) and keeps it by its SHA-256, byte for byte, with the
      jars it nests. A jar is untrusted input: links, encrypted or unsafe entries, files beyond the limits,
      a missing or unreadable fabric.mod.json are refused, with a code in brackets; a NeoForge or Forge mod
      is recognised and refused (not supported yet). Each jar is kept or refused on its own; a jar already
      kept is not written again. Ctrl+C cancels the jars not done yet. Mods are never deleted, and never
      downloaded: import the dependencies yourself.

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
 * One mod as field lines: what the list and the import print. What the jar gives is printed with its
 * bidirectional and invisible characters escaped (showInvisible, U6B review): a version, a predicate, a
 * class path, and a name, file or description of a record kept before the import removed them.
 */
export function modLines(mod: ModRecord): string {
  const { fabric } = mod
  const description = showInvisible(fabric.description.replace(/\s+/g, ' ').trim())
  const containers = mod.nested.filter((nested) => nested.fabric !== null).length
  return fields(
    [
      [
        'mod',
        `${fabric.id} ${showInvisible(fabric.version)}${fabric.environment === 'server' ? ' (servers only)' : ''}`,
      ],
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
      `No Fabric mod is kept yet in ${store.dir}${problems.length === 0 ? '' : ' that can be read'}.\n` +
        '  Import one: mas mods import <jar>...\n',
    )
  } else {
    let text = `${mods.length} Fabric mod${mods.length === 1 ? '' : 's'} kept in ${store.dir}, newest import first:\n`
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
