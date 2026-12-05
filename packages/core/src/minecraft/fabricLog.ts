// What Fabric Loader writes about a launch into the game's log, logs/latest.log of the instance (wave
// U6B, D-227): its version, the mods it loads and why it refused to start. Read from Fabric Loader
// 0.20.1's own formats, never guessed:
// - `Knot.init`: "Loading %s %s with Fabric Loader %s" (game name, game version, loader version);
// - `FabricLoaderImpl.dumpModList`/`dumpModList0`: "Loading %d mod%s:" and one line per mod, a tab, then
//   "- id version" at the top and "   |-- " / "   \-- " (after 5-character "     " or "   | " columns)
//   for a jar nested in the mod above it;
// - `FabricLauncherBase.handleFormattedException`: `Log.error(mainText, exception)`, the main text from
//   the root `Messages.properties` (`exception.*`, always English), the exception's message after it;
// - `ModResolver.findCompatibleSet`/`selectMod` ("Some of your mods are incompatible with the game or each
//   other!", "duplicate mod %s", "Mods share ID with builtin mod %s: %s") and `ResultAnalyzer.addErrorToList`
//   (`resolution.<kind>.<reason>`: "{0} {1} requires {3} of {2}, which is missing!"…, one line each, " - "
//   after a prefix "" or a tab). These detail lines follow the JVM's locale (`Localization.format`): only
//   the root English ones are classed; in another language the header still names the failure;
// - `FabricLoaderImpl.invokeEntrypoints`: "… provided by '%s' at '%s'!";
// - Mixin (sponge-mixin 0.17.5, `MixinProcessor.ErrorPhase.getLogMessage`): "Mixin %s for mod %s failed
//   %s: %s %s" (apply or prepare; `FabricUtil.getModId` gives "(unknown)" without a mod);
// - `FabricMixinBootstrap.init`: "Non-unique Mixin config name %s used by the mods %s and %s", a
//   RuntimeException logged by `FabricLauncherBase`'s uncaught exception handler ("Uncaught exception in
//   thread \"%s\"" at ERROR, the exception on the next line).
// A line starts an entry when it has the head of Minecraft's log4j pattern `[HH:mm:ss] [thread/LEVEL]: `
// or of Fabric's `ConsoleLogHandler` `[HH:mm:ss] [LEVEL] [FabricLoader/Category]: ` (games without log4j);
// every other line (stack traces, multi-line messages, the mod tree) belongs to the entry above it.
import { open } from 'node:fs/promises'

/** The kinds of loader errors read from a log, by the message that gives them. */
export const FABRIC_LOG_ERROR_KINDS = [
  /** "Incompatible mods found!": the set cannot be resolved; the details follow as their own errors. */
  'incompatible-mods',
  /** resolution.depends.missing and .envDisabled: a dependency no jar provides (for this side). */
  'missing-dependency',
  /** resolution.depends.mismatch: only the wrong version of the dependency is present. */
  'dependency-version',
  /** resolution.depends.invalid: the dependency is there but cannot be loaded with the rest. */
  'dependency-unloadable',
  /** resolution.breaks.invalid: a mod the jar breaks is present. */
  'breaks',
  /** "duplicate mod %s", "Mods share ID with builtin mod %s: %s". */
  'duplicate-mod',
  /** "Mixin apply for mod %s failed …" at ERROR: a required mixin could not be applied. */
  'mixin-apply',
  /** "Mixin prepare for mod %s failed …" at ERROR. */
  'mixin-prepare',
  /** "Non-unique Mixin config name %s used by the mods %s and %s" (FabricMixinBootstrap.init), uncaught. */
  'mixin-config',
  /** java.lang.UnsupportedClassVersionError: classes made for a later Java than the game's. */
  'class-version',
  /** "A mod crashed on startup!" (exception.initializerFailure): an entry point failed. */
  'mod-crashed',
  /** "Mod discovery failed!", "Mod discovery took too long!", "Mod discovery interrupted!". */
  'discovery',
  /** "Failed to start Minecraft!", "Minecraft has crashed!" (exception.minecraft.*). */
  'launch-failed',
  /** Another error the loader formats (dependency overrides, mappings, remapping). */
  'loader-error',
] as const
export type FabricLogErrorKind = (typeof FABRIC_LOG_ERROR_KINDS)[number]

export interface FabricLogError {
  readonly kind: FabricLogErrorKind
  /** The id of the mod the loader's line names (the mod that has the problem), or null. */
  readonly modId: string | null
  /** The loader's sentence without the log head: what a user is shown. */
  readonly message: string
  /** The exact lines of the log it comes from, joined with "\n". */
  readonly text: string
}

