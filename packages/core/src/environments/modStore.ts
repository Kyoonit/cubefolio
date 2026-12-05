// The Fabric mods Cubefolio keeps, <data>/environments/mods/ (wave U6B, D-220): each one a jar named by
// its SHA-256, its nested jars extracted under nested/ by their own SHA-256, and a record written last.
// A jar chosen by the user is untrusted input, checked as the pack store checks a ZIP (D-210):
//
// - the jar is copied byte for byte into the store under a temporary name, its SHA-256 computed on the
//   way, and the copy is what gets checked: the source is never read again (it may change meanwhile);
// - the copy is opened only with platform/archive openArchive: names that leave the jar, links,
//   encryption and duplicates refuse it, the entry count is bounded, every entry is decompressed once
//   and bounded on its real bytes (per entry, in total over the jar and its nested jars, and by its
//   compression ratio, which openArchive does not bound);
// - fabric.mod.json at the root is read by Fabric Loader's rules (fabricModJson.ts); since wave U6C
//   (D-230) META-INF/neoforge.mods.toml by FancyModLoader's (neoforgeModsToml.ts), `${file.jarVersion}`
//   taken from the jar's own manifest; a jar with both descriptors is refused `several-loaders`; a
//   Forge descriptor (META-INF/mods.toml alone) is recognised only to say Forge is not supported (D-229);
// - the nested jars fabric.mod.json lists (`jars`), or META-INF/jarjar/metadata.json lists (NeoForge's
//   Jar-in-Jar, read at every level as JarSelector.detect does), are checked the same way, recursively,
//   at most MAX_NESTED_DEPTH levels and MAX_NESTED_JARS jars; any problem in one refuses the whole jar.
//
// The nested jars are moved to nested/<sha256>.jar first, then the jar to <sha256>.jar, then
// <sha256>.json is written atomically, last: a record always names complete files. Nothing is ever
// deleted from the store (I-5): a refused or cancelled import removes only its own temporary files, and
// an import removes the temporary files of imports that never ended (our own name, untouched for an hour).
import { createHash, randomBytes } from 'node:crypto'
import { lstat, mkdir, open, readdir, readFile, rename, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import {
  AssetNamespaceSchema,
  type ClassVersion,
  type FabricModMetadata,
  FILE_FORMATS,
  type JarJarEntry,
  JarJarEntrySchema,
  JarPathSchema,
  type KeptModLoader,
  MAX_MOD_IMPORT_FILES,
  MAX_NESTED_DEPTH,
  MAX_NESTED_JARS,
  type ModImport,
  type ModImportRefusal,
  type ModImportRefusalCode,
  type ModLoader,
  type ModRecord,
  modRecordFormatVersion,
  ModRecordSchema,
  type NeoForgeModMetadata,
  type NestedMod,
  Sha256Schema,
  SourceNameSchema,
} from '@mas/contracts'
import { ArchiveError, type ArchiveReader, openArchive } from '../platform/archive.ts'
import { atomicWriteFile, errorCode } from '../platform/atomicWrite.ts'
import { SafePathError, safeJoin } from '../platform/safePath.ts'
import { classFileMajor, highestClassVersion } from './classVersion.ts'
import { stripInvisible } from './displayText.ts'
import { FabricModJsonError, MAX_FABRIC_MOD_JSON_BYTES, parseFabricModJson } from './fabricModJson.ts'
import { parseVersionRange } from './mavenVersions.ts'
import { forgeModsTomlModId, NeoForgeModsTomlError, parseNeoForgeModsToml } from './neoforgeModsToml.ts'
import {
  ENVIRONMENTS_FOLDER,
  type ModImportOne,
  MODS_FOLDER,
  type ModStore,
  type ModStoreOptions,
  NESTED_MODS_FOLDER,
} from './types.ts'

const MIB = 1024 * 1024

export const MOD_IMPORT_LIMITS = {
  /** Bytes of the imported jar file. */
  maxJarBytes: 1024 * MIB,
  /** Entries of one jar, folders included: the imported jar, and each nested jar on its own. */
  maxEntries: 100_000,
  /** Bytes of one entry, decompressed (a nested jar is an entry of its parent). */
  maxEntryBytes: 256 * MIB,
  /** Bytes of every entry of the jar and of all its nested jars together, decompressed. */
  maxTotalBytes: 4096 * MIB,
  /**
   * An entry above `ratioFloorBytes` may not inflate to more than `maxRatio` times its compressed
   * size: a decompression bomb is refused from its declared sizes, before it is inflated (openArchive
   * holds every entry to the size it declares, so the declared size is the real one).
   */
  maxRatio: 200,
  ratioFloorBytes: MIB,
  /** fabric.mod.json and the NeoForge or Forge descriptor: what fabricModJson.ts reads at most. */
  maxMetadataBytes: MAX_FABRIC_MOD_JSON_BYTES,
} as const

const FABRIC_MOD_JSON = 'fabric.mod.json'
const NEOFORGE_DESCRIPTOR = 'META-INF/neoforge.mods.toml'
const FORGE_DESCRIPTOR = 'META-INF/mods.toml'
const QUILT_MOD_JSON = 'quilt.mod.json'
/** JarJarSelector's Constants.CONTAINED_JARS_METADATA_PATH (0.4.1 and 0.5.x). */
const JARJAR_METADATA = 'META-INF/jarjar/metadata.json'
const MANIFEST = 'META-INF/MANIFEST.MF'
/** IModFile.Type: the values JarModsDotTomlModFileReader.getModType accepts for `FMLModType`. */
const FML_MOD_TYPES = new Set(['MOD', 'LIBRARY', 'GAMELIBRARY'])
const COPY_CHUNK_BYTES = MIB
/** The temporary files of an import (session `temp()`): `.import-<16 hex>-<n>.tmp`. */
const TEMP_NAME = /^\.import-[0-9a-f]{16}-\d+\.tmp$/
/** A temporary file untouched for this long belongs to an import that never ended. */
const STALE_TEMP_MS = 60 * 60 * 1000
const DEFAULT_FILE_NAME = 'mod.jar'
/** ModImportRefusalSchema bounds. */
const MAX_DETAIL = 2048
const MAX_MOD_ID = 256
/** ClassVersionSchema `file`. */
const MAX_CLASS_FILE = 2048

const isoSecond = (at: Date) => at.toISOString().replace(/\.\d{3}Z$/, 'Z')
const clip = (text: string, max: number) => (text.length <= max ? text : `…${text.slice(text.length - max + 1)}`)

/** A jar refused at import: `code` for the window and the command line (D-220). */
export class ModImportError extends Error {
  readonly code: ModImportRefusalCode
  /** The path given to import. */
  readonly file: string
  /** loader-not-supported: the loader read from the jar's descriptor; else null. */
  readonly loader: ModLoader | null
  /** The mod id read, when one was read. */
  readonly modId: string | null
  /** invalid-mod-metadata: the field; unsafe-entry, too-large, corrupt: the entry; nested-jar: the nested jar's path. */
  readonly detail: string | null

  constructor(
    code: ModImportRefusalCode,
    file: string,
    message: string,
    options?: ErrorOptions & {
      readonly loader?: ModLoader | null
      readonly modId?: string | null
      readonly detail?: string | null
    },
  ) {
    super(message, options)
    this.name = 'ModImportError'
    this.code = code
    this.file = file
    this.loader = options?.loader ?? null
    this.modId = options?.modId ?? null
    this.detail = options?.detail ?? null
  }

  /** The refusal as `mods.import` reports it (ModImportRefusalSchema). */
  toRefusal(): ModImportRefusal {
    return {
      file: this.file === '' ? '?' : clip(this.file, 32767),
      code: this.code,
      message: this.message === '' ? this.code : this.message,
      loader: this.loader,
      modId: this.modId === null ? null : clip(this.modId, MAX_MOD_ID),
      detail: this.detail === null ? null : clip(this.detail, MAX_DETAIL),
    }
  }
}

/** The record of a mod cannot be read, or the mod is not kept: `list()` reports it, `get()` and `approve()` throw it. */
export class ModRecordError extends Error {
  readonly sha256: string
  constructor(sha256: string, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'ModRecordError'
    this.sha256 = sha256
  }
}

/**
 * A name from a file name or a mod's name: bidirectional and invisible characters removed (U6B review
 * P3: the D-225 warning names the mod), control characters replaced, at most 200 characters.
 */
export function modNameFrom(raw: string, fallback: string): string {
  const printable = stripInvisible(raw)
  let name = ''
  for (const character of printable.trim()) {
    if (name.length + character.length > 200) break
    name += character
  }
  name = name.trim()
  return SourceNameSchema.safeParse(name).success ? name : fallback
}

/**
 * A main attribute of a jar manifest (META-INF/MANIFEST.MF), as java.util.jar.Manifest reads it: the
 * main section ends at the first empty line, a line starting with one space continues the previous
 * one, names compare without case (Attributes.Name). Null when absent. Wave U6C: FancyModLoader's
 * ModFile takes `Implementation-Version` for `${file.jarVersion}` and JarModsDotTomlModFileReader reads
 * `FMLModType`.
 */
export function manifestMainAttribute(bytes: Uint8Array, name: string): string | null {
  const lines = Buffer.from(bytes)
    .toString('utf8')
    .split(/\r\n|\r|\n/)
  const unfolded: string[] = []
  for (const line of lines) {
    if (line === '') break
    if (line.startsWith(' ') && unfolded.length > 0) unfolded[unfolded.length - 1] += line.slice(1)
    else unfolded.push(line)
  }
  const wanted = name.toLowerCase()
  for (const line of unfolded) {
    const colon = line.indexOf(': ')
    if (colon > 0 && line.slice(0, colon).toLowerCase() === wanted) return line.slice(colon + 2)
  }
  return null
}

/** One jar META-INF/jarjar/metadata.json lists: its path inside the jar and its entry. */
interface JarJarListed {
  readonly path: string
  readonly jarJar: JarJarEntry
}

/**
 * META-INF/jarjar/metadata.json as JarJarMetadata's serializers read it (ContainedJarMetadataSerializer:
 * `identifier.group`, `identifier.artifact`, `version.range`, `version.artifactVersion`, `path`;
 * `isObfuscated` ignored). JarSelector logs a file it cannot parse and loads none of its jars; D-230
 * refuses it instead, so that a kept mod never misses a jar it lists. `range` must be a range
 * maven-artifact reads (VersionRangeSerializer: createFromVersionSpec). The same path listed twice with
 * the same entry is one jar; with two different entries it is refused. Throws an Error whose message
 * says what is wrong.
 */
export function parseJarJarMetadata(bytes: Uint8Array): JarJarListed[] {
  let json: unknown
  try {
    json = JSON.parse(
      Buffer.from(bytes)
        .toString('utf8')
        .replace(/^\uFEFF/, ''),
    )
  } catch {
    throw new Error(`${JARJAR_METADATA} is not JSON`)
  }
  const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
  if (!isObject(json) || !Array.isArray(json.jars)) throw new Error(`${JARJAR_METADATA} has no "jars" list`)
  const listed = new Map<string, JarJarListed>()
  for (const [index, raw] of json.jars.entries()) {
    const where = `${JARJAR_METADATA} jars[${index}]`
    const identifier = isObject(raw) ? raw.identifier : undefined
    const version = isObject(raw) ? raw.version : undefined
    const text = (value: unknown) => (typeof value === 'string' ? value : undefined)
    const candidate = {
      group: text(isObject(identifier) ? identifier.group : undefined),
      artifact: text(isObject(identifier) ? identifier.artifact : undefined),
      version: text(isObject(version) ? version.artifactVersion : undefined),
      range: text(isObject(version) ? version.range : undefined),
    }
    const entry = JarJarEntrySchema.safeParse(candidate)
    if (!entry.success)
      throw new Error(
        `${where}: identifier.group, identifier.artifact, version.range and version.artifactVersion must be strings`,
      )
    try {
      parseVersionRange(entry.data.range)
    } catch (error) {
      throw new Error(
        `${where}: version.range ${JSON.stringify(entry.data.range)} is not a Maven version range (${error instanceof Error ? error.message : String(error)})`,
        { cause: error },
      )
    }
    const jarPath = isObject(raw) ? raw.path : undefined
    if (typeof jarPath !== 'string' || !isSafeJarPath(jarPath)) {
      throw new Error(`${where}: path ${JSON.stringify(jarPath)} is not a plain path inside the jar`)
    }
    const before = listed.get(jarPath)
    if (before !== undefined && JSON.stringify(before.jarJar) !== JSON.stringify(entry.data)) {
      throw new Error(`${where}: ${jarPath} is listed twice with different entries`)
    }
    listed.set(jarPath, { path: jarPath, jarJar: entry.data })
  }
  return [...listed.values()]
}

/** A path inside a jar that names one entry and cannot leave it (platform/safePath, JarPathSchema). */
function isSafeJarPath(jarPath: string): boolean {
  try {
    safeJoin('/', jarPath)
  } catch (error) {
    if (error instanceof SafePathError) return false
    throw error
  }
  return JarPathSchema.safeParse(jarPath).success
}

/**
 * The text of a record file, its keys in the order U6B wrote them (loader and its metadata after
 * `files`): the record schema of wave U6C lists them last, and a parsed record follows the schema's
 * order, so a Fabric record would otherwise no longer be written byte for byte as before (D-230).
 */
export function modRecordText(record: ModRecord): string {
  const valid = ModRecordSchema.parse(record)
  const head = {
    format: valid.format,
    formatVersion: valid.formatVersion,
    sha256: valid.sha256,
    fileName: valid.fileName,
    name: valid.name,
    importedAt: valid.importedAt,
    bytes: valid.bytes,
    files: valid.files,
    loader: valid.loader,
  }
  const tail = {
    nested: valid.nested,
    classVersion: valid.classVersion,
    assetNamespaces: valid.assetNamespaces,
    approvedAt: valid.approvedAt,
  }
  const ordered =
    valid.loader === 'fabric'
      ? { ...head, fabric: valid.fabric, ...tail }
      : { ...head, neoforge: valid.neoforge, ...tail }
  return `${JSON.stringify(ordered, null, 2)}\n`
}

/** A refusal that names no mod yet, given the id of the imported jar's mod. */
function withModId(error: unknown, modId: string): unknown {
  if (!(error instanceof ModImportError) || error.modId !== null) return error
  return new ModImportError(error.code, error.file, error.message, {
    cause: error.cause,
    loader: error.loader,
    modId,
    detail: error.detail,
  })
}

function checkSha(sha256: string): void {
  if (!Sha256Schema.safeParse(sha256).success) throw new RangeError(`not a SHA-256: ${JSON.stringify(sha256)}`)
}

function throwIfCancelled(input: string, signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) throw new ModImportError('cancelled', input, `import of ${input} cancelled`)
}

