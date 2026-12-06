// pack.mcmeta of an imported resource pack, read once at import (wave U6A, D-212). Every field some
// version of the game reads is kept as declared, so that each version's own rule can be applied later
// (compatibility.ts). The file comes from outside: bounded, parsed as strict JSON, every field checked;
// a field the record cannot hold exactly is refused with its name, never guessed or dropped.
import {
  PACK_FORMAT_CEILING,
  type PackFilter,
  type PackFormat,
  type PackFormatRange,
  type PackMetadata,
  PackMetadataSchema,
  type PackOverlay,
} from '@mas/contracts'

/** pack.mcmeta is a few hundred bytes; anything above 1 MiB is not a pack description. */
export const MAX_PACK_MCMETA_BYTES = 1024 * 1024

/**
 * The minor of a `max_format` written without one (`69` or `[69]`): the game reads it as
 * Integer.MAX_VALUE, any minor of that major (PackFormat.TOP_CODEC, 1.21.9 on, D-212), kept as the
 * contract's ceiling.
 */
export const ANY_MINOR = PACK_FORMAT_CEILING

/** Most entries in `overlays.entries` and patterns in `filter.block` (contracts PackMetadataSchema). */
const MAX_LIST = 256
const MAX_DESCRIPTION = 1000
const MAX_PATTERN = 1000
/** Deepest text component read for the description (a hostile file can nest thousands of levels). */
const MAX_COMPONENT_DEPTH = 64

export const PACK_METADATA_ERROR_CODES = ['too-large', 'not-json', 'no-pack-section', 'invalid-field'] as const
export type PackMetadataErrorCode = (typeof PACK_METADATA_ERROR_CODES)[number]

/** pack.mcmeta cannot be kept: the window explains `code` and, for `invalid-field`, the field. */
export class PackMetadataError extends Error {
  readonly code: PackMetadataErrorCode
  /** The field concerned, as written in the file (`pack.pack_format`, `overlays.entries[2].directory`), or null. */
  readonly field: string | null

  constructor(code: PackMetadataErrorCode, field: string | null, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'PackMetadataError'
    this.code = code
    this.field = field
  }
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type JsonObject = { [key: string]: Json }

const isObject = (value: Json | undefined): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function invalid(field: string, why: string): never {
  throw new PackMetadataError('invalid-field', field, `pack.mcmeta: ${field} ${why}`)
}

/** A whole number from 0, as the game's int fields; at most the ceiling when `clamp`. */
function formatNumber(value: Json | undefined, field: string, clamp: boolean): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    invalid(field, 'must be a whole number from 0')
  }
  if (value > PACK_FORMAT_CEILING) {
    if (!clamp) invalid(field, `is above ${PACK_FORMAT_CEILING}`)
    return PACK_FORMAT_CEILING
  }
  return value
}

const single = (major: number): PackFormatRange => ({ min: { major, minor: 0 }, max: { major, minor: 0 } })

/**
 * `supported_formats` (pack) or `formats` (overlay entry), as the game's interval codec reads it
 * (ExtraCodecs.intervalCodec, 1.20.2 on): an int, a list of exactly two ints, or
 * `{min_inclusive, max_inclusive}`; min after max is refused. Minor 0.
 */
function interval(value: Json, field: string): PackFormatRange {
  if (typeof value === 'number') return single(formatNumber(value, field, true))
  let min: Json | undefined
  let max: Json | undefined
  if (Array.isArray(value)) {
    if (value.length !== 2) invalid(field, 'must list exactly two formats')
    ;[min, max] = value
  } else if (isObject(value)) {
    min = value['min_inclusive']
    max = value['max_inclusive']
  } else invalid(field, 'must be a format, a pair of formats or {min_inclusive, max_inclusive}')
  const low = formatNumber(min, `${field}.min_inclusive`, true)
  const high = formatNumber(max, `${field}.max_inclusive`, true)
  if (low > high) invalid(field, `starts after it ends (${low} > ${high})`)
  return { min: { major: low, minor: 0 }, max: { major: high, minor: 0 } }
}

