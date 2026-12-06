// Safe reading of zip and jar archives. Every entry name goes through safeJoin, links are refused,
// and the limits (entry count, size per entry, total size) are checked on the bytes actually
// produced by the decompression, never only on the sizes the archive declares. A Windows device name
// (`aux.class`) is refused only in a name written to the disk (wave U5B).
import { mkdir, stat } from 'node:fs/promises'
import path from 'node:path'
import type { Readable } from 'node:stream'
import yauzl from 'yauzl'
import { isWindowsDeviceName } from '@mas/contracts'
import { AtomicWriteError, atomicWriteFile } from './atomicWrite.ts'
import { SafePathError, safeJoin, safeJoinReal } from './safePath.ts'

export type ArchiveProblem =
  | 'unreadable'
  | 'invalid-name'
  | 'link'
  | 'encrypted'
  | 'too-many-entries'
  | 'entry-too-large'
  | 'archive-too-large'
  | 'size-mismatch'
  | 'not-found'

export class ArchiveError extends Error {
  readonly problem: ArchiveProblem
  readonly archive: string
  /** The entry concerned, or null when the problem is the archive itself. */
  readonly entry: string | null

  constructor(problem: ArchiveProblem, archive: string, entry: string | null, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'ArchiveError'
    this.problem = problem
    this.archive = archive
    this.entry = entry
  }
}

export interface ArchiveLimits {
  /** Entries in the archive, directories included. Default: 20 000. */
  readonly maxEntries?: number
  /** Decompressed bytes of one entry. Default: 256 MiB. */
  readonly maxEntryBytes?: number
  /** Decompressed bytes of all the entries read or extracted. Default: 1 GiB. */
  readonly maxTotalBytes?: number
}

export const DEFAULT_ARCHIVE_LIMITS = {
  maxEntries: 20_000,
  maxEntryBytes: 256 * 1024 * 1024,
  maxTotalBytes: 1024 * 1024 * 1024,
} as const

export interface ArchiveEntryInfo {
  /** The name as stored, with forward slashes. */
  readonly name: string
  /** Declared decompressed size (checked against the real bytes when the entry is read). */
  readonly size: number
  readonly compressedSize: number
  readonly directory: boolean
}

export interface ExtractOptions extends ArchiveLimits {
  /** Entries for which this returns true are skipped (for example META-INF/). Directories included. */
  readonly exclude?: (entryName: string) => boolean
  /** Writes every file directly in the destination, under the last segment of its name. */
  readonly flatten?: boolean
  /** Keeps an existing file of the same size instead of replacing it (natives of a running game). */
  readonly keepSameSize?: boolean
}

export interface ExtractedFile {
  readonly entry: string
  readonly path: string
  readonly bytes: number
}

const UNIX_TYPE_MASK = 0o170000
const UNIX_SYMLINK = 0o120000
const UNIX_REGULAR = 0o100000
const UNIX_DIRECTORY = 0o040000
const MADE_BY_UNIX = 3

function limitsOf(limits: ArchiveLimits | undefined): Required<ArchiveLimits> {
  return { ...DEFAULT_ARCHIVE_LIMITS, ...limits }
}

