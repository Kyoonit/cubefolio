// What NeoForge's FancyModLoader (FML) writes about a launch into the game's log (wave U6C, D-233): its
// version, the mods it found and why it refused to start. Read from FML's own sources (loader 3.0.45 to
// 12.0.17, NeoForge 20.6.144 to 26.3.0.119), never guessed:
// - `FMLLoader.create` (FML 10+): "Starting FancyModLoader version %s (%s in %s)";
// - `ModDiscoverer.discoverMods` (FML 4+): an INFO entry "\n     Mod List:\n\t\tName Version (Mod Id)\n\n"
//   then "\t\t<display name> <version> (<mod id>)" per file with mods;
// - `ModSorter.verifyDependencyVersions`: "Missing or unsupported mandatory dependencies:", "Unsupported
//   installed optional dependencies:" ("\tMod ID: '%s', Requested by: '%s', Expected range: '%s', Actual
//   version: '%s'") and "Incompatibilities between mods:" ("\tMod '%s' is incompatible with '%s', versions:
//   '%s'; Version found: '%s'"), all at ERROR; "Conflicts between mods:" (discouraged) is ERROR too but only
//   a warning for FML, so it is no refusal; `ModSorter.sort`: "Mod Sorting failed.\nDetected Cycles: %s";
// - `UniqueModListBuilder`: "Found duplicate mods:" and the issues' `ModLoadingIssue.toString` ("ERROR:
//   <translation key> [<args joined by "; ">]");
// - `ModLoader` (every FML): FATAL "Error during pre-loading phase: %s" (FML 4+: the issue in English,
//   `FMLTranslations.translateIssueEnglish`, with its § colour codes; FML 3: `ModLoadingIssue.toString`),
//   "Failed to initialize mod containers: %s", "Failed to validate feature bounds for mods: %s", "Failed to
//   wait for future %s, %d errors found" (mod construction);
// - `FMLModContainer`: "Failed to load class %s", "Failed to create mod instance. ModID: %s, class %s",
//   "Failed to apply mixin. Mixin Class: %s, ModID: %s", each with its exception;
// - `Entrypoint.startup` (FML 10+): ERROR "Failed to start FML: <stack trace>", whose first exception is a
//   `ModLoadingException` ("Loading errors encountered:\n\t- <issue in English, colour codes stripped>");
// - `FatalErrorReporting.reportFatalError(String)` (FML 12 with the environment variable CI): on stderr,
//   "There was a fatal startup error:" then the issues;
// - NeoForge's `CrashReportExtender.dumpModLoadingCrashReport` (FATAL "Crash report saved to %s").
// The game runs with Mojang's log4j configuration (the version's `logging.client`, which also stops FML 10+
// from installing its own): `[HH:mm:ss] [thread/LEVEL]: message`. FML's own layout `[ddMMMyyyy
// HH:mm:ss.SSS] [thread/LEVEL] [logger/marker]: message` is read too. Every other line (stack traces,
// multi-line messages, the mod list) belongs to the entry above it.

/** The kinds of FML errors read from a log. */
export const NEOFORGE_LOG_ERROR_KINDS = [
  /** fml.modloadingissue.missingdependency: a required mod is absent or out of range. */
  'missing-dependency',
  /** fml.modloadingissue.missingdependency.optional: an optional mod is present in the wrong version. */
  'optional-dependency',
  /** fml.modloadingissue.incompatiblemod: a mod declared incompatible is present. */
  'incompatible',
  /** fml.modloadingissue.duplicate_mod: one mod id in two files. */
  'duplicate-mod',
  /** fml.modloadingissue.cycle: ordering constraints that loop. */
  'dependency-cycle',
  /** fml.modloadingissue.brokenfile.*: a file that is no NeoForge mod (Forge, Fabric, not a jar…). */
  'broken-file',
  /** fml.modloadingissue.language.*: the mod wants a language loader FML does not have. */
  'language',
  /** fml.modloadingissue.dependencyloading.*: Jar-in-Jar versions that cannot be agreed. */
  'jar-in-jar',
  /** failedtoloadmodclass, "Failed to load class": classes that cannot load (a later Java…). */
  'class-loading',
  /** failedtoloadmod, "Failed to create mod instance": a mod's constructor failed. */
  'mod-crashed',
  /** mixin.*, "Failed to apply mixin". */
  'mixin',
  /** feature.missing: a feature bound (javaVersion, openGLVersion) not met. */
  'feature',
  /** Another error FML reports. */
  'loading-error',
] as const
export type NeoForgeLogErrorKind = (typeof NEOFORGE_LOG_ERROR_KINDS)[number]