/**
 * `min_format` or `max_format` (1.21.9 on, PackFormat.BOTTOM_CODEC / TOP_CODEC): an int or a list of
 * 1 to 256 ints, `[major]` or `[major, minor]` (the game ignores the rest). Without a minor, min is
 * `major.0` and max is any minor of `major`.
 */
function packFormat(value: Json, field: string, end: 'min' | 'max'): PackFormat {
  const parts = Array.isArray(value) ? value : [value]
  if (parts.length < 1 || parts.length > 256) invalid(field, 'must be a format or a list of 1 to 256 numbers')
  const major = formatNumber(parts[0], field, true)
  const minor = parts.length > 1 ? formatNumber(parts[1], field, true) : end === 'min' ? 0 : ANY_MINOR
  for (const [index, extra] of parts.slice(2).entries()) formatNumber(extra, `${field}[${index + 2}]`, true)
  return { major, minor }
}

/** `min_format` and `max_format` of an object: both or neither (the game refuses one alone). */
function formatRange(object: JsonObject, prefix: string): PackFormatRange | null {
  const min = object['min_format']
  const max = object['max_format']
  if (min === undefined && max === undefined) return null
  if (min === undefined) invalid(`${prefix}min_format`, 'is missing: max_format needs it (both or neither)')
  if (max === undefined) invalid(`${prefix}max_format`, 'is missing: min_format needs it (both or neither)')
  const range = {
    min: packFormat(min, `${prefix}min_format`, 'min'),
    max: packFormat(max, `${prefix}max_format`, 'max'),
  }
  if (range.min.major > range.max.major || (range.min.major === range.max.major && range.min.minor > range.max.minor)) {
    invalid(`${prefix}min_format`, 'is after max_format')
  }
  return range
}

/**
 * The description as plain text: a string, or a text component (an object, or a list of them) whose
 * `text` and `extra` are joined in order, at most 1000 characters. Numbers and booleans are read as
 * their text (Gson's component reader did the same).
 */
function descriptionText(value: Json | undefined): string {
  if (value === undefined || value === null)
    invalid('pack.description', 'is missing (every version of the game requires it)')
  let text = ''
  // Depth-first, in order, without recursion: a hostile file may nest deeply.
  const stack: { value: Json; depth: number }[] = [{ value, depth: 0 }]
  while (stack.length > 0 && text.length < MAX_DESCRIPTION) {
    const { value: node, depth } = stack.pop() as { value: Json; depth: number }
    if (typeof node === 'string') text += node
    else if (typeof node === 'number' || typeof node === 'boolean') text += String(node)
    else if (depth >= MAX_COMPONENT_DEPTH || node === null) continue
    else if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) stack.push({ value: node[i] as Json, depth: depth + 1 })
    } else {
      const extra = node['extra']
      if (Array.isArray(extra)) {
        for (let i = extra.length - 1; i >= 0; i--) stack.push({ value: extra[i] as Json, depth: depth + 1 })
      }
      const own = node['text']
      if (typeof own === 'string' || typeof own === 'number' || typeof own === 'boolean') text += String(own)
    }
  }
  return truncate(text, MAX_DESCRIPTION)
}

/** At most `max` UTF-16 units, never cutting a character in two. */
function truncate(text: string, max: number): string {
  if (text.length <= max) return text
  let out = ''
  for (const character of text) {
    if (out.length + character.length > max) break
    out += character
  }
  return out
}