const mib = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(0)} MiB`

function openZip(archive: string): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) => {
    // validateEntrySizes is off on purpose: yauzl's byte-counting stream throws from inside its
    // transform when destroyed mid-inflate. boundedBytes counts the real bytes itself.
    // strictFileNames refuses backslashes (checked again by safeJoin: defense in depth).
    yauzl.open(
      archive,
      { lazyEntries: true, autoClose: false, decodeStrings: true, validateEntrySizes: false, strictFileNames: true },
      (error, zip) => {
        if (error !== null || !zip) {
          reject(
            new ArchiveError('unreadable', archive, null, `cannot read archive ${archive}: ${error?.message}`, {
              cause: error,
            }),
          )
        } else resolve(zip)
      },
    )
  })
}

function isLink(entry: yauzl.Entry): boolean {
  const madeBy = entry.versionMadeBy >>> 8
  if (madeBy !== MADE_BY_UNIX) return false
  const mode = (entry.externalFileAttributes >>> 16) & 0xffff
  return (mode & UNIX_TYPE_MASK) === UNIX_SYMLINK
}

function describeEntry(archive: string, entry: yauzl.Entry): ArchiveEntryInfo {
  if (entry.isEncrypted()) {
    throw new ArchiveError('encrypted', archive, entry.fileName, `encrypted entry refused: ${entry.fileName}`)
  }
  if (isLink(entry)) {
    throw new ArchiveError('link', archive, entry.fileName, `symbolic link refused in archive: ${entry.fileName}`)
  }
  const mode = (entry.externalFileAttributes >>> 16) & 0xffff
  const type = entry.versionMadeBy >>> 8 === MADE_BY_UNIX ? mode & UNIX_TYPE_MASK : 0
  if (type !== 0 && type !== UNIX_REGULAR && type !== UNIX_DIRECTORY) {
    throw new ArchiveError('link', archive, entry.fileName, `special file refused in archive: ${entry.fileName}`)
  }
  return {
    name: entry.fileName,
    size: entry.uncompressedSize,
    compressedSize: entry.compressedSize,
    directory: entry.fileName.endsWith('/'),
  }
}

/** Walks the central directory, calling `visit` for each entry in turn (lazy: one at a time). */
async function walk(
  archive: string,
  limits: Required<ArchiveLimits>,
  visit: (zip: yauzl.ZipFile, entry: yauzl.Entry, info: ArchiveEntryInfo) => Promise<'continue' | 'stop'>,
): Promise<void> {
  const zip = await openZip(archive)
  try {
    if (zip.entryCount > limits.maxEntries) {
      throw new ArchiveError(
        'too-many-entries',
        archive,
        null,
        `archive has ${zip.entryCount} entries, more than the limit of ${limits.maxEntries}`,
      )
    }
    await new Promise<void>((resolve, reject) => {
      let finished = false
      const fail = (error: unknown) => {
        if (finished) return
        finished = true
        reject(error instanceof Error ? error : new Error(String(error)))
      }
      zip.on('error', (error: Error) => {
        // yauzl refuses unsafe names itself (absolute, "..", backslashes): same verdict as ours.
        const unsafe = /fileName|absolute path|relative path/.test(error.message)
        fail(
          new ArchiveError(
            unsafe ? 'invalid-name' : 'unreadable',
            archive,
            null,
            `${unsafe ? 'unsafe entry name refused' : 'cannot read archive'} (${archive}): ${error.message}`,
            { cause: error },
          ),
        )
      })
      zip.on('end', () => {
        if (!finished) {
          finished = true
          resolve()
        }
      })
      zip.on('entry', (entry: yauzl.Entry) => {
        void (async () => {
          const info = describeEntry(archive, entry)
          const outcome = await visit(zip, entry, info)
          if (finished) return
          if (outcome === 'stop') {
            finished = true
            resolve()
          } else zip.readEntry()
        })().catch(fail)
      })
      zip.readEntry()
    })
  } finally {
    zip.close()
  }
}

/** Lists the entries without decompressing anything. Refuses links and encrypted entries. */
export async function listArchiveEntries(archive: string, limits?: ArchiveLimits): Promise<ArchiveEntryInfo[]> {
  const entries: ArchiveEntryInfo[] = []
  await walk(archive, limitsOf(limits), (_zip, _entry, info) => {
    entries.push(info)
    return Promise.resolve('continue')
  })
  return entries
}

function openEntryStream(archive: string, zip: yauzl.ZipFile, entry: yauzl.Entry): Promise<Readable> {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (error, stream) => {
      if (error !== null || !stream) {
        reject(
          new ArchiveError('unreadable', archive, entry.fileName, `cannot read ${entry.fileName}: ${error?.message}`, {
            cause: error,
          }),
        )
      } else resolve(stream)
    })
  })
}

/**
 * The decompressed bytes of an entry, as the stream produces them. Throws as soon as more than
 * `maxBytes` came out (a decompression bomb is cut before it fills the memory or the disk), or
 * when the real size differs from the declared one. `budget` is shared by all entries of a call.
 */
async function* boundedBytes(
  archive: string,
  entryName: string,
  declared: number,
  stream: Readable,
  maxBytes: number,
  budget: { remaining: number },
): AsyncGenerator<Uint8Array> {
  let total = 0
  try {
    for await (const chunk of stream as AsyncIterable<Buffer>) {
      total += chunk.length
      budget.remaining -= chunk.length
      if (total > maxBytes) {
        throw new ArchiveError(
          'entry-too-large',
          archive,
          entryName,
          `entry ${entryName} is larger than ${mib(maxBytes)} once decompressed`,
        )
      }
      if (budget.remaining < 0) {
        throw new ArchiveError(
          'archive-too-large',
          archive,
          entryName,
          'archive is larger than the total limit once decompressed',
        )
      }
      if (total > declared) {
        throw new ArchiveError(
          'size-mismatch',
          archive,
          entryName,
          `entry ${entryName} is larger than the ${declared} bytes it declares`,
        )
      }
      yield chunk
    }
  } catch (error) {
    stream.destroy()
    if (error instanceof ArchiveError) throw error
    // yauzl's own size validation (the entry lies about its size) fires before ours when the lie is short.
    if (error instanceof Error && /bytes in the stream/.test(error.message)) {
      throw new ArchiveError(
        'size-mismatch',
        archive,
        entryName,
        `entry ${entryName} does not have the size it declares (${error.message})`,
        { cause: error },
      )
    }
    throw new ArchiveError(
      'unreadable',
      archive,
      entryName,
      `cannot read ${entryName}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    )
  }
  if (total !== declared) {
    throw new ArchiveError(
      'size-mismatch',
      archive,
      entryName,
      `entry ${entryName} has ${total} bytes, it declares ${declared}`,
    )
  }
}

