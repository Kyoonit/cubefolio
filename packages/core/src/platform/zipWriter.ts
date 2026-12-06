// ZIP archive of an export (D-94), and of a resource pack folder imported into the pack store
// (environments/packStore.ts, wave U6A, D-210: moved from export/ to platform/ for that reason),
// written as it goes: each entry is written when it is added,
// with its local header already complete (CRC-32 and sizes known, the data being in memory), and
// only the central directory waits for close. PNG files are stored (method 0), other files may be
// deflated (method 8, raw deflate); names are UTF-8 (general purpose bit 11); times are DOS times
// in local time. No ZIP64: an archive that would need it (more entries, or 4 GiB) throws a
// ZipLimitError, and the caller removes the unfinished file.
import { open, type FileHandle } from 'node:fs/promises'
import { crc32, deflateRawSync } from 'node:zlib'

export interface ZipWriter {
  /**
   * name: relative path with '/', UTF-8. compress: deflate (else stored). data must not change
   * until the returned promise settles: it is written as given, after its CRC-32 is taken.
   */
  add(
    name: string,
    data: Uint8Array,
    options?: { readonly compress?: boolean; readonly modified?: Date },
  ): Promise<void>
  /** Writes the central directory and closes. */
  close(): Promise<{ readonly entries: number; readonly bytes: number }>
  /** Closes without finishing (the file stays invalid; the caller removes it). */
  abort(): Promise<void>
}

/** The archive would need ZIP64: too many entries or too many bytes. */
export class ZipLimitError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ZipLimitError'
  }
}

export interface ZipLimits {
  /** Entries of the archive. */
  readonly maxEntries: number
  /** Bytes of the whole file, central directory included. */
  readonly maxBytes: number
}

/**
 * Without ZIP64. 0xFFFF entries and 0xFFFFFFFF in an offset or a size are the values that tell a
 * reader to look for ZIP64 records (APPNOTE 4.4.1.4; yauzl then refuses the archive), so the
 * largest archive has 65 534 entries and 4 GiB − 2 bytes.
 */
export const ZIP_LIMITS: ZipLimits = { maxEntries: 0xffff - 1, maxBytes: 0xffffffff - 1 }