export interface FabricLogMod {
  readonly id: string
  readonly version: string
  /** 0 for a jar of mods/ or a mod of the loader itself; 1 and more for a jar nested in `parent`. */
  readonly depth: number
  readonly parent: string | null
}

export interface FabricLogSummary {
  /** "Loading Minecraft 26.3 with Fabric Loader 0.20.1"; null when the log has no such line. */
  readonly loader: { readonly text: string; readonly game: string; readonly loaderVersion: string } | null
  /** "Loading N mods:" and the tree under it; null when the loader never got there. */
  readonly mods: { readonly text: string; readonly count: number; readonly list: readonly FabricLogMod[] } | null
  /** In the order of the log. */
  readonly errors: readonly FabricLogError[]
}

// ---------------------------------------------------------------------------------------------
// Entries

const LEVELS = 'TRACE|DEBUG|INFO|WARN|ERROR|FATAL'
const LOG4J_HEAD = new RegExp(`^\\[\\d{2}:\\d{2}:\\d{2}(?:[.,]\\d+)?\\] \\[[^\\]]+/(${LEVELS})\\]: (.*)$`)
const CONSOLE_HEAD = new RegExp(`^\\[\\d{2}:\\d{2}:\\d{2}\\] \\[(${LEVELS})\\] \\[[^\\]]*\\]: (.*)$`)

interface Entry {
  /** null for lines before the first head. */
  readonly level: string | null
  /** The message on the head line (the whole line without a head). */
  readonly message: string
  readonly lines: string[]
}

function entriesOf(text: string): Entry[] {
  const entries: Entry[] = []
  let current: Entry | null = null
  const all = text.split(/\r?\n/)
  while (all.length > 0 && all[all.length - 1] === '') all.pop()
  for (const line of all) {
    const head = LOG4J_HEAD.exec(line) ?? CONSOLE_HEAD.exec(line)
    if (head !== null) {
      current = { level: head[1] ?? null, message: head[2] ?? '', lines: [line] }
      entries.push(current)
    } else if (current !== null) current.lines.push(line)
    else {
      current = { level: null, message: line, lines: [line] }
      entries.push(current)
    }
  }
  return entries
}

const isError = (entry: Entry) => entry.level === 'ERROR' || entry.level === 'FATAL'
/** A line of a stack trace below its exception: "\tat …", "\t... 5 more". */
const FRAME = /^\s+(?:at |\.\.\. \d+ more)/
const CAUSE = /^(?:Caused by: |\s+Suppressed: )/

// ---------------------------------------------------------------------------------------------
// The loader and its mods

const LOADER_LINE = /^Loading (.+) with Fabric Loader (\S+)$/
const MODS_LINE = /^Loading (\d+) mods?:$/
const TOP_MOD = /^\t- (\S+) (.+)$/
const NESTED_MOD = /^\t((?: {5}| {3}\| )*) {3}[\\|]-- (\S+) (.+)$/

/** One line of the tree: its depth, id and version; null for a line that is not one. */
function modLine(line: string): { depth: number; id: string; version: string } | null {
  const top = TOP_MOD.exec(line)
  if (top !== null) return { depth: 0, id: top[1] ?? '', version: (top[2] ?? '').trimEnd() }
  const nested = NESTED_MOD.exec(line)
  if (nested === null) return null
  return { depth: 1 + (nested[1] ?? '').length / 5, id: nested[2] ?? '', version: (nested[3] ?? '').trimEnd() }
}

function modTree(lines: readonly string[]): FabricLogMod[] {
  const list: FabricLogMod[] = []
  const parents: string[] = []
  for (const line of lines) {
    const mod = modLine(line)
    if (mod === null) break
    parents.length = mod.depth
    list.push({ ...mod, parent: mod.depth === 0 ? null : (parents[mod.depth - 1] ?? null) })
    parents.push(mod.id)
  }
  return list
}

// ---------------------------------------------------------------------------------------------
// Errors

const FORMATTED_EXCEPTION = 'net.fabricmc.loader.impl.FormattedException'
const RESOLUTION_EXCEPTION = 'net.fabricmc.loader.impl.discovery.ModResolutionException: '

