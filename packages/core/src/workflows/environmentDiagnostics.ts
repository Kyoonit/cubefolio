// "Copy diagnostics" of a collection's environment (wave U6B, D-227): a plain-text report, in English,
// for a bug report or a forum post: the version, its agent family, Fabric Loader and Java; the packs;
// every mod with its file, SHA-256, declared dependencies and nested jars; the checks with their
// sentences; the instance; and the tail of the instance's game log, which the caller reads and filters
// (workflows may not read minecraft/, docs/ARCHITECTURE.md 3.2). Nothing personal is left: the data
// folder is written `<data>`, the user's home `~`, and the text is bounded to the contract's limit.
// Nothing is written.
//
// Wave U6C (D-231): the loader of the collection's mods named (NeoForge and its version for NeoForge
// mods), each NeoForge mod with its language loader, entries, dependencies and Jar-in-Jar jars, the check
// sentences of that loader, and the log tail filtered by the caller with that loader's reader.
import {
  type AgentLoader,
  type EnvironmentDiagnostics,
  EnvironmentDiagnosticsSchema,
  type EnvironmentView,
  type FabricModMetadata,
  MOD_DEPENDENCY_KINDS,
  type NeoForgeModMetadata,
  type NeoForgeModRecord,
} from '@mas/contracts'
import { describeModCheck } from '../environments/modChecks.ts'
import { shownRange } from '../environments/neoforgeChecks.ts'
import { type EnvironmentAccess, environmentView } from './environment.ts'
import type { LibraryRef } from './types.ts'

/** The most characters the text holds (EnvironmentDiagnosticsSchema `text`). */
export const DIAGNOSTICS_MAX_CHARS = 1024 * 1024
/** The most characters of the game log kept, its last ones. */
export const DIAGNOSTICS_LOG_MAX_CHARS = 256 * 1024

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * `text` with every occurrence of the data folder written `<data>` and of the home folder written `~`
 * (the data folder first: it is usually inside the home). Both separators are matched, and the case is
 * ignored for a Windows path (a drive letter or a UNC path), as Windows does.
 */
export function anonymizePaths(
  text: string,
  folders: { readonly dataDir?: string | undefined; readonly homeDir?: string | undefined },
): string {
  let result = text
  for (const [folder, replacement] of [
    [folders.dataDir, '<data>'],
    [folders.homeDir, '~'],
  ] as const) {
    if (folder === undefined) continue
    const trimmed = folder.replace(/[\\/]+$/, '')
    // A root alone ("/", "C:") would replace too much: it is not a folder of the user's.
    if (trimmed.length < 3) continue
    const windows = /^[A-Za-z]:|^\\\\/.test(trimmed)
    const pattern = trimmed
      .split(/[\\/]+/)
      .map(escapeRegExp)
      .join('[\\\\/]+')
    // Only the whole folder: not a longer name that starts like it (C:\Users\a vs C:\Users\ab).
    result = result.replace(new RegExp(`${pattern}(?![\\w-])`, windows ? 'gi' : 'g'), replacement)
  }
  return result
}

/** The dependency lines of a fabric.mod.json, one per kind that names an id. */
function dependencyLines(metadata: FabricModMetadata): string[] {
  return MOD_DEPENDENCY_KINDS.flatMap((kind) => {
    const entries = Object.entries(metadata[kind])
    if (entries.length === 0) return []
    const items = entries.map(([id, predicates]) => `${id} ${predicates.map((p) => (p === '' ? '*' : p)).join(' or ')}`)
    return [`${kind}: ${items.join('; ')}`]
  })
}

/**
 * The lines of a neoforge.mods.toml (wave U6C, D-230): each `[[mods]]` entry after the first (the first
 * names the jar), then its dependencies, one line per entry: `<id> <type> <range>`, the ordering and the
 * side when they are not the defaults (NONE, BOTH).
 */
function neoforgeEntryLines(metadata: NeoForgeModMetadata, indent: string): string[] {
  const lines: string[] = []
  metadata.mods.forEach((entry, position) => {
    if (position > 0) lines.push(`${indent}also: ${entry.modId} ${entry.version}`)
    if (entry.dependencies.length === 0) return
    const items = entry.dependencies.map(
      (dependency) =>
        `${dependency.modId} ${dependency.type} ${shownRange(dependency.versionRange)}` +
        (dependency.ordering === 'NONE' ? '' : `, ordering ${dependency.ordering}`) +
        (dependency.side === 'BOTH' ? '' : `, side ${dependency.side}`),
    )
    lines.push(`${indent}dependencies of ${entry.modId}: ${items.join('; ')}`)
  })
  return lines
}

