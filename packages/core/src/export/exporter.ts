// The exporter (wave 09, docs/ASSET_FORMAT.md, C.2): a standalone folder, or one ZIP file, made from
// the last integrated revision of a collection: LIBRARY/index.json and the images of LIBRARY/ only
// (never NEW/ nor UPDATED/, so an export may run while a generation goes on). Nothing is ever
// written into the library. The export is written under a temporary name next to the destination,
// export.json last, then renamed: an export cut short leaves nothing that looks valid. Images are
// processed one at a time, so the memory used does not grow with the collection.
// An export of several sizes (wave U3, D-154) writes one folder `<N>px/` per size, ascending, each
// laid out like an export of one size without its own export.json; export.json 1.1 at the root
// lists them. An export of one size is written exactly as before (export.json 1.0, no `sizes`).
import { mkdir, readFile, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  ASSET_INDEX_PATH,
  type AssetIndex,
  type AssetRecord,
  CLI_OUTPUT_SCHEMA_VERSION,
  type CollectionProfile,
  collectionModLoader,
  EXPORT_FILES,
  EXPORT_SCHEMA_DIR,
  type ExportEnvironment,
  type ExportFormat,
  type ExportManifest,
  type ExportPlan,
  type ExportProblem,
  type ExportProfile,
  ExportProfileSchema,
  type ExportRunOutput,
  type ExportScope,
  type ExportWarning,
  exportManifestFormatVersion,
  exportManifestSchemaText,
  exportProfileSizes,
  FILE_FORMATS,
  type Generator,
  hasEnvironment,
  LIBRARY_DIR,
  manifestScope,
  parseAssetIndexJson,
  type PreviousExport,
  PUBLIC_SCHEMA_NAMES,
  publicSchemaText,
  sizeFolder,
  sortedSizes,
  sortModRefs,
  stringifyAssetIndex,
  stringifyExportManifest,
  stringifySpriteSheets,
  withExportSizes,
} from '@mas/contracts'
import { decodePng } from '../imaging/png.ts'
import { readCollectionManifest, readHistory } from '../library/collection.ts'
import { environmentChangedSinceIntegration } from '../library/history.ts'
import { isoSecond, sha256Hex } from '../library/indexBuilder.ts'
import { collectionFolder, openLibrary } from '../library/library.ts'
import { errorCode } from '../platform/atomicWrite.ts'
import type { MinecraftFolderContext } from '../platform/minecraftFolder.ts'
import { type Recycler, sendToRecycleBin } from '../platform/recycleBin.ts'
import { safeJoin } from '../platform/safePath.ts'
import { createZipWriter, ZIP_LIMITS, ZipLimitError, type ZipWriter } from '../platform/zipWriter.ts'
import { type CatalogueItem, catalogueHtml } from './catalogue.ts'
import { csvText } from './csvWriter.ts'
import {
  checkDestination,
  type DestinationCheck,
  exportDestination,
  freeBytes,
  renameWithRetry,
  replacedPath,
  temporaryPath,
} from './destination.ts'
import { ExportError, exportProblem } from './exportError.ts'
import { buildExportIndex, exportedRecord, selectAssets, spriteSheetCount } from './exportIndex.ts'
import { exportPath, pathCollisions } from './layout.ts'
import {
  EmptyReductionError,
  exportImages,
  exportSide,
  imageSide,
  SizeMismatchError,
  spriteTile,
  wouldUpscale,
} from './resize.ts'
import { buildSpriteSheets, type SpriteItem } from './spriteSheetBuilder.ts'

export interface ExportOptions {
  /** Root of the library (the folder of library.json). */
  readonly libraryDir: string
  readonly collectionId: string
  /** Already resolved (findExportProfile). */
  readonly profile: ExportProfile
  readonly scope: ExportScope
  /** Absolute. A folder, or the .zip file when `zip` (see exportDestination). */
  readonly destination: string
  readonly zip: boolean
  readonly generator: Generator
  /**
   * The caller's path context (platform, environment, home folder): where the user's Minecraft
   * folder usually is, which an export never writes to (I-3). Required, so no caller forgets it.
   */
  readonly pathContext: MinecraftFolderContext
  readonly now?: () => Date
}

export interface RunExportOptions extends ExportOptions {
  /**
   * Replaces a previous export, which is first renamed aside, then sent to the Recycle Bin when it
   * surely can take it (D-93): never deleted for good.
   */
  readonly replace: boolean
  /** Sends the replaced export, once renamed aside, to the Recycle Bin; sendToRecycleBin by default. */
  readonly recycle?: Recycler
  readonly signal?: AbortSignal
  readonly onProgress?: (progress: { readonly done: number; readonly total: number }) => void
}

type SchemaName = (typeof PUBLIC_SCHEMA_NAMES)[keyof typeof PUBLIC_SCHEMA_NAMES]