export interface NeoForgeLogError {
  readonly kind: NeoForgeLogErrorKind
  /** The id of the mod the line names (the mod that has the problem), or null. */
  readonly modId: string | null
  /** FML's sentence without the log head and the colour codes: what a user is shown. */
  readonly message: string
  /** The exact lines of the log it comes from, joined with "\n". */
  readonly text: string
  /**
   * Where FML wrote it: `issue` its issue text in English (what its error screen shows), `detail` a line
   * of the sorter or of mod construction, `issue-key` an issue as its translation key (FML 3,
   * ModLoadingIssue.toString), `generic` a line that only says loading failed.
   */
  readonly source: NeoForgeLogErrorSource
}

export const NEOFORGE_LOG_ERROR_SOURCES = ['issue', 'detail', 'issue-key', 'generic'] as const
export type NeoForgeLogErrorSource = (typeof NEOFORGE_LOG_ERROR_SOURCES)[number]

export interface NeoForgeLogMod {
  readonly name: string
  readonly version: string
  readonly id: string
}

export interface NeoForgeLogSummary {
  /** "Starting FancyModLoader version 12.0.17 (CLIENT in PROD)" (FML 10+); null otherwise. */
  readonly fml: { readonly text: string; readonly version: string } | null
  /** FML's "Mod List" (FML 4+); null when it never got there. */
  readonly mods: { readonly text: string; readonly list: readonly NeoForgeLogMod[] } | null
  /** In the order of the log. */
  readonly errors: readonly NeoForgeLogError[]
  /**
   * True when the log holds a line FML or NeoForge writes only when the launch cannot go on: from then on
   * the game ends on an error screen or window that waits for a click (FML ≤ 9, 21.10, 21.11), or exits.
   */
  readonly refused: boolean
}

// ---------------------------------------------------------------------------------------------
// Entries

const LEVELS = 'TRACE|DEBUG|INFO|WARN|ERROR|FATAL'
/** Mojang's client log4j pattern `[%d{HH:mm:ss}] [%t/%level]: %msg`. */
const MOJANG_HEAD = new RegExp(`^\\[\\d{2}:\\d{2}:\\d{2}(?:[.,]\\d+)?\\] \\[[^\\]]+/(${LEVELS})\\]: (.*)$`)
/** FML's log4j2.xml pattern `[%d{ddMMMyyyy HH:mm:ss.SSS}] [%t/%level] [%logger/%markerSimpleName]: %msg`. */
const FML_HEAD = new RegExp(
  `^\\[\\d{2}[A-Za-z]{3}\\d{4} \\d{2}:\\d{2}:\\d{2}\\.\\d{3}\\] \\[[^\\]]+/(${LEVELS})\\] \\[[^\\]]*\\]: (.*)$`,
)
/** Mojang's console layout (LegacyXMLLayout) on stdout: its lines are not entries of their own. */
const XML_EVENT = /^\s*<\/?log4j:/
/** FatalErrorReporting.reportFatalError(String) of FML 12 under CI: stderr, between the console's events. */
const FATAL_STARTUP = 'There was a fatal startup error:'

interface Entry {
  /** null for lines before the first head, and for plain output lines (stderr). */
  readonly level: string | null
  readonly message: string
  readonly lines: string[]
}

