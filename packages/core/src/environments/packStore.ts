// The resource packs Cubefolio keeps, <data>/environments/packs/ (wave U6A, D-210): each one a ZIP
// named by its SHA-256 and a record written after it. A pack chosen by the user is untrusted input:
//
// - a ZIP is first copied byte for byte into the store under a temporary name, its SHA-256 computed
//   on the way, and the copy is what gets checked (nothing can change it between the check and the
//   keeping): names, links, encryption and duplicates (platform/archive openArchive), the entry count,
//   then every entry decompressed once, bounded on its real bytes, pack.mcmeta at the root and read;
// - a folder is walked without following anything (lstat): links, junctions, special files and
//   Windows device names refuse it before any file is opened; each file is opened once and checked
//   to be the one walked; the files are zipped in path order with a fixed date, PNG stored and the
//   rest deflated, so the same folder always gives the same ZIP, hence the same pack.
//
// The temporary file is renamed to <sha256>.zip, then <sha256>.json is written atomically, last: a
// record always names a complete ZIP. A pack already kept is not written again (`alreadyPresent`). A
// refused or cancelled import leaves nothing behind but what it had kept already. Nothing is ever
// deleted from the store (I-5).
import { createHash, randomBytes } from 'node:crypto'
import { lstat, mkdir, open, readdir, readFile, rename, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import {
  FILE_FORMATS,
  isWindowsDeviceName,
  type PackImport,
  type PackMetadata,
  PackNameSchema,
  type PackOrigin,
  type ResourcePackRecord,
  ResourcePackRecordSchema,
  Sha256Schema,
} from '@mas/contracts'
import { ArchiveError, type ArchiveReader, openArchive } from '../platform/archive.ts'
import { atomicWriteFile, errorCode } from '../platform/atomicWrite.ts'
import { createZipWriter, ZIP_LIMITS, ZipLimitError, type ZipWriter } from '../platform/zipWriter.ts'
import { MAX_PACK_MCMETA_BYTES, PackMetadataError, parsePackMetadata } from './packMetadata.ts'
import {
  ENVIRONMENTS_FOLDER,
  PACKS_FOLDER,
  type PackImportOptions,
  type PackImportProgress,
  type PackStore,
  type PackStoreOptions,
} from './types.ts'

const MIB = 1024 * 1024

export const PACK_IMPORT_LIMITS = {
  /** Entries of an imported ZIP, folders included. */
  maxEntries: 100_000,
  /** Bytes of one file, decompressed. */
  maxEntryBytes: 256 * MIB,
  /** Bytes of every file together, decompressed, and of the ZIP file itself. */
  maxTotalBytes: 4096 * MIB,
  /** Files of an imported folder: what one ZIP without ZIP64 holds (platform/zipWriter ZIP_LIMITS). */
  maxFolderFiles: ZIP_LIMITS.maxEntries,
} as const

export const PACK_IMPORT_ERROR_CODES = [
  /** Nothing at the path given. */
  'not-found',
  /** A ZIP import of something that is not a ZIP archive (or not a file). */
  'not-a-zip',
  /** A folder import of something that is not a folder. */
  'not-a-folder',
  /** A file of the folder cannot be read, or changed while it was imported. */
  'unreadable',
  /** An entry name that could leave its folder (`..`, absolute, drive, backslash), listed twice, or that no ZIP can hold. */
  'unsafe-entry',
  /** An encrypted entry. */
  'encrypted',
  /** A symbolic link, a junction or a special file. */
  'link',
  /** A file or folder named after a Windows device (`aux`, `con.png`). */
  'device-name',
  'too-many-entries',
  /** A file, the whole pack or the ZIP beyond PACK_IMPORT_LIMITS. */
  'too-large',
  /** An entry whose bytes do not match what the archive declares, or whose data cannot be decompressed. */
  'corrupt',
  /** pack.mcmeta is inside one folder of the archive or folder instead of at its root: `entry` names the folder. */
  'nested-folder',
  'no-pack-mcmeta',
  /** pack.mcmeta cannot be read: `detail` is the PackMetadataError. */
  'invalid-pack-mcmeta',
  'cancelled',
] as const
export type PackImportErrorCode = (typeof PACK_IMPORT_ERROR_CODES)[number]

/** An import refused: `code` for the window and the command line, `entry` the file concerned. */
export class PackImportError extends Error {
  readonly code: PackImportErrorCode
  /** The path given to import. */
  readonly input: string
  /** The entry or file concerned (relative, with `/`), the folder for `nested-folder`; null for the whole input. */
  readonly entry: string | null
  /** The metadata problem for `invalid-pack-mcmeta`. */
  readonly metadata: PackMetadataError | null

  constructor(
    code: PackImportErrorCode,
    input: string,
    entry: string | null,
    message: string,
    options?: ErrorOptions & { readonly metadata?: PackMetadataError },
  ) {
    super(message, options)
    this.name = 'PackImportError'
    this.code = code
    this.input = input
    this.entry = entry
    this.metadata = options?.metadata ?? null
  }
}

/** The record of a pack cannot be read: `list()` reports it, `get()` throws it. */
export class PackRecordError extends Error {
  readonly sha256: string
  constructor(sha256: string, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'PackRecordError'
    this.sha256 = sha256
  }
}

/** Date of every entry of a zipped folder, in local time: the same DOS fields in every time zone. */
const FOLDER_ZIP_DATE = new Date(2000, 0, 1, 0, 0, 0)
const PACK_MCMETA = 'pack.mcmeta'
const COPY_CHUNK_BYTES = MIB
const DEFAULT_PACK_NAME = 'Resource pack'

const isoSecond = (at: Date) => at.toISOString().replace(/\.\d{3}Z$/, 'Z')

/** A pack name from a file or folder name: control characters dropped, at most 200 characters. */
export function packNameFrom(raw: string): string {
  const isControl = (character: string) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127
  const printable = [...raw].map((character) => (isControl(character) ? ' ' : character)).join('')
  let name = ''
  for (const character of printable.trim()) {
    if (name.length + character.length > 200) break
    name += character
  }
  name = name.trim()
  return PackNameSchema.safeParse(name).success ? name : DEFAULT_PACK_NAME
}

function checkSha(sha256: string): void {
  if (!Sha256Schema.safeParse(sha256).success) throw new RangeError(`not a SHA-256: ${JSON.stringify(sha256)}`)
}

function throwIfCancelled(input: string, signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) throw new PackImportError('cancelled', input, null, `import of ${input} cancelled`)
}