/** Source files checked at the same time by a plan. */
const STAT_BATCH = 64
/** A rough size of export.json. */
const MANIFEST_ESTIMATE = 4096

interface PlannedItem {
  readonly record: AssetRecord
  /** Path in the export. */
  readonly path: string
  /** Absolute path of the source image in LIBRARY/. */
  readonly source: string
}

interface Prepared {
  readonly libraryRoot: string
  readonly profile: ExportProfile
  readonly index: AssetIndex | null
  readonly indexFile: string
  readonly indexSha256: string | null
  readonly indexBytes: number
  /** Side of the exported images (the largest for several sizes); null without an index. */
  readonly side: number | null
  /**
   * Every side exported, ascending, `source` resolved and duplicates removed: one for an export of
   * one size, two or more for an export of several sizes (D-154); empty without an index.
   */
  readonly sides: readonly number[]
  readonly items: readonly PlannedItem[]
  /** Size in bytes of each source file, by key (absent: missing). */
  readonly sourceBytes: ReadonlyMap<string, number>
  readonly problems: ExportProblem[]
  /** In English, for the CLI output. */
  readonly warnings: string[]
  /** The same warnings as codes and values, in the same order (EXPORT_WARNING_CODES). */
  readonly warningDetails: ExportWarning[]
  /**
   * The packs and mods the collection renders with (wave U7, D-238), from collection.json; undefined for
   * the game alone, so that its export.json and schema copy keep the bytes of before the wave.
   */
  readonly environment: ExportEnvironment | undefined
}

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error))

function schemaNames(profile: ExportProfile): SchemaName[] {
  const names: SchemaName[] = [PUBLIC_SCHEMA_NAMES.assetIndex]
  if (profile.sprites !== null) names.push(PUBLIC_SCHEMA_NAMES.spriteSheets)
  names.push(PUBLIC_SCHEMA_NAMES.exportManifest)
  return names
}

const schemaFile = (name: SchemaName) => `${EXPORT_SCHEMA_DIR}/${name}.schema.json`

/**
 * The text of a schema copied into the export (D-238): export-manifest-v1 is the schema of mas.export 1.1
 * exactly for an export without environment, the published one (with `environment`) otherwise.
 */
function schemaText(name: SchemaName, environment: ExportEnvironment | undefined): string {
  return name === PUBLIC_SCHEMA_NAMES.exportManifest
    ? exportManifestSchemaText(environment !== undefined)
    : publicSchemaText(name)
}

/**
 * `environment` of export.json (D-238) from the collection's profile: the packs top first, the mods by
 * SHA-256 and their loader (null without mods), names as collection.json keeps them; undefined for a
 * collection of the game alone.
 */
export function exportEnvironmentOf(profile: CollectionProfile): ExportEnvironment | undefined {
  if (!hasEnvironment(profile)) return undefined
  const mods = sortModRefs(profile.mods ?? [])
  return {
    modLoader: mods.length === 0 ? null : collectionModLoader(profile),
    resourcePacks: profile.resourcePacks.map((pack) => ({ sha256: pack.sha256, name: pack.name })),
    mods: mods.map((mod) => ({ sha256: mod.sha256, name: mod.name })),
  }
}

/** True for an export of several sizes, written in one folder per size. */
const severalSizes = (sides: readonly number[]) => sides.length > 1

/** What goes before the path of a file of one size: `<N>px/` for several sizes, nothing for one. */
function sizePrefix(sides: readonly number[], side: number): string {
  return severalSizes(sides) ? `${sizeFolder(side)}/` : ''
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${String(count)} ${count === 1 ? one : many}`
}

function missingImagesProblem(keys: readonly string[]): ExportProblem {
  return exportProblem(
    'missing-images',
    `${plural(keys.length, 'image')} named by LIBRARY/index.json ${keys.length === 1 ? 'is' : 'are'} missing or ${keys.length === 1 ? 'does' : 'do'} not match ${keys.length === 1 ? 'its' : 'their'} SHA-256: nothing was exported; run \`mas library verify\` on the collection`,
    keys,
  )
}

async function statSources(items: readonly PlannedItem[]): Promise<Map<string, number>> {
  const sizes = new Map<string, number>()
  for (let start = 0; start < items.length; start += STAT_BATCH) {
    await Promise.all(
      items.slice(start, start + STAT_BATCH).map(async (item) => {
        try {
          const info = await stat(item.source)
          if (info.isFile() && info.size > 0) sizes.set(item.record.key, info.size)
        } catch {
          // missing or unreadable: listed by the caller
        }
      }),
    )
  }
  return sizes
}

