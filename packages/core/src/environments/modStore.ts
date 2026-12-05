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
// - fabric.mod.json at the root is read by Fabric Loader's rules (fabricModJson.ts); a NeoForge or
//   Forge descriptor is recognised only to say its loader is not supported yet (U6C);
// - the nested jars fabric.mod.json lists (`jars`) are checked the same way, recursively, at most
//   MAX_NESTED_DEPTH levels and MAX_NESTED_JARS jars; any problem in one refuses the whole jar.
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
  MAX_MOD_IMPORT_FILES,
  MAX_NESTED_DEPTH,
  MAX_NESTED_JARS,
  type ModImport,
  type ModImportRefusal,
  type ModImportRefusalCode,
  type ModLoader,
  type ModRecord,
  ModRecordSchema,
  type NestedMod,
  Sha256Schema,
  SourceNameSchema,
} from '@mas/contracts'
import { ArchiveError, type ArchiveReader, openArchive } from '../platform/archive.ts'
import { atomicWriteFile, errorCode } from '../platform/atomicWrite.ts'
import { classFileMajor, highestClassVersion } from './classVersion.ts'
import { stripInvisible } from './displayText.ts'
import { FabricModJsonError, MAX_FABRIC_MOD_JSON_BYTES, parseFabricModJson } from './fabricModJson.ts'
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
 * The `modId` of the first `[[mods]]` table of a NeoForge or Forge descriptor, read line by line
 * without a TOML library (D-220: only to name the mod a refusal is about). Null when there is none, or
 * when it is not a plain one-line string of an id's characters.
 */
export function forgeModId(text: string): string | null {
  let inFirstMods = false
  let seenMods = false
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim()
    if (line === '' || line.startsWith('#')) continue
    if (line.startsWith('[')) {
      // The first [[mods]] table ends at the next table header, whatever it is.
      if (inFirstMods) return null
      if (!seenMods && /^\[\[\s*mods\s*\]\]\s*(#.*)?$/.test(line)) {
        inFirstMods = true
        seenMods = true
      }
      continue
    }
    if (!inFirstMods) continue
    const match = /^modId\s*=\s*(?:"([^"\\]*)"|'([^']*)')\s*(#.*)?$/.exec(line)
    if (match !== null) {
      const id = match[1] ?? match[2] ?? ''
      return /^[A-Za-z0-9_.-]{1,64}$/.test(id) ? id : null
    }
  }
  return null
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
  /** null: a nested jar without fabric.mod.json. */
  readonly fabric: FabricModMetadata | null
  /** File entries. */
  readonly files: number
  /** Class files that count for the class version, with their major version; names inside this jar. */
  readonly classes: readonly { readonly name: string; readonly major: number }[]
  readonly namespaces: ReadonlySet<string>
  /** The nested jars fabric.mod.json lists, in its order, each written to a temporary file. */
  readonly nested: readonly NestedFile[]
}

