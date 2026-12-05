// META-INF/neoforge.mods.toml, read as FancyModLoader reads it (wave U6C, D-230): a jar is imported with
// what FML will see at launch, and refused when FML would refuse the file ("File … is not a valid mod
// file", ModDiscoverer: any exception while ModFileParser.modsTomlParser builds the ModFileInfo).
// Two layers, both ports:
// - TOML: night-config's TomlParser (3.6.4 to 3.9.0 across NeoForge 20.6 to 26.3). A safe reader of TOML
//   1.0 written here (no TOML library): UTF-8 only, at most 1 MiB, every value bounded; it refuses what
//   TOML 1.0 refuses, which night-config refuses too, and a few rare forms night-config accepts (said in
//   the M1 note, Limits).
// - FML: ModFileInfo.<init>, ModInfo.<init>, ModInfo.ModVersion.<init>, NightConfigWrapper
//   (getConfigElement: a table is a map, an array of tables where one value is expected is refused;
//   getConfigList: a value that is not an array is refused), StringSubstitutor (commons-lang3
//   StrSubstitutor with FML's lookup), StringUtils.toURL.
// Where the FML versions differ, the file must be valid for all of them, because a jar is imported
// before any Minecraft version is chosen: `modLoader` and `loaderVersion` are required (FML 3 to 6),
// `modId` has no dot (FML 3 and 4), every range must be read by maven-artifact 3.8.5 and 3.9.x
// (mavenVersions.ts), and `${global.…}` (replaced by FML 3 to 9 only) is refused.
import {
  MAX_NEOFORGE_DEPENDENCIES,
  MAX_NEOFORGE_MODS_PER_JAR,
  type NeoForgeDependency,
  type NeoForgeDependencyType,
  type NeoForgeModEntry,
  type NeoForgeModMetadata,
  NEOFORGE_ORDERINGS,
  NEOFORGE_SIDES,
} from '@mas/contracts'
import { stripInvisible } from './displayText.ts'
import { parseVersionRange, VersionRangeError } from './mavenVersions.ts'

/** The largest neoforge.mods.toml read (real ones are a few KiB). */
export const MAX_NEOFORGE_MODS_TOML_BYTES = 1024 * 1024

export const NEOFORGE_MODS_TOML_ERROR_CODES = ['too-large', 'not-utf8', 'syntax', 'invalid-field', 'no-mods'] as const
export type NeoForgeModsTomlErrorCode = (typeof NEOFORGE_MODS_TOML_ERROR_CODES)[number]

/** A neoforge.mods.toml FancyModLoader refuses (or Cubefolio cannot keep): the field, or the TOML line. */
export class NeoForgeModsTomlError extends Error {
  readonly code: NeoForgeModsTomlErrorCode
  readonly field: string | null
  readonly line: number | null

  constructor(code: NeoForgeModsTomlErrorCode, message: string, where: { field?: string; line?: number } = {}) {
    super(message)
    this.name = 'NeoForgeModsTomlError'
    this.code = code
    this.field = where.field ?? null
    this.line = where.line ?? null
  }
}

// ---------------------------------------------------------------------------------------------
// TOML values

type TomlValue =
  | { readonly t: 'string'; readonly v: string }
  | { readonly t: 'integer'; readonly v: bigint }
  | { readonly t: 'float'; readonly raw: string }
  | { readonly t: 'boolean'; readonly v: boolean }
  | { readonly t: 'datetime'; readonly raw: string }
  | { readonly t: 'array'; readonly items: TomlValue[]; readonly tables: boolean }
  | TomlTable

/**
 * A table and how it came to be: `implicit` (a parent of a header, still open to its own header),
 * `header` (`[a]`), `dotted` (`a.b = 1`), `inline` (`{ … }`, closed), `element` (one `[[a]]`).
 */
interface TomlTable {
  readonly t: 'table'
  readonly map: Map<string, TomlValue>
  origin: 'root' | 'implicit' | 'header' | 'dotted' | 'inline' | 'element'
}

const MAX_DEPTH = 32
const MAX_ARRAY = 4096
const MAX_KEYS = 4096
const MAX_STRING = 64 * 1024

const newTable = (origin: TomlTable['origin']): TomlTable => ({ t: 'table', map: new Map(), origin })

const BARE_KEY = /[A-Za-z0-9_-]/
const HEX = /^[0-9A-Fa-f]+$/

class TomlReader {
  private pos = 0
  private line = 1
  readonly root = newTable('root')
  private current: TomlTable = this.root
  private keys = 0
  private readonly text: string

  constructor(text: string) {
    this.text = text
  }

  private fail(why: string): never {
    throw new NeoForgeModsTomlError('syntax', `neoforge.mods.toml line ${this.line}: ${why}`, { line: this.line })
  }

  private peek(offset = 0): string {
    return this.text[this.pos + offset] ?? ''
  }

  private skipSpaces(): void {
    while (this.peek() === ' ' || this.peek() === '\t') this.pos++
  }