function checkDeclared(
  archive: string,
  info: ArchiveEntryInfo,
  limits: Required<ArchiveLimits>,
  budget: { remaining: number },
): void {
  if (info.size > limits.maxEntryBytes) {
    throw new ArchiveError(
      'entry-too-large',
      archive,
      info.name,
      `entry ${info.name} declares ${mib(info.size)}, more than the limit of ${mib(limits.maxEntryBytes)}`,
    )
  }
  if (info.size > budget.remaining) {
    throw new ArchiveError(
      'archive-too-large',
      archive,
      info.name,
      `entry ${info.name} would exceed the total limit of ${mib(limits.maxTotalBytes)}`,
    )
  }
}

/** Reads one entry in memory, up to `maxBytes` (default 16 MiB). Throws not-found when it is absent. */
export async function readArchiveEntry(
  archive: string,
  entryName: string,
  options: { readonly maxBytes?: number } & ArchiveLimits = {},
): Promise<Buffer> {
  const limits = limitsOf({ ...options, maxEntryBytes: options.maxBytes ?? 16 * 1024 * 1024 })
  const budget = { remaining: limits.maxTotalBytes }
  let result: Buffer | undefined
  await walk(archive, limits, async (zip, entry, info) => {
    if (info.name !== entryName) return 'continue'
    if (info.directory)
      throw new ArchiveError('not-found', archive, entryName, `${entryName} is a directory, not a file`)
    checkDeclared(archive, info, limits, budget)
    const stream = await openEntryStream(archive, zip, entry)
    const chunks: Buffer[] = []
    for await (const chunk of boundedBytes(archive, entryName, info.size, stream, limits.maxEntryBytes, budget)) {
      chunks.push(Buffer.from(chunk))
    }
    result = Buffer.concat(chunks)
    return 'stop'
  })
  if (result === undefined) throw new ArchiveError('not-found', archive, entryName, `${entryName} is not in ${archive}`)
  return result
}

