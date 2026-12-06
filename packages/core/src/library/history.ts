// METADATA/history.json (docs/ASSET_FORMAT.md, A.6): one line per operation on a collection, oldest
// first. Pure: the new history is written by the transaction of the operation (transaction.ts).
import {
  FILE_FORMATS,
  type History,
  type HistoryEntry,
  HistoryEntrySchema,
  HistorySchema,
  isNewerMinor,
  type ModRef,
  type ResourcePackRef,
} from '@mas/contracts'

/** A history this version must not rewrite: a later minor whose fields it would lose (A.6). */
export class NewerHistoryError extends Error {
  readonly foundVersion: string

  constructor(foundVersion: string) {
    super(
      `history.json is mas.history ${foundVersion}, newer than the ${FILE_FORMATS.history.version} this version writes: ` +
        'rewriting it would lose its fields. Update Cubefolio.',
    )
    this.name = 'NewerHistoryError'
    this.foundVersion = foundVersion
  }
}

/**
 * A new history with `entry` appended (null: the first line of a new history). The input is not
 * changed. Throws a ZodError for an invalid entry or history, a NewerHistoryError for a history of a
 * later minor.
 */
export function appendHistory(history: History | null, entry: HistoryEntry): History {
  const line = HistoryEntrySchema.parse(entry)
  if (history === null) {
    return { format: FILE_FORMATS.history.format, formatVersion: FILE_FORMATS.history.version, operations: [line] }
  }
  if (isNewerMinor(history.formatVersion, 'history')) throw new NewerHistoryError(history.formatVersion)
  const current = HistorySchema.parse(history)
  // The file is written in the version this studio writes: an older minor's lines are valid lines
  // of it, and a line of this version may carry what the older one did not have (1.1: summaryCode).
  return {
    format: current.format,
    formatVersion: FILE_FORMATS.history.version,
    operations: [...current.operations.map((operation) => ({ ...operation })), line],
  }
}

/** Summary codes (and, for a 1.0 line without code, operations) of the lines that rendered images. */
const RENDERING_LINES: ReadonlySet<string> = new Set(['generation', 'preview', 'regeneration'])

/**
 * True for a line that rendered images (wave U7, D-239): its summary code is `generation`, `preview` or
 * `regeneration`; a 1.0 line without code is judged by its operation. A code this version does not know
 * is not a rendering line.
 */
export function isRenderingLine(entry: Pick<HistoryEntry, 'operation' | 'summaryCode'>): boolean {
  return RENDERING_LINES.has(entry.summaryCode ?? entry.operation)
}

/** One rendering line of `recent` and the `environment` lines written since the previous rendering line. */
export interface HistoryEnvironmentChange {
  readonly at: string
  readonly revision: number
  readonly changes: HistoryEntry[]
}

/**
 * `history.environmentChanges` of `mas collection show` (wave U7, D-239): for each rendering line among
 * the last `recent` lines of `operations` (oldest first), the `environment` lines written since the
 * previous rendering line of the whole history, oldest first. A rendering line with no change is left
 * out. Pure; the history is not changed.
 */
export function historyEnvironmentChanges(
  operations: readonly HistoryEntry[],
  recent: number,
): HistoryEnvironmentChange[] {
  const firstRecent = Math.max(0, operations.length - Math.max(0, recent))
  const result: HistoryEnvironmentChange[] = []
  let pending: HistoryEntry[] = []
  operations.forEach((entry, position) => {
    if (entry.operation === 'environment') {
      pending.push(entry)
      return
    }
    if (!isRenderingLine(entry)) return
    if (position >= firstRecent && pending.length > 0) {
      result.push({ at: entry.at, revision: entry.revision, changes: pending })
    }
    pending = []
  })
  return result
}

/**
 * True when an `environment` line follows the last `integration` line (or, without any integration,
 * when there is an `environment` line): the packs or mods changed after the images of the library were
 * rendered, so export.json could not say what they were rendered with (wave U7, D-238). Pure.
 */
export function environmentChangedSinceIntegration(operations: readonly Pick<HistoryEntry, 'operation'>[]): boolean {
  for (let position = operations.length - 1; position >= 0; position--) {
    const operation = operations[position]?.operation
    if (operation === 'integration') return false
    if (operation === 'environment') return true
  }
  return false
}

/** The params of an `environment` line (wave U6A, D-216): packs now, and the counts against the list before. */
export interface EnvironmentHistoryParams {
  readonly packs: number
  readonly added: number
  readonly removed: number
  /** Packs in both lists whose order against the others changed. */
  readonly moved: number
}