interface NestedFile {
  /** Its path inside the jar that holds it. */
  readonly entry: string
  readonly sha256: string
  readonly bytes: number
  readonly temp: string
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
   * Reads every entry of an open jar once (names, sizes and ratio checked), collects its classes and
   * namespaces, and writes the nested jars `fabric` lists to temporary files. Closes nothing.
   */
  async function readAll(
    s: Session,
    scope: Scope,
    archive: ArchiveReader,
    fabric: FabricModMetadata | null,
  ): Promise<Inspected> {
    // Fabric Loader reads each nested jar once (a set of paths, ModDiscoverer.computeJarFile) and only
    // an entry that is a file whose name ends with ".jar" (isValidNestedJarEntry); D-220 refuses what
    // it would skip, so that a kept mod never misses a jar it lists.
    const jars = [...new Set(fabric?.jars ?? [])]
    for (const jar of jars) {
      const info = archive.info(jar)
      if (info === undefined || info.directory) {
        throw refuse(
          s,
          scope,
          'nested-jar',
          jar,
          `fabric.mod.json lists the nested jar ${jar}, which is not in the jar`,
        )
      }
      if (!jar.endsWith('.jar')) {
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
        written.set(entry.name, { entry: entry.name, sha256, bytes: bytes.length, temp })
      }
    }
    s.budget.remaining -= archive.bytesRead
    return { fabric, files, classes, namespaces, nested: jars.map((jar) => written.get(jar) as NestedFile) }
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

  /** The imported jar: its loader first (only Fabric is kept), then every entry. */
  async function inspectJar(s: Session, temp: string): Promise<Inspected> {
    const archive = await openChecked(s, TOP, temp)
    try {
      const isFile = (name: string) => archive.info(name)?.directory === false
      if (!isFile(FABRIC_MOD_JSON)) {
        for (const [descriptor, loader] of [
          [NEOFORGE_DESCRIPTOR, 'neoforge'],
          [FORGE_DESCRIPTOR, 'forge'],
        ] as const) {
          if (!isFile(descriptor)) continue
          // The id only names the mod in the refusal: a descriptor that cannot be read leaves it null.
          const modId = await archive
            .read(descriptor, { maxBytes: MOD_IMPORT_LIMITS.maxMetadataBytes })
            .then((bytes) => forgeModId(bytes.toString('utf8')))
            .catch(() => null)
          const named = modId === null ? 'a' : `the ${modId}`
          throw new ModImportError(
            'loader-not-supported',
            s.input,
            `${s.input} is ${named} ${loader === 'neoforge' ? 'NeoForge' : 'Forge'} mod: only Fabric mods are supported for now`,
            { loader, modId, detail: descriptor },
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
            : `${s.input} has no fabric.mod.json at its root: not a Fabric mod`,
          { detail: quilt ? QUILT_MOD_JSON : null },
        )
      }
      const metadata = await readEntry(s, TOP, archive, FABRIC_MOD_JSON, MOD_IMPORT_LIMITS.maxMetadataBytes).catch(
        (error: unknown) => {
          if (error instanceof ModImportError && error.code === 'too-large') {
            throw new ModImportError(
              'invalid-mod-metadata',
              s.input,
              `fabric.mod.json is larger than ${MOD_IMPORT_LIMITS.maxMetadataBytes} bytes`,
              { cause: error, detail: FABRIC_MOD_JSON },
            )
          }
          throw error
        },
      )
      const fabric = parseFabric(s, TOP, metadata)
      try {
        return await readAll(s, TOP, archive, fabric)
      } catch (error) {
        if (error instanceof ModImportError && error.modId === null) {
          throw new ModImportError(error.code, error.file, error.message, {
            cause: error.cause,
            loader: error.loader,
            modId: fabric.id,
            detail: error.detail,
          })
        }
        throw error
      }
    } finally {
      archive.close()
    }
  }

  /** A nested jar, checked as the jar is: fabric.mod.json when it has one (else a plain jar), every entry. */
  async function inspectNested(s: Session, chain: string, temp: string): Promise<Inspected> {
    const scope: Scope = { kind: 'nested', chain }
    const archive = await openChecked(s, scope, temp)
    try {
      let fabric: FabricModMetadata | null = null
      if (archive.info(FABRIC_MOD_JSON)?.directory === false) {
        const bytes = await readEntry(s, scope, archive, FABRIC_MOD_JSON, MOD_IMPORT_LIMITS.maxMetadataBytes)
        fabric = parseFabric(s, scope, bytes)
      }
      return await readAll(s, scope, archive, fabric)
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
  async function walkNested(s: Session, top: Inspected, topSha: string) {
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
          inspected = await inspectNested(s, chain, child.temp)
          seen.set(child.sha256, inspected)
          firstTemp.set(child.sha256, child.temp)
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
      const fabric = top.fabric as FabricModMetadata
      const walked = await walkNested(s, top, copy.sha256).catch((error: unknown) => {
        if (error instanceof ModImportError && error.modId === null) {
          throw new ModImportError(error.code, error.file, error.message, {
            cause: error.cause,
            modId: fabric.id,
            detail: error.detail,
          })
        }
        throw error
      })
      const namespaces = [...walked.namespaces].sort()
      if (namespaces.length > 256) {
        throw new ModImportError('too-many-entries', input, `${input} holds more than 256 asset namespaces`, {
          modId: fabric.id,
          detail: 'assets/',
        })
      }
      const classVersion: ClassVersion | null = highestClassVersion(walked.classes)
      throwIfCancelled(input, signal)

      // A record kept before (its jar since damaged) keeps its name, date and approval: same bytes, same mod.
      const previous = await readRecordFile(copy.sha256).catch(() => null)
      const record = ModRecordSchema.parse({
        format: FILE_FORMATS.mod.format,
        formatVersion: FILE_FORMATS.mod.version,
        sha256: copy.sha256,
        fileName: previous?.fileName ?? modNameFrom(path.basename(input), DEFAULT_FILE_NAME),
        name: modNameFrom(fabric.name ?? fabric.id, fabric.id),
        importedAt: previous?.importedAt ?? isoSecond(now()),
        bytes: copy.bytes,
        files: top.files,
        loader: 'fabric',
        fabric,
        nested: walked.nested,
        classVersion,
        assetNamespaces: namespaces,
        approvedAt: previous?.approvedAt ?? null,
      } satisfies ModRecord)

      // Nested jars, then the jar, then the record, last.
      if (walked.temps.size > 0) await mkdir(nestedDir, { recursive: true })
      for (const [sha256, temp] of walked.temps) {
        const bytes = walked.nested.find((nested) => nested.sha256 === sha256)?.bytes ?? 0
        await place(temp, nestedJarPath(sha256), sha256, bytes)
      }
      await place(copy.temp, jarPath(copy.sha256), copy.sha256, copy.bytes)
      await atomicWriteFile(recordPath(copy.sha256), `${JSON.stringify(record, null, 2)}\n`)
      logger?.info('mod kept', {
        sha256: record.sha256,
        id: fabric.id,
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
        const approved = ModRecordSchema.parse({ ...record, approvedAt } satisfies ModRecord)
        await atomicWriteFile(recordPath(record.sha256), `${JSON.stringify(approved, null, 2)}\n`)
        logger?.info('mod approved to run', { sha256: record.sha256, approvedAt })
      }
    },
  }
}