  /** A comment runs to the end of the line; control characters other than tab are refused (TOML 1.0). */
  private skipComment(): void {
    if (this.peek() !== '#') return
    while (this.pos < this.text.length && this.peek() !== '\n') {
      if (this.peek() === '\r' && this.peek(1) === '\n') break
      const code = this.text.charCodeAt(this.pos)
      if ((code < 0x20 && code !== 0x09) || code === 0x7f) this.fail('control character in a comment')
      this.pos++
    }
  }

  /** The end of a line: `\n` or `\r\n` (a lone `\r` is refused). */
  private newline(): boolean {
    if (this.peek() === '\n') {
      this.pos++
      this.line++
      return true
    }
    if (this.peek() === '\r' && this.peek(1) === '\n') {
      this.pos += 2
      this.line++
      return true
    }
    return false
  }

  private endOfLine(): void {
    this.skipSpaces()
    this.skipComment()
    if (this.pos >= this.text.length) return
    if (!this.newline()) this.fail('expected the end of the line')
  }

  read(): TomlTable {
    while (this.pos < this.text.length) {
      this.skipSpaces()
      this.skipComment()
      if (this.newline()) continue
      if (this.pos >= this.text.length) break
      if (this.peek() === '[') this.header()
      else {
        this.keyValue(this.current)
        this.endOfLine()
      }
    }
    return this.root
  }

  // --- keys

  private simpleKey(): string {
    const c = this.peek()
    if (c === '"') {
      if (this.text.startsWith('"""', this.pos)) this.fail('a key cannot be a multi-line string')
      return this.basicString()
    }
    if (c === "'") {
      if (this.text.startsWith("'''", this.pos)) this.fail('a key cannot be a multi-line string')
      return this.literalString()
    }
    const start = this.pos
    while (BARE_KEY.test(this.peek())) this.pos++
    if (this.pos === start) this.fail('expected a key')
    return this.text.slice(start, this.pos)
  }

  private key(): string[] {
    const parts = [this.simpleKey()]
    for (;;) {
      this.skipSpaces()
      if (this.peek() !== '.') return parts
      this.pos++
      this.skipSpaces()
      parts.push(this.simpleKey())
      if (parts.length > MAX_DEPTH) this.fail('a key with too many parts')
    }
  }

  // --- tables

  /** The table a header's leading parts name: implicit tables are created, `[[a]]` enters its last element. */
  private descend(table: TomlTable, part: string): TomlTable {
    const existing = table.map.get(part)
    if (existing === undefined) {
      const created = newTable('implicit')
      this.put(table, part, created)
      return created
    }
    if (existing.t === 'table') {
      if (existing.origin === 'inline') this.fail(`the inline table ${part} cannot be extended`)
      return existing
    }
    if (existing.t === 'array' && existing.tables) return existing.items[existing.items.length - 1] as TomlTable
    return this.fail(`${part} is not a table`)
  }

  private header(): void {
    const array = this.text.startsWith('[[', this.pos)
    this.pos += array ? 2 : 1
    this.skipSpaces()
    const parts = this.key()
    this.skipSpaces()
    if (array ? !this.text.startsWith(']]', this.pos) : this.peek() !== ']') this.fail('a table header is not closed')
    this.pos += array ? 2 : 1
    let table = this.root
    for (const part of parts.slice(0, -1)) table = this.descend(table, part)
    const last = parts[parts.length - 1] as string
    const existing = table.map.get(last)
    if (array) {
      const element = newTable('element')
      if (existing === undefined) this.put(table, last, { t: 'array', items: [element], tables: true })
      else if (existing.t === 'array' && existing.tables) {
        if (existing.items.length >= MAX_ARRAY) this.fail('too many tables in an array')
        existing.items.push(element)
      } else this.fail(`[[${parts.join('.')}]] is already defined as another value`)
      this.current = element
    } else {
      if (existing === undefined) {
        const created = newTable('header')
        this.put(table, last, created)
        this.current = created
      } else if (existing.t === 'table' && existing.origin === 'implicit') {
        existing.origin = 'header'
        this.current = existing
      } else this.fail(`[${parts.join('.')}] is defined twice`)
    }
    this.endOfLine()
  }

  private put(table: TomlTable, key: string, value: TomlValue): void {
    if (table.map.has(key)) this.fail(`the key ${key} is defined twice`)
    if (++this.keys > MAX_KEYS) this.fail('too many keys')
    table.map.set(key, value)
  }

  /** `a.b.c = value` in `table`: dotted parts create tables (never enter a header's or an inline one). */
  private keyValue(table: TomlTable, depth = 0): void {
    const parts = this.key()
    this.skipSpaces()
    if (this.peek() !== '=') this.fail('expected = after a key')
    this.pos++
    this.skipSpaces()
    let target = table
    for (const part of parts.slice(0, -1)) {
      const existing = target.map.get(part)
      if (existing === undefined) {
        const created = newTable('dotted')
        this.put(target, part, created)
        target = created
      } else if (existing.t === 'table' && existing.origin === 'dotted') target = existing
      else this.fail(`${part} cannot be extended by a dotted key`)
    }
    this.put(target, parts[parts.length - 1] as string, this.value(depth))
  }

