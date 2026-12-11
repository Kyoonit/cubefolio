// D-248 in the window: the failures of a list split by the collection's acknowledgements (new ones
// first), the groups of one code offered at once, a render again in the studio that leaves the expected
// failures out unless asked, the result of a report whose failures were all expected, the counts of
// the waiting preview and of its integration said apart; and the simulated engine of the development
// pages, which acknowledges and takes back as the engine does.
import { type ExpectedFailure, type LibraryReport } from '@mas/contracts'
import { IPC_COMMANDS, type IpcCommandName, type IpcPayload, type IpcResult } from '@mas/contracts/ipc'
import { afterEach, describe, expect, it } from 'vitest'
import { stagedSummary } from '../../src/renderer/screens/collections/generationLogic.ts'
import { entrySummary, reportResult, resultBadge } from '../../src/renderer/screens/reports/reportsLogic.ts'
import { failureSelection } from '../../src/renderer/screens/studio/studioLogic.ts'
import {
  acknowledgementsOf,
  codeGroups,
  sharedCode,
  splitShown,
} from '../../src/renderer/screens/updates/expectedLogic.ts'
import { planCounters } from '../../src/renderer/screens/updates/updatesLogic.ts'
import { createSimulatedEngine, type SimulatedEngine } from '../../src/renderer/testing/simulatedEngine.ts'

const AIR = 'inventory/minecraft:air'
const BUBBLES = 'inventory/minecraft:bubble_column'
const VOID = 'inventory/minecraft:structure_void'

const failure = (key: string, code: string) => ({ key, code, message: `${code} for ${key}` })
const ack = (key: string, code: string): ExpectedFailure => ({
  key,
  code,
  minecraftVersion: '26.4',
  at: '2026-12-05T10:00:00Z',
})

describe('the split of failures (D-248)', () => {
  it('puts the new failures first and the acknowledged ones apart, same key and same code only', () => {
    const failures = [failure(AIR, 'empty_render'), failure(BUBBLES, 'unsupported'), failure(VOID, 'game_error')]
    const split = splitShown(failures, [ack(AIR, 'empty_render'), ack(VOID, 'empty_render')])
    expect(split.fresh.map((item) => item.key)).toEqual([BUBBLES, VOID])
    expect(split.expected.map((item) => item.key)).toEqual([AIR])
    expect(splitShown(failures, []).fresh).toHaveLength(3)
  })

  it('offers a group for a code that failed several times, largest first', () => {
    const failures = [
      failure(AIR, 'empty_render'),
      failure(BUBBLES, 'unsupported'),
      failure(VOID, 'empty_render'),
      failure('inventory/minecraft:light', 'empty_render'),
    ]
    expect(codeGroups(failures).map((group) => [group.code, group.failures.length])).toEqual([['empty_render', 3]])
    expect(sharedCode(failures)).toBeNull()
    expect(sharedCode(failures.filter((item) => item.code === 'empty_render'))).toBe('empty_render')
    expect(acknowledgementsOf([VOID], [ack(AIR, 'empty_render'), ack(VOID, 'empty_render')])).toHaveLength(1)
  })

  it('renders again in the studio only the new failures unless the expected ones are asked for', () => {
    const errors = [
      { code: 'game_error', expected: false, count: 1, items: [{ key: VOID, message: 'x' }] },
      { code: 'empty_render', expected: true, count: 2, items: [{ key: AIR, message: 'x' }] },
    ]
    expect(failureSelection(errors)).toEqual({ keys: [VOID], total: 1, expected: 2 })
    expect(failureSelection(errors, true)).toEqual({ keys: [VOID, AIR], total: 3, expected: 2 })
  })
})

describe('reports with expected failures (D-248)', () => {
  const report = (failed: LibraryReport['lists']['failed']): LibraryReport =>
    ({
      lists: { new: [], updated: [], removed: [], failed, accepted: [], rejected: [] },
      counts: null,
      verification: null,
    }) as unknown as LibraryReport

  it('has the result "expected" when every failure was acknowledged, "failures" when one is new', () => {
    expect(reportResult(report([{ ...failure(AIR, 'empty_render'), expected: true }]))).toBe('expected')
    expect(
      reportResult(report([{ ...failure(AIR, 'empty_render'), expected: true }, failure(VOID, 'game_error')])),
    ).toBe('failures')
    expect(resultBadge('expected')).toBe('info')
  })

  it('counts the expected failures apart in the list of reports', () => {
    const summary = entrySummary({
      collectionId: 'blocks',
      collectionName: 'Blocks',
      reportId: '20261205-100000-preview-26.4',
      kind: 'preview',
      startedAt: '2026-12-05T09:58:00Z',
      finishedAt: '2026-12-05T10:00:00Z',
      versions: { from: '26.3', to: '26.4' },
      result: 'failures',
      counts: {
        total: 20,
        rendered: 20,
        new: 1,
        updated: 0,
        unchangedByFingerprint: 0,
        unchangedByComparison: 2,
        removed: 0,
        failed: 17,
        accepted: 0,
        rejected: 0,
      },
      expectedFailures: 14,
      findings: null,
    })
    expect(summary).toMatchObject({ kind: 'counts', failed: 3, expected: 14 })
  })
})

describe('the simulated engine and the plan of a preview (D-248)', () => {
  let engine: SimulatedEngine | null = null
  afterEach(() => {
    engine?.dispose()
    engine = null
  })

  async function call<C extends IpcCommandName>(sim: SimulatedEngine, command: C, payload: IpcPayload<C>) {
    const envelope = await sim.invoke(command, payload)
    if (!envelope.ok) throw new Error(`${command}: ${envelope.error.code} ${envelope.error.message}`)
    return IPC_COMMANDS[command].result.parse(envelope.result) as IpcResult<C>
  }

  it('marks the acknowledged failure of the waiting preview, counts it apart, and takes it back', async () => {
    engine = createSimulatedEngine({ scenario: 'expected-failures', stepMs: 1 })
    const detail = await call(engine, 'collections.get', { id: 'large-current' })
    const plan = detail.staged?.plan
    if (plan === undefined || plan === null) throw new Error('no plan waits')
    const counters = planCounters(plan)
    expect(counters.failed).toBe(3)
    expect(counters.expectedFailed).toBe(1)
    expect(detail.expectedFailures).toHaveLength(1)
    expect(stagedSummary(detail)).toMatchObject({ failed: 3, expectedFailed: 1 })

    const fresh = plan.entries.filter((entry) => entry.class === 'failed' && entry.expected !== true)
    const first = fresh[0]
    if (first?.failure === null || first === undefined) throw new Error('no new failure')
    // Another code than the one shown is refused, nothing changes.
    const refused = await engine.invoke('collections.expectFailures', {
      id: 'large-current',
      failures: [{ key: first.key, code: 'not_this_code' }],
      confirm: true,
    })
    expect(refused.ok ? null : refused.error.code).toBe('not-found')
    const change = await call(engine, 'collections.expectFailures', {
      id: 'large-current',
      failures: [{ key: first.key, code: first.failure.code }],
      confirm: true,
    })
    expect(change.changed).toBe(1)
    const after = await call(engine, 'collections.get', { id: 'large-current' })
    expect(
      after.staged?.plan === null || after.staged?.plan === undefined ? 0 : planCounters(after.staged.plan),
    ).toMatchObject({
      expectedFailed: 2,
    })
    const undone = await call(engine, 'collections.unexpectFailures', {
      id: 'large-current',
      keys: [first.key],
      confirm: true,
    })
    expect(undone.failures).toHaveLength(1)
  })
})