/** A NeoForge mod (wave U6C): its language loader, license, mixins, every entry and nested jar. */
function neoforgeModLines(record: NeoForgeModRecord): string[] {
  const { neoforge } = record
  const first = neoforge.mods[0] as NeoForgeModMetadata['mods'][number]
  const lines = [
    `- ${record.name} (${first.modId} ${first.version}), file ${record.fileName}, NeoForge`,
    `  SHA-256: ${record.sha256}`,
    `  Language loader: ${neoforge.modLoader} ${shownRange(neoforge.loaderVersion)}; license: ${neoforge.license ?? 'none'}; approved: ${record.approvedAt ?? 'not yet'}`,
    `  Classes: ${record.classVersion === null ? 'none' : `Java ${record.classVersion.java} (class file ${record.classVersion.classMajor})`}`,
    `  Mixin configurations: ${neoforge.mixins}; access transformers: ${neoforge.accessTransformers}`,
    ...neoforgeEntryLines(neoforge, '  '),
  ]
  if (record.assetNamespaces.length > 0) lines.push(`  assets: ${record.assetNamespaces.join(', ')}`)
  for (const nested of record.nested) {
    const meta = nested.neoforge ?? null
    const what = meta === null ? 'library' : `${meta.mods.map((entry) => `${entry.modId} ${entry.version}`).join(', ')}`
    const jarJar =
      nested.jarJar === undefined
        ? ''
        : `, Jar-in-Jar ${nested.jarJar.group}:${nested.jarJar.artifact} ${nested.jarJar.version} in ${shownRange(nested.jarJar.range)}`
    lines.push(`  nested: ${nested.path.join(' › ')}: ${what}${jarJar}, SHA-256 ${nested.sha256}`)
    if (meta !== null) lines.push(...neoforgeEntryLines(meta, '    '))
  }
  return lines
}

function modLines(mod: EnvironmentView['mods'][number]): string[] {
  const { ref, record } = mod
  if (record === null) return [`- ${ref.name}: no longer kept`, `  SHA-256: ${ref.sha256}`]
  if (record.loader === 'neoforge') return neoforgeModLines(record)
  const fabric = record.fabric
  const lines = [
    `- ${record.name} (${fabric.id} ${fabric.version}), file ${record.fileName}`,
    `  SHA-256: ${record.sha256}`,
    `  Environment: ${fabric.environment === '*' ? 'client and server' : fabric.environment}; approved: ${record.approvedAt ?? 'not yet'}`,
    `  Classes: ${record.classVersion === null ? 'none' : `Java ${record.classVersion.java} (class file ${record.classVersion.classMajor})`}`,
    ...dependencyLines(fabric).map((line) => `  ${line}`),
  ]
  if (fabric.provides.length > 0) lines.push(`  provides: ${fabric.provides.join(', ')}`)
  if (record.assetNamespaces.length > 0) lines.push(`  assets: ${record.assetNamespaces.join(', ')}`)
  for (const nested of record.nested) {
    const what = nested.fabric === null ? 'no fabric.mod.json' : `${nested.fabric.id} ${nested.fabric.version}`
    lines.push(`  nested: ${nested.path.join(' › ')}: ${what}, SHA-256 ${nested.sha256}`)
    if (nested.fabric !== null) for (const line of dependencyLines(nested.fabric)) lines.push(`    ${line}`)
  }
  return lines
}

/** How the report names each loader (the Ornithe families' loader by its id, as in U6B). */
const LOADER_NAMES: Readonly<Record<AgentLoader, string>> = {
  fabric: 'Fabric Loader',
  ornithe: 'ornithe',
  neoforge: 'NeoForge',
}

function loaderLine(view: EnvironmentView): string {
  const { modSupport } = view
  if (modSupport.family === null) return 'Loader: none (no capture agent for this version: mods are not supported)'
  if (modSupport.loader === null) return 'Loader: none (mods are not supported)'
  const name = LOADER_NAMES[modSupport.loader.kind]
  return `Loader: ${name} ${modSupport.loader.version}${modSupport.supported ? '' : ' (mods are not supported)'}`
}

/**
 * The text of the report (before the paths are anonymized and the text bounded): every section of
 * D-227, from the view of the environment, the logs folder and the game log's tail.
 */
