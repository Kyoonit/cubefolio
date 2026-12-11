// D-249: decide by difference. The modified elements of a preview ordered by the share of their pixels
// that differ, the pending ones within a threshold decided at once (never an explicit decision, never an
// element without a measure), and the review walking only those beyond it. The rules alone, the lines of
// the review, then the decisions store on the simulated engine (the large library: a preview of 26.3
// waiting with hundreds of modified elements).
import { afterEach, describe, expect, it } from 'vitest'
import { createIpcClient } from '../../src/renderer/ipc/ipcClient.ts'
import {
  differenceActions,
  differenceLines,
  differenceSummary,
  filterLine,
  groupActionId,
  groupActionImpact,
  groupActionLine,
  groupActions,
  orderOffered,
  reviewFilters,
  undoLine,
} from '../../src/renderer/screens/updates/reviewLogic.ts'
import {
  DEFAULT_DIFFERENCE_THRESHOLD,
  DIFFERENCE_THRESHOLDS,
  differenceOf,
  hasDifferences,
  isBeyond,
  orderByDifference,
  pendingWithin,
} from '../../src/renderer/state/byDifference.ts'
import {
  createDecisionsStore,
  selectUndoable,
  type DecisionsStore,
  type PlanEntryView,
} from '../../src/renderer/state/decisionsStore.ts'
import { createSimulatedEngine, type SimulatedEngine } from '../../src/renderer/testing/simulatedEngine.ts'

function entry(name: string, patch: Partial<PlanEntryView> = {}): PlanEntryView {
  return {
    key: `inventory/minecraft:${name}`,
    class: 'updated',
    decision: 'pending',
    category: 'blockstates',
    path: `inventory/minecraft/${name}.png`,
    reasons: ['pixels-different'],
    staged: `UPDATED/26.3/inventory/minecraft/${name}.png`,
    comparison: { result: 'different', differentPercent: 1, diffPath: null },
    failure: null,
    ...patch,
  }
}

const measured = (name: string, percent: number, patch: Partial<PlanEntryView> = {}): PlanEntryView =>
  entry(name, { comparison: { result: 'different', differentPercent: percent, diffPath: null }, ...patch })

/** A modified element whose size changed: no measure. */
const resized = (name: string, patch: Partial<PlanEntryView> = {}): PlanEntryView =>
  entry(name, {
    reasons: ['size-changed'],
    comparison: { result: 'incomparable', differentPercent: null, diffPath: null },
    ...patch,
  })

const added = (name: string): PlanEntryView =>
  entry(name, {
    class: 'new',
    reasons: ['absent-from-collection'],
    comparison: null,
    staged: `NEW/26.3/inventory/minecraft/${name}.png`,
  })

const names = (entries: readonly PlanEntryView[]): string[] =>
  entries.map((item) => item.key.replace('inventory/minecraft:', ''))

describe('the rules of a decision by difference', () => {
  it('offers a few thresholds above the default equivalence of a profile (0.1 %)', () => {
    expect(DIFFERENCE_THRESHOLDS).toEqual([0.5, 1, 2, 5])
    expect(DIFFERENCE_THRESHOLDS).toContain(DEFAULT_DIFFERENCE_THRESHOLD)
  })

  it('measures a modified element by its share as shown (three decimals), never a new one or a resized one', () => {
    expect(differenceOf(measured('a', 0.390625))).toBe(0.391)
    expect(differenceOf(measured('b', 54.66912))).toBe(54.669)
    expect(differenceOf(measured('c', 0.5004))).toBe(0.5)
    expect(differenceOf(resized('d'))).toBeNull()
    expect(differenceOf(added('e'))).toBeNull()
    expect(differenceOf(entry('f', { comparison: null }))).toBeNull()
    expect(hasDifferences([added('e'), resized('d')])).toBe(false)
    expect(hasDifferences([added('e'), measured('a', 3)])).toBe(true)
  })

  it('orders by the share, equal shares and elements without a measure in plan order, the latter last', () => {
    const plan = [
      measured('a', 4),
      resized('b'),
      added('c'),
      measured('d', 0.6),
      measured('e', 4),
      measured('f', 20),
      resized('g'),
    ]
    expect(names(orderByDifference(plan, 'plan'))).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g'])
    expect(names(orderByDifference(plan, 'ascending'))).toEqual(['d', 'a', 'e', 'f', 'b', 'c', 'g'])
    expect(names(orderByDifference(plan, 'descending'))).toEqual(['f', 'a', 'e', 'd', 'b', 'c', 'g'])
    // The plan itself is left as it is.
    expect(names(plan)).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g'])
  })

  it('selects the pending modified elements within the threshold, bound included, nothing else', () => {
    const plan = [
      measured('small', 0.2),
      measured('bound', 0.5),
      measured('shownAsBound', 0.5004),
      measured('over', 0.51),
      measured('accepted', 0.3, { decision: 'accepted' }),
      measured('rejected', 0.3, { decision: 'rejected' }),
      resized('resized'),
      added('new'),
    ]
    expect(pendingWithin(plan, 0.5).map((key) => key.replace('inventory/minecraft:', ''))).toEqual([
      'small',
      'bound',
      'shownAsBound',
    ])
    expect(pendingWithin(plan, 5)).toHaveLength(4)
    // Beyond: modified and not within, whatever the decision; a resized element always is.
    expect(plan.filter((item) => isBeyond(item, 0.5)).map((item) => names([item])[0])).toEqual(['over', 'resized'])
    expect(plan.filter((item) => isBeyond(item, 5)).map((item) => names([item])[0])).toEqual(['resized'])
  })
})

