// The packs of an environment opened as layers of a layered resource source (wave U6A, D-212, D-217),
// read as the version's game reads them:
//
// - overlays (format 16 on): the folders whose formats hold the version's format, in the order of
//   `overlays.entries`; `<dir>/assets/â€¦` stands for `assets/â€¦`, the last applicable folder first, then
//   the earlier ones, then the root (CompositePackResources, OverlayedPackResources: the stack is the
//   overlays reversed, then the root, and the first hit wins). An overlay's files are the pack's own;
// - `filter.block` (format 9 on, 1.19): for `assets/<namespace>/<path>`, hidden in the layers below
//   when SOME pattern finds the namespace and SOME pattern finds the path, not necessarily the same
//   one (ResourceFilterSection.isNamespaceFiltered, then isPathFiltered on Identifier.getPath();
//   IdentifierPattern compiles with Pattern.compile and tests with asPredicate, which is find(), not a
//   full match). A missing namespace or path matches everything.
//
// The patterns are Java regular expressions: they are read into JavaScript ones with the same meaning
// on resource paths, and a pattern that cannot be read that way stops the opening with an error
// naming the pack and the pattern (never ignored: the pack would then hide nothing). A kept ZIP that
// can no longer be opened or read (damaged or changed after its import) is a PackLayerError naming
// the pack too, never a bare archive error.
import type { PackFilter, PackFormat } from '@mas/contracts'
import { ArchiveError } from '../platform/archive.ts'
import type { LayerSource, ResourceLayer } from '../resources/layeredSource.ts'
import { resourcePrefixesFor } from '../resources/resourceGraph.ts'
import { openResourceReader, type ResourceReader } from '../resources/resourceReader.ts'
import { applicableOverlays, FIRST_FILTER_FORMAT } from './compatibility.ts'
import { PACK_IMPORT_LIMITS } from './packStore.ts'
import type { OpenedLayers, ResolvedEnvironment, ResolvedPack } from './types.ts'

/** A filter pattern of a pack that JavaScript cannot read with the meaning Java gives it. */
export class PackPatternError extends Error {
  readonly pattern: string
  constructor(pattern: string, message: string) {
    super(message)
    this.name = 'PackPatternError'
    this.pattern = pattern
  }
}

/** The pack layers cannot be opened: the pack concerned is named. */
export class PackLayerError extends Error {
  readonly sha256: string
  readonly packName: string
  constructor(pack: ResolvedPack, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'PackLayerError'
    this.sha256 = pack.record.sha256
    this.packName = pack.record.name
  }
}

/** Syntax characters JavaScript accepts escaped with the `u` flag. */
const JS_SYNTAX = new Set([...'^$\\.*+?()[]{}|/'])
const hex = (character: string) => `\\u{${(character.codePointAt(0) as number).toString(16)}}`
/** Java's vertical whitespace class (`\v`, Java 8 on). */
const VERTICAL_SPACE = '\\n\\x0B\\f\\r\\u0085\\u2028\\u2029'

/**
 * A Java regular expression (java.util.regex.Pattern) as a JavaScript RegExp (`u` flag) with the same
 * meaning on resource paths, tested as Java's find(). Read: leading flags `(?imsdu)`, `\Qâ€¦\E`,
 * escaped punctuation (`\-`), octal `\0n`, `\x{h}`, `\a`, `\e`, `\A`, `\z`, `\Z`, `\v`, a `]` first in
 * a class. Refused with PackPatternError: what Java reads differently and JavaScript would accept
 * (`&&` and `[` inside a class), comments mode `(?x)`, flags in the middle; JavaScript refuses the
 * rest that only Java knows (possessive and atomic groups, `\p{javaX}`, `\h`, `\R`, `\G`â€¦).
 */
