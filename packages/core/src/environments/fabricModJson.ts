// fabric.mod.json of an imported mod jar, read once at import (wave U6B, D-220). Fabric Loader 0.20.1
// decides which jars load: this reader accepts what the loader accepts and refuses what it refuses,
// field by field (ModMetadataParser.readModMetadata, V1ModMetadataParser.parse, MetadataVerifier.verify,
// on the loader's own copy of Gson's JsonReader in strict mode), and refuses with the field named
// what the record cannot hold exactly. The bytes come from outside: bounded, never trusted.
//
// What the loader's reader does, and so this one:
// - UTF-8, a leading byte order mark skipped (JsonReader.fillBuffer), malformed bytes read as U+FFFD
//   (InputStreamReader); strict JSON: no comment, no single quote, no unquoted string, no trailing
//   comma; `true`, `false`, `null` in any letter case (peekKeyword); control characters allowed raw in
//   strings; anything after the root object is never read, so it is ignored.
// - Duplicate keys are not an error: a later scalar replaces an earlier one, lists (`provides`,
//   `jars`, `mixins`, dependencies) add up, `entrypoints` merge by key. A dependency id listed twice
//   in one kind would need both to hold, which a record cannot say: refused.
// - Unknown keys, and unknown keys inside entries, are warnings only: skipped. A wrong type on a known
//   key refuses the whole file (ParseMetadataException).
// - schemaVersion: read first if it is the first key (after `$schema`), else found by a scan, then
//   the file is read again; up to schemaVersion the reader keeps everything for rewinding, in a buffer
//   that cannot grow (JsonReader.fillBuffer keeps the larger copy in a local variable): reading past
//   8,192 characters before it fails (ArrayIndexOutOfBoundsException), refused here the same way.
//   schemaVersion 0 (no schemaVersion: the format of Fabric Loader before 0.4, Minecraft 1.14) is
//   refused: no family that runs Fabric Loader is older than 1.15, and its format is another one.
import {
  FABRIC_ENVIRONMENTS,
  type FabricEnvironment,
  type FabricModMetadata,
  FabricModMetadataSchema,
  MAX_DEPENDENCIES,
  MAX_DEPENDENCY_PREDICATES,
  type ModDependencyKind,
  ModIdRefSchema,
} from '@mas/contracts'
import { stripInvisible } from './displayText.ts'
import { FabricVersionError, parseFabricVersion, parseVersionPredicate } from './modVersions.ts'

/** A fabric.mod.json is a few kilobytes (Fabric API's, with every module listed, about 15 KiB). */
export const MAX_FABRIC_MOD_JSON_BYTES = 1024 * 1024
/** Deepest JSON nesting read (`custom` values may nest; a hostile file can nest thousands of levels). */
const MAX_JSON_DEPTH = 256
/** JsonReader's buffer (8,192 characters): a scan for a late schemaVersion cannot read past it. */
const REWIND_BUFFER_CHARS = 8192
const MAX_VERSION = 256
const MAX_PREDICATE = 256
const MAX_NAME = 200
const MAX_DESCRIPTION = 1000
const MAX_PROVIDES = 64
const MAX_JARS = 512
const MAX_ENTRYPOINT_KINDS = 64
const MAX_JAR_PATH = 1024

export const FABRIC_MOD_JSON_ERROR_CODES = ['too-large', 'not-json', 'schema-version', 'invalid-field'] as const
export type FabricModJsonErrorCode = (typeof FABRIC_MOD_JSON_ERROR_CODES)[number]

/** fabric.mod.json cannot be kept: `code`, and the field concerned (`depends.fabric-api`, `jars[2].file`). */
export class FabricModJsonError extends Error {
  readonly code: FabricModJsonErrorCode
  /** The field as written in the file, or null (the file as a whole). */
  readonly field: string | null

  constructor(code: FabricModJsonErrorCode, field: string | null, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'FabricModJsonError'
    this.code = code
    this.field = field
  }
}

// ---------------------------------------------------------------------------------------------
// The loader's JsonReader, strict

