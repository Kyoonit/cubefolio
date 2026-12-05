// D-239 (wave U7): for each rendering line of the recent history, the `environment` lines written since
// the previous rendering line of the whole history. A view over the existing lines: no format change.
import type { HistoryEntry } from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import { historyEnvironmentChanges, isRenderingLine } from '../../src/library/history.ts'

let minute = 0
function line(operation: HistoryEntry['operation'], summaryCode?: string): HistoryEntry {
  minute += 1
  return {
    at: `2026-12-05T10:${String(minute).padStart(2, '0')}:00Z`,
    operation,
    revision: minute,
    minecraftVersion: '1.21.4',
    report: null,
    summary: `${operation} line`,
    ...(summaryCode === undefined ? {} : { summaryCode }),
  }
}

describe('isRenderingLine', () => {
  it('uses the summary code, and the operation for a 1.0 line without code', () => {
    expect(isRenderingLine(line('generation', 'generation'))).toBe(true)
    expect(isRenderingLine(line('preview', 'preview'))).toBe(true)
    expect(isRenderingLine(line('regeneration', 'regeneration'))).toBe(true)
    expect(isRenderingLine(line('generation'))).toBe(true)
    expect(isRenderingLine(line('regeneration'))).toBe(true)
    expect(isRenderingLine(line('integration', 'integration'))).toBe(false)
    expect(isRenderingLine(line('environment', 'environment'))).toBe(false)
    expect(isRenderingLine(line('discard'))).toBe(false)
    // A code this version does not know: not a rendering line, whatever the operation.
    expect(isRenderingLine(line('generation', 'something-later'))).toBe(false)
  })
})

describe('historyEnvironmentChanges', () => {
  it('gives the environment lines since the previous rendering line, for the recent rendering lines only', () => {
    const env1 = line('environment', 'environment')
    const gen1 = line('generation', 'generation')
    const integ = line('integration', 'integration')
    const env2 = line('environment', 'environment')
    const env3 = line('environment', 'environment')
    const prev = line('preview', 'preview')
    const gen2 = line('generation') // a 1.0 line, no change since prev
    const env4 = line('environment', 'environment')
    const regen = line('regeneration', 'regeneration')
    const env5 = line('environment', 'environment') // after the last rendering line: named by none
    const all = [env1, gen1, integ, env2, env3, prev, gen2, env4, regen, env5]

    expect(historyEnvironmentChanges(all, all.length)).toEqual([
      { at: gen1.at, revision: gen1.revision, changes: [env1] },
      { at: prev.at, revision: prev.revision, changes: [env2, env3] },
      { at: regen.at, revision: regen.revision, changes: [env4] },
    ])
    // Only `recent` lines are named, but their changes look back into the whole history.
    // gen2 is recent but nothing changed since prev: left out.
    expect(historyEnvironmentChanges(all, 4)).toEqual([{ at: regen.at, revision: regen.revision, changes: [env4] }])
    expect(historyEnvironmentChanges(all, 6).map((entry) => entry.revision)).toEqual([prev.revision, regen.revision])
    expect(historyEnvironmentChanges(all, 0)).toEqual([])
  })

  it('looks back past the recent window for the changes of its first rendering line', () => {
    const env = line('environment', 'environment')
    const others = Array.from({ length: 12 }, () => line('integration', 'integration'))
    const gen = line('generation', 'generation')
    const all = [env, ...others, gen]
    expect(historyEnvironmentChanges(all, 10)).toEqual([{ at: gen.at, revision: gen.revision, changes: [env] }])
  })

  it('is empty for a history without environment lines', () => {
    const all = [line('create'), line('generation', 'generation'), line('integration', 'integration')]
    expect(historyEnvironmentChanges(all, 10)).toEqual([])
    expect(historyEnvironmentChanges([], 10)).toEqual([])
  })
})