  // --- values

  private value(depth: number): TomlValue {
    if (depth > MAX_DEPTH) this.fail('values nested too deeply')
    const c = this.peek()
    if (c === '"') {
      if (this.text.startsWith('"""', this.pos)) return { t: 'string', v: this.multilineBasic() }
      return { t: 'string', v: this.basicString() }
    }
    if (c === "'") {
      if (this.text.startsWith("'''", this.pos)) return { t: 'string', v: this.multilineLiteral() }
      return { t: 'string', v: this.literalString() }
    }
    if (c === '[') return this.array(depth)
    if (c === '{') return this.inlineTable(depth)
    if (this.text.startsWith('true', this.pos) && !BARE_KEY.test(this.peek(4))) {
      this.pos += 4
      return { t: 'boolean', v: true }
    }
    if (this.text.startsWith('false', this.pos) && !BARE_KEY.test(this.peek(5))) {
      this.pos += 5
      return { t: 'boolean', v: false }
    }
    return this.numberOrDate()
  }

  private stringChar(code: number, multiline: boolean): void {
    if ((code < 0x20 && code !== 0x09 && !(multiline && (code === 0x0a || code === 0x0d))) || code === 0x7f)
      this.fail('control character in a string')
  }

  private escape(): string {
    const c = this.peek()
    this.pos++
    switch (c) {
      case 'b':
        return '\b'
      case 't':
        return '\t'
      case 'n':
        return '\n'
      case 'f':
        return '\f'
      case 'r':
        return '\r'
      case '"':
        return '"'
      case '\\':
        return '\\'
      case 'u':
      case 'U': {
        const length = c === 'u' ? 4 : 8
        const hex = this.text.slice(this.pos, this.pos + length)
        if (hex.length !== length || !HEX.test(hex)) this.fail('invalid unicode escape')
        this.pos += length
        const code = Number.parseInt(hex, 16)
        if (code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) this.fail('invalid unicode escape')
        return String.fromCodePoint(code)
      }
      default:
        return this.fail(`invalid escape \\${c}`)
    }
  }

  private basicString(): string {
    this.pos++
    let out = ''
    for (;;) {
      if (this.pos >= this.text.length) this.fail('a string is not closed')
      const c = this.peek()
      if (c === '"') {
        this.pos++
        return out
      }
      if (c === '\\') {
        this.pos++
        out += this.escape()
      } else {
        // night-config 3.6.4 (FML 3, NeoForge 20.6) refuses a raw tab in a one-line basic string ("Character
        // U+0009 must be escaped"); later versions accept it. Refused so the file is valid for every FML (D-231).
        if (c === '\u0009') this.fail('a tab in a one-line string must be escaped')
        this.stringChar(this.text.charCodeAt(this.pos), false)
        out += c
        this.pos++
      }
      if (out.length > MAX_STRING) this.fail('a string is too long')
    }
  }

  private literalString(): string {
    this.pos++
    const start = this.pos
    for (;;) {
      if (this.pos >= this.text.length) this.fail('a string is not closed')
      if (this.peek() === "'") break
      this.stringChar(this.text.charCodeAt(this.pos), false)
      this.pos++
    }
    const out = this.text.slice(start, this.pos)
    this.pos++
    if (out.length > MAX_STRING) this.fail('a string is too long')
    return out
  }

  /** After `"""` or `'''`: a newline right after the delimiter is dropped. */
  private dropFirstNewline(): void {
    if (this.peek() === '\n') {
      this.pos++
      this.line++
    } else if (this.peek() === '\r' && this.peek(1) === '\n') {
      this.pos += 2
      this.line++
    }
  }

  private multilineBasic(): string {
    this.pos += 3
    this.dropFirstNewline()
    let out = ''
    for (;;) {
      if (this.pos >= this.text.length) this.fail('a string is not closed')
      if (this.text.startsWith('"""', this.pos)) {
        // TOML 1.0 lets up to two quotes end the content (`""""`), but night-config 3.6.4 (FML 3) refuses
        // it: refused here too, so the file is valid for every FML (D-231).
        if (this.peek(3) === '"') this.fail('quotes right before the closing """ must be escaped')
        this.pos += 3
        return out
      }
      const c = this.peek()
      if (c === '\\') {
        // A line-ending backslash trims the newline and the whitespace that follows.
        let ahead = this.pos + 1
        while (this.text[ahead] === ' ' || this.text[ahead] === '\t') ahead++
        if (this.text[ahead] === '\n' || (this.text[ahead] === '\r' && this.text[ahead + 1] === '\n')) {
          this.pos = ahead
          for (;;) {
            if (this.newline()) continue
            if (this.peek() === ' ' || this.peek() === '\t') this.pos++
            else break
          }
          continue
        }
        this.pos++
        out += this.escape()
      } else if (c === '\n' || c === '\r') {
        if (!this.newline()) this.fail('a lone carriage return')
        out += '\n'
      } else {
        this.stringChar(this.text.charCodeAt(this.pos), true)
        out += c
        this.pos++
      }
      if (out.length > MAX_STRING) this.fail('a string is too long')
    }
  }