function entriesOf(text: string): Entry[] {
  const entries: Entry[] = []
  let current: Entry | null = null
  const all = text.split(/\r?\n/)
  while (all.length > 0 && all[all.length - 1] === '') all.pop()
  for (const line of all) {
    const head = MOJANG_HEAD.exec(line) ?? FML_HEAD.exec(line)
    if (head !== null) {
      current = { level: head[1] ?? null, message: head[2] ?? '', lines: [line] }
      entries.push(current)
    } else if (XML_EVENT.test(line) || line.trim() === FATAL_STARTUP) {
      current = { level: null, message: line, lines: [line] }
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
/** The first line of an exception: a class name ending in Exception or Error, maybe after "Caused by: ". */
const EXCEPTION =
  /^(?:Caused by: |\s+Suppressed: )?(?:[A-Za-z_$][\w$]*[./])+[A-Za-z_$][\w$]*(?:Exception|Error|Throwable)\b/

/** Minecraft's colour codes, as FMLTranslations.stripControlCodes and reportFatalError remove them. */
const COLOUR_CODE = /§[0-9a-fk-or]/gi
const stripColours = (text: string) => text.replace(COLOUR_CODE, '')

/** Lines of one message read as one sentence: a full stop between lines that have none. */
function sentence(lines: readonly string[]): string {
  const parts = lines.map((line) => stripColours(line).trim()).filter((line) => line !== '')
  let out = ''
  for (const part of parts) {
    if (out === '') out = part
    else out += `${/[.!?:;,]$/.test(out) ? '' : '.'} ${part}`
  }
  return out
}

/** The message lines of an entry: its head message, then the lines before its exception or frames. */
function messageLines(entry: Entry): string[] {
  const out = [entry.message]
  for (const line of entry.lines.slice(1)) {
    if (FRAME.test(line) || EXCEPTION.test(line)) break
    out.push(line)
  }
  return out
}

// ---------------------------------------------------------------------------------------------
// Issues, in English or as their translation key

/** The kind of an issue by its translation key (fml.modloadingissue.*, FML 3: fml.modloading.*). */
function kindOfKey(key: string): NeoForgeLogErrorKind {
  const name = key.replace(/^fml\.(?:modloadingissue|modloading)\./, '').replace(/^fml\./, '')
  if (name === 'missingdependency') return 'missing-dependency'
  if (name === 'missingdependency.optional') return 'optional-dependency'
  if (name === 'incompatiblemod') return 'incompatible'
  if (name === 'duplicate_mod') return 'duplicate-mod'
  if (name === 'cycle') return 'dependency-cycle'
  if (name === 'brokenfile' || name.startsWith('brokenfile.')) return 'broken-file'
  if (name.startsWith('language.')) return 'language'
  if (name.startsWith('dependencyloading.')) return 'jar-in-jar'
  if (name === 'failedtoloadmodclass') return 'class-loading'
  if (name === 'failedtoloadmod') return 'mod-crashed'
  if (name.startsWith('mixin.')) return 'mixin'
  if (name === 'feature.missing') return 'feature'
  return 'loading-error'
}

/** `ModLoadingIssue.toString`: "ERROR: <key> [<args joined by "; ">]", maybe " caused by <exception>". */
const ISSUE_TO_STRING = /^(ERROR|WARNING): (fml\.[\w.]+)(?: \[(.*?)\])?(?: caused by .*)?$/

/** An issue FML printed through toString (FML 3's pre-loading lines, duplicate mods). */
function keyIssue(text: string): { kind: NeoForgeLogErrorKind; modId: string | null } | null {
  const match = ISSUE_TO_STRING.exec(text.trim())
  if (match === null) return null
  const kind = kindOfKey(match[2] ?? '')
  const args = (match[3] ?? '').split('; ')
  // missingdependency, .optional and incompatiblemod: (dependency id, requesting mod id, …), ModSorter;
  // duplicate_mod: (mod id, files), UniqueModListBuilder.
  const modId =
    kind === 'missing-dependency' || kind === 'optional-dependency' || kind === 'incompatible'
      ? (args[1] ?? null)
      : kind === 'duplicate-mod'
        ? (args[0] ?? null)
        : null
  return { kind, modId: modId === '' ? null : modId }
}

/** The kind of an issue by its English text (lang/en_us.json of FML 4 to 12), colour codes stripped. */
function englishIssue(text: string): { kind: NeoForgeLogErrorKind; modId: string | null } {
  const byMod: readonly [RegExp, NeoForgeLogErrorKind][] = [
    [/^Mod (\S+) requires /, 'missing-dependency'],
    [/^Mod (\S+) only supports /, 'optional-dependency'],
    [/^Mod (\S+) is incompatible with /, 'incompatible'],
    [/^Mod (\S+) is present in multiple files: /, 'duplicate-mod'],
    [/\(([^()\s]+)\) has class loading errors/, 'class-loading'],
    [/\(([^()\s]+)\) has failed to load correctly/, 'mod-crashed'],
    [/\(([^()\s]+)\) is missing a feature it requires to run/, 'feature'],
    [/^Mixin application of \S+ from .*\(([^()\s]+)\) has failed/, 'mixin'],
  ]
  for (const [pattern, kind] of byMod) {
    const match = pattern.exec(text)
    if (match !== null) return { kind, modId: match[1] ?? null }
  }
  const plain: readonly [RegExp, NeoForgeLogErrorKind][] = [
    [/^Detected a mod dependency cycle: /, 'dependency-cycle'],
    [
      /^File .+ (?:is not a valid mod file|is not a jar file|is for |is an? .+ (?:mod|plugin) and cannot be loaded|has an unrecognized FML mod-type|is an incompatible version of OptiFine)/,
      'broken-file',
    ],
    [/^Mod File .+ needs language provider /, 'language'],
    [/^Some mods have (?:requested conflicting versions|agreed upon an acceptable version range)/, 'jar-in-jar'],
    [/^A mixin config named /, 'mixin'],
    [/^Mixin config \S+ from .+ requests Mixin behavior version /, 'mixin'],
  ]
  for (const [pattern, kind] of plain) if (pattern.test(text)) return { kind, modId: null }
  return { kind: 'loading-error', modId: null }
}

/** One issue, in English or as toString. */
function issue(text: string): { kind: NeoForgeLogErrorKind; modId: string | null; english: boolean } {
  const byKey = keyIssue(text)
  if (byKey !== null) return { ...byKey, english: false }
  return { ...englishIssue(stripColours(text).trim()), english: true }
}

// ---------------------------------------------------------------------------------------------
// Reading a log

const FML_LINE = /^Starting FancyModLoader version (\S+) /
const MOD_LIST_TITLE = /^\s*Mod List:$/
const MOD_LINE = /^\t\t(.+) (\S+) \(([^()\s]+)\)$/

const PRE_LOADING = 'Error during pre-loading phase: '
const CONTAINERS = 'Failed to initialize mod containers: '
const FEATURES = 'Failed to validate feature bounds for mods: '
const FUTURE = /^Failed to wait for future .+, \d+ errors found$/
const START_FML = 'Failed to start FML: '
const LOADING_ERRORS = /ModLoadingException: Loading errors encountered:$/
const SORTER: ReadonlyMap<string, NeoForgeLogErrorKind> = new Map([
  ['Missing or unsupported mandatory dependencies:', 'missing-dependency'],
  ['Unsupported installed optional dependencies:', 'optional-dependency'],
  ['Incompatibilities between mods:', 'incompatible'],
])
const DEPENDENCY_LINE = /^\tMod ID: '[^']*', Requested by: '([^']*)', /
const INCOMPATIBLE_LINE = /^\tMod '([^']*)' is incompatible with '/
const DUPLICATES = 'Found duplicate mods:'
const CYCLE = 'Mod Sorting failed.'
const LOAD_CLASS = /^Failed to load class (\S+)$/
const MOD_INSTANCE = /^Failed to create mod instance\. ModID: (\S+), class /
const MIXIN_APPLY = /^Failed to apply mixin\. Mixin Class: \S+, ModID: (\S+)$/
/**
 * Mixin's MixinProcessor under FML, FATAL: a required mixin of a mod could not be applied to a game class.
 * Real trial (U6C, 21.1.268, a required @Inject into a missing method): the game exits with code 1 about a
 * second later, with no crash report; this line is the only evidence.
 */
/**
 * LanguageProviderLoader (FML 3 to 4), ERROR: a mod file asks for a language loader this FML lacks. The real
 * trial (21.1.268, loaderVersion "[99,)") logs it about 1 s after the start, the "pre-loading phase" refusal
 * only about 8 s later: reading it ends the launch sooner.
 */
const MISSING_LANGUAGE_PREFIX = 'Missing language '
const MISSING_LANGUAGE = /^Missing language \S+ (?:version \S+ )?wanted by \S/
const MIXIN_FAILED_PREFIX = 'Mixin apply for mod '
const MIXIN_FAILED = /^Mixin apply for mod (\S+) failed /

/** Reads what FancyModLoader wrote about a launch in a game log (logs/latest.log or the game's output). */
export function readNeoForgeLog(text: string): NeoForgeLogSummary {
  let fml: NeoForgeLogSummary['fml'] = null
  let mods: NeoForgeLogSummary['mods'] = null
  const errors: NeoForgeLogError[] = []
  let refused = false
  const seen = new Set<string>()
  const add = (error: NeoForgeLogError) => {
    const key = `${error.kind}\n${error.message}`
    if (seen.has(key)) return
    seen.add(key)
    errors.push(error)
  }
  /** An issue FML formatted: English text (or toString), from the entry lines it was read from. */
  const addIssue = (message: string, text: string) => {
    const read = issue(message)
    add({
      kind: read.kind,
      modId: read.modId,
      message: read.english ? stripColours(message).trim() : message.trim(),
      text,
      source: read.english ? 'issue' : 'issue-key',
    })
  }

  for (const entry of entriesOf(text)) {
    const head = entry.lines[0] ?? ''
    if (entry.level !== null) {
      const version = FML_LINE.exec(entry.message)
      if (version !== null && fml === null) fml = { text: head, version: version[1] ?? '' }
      if (entry.message === '' && MOD_LIST_TITLE.test(entry.lines[1] ?? '')) {
        const list: NeoForgeLogMod[] = []
        for (const line of entry.lines.slice(2)) {
          const mod = MOD_LINE.exec(line)
          if (mod !== null) list.push({ name: mod[1] ?? '', version: mod[2] ?? '', id: mod[3] ?? '' })
        }
        mods = { text: entry.lines.join('\n'), list }
      }
    }

    // stderr of FML 12 under CI (FatalErrorReporting.reportFatalError(String)): no log head.
    if (entry.level === null && entry.message.trim() === FATAL_STARTUP) {
      refused = true
      const lines = entry.lines.slice(1).filter((line) => line.trim() !== '')
      if (lines.length > 0) addIssue(sentence(lines), entry.lines.join('\n'))
      continue
    }
    if (!isError(entry)) continue

    if (entry.message.startsWith(PRE_LOADING)) {
      refused = true
      const lines = messageLines(entry)
      lines[0] = (lines[0] ?? '').slice(PRE_LOADING.length)
      const text = entry.lines.slice(0, lines.length).join('\n')
      // FML 4+: English; FML 3: ModLoadingIssue.toString on one line.
      addIssue(keyIssue(lines[0]) === null ? sentence(lines) : lines[0], text)
      continue
    }
    if (entry.message.startsWith(START_FML)) {
      refused = true
      const issues: string[][] = []
      let inErrors = LOADING_ERRORS.test(entry.message)
      for (const line of entry.lines.slice(1)) {
        if (!inErrors) {
          if (LOADING_ERRORS.test(line)) inErrors = true
          continue
        }
        if (line.startsWith('\t- ')) issues.push([line.slice(3)])
        else if (line.startsWith('\t  ') && issues.length > 0) issues[issues.length - 1]?.push(line.slice(3))
        else break
      }
      if (issues.length === 0) {
        add({
          kind: 'loading-error',
          modId: null,
          message: stripColours(entry.message.slice(START_FML.length)).trim(),
          text: head,
          source: 'generic',
        })
      }
      for (const lines of issues) addIssue(sentence(lines), `${head}\n\t- ${lines.join('\n\t  ')}`)
      continue
    }
    const sorter = SORTER.get(entry.message)
    if (sorter !== undefined) {
      refused = true
      for (const line of entry.lines.slice(1)) {
        const owner = (sorter === 'incompatible' ? INCOMPATIBLE_LINE : DEPENDENCY_LINE).exec(line)
        if (owner === null) continue
        add({
          kind: sorter,
          modId: owner[1] ?? null,
          message: `${entry.message} ${line.trim()}`,
          text: `${head}\n${line}`,
          source: 'detail',
        })
      }
      continue
    }
    if (entry.message === DUPLICATES) {
      refused = true
      // The issues' toString joined without a separator: one "ERROR: fml.…" each.
      const joined = entry.lines.slice(1).join('\n')
      for (const part of joined.split(/(?=(?:ERROR|WARNING): fml\.)/)) {
        const read = keyIssue(part.split('\n')[0] ?? '')
        if (read === null) continue
        add({
          kind: 'duplicate-mod',
          modId: read.modId,
          message: part.trim(),
          text: `${head}\n${part}`,
          source: 'detail',
        })
      }
      continue
    }
    if (entry.message === CYCLE) {
      refused = true
      const cycles = entry.lines.find((line) => line.startsWith('Detected Cycles: ')) ?? ''
      add({
        kind: 'dependency-cycle',
        modId: null,
        message: sentence([entry.message, cycles]),
        text: cycles === '' ? head : `${head}\n${cycles}`,
        source: 'detail',
      })
      continue
    }
    if (MISSING_LANGUAGE.test(entry.message)) {
      refused = true
      add({ kind: 'language', modId: null, message: entry.message.trim(), text: head, source: 'detail' })
      continue
    }
    const mixinFailed = entry.level === 'FATAL' ? MIXIN_FAILED.exec(entry.message) : null
    if (mixinFailed !== null) {
      refused = true
      add({
        kind: 'mixin',
        modId: mixinFailed[1] ?? null,
        message: stripColours(entry.message).trim(),
        text: head,
        source: 'detail',
      })
      continue
    }
    if (entry.message.startsWith(CONTAINERS) || entry.message.startsWith(FEATURES) || FUTURE.test(entry.message)) {
      refused = true
      add({
        kind: 'loading-error',
        modId: null,
        message: stripColours(entry.message).trim(),
        text: head,
        source: 'generic',
      })
      continue
    }
    // Details of mod construction: the FATAL "Failed to wait for future" that follows them is the refusal.
    const exception = entry.lines.slice(1).find((line) => EXCEPTION.test(line) && !FRAME.test(line))
    const withException = (said: string) => (exception === undefined ? said : `${said}: ${exception.trim()}`)
    const loadClass = LOAD_CLASS.exec(entry.message)
    if (loadClass !== null) {
      add({
        kind: 'class-loading',
        modId: null,
        message: withException(entry.message),
        text: exception === undefined ? head : `${head}\n${exception}`,
        source: 'detail',
      })
      continue
    }
    const instance = MOD_INSTANCE.exec(entry.message) ?? null
    const mixin = MIXIN_APPLY.exec(entry.message) ?? null
    if (instance !== null || mixin !== null) {
      add({
        kind: instance !== null ? 'mod-crashed' : 'mixin',
        modId: (instance ?? mixin)?.[1] ?? null,
        message: withException(entry.message),
        text: exception === undefined ? head : `${head}\n${exception}`,
        source: 'detail',
      })
    }
  }
  return { fml, mods, errors, refused }
}

/** How telling each source is for a user, the most telling first. */
const RANK: Readonly<Record<NeoForgeLogErrorSource, number>> = { issue: 0, detail: 1, 'issue-key': 2, generic: 3 }

/** The most a crash summary says (CrashEvidence.summary), in characters. */
export const NEOFORGE_FAILURE_MESSAGE_MAX = 500

/**
 * FML's own sentence for a refused launch: the first of its most telling errors (the issue text its error
 * screen shows rather than "Failed to wait for future"), bounded; null when the log shows no refusal.
 */
export function neoforgeFailureMessage(summary: NeoForgeLogSummary): string | null {
  if (!summary.refused) return null
  let best: NeoForgeLogError | null = null
  for (const error of summary.errors) if (best === null || RANK[error.source] < RANK[best.source]) best = error
  const message = (best?.message ?? 'NeoForge refused to start the game').trim()
  return message.length <= NEOFORGE_FAILURE_MESSAGE_MAX
    ? message
    : `${message.slice(0, NEOFORGE_FAILURE_MESSAGE_MAX - 1)}…`
}

// ---------------------------------------------------------------------------------------------
// The tail for "Copy diagnostics"

/** FML's messages that matter without being errors: its version, the mod list, skipped jars, warnings. */
const FML_MESSAGES = [
  FML_LINE,
  /^Skipping jar\. /,
  /^Found incompatible jar .+ Skipping\.$/,
  /^Mods loaded with \d+ warning\(s\)$/,
  /^fml\.[\w.]+ \[/,
  /^ImmediateWindowProvider not loading /,
  /^Found \d+ dependencies adding them to mods collection$/,
  /^Found \d+ mod files for modid /,
  /^Conflicts between mods:$/,
]
const MATTERS = /neoforge|fancymodloader|\bfml\b|mixin/i
const FRAMES_KEPT = 10
const LINE_MAX = 2000

function matters(entry: Entry): boolean {
  if (isError(entry)) return true
  if (entry.level === 'WARN' && MATTERS.test(entry.lines.join('\n'))) return true
  if (entry.message === '' && MOD_LIST_TITLE.test(entry.lines[1] ?? '')) return true
  if (entry.level !== null && FML_MESSAGES.some((pattern) => pattern.test(entry.message))) return true
  if (entry.level === null && entry.message.trim() === FATAL_STARTUP) return true
  if (MATTERS.test(entry.message) && entry.level !== null && entry.level !== 'DEBUG' && entry.level !== 'TRACE') {
    return true
  }
  return entry.lines.some((line) => EXCEPTION.test(line))
}

function bounded(line: string): string {
  return line.length <= LINE_MAX ? line : `${line.slice(0, LINE_MAX)}…`
}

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
 * The last lines of a game log that matter for "Copy diagnostics" (D-233), as fabricLogTail does for
 * Fabric: FML's version and mod list, skipped jars and warnings, ERROR and FATAL entries, entries naming
 * NeoForge, FML or Mixin and every entry that carries an exception, each stack trace cut after 10 frames
 * and each line after 2000 characters. At most `maxLines` lines, after one line that says how many earlier
 * ones were left out; '' when nothing matters.
 */
export function neoforgeLogTail(text: string, maxLines: number): string {
  const kept: string[] = []
  for (const entry of entriesOf(text)) if (matters(entry)) kept.push(...trimmedLines(entry))
  const limit = Math.max(0, Math.floor(maxLines))
  if (kept.length <= limit) return kept.join('\n')
  const left = kept.length - limit
  return [`[Cubefolio: ${String(left)} earlier lines left out]`, ...kept.slice(left)].join('\n')
}

/**
 * Whether new text of a log may hold a refusal line: a cheap test before readNeoForgeLog, for the watch
 * of a launch (gameProcess.ts) that reads the log as it grows.
 */
export function mayHoldNeoForgeRefusal(text: string): boolean {
  return REFUSAL_MARKERS.some((marker) => text.includes(marker))
}

const REFUSAL_MARKERS = [
  PRE_LOADING,
  CONTAINERS,
  FEATURES,
  'Failed to wait for future ',
  START_FML,
  FATAL_STARTUP,
  ...SORTER.keys(),
  DUPLICATES,
  CYCLE,
  MIXIN_FAILED_PREFIX,
  MISSING_LANGUAGE_PREFIX,
]