function refuseName(archive: string, name: string, error: unknown): never {
  const detail = error instanceof SafePathError ? error.message : String(error)
  throw new ArchiveError('invalid-name', archive, name, `unsafe entry name refused (${name}): ${detail}`, {
    cause: error,
  })
}

/**
 * The checks of safeJoin that do not depend on writing a file (absolute path, other drive, "..",
 * colon, NUL), for a name that is not written to the disk. A Windows device name (`aux.class`, an
 * obfuscated class of the jars of 1.5.1 to 1.6.4) is only unsafe as the name of a file Windows
 * creates: the part is put aside before the check, its other characters checked all the same.
 */
function checkUnwrittenName(name: string): void {
  safeJoin(
    path.resolve('/'),
    name.replace(/[^\\/]+/g, (part) => (isWindowsDeviceName(part) && !/[:\0]/.test(part) ? '_' : part)),
  )
}

/**
 * Extracts an archive into `destDir` (created if needed). The whole extraction is refused at the
 * first unsafe entry; files already written stay (each one was written atomically and complete).
 * Returns the files written, in archive order.
 */
export async function extractArchive(
  archive: string,
  destDir: string,
  options: ExtractOptions = {},
): Promise<ExtractedFile[]> {
  const limits = limitsOf(options)
  const budget = { remaining: limits.maxTotalBytes }
  const written: ExtractedFile[] = []
  await mkdir(destDir, { recursive: true })
  await walk(archive, limits, async (zip, entry, info) => {
    // Every name is checked, excluded or not: a hostile archive is refused as a whole. A Windows
    // device name is refused only in a name that is written (safeJoinReal below).
    let target: string
    try {
      checkUnwrittenName(info.name)
      const relative = options.flatten === true ? path.posix.basename(info.name.replace(/\/+$/, '')) : info.name
      if (options.exclude?.(info.name) === true || info.directory) {
        return 'continue'
      }
      safeJoin(destDir, info.name)
      target = await safeJoinReal(destDir, relative)
    } catch (error) {
      refuseName(archive, info.name, error)
    }
    checkDeclared(archive, info, limits, budget)
    if (options.keepSameSize === true) {
      const existing = await stat(target).catch(() => null)
      if (existing?.isFile() === true && existing.size === info.size) {
        written.push({ entry: info.name, path: target, bytes: info.size })
        return 'continue'
      }
    }
    await mkdir(path.dirname(target), { recursive: true })
    const stream = await openEntryStream(archive, zip, entry)
    try {
      await atomicWriteFile(target, boundedBytes(archive, info.name, info.size, stream, limits.maxEntryBytes, budget))
    } catch (error) {
      // atomicWriteFile wraps what its source threw: the archive problem is the useful error.
      if (error instanceof AtomicWriteError && error.cause instanceof ArchiveError) throw error.cause
      throw error
    }
    written.push({ entry: info.name, path: target, bytes: info.size })
    return 'continue'
  })
  return written
}

/** An archive kept open for random reads (openArchive). */
export interface ArchiveReader {
  readonly archive: string
  /** The entries kept by the `include` filter, in archive order, directories included. */
  readonly entries: readonly ArchiveEntryInfo[]
  has(entryName: string): boolean
  info(entryName: string): ArchiveEntryInfo | undefined
  /**
   * The decompressed bytes of one file entry, bounded by `maxBytes` (default: maxEntryBytes) and by
   * the total budget of the reader (maxTotalBytes, shared by every read). Throws not-found when
   * the entry is absent, filtered out or a directory.
   */
  read(entryName: string, options?: { readonly maxBytes?: number }): Promise<Buffer>
  /** Decompressed bytes produced by every read so far. */
  readonly bytesRead: number
  /** Closes the file. Idempotent; a read after close is refused. */
  close(): void
}

export interface OpenArchiveOptions extends ArchiveLimits {
  /** Entries for which this returns false are not kept (their names are still checked). */
  readonly include?: (entryName: string) => boolean
}

/**
 * Same verdict as safeJoin, without a destination: absolute, other drive, "..", colon, NUL. Nothing
 * of an archive opened this way is written to the disk, so a Windows device name is kept.
 */