  private multilineLiteral(): string {
    this.pos += 3
    this.dropFirstNewline()
    let out = ''
    for (;;) {
      if (this.pos >= this.text.length) this.fail('a string is not closed')
      if (this.text.startsWith("'''", this.pos)) {
        // As for """: night-config 3.6.4 (FML 3) refuses quotes right before the closing ''' (D-231).
        if (this.peek(3) === "'") this.fail("quotes right before the closing ''' are refused by FML 3")
        this.pos += 3
        return out
      }
      const c = this.peek()
      if (c === '\n' || c === '\r') {
        if (!this.newline()) this.fail('a lone carriage return')
        out += '\n'
      } else {
        this.stringChar(this.text.charCodeAt(this.pos), true)
        out += c
        this.pos++
      }
      if (out.length > MAX_STRING) this.fail('a string is too long')
    }
  }

  /** Whitespace, newlines and comments inside an array. */
  private skipBlank(): void {
    for (;;) {
      this.skipSpaces()
      this.skipComment()
      if (!this.newline()) return
    }
  }

  private array(depth: number): TomlValue {
    this.pos++
    const items: TomlValue[] = []
    for (;;) {
      this.skipBlank()
      if (this.peek() === ']') break
      items.push(this.value(depth + 1))
      if (items.length > MAX_ARRAY) this.fail('an array is too long')
      this.skipBlank()
      if (this.peek() === ',') {
        this.pos++
        continue
      }
      if (this.peek() !== ']') this.fail('expected , or ] in an array')
      break
    }
    this.pos++
    return { t: 'array', items, tables: false }
  }

  /** `{ a = 1, b.c = 2 }` on one line, no trailing comma (TOML 1.0). */
  private inlineTable(depth: number): TomlValue {
    this.pos++
    const table = newTable('dotted')
    this.skipSpaces()
    if (this.peek() === '}') {
      this.pos++
      table.origin = 'inline'
      return table
    }
    for (;;) {
      this.skipSpaces()
      this.keyValue(table, depth + 1)
      this.skipSpaces()
      if (this.peek() === ',') {
        this.pos++
        continue
      }
      if (this.peek() !== '}') this.fail('expected , or } in an inline table')
      this.pos++
      break
    }
    // Everything an inline table holds is closed to later definitions.
    const close = (value: TomlValue) => {
      if (value.t === 'table') {
        value.origin = 'inline'
        value.map.forEach(close)
      }
    }
    close(table)
    return table
  }

  private numberOrDate(): TomlValue {
    const start = this.pos
    // A date or a time: digits, then `-` or `:` at the 5th or 3rd character.
    const rest = this.text.slice(start, start + 64)
    const date =
      /^\d{4}-\d{2}-\d{2}(?:[Tt ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[Zz]|[+-]\d{2}:\d{2})?)?/.exec(rest) ??
      /^\d{2}:\d{2}:\d{2}(?:\.\d+)?/.exec(rest)
    if (date !== null) {
      const raw = date[0]
      if (!validDateTime(raw)) this.fail('invalid date or time')
      this.pos += raw.length
      return { t: 'datetime', raw }
    }
    while (this.pos < this.text.length && /[0-9A-Za-z_.+-]/.test(this.peek())) this.pos++
    const raw = this.text.slice(start, this.pos)
    if (raw.length === 0) this.fail('expected a value')
    if (/^[+-]?(?:inf|nan)$/.test(raw)) return { t: 'float', raw }
    const long = (value: bigint): TomlValue =>
      value < -(2n ** 63n) || value >= 2n ** 63n
        ? this.fail(`a number out of range ${raw}`)
        : { t: 'integer', v: value }
    const integer = /^([+-]?)(0|[1-9](?:_?[0-9])*)$/.exec(raw)
    if (integer !== null) return long(BigInt((integer[1] ?? '') + (integer[2] ?? '').replaceAll('_', '')))
    const based = /^0([xob])([0-9A-Fa-f](?:_?[0-9A-Fa-f])*)$/.exec(raw)
    if (based !== null) {
      const digits = (based[2] ?? '').replaceAll('_', '')
      const allowed = based[1] === 'x' ? /^[0-9A-Fa-f]+$/ : based[1] === 'o' ? /^[0-7]+$/ : /^[01]+$/
      if (!allowed.test(digits)) this.fail(`invalid number ${raw}`)
      return long(BigInt(`0${based[1]}${digits}`))
    }
    if (
      /^[+-]?(?:0|[1-9](?:_?[0-9])*)(?:\.[0-9](?:_?[0-9])*)?(?:[eE][+-]?[0-9](?:_?[0-9])*)?$/.test(raw) &&
      /[.eE]/.test(raw)
    )
      return { t: 'float', raw }
    return this.fail(`invalid value ${raw.slice(0, 40)}`)
  }
}