/** What the plan and the run share: the index read, the elements chosen, their paths, the problems. */
async function prepare(options: ExportOptions): Promise<Prepared> {
  const library = await openLibrary(options.libraryDir, { recover: false })
  const collectionDir = collectionFolder(library, options.collectionId)
  const indexFile = safeJoin(collectionDir, ...ASSET_INDEX_PATH.split('/'))
  const problems: ExportProblem[] = []
  const warnings: string[] = []
  const warningDetails: ExportWarning[] = []
  const empty = (profile: ExportProfile): Prepared => ({
    libraryRoot: library.root,
    profile,
    index: null,
    indexFile,
    indexSha256: null,
    indexBytes: 0,
    side: null,
    sides: [],
    items: [],
    sourceBytes: new Map(),
    problems,
    warnings,
    warningDetails,
    environment: undefined,
  })

  const parsedProfile = ExportProfileSchema.safeParse(options.profile)
  if (!parsedProfile.success) {
    const rules = parsedProfile.error.issues.map((issue) => issue.message).join('; ')
    problems.push(exportProblem('invalid-profile', `the profile "${options.profile.name}" is not valid: ${rules}`))
    return empty(options.profile)
  }
  let profile = parsedProfile.data

  let bytes: Buffer
  try {
    bytes = await readFile(indexFile)
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') throw error
    problems.push(
      exportProblem(
        'not-generated',
        `the collection "${options.collectionId}" has no ${ASSET_INDEX_PATH} yet: generate it before exporting`,
      ),
    )
    return empty(profile)
  }
  const index = parseAssetIndexJson(bytes.toString('utf8'))
  // `source` is the collection's size; sizes ascending, each once, once resolved (D-154).
  const sides = sortedSizes(exportProfileSizes(profile).map((size) => exportSide(size, index.render.size)))
  const side = sides.at(-1) ?? index.render.size
  if (profile.sizes !== undefined && !severalSizes(sides)) {
    // `source` and the collection's own size named together: one size, written as such.
    profile = ExportProfileSchema.parse(withExportSizes(profile, [side]))
  }
  const selection = selectAssets(index.assets, profile.include, options.scope)
  if (selection.unknownKeys.length > 0) {
    problems.push(
      exportProblem(
        'unknown-keys',
        `${plural(selection.unknownKeys.length, 'key')} of the selection ${selection.unknownKeys.length === 1 ? 'is' : 'are'} not in the index of revision ${String(index.collection.revision)}`,
        selection.unknownKeys,
      ),
    )
  }
  if (selection.assets.length === 0) {
    problems.push(
      exportProblem(
        'nothing-selected',
        `the profile "${profile.name}" and the scope leave no element of the collection to export`,
      ),
    )
  }
  if (options.scope.kind === 'keys' && selection.leftOut > 0) {
    warnings.push(
      `${plural(selection.leftOut, 'selected element')} left out by the filters of the profile "${profile.name}"`,
    )
    warningDetails.push({ code: 'left-out', params: { count: selection.leftOut, profile: profile.name } })
  }

  const wantsPng = profile.formats.includes('png')
  const tooSmall = (wanted: number) => selection.assets.filter((record) => wouldUpscale(record, wanted))
  const upscaleProblem = (records: readonly AssetRecord[], wanted: number, what: string) => {
    const smallest = Math.min(...records.map(imageSide))
    return exportProblem(
      'upscale',
      `${plural(records.length, 'image')} of the collection ${records.length === 1 ? 'is' : 'are'} ${String(smallest)} px, smaller than the ${what} of ${String(wanted)} px: images are never enlarged; regenerate the collection at a render size of at least ${String(wanted)} px, or ask for ${String(smallest)} px or less`,
      records.map((record) => record.key),
    )
  }
  if (wantsPng && !severalSizes(sides)) {
    const small = tooSmall(side)
    if (small.length > 0) problems.push(upscaleProblem(small, side, 'size asked'))
  }
  if (wantsPng && severalSizes(sides)) {
    // One problem per size too large, each naming the size and the render size it needs.
    for (const wanted of sides) {
      const small = tooSmall(wanted)
      if (small.length === 0) continue
      const smallest = Math.min(...small.map(imageSide))
      problems.push(
        exportProblem(
          'upscale',
          `${plural(small.length, 'image')} of the collection ${small.length === 1 ? 'is' : 'are'} ${String(smallest)} px, smaller than ${String(wanted)} px, one of the sizes asked: images are never enlarged; regenerate the collection at a render size of at least ${String(wanted)} px, or leave ${String(wanted)} px out of the sizes`,
          small.map((record) => record.key),
        ),
      )
    }
  }
  if (profile.sprites !== null) {
    const small = tooSmall(profile.sprites.tile)
    if (small.length > 0) problems.push(upscaleProblem(small, profile.sprites.tile, 'sprite tile'))
  }

  const items: PlannedItem[] = selection.assets.map((record) => ({
    record,
    path: exportPath(record, profile.layout),
    source: safeJoin(collectionDir, LIBRARY_DIR, ...record.path.split('/')),
  }))
  if (wantsPng) {
    const collisions = pathCollisions(items.map((item) => ({ key: item.record.key, path: item.path })))
    if (collisions.length > 0) {
      problems.push(
        exportProblem(
          'path-collision',
          `${plural(collisions.length, 'element')} would share a path in the "${profile.layout}" layout, regardless of case: nothing is renamed; choose another layout`,
          collisions,
        ),
      )
    }
  }
  const sourceBytes = await statSources(items)
  const missing = items.filter((item) => !sourceBytes.has(item.record.key)).map((item) => item.record.key)
  if (missing.length > 0) problems.push(missingImagesProblem(missing))
  // export.json says what the images were rendered with (D-238): the profile's packs and mods, true only
  // when no change of them followed the last integration.
  const history = await readHistory(collectionDir)
  if (environmentChangedSinceIntegration(history?.operations ?? [])) {
    problems.push(
      exportProblem(
        'environment-changed',
        `the resource packs or mods of the collection "${options.collectionId}" changed after its last generation: render the collection again (update or regeneration) before exporting`,
      ),
    )
  }
  const environment = exportEnvironmentOf((await readCollectionManifest(collectionDir)).profile)

  return {
    libraryRoot: library.root,
    profile,
    index,
    indexFile,
    indexSha256: sha256Hex(bytes),
    indexBytes: bytes.length,
    side,
    sides,
    items,
    sourceBytes,
    problems,
    warnings,
    warningDetails,
    environment,
  }
}