/** Main texts of FormattedException (root Messages.properties exception.*, and the plain ones). */
const MAIN_TEXT_KINDS: ReadonlyMap<string, FabricLogErrorKind> = new Map([
  ['Incompatible mods found!', 'incompatible-mods'],
  ['A mod crashed on startup!', 'mod-crashed'],
  ['Failed to start Minecraft!', 'launch-failed'],
  ['Minecraft has crashed!', 'launch-failed'],
  ['Mod discovery took too long!', 'discovery'],
  ['Mod discovery interrupted!', 'discovery'],
  ['Error parsing dependency overrides!', 'loader-error'],
  ['Invalid game version', 'loader-error'],
  ['Incompatible mappings', 'loader-error'],
  ['Failed to remap mods!', 'loader-error'],
])

const PROVIDED_BY = /provided by '([^']+)'/
const DUPLICATE = /^duplicate mod (\S+)$/
const BUILTIN_SHARE = /^Mods share ID with builtin mod (\S+) /
/** "{0} {1} requires …": {0} is "mod 'Name' (id)" capitalised, or "'Name' (id)" for a built-in mod. */
const DETAIL = /^(?:Mod )?'.*?' \(([^()\s]+)\) \S+ (requires|is incompatible with) (.*)$/
const MIXIN = /^Mixin (apply|prepare) for mod (\S+) failed /
const CLASS_VERSION = 'java.lang.UnsupportedClassVersionError'
/** FabricLauncherBase.setupUncaughtExceptionHandler: `Uncaught exception in thread "%s"`, the exception after it. */
const UNCAUGHT = /^Uncaught exception in thread ".*"$/
/** FabricMixinBootstrap.init (0.20.1) throws it as a RuntimeException: two mods name one mixin config. */
const MIXIN_CONFIG = /^java\.lang\.RuntimeException: (Non-unique Mixin config name \S+ used by the mods \S+ and (\S+))$/

/** resolution.<kind>.<reason> of a detail line, by the root English sentence. */
function detailKind(verb: string, rest: string): FabricLogErrorKind | null {
  if (verb === 'is incompatible with') return 'breaks'
  if (
    rest.endsWith(', which is missing!') ||
    rest.endsWith('which is disabled for this environment (client/server only)!')
  )
    return 'missing-dependency'
  if (/, but only the wrong versions? (?:is|are) present: /.test(rest)) return 'dependency-version'
  if (rest.endsWith(", which can't be loaded due to other constraints!")) return 'dependency-unloadable'
  return null
}

/** The errors of an entry FabricLauncherBase.handleFormattedException wrote. */
function formattedErrors(entry: Entry, kind: FabricLogErrorKind, mainText: string): FabricLogError[] {
  const head = entry.lines[0] ?? ''
  const body = entry.lines.slice(1)
  const start = body.findIndex((line) => line === FORMATTED_EXCEPTION || line.startsWith(`${FORMATTED_EXCEPTION}: `))
  // The exception's message: its first line, then the lines before the first frame or cause.
  const messageLines: string[] = []
  if (start >= 0) {
    for (const line of body.slice(start)) {
      if (messageLines.length > 0 && (FRAME.test(line) || CAUSE.test(line))) break
      messageLines.push(line)
    }
  }
  const exceptionLine = messageLines[0]
  const said = exceptionLine?.slice(FORMATTED_EXCEPTION.length + 2) ?? ''
  const own = said.startsWith(RESOLUTION_EXCEPTION) ? said.slice(RESOLUTION_EXCEPTION.length) : said
  const text = exceptionLine === undefined ? head : `${head}\n${exceptionLine}`
  const provided = entry.lines.map((line) => PROVIDED_BY.exec(line)?.[1]).find((id) => id !== undefined) ?? null

  if (kind === 'incompatible-mods') {
    const duplicate = DUPLICATE.exec(own) ?? BUILTIN_SHARE.exec(own)
    if (duplicate !== null) return [{ kind: 'duplicate-mod', modId: duplicate[1] ?? null, message: own, text }]
    if (own === 'Mod discovery failed!') {
      // The cause names the jar and what was wrong with it.
      const cause = body.find((line) => line.startsWith('Caused by: ') && !line.includes(RESOLUTION_EXCEPTION))
      const causeText = cause?.slice('Caused by: '.length)
      return [
        {
          kind: 'discovery',
          modId: null,
          message: causeText === undefined ? own : `${own} ${causeText}`,
          text: cause === undefined ? text : `${text}\n${cause}`,
        },
      ]
    }
    const errors: FabricLogError[] = [{ kind, modId: null, message: own === '' ? mainText : own, text }]
    for (const line of messageLines.slice(1)) {
      if (!/^\s*- /.test(line)) continue
      const sentence = line.replace(/^\s*- /, '')
      const detail = DETAIL.exec(sentence)
      const detailOf = detail === null ? null : detailKind(detail[2] ?? '', detail[3] ?? '')
      if (detailOf !== null) errors.push({ kind: detailOf, modId: detail?.[1] ?? null, message: sentence, text: line })
    }
    return errors
  }
  if (kind === 'mod-crashed') {
    const sentence = own.replace(/^java\.lang\.RuntimeException: (?=Could not execute entrypoint stage )/, '')
    return [{ kind, modId: provided, message: sentence === '' ? mainText : sentence, text }]
  }
  return [{ kind, modId: null, message: own === '' ? mainText : `${mainText} ${own}`, text }]
}