type JsonNode =
  | { readonly type: 'string'; readonly value: string }
  /** `raw` as written (nextString gives it back as written). */
  | { readonly type: 'number'; readonly raw: string }
  | { readonly type: 'boolean'; readonly value: boolean }
  | { readonly type: 'null' }
  | { readonly type: 'array'; readonly items: readonly JsonNode[] }
  | { readonly type: 'object'; readonly entries: readonly JsonEntry[] }
interface JsonEntry {
  readonly key: string
  readonly value: JsonNode
  /** Index of the first character after the value: the one the reader looks at to end a number. */
  readonly end: number
}

/** Characters that end a literal (JsonReader.isLiteral false); `/ \ ; # =` are errors in strict mode. */
const LITERAL_ENDS = new Set(['{', '}', '[', ']', ':', ',', ' ', '\t', '\f', '\r', '\n'])
const LENIENT_ONLY = new Set(['/', '\\', ';', '#', '='])
const KEYWORDS = [
  { word: 'true', node: { type: 'boolean', value: true } },
  { word: 'false', node: { type: 'boolean', value: false } },
  { word: 'null', node: { type: 'null' } },
] as const

class JsonReader {
  private readonly text: string
  private pos: number

  constructor(text: string) {
    this.text = text
    // fillBuffer: one byte order mark at the very start is skipped.
    this.pos = text.startsWith('﻿') ? 1 : 0
  }

  private fail(why: string): never {
    throw new FabricModJsonError(
      'not-json',
      null,
      `fabric.mod.json is not JSON as Fabric Loader reads it: ${why} at character ${this.pos}`,
    )
  }

  /** nextNonWhitespace: space, tab, line feed, carriage return; comments are lenient-only. */
  private next(): string {
    while (this.pos < this.text.length) {
      const character = this.text[this.pos++] as string
      if (character === ' ' || character === '\t' || character === '\n' || character === '\r') continue
      if (character === '/' || character === '#') this.fail('a comment')
      return character
    }
    return this.fail('end of input')
  }

  /** The root: an object (ModMetadataParser: "Root of fabric.mod.json must be an object"). */
  root(): readonly JsonEntry[] {
    if (this.next() !== '{') this.fail('the root is not an object')
    return this.object(1)
  }

  private value(depth: number): JsonNode {
    if (depth > MAX_JSON_DEPTH) this.fail(`nesting deeper than ${MAX_JSON_DEPTH}`)
    const character = this.next()
    if (character === '"') return { type: 'string', value: this.string() }
    if (character === '{') return { type: 'object', entries: this.object(depth + 1) }
    if (character === '[') return this.array(depth + 1)
    this.pos--
    return this.keyword() ?? this.number() ?? this.fail('an unquoted value')
  }

  private object(depth: number): JsonEntry[] {
    const entries: JsonEntry[] = []
    let character = this.next()
    if (character === '}') return entries
    for (;;) {
      if (character !== '"') this.fail('a name not in double quotes')
      const key = this.string()
      if (this.next() !== ':') this.fail('":" expected')
      const value = this.value(depth)
      entries.push({ key, value, end: this.pos })
      character = this.next()
      if (character === '}') return entries
      if (character !== ',') this.fail('"," or "}" expected')
      character = this.next()
    }
  }

  private array(depth: number): JsonNode {
    const items: JsonNode[] = []
    if (this.next() === ']') return { type: 'array', items }
    this.pos--
    for (;;) {
      const at = this.pos
      const character = this.next()
      if (character === ']' || character === ',') {
        this.pos = at
        this.fail('a missing array value')
      }
      this.pos--
      items.push(this.value(depth))
      const after = this.next()
      if (after === ']') return { type: 'array', items }
      if (after !== ',') this.fail('"," or "]" expected')
    }
  }

