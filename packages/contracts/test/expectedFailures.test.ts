// D-248: the failures the owner acknowledged as expected in a collection. The file's schema, and the
// rule every screen, report and command applies: an acknowledgement holds for the same element key
// and the same failure code; an element that fails with another code is a new failure again, and one
// that renders no longer uses its acknowledgement, which stays until the owner takes it back.
import { describe, expect, it } from 'vitest'
import {
  ExpectedFailuresSchema,
  expectedFailureLookup,
  FILE_FORMATS,
  isExpectedFailure,
  LibraryReportSchema,
  METADATA_FILES,
  noLongerExpected,
  reportFormatVersion,
  splitFailures,
  type LibraryReport,
} from '../src/index.ts'

const AIR = 'inventory/minecraft:air'
const BUBBLES = 'inventory/minecraft:bubble_column'
const LIGHT = 'inventory/minecraft:light'

const file = (failures: unknown[]) => ({
  format: 'mas.expected-failures',
  formatVersion: '1.0',
  failures,
})

const ack = (key: string, code: string) => ({ key, code, minecraftVersion: '26.4', at: '2026-12-11T10:00:00.000Z' })

describe('METADATA/expected-failures.json', () => {
  it('is a file of METADATA/ with its own format', () => {
    expect(METADATA_FILES.expectedFailures).toBe('expected-failures.json')
    expect(FILE_FORMATS.expectedFailures).toEqual({ format: 'mas.expected-failures', version: '1.0' })
  })

  it('keeps one acknowledgement per element, with its code, its version and its date', () => {
    expect(
      ExpectedFailuresSchema.parse(file([ack(AIR, 'empty_render'), ack(BUBBLES, 'unsupported')])).failures,
    ).toHaveLength(2)
    expect(ExpectedFailuresSchema.safeParse(file([ack(AIR, 'empty_render'), ack(AIR, 'unsupported')])).success).toBe(
      false,
    )
    expect(ExpectedFailuresSchema.safeParse(file([ack('not a key', 'empty_render')])).success).toBe(false)
    expect(ExpectedFailuresSchema.safeParse(file([ack(AIR, 'Empty Render')])).success).toBe(false)
    expect(ExpectedFailuresSchema.safeParse({ ...file([]), formatVersion: '2.0' }).success).toBe(false)
  })
})

describe('matching an acknowledgement', () => {
  const expected = expectedFailureLookup([ack(AIR, 'empty_render'), ack(BUBBLES, 'unsupported')])

  it('holds for the same key and the same code only', () => {
    expect(isExpectedFailure(expected, { key: AIR, code: 'empty_render' })).toBe(true)
    expect(isExpectedFailure(expected, { key: AIR, code: 'game_error' })).toBe(false)
    expect(isExpectedFailure(expected, { key: LIGHT, code: 'empty_render' })).toBe(false)
  })

  it('splits failures into new ones first and expected ones, keeping their order and fields', () => {
    const failures = [
      { key: LIGHT, code: 'empty_render', message: 'drew nothing' },
      { key: AIR, code: 'empty_render', message: 'drew nothing' },
      { key: BUBBLES, code: 'game_error', message: 'crashed' },
    ]
    const split = splitFailures(failures, expected)
    expect(split.fresh.map((failure) => failure.key)).toEqual([LIGHT, BUBBLES])
    expect(split.expected).toEqual([{ key: AIR, code: 'empty_render', message: 'drew nothing' }])
    expect(splitFailures(failures, []).fresh).toHaveLength(3)
  })

  it('names the acknowledgements whose element rendered in a plan: no longer used, never removed', () => {
    const entries = [
      { key: AIR, class: 'failed', toRender: true },
      { key: BUBBLES, class: 'new', toRender: true },
      { key: LIGHT, class: 'unchanged', toRender: false },
    ] as const
    expect(noLongerExpected([ack(AIR, 'empty_render'), ack(BUBBLES, 'unsupported'), ack(LIGHT, 'x')], entries)).toEqual(
      [BUBBLES],
    )
  })
})

describe('a report that tells expected failures (mas.report 1.1)', () => {
  const report = (failed: LibraryReport['lists']['failed'], extra: Partial<LibraryReport['lists']> = {}) =>
    ({
      format: 'mas.report',
      formatVersion: '1.1',
      id: '20261211-100000-preview-26.4',
      kind: 'preview',
      collection: { id: 'vanilla', name: 'Vanilla', kind: 'current', revision: 3 },
      versions: { from: '26.3', to: '26.4' },
      generator: { name: 'Cubefolio', version: '1.0.0' },
      startedAt: '2026-12-11T10:00:00.000Z',
      finishedAt: '2026-12-11T10:01:00.000Z',
      durations: { totalMs: 60000, enumerationMs: null, renderMs: null, compareMs: null, integrationMs: null },
      plan: null,
      journal: null,
      counts: {
        total: failed.length,
        rendered: failed.length,
        new: 0,
        updated: 0,
        unchangedByFingerprint: 0,
        unchangedByComparison: 0,
        removed: 0,
        failed: failed.length,
        accepted: 0,
        rejected: 0,
      },
      lists: { new: [], updated: [], removed: [], failed, accepted: [], rejected: [], ...extra },
      controlSample: null,
      alerts: [],
      verification: null,
      categoryOverrides: [],
    }) satisfies LibraryReport

  it('marks each expected failure and lists the acknowledgements no longer used', () => {
    const parsed = LibraryReportSchema.parse(
      report([{ key: AIR, code: 'empty_render', message: 'drew nothing', expected: true }], {
        noLongerExpected: [BUBBLES],
      }),
    )
    expect(parsed.lists.failed[0]?.expected).toBe(true)
    expect(reportFormatVersion(parsed)).toBe('1.1')
  })

  it('stays 1.0 when it has nothing to tell about expected failures', () => {
    expect(reportFormatVersion(report([{ key: AIR, code: 'empty_render', message: 'drew nothing' }]))).toBe('1.0')
    expect(reportFormatVersion(report([], { noLongerExpected: [] }))).toBe('1.0')
  })
})
