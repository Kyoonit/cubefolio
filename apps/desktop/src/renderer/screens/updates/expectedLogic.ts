// Failures acknowledged as expected (D-248), for the window: which failures of a list the collection
// acknowledged (same element, same code), the groups of one code the owner can acknowledge at once, and
// the counts said together everywhere a collection's failures are shown: the new failures first,
// counted as failures, then the expected ones, counted apart and never left out (I-8).
import { type ExpectedFailure, expectedFailureLookup, splitFailures } from '@mas/contracts'

export interface ShownFailure {
  readonly key: string
  readonly code: string
  readonly message: string
}

export interface FailureSplit<T extends ShownFailure> {
  /** The failures the collection did not acknowledge, in their order: counted as failures. */
  readonly fresh: readonly T[]
  /** The failures acknowledged as expected for their code, in their order: counted apart. */
  readonly expected: readonly T[]
}

/** The failures of a list split by the collection's acknowledgements (none: all are new). */
export function splitShown<T extends ShownFailure>(
  failures: readonly T[],
  acknowledged: readonly ExpectedFailure[],
): FailureSplit<T> {
  return splitFailures(failures, expectedFailureLookup(acknowledged))
}

export interface CodeGroup {
  readonly code: string
  readonly failures: readonly ShownFailure[]
}

/** The new failures grouped by code, largest group first, then by code; only groups of two or more. */
export function codeGroups(failures: readonly ShownFailure[]): CodeGroup[] {
  const groups = new Map<string, ShownFailure[]>()
  for (const failure of failures) {
    const group = groups.get(failure.code)
    if (group === undefined) groups.set(failure.code, [failure])
    else group.push(failure)
  }
  return [...groups.entries()]
    .filter(([, members]) => members.length > 1)
    .map(([code, members]) => ({ code, failures: members }))
    .sort((a, b) => b.failures.length - a.failures.length || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0))
}

/** The code shared by the failures of a change, or null when they have several. */
export function sharedCode(failures: readonly ShownFailure[]): string | null {
  const codes = new Set(failures.map((failure) => failure.code))
  return codes.size === 1 ? (failures[0]?.code ?? null) : null
}

/** The acknowledgements whose element is in a list of keys (those no longer used, for instance). */
export function acknowledgementsOf(
  keys: readonly string[],
  acknowledged: readonly ExpectedFailure[],
): ExpectedFailure[] {
  const wanted = new Set(keys)
  return acknowledged.filter((failure) => wanted.has(failure.key))
}