/** The import problem of an archive problem; `opening` tells a ZIP that cannot be read at all. */
function fromArchiveError(input: string, error: ArchiveError, opening: boolean): PackImportError {
  const code: PackImportErrorCode = (() => {
    switch (error.problem) {
      case 'unreadable':
        return opening ? 'not-a-zip' : 'corrupt'
      case 'invalid-name':
        return 'unsafe-entry'
      case 'link':
        return 'link'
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
  return new PackImportError(code, input, error.entry, error.message, { cause: error })
}

/** Where pack.mcmeta is: at the root, or in the one top folder that holds it (refused, named). */
function checkPackMcmeta(input: string, files: readonly string[]): void {
  if (files.includes(PACK_MCMETA)) return
  const nested = files.filter((name) => /^[^/]+\/pack\.mcmeta$/.test(name)).map((name) => name.split('/')[0] as string)
  if (nested.length === 1) {
    const folder = nested[0] as string
    throw new PackImportError(
      'nested-folder',
      input,
      folder,
      `pack.mcmeta is inside the folder ${folder}, not at the root of the pack: choose that folder, or zip its content`,
    )
  }
  throw new PackImportError(
    'no-pack-mcmeta',
    input,
    null,
    `${input} has no pack.mcmeta at its root: not a resource pack`,
  )
}

function readMetadata(input: string, bytes: Uint8Array): PackMetadata {
  try {
    return parsePackMetadata(bytes)
  } catch (error) {
    if (error instanceof PackMetadataError) {
      throw new PackImportError('invalid-pack-mcmeta', input, PACK_MCMETA, error.message, {
        cause: error,
        metadata: error,
      })
    }
    throw error
  }
}

/** SHA-256 of a file, streamed. */
async function sha256OfFile(file: string): Promise<string> {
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
}

interface WalkedFile {
  /** Relative path with `/`. */
  readonly relative: string
  readonly absolute: string
  readonly size: number
  readonly dev: number
  readonly ino: number
}

export function createPackStore(options: PackStoreOptions): PackStore {
  const dir = path.join(options.dataDir, ENVIRONMENTS_FOLDER, PACKS_FOLDER)
  const now = options.now ?? (() => new Date())
  const logger = options.logger

  const zipPath = (sha256: string) => {
    checkSha(sha256)
    return path.join(dir, `${sha256}.zip`)
  }
  const recordPath = (sha256: string) => path.join(dir, `${sha256}.json`)

  /** The record of `sha256`; null when it or its ZIP is absent; PackRecordError when it is not valid. */
  async function readRecord(sha256: string): Promise<ResourcePackRecord | null> {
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
      throw new PackRecordError(sha256, `the record of pack ${sha256} is not JSON`, { cause: error })
    }
    const result = ResourcePackRecordSchema.safeParse(parsed)
    if (!result.success) {
      throw new PackRecordError(sha256, `the record of pack ${sha256} is not valid: ${result.error.message}`)
    }
    const record = result.data
    if (record.sha256 !== sha256) {
      throw new PackRecordError(sha256, `the record ${sha256}.json names another pack (${record.sha256})`)
    }
    const zip = await stat(zipPath(sha256)).catch((error: unknown) => {
      if (errorCode(error) === 'ENOENT') return null
      throw error
    })
    if (zip === null) return null
    // The record is sound, so the pack can be named: its kept copy changed after its import.
    if (!zip.isFile() || zip.size !== record.bytes) {
      throw new PackRecordError(
        sha256,
        `the kept ZIP of the pack ${record.name} (${sha256}) does not have the ${record.bytes} bytes it was imported with: it was damaged or changed after its import; import it again`,
      )
    }
    return record
  }

  async function writeRecord(
    sha256: string,
    name: string,
    origin: PackOrigin,
    bytes: number,
    files: number,
    metadata: PackMetadata,
  ): Promise<ResourcePackRecord> {
    const record = ResourcePackRecordSchema.parse({
      format: FILE_FORMATS.resourcePack.format,
      formatVersion: FILE_FORMATS.resourcePack.version,
      sha256,
      name,
      origin,
      importedAt: isoSecond(now()),
      bytes,
      files,
      metadata,
    } satisfies ResourcePackRecord)
    await atomicWriteFile(recordPath(sha256), `${JSON.stringify(record, null, 2)}\n`)
    return record
  }

  /** Moves the checked temporary ZIP to <sha256>.zip (kept when an earlier import left it), then the record. */
  async function keep(
    temp: string,
    sha256: string,
    name: string,
    origin: PackOrigin,
    bytes: number,
    files: number,
    metadata: PackMetadata,
  ): Promise<PackImport> {
    const target = zipPath(sha256)
    const existing = await stat(target).catch(() => null)
    // A ZIP left by an import cut before its record is kept as it is when it holds the same bytes;
    // one damaged since (another SHA-256, whatever its size) is replaced by the checked copy.
    if (existing?.isFile() === true && existing.size === bytes && (await keptSha256(target)) === sha256) {
      await rm(temp, { force: true })
    } else {
      if (existing !== null) logger?.warn('a damaged kept ZIP is replaced by the copy just checked', { sha256, name })
      await rename(temp, target)
    }
    const pack = await writeRecord(sha256, name, origin, bytes, files, metadata)
    logger?.info('resource pack kept', { sha256, name, origin, bytes, files })
    return { pack, alreadyPresent: false }
  }

  /** The SHA-256 of a kept file; null when it cannot be read. */
  async function keptSha256(file: string): Promise<string | null> {
    return sha256OfFile(file).catch(() => null)
  }

  /**
   * The record already kept for `sha256`, if any and if its ZIP still holds those bytes (then nothing
   * is written). A kept ZIP damaged since its import, even without a change of size, is not present:
   * the import goes on and replaces it ("import it again", D-210).
   */
  async function present(sha256: string): Promise<PackImport | null> {
    const record = await readRecord(sha256).catch(() => null)
    if (record === null || (await keptSha256(zipPath(sha256))) !== sha256) return null
    return { pack: record, alreadyPresent: true }
  }

  async function importZip(input: string, temp: string, importOptions: PackImportOptions): Promise<PackImport> {
    const { signal, onProgress } = importOptions
    const source = await lstat(input)
    if (source.isSymbolicLink())
      throw new PackImportError('link', input, null, `${input} is a link: choose the file itself`)
    if (!source.isFile()) throw new PackImportError('not-a-zip', input, null, `${input} is not a file`)
    if (source.size > PACK_IMPORT_LIMITS.maxTotalBytes) {
      throw new PackImportError('too-large', input, null, `${input} is larger than 4 GiB`)
    }
    const total = source.size * 2
    const progress = (doneBytes: number) => onProgress?.({ doneBytes, totalBytes: total } satisfies PackImportProgress)

    // 1. The copy, hashed on the way: what is checked next is what is kept.
    const hash = createHash('sha256')
    let copied = 0
    const reader = await open(input, 'r')
    try {
      const writer = await open(temp, 'wx')
      try {
        const buffer = Buffer.alloc(COPY_CHUNK_BYTES)
        for (;;) {
          throwIfCancelled(input, signal)
          const { bytesRead } = await reader.read(buffer, 0, buffer.length, null)
          if (bytesRead === 0) break
          copied += bytesRead
          if (copied > PACK_IMPORT_LIMITS.maxTotalBytes) {
            throw new PackImportError('too-large', input, null, `${input} is larger than 4 GiB`)
          }
          const chunk = buffer.subarray(0, bytesRead)
          hash.update(chunk)
          await writer.write(chunk)
          progress(copied)
        }
        await writer.sync()
      } finally {
        await writer.close()
      }
    } finally {
      await reader.close()
    }
    const sha256 = hash.digest('hex')
    const already = await present(sha256)
    if (already !== null) {
      await rm(temp, { force: true })
      return already
    }

    // 2. The copy checked as hostile input, every entry decompressed once.
    let archive: ArchiveReader
    try {
      archive = await openArchive(temp, {
        maxEntries: PACK_IMPORT_LIMITS.maxEntries,
        maxEntryBytes: PACK_IMPORT_LIMITS.maxEntryBytes,
        maxTotalBytes: PACK_IMPORT_LIMITS.maxTotalBytes,
      })
    } catch (error) {
      if (error instanceof ArchiveError) throw fromArchiveError(input, error, true)
      throw error
    }
    let metadataBytes: Uint8Array | null = null
    let files = 0
    try {
      const entries = archive.entries.filter((entry) => !entry.directory)
      checkPackMcmeta(
        input,
        entries.map((entry) => entry.name),
      )
      let done = 0
      for (const entry of entries) {
        throwIfCancelled(input, signal)
        const bytes = await archive.read(entry.name).catch((error: unknown) => {
          throw error instanceof ArchiveError ? fromArchiveError(input, error, false) : error
        })
        if (entry.name === PACK_MCMETA) metadataBytes = bytes
        files++
        done += entry.compressedSize
        progress(copied + Math.min(done, copied))
      }
    } finally {
      archive.close()
    }
    if (metadataBytes === null) throw new PackImportError('no-pack-mcmeta', input, null, `${input} has no pack.mcmeta`)
    const metadata = readMetadata(input, metadataBytes)
    progress(total)
    const name = packNameFrom(path.basename(input).replace(/\.zip$/i, ''))
    return keep(temp, sha256, name, 'zip', copied, files, metadata)
  }

  /** Every file of the folder, walked without following links; refused before any file is opened. */
  async function walkFolder(input: string, signal: AbortSignal | undefined): Promise<WalkedFile[]> {
    const files: WalkedFile[] = []
    let total = 0
    const folders = ['']
    while (folders.length > 0) {
      throwIfCancelled(input, signal)
      const relativeDir = folders.shift() as string
      const absoluteDir = relativeDir === '' ? input : path.join(input, ...relativeDir.split('/'))
      const names = (await readdir(absoluteDir)).sort()
      for (const name of names) {
        const relative = relativeDir === '' ? name : `${relativeDir}/${name}`
        if (isWindowsDeviceName(name)) {
          throw new PackImportError('device-name', input, relative, `${relative} is named after a Windows device`)
        }
        const absolute = path.join(absoluteDir, name)
        const entry = await lstat(absolute)
        if (entry.isSymbolicLink()) {
          throw new PackImportError('link', input, relative, `${relative} is a link or a junction: refused`)
        }
        if (entry.isDirectory()) {
          folders.push(relative)
          continue
        }
        if (!entry.isFile()) throw new PackImportError('link', input, relative, `${relative} is not a regular file`)
        if (files.length + 1 > PACK_IMPORT_LIMITS.maxFolderFiles) {
          throw new PackImportError(
            'too-many-entries',
            input,
            null,
            `${input} holds more than ${PACK_IMPORT_LIMITS.maxFolderFiles} files`,
          )
        }
        if (entry.size > PACK_IMPORT_LIMITS.maxEntryBytes) {
          throw new PackImportError('too-large', input, relative, `${relative} is larger than 256 MiB`)
        }
        total += entry.size
        if (total > PACK_IMPORT_LIMITS.maxTotalBytes) {
          throw new PackImportError('too-large', input, relative, `${input} is larger than 4 GiB`)
        }
        files.push({ relative, absolute, size: entry.size, dev: entry.dev, ino: entry.ino })
      }
    }
    return files.sort((a, b) => (a.relative < b.relative ? -1 : a.relative > b.relative ? 1 : 0))
  }

  /** The bytes of a walked file, refused when the file opened is not the one walked (replaced by a link). */
  async function readWalked(input: string, file: WalkedFile, maxBytes: number): Promise<Buffer> {
    const handle = await open(file.absolute, 'r').catch((error: unknown) => {
      throw new PackImportError('unreadable', input, file.relative, `${file.relative} cannot be read`, { cause: error })
    })
    try {
      const opened = await handle.stat()
      if (!opened.isFile() || opened.dev !== file.dev || opened.ino !== file.ino) {
        throw new PackImportError('unreadable', input, file.relative, `${file.relative} changed while it was imported`)
      }
      if (opened.size > maxBytes) {
        throw new PackImportError('too-large', input, file.relative, `${file.relative} is larger than allowed`)
      }
      const buffer = Buffer.alloc(opened.size)
      let offset = 0
      while (offset < buffer.length) {
        const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset)
        if (bytesRead === 0) break
        offset += bytesRead
      }
      if (offset !== buffer.length) {
        throw new PackImportError('unreadable', input, file.relative, `${file.relative} changed while it was imported`)
      }
      return buffer
    } finally {
      await handle.close()
    }
  }

  async function importFolder(input: string, temp: string, importOptions: PackImportOptions): Promise<PackImport> {
    const { signal, onProgress } = importOptions
    const source = await lstat(input)
    if (source.isSymbolicLink()) {
      throw new PackImportError('link', input, null, `${input} is a link or a junction: choose the folder itself`)
    }
    if (!source.isDirectory()) throw new PackImportError('not-a-folder', input, null, `${input} is not a folder`)
    const walked = await walkFolder(input, signal)
    checkPackMcmeta(
      input,
      walked.map((file) => file.relative),
    )
    const mcmeta = walked.find((file) => file.relative === PACK_MCMETA) as WalkedFile
    // Too large to be a pack description: refused as a ZIP's would be (`invalid-pack-mcmeta`), unread.
    if (mcmeta.size > MAX_PACK_MCMETA_BYTES) {
      const error = new PackMetadataError(
        'too-large',
        null,
        `pack.mcmeta is larger than ${MAX_PACK_MCMETA_BYTES} bytes`,
      )
      throw new PackImportError('invalid-pack-mcmeta', input, PACK_MCMETA, error.message, {
        cause: error,
        metadata: error,
      })
    }
    const metadata = readMetadata(input, await readWalked(input, mcmeta, MAX_PACK_MCMETA_BYTES))

    const totalBytes = walked.reduce((sum, file) => sum + file.size, 0)
    let done = 0
    const zip: ZipWriter = await createZipWriter(temp)
    try {
      for (const file of walked) {
        throwIfCancelled(input, signal)
        const data = await readWalked(input, file, PACK_IMPORT_LIMITS.maxEntryBytes)
        try {
          await zip.add(file.relative, data, { compress: !/\.png$/i.test(file.relative), modified: FOLDER_ZIP_DATE })
        } catch (error) {
          if (error instanceof ZipLimitError) {
            throw new PackImportError('too-large', input, file.relative, error.message, { cause: error })
          }
          if (error instanceof RangeError) {
            throw new PackImportError('unsafe-entry', input, file.relative, error.message, { cause: error })
          }
          throw error
        }
        done += file.size
        onProgress?.({ doneBytes: done, totalBytes })
      }
      await zip.close()
    } catch (error) {
      await zip.abort()
      if (error instanceof ZipLimitError)
        throw new PackImportError('too-large', input, null, error.message, { cause: error })
      throw error
    }
    const bytes = (await stat(temp)).size
    const sha256 = await sha256OfFile(temp)
    const already = await present(sha256)
    if (already !== null) {
      await rm(temp, { force: true })
      return already
    }
    return keep(temp, sha256, packNameFrom(path.basename(input)), 'folder', bytes, walked.length, metadata)
  }

  return {
    dir,
    zipPath,
    get(sha256) {
      checkSha(sha256)
      return readRecord(sha256)
    },
    async list() {
      let names: string[]
      try {
        names = await readdir(dir)
      } catch (error) {
        if (errorCode(error) === 'ENOENT') return { packs: [], problems: [] }
        throw error
      }
      const packs: ResourcePackRecord[] = []
      const problems: string[] = []
      for (const name of names.sort()) {
        const match = /^([0-9a-f]{64})\.json$/.exec(name)
        if (match === null) continue
        const sha256 = match[1] as string
        try {
          const record = await readRecord(sha256)
          if (record === null) problems.push(`the ZIP of pack ${sha256} is missing: it is not listed`)
          else packs.push(record)
        } catch (error) {
          problems.push(error instanceof Error ? error.message : String(error))
        }
      }
      for (const problem of problems) logger?.warn('resource pack not listed', { problem })
      packs.sort((a, b) =>
        a.importedAt !== b.importedAt ? (a.importedAt < b.importedAt ? 1 : -1) : a.sha256 < b.sha256 ? -1 : 1,
      )
      return { packs, problems }
    },
    async import(input, origin, importOptions = {}) {
      throwIfCancelled(input, importOptions.signal)
      await lstat(input).catch((error: unknown) => {
        if (errorCode(error) === 'ENOENT' || errorCode(error) === 'ENOTDIR') {
          throw new PackImportError('not-found', input, null, `${input} does not exist`, { cause: error })
        }
        throw error
      })
      await mkdir(dir, { recursive: true })
      const temp = path.join(dir, `.import-${randomBytes(8).toString('hex')}.tmp`)
      try {
        return origin === 'zip'
          ? await importZip(input, temp, importOptions)
          : await importFolder(input, temp, importOptions)
      } catch (error) {
        // The one temporary file of this import; what the store kept before is never touched.
        await rm(temp, { force: true }).catch((cleanup: unknown) => {
          logger?.warn('temporary file of a refused import not removed', { temp, code: errorCode(cleanup) })
        })
        if (error instanceof PackImportError) logger?.info('resource pack refused', { input, code: error.code })
        throw error
      }
    },
  }
}