  /** nextQuotedValue('"'): escapes as readEscapeCharacter reads them; raw characters kept as they are. */
  private string(): string {
    let out = ''
    for (;;) {
      if (this.pos >= this.text.length) this.fail('an unterminated string')
      const character = this.text[this.pos++] as string
      if (character === '"') return out
      if (character !== '\\') {
        out += character
        continue
      }
      if (this.pos >= this.text.length) this.fail('an unterminated escape')
      const escaped = this.text[this.pos++] as string
      switch (escaped) {
        case 'u': {
          const hex = this.text.slice(this.pos, this.pos + 4)
          if (!/^[0-9A-Fa-f]{4}$/.test(hex)) this.fail('a malformed \\u escape')
          out += String.fromCharCode(parseInt(hex, 16))
          this.pos += 4
          break
        }
        case 't':
          out += '\t'
          break
        case 'b':
          out += '\b'
          break
        case 'n':
          out += '\n'
          break
        case 'r':
          out += '\r'
          break
        case 'f':
          out += '\f'
          break
        case '\n':
        case "'":
        case '"':
        case '\\':
        case '/':
          out += escaped
          break
        default:
          this.fail('an invalid escape')
      }
    }
  }

  /** What follows a literal: nothing, or a character that ends it; `/ \ ; # =` are lenient-only. */
  private endsLiteral(at: number): boolean {
    if (at >= this.text.length) return true
    const character = this.text[at] as string
    if (LENIENT_ONLY.has(character)) this.fail(`"${character}" after a value`)
    return LITERAL_ENDS.has(character)
  }

  /** peekKeyword: each letter in either case (`True`, `nULL`), ended like any literal. */
  private keyword(): JsonNode | null {
    for (const { word, node } of KEYWORDS) {
      const candidate = this.text.slice(this.pos, this.pos + word.length)
      if (
        candidate.length === word.length &&
        candidate.toLowerCase() === word &&
        this.endsLiteral(this.pos + word.length)
      ) {
        this.pos += word.length
        return node
      }
    }
    return null
  }

  /**
   * peekNumber: JSON numbers, no leading zero, ended like any literal; one that fills the reader's
   * whole buffer is given up (read as an unquoted literal, an error in strict mode).
   */
  private number(): JsonNode | null {
    const window = this.text.slice(this.pos, this.pos + REWIND_BUFFER_CHARS + 1)
    const match = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/.exec(window)
    if (!match || match[0].length >= REWIND_BUFFER_CHARS || !this.endsLiteral(this.pos + match[0].length)) return null
    this.pos += match[0].length
    return { type: 'number', raw: match[0] }
  }
}

// ---------------------------------------------------------------------------------------------
// V1ModMetadataParser

function invalid(field: string, why: string): never {
  throw new FabricModJsonError('invalid-field', field, `fabric.mod.json: ${field} ${why}`)
}

/** reader.nextString(): a string, or a number's text; anything else is an IllegalStateException. */
function stringOrNumber(node: JsonNode, field: string): string {
  if (node.type === 'string') return node.value
  if (node.type === 'number') return node.raw
  return invalid(field, 'must be a string')
}

/** reader.nextInt(): the exact int value of a number token, or null where the loader throws. */
function exactInt(node: JsonNode & { type: 'number' }): number | null {
  const value = Number(node.raw)
  if (!Number.isInteger(value) || value < -2147483648 || value > 2147483647) return null
  return Object.is(value, -0) ? 0 : value
}

/** V1ModMetadataParser.readEnvironment: lower case (Locale.ROOT); "" and "*" are both sides. */
function environmentOf(text: string, field: string): FabricEnvironment {
  const lower = text.toLowerCase()
  if (lower === '' || lower === '*') return '*'
  if ((FABRIC_ENVIRONMENTS as readonly string[]).includes(lower)) return lower as FabricEnvironment
  return invalid(field, `is not "*", "client" or "server": ${text}`)
}

/** MetadataVerifier.MOD_ID_PATTERN, for `id` and every `provides`. */
const MOD_ID_PATTERN = /^[a-z][a-z0-9_-]{1,63}$/

const isControl = (character: string) => {
  const code = character.charCodeAt(0)
  return code < 32 || code === 127
}

/** At most `max` UTF-16 units, never cutting a character in two. */
function truncateText(text: string, max: number): string {
  if (text.length <= max) return text
  let out = ''
  for (const character of text) {
    if (out.length + character.length > max) break
    out += character
  }
  return out
}

