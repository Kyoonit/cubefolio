// METADATA/history.json (docs/ASSET_FORMAT.md, A.6): one line per operation on a collection, oldest
// first. Pure: the new history is written by the transaction of the operation (transaction.ts).
import {
  FILE_FORMATS,
  type History,
  type HistoryEntry,
  HistoryEntrySchema,
  HistorySchema,
  isNewerMinor,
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