export function javaPattern(source: string): RegExp {
  const refuse: (why: string) => never = (why) => {
    throw new PackPatternError(source, `pattern ${JSON.stringify(source)} cannot be read: ${why}`)
  }
  let flags = 'u'
  let rest = source
  const leading = /^\(\?([a-zA-Z]+)\)/.exec(rest)
  if (leading !== null) {
    for (const flag of leading[1] as string) {
      if (flag === 'i' || flag === 's' || flag === 'm') {
        if (!flags.includes(flag)) flags += flag
      } else if (flag !== 'd' && flag !== 'u' && flag !== 'U') refuse(`flag ${flag} is not supported`)
    }
    rest = rest.slice(leading[0].length)
  }
  const characters = [...rest]
  let out = ''
  let inClass = false
  for (let i = 0; i < characters.length; i++) {
    const c = characters[i] as string
    if (c === '\\') {
      const next = characters[i + 1]
      if (next === undefined) refuse('it ends with a backslash')
      i++
      if (next === 'Q') {
        // Quoted up to the next \E, or to the end.
        let j = i + 1
        while (j < characters.length && !(characters[j] === '\\' && characters[j + 1] === 'E')) j++
        for (const quoted of characters.slice(i + 1, j)) out += /[A-Za-z0-9]/.test(quoted) ? quoted : hex(quoted)
        i = j < characters.length ? j + 1 : j
        continue
      }
      if (next === '0') {
        // Java: \0n, \0nn, \0mnn (m up to 3); a bare \0 is an error.
        let digits = ''
        while (digits.length < 3 && /[0-7]/.test(characters[i + 1] ?? '')) {
          const candidate = digits + (characters[i + 1] as string)
          if (candidate.length === 3 && Number(candidate[0]) > 3) break
          digits = candidate
          i++
        }
        if (digits === '') refuse('\\0 needs an octal number')
        out += hex(String.fromCodePoint(parseInt(digits, 8)))
        continue
      }
      if (next === 'x' && characters[i + 1] === '{') {
        const close = characters.indexOf('}', i + 2)
        if (close < 0) refuse('\\x{ is not closed')
        out += `\\u{${characters.slice(i + 2, close).join('')}}`
        i = close
        continue
      }
      if (next === 'a') out += '\\u{7}'
      else if (next === 'e') out += '\\u{1b}'
      else if (next === 'v') out += inClass ? VERTICAL_SPACE : `[${VERTICAL_SPACE}]`
      else if (!inClass && next === 'A') out += '^'
      else if (!inClass && (next === 'z' || next === 'Z')) out += '$'
      else if (/[A-Za-z0-9]/.test(next)) out += `\\${next}`
      else out += JS_SYNTAX.has(next) || (inClass && next === '-') ? `\\${next}` : hex(next)
      continue
    }
    if (inClass) {
      if (c === ']') inClass = false
      else if (c === '[') refuse('a class inside a class (Java unites them)')
      else if (c === '&' && characters[i + 1] === '&') refuse('&& inside a class (Java intersects)')
      out += c
      continue
    }
    if (c === '[') {
      inClass = true
      out += c
      if (characters[i + 1] === '^') {
        out += '^'
        i++
      }
      // Java reads a ] first in a class as the character itself.
      if (characters[i + 1] === ']') {
        out += '\\]'
        i++
      }
      continue
    }
    if (c === '(' && characters[i + 1] === '?' && /^[a-zA-Z-]+[:)]/.test(characters.slice(i + 2).join(''))) {
      const flagged = /^([a-zA-Z-]+)([:)])/.exec(characters.slice(i + 2).join('')) as RegExpExecArray
      if (flagged[2] === ')') refuse('flags in the middle of a pattern are not supported')
      if (/x/.test(flagged[1] as string)) refuse('comments mode (x) is not supported')
    }
    out += c
  }
  try {
    return new RegExp(out, flags)
  } catch (error) {
    return refuse((error as Error).message)
  }
}

/** `hides` of a pack: true for `assets/<namespace>/<path>` that its filter blocks below it. */
function filterOf(pack: ResolvedPack, filter: readonly PackFilter[]): (path: string) => boolean {
  const compile = (pattern: string | null): RegExp | null => {
    if (pattern === null) return null
    try {
      return javaPattern(pattern)
    } catch (error) {
      throw new PackLayerError(
        pack,
        `the pack ${pack.record.name} (${pack.record.sha256}) cannot be read: its filter ${(error as Error).message}`,
        { cause: error },
      )
    }
  }
  const namespaces = filter.map((pattern) => compile(pattern.namespace))
  const paths = filter.map((pattern) => compile(pattern.path))
  const finds = (pattern: RegExp | null, text: string) => pattern === null || pattern.test(text)
  return (path) => {
    const match = /^assets\/([^/]+)\/(.+)$/.exec(path)
    if (match === null) return false
    const namespace = match[1] as string
    const rest = match[2] as string
    return namespaces.some((pattern) => finds(pattern, namespace)) && paths.some((pattern) => finds(pattern, rest))
  }
}

/** Index of the first element of a sorted list that is not before `prefix`. */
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
 * What a render may read of one pack, in bytes: twice what an import accepts (D-210), each file being
 * read at most once to parse it and once to hash it. The budget of a reader is shared by all its reads.
 */
export const PACK_READ_BUDGET_BYTES = 2 * PACK_IMPORT_LIMITS.maxTotalBytes

/**
 * The error of a kept ZIP that cannot be opened or read, naming the pack, not only the file. A reader
 * whose budget ran out says so; anything else means the copy was damaged or changed after its import
 * (its SHA-256 is its identity, D-210), and importing the pack again repairs it.
 */
export function packReadError(pack: ResolvedPack, error: unknown): PackLayerError {
  const why = error instanceof Error ? error.message : String(error)
  const named = `the pack ${pack.record.name} (${pack.record.sha256})`
  if (error instanceof ArchiveError && error.problem === 'archive-too-large') {
    return new PackLayerError(
      pack,
      `${named} cannot be read for this render: it would read more than ${String(PACK_READ_BUDGET_BYTES / 1024 ** 3)} GiB (${why})`,
      { cause: error },
    )
  }
  return new PackLayerError(
    pack,
    `${named} cannot be read: its kept copy was damaged or changed after its import (${why}); import it again`,
    { cause: error },
  )
}

