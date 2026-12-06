// Release notes of the offered update (wave U2): the notes the update feed carries (the channel
// file's `releaseNotes`, Markdown from CHANGELOG.md, or the HTML of GitHub's release feed for older
// releases) parsed into the blocks of ReleaseNotesSchema (packages/contracts/src/ipc/updates.ts).
// The window draws them with React elements: it never receives markup or an address, a link is a
// number that `links` maps back here. A safe subset of Markdown only, no Markdown library, every
// scan linear in the size of the notes, every bound of RELEASE_NOTES_LIMITS kept (`truncated`).
import { compareReleaseVersions, RELEASE_VERSION_PATTERN } from '@mas/contracts'
import {
  RELEASE_NOTES_LIMITS,
  type ReleaseNoteBlock,
  type ReleaseNoteEntry,
  type ReleaseNoteInline,
  type ReleaseNotes,
} from '@mas/contracts/ipc'

/** What electron-updater hands over in UpdateInfo.releaseNotes. */
export type RawReleaseNotes =
  string | readonly { readonly version?: string; readonly note?: string | null }[] | null | undefined

export interface ParsedReleaseNotes {
  readonly notes: ReleaseNotes
  /** For each version of `notes.entries`, its https link addresses; a link's number is its index. */
  readonly links: ReadonlyMap<string, readonly string[]>
}

/** A link of the notes the window may show: https only, with a host and no credentials. */
export interface NoteLink {
  /** The address, as the URL parser writes it. */
  readonly url: string
  /** Its host in lower case (punycode for an international name). */
  readonly host: string
}

/** Characters of one version's notes read at most (the feed holds 96 KiB in all, FEED_NOTES_LIMITS). */
const MAX_NOTE_LENGTH = 200_000
/** Characters of a link address, and of a link title skipped over. */
const MAX_URL_LENGTH = 2048
const MAX_TITLE_LENGTH = 1024
/** Characters of a version (ReleaseNoteEntrySchema). */
const MAX_VERSION_LENGTH = 64
const ELLIPSIS = '…'

/**
 * The notes of every version newer than `installed` up to `offered`, newest first.
 * An array (the release chain writes `releaseNotes: [{ version, note }]` with Markdown) is filtered
 * by version; a string is the notes of `offered` alone (Markdown, or HTML from GitHub's release
 * feed for releases published before wave U2), and then `complete` is false.
 */
export function parseReleaseNotes(raw: RawReleaseNotes, installed: string, offered: string): ParsedReleaseNotes {
  const budget: Budget = { truncated: false }
  const { sources, complete } = selectNotes(raw, installed, offered, budget)
  const entries: ReleaseNoteEntry[] = []
  const links = new Map<string, readonly string[]>()
  for (const source of sources) {
    const entry = new EntryBuilder(budget)
    readNote(source.note, source.html, entry)
    entries.push({ version: source.version, blocks: entry.blocks })
    links.set(source.version, entry.links)
  }
  return { notes: { entries, complete, truncated: budget.truncated }, links }
}

/**
 * The link `address` if the window may show it as a link: an absolute `https:` URL with a host, no
 * user name or password, no space or control character, at most 2048 characters. Null otherwise
 * (http, mailto, javascript, data, relative, unparsable…): the notes then keep its text only.
 */