/** Files of the export, export.json included; those of one size are written once per size. */
function countFiles(prepared: Prepared): number {
  const { profile, items, sides } = prepared
  const formats = profile.formats
  let perSize = 0
  if (formats.includes('png')) perSize += items.length
  if (formats.includes('json')) perSize += 1
  if (formats.includes('csv')) perSize += 1
  if (formats.includes('catalogue')) perSize += 1
  let files = 1 + schemaNames(profile).length + perSize * Math.max(1, sides.length)
  if (profile.sprites !== null && items.length > 0) {
    files +=
      1 +
      spriteSheetCount(
        items.map((item) => item.record),
        profile.sprites,
      )
  }
  return files
}

/**
 * Estimate of the bytes written: the source files for images copied as they are, their size scaled
 * by the area for reduced images and tiles, measured sizes for the schemas, rough ones for the rest.
 */
function estimateBytes(prepared: Prepared): number {
  const { profile, items, sides, index } = prepared
  if (index === null || sides.length === 0) return 0
  const formats = profile.formats
  const n = items.length
  let bytes = MANIFEST_ESTIMATE
  for (const name of schemaNames(profile)) bytes += Buffer.byteLength(schemaText(name, prepared.environment))
  for (const item of items) {
    const source = prepared.sourceBytes.get(item.record.key) ?? 0
    const sourceSide = imageSide(item.record)
    if (formats.includes('png')) {
      for (const side of sides) {
        bytes += sourceSide === side ? source : Math.ceil(source * (side / sourceSide) ** 2) + 256
      }
    }
    if (profile.sprites !== null) bytes += Math.ceil(source * (profile.sprites.tile / sourceSide) ** 2) + 64
  }
  // index.json, index.csv and catalogue.html are written once per size.
  for (let i = 0; i < sides.length; i++) {
    if (formats.includes('json')) {
      bytes += Math.ceil((prepared.indexBytes * n) / Math.max(1, index.assets.length)) + 1024
    }
    if (formats.includes('csv')) bytes += 320 * n + 512
    if (formats.includes('catalogue')) bytes += 400 * n + 64 * 1024
  }
  if (profile.sprites !== null) bytes += 110 * n + 512
  return bytes
}

function destinationProblems(check: DestinationCheck): ExportProblem[] {
  if (check.state === 'not-empty') {
    return [
      exportProblem(
        'destination-not-empty',
        `${check.reason ?? `${check.path} is not empty`}: choose an empty or new folder; an export never mixes with other files`,
      ),
    ]
  }
  if (check.inMinecraft) {
    return [exportProblem('destination-in-minecraft', check.reason ?? `${check.path} is in the Minecraft folder`)]
  }
  if (check.state === 'unwritable') {
    return [exportProblem('destination-unwritable', check.reason ?? `${check.path} cannot be written`)]
  }
  return []
}

async function spaceProblems(check: DestinationCheck, estimate: number): Promise<ExportProblem[]> {
  if (check.state === 'not-empty' || check.state === 'unwritable') return []
  const free = await freeBytes(path.dirname(check.path))
  if (free === null || free >= estimate) return []
  return [
    exportProblem(
      'not-enough-space',
      `the disk of ${check.path} has ${String(free)} bytes free, less than the ${String(estimate)} bytes the export needs (estimate)`,
    ),
  ]
}

interface PlanResult {
  readonly prepared: Prepared
  readonly check: DestinationCheck
  readonly plan: ExportPlan
}

