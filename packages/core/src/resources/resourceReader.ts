// Safe reading of the resources of a client jar (docs/ARCHITECTURE.md, 3.2; decision D-11). The jar
// is opened once (platform/archive openArchive): every entry name is checked when it opens (a path
// that leaves the archive, an absolute path, another drive, a link or a duplicated entry refuses the
// whole jar), and every read is bounded per file and in total. Only the files under the resource
// prefixes are kept (assets/ by default): classes, data packs and META-INF are never read.
import { createHash } from 'node:crypto'
import { ArchiveError, openArchive, type ArchiveReader } from '../platform/archive.ts'
import { SafePathError, safeJoin } from '../platform/safePath.ts'

export interface ResourceReaderLimits {
  /** Entries in the jar, every folder included. Default: 200 000 (a 26.x client jar holds about 34 000). */
  readonly maxEntries?: number
  /** Decompressed bytes of one file. Default: 32 MiB (the largest texture of 26.3 is under 1 MiB). */
  readonly maxEntryBytes?: number
  /** Decompressed bytes of every read of one reader, together. Default: 2 GiB. */
  readonly maxTotalBytes?: number
}

export const DEFAULT_RESOURCE_READER_LIMITS = {
  maxEntries: 200_000,
  maxEntryBytes: 32 * 1024 * 1024,
  maxTotalBytes: 2 * 1024 * 1024 * 1024,
} as const

/** Folders of the jar the reader keeps. `data/` is not needed by the resource graph. */
export const RESOURCE_PREFIXES: readonly string[] = ['assets/']

/** What the resource graph needs from a jar: an in-memory map can stand in for it in tests. */
export interface ResourceSource {
  /** True when `path` is a file of the jar under the kept prefixes. */
  has(path: string): boolean
  /** The bytes of a file; ArchiveError `not-found` when it is absent. */
  read(path: string): Promise<Uint8Array>
  /** Files whose path starts with `prefix`, sorted. */
  list(prefix: string): readonly string[]
}

export interface ResourceReader extends ResourceSource {
  readonly jarPath: string
  /** Every kept file (no folders), sorted by path. */
  readonly files: readonly string[]
  /** Declared decompressed size of a kept file. */
  size(path: string): number
  /** SHA-256 of the file's bytes, lower-case hex, computed once and cached (also by read). */
  sha256(path: string): Promise<string>
  /** Decompressed bytes read so far through this reader. */
  readonly bytesRead: number
  /** Closes the jar. Idempotent. */
  close(): Promise<void>
}

export interface OpenResourceReaderOptions extends ResourceReaderLimits {
  /**
   * Entry-name prefixes to keep: folders ending with `/`, or whole file names such as `terrain.png`
   * (resourcePrefixesFor, before 1.8). Default: RESOURCE_PREFIXES.
   */
  readonly prefixes?: readonly string[]
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/** A path asked by the caller: same rules as the names of the jar (no "..", absolute path or drive). */
function checkRequestedPath(jarPath: string, path: string): void {
  try {
    if (path.includes('\\')) throw new SafePathError('invalid', path, `backslash refused in resource path: ${path}`)
    safeJoin('/', path)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new ArchiveError('invalid-name', jarPath, path, `unsafe resource path refused (${path}): ${detail}`, {
      cause: error,
    })
  }
}

/** Index of the first element of a sorted list that is not before `prefix` (binary search). */
function lowerBound(sorted: readonly string[], prefix: string): number {
  let low = 0
  let high = sorted.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if ((sorted[middle] as string) < prefix) low = middle + 1
    else high = middle
  }
  return low
}

/**
 * Opens the client jar of a version for reading. Throws ArchiveError when the jar is unreadable,
 * holds too many entries or an unsafe name. Reads beyond the limits throw ArchiveError
 * (`entry-too-large`, `archive-too-large`).
 */
export async function openResourceReader(
  jarPath: string,
  options: OpenResourceReaderOptions = {},
): Promise<ResourceReader> {
  const prefixes = options.prefixes ?? RESOURCE_PREFIXES
  const limits = { ...DEFAULT_RESOURCE_READER_LIMITS, ...options }
  const archive: ArchiveReader = await openArchive(jarPath, {
    maxEntries: limits.maxEntries,
    maxEntryBytes: limits.maxEntryBytes,
    maxTotalBytes: limits.maxTotalBytes,
    include: (name) => prefixes.some((prefix) => name.startsWith(prefix)),
  })
  const files = archive.entries
    .filter((entry) => !entry.directory)
    .map((entry) => entry.name)
    .sort()
  const fileSet = new Set(files)
  const hashes = new Map<string, Promise<string>>()

  function requireFile(path: string): void {
    checkRequestedPath(jarPath, path)
    if (!fileSet.has(path))
      throw new ArchiveError('not-found', jarPath, path, `${path} is not a resource of ${jarPath}`)
  }

  async function read(path: string): Promise<Uint8Array> {
    requireFile(path)
    const bytes = await archive.read(path)
    if (!hashes.has(path)) hashes.set(path, Promise.resolve(sha256Hex(bytes)))
    return bytes
  }

  return {
    jarPath,
    files,
    has: (path) => fileSet.has(path),
    list(prefix) {
      const start = lowerBound(files, prefix)
      let end = start
      while (end < files.length && (files[end] as string).startsWith(prefix)) end++
      return files.slice(start, end)
    },
    size(path) {
      requireFile(path)
      return archive.info(path)?.size ?? 0
    },
    read,
    sha256(path) {
      try {
        requireFile(path)
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)))
      }
      let hash = hashes.get(path)
      if (hash === undefined) {
        hash = archive.read(path).then(sha256Hex)
        hashes.set(path, hash)
        // A failed read is not cached: the next call tries again (and fails again, explicitly).
        void hash.catch(() => hashes.delete(path))
      }
      return hash
    },
    get bytesRead() {
      return archive.bytesRead
    },
    close() {
      archive.close()
      return Promise.resolve()
    },
  }
}