function overlays(value: Json | undefined): PackOverlay[] {
  if (value === undefined) return []
  if (!isObject(value)) invalid('overlays', 'must be an object with entries')
  const entries = value['entries']
  if (!Array.isArray(entries)) invalid('overlays.entries', 'must be a list')
  if (entries.length > MAX_LIST) invalid('overlays.entries', `lists more than ${MAX_LIST} overlays`)
  return entries.map((entry, index) => {
    const prefix = `overlays.entries[${index}].`
    if (!isObject(entry)) invalid(`overlays.entries[${index}]`, 'must be an object')
    const directory = entry['directory']
    // The game accepts [-_a-zA-Z0-9.]+ (OverlayMetadataSection.DIR_VALIDATOR); the record keeps the name
    // as written, at most 128 characters (contracts PackOverlaySchema): other names are refused, never renamed.
    if (typeof directory !== 'string' || !/^[-_a-zA-Z0-9.]{1,128}$/.test(directory)) {
      invalid(`${prefix}directory`, 'must be a folder name of 1 to 128 letters, digits, "_", "." or "-"')
    }
    const formats = entry['formats']
    return {
      directory,
      formats: formats === undefined ? null : interval(formats, `${prefix}formats`),
      formatRange: formatRange(entry, prefix),
    }
  })
}

function filter(value: Json | undefined): PackFilter[] {
  if (value === undefined) return []
  if (!isObject(value)) invalid('filter', 'must be an object with block')
  const block = value['block']
  if (!Array.isArray(block)) invalid('filter.block', 'must be a list (the game requires it)')
  if (block.length > MAX_LIST) invalid('filter.block', `lists more than ${MAX_LIST} patterns`)
  return block.map((pattern, index) => {
    if (!isObject(pattern)) invalid(`filter.block[${index}]`, 'must be an object')
    const read = (key: 'namespace' | 'path'): string | null => {
      const text = pattern[key]
      if (text === undefined) return null
      if (typeof text !== 'string' || text.length > MAX_PATTERN) {
        invalid(`filter.block[${index}].${key}`, `must be a pattern of at most ${MAX_PATTERN} characters`)
      }
      return text
    }
    return { namespace: read('namespace'), path: read('path') }
  })
}

/**
 * Reads pack.mcmeta (UTF-8, a byte order mark tolerated, at most 1 MiB): a JSON object with a `pack`
 * section. Throws PackMetadataError (`too-large`, `not-json`, `no-pack-section`, `invalid-field` with
 * the field) for a file Cubefolio cannot keep as declared.
 */
export function parsePackMetadata(bytes: Uint8Array): PackMetadata {
  if (bytes.length > MAX_PACK_MCMETA_BYTES) {
    throw new PackMetadataError('too-large', null, `pack.mcmeta is larger than ${MAX_PACK_MCMETA_BYTES} bytes`)
  }
  // The game reads it as UTF-8, malformed bytes replaced; the decoder drops a leading BOM.
  const text = new TextDecoder('utf-8').decode(bytes)
  let root: Json
  try {
    root = JSON.parse(text) as Json
  } catch (error) {
    throw new PackMetadataError('not-json', null, `pack.mcmeta is not JSON: ${(error as Error).message}`, {
      cause: error,
    })
  }
  if (!isObject(root)) throw new PackMetadataError('no-pack-section', null, 'pack.mcmeta is not a JSON object')
  const pack = root['pack']
  if (pack === undefined) throw new PackMetadataError('no-pack-section', 'pack', 'pack.mcmeta has no pack section')
  if (!isObject(pack)) invalid('pack', 'must be an object')

  const supported = pack['supported_formats']
  const metadata: PackMetadata = {
    description: descriptionText(pack['description']),
    packFormat: pack['pack_format'] === undefined ? null : formatNumber(pack['pack_format'], 'pack.pack_format', false),
    supportedFormats: supported === undefined ? null : interval(supported, 'pack.supported_formats'),
    formatRange: formatRange(pack, 'pack.'),
    overlays: overlays(root['overlays']),
    filter: filter(root['filter']),
  }
  // The record is written from this: the contract checks it once more.
  return PackMetadataSchema.parse(metadata)
}