async function computePlan(options: ExportOptions): Promise<PlanResult> {
  const prepared = await prepare(options)
  const check = await checkDestination(
    exportDestination(options.destination, options.zip),
    options.zip,
    prepared.libraryRoot,
    options.pathContext,
  )
  const estimate = estimateBytes(prepared)
  const problems = [...prepared.problems, ...destinationProblems(check)]
  const files = prepared.index === null ? 0 : countFiles(prepared)
  if (options.zip && files > ZIP_LIMITS.maxEntries) {
    problems.push(
      exportProblem(
        'write-failed',
        `a ZIP export holds at most ${String(ZIP_LIMITS.maxEntries)} files (no ZIP64), this one would hold ${String(files)}: export to a folder, or in parts`,
      ),
    )
  }
  // The estimate, not the exact size: the writer still refuses an archive that grows beyond the limit.
  if (options.zip && estimate > ZIP_LIMITS.maxBytes) {
    problems.push(
      exportProblem(
        'write-failed',
        `a ZIP export holds at most ${String(ZIP_LIMITS.maxBytes)} bytes (no ZIP64), this one would hold about ${String(estimate)}: export to a folder, or in parts`,
      ),
    )
  }
  if (prepared.index !== null) problems.push(...(await spaceProblems(check, estimate)))
  const plan: ExportPlan = {
    schema: CLI_OUTPUT_SCHEMA_VERSION,
    library: prepared.libraryRoot,
    collectionId: options.collectionId,
    revision: prepared.index?.collection.revision ?? 0,
    profile: prepared.profile,
    size: prepared.side,
    sizes: severalSizes(prepared.sides) ? [...prepared.sides] : null,
    assets: prepared.items.length,
    files,
    estimatedBytes: estimate,
    destination: { path: check.path, state: check.state },
    problems,
  }
  return { prepared, check, plan }
}

/** What the export would do, without writing anything. The blocking problems are in plan.problems. */
export async function planExport(options: ExportOptions): Promise<ExportPlan> {
  return (await computePlan(options)).plan
}

// ---------------------------------------------------------------------------------------------
// Writing

/** Where the files of an export go while it is written: the temporary folder or the ZIP file. */
interface ExportSink {
  write(relative: string, data: Uint8Array, compress: boolean): Promise<void>
  /** The bytes of a file written already; null when the sink cannot read back (a ZIP). */
  readBack(relative: string): Promise<Uint8Array> | null
  /** Ends the writing (the ZIP's central directory). */
  close(): Promise<void>
  /** Removes what this export wrote (its own temporary folder or file, nothing else). */
  discard(): Promise<string | null>
}

function cannotCreate(target: string, error: unknown): ExportError {
  return new ExportError(
    exportProblem(
      'destination-unwritable',
      `cannot write next to ${target} (${errorCode(error) ?? describe(error)}): choose a folder that can be written`,
    ),
    { cause: error },
  )
}

async function removeTemporary(temp: string): Promise<string | null> {
  try {
    await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    return null
  } catch (error) {
    return `the temporary ${temp} could not be removed (${errorCode(error) ?? describe(error)})`
  }
}

async function folderSink(temp: string, target: string): Promise<ExportSink> {
  try {
    await mkdir(temp)
  } catch (error) {
    throw cannotCreate(target, error)
  }
  const folders = new Set<string>([temp])
  const fileOf = (relative: string) => safeJoin(temp, ...relative.split('/'))
  return {
    async write(relative, data) {
      const file = fileOf(relative)
      const folder = path.dirname(file)
      if (!folders.has(folder)) {
        await mkdir(folder, { recursive: true })
        folders.add(folder)
      }
      await writeFile(file, data, { flag: 'wx' })
    },
    readBack: (relative) => readFile(fileOf(relative)),
    close: () => Promise.resolve(),
    discard: () => removeTemporary(temp),
  }
}

async function zipSink(temp: string, target: string, modified: Date): Promise<ExportSink> {
  let writer: ZipWriter
  try {
    writer = await createZipWriter(temp)
  } catch (error) {
    throw cannotCreate(target, error)
  }
  let open = true
  return {
    // The writer throws a ZipLimitError beyond what a ZIP without ZIP64 holds (D-94).
    write: (relative, data, compress) => writer.add(relative, data, { compress, modified }),
    readBack: () => null,
    async close() {
      open = false
      await writer.close()
    },
    async discard() {
      if (open) {
        open = false
        try {
          await writer.abort()
        } catch {
          // the file is removed below anyway
        }
      }
      return removeTemporary(temp)
    },
  }
}

function throwIfCancelled(signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) throw new ExportError(exportProblem('cancelled', 'the export was cancelled'))
}

async function readSource(file: string): Promise<Uint8Array | null> {
  try {
    return await readFile(file)
  } catch {
    return null
  }
}

function sourceChanged(what: string): ExportError {
  return new ExportError(
    exportProblem('source-changed', `${what} changed while exporting: nothing was exported; run the export again`),
  )
}