export function diagnosticsText(view: EnvironmentView, logFolder: string | null, logTail: string | null): string {
  const lines: string[] = [
    'Cubefolio environment diagnostics',
    `Collection: ${view.name} (${view.collectionId}), ${view.kind}, revision ${view.revision}`,
    `Minecraft: ${view.minecraftVersion}`,
    `Agent family: ${view.modSupport.family ?? 'none'}`,
    loaderLine(view),
    `Java: ${view.modSupport.java ?? 'not known (the version is not installed)'}`,
    `Changed since the images were drawn: ${view.changedSinceRender ? 'yes' : 'no'}`,
    '',
    `Resource packs (${view.packs.length}, top first):`,
  ]
  if (view.packs.length === 0) lines.push('- none')
  for (const pack of view.packs) {
    const state =
      pack.record === null
        ? 'no longer kept'
        : pack.compatibility === null
          ? 'compatibility not checked'
          : `${pack.compatibility.verdict} (${pack.compatibility.reason})`
    lines.push(
      `- ${pack.ref.name}, SHA-256 ${pack.ref.sha256}: ${state}${pack.ref.allowIncompatible ? ', accepted' : ''}`,
    )
  }
  lines.push('', `Mods (${view.mods.length}):`)
  if (view.mods.length === 0) lines.push('- none')
  for (const mod of view.mods) lines.push(...modLines(mod))
  const errors = view.modChecks.checks.filter((check) => check.level === 'error').length
  lines.push(
    '',
    `Checks: ${view.modChecks.checks.length === 0 ? 'none' : view.modChecks.launchable ? 'a generation may launch the game' : `a generation is refused (${errors} error${errors === 1 ? '' : 's'})`}`,
  )
  const loader = view.modSupport.modLoader
  for (const check of view.modChecks.checks) {
    lines.push(`- [${check.level}] ${check.code}: ${describeModCheck(check, loader)}`)
  }
  lines.push(
    '',
    `Instance: ${view.instance === null ? 'never prepared' : `${view.instance.id}, ${view.instance.bytes} bytes`}`,
    `Logs folder: ${logFolder ?? 'none (the environment was never launched)'}`,
    '',
  )
  if (logTail === null || logTail.trim() === '') {
    lines.push('Game log: nothing to show')
  } else {
    const about = loader === 'neoforge' ? 'NeoForge, FancyModLoader, Mixin and errors' : 'Fabric, Mixin and errors'
    lines.push(`Game log (last lines of logs/latest.log about ${about}):`, logTail.replace(/\s+$/, ''))
  }
  return `${lines.join('\n')}\n`
}

/** `text` cut to `max` characters: its start kept, the cut said on a last line. */
function bounded(text: string, max: number): string {
  if (text.length <= max) return text
  const note = `\n… ${text.length} characters, cut here\n`
  return `${text.slice(0, max - note.length)}${note}`
}

/** The last `max` characters of the log, from a line start, after a line that says how many were left out. */
function logEnd(log: string, max: number): string {
  if (log.length <= max) return log
  const kept = log.slice(log.length - max)
  const start = kept.indexOf('\n') + 1
  return `(${log.length - max + start} earlier characters left out)\n${kept.slice(start)}`
}

/**
 * The diagnostics of a collection's environment (`environment.diagnostics`, `mas environment
 * diagnostics`, D-227): the text of diagnosticsText, with the game log's tail from `access.logTail`
 * (its last DIAGNOSTICS_LOG_MAX_CHARS characters), `access.dataDir` written `<data>` and
 * `access.homeDir` `~`, bounded to DIAGNOSTICS_MAX_CHARS; and `logFolder` as the caller gives it, for
 * the window to open. Errors: those of environmentView.
 */
export async function environmentDiagnostics(
  library: LibraryRef,
  request: { readonly collectionId: string },
  access: EnvironmentAccess,
): Promise<EnvironmentDiagnostics> {
  const view = await environmentView(library, request.collectionId, access)
  const logFolder = access.logFolder ?? null
  // Wave U6C: the caller filters the log with its loader's reader (fabricLogTail, neoforgeLogTail).
  const tail = access.logTail === undefined ? null : await access.logTail(view.modSupport.modLoader)
  const text = diagnosticsText(view, logFolder, tail === null ? null : logEnd(tail, DIAGNOSTICS_LOG_MAX_CHARS))
  const folders = { dataDir: access.dataDir, homeDir: access.homeDir }
  return EnvironmentDiagnosticsSchema.parse({
    collectionId: view.collectionId,
    text: bounded(anonymizePaths(text, folders), DIAGNOSTICS_MAX_CHARS),
    logFolder,
  } satisfies EnvironmentDiagnostics)
}