/** The files of a pack as the game sees them: each path mapped to the entry that wins (overlays, root). */
function packSource(
  pack: ResolvedPack,
  reader: ResourceReader,
  prefixes: readonly string[],
  overlays: readonly string[],
): LayerSource {
  const entryOf = new Map<string, string>()
  for (const file of reader.files) {
    if (prefixes.some((prefix) => file.startsWith(prefix))) entryOf.set(file, file)
  }
  // Earlier overlays first, so that a later one replaces them: the last applicable folder wins.
  for (const directory of overlays) {
    const folder = `${directory}/`
    for (const file of reader.list(folder)) {
      const path = file.slice(folder.length)
      if (prefixes.some((prefix) => path.startsWith(prefix))) entryOf.set(path, file)
    }
  }
  const files = [...entryOf.keys()].sort()
  // A path the pack does not hold is the caller's question (ArchiveError `not-found`, as any source);
  // a failure of the kept ZIP itself names the pack.
  const entry = (path: string): string => {
    const found = entryOf.get(path)
    if (found === undefined)
      throw new ArchiveError('not-found', reader.jarPath, path, `${path} is not a file of the pack`)
    return found
  }
  const fromZip = async <T>(read: () => Promise<T>): Promise<T> => {
    try {
      return await read()
    } catch (error) {
      throw packReadError(pack, error)
    }
  }
  return {
    has: (path) => entryOf.has(path),
    list(prefix) {
      const start = lowerBound(files, prefix)
      let end = start
      while (end < files.length && (files[end] as string).startsWith(prefix)) end++
      return files.slice(start, end)
    },
    read: async (path) => {
      const name = entry(path)
      return fromZip(() => reader.read(name))
    },
    sha256: async (path) => {
      const name = entry(path)
      return fromZip(() => reader.sha256(name))
    },
  }
}

async function openPack(
  pack: ResolvedPack,
  version: string,
  versionFormat: PackFormat,
): Promise<{
  readonly layer: ResourceLayer
  readonly reader: ResourceReader
}> {
  const prefixes = resourcePrefixesFor(version)
  let overlays: string[]
  try {
    overlays = applicableOverlays(pack.record.metadata, versionFormat)
  } catch (error) {
    throw new PackLayerError(pack, `the overlays of the pack ${pack.record.name} cannot be read by ${version}`, {
      cause: error,
    })
  }
  const hides =
    versionFormat.major >= FIRST_FILTER_FORMAT && pack.record.metadata.filter.length > 0
      ? filterOf(pack, pack.record.metadata.filter)
      : undefined
  let reader: ResourceReader
  try {
    reader = await openResourceReader(pack.zipPath, {
      prefixes: [...prefixes, ...overlays.flatMap((directory) => prefixes.map((prefix) => `${directory}/${prefix}`))],
      maxEntries: PACK_IMPORT_LIMITS.maxEntries,
      maxEntryBytes: PACK_IMPORT_LIMITS.maxEntryBytes,
      maxTotalBytes: PACK_READ_BUDGET_BYTES,
    })
  } catch (error) {
    throw packReadError(pack, error)
  }
  return { layer: { id: pack.sourceId, source: packSource(pack, reader, prefixes, overlays), hides }, reader }
}

/**
 * Opens the packs of `environment` as layers, highest priority first (the caller adds the mods' layers,
 * openModLayers, then the game's jar, below them: D-224). Every pattern of every filter is read before
 * anything is opened; on a failure, what was opened is closed again. Close the result when done. An
 * environment of mods only (wave U6B) has no pack layer. The mods are not opened here: a caller that
 * checks one pack at a time (the command line) must not open them with each pack.
 */
export async function openEnvironmentLayers(environment: ResolvedEnvironment): Promise<OpenedLayers> {
  if (environment.packs.length === 0) return { layers: [], close: () => Promise.resolve() }
  const versionFormat = environment.packs[0]?.compatibility.versionFormat ?? null
  if (versionFormat === null) {
    throw new RangeError(`the environment ${environment.id} has no pack or no pack format for ${environment.version}`)
  }
  const opened: { layer: ResourceLayer; reader: ResourceReader }[] = []
  try {
    for (const pack of environment.packs) opened.push(await openPack(pack, environment.version, versionFormat))
  } catch (error) {
    await Promise.all(opened.map((entry) => entry.reader.close()))
    throw error
  }
  let closed = false
  return {
    layers: opened.map((entry) => entry.layer),
    async close() {
      if (closed) return
      closed = true
      await Promise.all(opened.map((entry) => entry.reader.close()))
    },
  }
}
