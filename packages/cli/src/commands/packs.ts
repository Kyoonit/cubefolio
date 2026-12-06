// `mas packs list|import` (wave U6A, D-210): the resource packs kept under <data>/environments/packs/,
// one ZIP and one record per SHA-256, never deleted. An import is untrusted input: a ZIP is checked
// whole and kept byte for byte, a folder is walked safely and zipped deterministically (the engine's
// pack store, environments/packStore.ts). A refusal says its code and what to do.
import { lstat } from 'node:fs/promises'
import path from 'node:path'
import { PackImportSchema, PacksListSchema, type PackImport, type ResourcePackRecord } from '@mas/contracts'
import { PackImportError, type PackImportProgress } from '@mas/core'
import { declaredFormatsText, explainEnvironmentError, packStoreOf, shortSha } from './environmentShared.ts'
import { Interrupts } from './game.ts'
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
  UsageError,
  type CommandContext,
} from './shared.ts'

export const PACKS_USAGE = `Usage: mas packs <list|import> [options]

  mas packs list [--json]
      The resource packs kept in the data folder (<data>/environments/packs/), newest import first:
      name, SHA-256, origin, files, size, what pack.mcmeta declares. Exits with 1 when a record cannot
      be read (it is named on stderr).
  mas packs import <path> [--folder] [--json]
      Checks a resource pack and keeps it by its SHA-256: a ZIP file is kept byte for byte, a folder
      (the path is one, or --folder) is zipped. The pack is untrusted input: links, encrypted or
      unsafe entries, files beyond the limits and a missing or unreadable pack.mcmeta are refused,
      with a code in brackets. A pack already kept is not written again. Ctrl+C cancels; nothing is
      kept then. Packs are never deleted.

  Then: mas environment set --collection <id> --packs <sha256>[:accept],... --yes
  Exit codes: 0 done, 1 refused or failed, 2 usage, 130/143 interrupted.
`

const LIST_OPTIONS = {} as const
const IMPORT_OPTIONS = { folder: { type: 'boolean', default: false } } as const

/** One pack as field lines: what the list and the import print. */
export function packLines(pack: ResourcePackRecord): string {
  const description = pack.metadata.description.replace(/\s+/g, ' ').trim()
  return fields(
    [
      ['sha256', pack.sha256],
      ['source id', `pack-${shortSha(pack.sha256)}`],
      ['origin', pack.origin === 'zip' ? 'a ZIP file, kept as it was' : 'a folder, zipped by Cubefolio'],
      ['files', `${pack.files}, ${formatBytes(pack.bytes)}`],
      ['formats', declaredFormatsText(pack.metadata)],
      ['imported', pack.importedAt],
      ...(description === '' ? [] : [['description', description] as const]),
    ],
    '    ',
  )
}

async function listCommand(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values } = parseCommand(args, LIST_OPTIONS, PACKS_USAGE)
  if (values.help) {
    ctx.io.stdout(PACKS_USAGE)
    return EXIT_OK
  }
  const { dataDir } = await locations(ctx.deps)
  // No logger: the problems are printed below, once.
  const store = packStoreOf(dataDir)
  const { packs, problems } = await store.list()
  if (ctx.json || values.json) {
    printJson(ctx.io, PacksListSchema, { packs })
  } else if (packs.length === 0) {
    ctx.io.stdout(
      `No resource pack is kept yet in ${store.dir}${problems.length === 0 ? '' : ' that can be read'}.\n` +
        '  Import one: mas packs import <zip file or folder>\n',
    )
  } else {
    let text = `${packs.length} resource pack${packs.length === 1 ? '' : 's'} kept in ${store.dir}, newest import first:\n`
    for (const pack of packs) text += `  ${pack.name}\n${packLines(pack)}`
    ctx.io.stdout(text)
  }
  for (const problem of problems) ctx.io.stderr(`warning: ${problem}\n`)
  if (problems.length > 0) {
    ctx.io.stderr(
      `mas packs list: ${problems.length} pack record(s) cannot be read; they are not listed and nothing was changed\n`,
    )
    return EXIT_FAILURE
  }
  return EXIT_OK
}

/** Import progress on stderr: at most once a second, and at the end. */
function importProgress(ctx: CommandContext): (progress: PackImportProgress) => void {
  let lastAt = 0
  return (progress) => {
    const at = performance.now()
    const finished = progress.totalBytes !== null && progress.doneBytes >= progress.totalBytes
    if (!finished && at - lastAt < 1000) return
    lastAt = at
    ctx.io.stderr(
      progress.totalBytes === null || progress.totalBytes === 0
        ? `  importing: ${formatBytes(progress.doneBytes)} read\n`
        : `  importing: ${Math.min(100, Math.floor((progress.doneBytes / progress.totalBytes) * 100))} %\n`,
    )
  }
}

async function importCommand(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values, positionals } = parseCommand(args, IMPORT_OPTIONS, PACKS_USAGE, {
    min: 1,
    max: 1,
    names: 'path of the pack (a ZIP file or a folder)',
  })
  if (values.help) {
    ctx.io.stdout(PACKS_USAGE)
    return EXIT_OK
  }
  const given = positionals[0] ?? ''
  if (given.trim() === '') throw new UsageError('the path names no file nor folder', PACKS_USAGE)
  const input = path.resolve(ctx.deps.pathContext().cwd, given)
  // A folder is imported as one without --folder; a link is left to the store, which refuses it.
  const info = await lstat(input).catch(() => null)
  const origin = values.folder || info?.isDirectory() === true ? 'folder' : 'zip'
  const json = ctx.json || values.json
  const { dataDir } = await locations(ctx.deps)
  const store = packStoreOf(dataDir, cliLogger(ctx.io))
  const interrupts = new Interrupts(ctx, 'cancelling the import (nothing is kept)')
  let result: PackImport
  try {
    if (!json) ctx.io.stderr(`Checking ${input} (${origin === 'zip' ? 'a ZIP file' : 'a folder'})...\n`)
    result = await store.import(input, origin, {
      signal: interrupts.controller.signal,
      ...(json ? {} : { onProgress: importProgress(ctx) }),
    })
  } catch (error) {
    // The store's message says what is wrong; the system's cause only helps for a file it cannot read.
    const message =
      error instanceof PackImportError && error.code !== 'unreadable' ? error.message : describeError(error)
    const explained = explainEnvironmentError(error, message)
    if (explained === null) throw error
    ctx.io.stderr(`mas packs import: ${explained}\n`)
    return interrupts.exitCode ?? EXIT_FAILURE
  } finally {
    interrupts.dispose()
  }
  if (json) {
    printJson(ctx.io, PackImportSchema, result)
    return EXIT_OK
  }
  const { pack } = result
  ctx.io.stdout(
    `${result.alreadyPresent ? `The resource pack "${pack.name}" is already kept: nothing was written` : `Kept the resource pack "${pack.name}"`}\n` +
      packLines(pack) +
      `  Use it: mas environment set --collection <id> --packs ${shortSha(pack.sha256)}[:accept],... --yes\n`,
  )
  return EXIT_OK
}

export async function packsCommand(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const [sub, ...rest] = args
  if (sub === '--help' || sub === '-h') {
    ctx.io.stdout(PACKS_USAGE)
    return EXIT_OK
  }
  if (sub === 'list') return listCommand(ctx, rest)
  if (sub === 'import') return importCommand(ctx, rest)
  throw new UsageError(sub === undefined ? 'missing sub-command' : `unknown sub-command "${sub}"`, PACKS_USAGE)
}
