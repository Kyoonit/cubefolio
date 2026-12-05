// The explorer's speed on 20,000 elements (wave U7, D-240): building the search index and a search
// with filters of every kind and a text stay under budgets measured on the maintainer's PC (Windows 10,
// Node 24) with a wide margin (D-240 records the measures). A synthetic index: six namespaces, two packs,
// two mods, the game and elements drawn by code, three versions.
import { describe, expect, it } from 'vitest'
import { buildSearchIndex, type SearchQuery } from '../../src/library/search.ts'
import { historyOf, indexOf, MOD_GEMS, SOURCES, syntheticSpecs } from './searchFixture.ts'

const SIZE = 20_000
/**
 * Budgets, on the median of several runs after a warm-up, so that a run disturbed by the rest of the
 * machine (the whole unit suite in parallel) does not fail the test: measured 118 to 155 ms to build
 * (the code before the wave: 96 to 137 ms) and 1.4 to 2.4 ms a search on 5 December 2026, so about
 * thirteen and forty times the measure. They catch an order of magnitude lost, not a few per cent.
 */
const BUILD_BUDGET_MS = 2000
const QUERY_BUDGET_MS = 100
/** The tests' own time limit: the suite's default (5 s) is too short under load. */
const TIMEOUT_MS = 120_000

const index = indexOf(syntheticSpecs(SIZE), { sources: SOURCES })
const history = historyOf(['1.21.2', '1.21.3', '1.21.4'])
const environment = {
  namespaceOwners: new Map([
    ['u7_gems', MOD_GEMS],
    ['u7_tools', 'd'.repeat(64)],
  ]),
}

/** The median of `runs` timings after one warm-up run, in milliseconds, and the last value. */
function median<T>(runs: number, task: () => T): { ms: number; value: T } {
  let value = task()
  const times: number[] = []
  for (let run = 0; run < runs; run++) {
    const started = performance.now()
    value = task()
    times.push(performance.now() - started)
  }
  times.sort((a, b) => a - b)
  return { ms: times[Math.floor(times.length / 2)] ?? Number.POSITIVE_INFINITY, value }
}

const filtered: SearchQuery = {
  text: 'ruby',
  language: 'en',
  filters: {
    namespaces: ['minecraft', 'u7_gems'],
    sourceKinds: ['resource-pack', 'mod', 'game'],
    mods: [MOD_GEMS],
    renderedWith: ['1.21.3', '1.21.4'],
    types: ['item'],
  },
  group: true,
  sort: 'name',
  offset: 0,
  limit: 200,
}

describe(`the explorer on ${String(SIZE)} elements`, () => {
  it(
    'builds its search index within the budget',
    () => {
      const { ms, value } = median(5, () => buildSearchIndex(index, history, environment))
      console.info(`build ${String(SIZE)}: ${ms.toFixed(1)} ms`)
      expect(value.size).toBe(SIZE)
      expect(value.facets.namespaces.reduce((sum, facet) => sum + facet.count, 0)).toBe(SIZE)
      expect(ms).toBeLessThan(BUILD_BUDGET_MS)
    },
    TIMEOUT_MS,
  )

  it(
    'answers a search with filters and a text within the budget',
    () => {
      const search = buildSearchIndex(index, history, environment)
      const { ms, value } = median(7, () => search.search(filtered))
      const typo = median(7, () => search.search({ ...filtered, text: 'saphire lantern' }))
      const all = median(7, () => search.search({ ...filtered, text: '', filters: {}, group: false, sort: 'game' }))
      console.info(
        `query ${String(SIZE)}: filtered+text ${ms.toFixed(2)} ms (${String(value.total)} found), ` +
          `typo ${typo.ms.toFixed(2)} ms (${String(typo.value.total)}), everything ${all.ms.toFixed(2)} ms`,
      )
      expect(value.total).toBeGreaterThan(0)
      expect(value.items.every((item) => item.type === 'item')).toBe(true)
      expect(typo.value.corrected).toContainEqual({ typed: 'saphire', matched: 'sapphire' })
      expect(all.value.total).toBe(SIZE)
      expect(ms).toBeLessThan(QUERY_BUDGET_MS)
      expect(typo.ms).toBeLessThan(QUERY_BUDGET_MS)
      expect(all.ms).toBeLessThan(QUERY_BUDGET_MS)
    },
    TIMEOUT_MS,
  )
})