/** Reads what Fabric Loader wrote about a launch in a game log (logs/latest.log). */
export function readFabricLog(text: string): FabricLogSummary {
  let loader: FabricLogSummary['loader'] = null
  let mods: FabricLogSummary['mods'] = null
  const errors: FabricLogError[] = []
  // The same error printed twice (a cause repeated, a class failing at each attempt) is listed once.
  const seen = new Set<string>()
  const add = (error: FabricLogError) => {
    const key = `${error.kind}\n${error.kind === 'class-version' ? error.message : error.text}`
    if (seen.has(key)) return
    seen.add(key)
    errors.push(error)
  }

  for (const entry of entriesOf(text)) {
    if (entry.level !== null) {
      const loading = LOADER_LINE.exec(entry.message)
      if (loading !== null && loader === null) {
        loader = { text: entry.lines[0] ?? '', game: loading[1] ?? '', loaderVersion: loading[2] ?? '' }
      }
      const count = MODS_LINE.exec(entry.message)
      if (count !== null)
        mods = { text: entry.lines[0] ?? '', count: Number(count[1]), list: modTree(entry.lines.slice(1)) }
    }
    if (isError(entry)) {
      const kind = MAIN_TEXT_KINDS.get(entry.message)
      if (kind !== undefined) for (const error of formattedErrors(entry, kind, entry.message)) add(error)
      const mixin = MIXIN.exec(entry.message)
      if (mixin !== null) {
        const modId = mixin[2] === undefined || mixin[2] === '(unknown)' ? null : mixin[2]
        add({
          kind: mixin[1] === 'apply' ? 'mixin-apply' : 'mixin-prepare',
          modId,
          message: entry.message,
          text: entry.lines[0] ?? '',
        })
      }
      // U6B R-2: only the loader's own uncaught sentence is read; any other uncaught exception is not
      // the loader's refusal (its exit code says the rest).
      const mixinConfig = UNCAUGHT.test(entry.message) ? MIXIN_CONFIG.exec(entry.lines[1] ?? '') : null
      if (mixinConfig !== null) {
        add({
          kind: 'mixin-config',
          modId: mixinConfig[2] ?? null,
          message: mixinConfig[1] ?? '',
          text: `${entry.lines[0] ?? ''}\n${entry.lines[1] ?? ''}`,
        })
      }
    }
    // A class made for a later Java fails wherever it is loaded: read it, once, in an ERROR or FATAL
    // entry (or lines before any head). In a WARN or INFO entry, something caught it and the game went
    // on: it is no refusal (U6B review P3).
    if (!isError(entry) && entry.level !== null) continue
    const provided = entry.lines.map((line) => PROVIDED_BY.exec(line)?.[1]).find((id) => id !== undefined) ?? null
    for (const line of entry.lines) {
      const at = line.indexOf(CLASS_VERSION)
      if (at < 0 || FRAME.test(line)) continue
      add({ kind: 'class-version', modId: provided, message: line.slice(at), text: line })
    }
  }
  return { loader, mods, errors }
}

/** The most a crash summary says (CrashEvidence.summary), in characters. */
export const FABRIC_FAILURE_MESSAGE_MAX = 500

/** How telling each kind is for a user: the most precise first. */
const RANK: Readonly<Record<FabricLogErrorKind, number>> = {
  'class-version': 0,
  'mixin-apply': 0,
  'mixin-prepare': 0,
  'mixin-config': 0,
  'missing-dependency': 0,
  'dependency-version': 0,
  'dependency-unloadable': 0,
  breaks: 0,
  'duplicate-mod': 0,
  discovery: 0,
  'mod-crashed': 1,
  'incompatible-mods': 2,
  'launch-failed': 2,
  'loader-error': 2,
}

/**
 * The loader's own sentence for a failed launch: the first of its most precise errors (a missing
 * dependency rather than "incompatible mods"), bounded; null when the log shows no loader error.
 */