/** Length of a longest strictly increasing subsequence (patience sorting, O(n log n)). */
function longestIncreasing(values: readonly number[]): number {
  const tails: number[] = []
  for (const value of values) {
    let low = 0
    let high = tails.length
    while (low < high) {
      const middle = (low + high) >> 1
      if ((tails[middle] as number) < value) low = middle + 1
      else high = middle
    }
    tails[low] = value
  }
  return tails.length
}

/**
 * The counts of an `environment` line, packs compared by SHA-256. `moved`: the packs kept in both
 * lists that are not in a longest common order of the two (a longest increasing run of their old
 * places, taken in the new order), as the window's confirmation counts them: moving one pack to the
 * top moves one pack, not every pack it passed. An acceptance changed alone counts nowhere.
 */
export function environmentHistoryParams(
  before: readonly Pick<ResourcePackRef, 'sha256'>[],
  after: readonly Pick<ResourcePackRef, 'sha256'>[],
): EnvironmentHistoryParams {
  const oldPlace = new Map(before.map((pack, index) => [pack.sha256, index]))
  const newShas = new Set(after.map((pack) => pack.sha256))
  const kept = after.flatMap((pack) => {
    const place = oldPlace.get(pack.sha256)
    return place === undefined ? [] : [place]
  })
  return {
    packs: after.length,
    added: after.length - kept.length,
    removed: before.filter((pack) => !newShas.has(pack.sha256)).length,
    moved: kept.length - longestIncreasing(kept),
  }
}

export interface EnvironmentHistoryInput {
  readonly at: Date
  /** The collection's revision: changing the environment does not raise it. */
  readonly revision: number
  readonly minecraftVersion: string
  readonly before: readonly ResourcePackRef[]
  /** The new packs, top first. */
  readonly after: readonly ResourcePackRef[]
  /**
   * Wave U6B: the mods before and after (sets), given only when the collection has or had mods; both
   * absent, the line is the U6A one, byte for byte.
   */
  readonly modsBefore?: readonly ModRef[] | undefined
  readonly modsAfter?: readonly ModRef[] | undefined
}

/** The mod params of an `environment` line (wave U6B, D-219): mods now, added and removed (sets, by SHA-256). */
export interface EnvironmentModHistoryParams {
  readonly mods: number
  readonly modsAdded: number
  readonly modsRemoved: number
}

export function environmentModHistoryParams(
  before: readonly Pick<ModRef, 'sha256'>[],
  after: readonly Pick<ModRef, 'sha256'>[],
): EnvironmentModHistoryParams {
  const had = new Set(before.map((mod) => mod.sha256))
  const has = new Set(after.map((mod) => mod.sha256))
  return {
    mods: has.size,
    modsAdded: [...has].filter((sha) => !had.has(sha)).length,
    modsRemoved: [...had].filter((sha) => !has.has(sha)).length,
  }
}

/**
 * The history line of a change of the resource packs (D-216): operation and summary code
 * `environment`, params `packs`, `added`, `removed`, `moved`, no report (no image changes; the next
 * generation or update renders every element again). Wave U6B: with mods before or after, the params
 * add `mods`, `modsAdded`, `modsRemoved` and the summary names the mods (sorted by name).
 */
export function environmentHistoryEntry(input: EnvironmentHistoryInput): HistoryEntry {
  const params = environmentHistoryParams(input.before, input.after)
  const packs =
    input.after.length === 0 ? 'none, the game alone' : `${input.after.map((pack) => pack.name).join(', ')} (top first)`
  const withMods = input.modsBefore !== undefined || input.modsAfter !== undefined
  const modParams = withMods ? environmentModHistoryParams(input.modsBefore ?? [], input.modsAfter ?? []) : null
  const modNames = [...(input.modsAfter ?? [])].map((mod) => mod.name).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  const mods =
    modParams === null
      ? ''
      : `; mods: ${modNames.length === 0 ? 'none' : modNames.join(', ')}; ${modParams.modsAdded} added, ${modParams.modsRemoved} removed`
  return HistoryEntrySchema.parse({
    at: input.at.toISOString().replace(/\.\d{3}Z$/, 'Z'),
    operation: 'environment',
    revision: input.revision,
    minecraftVersion: input.minecraftVersion,
    report: null,
    summary: `resource packs: ${packs}; ${params.added} added, ${params.removed} removed, ${params.moved} moved${mods}`,
    summaryCode: 'environment',
    summaryParams: { ...params, ...(modParams ?? {}) },
  } satisfies HistoryEntry)
}