export function safeNoteLink(address: string): NoteLink | null {
  if (address.length === 0 || address.length > MAX_URL_LENGTH) return null
  if (/[\s\p{Cc}\p{Cf}]/u.test(address)) return null
  let url: URL
  try {
    url = new URL(address)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return null
  const host = url.hostname.toLowerCase()
  if (host === '' || host.length > 253 || url.href.length > MAX_URL_LENGTH) return null
  return { url: url.href, host }
}

// ---- Which versions

interface NoteSource {
  readonly version: string
  readonly note: string
  readonly html: boolean
}

function selectNotes(
  raw: RawReleaseNotes,
  installed: string,
  offered: string,
  budget: Budget,
): { sources: NoteSource[]; complete: boolean } {
  if (typeof raw === 'string') {
    if (offered.length === 0 || offered.length > MAX_VERSION_LENGTH) return { sources: [], complete: false }
    return { sources: [{ version: offered, note: raw, html: looksLikeHtml(raw) }], complete: false }
  }
  if (!Array.isArray(raw)) return { sources: [], complete: false }
  const installedIsRelease = RELEASE_VERSION_PATTERN.test(installed)
  const seen = new Set<string>()
  const kept: NoteSource[] = []
  let complete = false
  for (const item of raw as readonly unknown[]) {
    if (typeof item !== 'object' || item === null) continue
    const { version, note } = item as { version?: unknown; note?: unknown }
    if (typeof version !== 'string' || version.length > MAX_VERSION_LENGTH) continue
    if (!RELEASE_VERSION_PATTERN.test(version) || seen.has(version)) continue
    seen.add(version)
    const toOffered = compareReleaseVersions(version, offered)
    if (toOffered === null || toOffered > 0) continue
    if (installedIsRelease && (compareReleaseVersions(version, installed) ?? 0) <= 0) {
      // The notes reach back to the installed version.
      complete = true
      continue
    }
    kept.push({ version, note: typeof note === 'string' ? note : '', html: false })
  }
  kept.sort((a, b) => compareReleaseVersions(b.version, a.version) ?? 0)
  if (kept.length > RELEASE_NOTES_LIMITS.entries) {
    // The newest are kept; the versions between them and the installed one are no longer all there.
    kept.length = RELEASE_NOTES_LIMITS.entries
    budget.truncated = true
    complete = false
  }
  return { sources: kept, complete }
}

/** HTML from GitHub's release feed: the string holds one of the tags GitHub writes. */
function looksLikeHtml(text: string): boolean {
  return /<\/?(?:h[1-6]|p|ul|ol|li|a|code|pre|strong|b|em|i|br|div|blockquote|hr|img|span|table|del|s)(?=[\s>/])/i.test(
    text,
  )
}

function readNote(note: string, html: boolean, entry: EntryBuilder): void {
  let text = note
  if (text.length > MAX_NOTE_LENGTH) {
    text = text.slice(0, MAX_NOTE_LENGTH)
    entry.budget.truncated = true
  }
  text = withoutComments(cleanText(text.replace(/\r\n?/g, '\n')))
  if (html) htmlBlocks(text, entry)
  else markdownBlocks(text, entry)
}

/** Control characters (tab and line feed kept) and bidirectional overrides removed. */
function cleanText(text: string): string {
  return text.replace(/[^\P{Cc}\n\t]|[‪-‮⁦-⁩]/gu, '')
}

/** HTML comments removed; an unclosed one runs to the end. */
function withoutComments(text: string): string {
  let out = ''
  let from = 0
  for (;;) {
    const start = text.indexOf('<!--', from)
    if (start < 0) return out + text.slice(from)
    out += text.slice(from, start)
    const end = text.indexOf('-->', start + 4)
    if (end < 0) return out
    from = end + 3
  }
}

// ---- Bounds and link numbers

interface Budget {
  truncated: boolean
}

/** The blocks and links of one version, within RELEASE_NOTES_LIMITS. */
class EntryBuilder {
  readonly blocks: ReleaseNoteBlock[] = []
  readonly links: string[] = []
  private readonly numbers = new Map<string, number>()
  readonly budget: Budget

  constructor(budget: Budget) {
    this.budget = budget
  }

  get full(): boolean {
    return this.blocks.length >= RELEASE_NOTES_LIMITS.blocks
  }

  add(block: ReleaseNoteBlock): void {
    if (this.full) this.budget.truncated = true
    else this.blocks.push(block)
  }

  /** The number of `url` among this version's links (the same address keeps its number); null when full. */
  number(url: string): number | null {
    const known = this.numbers.get(url)
    if (known !== undefined) return known
    if (this.links.length >= RELEASE_NOTES_LIMITS.links) {
      this.budget.truncated = true
      return null
    }
    this.numbers.set(url, this.links.length)
    this.links.push(url)
    return this.links.length - 1
  }

  /** `text` cut to RELEASE_NOTES_LIMITS.text characters, the last one an ellipsis. */
  cut(text: string): string {
    if (text.length <= RELEASE_NOTES_LIMITS.text) return text
    this.budget.truncated = true
    let end = RELEASE_NOTES_LIMITS.text - ELLIPSIS.length
    const last = text.charCodeAt(end - 1)
    if (last >= 0xd800 && last <= 0xdbff) end -= 1
    return text.slice(0, end) + ELLIPSIS
  }
}

type Styled = 'text' | 'code' | 'strong' | 'emphasis'
type Piece = { kind: Styled; text: string } | { kind: 'link'; text: string; url: string; host: string }

/** Where inline text goes: the pieces of a block, or the plain text of a link or an image. */
interface Sink {
  text(kind: Styled, text: string): void
  link(target: NoteLink, text: string): void
}

const collapse = (text: string): string => text.replace(/[ \t\n\r\f\v]+/g, ' ')

/** The pieces of one paragraph, heading or list item. */
class InlineSink implements Sink {
  private readonly pieces: Piece[] = []

  text(kind: Styled, text: string): void {
    if (text === '') return
    const last = this.pieces.at(-1)
    if (
      last !== undefined &&
      last.kind === kind &&
      kind !== 'code' &&
      last.text.length + text.length <= RELEASE_NOTES_LIMITS.text
    ) {
      last.text += text
      return
    }
    this.pieces.push({ kind, text })
  }

  link(target: NoteLink, text: string): void {
    this.pieces.push({ kind: 'link', text, url: target.url, host: target.host })
  }

  /** The inlines, spaces collapsed and trimmed at both ends, links numbered in order, bounds kept. */
  finish(entry: EntryBuilder): ReleaseNoteInline[] {
    const pieces: Piece[] = []
    for (const piece of this.pieces) {
      if (piece.kind === 'code') {
        if (piece.text !== '') pieces.push(piece)
        continue
      }
      const text = piece.kind === 'link' ? collapse(piece.text).trim() : collapse(piece.text)
      if (text !== '' || piece.kind === 'link') pieces.push({ ...piece, text })
    }
    while (pieces.length > 0) {
      const first = pieces[0]!
      if (first.kind === 'code' || first.kind === 'link') break
      first.text = first.text.trimStart()
      if (first.text !== '') break
      pieces.shift()
    }
    while (pieces.length > 0) {
      const last = pieces.at(-1)!
      if (last.kind === 'code' || last.kind === 'link') break
      last.text = last.text.trimEnd()
      if (last.text !== '') break
      pieces.pop()
    }
    if (pieces.length > RELEASE_NOTES_LIMITS.inlines) {
      pieces.length = RELEASE_NOTES_LIMITS.inlines
      entry.budget.truncated = true
    }
    return pieces.map((piece): ReleaseNoteInline => {
      if (piece.kind !== 'link') return { kind: piece.kind, text: entry.cut(piece.text) }
      const text = entry.cut(piece.text === '' ? piece.host : piece.text)
      const link = entry.number(piece.url)
      return link === null ? { kind: 'text', text } : { kind: 'link', text, link, host: piece.host }
    })
  }
}

/** The plain text of a link's or an image's label. */
class PlainSink implements Sink {
  value = ''
  text(_kind: Styled, text: string): void {
    this.value += text
  }
  link(_target: NoteLink, text: string): void {
    this.value += text
  }
}

// ---- Characters

const ASCII_PUNCTUATION = '!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~'
const isSpace = (ch: string | undefined): boolean => ch === undefined || /\s/u.test(ch)
const isPunctuation = (ch: string | undefined): boolean => ch !== undefined && /[\p{P}\p{S}]/u.test(ch)
const isWordCharacter = (ch: string | undefined): boolean => ch !== undefined && /[\p{L}\p{N}_]/u.test(ch)

function runLength(text: string, start: number, ch: string): number {
  let end = start
  while (text[end] === ch) end++
  return end - start
}

const NAMED_ENTITIES = new Map<string, string>([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['nbsp', ' '],
  ['ndash', '–'],
  ['mdash', '—'],
  ['hellip', '…'],
  ['lsquo', '‘'],
  ['rsquo', '’'],
  ['ldquo', '“'],
  ['rdquo', '”'],
  ['laquo', '«'],
  ['raquo', '»'],
  ['middot', '·'],
  ['bull', '•'],
  ['times', '×'],
  ['rarr', '→'],
  ['larr', '←'],
  ['copy', '©'],
  ['reg', '®'],
  ['trade', '™'],
])

/** A code point an entity may not produce: controls (but tab and line feed) and bidirectional overrides. */
function unsafeCodePoint(code: number): boolean {
  if (code === 0x09 || code === 0x0a) return false
  return (
    code < 0x20 ||
    (code >= 0x7f && code <= 0x9f) ||
    (code >= 0xd800 && code <= 0xdfff) ||
    code > 0x10ffff ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069)
  )
}