export function fabricFailureMessage(summary: FabricLogSummary): string | null {
  let best: FabricLogError | null = null
  for (const error of summary.errors) if (best === null || RANK[error.kind] < RANK[best.kind]) best = error
  if (best === null) return null
  const message = best.message.trim()
  return message.length <= FABRIC_FAILURE_MESSAGE_MAX ? message : `${message.slice(0, FABRIC_FAILURE_MESSAGE_MAX - 1)}…`
}

// ---------------------------------------------------------------------------------------------
// The tail for "Copy diagnostics"

/** Messages of the loader that name neither Fabric nor Mixin (ModResolver, FabricLoaderImpl). */
const LOADER_MESSAGES = [
  MODS_LINE,
  /^Mod resolution failed$/,
  /^Immediate reason: /,
  /^Reason: /,
  /^Fix: add /,
  /^No fix\?$/,
  /^Warnings were found!/,
  /^(?:Versions|Dependencies) overridden for /,
  /^Incompatible mods found!$/,
  /^A mod crashed on startup!$/,
]
const MATTERS = /fabric|mixin/i
/** The first line of an exception: a class name ending in Exception or Error, maybe after "Caused by: ". */
const EXCEPTION =
  /^(?:Caused by: |\s+Suppressed: )?(?:[A-Za-z_$][\w$]*[./])+[A-Za-z_$][\w$]*(?:Exception|Error|Throwable)\b/
/** Frames kept of one stack trace in a row. */
const FRAMES_KEPT = 10
/** A longer line is cut: a diagnostics text stays readable. */
const LINE_MAX = 2000

function matters(entry: Entry): boolean {
  if (isError(entry)) return true
  if (MATTERS.test(entry.message)) return true
  if (entry.level !== null && LOADER_MESSAGES.some((pattern) => pattern.test(entry.message))) return true
  return entry.lines.some((line) => EXCEPTION.test(line))
}

function bounded(line: string): string {
  return line.length <= LINE_MAX ? line : `${line.slice(0, LINE_MAX)}…`
}

/** An entry's lines, each run of stack frames cut to its first FRAMES_KEPT. */
function trimmedLines(entry: Entry): string[] {
  const out: string[] = []
  let run = 0
  let cut = 0
  const flush = () => {
    if (cut > 0) out.push(`\t[Cubefolio: ${String(cut)} more lines of this stack trace left out]`)
    cut = 0
    run = 0
  }
  for (const line of entry.lines) {
    if (FRAME.test(line)) {
      run++
      if (run > FRAMES_KEPT) {
        cut++
        continue
      }
    } else flush()
    out.push(bounded(line))
  }
  flush()
  return out
}

/**
 * The last lines of a game log that matter for "Copy diagnostics" (D-227): the entries that name Fabric
 * or Mixin, the loader's resolution messages, ERROR and FATAL entries and every entry that carries an
 * exception, each stack trace cut after 10 frames and each line after 2000 characters. At most
 * `maxLines` lines of the log, after one line that says how many earlier ones were left out; '' when
 * nothing matters.
 */
export function fabricLogTail(text: string, maxLines: number): string {
  const kept: string[] = []
  for (const entry of entriesOf(text)) if (matters(entry)) kept.push(...trimmedLines(entry))
  const limit = Math.max(0, Math.floor(maxLines))
  if (kept.length <= limit) return kept.join('\n')
  const left = kept.length - limit
  return [`[Cubefolio: ${String(left)} earlier lines left out]`, ...kept.slice(left)].join('\n')
}

// ---------------------------------------------------------------------------------------------
// Reading a log

/** How much of the end of a game log is read for its loader errors and its tail. */
export const FABRIC_LOG_TAIL_BYTES = 512 * 1024

/**
 * The end of a log file, at most `maxBytes` bytes, as UTF-8; a line cut by the start is left out. Throws
 * the file system's error (ENOENT when there is no log).
 */
export async function readLogTail(file: string, maxBytes: number = FABRIC_LOG_TAIL_BYTES): Promise<string> {
  const handle = await open(file, 'r')
  try {
    const { size } = await handle.stat()
    // One byte more than asked: it says whether the first line read starts a line.
    const start = Math.max(0, size - Math.max(0, maxBytes) - 1)
    const buffer = Buffer.alloc(size - start)
    let read = 0
    while (read < buffer.length) {
      const { bytesRead } = await handle.read(buffer, read, buffer.length - read, start + read)
      if (bytesRead === 0) break
      read += bytesRead
    }
    const text = buffer.subarray(0, read).toString('utf8')
    if (start === 0) return text
    const cut = text.indexOf('\n')
    return cut < 0 ? '' : text.slice(cut + 1)
  } finally {
    await handle.close()
  }
}