/**
 * `name` as shown: bidirectional and invisible characters removed (U6B review P3: a name the D-225
 * warning shows must read as it is), control characters replaced by spaces, trimmed, 200 characters;
 * null when empty.
 */
function displayName(raw: string | null): string | null {
  if (raw === null) return null
  const name = truncateText(stripInvisible(raw).trim(), MAX_NAME).trim()
  return name.length > 0 ? name : null
}

/**
 * `description` as plain text: bidirectional and invisible characters removed, line breaks and tabs
 * kept, other control characters replaced, 1,000 characters.
 */
function plainDescription(raw: string | null): string {
  if (raw === null) return ''
  return truncateText(stripInvisible(raw.replace(/\r\n?/g, '\n'), ['\n', '\t']), MAX_DESCRIPTION)
}

/** A nested jar path the loader can look up (ZipFile.getEntry), safe to name inside the jar. */
function nestedJarPath(file: string, field: string): string {
  if (
    file.length > MAX_JAR_PATH ||
    file.includes('\\') ||
    [...file].some(isControl) ||
    !file.split('/').every((segment) => segment.length > 0 && segment !== '.' && segment !== '..')
  ) {
    invalid(field, 'is not a safe path inside the jar')
  }
  return file
}

interface Collected {
  id: string | null
  version: string | null
  name: string | null
  description: string | null
  environment: FabricEnvironment
  provides: string[]
  jars: string[]
  entrypoints: Set<string>
  mixins: number
  dependencies: Record<ModDependencyKind, Map<string, string[]>>
}

function readDependencies(node: JsonNode, kind: ModDependencyKind, into: Map<string, string[]>): void {
  if (node.type !== 'object') invalid(kind, 'must be an object')
  for (const { key, value } of node.entries) {
    const field = `${kind}.${key}`
    const predicates: string[] = []
    if (value.type === 'string') predicates.push(value.value)
    else if (value.type === 'array') {
      for (const item of value.items) {
        if (item.type !== 'string') invalid(field, 'must hold only strings')
        predicates.push(item.value)
      }
    } else {
      invalid(field, 'must be a string or an array of strings')
    }
    // new ModDependencyImpl parses every predicate: one the loader refuses refuses the file.
    for (const predicate of predicates) {
      if (predicate.length > MAX_PREDICATE)
        invalid(field, `has a version range longer than ${MAX_PREDICATE} characters`)
      try {
        parseVersionPredicate(predicate)
      } catch (error) {
        if (error instanceof FabricVersionError)
          invalid(field, `has a version range Fabric Loader refuses: ${error.message}`)
        throw error
      }
    }
    // `__proto__` can be no mod's id, and an object written by assignment would lose it.
    if (!ModIdRefSchema.safeParse(key).success || key === '__proto__')
      invalid(field, 'names a mod id Cubefolio cannot keep')
    if (into.has(key)) invalid(field, 'is listed twice (Fabric Loader would require both)')
    // An empty array matches no version (ModDependencyImpl.matches): `breaks` and `conflicts` then
    // never apply, so the entry is dropped; `depends`, `recommends` and `suggests` could never be met,
    // which the record cannot say (it keeps one predicate at least): refused.
    if (predicates.length === 0) {
      if (kind === 'breaks' || kind === 'conflicts') continue
      invalid(field, 'is an empty list: no version can ever satisfy it')
    }
    if (predicates.length > MAX_DEPENDENCY_PREDICATES)
      invalid(field, `has more than ${MAX_DEPENDENCY_PREDICATES} version ranges`)
    into.set(key, predicates)
    if (into.size > MAX_DEPENDENCIES) invalid(kind, `names more than ${MAX_DEPENDENCIES} mods`)
  }
}