/** True when LIBRARY/index.json still has the SHA-256 read by the plan. */
async function indexUnchanged(prepared: {
  readonly indexFile: string
  readonly indexSha256: string
}): Promise<boolean> {
  const again = await readSource(prepared.indexFile)
  return again !== null && sha256Hex(again) === prepared.indexSha256
}

const INDEX_CHANGED = 'LIBRARY/index.json of the collection'

function catalogueItem(record: AssetRecord): CatalogueItem {
  return {
    key: record.key,
    id: record.id,
    name: record.name,
    type: record.type,
    render: record.render,
    category: record.category,
    variant: record.variant,
    path: record.path,
    width: record.width,
    height: record.height,
  }
}

interface WriteContext {
  readonly prepared: Prepared & { readonly index: AssetIndex; readonly side: number; readonly indexSha256: string }
  readonly options: RunExportOptions
  readonly sink: ExportSink
  readonly at: Date
}

/**
 * Writes every file of the export into the sink but export.json, and returns export.json, which the
 * caller writes last, after the last check of the source and of the destination.
 */
async function writeExport({ prepared, options, sink, at }: WriteContext): Promise<ExportManifest> {
  const { profile, items, side, sides, index } = prepared
  const { signal } = options
  const wantsPng = profile.formats.includes('png')
  const several = severalSizes(sides)
  // One step per image written (each size of each element), and per sprite tile.
  const total = items.length * (several ? sides.length : profile.sprites === null ? 1 : 2)
  let done = 0
  const progress = (steps = 1) => {
    done += steps
    options.onProgress?.({ done, total })
  }
  let files = 0
  let bytes = 0
  const write = async (relative: string, data: Uint8Array | string, compress: boolean) => {
    const content = typeof data === 'string' ? Buffer.from(data, 'utf8') : data
    await sink.write(relative, content, compress)
    files += 1
    bytes += content.length
  }

  // The images, one element at a time; each source is checked against its SHA-256 first, decoded
  // once, and every size is derived from it, written, then dropped (D-154).
  const exportedBySide = new Map<number, AssetRecord[]>(sides.map((each) => [each, []]))
  const recordsOf = (each: number): AssetRecord[] => exportedBySide.get(each) ?? []
  const bad: string[] = []
  for (const item of items) {
    throwIfCancelled(signal)
    const source = await readSource(item.source)
    if (source === null || sha256Hex(source) !== item.record.sha256) bad.push(item.record.key)
    if (source === null || bad.length > 0 || !wantsPng) {
      progress(several ? sides.length : 1)
      continue
    }
    let images
    try {
      images = exportImages(source, item.record, sides)
    } catch (error) {
      if (error instanceof SizeMismatchError) {
        throw new ExportError(
          exportProblem('write-failed', `the image of ${item.record.key}: ${error.message}`, [item.record.key]),
          { cause: error },
        )
      }
      if (!(error instanceof EmptyReductionError)) throw error
      throw new ExportError(
        exportProblem(
          'write-failed',
          `the image of ${item.record.key} has ${error.message}: export it at a larger size`,
          [item.record.key],
        ),
        { cause: error },
      )
    }
    for (const [position, each] of sides.entries()) {
      const image = images[position]
      if (image === undefined) throw new RangeError('one image per side')
      await write(`${sizePrefix(sides, each)}${item.path}`, image.png, false)
      recordsOf(each).push(exportedRecord(item.record, item.path, image.facts, profile.languages))
      progress()
    }
  }
  const exported = recordsOf(side)
  if (bad.length > 0) {
    // An integration replaces images, then the index that names them: a changed index means the
    // library is moving on, not damaged.
    if (!(await indexUnchanged(prepared))) throw sourceChanged(INDEX_CHANGED)
    throw new ExportError(missingImagesProblem(bad))
  }

  // The sprite sheets, band by band: a tile is the exported image when it has the tile's size, the
  // source image reduced otherwise.
  if (profile.sprites !== null) {
    const tile = profile.sprites.tile
    const reuse = wantsPng && side === tile
    const sprites: SpriteItem[] = items.map((item, position) => ({
      key: item.record.key,
      render: item.record.render,
      type: item.record.type,
      loadTile: async () => {
        const kept = reuse ? sink.readBack(exported[position]?.path ?? item.path) : null
        let png: Uint8Array
        if (kept !== null) {
          png = await kept
        } else {
          const source = await readSource(item.source)
          if (source === null || sha256Hex(source) !== item.record.sha256) {
            throw sourceChanged(`the image of ${item.record.key}`)
          }
          png = source
        }
        return spriteTile(decodePng(png), tile)
      },
    }))
    const sheets = await buildSpriteSheets({
      items: sprites,
      settings: profile.sprites,
      writeSheet: (sheet) => write(sheet.path, sheet.bytes, false),
      ...(signal === undefined ? {} : { signal }),
      onTile: progress,
    })
    await write(EXPORT_FILES.sprites, stringifySpriteSheets(sheets), true)
  }
  throwIfCancelled(signal)

  // index.json, index.csv and catalogue.html of each size, in its folder for several sizes: each
  // folder then opens like an export of one size (paths relative to it).
  const formats = profile.formats
  const fileOf = (each: number, format: ExportFormat, name: string): string | null =>
    formats.includes(format) ? `${sizePrefix(sides, each)}${name}` : null
  for (const each of sides) {
    const records = recordsOf(each)
    const indexFile = fileOf(each, 'json', EXPORT_FILES.index)
    if (indexFile !== null) {
      await write(indexFile, stringifyAssetIndex(buildExportIndex(index, records, options.generator, at)), true)
    }
    const csvFile = fileOf(each, 'csv', EXPORT_FILES.csv)
    if (csvFile !== null) await write(csvFile, csvText(records, index.collection.minecraftVersion), true)
    const catalogueFile = fileOf(each, 'catalogue', EXPORT_FILES.catalogue)
    if (catalogueFile !== null) {
      const html = catalogueHtml({
        title: index.collection.name,
        minecraftVersion: index.collection.minecraftVersion,
        generatedAt: isoSecond(at),
        items: records.map(catalogueItem),
      })
      await write(catalogueFile, html, true)
    }
  }
  const schemas = schemaNames(profile)
  const { environment } = prepared
  for (const name of schemas) await write(schemaFile(name), schemaText(name, environment), true)

  const common = {
    format: FILE_FORMATS.exportManifest.format,
    formatVersion: exportManifestFormatVersion(several ? sides : undefined, environment),
    generator: { name: options.generator.name, version: options.generator.version },
    exportedAt: isoSecond(at),
    collection: index.collection,
    sourceIndexSha256: prepared.indexSha256,
    profile: { ...profile, zip: options.zip },
    scope: manifestScope(options.scope),
    size: side,
  }
  const counts = { assets: items.length, files, bytes }
  // mas.export 1.2 (D-238): only for a collection with packs or mods, so the game alone keeps its bytes.
  const withEnvironment = environment === undefined ? {} : { environment }
  if (!several) {
    // Exactly what mas.export 1.0 writes: no `sizes` anywhere.
    return {
      ...common,
      counts,
      contents: {
        index: formats.includes('json') ? EXPORT_FILES.index : null,
        csv: formats.includes('csv') ? EXPORT_FILES.csv : null,
        sprites: profile.sprites === null ? null : EXPORT_FILES.sprites,
        catalogue: formats.includes('catalogue') ? EXPORT_FILES.catalogue : null,
        schemas: schemas.map(schemaFile),
      },
      ...withEnvironment,
    }
  }
  return {
    ...common,
    sizes: [...sides],
    counts,
    contents: {
      index: null,
      csv: null,
      sprites: null,
      catalogue: null,
      schemas: schemas.map(schemaFile),
      sizes: sides.map((each) => ({
        size: each,
        folder: sizeFolder(each),
        index: fileOf(each, 'json', EXPORT_FILES.index),
        csv: fileOf(each, 'csv', EXPORT_FILES.csv),
        catalogue: fileOf(each, 'catalogue', EXPORT_FILES.catalogue),
      })),
    },
    ...withEnvironment,
  }
}