/** SHA-256 of a file, streamed; null when it cannot be read. */
async function sha256OfFile(file: string): Promise<string | null> {
  try {
    const hash = createHash('sha256')
    const handle = await open(file, 'r')
    try {
      const buffer = Buffer.alloc(COPY_CHUNK_BYTES)
      for (;;) {
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, null)
        if (bytesRead === 0) break
        hash.update(buffer.subarray(0, bytesRead))
      }
    } finally {
      await handle.close()
    }
    return hash.digest('hex')
  } catch {
    return null
  }
}

/**
 * Where a problem was found: the imported jar itself, or one of its nested jars (`chain`: the jar
 * paths from the imported jar down to it, joined with `!/`).
 */
type Scope = { readonly kind: 'jar' } | { readonly kind: 'nested'; readonly chain: string }
const TOP: Scope = { kind: 'jar' }

/** A class whose version counts (D-221): not a module descriptor, not a class of a multi-release folder. */
function countsForClassVersion(name: string): boolean {
  // module-info.class is never loaded as a class (Java 8 ignores it), and META-INF/versions/<n>/ is
  // read only by a runtime of release n or later: neither keeps an older runtime from loading the mod.
  return name.endsWith('.class') && !/(^|\/)module-info\.class$/.test(name) && !name.startsWith('META-INF/versions/')
}