function readEntrypoints(node: JsonNode, into: Set<string>): void {
  if (node.type !== 'object') invalid('entrypoints', 'must be an object')
  for (const { key, value } of node.entries) {
    const field = `entrypoints.${key}`
    if (value.type !== 'array') invalid(field, 'must be an array')
    for (const [index, item] of value.items.entries()) {
      if (item.type === 'string') continue
      if (item.type !== 'object') invalid(`${field}[${index}]`, 'must be a string or an object with "value"')
      let hasValue = false
      for (const entry of item.entries) {
        if (entry.key === 'adapter') stringOrNumber(entry.value, `${field}[${index}].adapter`)
        else if (entry.key === 'value') {
          stringOrNumber(entry.value, `${field}[${index}].value`)
          hasValue = true
        }
      }
      if (!hasValue) invalid(`${field}[${index}].value`, 'is missing')
    }
    // Only listed (the record shows the kinds): a key the record cannot hold is not kept.
    if (/^[A-Za-z0-9_:.-]{1,64}$/.test(key)) into.add(key)
  }
}

function readJars(node: JsonNode, into: string[]): void {
  if (node.type !== 'array') invalid('jars', 'must be an array')
  for (const [index, item] of node.items.entries()) {
    const field = `jars[${index}]`
    if (item.type !== 'object') invalid(field, 'must be an object with "file"')
    let file: string | null = null
    for (const entry of item.entries) {
      if (entry.key !== 'file') continue
      if (entry.value.type !== 'string') invalid(`${field}.file`, 'must be a string')
      file = entry.value.value
    }
    if (file === null) invalid(`${field}.file`, 'is missing')
    // ModDiscoverer.isValidNestedJarEntry: an entry not ending in ".jar" is never loaded (ignored).
    if (!file.endsWith('.jar')) continue
    const path = nestedJarPath(file, `${field}.file`)
    if (!into.includes(path)) into.push(path)
  }
}

function readMixins(node: JsonNode): number {
  if (node.type !== 'array') invalid('mixins', 'must be an array')
  let count = 0
  for (const [index, item] of node.items.entries()) {
    if (item.type === 'string') count++
    else if (item.type === 'object') {
      let hasConfig = false
      for (const entry of item.entries) {
        if (entry.key === 'environment')
          environmentOf(stringOrNumber(entry.value, `mixins[${index}].environment`), `mixins[${index}].environment`)
        else if (entry.key === 'config') {
          if (entry.value.type !== 'string') invalid(`mixins[${index}].config`, 'must be a string')
          hasConfig = true
        }
      }
      if (!hasConfig) invalid(`mixins[${index}].config`, 'is missing')
      count++
    }
    // Any other type: a warning in the loader ("Invalid mixin entry type"), skipped.
  }
  return count
}

function readContact(node: JsonNode, field: string): void {
  if (node.type !== 'object') invalid(field, 'must be an object')
  for (const entry of node.entries) {
    if (entry.value.type !== 'string') invalid(`${field}.${entry.key}`, 'must be a string')
  }
}

function readPeople(node: JsonNode, field: string): void {
  if (node.type !== 'array') invalid(field, 'must be an array')
  for (const [index, item] of node.items.entries()) {
    if (item.type === 'string') continue
    if (item.type !== 'object') invalid(`${field}[${index}]`, 'must be a string or an object')
    let hasName = false
    for (const entry of item.entries) {
      if (entry.key === 'name') {
        if (entry.value.type !== 'string') invalid(`${field}[${index}].name`, 'must be a string')
        hasName = true
      } else if (entry.key === 'contact') readContact(entry.value, `${field}[${index}].contact`)
    }
    if (!hasName) invalid(`${field}[${index}].name`, 'is missing')
  }
}

function readLicense(node: JsonNode): void {
  if (node.type === 'string') return
  if (node.type !== 'array') invalid('license', 'must be a string or an array of strings')
  if (node.items.some((item) => item.type !== 'string')) invalid('license', 'must hold only strings')
}

/** Integer.parseInt of an icon size: an optional sign, then decimal digits, within an int. */
function iconSize(key: string): number | null {
  if (!/^[+-]?[0-9]+$/.test(key)) {
    if (/^[+-]?\p{Nd}+$/u.test(key)) invalid(`icon.${key}`, 'is written with digits Cubefolio does not read')
    return null
  }
  const value = Number(key)
  return Number.isSafeInteger(value) && value >= -2147483648 && value <= 2147483647 ? value : null
}

