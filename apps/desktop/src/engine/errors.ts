// Errors of the engine and their IpcError (docs/ARCHITECTURE.md, section 5). A core error keeps
// its code (LibraryError, WorkflowError: `frozen`, `stale-preview`, `locked`…); an error class
// without a usable code gets one from its name (UnsupportedVersionError → `unsupported-version`),
// so the window can translate it; anything else is `internal`. The detail carries what the error
// names (keys, versions, files) and its cause, for the "details" of the window. Wave U6A: an
// EnvironmentError has no code but a problem (`pack-missing`, `texture-packs`…), which becomes its
// code; the errors of the resource packs name the pack, the entry or the pattern in the detail. Wave
// U6B: the mod problems of an environment name the mod and every failing check (describeModCheck);
// a refused jar keeps the store's code (ModImportError, D-220) with the loader and the mod id read; a
// launch Fabric Loader refused says the loader's own sentence (`fabric-launch-refused`, D-227).
import { IpcErrorSchema, type IpcError } from '@mas/contracts/ipc'
import {
  describeModCheck,
  EnvironmentError,
  ModImportError,
  ModLayerError,
  ModRecordError,
  PackImportError,
  PackLayerError,
  PackPatternError,
  PackRecordError,
  VersionPackFormatError,
  type CrashEvidence,
} from '@mas/core'

/** A refusal of the engine itself, with a code of the contract (or a kebab-case one). */
export class EngineError extends Error {
  readonly code: string
  readonly detail: string | undefined

  constructor(code: string, message: string, detail?: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'EngineError'
    this.code = code
    this.detail = detail
  }
}

const CODE = /^[a-z][a-z0-9-]{0,63}$/
const MESSAGE_MAX = 4000
const DETAIL_MAX = 8000

/**
 * Classes whose code from the name would say less than the code of the contract. The errors of the
 * resource packs without a code of their own take the codes `mas` prints (packages/cli
 * environmentShared.ts), so that the window, the command line and the docs quote one set (wave U6A).
 */
const NAMED_CODES: Readonly<Record<string, string>> = {
  LockHeldError: 'locked',
  InstanceLockedError: 'locked',
  AbortError: 'cancelled',
  PackLayerError: 'pack-unreadable',
  VersionPackFormatError: 'version-format-unreadable',
  PackRecordError: 'pack-record-unreadable',
  // Wave U6B: the same shape for the mods.
  ModLayerError: 'mod-unreadable',
  ModRecordError: 'mod-record-unreadable',
}

/** Names that say nothing about the cause: built-in errors are defects, `internal`. */
const GENERIC_NAMES = new Set(['', 'type', 'range', 'syntax', 'reference', 'eval', 'uri', 'aggregate', 'zod'])

/** `UnsupportedVersionError` → `unsupported-version`; null for a built-in or unnamed error. */
export function codeFromName(name: string): string | null {
  const named = NAMED_CODES[name]
  if (named !== undefined) return named
  const base = name.replace(/Error$/, '')
  const kebab = base
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
    .toLowerCase()
  if (GENERIC_NAMES.has(kebab) || !CODE.test(kebab)) return null
  return kebab
}

/** The code an error carries, normalised to kebab case; null when it has none that fits. */
function ownCode(error: object): string | null {
  if (!('code' in error) || typeof error.code !== 'string') return null
  const raw = error.code
  // Node's system errors (ENOENT, EACCES…): a disk problem, not a defect; the code goes in the detail.
  if (/^E[A-Z0-9]+$/.test(raw)) return 'io-error'
  const code = raw.toLowerCase().replace(/_/g, '-')
  return CODE.test(code) ? code : null
}

function describe(value: unknown): string {
  if (value instanceof Error) return value.message === '' ? value.name : `${value.name}: ${value.message}`
  return String(value)
}

/**
 * What an error of the resource packs names (wave U6A): the version, the pack and its compatibility
 * for an environment that cannot render; the input and the entry of a refused import; the pack whose
 * layer cannot be opened, the filter pattern, the client jar, the pack record. Nothing otherwise.
 */