/** Puts the finished export at its destination; returns where a replaced export was moved. */
async function moveIntoPlace(temp: string, check: DestinationCheck, zip: boolean, at: Date): Promise<string | null> {
  if (check.state === 'previous-export') {
    const aside = await replacedPath(check.path, zip, at)
    await renameWithRetry(check.path, aside)
    try {
      await renameWithRetry(temp, check.path)
    } catch (error) {
      try {
        await renameWithRetry(aside, check.path)
      } catch (restoreError) {
        throw new Error(
          `${describe(error)}; the previous export stays at ${aside} (${errorCode(restoreError) ?? describe(restoreError)})`,
          { cause: restoreError },
        )
      }
      throw error
    }
    return aside
  }
  // An empty folder only: rmdir refuses a folder that holds anything.
  if (check.state === 'empty') await rmdir(check.path)
  await renameWithRetry(temp, check.path)
  return null
}

/**
 * Where the replaced export ends (D-93): renamed aside already, it goes to the Recycle Bin when the
 * recycler takes it and it is gone afterwards; otherwise it stays aside, and the reason is given. If
 * it is gone without the recycler saying so, it is `unconfirmed`, never said to stay aside.
 * Never throws: the new export is in place whatever happens here.
 */
async function disposePrevious(aside: string, recycle: Recycler): Promise<PreviousExport> {
  const kept = (reason: NonNullable<PreviousExport['reason']>, detail: string): PreviousExport => ({
    place: 'aside',
    path: aside,
    reason,
    detail: detail === '' ? reason : detail,
  })
  const notRecycled = async (reason: NonNullable<PreviousExport['reason']>, detail: string): Promise<PreviousExport> =>
    (await isGone(aside)) ? { ...kept(reason, detail), place: 'unconfirmed' } : kept(reason, detail)
  let outcome
  try {
    outcome = await recycle(aside)
  } catch (error) {
    return notRecycled('recycle-failed', `sending ${aside} to the Recycle Bin failed (${describe(error)})`)
  }
  if (!outcome.recycled) return notRecycled(outcome.reason, outcome.detail)
  try {
    await stat(aside)
    return kept('recycle-failed', `${aside} is still there after it was sent to the Recycle Bin`)
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') {
      return kept('recycle-failed', `${aside} cannot be checked (${errorCode(error) ?? describe(error)})`)
    }
  }
  return { place: 'recycle-bin', path: aside, reason: null, detail: null }
}