function readIcon(node: JsonNode): void {
  if (node.type === 'string') return
  if (node.type !== 'object') invalid('icon', 'must be a string or an object')
  if (node.entries.length === 0) invalid('icon', 'must not be an empty object')
  for (const entry of node.entries) {
    const size = iconSize(entry.key)
    if (size === null) invalid(`icon.${entry.key}`, 'is not an icon size')
    if (size < 1) invalid(`icon.${entry.key}`, 'must be a positive size')
    if (entry.value.type !== 'string') invalid(`icon.${entry.key}`, 'must be a string')
  }
}

function readStringMap(node: JsonNode, field: string): void {
  if (node.type !== 'object') invalid(field, 'must be an object')
  for (const entry of node.entries) {
    if (entry.value.type !== 'string') invalid(`${field}.${entry.key}`, 'must be a string')
  }
}

/** CustomValueImpl.readCustomValue: any JSON, numbers read by nextDouble (finite in strict mode). */
function readCustom(node: JsonNode, field: string): void {
  if (node.type === 'number' && !Number.isFinite(Number(node.raw))) invalid(field, 'holds a number out of range')
  if (node.type === 'array') node.items.forEach((item) => readCustom(item, field))
  if (node.type === 'object') node.entries.forEach((entry) => readCustom(entry.value, `${field}.${entry.key}`))
}

function readV1(entries: readonly JsonEntry[]): Collected {
  const collected: Collected = {
    id: null,
    version: null,
    name: null,
    description: null,
    environment: '*',
    provides: [],
    jars: [],
    entrypoints: new Set(),
    mixins: 0,
    dependencies: {
      depends: new Map(),
      recommends: new Map(),
      suggests: new Map(),
      breaks: new Map(),
      conflicts: new Map(),
    },
  }
  for (const { key, value } of entries) {
    switch (key) {
      case 'schemaVersion':
        if (value.type !== 'number' || exactInt(value) !== 1)
          invalid('schemaVersion', 'is given twice with another value than 1')
        break
      case 'id':
        if (value.type !== 'string') invalid('id', 'must be a string')
        collected.id = value.value
        break
      case 'version':
        if (value.type !== 'string') invalid('version', 'must be a string')
        try {
          parseFabricVersion(value.value)
        } catch (error) {
          if (error instanceof FabricVersionError) invalid('version', `cannot be read: ${error.message}`)
          throw error
        }
        if (value.value.length > MAX_VERSION) invalid('version', `is longer than ${MAX_VERSION} characters`)
        collected.version = value.value
        break
      case 'provides':
        if (value.type !== 'array') invalid('provides', 'must be an array')
        for (const item of value.items) {
          if (item.type !== 'string') invalid('provides', 'must hold only strings')
          collected.provides.push(item.value)
        }
        break
      case 'environment':
        if (value.type !== 'string') invalid('environment', 'must be a string')
        collected.environment = environmentOf(value.value, 'environment')
        break
      case 'entrypoints':
        readEntrypoints(value, collected.entrypoints)
        break
      case 'jars':
        readJars(value, collected.jars)
        break
      case 'mixins':
        collected.mixins += readMixins(value)
        break
      case 'accessWidener':
        if (value.type !== 'string') invalid('accessWidener', 'must be a string')
        break
      case 'depends':
      case 'recommends':
      case 'suggests':
      case 'conflicts':
      case 'breaks':
        readDependencies(value, key, collected.dependencies[key])
        break
      case 'name':
        if (value.type !== 'string') invalid('name', 'must be a string')
        collected.name = value.value
        break
      case 'description':
        if (value.type !== 'string') invalid('description', 'must be a string')
        collected.description = value.value
        break
      case 'authors':
      case 'contributors':
        readPeople(value, key)
        break
      case 'contact':
        readContact(value, 'contact')
        break
      case 'license':
        readLicense(value)
        break
      case 'icon':
        readIcon(value)
        break
      case 'languageAdapters':
        readStringMap(value, 'languageAdapters')
        break
      case 'custom':
        if (value.type !== 'object') invalid('custom', 'must be an object')
        readCustom(value, 'custom')
        break
      default:
        // `requires` (skipped by the loader), `$schema` and unknown keys: not read.
        break
    }
  }
  return collected
}