/** The namespace of `assets/<namespace>/<path>`, when the game reads it as one. */
function namespaceOf(name: string): string | null {
  const match = /^assets\/([^/]+)\/[^/]/.exec(name)
  if (match === null) return null
  const namespace = match[1] as string
  return AssetNamespaceSchema.safeParse(namespace).success ? namespace : null
}

/** What one jar holds, once every entry has been read. */
interface Inspected {
  /** null: a nested jar without fabric.mod.json (or a NeoForge jar). */
  readonly fabric: FabricModMetadata | null
  /** Wave U6C: its neoforge.mods.toml; null for a Fabric jar, or a nested plain library. */
  readonly neoforge: NeoForgeModMetadata | null
  /** File entries. */
  readonly files: number
  /** Class files that count for the class version, with their major version; names inside this jar. */
  readonly classes: readonly { readonly name: string; readonly major: number }[]
  readonly namespaces: ReadonlySet<string>
  /** The nested jars its metadata lists, in its order, each written to a temporary file. */
  readonly nested: readonly NestedFile[]
}

interface NestedFile {
  /** Its path inside the jar that holds it. */
  readonly entry: string
  readonly sha256: string
  readonly bytes: number
  readonly temp: string
  /** Wave U6C: its entry in META-INF/jarjar/metadata.json; null for a Fabric nested jar. */
  readonly jarJar: JarJarEntry | null
}

/** The nested jars a jar's metadata lists: fabric.mod.json `jars`, or META-INF/jarjar/metadata.json. */
interface NestedList {
  readonly loader: KeptModLoader
  readonly jars: readonly { readonly path: string; readonly jarJar: JarJarEntry | null }[]
}