function validDateTime(raw: string): boolean {
  const date = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw)
  if (date !== null) {
    const year = Number(date[1])
    const month = Number(date[2])
    const day = Number(date[3])
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]
    if (days === undefined || day < 1 || day > days) return false
  }
  const time = /(\d{2}):(\d{2}):(\d{2})/.exec(date === null ? raw : raw.slice(10))
  if (time !== null && (Number(time[1]) > 23 || Number(time[2]) > 59 || Number(time[3]) > 60)) return false
  const offset = /[+-](\d{2}):(\d{2})$/.exec(raw.slice(10))
  return !(date !== null && offset !== null && (Number(offset[1]) > 23 || Number(offset[2]) > 59))
}

// ---------------------------------------------------------------------------------------------
// FancyModLoader's reading

function invalid(field: string, why: string): never {
  throw new NeoForgeModsTomlError('invalid-field', `neoforge.mods.toml: ${field} ${why}`, { field })
}

/** NightConfigWrapper.getConfigElement: a table is its map; an array of tables is refused. */
function element(table: TomlTable, key: string, field: string): TomlValue | undefined {
  const value = table.map.get(key)
  if (value?.t === 'array' && value.items[0]?.t === 'table')
    invalid(field, 'is an array of tables where one value is expected (remove one of the [[ ]])')
  return value
}

/**
 * The value at a two-part path (`dependencies`, `<modId>`), as night-config's getOptional(List) finds
 * it: undefined when the first part is not a table.
 */
function atPath(root: TomlTable, first: string, second: string): TomlValue | undefined {
  const parent = root.map.get(first)
  return parent?.t === 'table' ? parent.map.get(second) : undefined
}

/** getConfigElement at a two-part path: a table is its map, an array of tables is refused. */
function elementAt(root: TomlTable, first: string, second: string): TomlValue | undefined {
  const value = atPath(root, first, second)
  if (value?.t === 'array' && value.items[0]?.t === 'table')
    invalid(`${first}.${second}`, 'is an array of tables where one value is expected (remove one of the [[ ]])')
  return value
}

/** NightConfigWrapper.getConfigList: absent is empty, a value that is not an array is refused, each item a table. */
function list(value: TomlValue | undefined, field: string): TomlTable[] {
  if (value === undefined) return []
  if (value.t !== 'array') return invalid(field, 'must be an array of tables')
  return value.items.map((item) => (item.t === 'table' ? item : invalid(field, 'must be an array of tables')))
}

/** A field FML reads as a String (a value of another type is a ClassCastException). */
function stringOf(table: TomlTable, key: string, field: string): string | null {
  const value = element(table, key, field)
  if (value === undefined) return null
  return value.t === 'string' ? value.v : invalid(field, 'must be a string')
}

function booleanOf(table: TomlTable, key: string, field: string): void {
  const value = element(table, key, field)
  if (value !== undefined && value.t !== 'boolean') invalid(field, 'must be true or false')
}

/** Character.isWhitespace (String.isBlank): a space separator but the non-breaking ones, or a control. */
function isJavaWhitespace(code: number): boolean {
  if (code === 0x00a0 || code === 0x2007 || code === 0x202f) return false
  if ((code >= 0x09 && code <= 0x0d) || (code >= 0x1c && code <= 0x20)) return true
  return /[\p{Zs}\u2028\u2029]/u.test(String.fromCodePoint(code))
}
const isBlank = (text: string) => [...text].every((character) => isJavaWhitespace(character.codePointAt(0) ?? 0))

/**
 * StringUtils.toURL: blank, `myurl.me` and `example.invalid` are no URL; else `new URL(text)` must not
 * throw. Cubefolio accepts the http and https URLs Java reads without a doubt (other schemes: Limits).
 */