/**
 * ModMetadataParser.readModMetadata: the first schemaVersion. The loader reads up to it with rewinding
 * on (whether it is the first key or found by the scan), and that buffer cannot grow: the number must
 * end, with the character after it that the reader looks at (`end`), within the first 8,192 characters.
 */
function schemaVersionOf(entries: readonly JsonEntry[]): number {
  const entry = entries.find(({ key }) => key === 'schemaVersion')
  if (entry === undefined) return 0
  if (entry.value.type !== 'number') invalid('schemaVersion', 'must be a number')
  if (entry.end >= REWIND_BUFFER_CHARS) {
    invalid(
      'schemaVersion',
      `ends past the first ${REWIND_BUFFER_CHARS} characters: Fabric Loader cannot read it there`,
    )
  }
  const version = exactInt(entry.value)
  if (version === null) invalid('schemaVersion', 'must be a whole number')
  return version
}

/**
 * Reads fabric.mod.json as Fabric Loader 0.20.1 does (schemaVersion 1 only, see above) into the
 * contract's FabricModMetadata. FabricModJsonError when the loader would refuse it, or when the record
 * cannot hold it exactly (`field` names what).
 */
export function parseFabricModJson(bytes: Uint8Array): FabricModMetadata {
  if (bytes.byteLength > MAX_FABRIC_MOD_JSON_BYTES) {
    throw new FabricModJsonError('too-large', null, `fabric.mod.json is larger than ${MAX_FABRIC_MOD_JSON_BYTES} bytes`)
  }
  // InputStreamReader(UTF-8): malformed bytes become U+FFFD; the byte order mark stays a character.
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)
  const entries = new JsonReader(text).root()
  const schemaVersion = schemaVersionOf(entries)
  if (schemaVersion !== 1) {
    throw new FabricModJsonError(
      'schema-version',
      'schemaVersion',
      schemaVersion === 0
        ? 'fabric.mod.json has schemaVersion 0 (the format of Fabric Loader before 0.4): not read'
        : `fabric.mod.json has schemaVersion ${schemaVersion}: Fabric Loader 0.20.1 reads 1`,
    )
  }
  const collected = readV1(entries)
  if (collected.id === null) invalid('id', 'is missing')
  if (collected.version === null) invalid('version', 'is missing')
  if (!MOD_ID_PATTERN.test(collected.id))
    invalid('id', `is not a Fabric mod id ([a-z][a-z0-9_-]{1,63}): ${collected.id}`)
  for (const provided of collected.provides) {
    if (!MOD_ID_PATTERN.test(provided)) invalid('provides', `holds an id Fabric Loader refuses: ${provided}`)
  }
  if (collected.provides.length > MAX_PROVIDES) invalid('provides', `names more than ${MAX_PROVIDES} ids`)
  if (collected.jars.length > MAX_JARS) invalid('jars', `lists more than ${MAX_JARS} jars`)
  if (collected.entrypoints.size > MAX_ENTRYPOINT_KINDS)
    invalid('entrypoints', `has more than ${MAX_ENTRYPOINT_KINDS} kinds`)
  const map = (kind: ModDependencyKind): Record<string, string[]> => Object.fromEntries(collected.dependencies[kind])
  const metadata: FabricModMetadata = {
    id: collected.id,
    version: collected.version,
    name: displayName(collected.name),
    description: plainDescription(collected.description),
    environment: collected.environment,
    depends: map('depends'),
    recommends: map('recommends'),
    suggests: map('suggests'),
    breaks: map('breaks'),
    conflicts: map('conflicts'),
    provides: collected.provides,
    jars: collected.jars,
    entrypoints: [...collected.entrypoints].sort(),
    mixins: collected.mixins,
  }
  const checked = FabricModMetadataSchema.safeParse(metadata)
  if (!checked.success) {
    const issue = checked.error.issues[0]
    invalid(issue?.path.join('.') || 'fabric.mod.json', `cannot be kept: ${issue?.message ?? 'invalid'}`)
  }
  return checked.data
}