export function createModStore(options: ModStoreOptions): ModStore {
  const dir = path.join(options.dataDir, ENVIRONMENTS_FOLDER, MODS_FOLDER)
  const nestedDir = path.join(dir, NESTED_MODS_FOLDER)
  const now = options.now ?? (() => new Date())
  const logger = options.logger

  const jarPath = (sha256: string) => {
    checkSha(sha256)
    return path.join(dir, `${sha256}.jar`)
  }
  const nestedJarPath = (sha256: string) => {
    checkSha(sha256)
    return path.join(nestedDir, `${sha256}.jar`)
  }
  const recordPath = (sha256: string) => path.join(dir, `${sha256}.json`)

  /** The record as written, whatever its jar: null when absent; ModRecordError when it is not valid. */
  async function readRecordFile(sha256: string): Promise<ModRecord | null> {
    let text: string
    try {
      text = await readFile(recordPath(sha256), 'utf8')
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return null
      throw error
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch (error) {
      throw new ModRecordError(sha256, `the record of mod ${sha256} is not JSON`, { cause: error })
    }
    const result = ModRecordSchema.safeParse(parsed)
    if (!result.success) {
      throw new ModRecordError(sha256, `the record of mod ${sha256} is not valid: ${result.error.message}`)
    }
    if (result.data.sha256 !== sha256) {
      throw new ModRecordError(sha256, `the record ${sha256}.json names another mod (${result.data.sha256})`)
    }
    return result.data
  }

  /** The record of `sha256`; null when it or its jar is absent; ModRecordError when it is not valid. */
  async function readRecord(sha256: string): Promise<ModRecord | null> {
    const record = await readRecordFile(sha256)
    if (record === null) return null
    const jar = await stat(jarPath(sha256)).catch((error: unknown) => {
      if (errorCode(error) === 'ENOENT') return null
      throw error
    })
    if (jar === null) return null
    if (!jar.isFile() || jar.size !== record.bytes) {
      throw new ModRecordError(
        sha256,
        `the kept jar of the mod ${record.name} (${sha256}) does not have the ${record.bytes} bytes it was imported with: it was damaged or changed after its import; import it again`,
      )
    }
    return record
  }

  /**
   * The record already kept for `sha256` when its jar and every nested jar still hold their bytes
   * (then nothing is written). A kept file damaged since, even at the same size, is not present: the
   * import goes on and replaces it ("import it again").
   */
  async function present(sha256: string): Promise<ModRecord | null> {
    const record = await readRecord(sha256).catch(() => null)
    if (record === null || (await sha256OfFile(jarPath(sha256))) !== sha256) return null
    for (const sha of new Set(record.nested.map((nested) => nested.sha256))) {
      if ((await sha256OfFile(nestedJarPath(sha))) !== sha) return null
    }
    return record
  }

  /**
   * The temporary files of imports that never ended (a crash, a power cut): only names of our own
   * pattern, regular files, untouched for STALE_TEMP_MS (an import running now in another process
   * writes its files as it goes). Anything else in the store is never touched (I-5). U6B review P3.
   */
  async function removeStaleTemps(): Promise<void> {
    let names: string[]
    try {
      names = await readdir(dir)
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return
      throw error
    }
    for (const name of names) {
      if (!TEMP_NAME.test(name)) continue
      const file = path.join(dir, name)
      const info = await lstat(file).catch(() => null)
      if (info === null || !info.isFile() || Date.now() - info.mtimeMs < STALE_TEMP_MS) continue
      await rm(file, { force: true }).then(
        () => logger?.info('temporary file of an import that never ended removed', { temp: file }),
        (error: unknown) =>
          logger?.warn('temporary file of a mod import not removed', { temp: file, code: errorCode(error) }),
      )
    }
  }

  /** One import: the temporary files it made, all removed unless moved into place. */
  function session(input: string, signal: AbortSignal | undefined) {
    const id = randomBytes(8).toString('hex')
    const temps: string[] = []
    const budget = { remaining: MOD_IMPORT_LIMITS.maxTotalBytes }
    return {
      input,
      signal,
      budget,
      temp(): string {
        // TEMP_NAME: removeStaleTemps knows this name.
        const file = path.join(dir, `.import-${id}-${temps.length}.tmp`)
        temps.push(file)
        return file
      },
      /**
       * The refusal as the user reads it: an archive error names the file it opened, the store's
       * temporary copy; the user chose the jar `input` (U6B R wording). Every temporary path is named so.
       */
      named(error: ModImportError): ModImportError {
        const message = temps.reduce((text, temp) => text.split(temp).join(input), error.message)
        if (message === error.message) return error
        return new ModImportError(error.code, error.file, message, {
          cause: error.cause,
          loader: error.loader,
          modId: error.modId,
          detail: error.detail,
        })
      },
      async cleanup(): Promise<void> {
        for (const temp of temps) {
          await rm(temp, { force: true }).catch((error: unknown) => {
            logger?.warn('temporary file of a mod import not removed', { temp, code: errorCode(error) })
          })
        }
      },
    }
  }
  type Session = ReturnType<typeof session>

  /** The refusal of an archive problem, in the jar or in one of its nested jars. */
  function fromArchiveError(s: Session, scope: Scope, error: ArchiveError, opening: boolean): ModImportError {
    if (scope.kind === 'nested') {
      const detail = error.entry === null ? scope.chain : `${scope.chain}!/${error.entry}`
      return new ModImportError('nested-jar', s.input, `the nested jar ${scope.chain} is refused: ${error.message}`, {
        cause: error,
        detail,
      })
    }
    const code: ModImportRefusalCode = (() => {
      switch (error.problem) {
        case 'unreadable':
          return opening ? 'not-a-jar' : 'corrupt'
        case 'invalid-name':
        case 'link':
          return 'unsafe-entry'
        case 'encrypted':
          return 'encrypted'
        case 'too-many-entries':
          return 'too-many-entries'
        case 'entry-too-large':
        case 'archive-too-large':
          return 'too-large'
        case 'size-mismatch':
        case 'not-found':
          return 'corrupt'
      }
    })()
    return new ModImportError(code, s.input, error.message, { cause: error, detail: error.entry })
  }

  /** A problem that is not an archive's: in the jar itself (`code`), or nested-jar naming the nested jar. */
  function refuse(
    s: Session,
    scope: Scope,
    code: ModImportRefusalCode,
    entry: string | null,
    message: string,
    options?: ErrorOptions & { readonly modId?: string | null },
  ): ModImportError {
    if (scope.kind === 'nested') {
      return new ModImportError('nested-jar', s.input, `the nested jar ${scope.chain} is refused: ${message}`, {
        ...options,
        detail: entry === null ? scope.chain : `${scope.chain}!/${entry}`,
      })
    }
    return new ModImportError(code, s.input, message, { ...options, detail: entry })
  }

  async function readEntry(
    s: Session,
    scope: Scope,
    archive: ArchiveReader,
    name: string,
    maxBytes?: number,
  ): Promise<Buffer> {
    try {
      return await archive.read(name, maxBytes === undefined ? {} : { maxBytes })
    } catch (error) {
      if (error instanceof ArchiveError) throw fromArchiveError(s, scope, error, false)
      throw error
    }
  }

  function parseFabric(s: Session, scope: Scope, bytes: Uint8Array): FabricModMetadata {
    try {
      return parseFabricModJson(bytes)
    } catch (error) {
      if (error instanceof FabricModJsonError) {
        const field = error.field ?? null
        if (scope.kind === 'nested') {
          throw refuse(s, scope, 'nested-jar', FABRIC_MOD_JSON, `its fabric.mod.json: ${error.message}`, {
            cause: error,
          })
        }
        throw new ModImportError('invalid-mod-metadata', s.input, error.message, { cause: error, detail: field })
      }
      throw error
    }
  }

  /**
   * neoforge.mods.toml read by FancyModLoader's rules (neoforgeModsToml.ts), `${file.jarVersion}` from
   * this jar's own manifest (ModFile: `Implementation-Version` of its main attributes).
   */
  async function parseNeoForge(s: Session, scope: Scope, archive: ArchiveReader): Promise<NeoForgeModMetadata> {
    const bytes = await readMetadata(s, scope, archive, NEOFORGE_DESCRIPTOR)
    const manifest =
      archive.info(MANIFEST)?.directory === false ? await readMetadata(s, scope, archive, MANIFEST) : null
    const implementationVersion = manifest === null ? null : manifestMainAttribute(manifest, 'Implementation-Version')
    try {
      return parseNeoForgeModsToml(bytes, { implementationVersion })
    } catch (error) {
      if (error instanceof NeoForgeModsTomlError) {
        if (scope.kind === 'nested') {
          throw refuse(s, scope, 'nested-jar', NEOFORGE_DESCRIPTOR, `its neoforge.mods.toml: ${error.message}`, {
            cause: error,
          })
        }
        const detail = error.field ?? (error.line === undefined || error.line === null ? null : `line ${error.line}`)
        throw new ModImportError('invalid-mod-metadata', s.input, error.message, { cause: error, detail })
      }
      throw error
    }
  }

  /** A metadata entry, at most maxMetadataBytes: a larger one is invalid metadata (nested-jar when nested). */
  async function readMetadata(s: Session, scope: Scope, archive: ArchiveReader, name: string): Promise<Buffer> {
    return readEntry(s, scope, archive, name, MOD_IMPORT_LIMITS.maxMetadataBytes).catch((error: unknown) => {
      if (error instanceof ModImportError && error.code === 'too-large') {
        throw new ModImportError(
          'invalid-mod-metadata',
          s.input,
          `${name} is larger than ${MOD_IMPORT_LIMITS.maxMetadataBytes} bytes`,
          { cause: error, detail: name },
        )
      }
      throw error
    })
  }

  /**
   * The nested jars of a NeoForge jar (D-230): those META-INF/jarjar/metadata.json lists, read in every
   * jar, mod or library (JarSelector.recursivelyDetectContainedJars), and the manifest's `FMLModType`,
   * which FancyModLoader refuses when it is not a type it knows (JarModsDotTomlModFileReader.getModType).
   */
  async function neoforgeNested(s: Session, scope: Scope, archive: ArchiveReader): Promise<NestedList> {
    if (archive.info(MANIFEST)?.directory === false) {
      const type = manifestMainAttribute(await readMetadata(s, scope, archive, MANIFEST), 'FMLModType')
      if (type !== null && !FML_MOD_TYPES.has(type)) {
        throw refuse(
          s,
          scope,
          'invalid-mod-metadata',
          MANIFEST,
          `its manifest names an unknown FMLModType ${JSON.stringify(type)}`,
        )
      }
    }
    if (archive.info(JARJAR_METADATA)?.directory !== false) return { loader: 'neoforge', jars: [] }
    const bytes = await readMetadata(s, scope, archive, JARJAR_METADATA)
    try {
      return { loader: 'neoforge', jars: parseJarJarMetadata(bytes) }
    } catch (error) {
      throw refuse(s, scope, 'nested-jar', JARJAR_METADATA, error instanceof Error ? error.message : String(error), {
        cause: error,
      })
    }
  }

  /**
   * Reads every entry of an open jar once (names, sizes and ratio checked), collects its classes and
   * namespaces, and writes the nested jars `list` names to temporary files. Closes nothing.
   */
  async function readAll(
    s: Session,
    scope: Scope,
    archive: ArchiveReader,
    metadata: { readonly fabric: FabricModMetadata | null; readonly neoforge: NeoForgeModMetadata | null },
    list: NestedList,
  ): Promise<Inspected> {
    // Fabric Loader reads each nested jar once (a set of paths, ModDiscoverer.computeJarFile) and only
    // an entry that is a file whose name ends with ".jar" (isValidNestedJarEntry); JarSelector reads
    // each path metadata.json lists (JarInJarDependencyLocator.loadModFileFrom: findResource), whatever
    // its name, and skips an absent one with a warning. D-220 and D-230 refuse what the loader would
    // skip, so that a kept mod never misses a jar it lists.
    const listedBy = list.loader === 'fabric' ? 'fabric.mod.json' : JARJAR_METADATA
    const jarJarOf = new Map(list.jars.map((jar) => [jar.path, jar.jarJar]))
    const jars = [...new Set(list.jars.map((jar) => jar.path))]
    for (const jar of jars) {
      const info = archive.info(jar)
      if (info === undefined || info.directory) {
        throw refuse(s, scope, 'nested-jar', jar, `${listedBy} lists the nested jar ${jar}, which is not in the jar`)
      }
      if (list.loader === 'fabric' && !jar.endsWith('.jar')) {
        throw refuse(
          s,
          scope,
          'nested-jar',
          jar,
          `fabric.mod.json lists ${jar} as a nested jar: its name does not end with .jar, so Fabric Loader would skip it`,
        )
      }
    }
    const wanted = new Set(jars)
    const written = new Map<string, NestedFile>()
    const classes: { name: string; major: number }[] = []
    const namespaces = new Set<string>()
    let files = 0
    for (const entry of archive.entries) {
      throwIfCancelled(s.input, s.signal)
      if (entry.directory) continue
      files++
      if (
        entry.size > MOD_IMPORT_LIMITS.ratioFloorBytes &&
        entry.size > MOD_IMPORT_LIMITS.maxRatio * entry.compressedSize
      ) {
        throw refuse(
          s,
          scope,
          'too-large',
          entry.name,
          `${entry.name} inflates from ${entry.compressedSize} to ${entry.size} bytes, more than ${MOD_IMPORT_LIMITS.maxRatio} times: a decompression bomb`,
        )
      }
      const bytes = await readEntry(s, scope, archive, entry.name)
      if (countsForClassVersion(entry.name)) {
        const major = classFileMajor(bytes)
        if (major !== null) classes.push({ name: entry.name, major })
      }
      const namespace = namespaceOf(entry.name)
      if (namespace !== null) namespaces.add(namespace)
      if (wanted.has(entry.name)) {
        const temp = s.temp()
        const handle = await open(temp, 'wx')
        try {
          await handle.writeFile(bytes)
          await handle.sync()
        } finally {
          await handle.close()
        }
        const sha256 = createHash('sha256').update(bytes).digest('hex')
        written.set(entry.name, {
          entry: entry.name,
          sha256,
          bytes: bytes.length,
          temp,
          jarJar: jarJarOf.get(entry.name) ?? null,
        })
      }
    }
    s.budget.remaining -= archive.bytesRead
    return {
      ...metadata,
      files,
      classes,
      namespaces,
      nested: jars.map((jar) => written.get(jar) as NestedFile),
    }
  }

  async function openChecked(s: Session, scope: Scope, file: string): Promise<ArchiveReader> {
    try {
      return await openArchive(file, {
        maxEntries: MOD_IMPORT_LIMITS.maxEntries,
        maxEntryBytes: MOD_IMPORT_LIMITS.maxEntryBytes,
        maxTotalBytes: Math.max(0, s.budget.remaining),
      })
    } catch (error) {
      if (error instanceof ArchiveError) throw fromArchiveError(s, scope, error, true)
      throw error
    }
  }

  /**
   * The imported jar: its loader first (Fabric, or NeoForge since wave U6C), then every entry. A jar
   * with both descriptors is refused `several-loaders` (D-230): Fabric Loader would load it as a Fabric
   * mod and FancyModLoader as a NeoForge one, and which one Cubefolio launches is not the user's choice.
   */
  async function inspectJar(s: Session, temp: string): Promise<Inspected> {
    const archive = await openChecked(s, TOP, temp)
    try {
      const isFile = (name: string) => archive.info(name)?.directory === false
      const fabricFile = isFile(FABRIC_MOD_JSON)
      const neoforgeFile = isFile(NEOFORGE_DESCRIPTOR)
      if (fabricFile && neoforgeFile) {
        throw new ModImportError(
          'several-loaders',
          s.input,
          `${s.input} is both a Fabric mod (fabric.mod.json) and a NeoForge mod (${NEOFORGE_DESCRIPTOR}): Cubefolio cannot tell which loader it is meant for`,
          { detail: `${FABRIC_MOD_JSON}, ${NEOFORGE_DESCRIPTOR}` },
        )
      }
      if (!fabricFile && !neoforgeFile) {
        // FancyModLoader reads META-INF/neoforge.mods.toml only (JarModsDotTomlModFileReader.MODS_TOML):
        // META-INF/mods.toml alone is a Forge mod (or a NeoForge mod before 1.20.5), D-229.
        if (isFile(FORGE_DESCRIPTOR)) {
          // The id only names the mod in the refusal: a descriptor that cannot be read leaves it null.
          const modId = await archive
            .read(FORGE_DESCRIPTOR, { maxBytes: MOD_IMPORT_LIMITS.maxMetadataBytes })
            .then((bytes) => forgeModsTomlModId(bytes))
            .catch(() => null)
          const named = modId === null ? 'a' : `the ${modId}`
          throw new ModImportError(
            'loader-not-supported',
            s.input,
            `${s.input} is ${named} Forge mod (META-INF/mods.toml): Forge is not supported, only Fabric and NeoForge mods`,
            { loader: 'forge', modId, detail: FORGE_DESCRIPTOR },
          )
        }
        // Fabric Loader reads fabric.mod.json only (ModDiscoverer.computeJarFile): a Quilt mod's
        // quilt.mod.json is not read, so the jar would not be loaded.
        const quilt = isFile(QUILT_MOD_JSON)
        throw new ModImportError(
          'no-mod-metadata',
          s.input,
          quilt
            ? `${s.input} is a Quilt mod (quilt.mod.json): Fabric Loader does not read it, only fabric.mod.json`
            : `${s.input} has neither fabric.mod.json nor ${NEOFORGE_DESCRIPTOR}: not a Fabric or NeoForge mod`,
          { detail: quilt ? QUILT_MOD_JSON : null },
        )
      }
      let metadata: { fabric: FabricModMetadata | null; neoforge: NeoForgeModMetadata | null }
      let list: NestedList
      let modId: string
      if (fabricFile) {
        const fabric = parseFabric(s, TOP, await readMetadata(s, TOP, archive, FABRIC_MOD_JSON))
        metadata = { fabric, neoforge: null }
        list = { loader: 'fabric', jars: fabric.jars.map((path) => ({ path, jarJar: null })) }
        modId = fabric.id
      } else {
        const neoforge = await parseNeoForge(s, TOP, archive)
        modId = (neoforge.mods[0] as NeoForgeModMetadata['mods'][number]).modId
        metadata = { fabric: null, neoforge }
        list = await neoforgeNested(s, TOP, archive).catch((error: unknown) => {
          throw withModId(error, modId)
        })
      }
      try {
        return await readAll(s, TOP, archive, metadata, list)
      } catch (error) {
        throw withModId(error, modId)
      }
    } finally {
      archive.close()
    }
  }

  /** A nested jar, checked as the jar is: its loader's descriptor when it has one (else a plain jar), every entry. */
  async function inspectNested(s: Session, chain: string, temp: string, loader: KeptModLoader): Promise<Inspected> {
    const scope: Scope = { kind: 'nested', chain }
    const archive = await openChecked(s, scope, temp)
    try {
      if (loader === 'neoforge') {
        // A nested jar with neoforge.mods.toml is a mod (JarModsDotTomlModFileReader); any other is a
        // library (NestedLibraryModReader takes every jar that has a parent), its classes loaded too.
        const neoforge =
          archive.info(NEOFORGE_DESCRIPTOR)?.directory === false ? await parseNeoForge(s, scope, archive) : null
        const list = await neoforgeNested(s, scope, archive)
        return await readAll(s, scope, archive, { fabric: null, neoforge }, list)
      }
      let fabric: FabricModMetadata | null = null
      if (archive.info(FABRIC_MOD_JSON)?.directory === false) {
        const bytes = await readEntry(s, scope, archive, FABRIC_MOD_JSON, MOD_IMPORT_LIMITS.maxMetadataBytes)
        fabric = parseFabric(s, scope, bytes)
      }
      const list: NestedList = { loader: 'fabric', jars: (fabric?.jars ?? []).map((path) => ({ path, jarJar: null })) }
      return await readAll(s, scope, archive, { fabric, neoforge: null }, list)
    } finally {
      archive.close()
    }
  }

  /**
   * Every nested jar under `children`, depth first in the order fabric.mod.json lists them, with the
   * classes and namespaces of the Fabric ones. A nested jar is identified by its SHA-256: one seen
   * again elsewhere is read once; one that holds one of the jars it is inside of (a jar that contains
   * itself) is refused rather than followed.
   */
  async function walkNested(s: Session, top: Inspected, topSha: string, loader: KeptModLoader) {
    const nested: NestedMod[] = []
    const classes: { name: string; major: number }[] = [...top.classes]
    const namespaces = new Set(top.namespaces)
    const seen = new Map<string, Inspected>()
    const firstTemp = new Map<string, string>()
    const visit = async (
      children: readonly NestedFile[],
      parentPath: readonly string[],
      ancestors: readonly string[],
    ) => {
      for (const child of children) {
        throwIfCancelled(s.input, s.signal)
        const jarPathList = [...parentPath, child.entry]
        const chain = jarPathList.join('!/')
        const scope: Scope = { kind: 'nested', chain }
        if (jarPathList.length > MAX_NESTED_DEPTH) {
          throw refuse(s, scope, 'nested-jar', null, `it is nested more than ${MAX_NESTED_DEPTH} levels deep`)
        }
        if (ancestors.includes(child.sha256)) {
          throw refuse(
            s,
            scope,
            'nested-jar',
            null,
            'it is the same file as a jar it is inside of: a jar that contains itself',
          )
        }
        if (nested.length + 1 > MAX_NESTED_JARS) {
          throw refuse(s, scope, 'nested-jar', null, `the jar holds more than ${MAX_NESTED_JARS} nested jars`)
        }
        let inspected = seen.get(child.sha256)
        if (inspected === undefined) {
          inspected = await inspectNested(s, chain, child.temp, loader)
          seen.set(child.sha256, inspected)
          firstTemp.set(child.sha256, child.temp)
        }
        if (loader === 'neoforge') {
          // D-230: every nested jar NeoForge loads counts for the class version, a library too
          // (NestedLibraryModReader); only a mod gets a resource pack (ResourcePackLoader reads the mod
          // files of ModList), so only a mod's namespaces count.
          nested.push({
            path: jarPathList,
            sha256: child.sha256,
            bytes: child.bytes,
            fabric: null,
            neoforge: inspected.neoforge,
            jarJar: child.jarJar as JarJarEntry,
          })
          for (const found of inspected.classes)
            classes.push({ name: clip(`${chain}!/${found.name}`, MAX_CLASS_FILE), major: found.major })
          if (inspected.neoforge !== null) for (const namespace of inspected.namespaces) namespaces.add(namespace)
          await visit(inspected.nested, jarPathList, [...ancestors, child.sha256])
          continue
        }
        nested.push({ path: jarPathList, sha256: child.sha256, bytes: child.bytes, fabric: inspected.fabric })
        // Fabric Loader skips a nested jar without fabric.mod.json (ModDiscoverer.computeJarStream
        // returns no candidate): its classes and assets are never loaded, so they do not count.
        if (inspected.fabric !== null) {
          for (const found of inspected.classes)
            classes.push({ name: clip(`${chain}!/${found.name}`, MAX_CLASS_FILE), major: found.major })
          for (const namespace of inspected.namespaces) namespaces.add(namespace)
        }
        await visit(inspected.nested, jarPathList, [...ancestors, child.sha256])
      }
    }
    await visit(top.nested, [], [topSha])
    return { nested, classes, namespaces, temps: firstTemp }
  }

  /** Moves a checked temporary file to `target`, unless `target` already holds those bytes. */
  async function place(temp: string, target: string, sha256: string, bytes: number): Promise<void> {
    const existing = await stat(target).catch(() => null)
    if (existing?.isFile() === true && existing.size === bytes && (await sha256OfFile(target)) === sha256) {
      await rm(temp, { force: true })
      return
    }
    if (existing !== null) logger?.warn('a damaged kept jar is replaced by the copy just checked', { target, sha256 })
    await rename(temp, target)
  }

  /** The copy of the source into the store, hashed on the way: what is checked next is what is kept. */
  async function copyIn(
    s: Session,
  ): Promise<{ readonly temp: string; readonly sha256: string; readonly bytes: number }> {
    const temp = s.temp()
    const hash = createHash('sha256')
    let copied = 0
    const unreadable = (error: unknown) =>
      new ModImportError('unreadable', s.input, `${s.input} cannot be read (${errorCode(error) ?? String(error)})`, {
        cause: error,
      })
    const reader = await open(s.input, 'r').catch((error: unknown) => {
      throw unreadable(error)
    })
    try {
      const writer = await open(temp, 'wx')
      try {
        const buffer = Buffer.alloc(COPY_CHUNK_BYTES)
        for (;;) {
          throwIfCancelled(s.input, s.signal)
          const { bytesRead } = await reader.read(buffer, 0, buffer.length, null).catch((error: unknown) => {
            throw unreadable(error)
          })
          if (bytesRead === 0) break
          copied += bytesRead
          if (copied > MOD_IMPORT_LIMITS.maxJarBytes) {
            throw new ModImportError('too-large', s.input, `${s.input} is larger than 1 GiB`)
          }
          const chunk = buffer.subarray(0, bytesRead)
          hash.update(chunk)
          await writer.write(chunk)
        }
        await writer.sync()
      } finally {
        await writer.close()
      }
    } finally {
      await reader.close()
    }
    return { temp, sha256: hash.digest('hex'), bytes: copied }
  }

  async function importOne(input: string, signal: AbortSignal | undefined): Promise<ModImportOne> {
    throwIfCancelled(input, signal)
    const source = await lstat(input).catch((error: unknown) => {
      const code = errorCode(error)
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        throw new ModImportError('not-found', input, `${input} does not exist`, { cause: error })
      }
      throw new ModImportError('unreadable', input, `${input} cannot be read (${code ?? String(error)})`, {
        cause: error,
      })
    })
    if (source.isSymbolicLink()) {
      throw new ModImportError('not-a-jar', input, `${input} is a link or a junction: choose the jar itself`)
    }
    if (!source.isFile()) throw new ModImportError('not-a-jar', input, `${input} is not a file`)
    if (!/\.jar$/i.test(input)) throw new ModImportError('not-a-jar', input, `${input} is not a .jar file`)
    if (source.size > MOD_IMPORT_LIMITS.maxJarBytes) {
      throw new ModImportError('too-large', input, `${input} is larger than 1 GiB`)
    }
    await mkdir(dir, { recursive: true })
    const s = session(input, signal)
    try {
      const copy = await copyIn(s)
      const already = await present(copy.sha256)
      if (already !== null) return { mod: already, alreadyPresent: true }

      const top = await inspectJar(s, copy.temp)
      const loader: KeptModLoader = top.neoforge !== null ? 'neoforge' : 'fabric'
      const first = top.neoforge?.mods[0]
      const modId = top.fabric?.id ?? first?.modId ?? '?'
      const shownName = top.fabric !== null ? (top.fabric.name ?? top.fabric.id) : (first?.name ?? modId)
      const walked = await walkNested(s, top, copy.sha256, loader).catch((error: unknown) => {
        throw withModId(error, modId)
      })
      const namespaces = [...walked.namespaces].sort()
      if (namespaces.length > 256) {
        throw new ModImportError('too-many-entries', input, `${input} holds more than 256 asset namespaces`, {
          modId,
          detail: 'assets/',
        })
      }
      const classVersion: ClassVersion | null = highestClassVersion(walked.classes)
      throwIfCancelled(input, signal)

      // A record kept before (its jar since damaged) keeps its name, date and approval: same bytes, same mod.
      const previous = await readRecordFile(copy.sha256).catch(() => null)
      const common = {
        format: FILE_FORMATS.mod.format,
        // D-230: a Fabric record is still written 1.0, byte for byte as U6B wrote it; a NeoForge one 1.1.
        formatVersion: modRecordFormatVersion(loader),
        sha256: copy.sha256,
        fileName: previous?.fileName ?? modNameFrom(path.basename(input), DEFAULT_FILE_NAME),
        name: modNameFrom(shownName, modId),
        importedAt: previous?.importedAt ?? isoSecond(now()),
        bytes: copy.bytes,
        files: top.files,
        nested: walked.nested,
        classVersion,
        assetNamespaces: namespaces,
        approvedAt: previous?.approvedAt ?? null,
      }
      const record = ModRecordSchema.parse(
        top.neoforge !== null
          ? ({ ...common, loader: 'neoforge', neoforge: top.neoforge } satisfies ModRecord)
          : ({ ...common, loader: 'fabric', fabric: top.fabric as FabricModMetadata } satisfies ModRecord),
      )

      // Nested jars, then the jar, then the record, last.
      if (walked.temps.size > 0) await mkdir(nestedDir, { recursive: true })
      for (const [sha256, temp] of walked.temps) {
        const bytes = walked.nested.find((nested) => nested.sha256 === sha256)?.bytes ?? 0
        await place(temp, nestedJarPath(sha256), sha256, bytes)
      }
      await place(copy.temp, jarPath(copy.sha256), copy.sha256, copy.bytes)
      await atomicWriteFile(recordPath(copy.sha256), modRecordText(record))
      logger?.info('mod kept', {
        sha256: record.sha256,
        loader,
        id: modId,
        bytes: record.bytes,
        nested: record.nested.length,
      })
      return { mod: record, alreadyPresent: false }
    } catch (error) {
      if (!(error instanceof ModImportError)) throw error
      logger?.info('mod refused', { input, code: error.code })
      throw s.named(error)
    } finally {
      // Every temporary file of this import that was not moved into place; what the store kept
      // before is never touched.
      await s.cleanup()
    }
  }

  return {
    dir,
    jarPath,
    nestedJarPath,
    get(sha256) {
      checkSha(sha256)
      return readRecord(sha256)
    },
    async list() {
      let names: string[]
      try {
        names = await readdir(dir)
      } catch (error) {
        if (errorCode(error) === 'ENOENT') return { mods: [], problems: [] }
        throw error
      }
      const mods: ModRecord[] = []
      const problems: string[] = []
      for (const name of names.sort()) {
        const match = /^([0-9a-f]{64})\.json$/.exec(name)
        if (match === null) continue
        const sha256 = match[1] as string
        try {
          const record = await readRecord(sha256)
          if (record === null) problems.push(`the jar of mod ${sha256} is missing: it is not listed`)
          else mods.push(record)
        } catch (error) {
          problems.push(error instanceof Error ? error.message : String(error))
        }
      }
      for (const problem of problems) logger?.warn('mod not listed', { problem })
      mods.sort((a, b) =>
        a.importedAt !== b.importedAt ? (a.importedAt < b.importedAt ? 1 : -1) : a.sha256 < b.sha256 ? -1 : 1,
      )
      return { mods, problems }
    },
    async importJar(input, importOptions = {}) {
      await removeStaleTemps()
      importOptions.onProgress?.({ doneFiles: 0, totalFiles: 1 })
      const result = await importOne(input, importOptions.signal)
      importOptions.onProgress?.({ doneFiles: 1, totalFiles: 1 })
      return result
    },
    async importJars(inputs, importOptions = {}): Promise<ModImport> {
      if (inputs.length > MAX_MOD_IMPORT_FILES) {
        throw new RangeError(`at most ${MAX_MOD_IMPORT_FILES} jars are imported at once, not ${inputs.length}`)
      }
      const { signal, onProgress } = importOptions
      await removeStaleTemps()
      const imported: ModImportOne[] = []
      const refused: ModImportRefusal[] = []
      onProgress?.({ doneFiles: 0, totalFiles: inputs.length })
      for (const [index, input] of inputs.entries()) {
        try {
          imported.push(await importOne(input, signal))
        } catch (error) {
          // A refusal concerns its jar only; a cancellation, or a store that cannot be written, stops all.
          if (!(error instanceof ModImportError) || error.code === 'cancelled') throw error
          refused.push(error.toRefusal())
        }
        onProgress?.({ doneFiles: index + 1, totalFiles: inputs.length })
      }
      return { imported, refused }
    },
    async approve(sha256s, at) {
      const unique = [...new Set(sha256s)]
      for (const sha256 of unique) checkSha(sha256)
      // Every mod is checked kept before any record is written: an approval is all or nothing.
      const records: ModRecord[] = []
      for (const sha256 of unique) {
        const record = await readRecord(sha256)
        if (record === null) {
          throw new ModRecordError(sha256, `the mod ${sha256} is not kept: it cannot be approved`)
        }
        records.push(record)
      }
      const approvedAt = isoSecond(at)
      for (const record of records) {
        if (record.approvedAt !== null) continue
        await atomicWriteFile(recordPath(record.sha256), modRecordText({ ...record, approvedAt }))
        logger?.info('mod approved to run', { sha256: record.sha256, approvedAt })
      }
    },
  }
}