// ---- the decisions store on the simulated engine

let engine: SimulatedEngine | null = null
let store: DecisionsStore | null = null
afterEach(() => {
  store?.dispose()
  store = null
  engine?.dispose()
  engine = null
})

async function openLarge(): Promise<{ store: DecisionsStore; engine: SimulatedEngine }> {
  engine = createSimulatedEngine({ scenario: 'large-library', stepMs: 1 })
  store = createDecisionsStore({ client: createIpcClient(engine), now: () => new Date() })
  await store.open('large-current')
  expect(store.getState().staged.status).toBe('ready')
  return { store, engine }
}

/** The decisions the engine holds, read again from it. */
async function engineDecisions(sim: SimulatedEngine): Promise<Map<string, string | null>> {
  const client = createIpcClient(sim)
  const detail = await client.invoke('collections.get', { id: 'large-current' })
  const entries = detail.staged?.plan?.entries ?? []
  return new Map(entries.map((item) => [item.key, item.decision]))
}

const modifiedOf = (entries: readonly PlanEntryView[]): PlanEntryView[] =>
  entries.filter((item) => item.class === 'updated' && item.decision !== null)

describe('the review by difference (decisions store)', () => {
  it('orders the review by the share, from the first element, and back to plan order', async () => {
    const { store: decisions } = await openLarge()
    decisions.setFilter('updated')
    decisions.goTo(3)
    decisions.setOrder('ascending')
    let state = decisions.getState()
    expect(state.order).toBe('ascending')
    expect(state.position).toBe(0)
    const shares = state.review.map(differenceOf).filter((share): share is number => share !== null)
    expect(shares.length).toBeGreaterThan(10)
    expect(shares).toEqual([...shares].sort((a, b) => a - b))
    decisions.setOrder('descending')
    state = decisions.getState()
    const down = state.review.map(differenceOf).filter((share): share is number => share !== null)
    expect(down).toEqual([...down].sort((a, b) => b - a))
    decisions.setOrder('plan')
    expect(decisions.getState().review.map((item) => item.key)).toEqual(
      modifiedOf(decisions.getState().entries).map((item) => item.key),
    )
  })

  it('accepts the pending modified elements within the threshold, keeps explicit decisions, and undoes', async () => {
    const { store: decisions, engine: sim } = await openLarge()
    decisions.setThreshold(5)
    expect(decisions.getState().threshold).toBe(5)
    const within = pendingWithin(decisions.getState().entries, 5)
    expect(within.length).toBeGreaterThan(2)
    // An explicit decision taken first is never overwritten.
    const [kept] = within
    if (kept === undefined) throw new Error('no element within 5 %')
    await decisions.decideKeys([kept], 'rejected')
    const shown = differenceSummary(decisions.getState())
    expect(shown?.within).toEqual(within.slice(1))

    const outcome = await decisions.decideWithin(shown?.within ?? [], 5, 'accepted')
    expect(outcome?.ok).toBe(true)
    let state = decisions.getState()
    const byKey = new Map(state.entries.map((item) => [item.key, item.decision]))
    for (const key of within.slice(1)) expect(byKey.get(key)).toBe('accepted')
    expect(byKey.get(kept)).toBe('rejected')
    for (const item of modifiedOf(state.entries).filter((one) => isBeyond(one, 5))) {
      expect(item.decision).toBe('pending')
    }
    for (const item of state.entries.filter((one) => one.class === 'new')) expect(item.decision).toBe('pending')
    // Saved in the plan by the engine (updates.decide), nothing else.
    const saved = await engineDecisions(sim)
    for (const key of within.slice(1)) expect(saved.get(key)).toBe('accepted')
    expect(saved.get(kept)).toBe('rejected')

    const step = selectUndoable(state)
    expect(step?.action).toEqual({ kind: 'threshold', threshold: 5, decision: 'accepted', count: within.length - 1 })
    expect(step === null ? null : undoLine(step.action)).toEqual({
      key: 'review.undo.threshold.accepted',
      values: { count: within.length - 1, percent: 5 },
    })
    await decisions.undo()
    state = decisions.getState()
    const undone = new Map(state.entries.map((item) => [item.key, item.decision]))
    for (const key of within.slice(1)) expect(undone.get(key)).toBe('pending')
    expect(undone.get(kept)).toBe('rejected')
    const back = await engineDecisions(sim)
    for (const key of within.slice(1)) expect(back.get(key)).toBe('pending')
  })

  it('never decides an element decided since the impact was shown', async () => {
    const { store: decisions } = await openLarge()
    decisions.setThreshold(5)
    const shown = differenceSummary(decisions.getState())?.within ?? []
    const [first, second] = shown
    if (first === undefined || second === undefined) throw new Error('fewer than two elements within 5 %')
    await decisions.decideKeys([first], 'accepted')
    await decisions.decideKeys([second], 'rejected')
    await decisions.decideWithin(shown, 5, 'rejected')
    const byKey = new Map(decisions.getState().entries.map((item) => [item.key, item.decision]))
    expect(byKey.get(first)).toBe('accepted')
    expect(selectUndoable(decisions.getState())?.action).toMatchObject({ kind: 'threshold', count: shown.length - 2 })
    // Nothing left to decide: no request, no step.
    const steps = decisions.getState().undo.length
    expect(await decisions.decideWithin([first, second], 5, 'accepted')).toBeNull()
    expect(decisions.getState().undo).toHaveLength(steps)
  })

  it('walks only the modified elements beyond the threshold, the resized ones included', async () => {
    const { store: decisions } = await openLarge()
    decisions.setThreshold(5)
    decisions.setFilter('beyond')
    const state = decisions.getState()
    expect(state.filter).toBe('beyond')
    const expected = modifiedOf(state.entries).filter((item) => isBeyond(item, 5))
    expect(state.review.map((item) => item.key)).toEqual(expected.map((item) => item.key))
    expect(state.review.every((item) => item.class === 'updated')).toBe(true)
    // A higher threshold leaves fewer to check by eye.
    decisions.setThreshold(DIFFERENCE_THRESHOLDS[0])
    expect(decisions.getState().review.length).toBeGreaterThan(expected.length)
  })
})