const LOCAL_HEADER = 0x04034b50
const CENTRAL_HEADER = 0x02014b50
const END_OF_CENTRAL_DIRECTORY = 0x06054b50
const LOCAL_HEADER_BYTES = 30
const CENTRAL_HEADER_BYTES = 46
const END_BYTES = 22
const METHOD_STORED = 0
const METHOD_DEFLATED = 8
/** Version 2.0 (deflate); 1.0 is enough for a stored entry. */
const VERSION_DEFLATE = 20
const VERSION_STORED = 10
/** Version made by: 2.0, host MS-DOS (external attributes are DOS attributes, here none). */
const VERSION_MADE_BY = 20
/** General purpose bit 11: name in UTF-8. */
const FLAG_UTF8 = 0x0800
const MAX_NAME_BYTES = 0xffff
/** Bytes gathered before a write to the file. */
const WRITE_BUFFER_BYTES = 1 << 20
/** Characters Windows refuses in a file name, besides the control characters. */
const FORBIDDEN_CHARACTERS = /[<>:"|?*]/u

/** True when text holds a control character (U+0000 to U+001F, U+007F). */
function hasControlCharacter(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

interface CentralEntry {
  readonly name: Uint8Array
  readonly method: number
  readonly time: number
  readonly date: number
  readonly crc: number
  readonly compressedSize: number
  readonly size: number
  readonly offset: number
}

/** Throws a RangeError unless name is a safe relative path with '/' that every system can extract. */
function checkName(name: string): void {
  const problem = nameProblem(name)
  if (problem !== null) throw new RangeError(`Invalid ZIP entry name ${JSON.stringify(name)}: ${problem}.`)
}

function nameProblem(name: string): string | null {
  if (name === '') return 'empty'
  if (name.startsWith('/') || /^[A-Za-z]:/u.test(name)) return 'absolute path'
  if (name.includes('\\')) return 'backslash (the separator is /)'
  if (FORBIDDEN_CHARACTERS.test(name) || hasControlCharacter(name)) return 'character not allowed in a file name'
  if (!name.isWellFormed()) return 'not valid Unicode'
  for (const segment of name.split('/')) {
    if (segment === '') return 'empty segment (or a trailing /)'
    if (segment === '.' || segment === '..') return `"${segment}" segment`
    if (segment.endsWith('.') || segment.endsWith(' ')) return 'segment ending with a dot or a space'
  }
  if (Buffer.byteLength(name, 'utf8') > MAX_NAME_BYTES) return 'longer than 65 535 bytes'
  return null
}

/** DOS time and date of a local time, clamped to 1980-01-01 … 2107-12-31 23:59:58. */
function dosDateTime(when: Date): { readonly time: number; readonly date: number } {
  const year = when.getFullYear()
  if (Number.isNaN(year) || year < 1980) return { time: 0, date: (1 << 5) | 1 }
  if (year > 2107) return { time: (23 << 11) | (59 << 5) | 29, date: (127 << 9) | (12 << 5) | 31 }
  return {
    time: (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate(),
  }
}

function localHeader(entry: CentralEntry): Uint8Array {
  const out = new Uint8Array(LOCAL_HEADER_BYTES + entry.name.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, LOCAL_HEADER, true)
  view.setUint16(4, entry.method === METHOD_DEFLATED ? VERSION_DEFLATE : VERSION_STORED, true)
  view.setUint16(6, FLAG_UTF8, true)
  view.setUint16(8, entry.method, true)
  view.setUint16(10, entry.time, true)
  view.setUint16(12, entry.date, true)
  view.setUint32(14, entry.crc, true)
  view.setUint32(18, entry.compressedSize, true)
  view.setUint32(22, entry.size, true)
  view.setUint16(26, entry.name.length, true)
  view.setUint16(28, 0, true)
  out.set(entry.name, LOCAL_HEADER_BYTES)
  return out
}

function centralHeader(entry: CentralEntry): Uint8Array {
  const out = new Uint8Array(CENTRAL_HEADER_BYTES + entry.name.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, CENTRAL_HEADER, true)
  view.setUint16(4, VERSION_MADE_BY, true)
  view.setUint16(6, entry.method === METHOD_DEFLATED ? VERSION_DEFLATE : VERSION_STORED, true)
  view.setUint16(8, FLAG_UTF8, true)
  view.setUint16(10, entry.method, true)
  view.setUint16(12, entry.time, true)
  view.setUint16(14, entry.date, true)
  view.setUint32(16, entry.crc, true)
  view.setUint32(20, entry.compressedSize, true)
  view.setUint32(24, entry.size, true)
  view.setUint16(28, entry.name.length, true)
  // Extra field, comment, disk number, internal and external attributes: none.
  view.setUint32(42, entry.offset, true)
  out.set(entry.name, CENTRAL_HEADER_BYTES)
  return out
}

function endOfCentralDirectory(entries: number, size: number, offset: number): Uint8Array {
  const out = new Uint8Array(END_BYTES)
  const view = new DataView(out.buffer)
  view.setUint32(0, END_OF_CENTRAL_DIRECTORY, true)
  view.setUint16(8, entries, true)
  view.setUint16(10, entries, true)
  view.setUint32(12, size, true)
  view.setUint32(16, offset, true)
  return out
}

/**
 * Creates `file` (never replaces one: flag 'wx') and returns a writer that streams the entries into
 * it. Entries are written in the order of the `add` calls, even when they are not awaited one by
 * one. `limits` defaults to ZIP_LIMITS (smaller limits are for tests).
 */
export async function createZipWriter(file: string, limits: ZipLimits = ZIP_LIMITS): Promise<ZipWriter> {
  const handle: FileHandle = await open(file, 'wx')
  const central: CentralEntry[] = []
  const names = new Set<string>()
  const started = new Date()
  let buffered: Uint8Array[] = []
  let bufferedBytes = 0
  /** Bytes of the file, written or waiting in the buffer. */
  let offset = 0
  /** Bytes of the central directory of the entries added. */
  let centralBytes = 0
  let queue: Promise<void> = Promise.resolve()
  let failure: Error | null = null
  let state: 'open' | 'closing' | 'done' = 'open'

  const flush = async (): Promise<void> => {
    if (buffered.length === 0) return
    const parts = buffered
    buffered = []
    bufferedBytes = 0
    await handle.writev(parts)
  }
  /** Runs task after the tasks queued before it; a failed write fails every later task. */
  const enqueue = (task: () => Promise<void>): Promise<void> => {
    const run = queue.then(async () => {
      if (failure !== null) throw failure
      try {
        await task()
      } catch (error) {
        failure = error instanceof Error ? error : new Error(String(error))
        throw failure
      }
    })
    queue = run.catch(() => undefined)
    return run
  }
  const closeHandle = async (): Promise<void> => {
    try {
      await handle.close()
    } catch {
      // Already closed.
    }
  }

  return {
    add(name, data, options = {}): Promise<void> {
      try {
        if (state !== 'open') throw new Error(`The ZIP archive ${file} is closed: ${name} cannot be added.`)
        checkName(name)
        const folded = name.toLowerCase()
        if (names.has(folded)) throw new RangeError(`The ZIP archive already has an entry ${JSON.stringify(name)}.`)
        if (central.length + 1 > limits.maxEntries) {
          throw new ZipLimitError(
            `A ZIP archive without ZIP64 holds at most ${limits.maxEntries} entries: ${name} is one too many.`,
          )
        }
        const compress = options.compress === true
        const stored = compress ? deflateRawSync(data) : data
        const nameBytes = Buffer.from(name, 'utf8')
        const { time, date } = dosDateTime(options.modified ?? started)
        const entry: CentralEntry = {
          name: nameBytes,
          method: compress ? METHOD_DEFLATED : METHOD_STORED,
          time,
          date,
          crc: crc32(data),
          compressedSize: stored.length,
          size: data.length,
          offset,
        }
        const header = localHeader(entry)
        const end = offset + header.length + stored.length
        // Room left for the central directory with this entry and the end record, which close() writes.
        const centralSize = centralBytes + CENTRAL_HEADER_BYTES + nameBytes.length
        if (end + centralSize + END_BYTES > limits.maxBytes || data.length > limits.maxBytes) {
          throw new ZipLimitError(
            `A ZIP archive without ZIP64 holds at most ${limits.maxBytes} bytes: ${name} goes past it.`,
          )
        }
        names.add(folded)
        central.push(entry)
        centralBytes = centralSize
        offset = end
        return enqueue(async () => {
          buffered.push(header, stored)
          bufferedBytes += header.length + stored.length
          if (bufferedBytes >= WRITE_BUFFER_BYTES) await flush()
        })
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)))
      }
    },

    async close() {
      if (state !== 'open') throw new Error(`The ZIP archive ${file} is already closed.`)
      state = 'closing'
      try {
        await queue
        if (failure !== null) throw failure
        const headers = central.map(centralHeader)
        const size = headers.reduce((sum, header) => sum + header.length, 0)
        const total = offset + size + END_BYTES
        if (total > limits.maxBytes) {
          throw new ZipLimitError(`A ZIP archive without ZIP64 holds at most ${limits.maxBytes} bytes, not ${total}.`)
        }
        buffered.push(...headers, endOfCentralDirectory(central.length, size, offset))
        await flush()
        await handle.sync()
        await handle.close()
        state = 'done'
        return { entries: central.length, bytes: total }
      } catch (error) {
        state = 'done'
        await closeHandle()
        throw error
      }
    },

    async abort() {
      if (state === 'done') return
      state = 'done'
      await queue
      buffered = []
      await closeHandle()
    },
  }
}