function packFacts(error: object): string[] {
  if (error instanceof EnvironmentError) {
    // Wave U6B: every check that is an error, in the order of the checks (errors first), one paragraph each.
    const failing = (error.modChecks?.checks ?? []).filter((check) => check.level === 'error')
    return [
      `version: ${error.version}`,
      ...(error.pack === null ? [] : [`pack: ${error.pack.name} (${error.pack.sha256})`]),
      ...(error.compatibility === null
        ? []
        : [`compatibility: ${error.compatibility.verdict}, ${error.compatibility.reason}`]),
      // An update to a newer version meets it too (D-216): the acceptance is a standing permission.
      ...(error.problem === 'pack-not-accepted'
        ? ['accept it: Environment of the collection, Resource packs, then render again']
        : []),
      ...(error.mod === null ? [] : [`mod: ${error.mod.name} (${error.mod.sha256})`]),
      ...(error.problem === 'mod-not-approved'
        ? ['approve it: Environment of the collection, Mods, then confirm the environment again']
        : []),
      ...failing.map((check) => `check ${check.code}: ${describeModCheck(check)}`),
    ]
  }
  if (error instanceof ModImportError) {
    // `file` and `detail` are fields of the error: detailOf adds them.
    return [
      ...(error.loader === null ? [] : [`loader: ${error.loader}`]),
      ...(error.modId === null ? [] : [`mod id: ${error.modId}`]),
    ]
  }
  if (error instanceof ModLayerError) return [`mod: ${error.modName} (${error.sha256})`]
  if (error instanceof ModRecordError) return [`mod: ${error.sha256}`]
  if (error instanceof PackImportError) {
    return [
      `input: ${error.input}`,
      ...(error.entry === null ? [] : [`entry: ${error.entry}`]),
      ...(error.metadata === null || error.metadata.field === null
        ? []
        : [`pack.mcmeta field: ${error.metadata.field}`]),
    ]
  }
  if (error instanceof PackLayerError) return [`pack: ${error.packName} (${error.sha256})`]
  if (error instanceof PackPatternError) return [`pattern: ${error.pattern}`]
  if (error instanceof VersionPackFormatError) return [`version: ${error.version}`, `client jar: ${error.clientJar}`]
  if (error instanceof PackRecordError) return [`pack: ${error.sha256}`]
  return []
}

/** What an error names, one fact per line: its details, its file, its system code, its cause. */
function detailOf(error: object): string | undefined {
  const lines: string[] = [...packFacts(error)]
  if ('detail' in error && typeof error.detail === 'string' && error.detail !== '') lines.push(error.detail)
  if ('details' in error && Array.isArray(error.details)) {
    const details = error.details.filter((item): item is string => typeof item === 'string')
    if (details.length > 0) lines.push(details.join(', '))
  }
  for (const field of ['path', 'file', 'lockPath'] as const) {
    if (field in error) {
      const value = (error as Record<string, unknown>)[field]
      if (typeof value === 'string' && value !== '') lines.push(`${field}: ${value}`)
    }
  }
  if (
    'code' in error &&
    (typeof error.code === 'number' || (typeof error.code === 'string' && /^E[A-Z0-9]+$/.test(error.code)))
  ) {
    lines.push(`code: ${String(error.code)}`)
  }
  if ('cause' in error && error.cause !== undefined) lines.push(`cause: ${describe(error.cause)}`)
  return lines.length === 0 ? undefined : lines.join('\n').slice(0, DETAIL_MAX)
}

/** What one game operation learns of the launches Fabric Loader refused (D-227). */
export interface LaunchRefusals {
  /** Given to prepareGame (PrepareGameRequest.onLaunchRefused). */
  readonly onLaunchRefused: (crash: CrashEvidence) => void
  /**
   * The error the operation ends with: `fabric-launch-refused` with the loader's own sentence when a
   * launch of this operation was refused by Fabric Loader (the workflow only says the session failed),
   * the error itself otherwise. A cancellation stays a cancellation.
   */
  explain(error: unknown): unknown
}

/**
 * Wave U6B (D-227): a game that Fabric Loader refuses to start (a dependency missing, a mod breaking
 * another…) exits before the agent says hello, and the workflow ends with `render-failed` naming the
 * session. The crash evidence of that session (`fabric-loader`: the loader's sentence, read from the
 * instance's logs/latest.log by minecraft/gameProcess.ts) is the cause the user can act on.
 */
export function launchRefusals(version: string): LaunchRefusals {
  let refused: CrashEvidence | null = null
  return {
    onLaunchRefused: (crash) => {
      refused = crash
    },
    explain(error) {
      if (refused === null) return error
      if (error instanceof Error && (error.name === 'AbortError' || ownCode(error) === 'cancelled')) return error
      return new EngineError(
        'fabric-launch-refused',
        `Fabric Loader refused to start Minecraft ${version} with the mods of the collection: ${refused.summary}`,
        refused.file === null ? undefined : `log: ${refused.file}`,
        { cause: error },
      )
    },
  }
}

/** The IpcError of anything thrown, `fallback` when nothing better is known. */
export function ipcErrorOf(error: unknown, fallback = 'internal'): IpcError {
  if (typeof error !== 'object' || error === null) {
    return { code: fallback, message: (String(error) || 'unknown error').slice(0, MESSAGE_MAX) }
  }
  const name = error instanceof Error ? error.name : ''
  // An environment that cannot render says why by its problem, the code the window translates.
  const problem = error instanceof EnvironmentError ? error.problem : null
  const code = problem ?? ownCode(error) ?? codeFromName(name) ?? fallback
  const text = error instanceof Error && error.message !== '' ? error.message : name || 'unknown error'
  const detail = detailOf(error)
  const parsed = IpcErrorSchema.safeParse({
    code,
    message: text.slice(0, MESSAGE_MAX),
    ...(detail === undefined ? {} : { detail }),
  })
  return parsed.success ? parsed.data : { code: fallback, message: text.slice(0, MESSAGE_MAX) }
}