/** The entity starting at `start` (an `&`): its text and length, or null when there is none. */
function entityAt(text: string, start: number): { text: string; length: number } | null {
  let end = start + 1
  while (end < text.length && end - start <= 33 && /[#0-9A-Za-z]/.test(text[end]!)) end++
  if (text[end] !== ';' || end === start + 1) return null
  const name = text.slice(start + 1, end)
  let value: string | undefined
  if (name.startsWith('#')) {
    const digits = name.slice(1)
    const code = /^[xX][0-9a-fA-F]{1,6}$/.test(digits)
      ? Number.parseInt(digits.slice(1), 16)
      : /^[0-9]{1,7}$/.test(digits)
        ? Number.parseInt(digits, 10)
        : Number.NaN
    if (Number.isNaN(code)) return null
    value = unsafeCodePoint(code) ? '�' : String.fromCodePoint(code)
  } else {
    value = NAMED_ENTITIES.get(name)
  }
  return value === undefined ? null : { text: value, length: end - start + 1 }
}

function decodeEntities(text: string): string {
  if (!text.includes('&')) return text
  let out = ''
  let i = 0
  while (i < text.length) {
    const amp = text.indexOf('&', i)
    if (amp < 0) return out + text.slice(i)
    out += text.slice(i, amp)
    const entity = entityAt(text, amp)
    if (entity === null) {
      out += '&'
      i = amp + 1
    } else {
      out += entity.text
      i = amp + entity.length
    }
  }
  return out
}

// ---- Markdown: inline text

type Token =
  | { readonly t: 'text'; readonly text: string }
  | { readonly t: 'code'; readonly text: string }
  /** An autolink or a bare URL: a link if safe, its text otherwise. */
  | { readonly t: 'url'; readonly url: string }
  | {
      readonly t: 'delim'
      readonly char: '*' | '_'
      readonly size: number
      readonly open: boolean
      readonly close: boolean
    }
  | { readonly t: 'open'; readonly image: boolean }
  /** `]`, with the destination of `](…)` when one follows. */
  | { readonly t: 'close'; readonly url: string | null; readonly raw: string }

/** Finds the closing backtick run of a code span: the first run of the same length after `from`. */
function backtickCloser(text: string): (size: number, from: number) => number | null {
  const runs = new Map<number, { starts: number[]; next: number }>()
  let i = 0
  while (i < text.length) {
    if (text[i] !== '`') {
      i++
      continue
    }
    const size = runLength(text, i, '`')
    let run = runs.get(size)
    if (run === undefined) {
      run = { starts: [], next: 0 }
      runs.set(size, run)
    }
    run.starts.push(i)
    i += size
  }
  // `from` only grows while one text is read: each list is walked once.
  return (size, from) => {
    const run = runs.get(size)
    if (run === undefined) return null
    while (run.next < run.starts.length && run.starts[run.next]! < from) run.next++
    return run.next < run.starts.length ? run.starts[run.next]! : null
  }
}

/** `<scheme:…>` or `<name@host>` at `start`; null when the `<` is plain text. */
function autolinkAt(text: string, start: number): { url: string | null; text: string; end: number } | null {
  let end = start + 1
  while (end < text.length) {
    const ch = text[end]!
    if (ch === '>' || ch === '<' || isSpace(ch)) break
    end++
  }
  if (text[end] !== '>') return null
  const inner = text.slice(start + 1, end)
  if (/^[A-Za-z][A-Za-z0-9+.-]{1,31}:/.test(inner)) return { url: inner, text: inner, end: end + 1 }
  if (inner.indexOf('@') > 0 && !inner.includes(':')) return { url: null, text: inner, end: end + 1 }
  return null
}

/** The end of a bare `http://` or `https://` URL at `start` (trailing punctuation left out), or `start`. */
function bareUrlEnd(text: string, start: number): number {
  const scheme = text.slice(start, start + 8).toLowerCase()
  const prefix = scheme.startsWith('https://') ? 8 : scheme.startsWith('http://') ? 7 : 0
  if (prefix === 0) return start
  let end = start + prefix
  let opened = 0
  let closed = 0
  while (end < text.length) {
    const ch = text[end]!
    if (ch === '<' || isSpace(ch)) break
    if (ch === '(') opened++
    else if (ch === ')') closed++
    end++
  }
  for (;;) {
    const ch = text[end - 1]!
    if ('.,;:!?*_~\'"'.includes(ch)) end--
    else if (ch === ')' && closed > opened) {
      end--
      closed--
    } else break
  }
  return end > start + prefix ? end : start
}

/** Backslash escapes and entities of a link destination. */
function unescapeDestination(text: string): string {
  let out = ''
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (ch === '\\' && i + 1 < text.length && ASCII_PUNCTUATION.includes(text[i + 1]!)) {
      out += text[i + 1]!
      i++
    } else out += ch
  }
  return decodeEntities(out)
}

/** The `(destination "title")` of a link, its `(` just before `start`; null when there is none. */
function destinationAt(text: string, start: number): { url: string; end: number } | null {
  let i = start
  while (text[i] === ' ') i++
  let url: string
  if (text[i] === '<') {
    let j = i + 1
    while (j < text.length && j - i <= MAX_URL_LENGTH && text[j] !== '>' && text[j] !== '<') {
      if (text[j] === '\\') j++
      j++
    }
    if (text[j] !== '>') return null
    url = text.slice(i + 1, j)
    i = j + 1
  } else {
    let j = i
    let depth = 0
    while (j < text.length && j - i <= MAX_URL_LENGTH) {
      const ch = text[j]!
      if (isSpace(ch)) break
      if (ch === '\\' && j + 1 < text.length && ASCII_PUNCTUATION.includes(text[j + 1]!)) {
        j += 2
        continue
      }
      if (ch === '(') {
        depth++
        if (depth > 32) return null
      } else if (ch === ')') {
        if (depth === 0) break
        depth--
      }
      j++
    }
    if (depth !== 0 || j - i > MAX_URL_LENGTH) return null
    url = text.slice(i, j)
    i = j
  }
  let k = i
  while (text[k] === ' ') k++
  const quote = text[k]
  if (k > i && (quote === '"' || quote === "'" || quote === '(')) {
    const close = quote === '(' ? ')' : quote
    let m = k + 1
    while (m < text.length && m - k <= MAX_TITLE_LENGTH && text[m] !== close) {
      if (text[m] === '\\') m++
      m++
    }
    if (text[m] !== close) return null
    i = m + 1
    while (text[i] === ' ') i++
  } else i = k
  if (text[i] !== ')') return null
  return { url: unescapeDestination(url), end: i + 1 }
}

/** One pass over the text: code spans first, then escapes, entities, links, autolinks and delimiters. */
function tokenize(text: string): Token[] {
  const tokens: Token[] = []
  const closer = backtickCloser(text)
  let plain = ''
  const push = (token: Token): void => {
    if (plain !== '') tokens.push({ t: 'text', text: plain })
    plain = ''
    tokens.push(token)
  }
  let i = 0
  while (i < text.length) {
    const ch = text[i]!
    if (ch === '\\' && i + 1 < text.length && ASCII_PUNCTUATION.includes(text[i + 1]!)) {
      plain += text[i + 1]!
      i += 2
    } else if (ch === '`') {
      const size = runLength(text, i, '`')
      const end = closer(size, i + size)
      if (end === null) {
        plain += text.slice(i, i + size)
        i += size
        continue
      }
      let code = text.slice(i + size, end)
      if (code.length > 1 && code.startsWith(' ') && code.endsWith(' ') && code.trim() !== '') code = code.slice(1, -1)
      push({ t: 'code', text: code })
      i = end + size
    } else if (ch === '&') {
      const entity = entityAt(text, i)
      plain += entity === null ? '&' : entity.text
      i += entity === null ? 1 : entity.length
    } else if (ch === '<') {
      const auto = autolinkAt(text, i)
      if (auto === null) {
        plain += '<'
        i++
      } else {
        if (auto.url === null) plain += auto.text
        else push({ t: 'url', url: auto.url })
        i = auto.end
      }
    } else if ((ch === 'h' || ch === 'H') && !isWordCharacter(text[i - 1]) && bareUrlEnd(text, i) > i) {
      const end = bareUrlEnd(text, i)
      push({ t: 'url', url: text.slice(i, end) })
      i = end
    } else if (ch === '*' || ch === '_') {
      const size = runLength(text, i, ch)
      const before = text[i - 1]
      const after = text[i + size]
      const left = !isSpace(after) && (!isPunctuation(after) || isSpace(before) || isPunctuation(before))
      const right = !isSpace(before) && (!isPunctuation(before) || isSpace(after) || isPunctuation(after))
      // An underscore opens or closes at a word boundary only: snake_case stays as it is.
      const open = ch === '*' ? left : left && (!right || isPunctuation(before))
      const close = ch === '*' ? right : right && (!left || isPunctuation(after))
      if (open || close) push({ t: 'delim', char: ch, size, open, close })
      else plain += text.slice(i, i + size)
      i += size
    } else if (ch === '!' && text[i + 1] === '[') {
      push({ t: 'open', image: true })
      i += 2
    } else if (ch === '[') {
      push({ t: 'open', image: false })
      i++
    } else if (ch === ']') {
      const destination = text[i + 1] === '(' ? destinationAt(text, i + 2) : null
      if (destination === null) {
        push({ t: 'close', url: null, raw: ']' })
        i++
      } else {
        push({ t: 'close', url: destination.url, raw: text.slice(i, destination.end) })
        i = destination.end
      }
    } else {
      plain += ch
      i++
    }
  }
  if (plain !== '') tokens.push({ t: 'text', text: plain })
  return tokens
}

/**
 * Brackets paired into links and images (opening token → closing token), the nearest `[` first. A
 * link holds no other link, an image no other image: at most one image inside a link.
 */
function pairBrackets(tokens: readonly Token[]): Map<number, number> {
  const pairs = new Map<number, number>()
  const openers: number[] = []
  /** Image openers before this token are inactive: an image was closed inside them. */
  let imagesBefore = -1
  tokens.forEach((token, index) => {
    if (token.t === 'open') {
      openers.push(index)
      return
    }
    if (token.t !== 'close') return
    const opener = openers.pop()
    if (opener === undefined || token.url === null) return
    const image = (tokens[opener] as { readonly image: boolean }).image
    if (image && opener < imagesBefore) return
    pairs.set(opener, index)
    if (image) imagesBefore = opener
    else openers.length = 0
  })
  return pairs
}

/** Emphasis delimiters match only a run of the same character and the same size (3 or more alike). */
const delimiterKey = (token: { readonly char: string; readonly size: number }): string =>
  token.char + String(Math.min(token.size, 3))

class InlineRenderer {
  private readonly tokens: readonly Token[]
  private readonly pairs: ReadonlyMap<number, number>

  constructor(tokens: readonly Token[], pairs: ReadonlyMap<number, number>) {
    this.tokens = tokens
    this.pairs = pairs
  }

  /** Tokens [from, to) into `sink`; `style` is the kind plain text takes (strong inside `**…**`). */
  render(from: number, to: number, sink: Sink, style: Styled): void {
    // A paired bracket stands for its whole link or image.
    const items: number[] = []
    for (let k = from; k < to; k = (this.pairs.get(k) ?? k) + 1) items.push(k)
    this.emphasis(items, 0, items.length, sink, style)
  }

  /**
   * Each opening delimiter takes the first closing one of the same key after it. The text between
   * holds no closer of that key, so each nesting level has one key fewer: the depth stays below 7
   * and the work linear.
   */
  private emphasis(items: readonly number[], from: number, to: number, sink: Sink, style: Styled): void {
    const closers = new Map<string, { at: number[]; next: number }>()
    for (let k = from; k < to; k++) {
      const token = this.tokens[items[k]!]!
      if (token.t !== 'delim' || !token.close) continue
      const key = delimiterKey(token)
      const list = closers.get(key)
      if (list === undefined) closers.set(key, { at: [k], next: 0 })
      else list.at.push(k)
    }
    let k = from
    while (k < to) {
      const token = this.tokens[items[k]!]!
      if (token.t === 'delim' && token.open) {
        const list = closers.get(delimiterKey(token))
        if (list !== undefined) {
          while (list.next < list.at.length && list.at[list.next]! <= k) list.next++
          const end = list.at[list.next]
          if (end !== undefined) {
            const inner: Styled = style !== 'text' ? style : token.size === 1 ? 'emphasis' : 'strong'
            this.emphasis(items, k + 1, end, sink, inner)
            k = end + 1
            continue
          }
        }
      }
      this.item(items[k]!, sink, style)
      k++
    }
  }

  private item(index: number, sink: Sink, style: Styled): void {
    const token = this.tokens[index]!
    switch (token.t) {
      case 'text':
        sink.text(style, token.text)
        return
      case 'code':
        // Nested formatting is flattened: code inside bold is bold.
        sink.text(style === 'text' ? 'code' : style, token.text)
        return
      case 'url': {
        const target = safeNoteLink(token.url)
        if (target === null) sink.text(style, token.url)
        else sink.link(target, token.url)
        return
      }
      case 'delim':
        sink.text(style, token.char.repeat(token.size))
        return
      case 'close':
        sink.text(style, token.raw)
        return
      case 'open': {
        const close = this.pairs.get(index)
        if (close === undefined) {
          sink.text(style, token.image ? '![' : '[')
          return
        }
        const label = new PlainSink()
        this.render(index + 1, close, label, 'text')
        const url = (this.tokens[close] as { readonly url: string | null }).url ?? ''
        // An image is never loaded: its description stays as text.
        const target = token.image ? null : safeNoteLink(url)
        if (target === null) sink.text(style, label.value)
        else sink.link(target, label.value)
      }
    }
  }
}

function inlinesOf(text: string, entry: EntryBuilder): ReleaseNoteInline[] {
  const tokens = tokenize(text)
  const sink = new InlineSink()
  new InlineRenderer(tokens, pairBrackets(tokens)).render(0, tokens.length, sink, 'text')
  return sink.finish(entry)
}

// ---- Markdown: blocks

interface MarkdownLine {
  /** Columns of indentation (a tab goes to the next multiple of 4). */
  readonly indent: number
  /** The line after its block quote markers and indentation. */
  readonly text: string
  /** Block quote markers removed (`>`): a quote is read as plain text. */
  readonly quotes: number
}

function readLine(raw: string, maxQuotes = Number.POSITIVE_INFINITY): MarkdownLine {
  let position = 0
  let quotes = 0
  for (;;) {
    let indent = 0
    let i = position
    while (i < raw.length && (raw[i] === ' ' || raw[i] === '\t')) {
      indent = raw[i] === '\t' ? indent + 4 - (indent % 4) : indent + 1
      i++
    }
    if (quotes < maxQuotes && indent <= 3 && raw[i] === '>') {
      quotes++
      position = raw[i + 1] === ' ' ? i + 2 : i + 1
      continue
    }
    return { indent, text: raw.slice(i), quotes }
  }
}

/** Without its leading empty lines (a loop: a regular expression could backtrack on long space runs). */
function withoutLeadingNewlines(text: string): string {
  let start = 0
  while (text[start] === '\n') start++
  return text.slice(start)
}

function fenceOf(text: string): { char: string; size: number } | null {
  const char = text[0]
  if (char !== '`' && char !== '~') return null
  const size = runLength(text, 0, char)
  if (size < 3 || (char === '`' && text.includes('`', size))) return null
  return { char, size }
}

function closesFence(text: string, fence: { char: string; size: number }): boolean {
  const size = runLength(text, 0, fence.char)
  return size >= fence.size && text.slice(size).trim() === ''
}

/** A thematic break (`---`, `* * *`): it ends the block before it and draws nothing. */
function isRule(text: string): boolean {
  const char = text[0]
  if (char !== '-' && char !== '*' && char !== '_') return false
  let count = 0
  for (const ch of text) {
    if (ch === char) count++
    else if (ch !== ' ' && ch !== '\t') return false
  }
  return count >= 3
}

function headingOf(text: string): { level: 1 | 2 | 3; text: string } | null {
  const hashes = runLength(text, 0, '#')
  if (hashes === 0 || hashes > 6) return null
  if (hashes < text.length && text[hashes] !== ' ' && text[hashes] !== '\t') return null
  let body = text.slice(hashes).trim()
  let end = body.length
  while (end > 0 && body[end - 1] === '#') end--
  if (end === 0) body = ''
  else if (end < body.length && (body[end - 1] === ' ' || body[end - 1] === '\t')) body = body.slice(0, end).trimEnd()
  return { level: Math.min(hashes, 3) as 1 | 2 | 3, text: body }
}

/** `- item`, `* item`, `+ item`, `1. item`, `1) item`: its kind, the width up to its text, its text. */
function listMarkerOf(text: string): { ordered: boolean; width: number; text: string } | null {
  let i = 0
  let ordered = false
  if (text[0] === '-' || text[0] === '*' || text[0] === '+') i = 1
  else {
    while (i < 9 && text[i] !== undefined && text[i]! >= '0' && text[i]! <= '9') i++
    if (i === 0 || (text[i] !== '.' && text[i] !== ')')) return null
    i++
    ordered = true
  }
  if (i < text.length && text[i] !== ' ' && text[i] !== '\t') return null
  let j = i
  while (j < text.length && (text[j] === ' ' || text[j] === '\t')) j++
  const spaces = j - i
  return { ordered, width: i + (j === text.length || spaces > 4 ? 1 : spaces), text: text.slice(j) }
}

interface OpenList {
  readonly ordered: boolean
  /** Indentation of the text of the current top-level item: deeper lines belong to it. */
  contentIndent: number
  readonly items: string[][]
}

function markdownBlocks(source: string, entry: EntryBuilder): void {
  const lines = source.split('\n')
  let paragraph: string[] = []
  let list: OpenList | null = null
  /** A blank line was met inside the current list. */
  let blank = false

  const inlineBlock = (text: string, make: (inlines: ReleaseNoteInline[]) => ReleaseNoteBlock): void => {
    if (entry.full) {
      if (text.trim() !== '') entry.budget.truncated = true
      return
    }
    const inlines = inlinesOf(text, entry)
    if (inlines.length > 0) entry.add(make(inlines))
  }
  const flushParagraph = (): void => {
    if (paragraph.length === 0) return
    const text = paragraph.join(' ')
    paragraph = []
    inlineBlock(text, (inlines) => ({ kind: 'paragraph', inlines }))
  }
  const flushList = (): void => {
    const open = list
    list = null
    blank = false
    if (open === null) return
    if (entry.full) {
      entry.budget.truncated = true
      return
    }
    const items: ReleaseNoteInline[][] = []
    for (const itemLines of open.items) {
      if (items.length >= RELEASE_NOTES_LIMITS.blocks) {
        entry.budget.truncated = true
        break
      }
      const inlines = inlinesOf(itemLines.join(' '), entry)
      if (inlines.length > 0) items.push(inlines)
    }
    if (items.length > 0) entry.add({ kind: 'list', ordered: open.ordered, items })
  }

  for (let n = 0; n < lines.length; n++) {
    const line = readLine(lines[n]!)
    if (line.text === '') {
      flushParagraph()
      if (list !== null) blank = true
      continue
    }
    if (entry.full) {
      entry.budget.truncated = true
      break
    }
    const fence = fenceOf(line.text)
    if (fence !== null) {
      flushParagraph()
      flushList()
      const code: string[] = []
      let m = n + 1
      for (; m < lines.length; m++) {
        const inner = readLine(lines[m]!, line.quotes)
        if (closesFence(inner.text, fence)) break
        code.push(' '.repeat(Math.max(0, inner.indent - line.indent)) + inner.text)
      }
      n = m
      const text = withoutLeadingNewlines(code.join('\n').trimEnd())
      if (text.trim() !== '') entry.add({ kind: 'code', text: entry.cut(text) })
      continue
    }
    const rule = isRule(line.text)
    const item = rule ? null : listMarkerOf(line.text)
    const heading =
      line.indent <= 3 && !(list !== null && line.indent >= list.contentIndent) ? headingOf(line.text) : null

    if (list !== null) {
      if (item !== null) {
        if (line.indent >= list.contentIndent) {
          // A nested item: flattened into the same list.
          list.items.push([item.text])
          blank = false
          continue
        }
        if (item.ordered === list.ordered) {
          list.items.push([item.text])
          list.contentIndent = line.indent + item.width
          blank = false
          continue
        }
        flushList()
      } else if (heading === null && !rule && (!blank || line.indent >= list.contentIndent)) {
        // A continuation line (indented or lazy), or a later paragraph of the item: same item.
        list.items.at(-1)!.push(line.text)
        blank = false
        continue
      } else flushList()
    }

    if (heading !== null) {
      flushParagraph()
      const level = heading.level
      inlineBlock(heading.text, (inlines) => ({ kind: 'heading', level, inlines }))
    } else if (rule) flushParagraph()
    else if (item !== null) {
      flushParagraph()
      list = { ordered: item.ordered, contentIndent: line.indent + item.width, items: [[item.text]] }
    } else paragraph.push(line.text)
  }
  flushParagraph()
  flushList()
}

// ---- HTML of GitHub's release feed

/** Elements whose content is never text of the notes. */
const SKIPPED_ELEMENTS = new Set([
  'script',
  'style',
  'svg',
  'math',
  'template',
  'noscript',
  'head',
  'title',
  'iframe',
  'object',
  'textarea',
  'select',
])
/** Elements that end the text before them (inside a list item, a space). */
const BREAK_ELEMENTS = new Set([
  'div',
  'blockquote',
  'hr',
  'table',
  'thead',
  'tbody',
  'tr',
  'section',
  'article',
  'header',
  'footer',
  'details',
  'summary',
  'dl',
  'dt',
  'dd',
  'figure',
  'figcaption',
  'nav',
  'aside',
  'main',
])
const BLOCK_ELEMENTS = new Set([...BREAK_ELEMENTS, 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'ul', 'ol', 'li', 'pre'])

interface HtmlTag {
  readonly name: string
  readonly closing: boolean
  readonly selfClosing: boolean
  readonly href: string | null
}

const isHtmlSpace = (ch: string | undefined): boolean =>
  ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f'

/**
 * The tag at `start` (a `<`): `tag` null for a comment or a declaration; null when the `<` is
 * text; 'eof' when the text ends inside the tag (no later `<` can then be a tag either).
 */
function tagAt(text: string, start: number): { end: number; tag: HtmlTag | null } | null | 'eof' {
  const next = text[start + 1]
  if (next === '!' || next === '?') {
    if (text.startsWith('<!--', start)) {
      const close = text.indexOf('-->', start + 4)
      return { end: close < 0 ? text.length : close + 3, tag: null }
    }
    const close = text.indexOf('>', start)
    return close < 0 ? 'eof' : { end: close + 1, tag: null }
  }
  let i = start + 1
  const closing = text[i] === '/'
  if (closing) i++
  const nameStart = i
  if (!/[A-Za-z]/.test(text[i] ?? '')) return null
  while (i < text.length && /[A-Za-z0-9-]/.test(text[i]!)) i++
  const name = text.slice(nameStart, i).toLowerCase()
  let href: string | null = null
  let selfClosing = false
  for (;;) {
    while (i < text.length && isHtmlSpace(text[i])) i++
    if (i >= text.length) return 'eof'
    const ch = text[i]
    if (ch === '>') return { end: i + 1, tag: { name, closing, selfClosing, href } }
    if (ch === '/') {
      selfClosing = text[i + 1] === '>'
      i++
      continue
    }
    const attributeStart = i
    while (i < text.length && !isHtmlSpace(text[i]) && text[i] !== '=' && text[i] !== '>' && text[i] !== '/') i++
    const attribute = text.slice(attributeStart, i).toLowerCase()
    while (i < text.length && isHtmlSpace(text[i])) i++
    let value: string | null = null
    if (text[i] === '=') {
      i++
      while (i < text.length && isHtmlSpace(text[i])) i++
      const quote = text[i]
      if (quote === '"' || quote === "'") {
        const close = text.indexOf(quote, i + 1)
        if (close < 0) return 'eof'
        value = text.slice(i + 1, close)
        i = close + 1
      } else {
        const valueStart = i
        while (i < text.length && !isHtmlSpace(text[i]) && text[i] !== '>') i++
        value = text.slice(valueStart, i)
      }
    }
    if (name === 'a' && attribute === 'href' && value !== null) href = decodeEntities(value).trim()
    if (i === attributeStart) i++
  }
}

/** The index just after `</name…>` from `from`, or the end of the text. */
function skipElement(text: string, from: number, name: string): number {
  let at = from
  for (;;) {
    const lt = text.indexOf('</', at)
    if (lt < 0) return text.length
    const after = text[lt + 2 + name.length] ?? ''
    if (text.slice(lt + 2, lt + 2 + name.length).toLowerCase() === name && !/[A-Za-z0-9-]/.test(after)) {
      const gt = text.indexOf('>', lt)
      return gt < 0 ? text.length : gt + 1
    }
    at = lt + 2
  }
}

type HtmlContainer =
  { readonly kind: 'paragraph' } | { readonly kind: 'heading'; readonly level: 1 | 2 | 3 } | { readonly kind: 'item' }

/** Maps the structure of the HTML onto the blocks; no markup is ever passed through. */
class HtmlNotes {
  private container: HtmlContainer | null = null
  private sink = new InlineSink()
  private list: { readonly ordered: boolean; readonly items: ReleaseNoteInline[][] } | null = null
  /** Depth of `ul`/`ol`: nested lists are flattened into the outermost one. */
  private depth = 0
  private strong = 0
  private emphasis = 0
  private code = 0
  /** A `pre` inside a list item: its text is inline code of the item. */
  private inlinePre = 0
  private anchor: { readonly href: string | null; text: string } | null = null
  /** Text of an open `pre` block. */
  private pre: string | null = null
  private readonly entry: EntryBuilder

  constructor(entry: EntryBuilder) {
    this.entry = entry
  }

  text(text: string): void {
    if (this.pre !== null) {
      this.pre += text
      return
    }
    if (this.anchor !== null) {
      this.anchor.text += text
      return
    }
    if (this.container === null) {
      if (text.trim() === '') return
      if (this.list !== null) this.openItem()
      else this.open({ kind: 'paragraph' })
    }
    this.sink.text(this.style(), text)
  }

  tag(tag: HtmlTag): void {
    const { name, closing } = tag
    if (this.pre !== null) {
      if (name === 'pre' && closing) this.closePre()
      else if (name === 'br') this.pre += '\n'
      return
    }
    if (this.anchor !== null && name !== 'a') {
      if (!BLOCK_ELEMENTS.has(name)) {
        if (name === 'br') this.anchor.text += ' '
        return
      }
      this.closeAnchor()
    }
    const inList = this.list !== null && (this.depth > 0 || this.container?.kind === 'item')
    const step = closing ? -1 : 1
    switch (name) {
      case 'a':
        this.closeAnchor()
        if (!closing) this.anchor = { href: tag.href, text: '' }
        return
      case 'strong':
      case 'b':
        this.strong = Math.max(0, this.strong + step)
        return
      case 'em':
      case 'i':
      case 'cite':
      case 'dfn':
        this.emphasis = Math.max(0, this.emphasis + step)
        return
      case 'code':
      case 'tt':
      case 'kbd':
      case 'samp':
        this.code = Math.max(0, this.code + step)
        return
      case 'br':
      case 'td':
      case 'th':
        if (this.container !== null) this.sink.text('text', ' ')
        return
      case 'h1':
      case 'h2':
      case 'h3':
      case 'h4':
      case 'h5':
      case 'h6':
        if (closing) {
          if (this.container?.kind === 'heading') this.closeContainer()
        } else this.open({ kind: 'heading', level: Math.min(Number(name[1]), 3) as 1 | 2 | 3 })
        return
      case 'p':
        if (inList) {
          if (this.container !== null) this.sink.text('text', ' ')
        } else if (!closing) this.open({ kind: 'paragraph' })
        else if (this.container?.kind === 'paragraph') this.closeContainer()
        return
      case 'ul':
      case 'ol':
        if (closing) {
          if (this.depth > 0) this.depth--
          if (this.depth === 0) this.closeList()
          else this.closeContainer()
        } else {
          if (this.depth === 0) {
            this.closeList()
            this.list = { ordered: name === 'ol', items: [] }
          } else this.closeContainer()
          this.depth++
        }
        return
      case 'li':
        if (closing) {
          if (this.container?.kind === 'item') this.closeContainer()
        } else this.openItem()
        return
      case 'pre':
        if (closing) {
          if (this.inlinePre > 0) {
            this.inlinePre--
            this.code = Math.max(0, this.code - 1)
          }
        } else if (inList) {
          this.inlinePre++
          this.code++
        } else {
          this.closeContainer()
          this.closeList()
          this.pre = ''
        }
        return
      default:
        if (!BREAK_ELEMENTS.has(name)) return
        if (inList) {
          if (this.container !== null) this.sink.text('text', ' ')
        } else {
          this.closeContainer()
          this.closeList()
        }
    }
  }

  finish(): void {
    if (this.pre !== null) this.closePre()
    this.closeAnchor()
    this.closeContainer()
    this.closeList()
  }

  private style(): Styled {
    if (this.code > 0) return 'code'
    if (this.strong > 0) return 'strong'
    return this.emphasis > 0 ? 'emphasis' : 'text'
  }

  private open(container: HtmlContainer): void {
    this.closeContainer()
    this.closeList()
    this.container = container
  }

  private openItem(): void {
    this.closeContainer()
    this.list ??= { ordered: false, items: [] }
    this.container = { kind: 'item' }
  }

  private closeAnchor(): void {
    const anchor = this.anchor
    if (anchor === null) return
    this.anchor = null
    const text = collapse(anchor.text).trim()
    const target = anchor.href === null ? null : safeNoteLink(anchor.href)
    if (text === '' && target === null) return
    if (this.container === null) {
      if (this.list !== null) this.openItem()
      else this.open({ kind: 'paragraph' })
    }
    if (target === null) this.sink.text(this.style(), text)
    else this.sink.link(target, text)
  }

  private closeContainer(): void {
    const container = this.container
    if (container === null) return
    this.container = null
    const sink = this.sink
    this.sink = new InlineSink()
    if (this.entry.full) {
      this.entry.budget.truncated = true
      return
    }
    const inlines = sink.finish(this.entry)
    if (inlines.length === 0) return
    if (container.kind === 'item') {
      if (this.list === null) return
      if (this.list.items.length >= RELEASE_NOTES_LIMITS.blocks) this.entry.budget.truncated = true
      else this.list.items.push(inlines)
    } else if (container.kind === 'heading') this.entry.add({ kind: 'heading', level: container.level, inlines })
    else this.entry.add({ kind: 'paragraph', inlines })
  }

  private closeList(): void {
    this.closeContainer()
    const list = this.list
    this.list = null
    this.depth = 0
    if (list !== null && list.items.length > 0)
      this.entry.add({ kind: 'list', ordered: list.ordered, items: list.items })
  }

  private closePre(): void {
    const text = (this.pre ?? '').replace(/^\n/, '').trimEnd()
    this.pre = null
    if (text.trim() !== '') this.entry.add({ kind: 'code', text: this.entry.cut(text) })
  }
}

function htmlBlocks(source: string, entry: EntryBuilder): void {
  const notes = new HtmlNotes(entry)
  let text = ''
  const flush = (): void => {
    if (text !== '') notes.text(decodeEntities(text))
    text = ''
  }
  let i = 0
  while (i < source.length) {
    const lt = source.indexOf('<', i)
    if (lt < 0) {
      text += source.slice(i)
      break
    }
    text += source.slice(i, lt)
    const found = tagAt(source, lt)
    if (found === 'eof') {
      // The text ends inside a tag: what follows is text.
      text += source.slice(lt)
      break
    }
    if (found === null) {
      text += '<'
      i = lt + 1
      continue
    }
    flush()
    i = found.end
    const tag = found.tag
    if (tag === null) continue
    if (!tag.closing && !tag.selfClosing && SKIPPED_ELEMENTS.has(tag.name)) i = skipElement(source, i, tag.name)
    else notes.tag(tag)
  }
  flush()
  notes.finish()
}