/** True only when the path is certainly no longer there (ENOENT); any other answer keeps it aside. */
async function isGone(target: string): Promise<boolean> {
  try {
    await stat(target)
    return false
  } catch (error) {
    return errorCode(error) === 'ENOENT'
  }
}

function asExportError(error: unknown, signal: AbortSignal | undefined, target: string): ExportError {
  if (error instanceof ExportError) return error
  if (signal?.aborted === true) {
    return new ExportError(exportProblem('cancelled', `the export was cancelled: nothing was written to ${target}`), {
      cause: error,
    })
  }
  const what = error instanceof ZipLimitError ? describe(error) : `${errorCode(error) ?? 'error'}: ${describe(error)}`
  return new ExportError(
    exportProblem(
      'write-failed',
      `writing the export to ${target} failed (${what}): nothing that looks valid was left`,
    ),
    { cause: error },
  )
}

function withCleanup(error: ExportError, cleanup: string | null): ExportError {
  if (cleanup === null) return error
  const [first, ...others] = error.problems
  if (first === undefined) return error
  return new ExportError([{ ...first, message: `${first.message}; ${cleanup}` }, ...others], { cause: error.cause })
}

/**
 * Exports. Throws an ExportError (codes of EXPORT_PROBLEM_CODES): the problems of the plan, a previous
 * export without `replace` (destination-not-empty), then while it runs source-changed, write-failed
 * or cancelled, in which case nothing that looks valid is left and the destination is untouched.
 * Never modifies the library.
 */
export async function runExport(options: RunExportOptions): Promise<ExportRunOutput> {
  const started = Date.now()
  const now = options.now ?? (() => new Date())
  const { prepared, check, plan } = await computePlan(options)
  if (plan.problems.length > 0) throw new ExportError(plan.problems)
  const { index, side, indexSha256 } = prepared
  if (index === null || side === null || indexSha256 === null)
    throw new RangeError('a plan without problems has an index')
  if (check.state === 'previous-export' && !options.replace) {
    throw new ExportError(
      exportProblem(
        'destination-not-empty',
        `${check.path} holds a previous export: confirm its replacement (it is moved aside, never deleted)`,
      ),
    )
  }
  throwIfCancelled(options.signal)

  const at = now()
  const temp = temporaryPath(check.path)
  const sink = options.zip ? await zipSink(temp, check.path, at) : await folderSink(temp, check.path)
  let manifest: ExportManifest
  let previous: string | null
  try {
    manifest = await writeExport({ prepared: { ...prepared, index, side, indexSha256 }, options, sink, at })
    if (!(await indexUnchanged({ indexFile: prepared.indexFile, indexSha256 }))) throw sourceChanged(INDEX_CHANGED)
    throwIfCancelled(options.signal)
    // The destination again, by name and by real path, just before the switch.
    const recheck = await checkDestination(check.path, options.zip, prepared.libraryRoot, options.pathContext)
    if (recheck.state !== check.state) {
      throw new ExportError(
        destinationProblems(recheck)[0] ??
          exportProblem('destination-not-empty', `${check.path} changed while exporting: run the export again`),
      )
    }
    // Last, just before the switch: a temporary left by a process killed earlier holds no export.json
    // (D-93); a ZIP gets its central directory only then, so an earlier one cannot be read at all.
    await sink.write(EXPORT_FILES.manifest, Buffer.from(stringifyExportManifest(manifest), 'utf8'), true)
    await sink.close()
    previous = await moveIntoPlace(temp, check, options.zip, now())
  } catch (error) {
    throw withCleanup(asExportError(error, options.signal, check.path), await sink.discard())
  }
  // After the switch: the new export is in place, whatever becomes of the previous one.
  const previousExport = previous === null ? null : await disposePrevious(previous, options.recycle ?? sendToRecycleBin)
  return {
    schema: CLI_OUTPUT_SCHEMA_VERSION,
    library: prepared.libraryRoot,
    collectionId: options.collectionId,
    destination: check.path,
    zip: options.zip,
    previous,
    previousExport,
    manifest,
    durationMs: Math.max(0, Date.now() - started),
    warnings: prepared.warnings,
    warningDetails: prepared.warningDetails,
  }
}
