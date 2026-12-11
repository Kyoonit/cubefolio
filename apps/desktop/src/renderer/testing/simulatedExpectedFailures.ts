// Failures acknowledged as expected in the simulated world (D-248), as core/workflows/expectedFailures.ts
// does them: only a failure the collection shows (its waiting preview, then its last integration report)
// with the same code, one acknowledgement per element (another code replaces it), a frozen collection
// refuses, and the change is all or nothing.
import { type ExpectedFailure } from '@mas/contracts'
import { SimError } from './simulatedErrors.ts'
import { force, isoSecond, planOf, type SimCollection } from './simulatedWorld.ts'

interface Shown {
  readonly code: string
  readonly minecraftVersion: string
}

/** The failures the collection shows: those of its waiting preview, then those of its last integration. */
function shownFailures(collection: SimCollection): Map<string, Shown> {
  const shown = new Map<string, Shown>()
  if (collection.staged !== null) {
    const plan = planOf(collection.staged)
    for (const entry of plan.entries) {
      if (entry.class === 'failed' && entry.failure !== null) {
        shown.set(entry.key, { code: entry.failure.code, minecraftVersion: plan.version })
      }
    }
  }
  const reportId = collection.lastGeneration?.report.replace(/^REPORTS\//, '').replace(/\.json$/, '') ?? null
  const report = collection.reports.find((item) => item.id === reportId)
  if (report?.body !== undefined && report.body !== null) {
    for (const failure of force(report.body).lists.failed) {
      if (!shown.has(failure.key)) shown.set(failure.key, { code: failure.code, minecraftVersion: report.to })
    }
  }
  return shown
}

function refuseFrozen(collection: SimCollection): void {
  if (collection.frozen) {
    throw new SimError(
      'frozen',
      `The collection "${collection.id}" is frozen: its expected failures can no longer change.`,
    )
  }
}

export function expectFailures(
  collection: SimCollection,
  failures: readonly { readonly key: string; readonly code: string }[],
  now: Date,
): number {
  refuseFrozen(collection)
  const shown = shownFailures(collection)
  for (const failure of failures) {
    const found = shown.get(failure.key)
    if (found?.code !== failure.code) {
      throw new SimError(
        'not-found',
        `"${failure.key}" is not a failure "${failure.code}" of the collection "${collection.id}": nothing was changed.`,
      )
    }
  }
  const current: ExpectedFailure[] = [...(collection.expectedFailures ?? [])]
  let changed = 0
  for (const failure of failures) {
    const found = shown.get(failure.key)
    if (found === undefined) continue
    const index = current.findIndex((item) => item.key === failure.key)
    if (index >= 0 && current[index]?.code === failure.code) continue
    const next: ExpectedFailure = {
      key: failure.key,
      code: failure.code,
      minecraftVersion: found.minecraftVersion,
      at: isoSecond(now),
    }
    if (index >= 0) current[index] = next
    else current.push(next)
    changed += 1
  }
  collection.expectedFailures = current
  return changed
}

export function unexpectFailures(collection: SimCollection, keys: readonly string[]): number {
  refuseFrozen(collection)
  const current = collection.expectedFailures ?? []
  const missing = keys.find((key) => !current.some((item) => item.key === key))
  if (missing !== undefined) {
    throw new SimError('not-found', `"${missing}" is not acknowledged as an expected failure: nothing was changed.`)
  }
  const removed = new Set(keys)
  collection.expectedFailures = current.filter((item) => !removed.has(item.key))
  return removed.size
}