function checkUrl(table: TomlTable, key: string, field: string): void {
  const text = stringOf(table, key, field)
  if (text === null || text.trim() === '' || text.includes('myurl.me') || text.includes('example.invalid')) return
  if (!/^[Hh][Tt][Tt][Pp][Ss]?:\/\/[A-Za-z0-9._~-]*(?::[0-9]{1,5})?(?:[/?#][^\s\\^`{|}"<>]*)?$/.test(text))
    invalid(field, `is not a URL FancyModLoader reads: ${text.slice(0, 80)}`)
}

/** A range FML parses at once (MavenVersionAdapter.createFromVersionSpec): both maven-artifact dialects. */
function checkRange(spec: string, field: string): void {
  try {
    parseVersionRange(spec)
  } catch (error) {
    if (error instanceof VersionRangeError) invalid(field, `is not a version range: ${error.message}`)
    throw error
  }
}

/** ModInfo.VALID_MODID of FML 3 and 4 (FML 5 on also allows dots: Limits), VALID_NAMESPACE, VALID_VERSION. */
const VALID_MODID = /^[a-z][a-z0-9_]{1,63}$/
const VALID_NAMESPACE = /^[a-z][a-z0-9_.-]{1,63}$/
/** `^\d+.*` with Matcher.matches: ASCII digits, then no line terminator (Java's `.`). */
const VALID_VERSION = /^[0-9]+[^\n\r\u0085\u2028\u2029]*$/
const DEPENDENCY_MOD_ID = /^[A-Za-z0-9_.-]{1,64}$/
const MAX_VERSION = 256
const MAX_RANGE = 256
const MAX_NAME = 200
const MAX_TEXT = 1000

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

/** `displayName` as shown (as fabricModJson.ts keeps `name`): invisible characters removed, 200 characters. */
function displayName(raw: string | null): string | null {
  if (raw === null) return null
  const name = truncateText(stripInvisible(raw).trim(), MAX_NAME).trim()
  return name.length > 0 ? name : null
}

/** `description`, `license`, `reason` as plain text: line breaks and tabs kept, 1,000 characters. */
const plainText = (raw: string) => truncateText(stripInvisible(raw.replace(/\r\n?/g, '\n'), ['\n', '\t']), MAX_TEXT)

/**
 * The substitution FML applies to `version` (StringSubstitutor.replace: commons-lang3 StrSubstitutor,
 * `${…}`, escape `$`, default `:-`, values substituted again, a cycle refused), with FML's lookup:
 * `file.jarVersion` is the manifest's Implementation-Version (else `0.0NONE`), `file.<key>` the
 * file-level `properties` (an unknown one is the text `null`), a name without a dot is itself, any
 * other prefix gives the name back. `global.…` is refused: FML 3 to 9 replace it by the game's version,
 * FML 10 on do not, so no single value is right.
 */
function substitute(text: string, lookup: (key: string) => string): string {
  const resolve = (input: string, prior: string[]): string => {
    let buf = input
    let pos = 0
    while (pos < buf.length) {
      if (!buf.startsWith('${', pos)) {
        pos++
        continue
      }
      if (pos > 0 && buf[pos - 1] === '$') {
        // An escaped `$${`: the escape goes, the variable stays as text.
        buf = buf.slice(0, pos - 1) + buf.slice(pos)
        continue
      }
      const startPos = pos
      const end = buf.indexOf('}', pos + 2)
      if (end < 0) break
      const expression = buf.slice(startPos + 2, end)
      let name = expression
      let fallback: string | null = null
      for (let index = 0; index < expression.length; index++) {
        if (expression.startsWith('${', index)) break
        if (expression.startsWith(':-', index)) {
          name = expression.slice(0, index)
          fallback = expression.slice(index + 2)
          break
        }
      }
      const chain = prior.length === 0 ? [input] : prior
      if (chain.includes(name)) invalid('version', `has a cyclic substitution: ${[...chain.slice(1), name].join('->')}`)
      let value: string | null = lookup(name)
      if (value === null) value = fallback
      if (value === null) {
        pos = end + 1
        continue
      }
      const replaced = resolve(value, [...chain, name])
      buf = buf.slice(0, startPos) + replaced + buf.slice(end + 1)
      pos = startPos + replaced.length
      if (buf.length > MAX_STRING) invalid('version', 'is too long after substitution')
    }
    return buf
  }
  return resolve(text, [])
}

/** String.valueOf of a `properties` value, as FML's substitution map holds it. */
function propertyText(value: TomlValue, key: string): string {
  if (value.t === 'string') return value.v
  if (value.t === 'integer') return value.v.toString()
  if (value.t === 'boolean') return String(value.v)
  return invalid(`properties.${key}`, 'is used in a version but is not a string, an integer or a boolean')
}

function readDependency(table: TomlTable, owner: string, index: number): NeoForgeDependency {
  const field = (name: string) => `dependencies.${owner}[${index}].${name}`
  const modId = stringOf(table, 'modId', field('modId'))
  if (modId === null) return invalid(field('modId'), 'is missing (Missing required field modid in dependency)')
  if (!DEPENDENCY_MOD_ID.test(modId)) invalid(field('modId'), `is not a mod id Cubefolio keeps: ${modId.slice(0, 80)}`)
  const typeText = stringOf(table, 'type', field('type'))
  // DependencyType.valueOf(type.toUpperCase(Locale.ROOT)): any case. `mandatory` is not read by FML.
  const type = typeText === null ? 'REQUIRED' : typeText.toUpperCase()
  if (!['REQUIRED', 'OPTIONAL', 'INCOMPATIBLE', 'DISCOURAGED'].includes(type))
    invalid(field('type'), `is not required, optional, incompatible or discouraged: ${typeText}`)
  const reasonValue = element(table, 'reason', field('reason'))
  const versionRange = stringOf(table, 'versionRange', field('versionRange'))
  if (versionRange !== null) {
    if (versionRange.length > MAX_RANGE) invalid(field('versionRange'), `is longer than ${MAX_RANGE} characters`)
    checkRange(versionRange, field('versionRange'))
  }
  // Ordering.valueOf and DependencySide.valueOf: exact case.
  const ordering = stringOf(table, 'ordering', field('ordering')) ?? 'NONE'
  if (!(NEOFORGE_ORDERINGS as readonly string[]).includes(ordering))
    invalid(field('ordering'), `is not NONE, BEFORE or AFTER: ${ordering}`)
  const side = stringOf(table, 'side', field('side')) ?? 'BOTH'
  if (!(NEOFORGE_SIDES as readonly string[]).includes(side))
    invalid(field('side'), `is not BOTH, CLIENT or SERVER: ${side}`)
  checkUrl(table, 'referralUrl', field('referralUrl'))
  return {
    modId,
    type: type.toLowerCase() as NeoForgeDependencyType,
    // Absent: FML's UNBOUNDED, createFromVersionSpec(" "), which every version meets. Written "": no version.
    versionRange: versionRange ?? ' ',
    ordering: ordering as NeoForgeDependency['ordering'],
    side: side as NeoForgeDependency['side'],
    // `reason` is kept by FML without a type check; only a string is shown.
    reason: reasonValue?.t === 'string' ? plainText(reasonValue.v) : null,
  }
}

function readMod(table: TomlTable, index: number, root: TomlTable, lookup: (key: string) => string): NeoForgeModEntry {
  const field = (name: string) => `mods[${index}].${name}`
  const modId = stringOf(table, 'modId', field('modId'))
  if (modId === null) return invalid(field('modId'), 'is missing (Missing modId)')
  if (!VALID_MODID.test(modId))
    invalid(field('modId'), `is not a valid mod id (Invalid modId found): ${modId.slice(0, 80)}`)
  const namespace = stringOf(table, 'namespace', field('namespace'))
  if (namespace !== null && !VALID_NAMESPACE.test(namespace))
    invalid(field('namespace'), `is not a valid namespace: ${namespace.slice(0, 80)}`)
  const written = stringOf(table, 'version', field('version'))
  const version = written === null ? '1' : substitute(written, lookup)
  if (!VALID_VERSION.test(version))
    invalid(
      field('version'),
      `is not a version FML accepts (Illegal version number specified): ${version.slice(0, 80)}`,
    )
  if (version.length > MAX_VERSION) invalid(field('version'), `is longer than ${MAX_VERSION} characters`)
  const name = stringOf(table, 'displayName', field('displayName'))
  const description = stringOf(table, 'description', field('description'))
  // logoBlur of the mod, else of the file (read as a boolean either way).
  if (table.map.has('logoBlur')) booleanOf(table, 'logoBlur', field('logoBlur'))
  else booleanOf(root, 'logoBlur', 'logoBlur')
  // logoFile the same way, as a string (ModInfo.<init>: a number there is a ClassCastException, FML 3 to 12).
  if (table.map.has('logoFile')) stringOf(table, 'logoFile', field('logoFile'))
  else stringOf(root, 'logoFile', 'logoFile')
  checkUrl(table, 'updateJSONURL', field('updateJSONURL'))
  checkUrl(table, 'modUrl', field('modUrl'))
  // `[[dependencies.<modId>]]`, `[features.<modId>]` (string bounds), `[modproperties.<modId>]` (a table).
  const ownDependencies = list(atPath(root, 'dependencies', modId), `dependencies.${modId}`)
  if (ownDependencies.length > MAX_NEOFORGE_DEPENDENCIES)
    invalid(`dependencies.${modId}`, `has more than ${MAX_NEOFORGE_DEPENDENCIES} entries`)
  const features = elementAt(root, 'features', modId)
  if (features !== undefined) {
    if (features.t !== 'table') invalid(`features.${modId}`, 'must be a table')
    for (const [key, bound] of features.map)
      if (bound.t !== 'string') invalid(`features.${modId}.${key}`, 'must be a string (only strings are accepted)')
  }
  const modProperties = elementAt(root, 'modproperties', modId)
  if (modProperties !== undefined && modProperties.t !== 'table') invalid(`modproperties.${modId}`, 'must be a table')
  return {
    modId,
    version,
    name: displayName(name),
    description: description === null ? '' : plainText(description),
    dependencies: ownDependencies.map((entry, position) => readDependency(entry, modId, position)),
  }
}

function decode(bytes: Uint8Array): string {
  if (bytes.length > MAX_NEOFORGE_MODS_TOML_BYTES)
    throw new NeoForgeModsTomlError(
      'too-large',
      `neoforge.mods.toml is larger than ${MAX_NEOFORGE_MODS_TOML_BYTES} bytes`,
    )
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    throw new NeoForgeModsTomlError('not-utf8', 'neoforge.mods.toml is not UTF-8 text')
  }
}

/**
 * META-INF/neoforge.mods.toml as FancyModLoader reads it, `${file.jarVersion}` replaced by the jar
 * manifest's `Implementation-Version` (`0.0NONE` without one). Throws NeoForgeModsTomlError where FML
 * refuses the file, or where Cubefolio cannot keep what it says (bounds of NeoForgeModMetadataSchema).
 */
export function parseNeoForgeModsToml(
  bytes: Uint8Array,
  manifest: { readonly implementationVersion: string | null } = { implementationVersion: null },
): NeoForgeModMetadata {
  const root = new TomlReader(decode(bytes)).read()

  // ModFileInfo.<init>, in its order.
  const modLoader = stringOf(root, 'modLoader', 'modLoader')
  if (modLoader === null) invalid('modLoader', 'is missing (Missing ModLoader in file, FML 3 to 6)')
  if (modLoader.length === 0 || modLoader.length > 64) invalid('modLoader', 'must be 1 to 64 characters')
  const loaderVersion = stringOf(root, 'loaderVersion', 'loaderVersion')
  if (loaderVersion === null) invalid('loaderVersion', 'is missing (Missing ModLoader version in file, FML 3 to 6)')
  if (loaderVersion.length > MAX_RANGE) invalid('loaderVersion', `is longer than ${MAX_RANGE} characters`)
  checkRange(loaderVersion, 'loaderVersion')
  const license = stringOf(root, 'license', 'license') ?? ''
  if (isBlank(license)) invalid('license', 'is missing or blank (Missing license)')
  booleanOf(root, 'showAsResourcePack', 'showAsResourcePack')
  booleanOf(root, 'showAsDataPack', 'showAsDataPack')
  // getConfigList: an array (its items are only read when a service is looked up, FML 3 to 12 accept `["a", 5]`).
  const services = element(root, 'services', 'services')
  if (services !== undefined && services.t !== 'array') invalid('services', 'must be an array')
  const properties = element(root, 'properties', 'properties')
  if (properties !== undefined && properties.t !== 'table') invalid('properties', 'must be a table')
  checkUrl(root, 'issueTrackerURL', 'issueTrackerURL')
  const modTables = list(root.map.get('mods'), 'mods')
  if (modTables.length === 0)
    throw new NeoForgeModsTomlError('no-mods', 'neoforge.mods.toml: Missing mods list', { field: 'mods' })
  if (modTables.length > MAX_NEOFORGE_MODS_PER_JAR)
    invalid('mods', `has more than ${MAX_NEOFORGE_MODS_PER_JAR} entries`)

  // ModFile.getSubstitutionMap: jarVersion, then the file's properties (ImmutableMap: a duplicate key throws).
  const jarVersion = manifest.implementationVersion ?? '0.0NONE'
  const lookup = (key: string): string => {
    // String.split("\\."): no dot gives the key itself; else trailing empty parts are dropped.
    const parts = key.includes('.') ? key.split('.') : [key]
    if (key.includes('.')) while (parts.length > 0 && parts[parts.length - 1] === '') parts.pop()
    if (parts.length === 0) return invalid('version', `uses \${${key}}, which FML cannot read (no part)`)
    if (parts.length === 1) return key
    if (parts[0] === 'global')
      return invalid('version', `uses \${${key}}, which FML replaces by the game's version only up to FML 9`)
    if (parts[0] !== 'file') return key
    const table = properties?.t === 'table' ? properties.map : new Map<string, TomlValue>()
    // ImmutableMap.builder().put("jarVersion", …).putAll(properties).build() throws on a duplicate key.
    if (table.has('jarVersion')) invalid('properties.jarVersion', 'duplicates the jar version of the substitution map')
    if (parts[1] === 'jarVersion') return jarVersion
    const property = table.get(parts[1] as string)
    return property === undefined ? 'null' : propertyText(property, parts[1] as string)
  }
  const mods = modTables.map((table, index) => readMod(table, index, root, lookup))

  // ModFile.identifyMods reads these; a malformed entry is logged, not fatal: only counted here.
  const count = (key: string) => {
    const value = root.map.get(key)
    return value?.t === 'array' ? value.items.filter((item) => item.t === 'table').length : 0
  }
  return {
    modLoader,
    loaderVersion,
    license: plainText(license),
    mods,
    mixins: count('mixins'),
    accessTransformers: count('accessTransformers'),
  }
}

/**
 * The first `[[mods]]` `modId` of a META-INF/mods.toml (a Forge jar, D-229), read as TOML: null when the
 * file cannot be read or names no valid id. Only to say which mod Cubefolio refuses.
 */
export function forgeModsTomlModId(bytes: Uint8Array): string | null {
  let root: TomlTable
  try {
    root = new TomlReader(decode(bytes)).read()
  } catch (error) {
    if (error instanceof NeoForgeModsTomlError) return null
    throw error
  }
  const mods = root.map.get('mods')
  if (mods?.t !== 'array') return null
  const first = mods.items[0]
  if (first?.t !== 'table') return null
  const modId = first.map.get('modId')
  return modId?.t === 'string' && VALID_MODID.test(modId.v) ? modId.v : null
}