describe('the lines of the review by difference', () => {
  it('offers the order and the filter beyond the threshold only with measured modified elements', async () => {
    const { store: decisions } = await openLarge()
    decisions.setThreshold(5)
    const state = decisions.getState()
    expect(reviewFilters(state)).toEqual(['all', 'new', 'updated', 'beyond'])
    expect(orderOffered(state)).toBe(true)
    const beyond = modifiedOf(state.entries).filter((item) => isBeyond(item, 5)).length
    expect(filterLine(state, 'beyond')).toEqual({ key: 'review.filter.beyond', values: { count: beyond, percent: 5 } })
    expect(filterLine(state, 'updated')).toEqual({
      key: 'review.filter.updated',
      values: { count: state.counts.updated.total },
    })
    decisions.setFilter('new')
    expect(orderOffered(decisions.getState())).toBe(false)
  })

  it('says how many are within and beyond, and offers to accept or reject those within', async () => {
    const { store: decisions } = await openLarge()
    decisions.setThreshold(5)
    const state = decisions.getState()
    const summary = differenceSummary(state)
    if (summary === null) throw new Error('no summary')
    const within = pendingWithin(state.entries, 5)
    expect(summary).toEqual({
      threshold: 5,
      within,
      beyond: modifiedOf(state.entries).filter((item) => isBeyond(item, 5)).length,
    })
    expect(differenceLines(summary)).toEqual({
      within: { key: 'difference.within', values: { count: within.length, percent: 5 } },
      beyond: { key: 'difference.beyond', values: { count: summary.beyond, percent: 5 } },
    })
    const actions = differenceActions(summary)
    expect(actions.map(groupActionId)).toEqual(['threshold-accepted', 'threshold-rejected'])
    const [accept] = actions
    if (accept === undefined) throw new Error('no action')
    expect(groupActionLine(accept)).toEqual({
      key: 'difference.group.accepted',
      values: { count: within.length, percent: 5 },
    })
    expect(groupActionImpact(accept)).toEqual({
      affects: [
        { key: 'review.groupImpact.accepted', values: { count: within.length } },
        { key: 'difference.impact.within', values: { percent: 5 } },
      ],
      untouched: [
        { key: 'difference.impact.kept', values: {} },
        { key: 'review.groupImpact.library', values: {} },
        { key: 'review.groupImpact.undo', values: {} },
      ],
    })
    // The grouped actions of the filter beyond the threshold name it.
    decisions.setFilter('beyond')
    const pending = groupActions(decisions.getState()).find((action) => action.kind === 'pending')
    expect(pending === undefined ? null : groupActionLine(pending)).toEqual({
      key: 'review.group.pending.beyond.accepted',
      values: { count: summary.beyond, percent: 5 },
    })
  })

  it('says when nothing pending is within, and has nothing to offer then', () => {
    const summary = { threshold: 0.5, within: [], beyond: 3 }
    expect(differenceLines(summary).within).toEqual({ key: 'difference.withinNone', values: { percent: 0.5 } })
    expect(differenceActions(summary)).toEqual([])
    expect(differenceLines({ ...summary, beyond: 0 }).beyond).toBeNull()
  })
})
