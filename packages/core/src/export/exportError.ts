// The one error of the export module: a code of EXPORT_PROBLEM_CODES and the problems found, each
// with at most 50 element keys and the count of every element concerned.
import type { ExportProblem, ExportProblemCode } from '@mas/contracts'

/** Keys an ExportProblem lists at most; `count` gives the total. */
export const MAX_PROBLEM_KEYS = 50

/** A problem of an export: `keys` cut to MAX_PROBLEM_KEYS, `count` the number of keys given. */
export function exportProblem(code: ExportProblemCode, message: string, keys: readonly string[] = []): ExportProblem {
  return { code, message, keys: keys.slice(0, MAX_PROBLEM_KEYS), count: keys.length }
}

export class ExportError extends Error {
  readonly code: ExportProblemCode
  /** At least one; problems[0].code === code. */
  readonly problems: readonly ExportProblem[]

  constructor(problems: ExportProblem | readonly ExportProblem[], options?: ErrorOptions) {
    const list: readonly ExportProblem[] = Array.isArray(problems) ? problems : [problems as ExportProblem]
    const first = list[0]
    if (first === undefined) throw new RangeError('an ExportError needs at least one problem')
    super(list.map((problem) => problem.message).join('\n'), options)
    this.name = 'ExportError'
    this.code = first.code
    this.problems = list
  }
}