function checkEntryName(archive: string, name: string): void {
  try {
    checkUnwrittenName(name)
  } catch (error) {
    refuseName(archive, name, error)
  }
}

/** Reads the whole central directory of an open zip, one entry at a time. */
function scanEntries(
  archive: string,
  zip: yauzl.ZipFile,
  onEntry: (entry: yauzl.Entry, info: ArchiveEntryInfo) => void,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let finished = false
    const fail = (error: unknown) => {
      if (finished) return
      finished = true
      reject(error instanceof Error ? error : new Error(String(error)))
    }
    zip.on('error', (error: Error) => {
      const unsafe = /fileName|absolute path|relative path/.test(error.message)
      fail(
        new ArchiveError(
          unsafe ? 'invalid-name' : 'unreadable',
          archive,
          null,
          `${unsafe ? 'unsafe entry name refused' : 'cannot read archive'} (${archive}): ${error.message}`,
          { cause: error },
        ),
      )
    })
    zip.on('end', () => {
      if (!finished) {
        finished = true
        resolve()
      }
    })
    zip.on('entry', (entry: yauzl.Entry) => {
      try {
        onEntry(entry, describeEntry(archive, entry))
        zip.readEntry()
      } catch (error) {
        fail(error)
      }
    })
    zip.readEntry()
  })
}

/**
 * Opens an archive for many random reads (the resources of a client jar): the central directory is
 * read once, every name is checked (a single unsafe name, link, encrypted or duplicated entry
 * refuses the whole archive), then `read` decompresses one entry at a time, bounded like
 * readArchiveEntry. The caller closes the reader.
 */
export async function openArchive(archive: string, options: OpenArchiveOptions = {}): Promise<ArchiveReader> {
  const limits = limitsOf(options)
  const zip = await openZip(archive)
  const kept = new Map<string, { entry: yauzl.Entry; info: ArchiveEntryInfo }>()
  const seen = new Set<string>()
  try {
    if (zip.entryCount > limits.maxEntries) {
      throw new ArchiveError(
        'too-many-entries',
        archive,
        null,
        `archive has ${zip.entryCount} entries, more than the limit of ${limits.maxEntries}`,
      )
    }
    await scanEntries(archive, zip, (entry, info) => {
      checkEntryName(archive, info.name)
      if (seen.has(info.name)) {
        throw new ArchiveError('invalid-name', archive, info.name, `entry stored twice refused: ${info.name}`)
      }
      seen.add(info.name)
      if (options.include?.(info.name) !== false) kept.set(info.name, { entry, info })
    })
  } catch (error) {
    zip.close()
    throw error
  }
  const budget = { remaining: limits.maxTotalBytes }
  let closed = false
  const entries = [...kept.values()].map((value) => value.info)
  return {
    archive,
    entries,
    has: (entryName) => kept.has(entryName),
    info: (entryName) => kept.get(entryName)?.info,
    get bytesRead() {
      return limits.maxTotalBytes - budget.remaining
    },
    async read(entryName, readOptions = {}) {
      if (closed) throw new ArchiveError('unreadable', archive, entryName, `archive ${archive} is closed`)
      const found = kept.get(entryName)
      if (found === undefined || found.info.directory) {
        throw new ArchiveError('not-found', archive, entryName, `${entryName} is not a file of ${archive}`)
      }
      const maxBytes = Math.min(readOptions.maxBytes ?? limits.maxEntryBytes, limits.maxEntryBytes)
      checkDeclared(archive, found.info, { ...limits, maxEntryBytes: maxBytes }, budget)
      const stream = await openEntryStream(archive, zip, found.entry)
      const chunks: Uint8Array[] = []
      for await (const chunk of boundedBytes(archive, entryName, found.info.size, stream, maxBytes, budget)) {
        chunks.push(chunk)
      }
      return Buffer.concat(chunks)
    },
    close() {
      if (closed) return
      closed = true
      zip.close()
    },
  }
}
