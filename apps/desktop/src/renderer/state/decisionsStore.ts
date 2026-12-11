// The review of a staged update (wave 08, section 6.3): the plan waiting in the staging area of one
// collection (`collections.get` → `staged`, as `mas update show --json` gives it), the new and
// updated elements to review one by one, and the decisions taken on them through `updates.decide`
// (LIBRARY/ is never touched here: integrating is an operation of its own, after a confirmation).
//
// A decision shows at once (optimistic) and is sent in order, one request at a time. What the
// window shows is the decisions the engine confirmed with the ones on their way applied over them:
// a refused decision drops out (it is rolled back) and its error is kept. Every action, single or
// grouped, can be undone: the undo sends back the decision each element had before it (`pending`,
// or the decision taken earlier).
//
// D-249: the review can be ordered by the share of differing pixels of the modified elements, filtered
// to those beyond a threshold (or without a measure), and the pending ones within it decided at once.
import { type PlanDecision, type UpdateIntegrateOutput, type UpdateShowOutput } from '@mas/contracts'
import { type DecisionSelection, type IpcError, type UpdateDecision } from '@mas/contracts/ipc'
import { type IpcOutcome } from '../ipc/ipcClient.ts'
import {
  DEFAULT_DIFFERENCE_THRESHOLD,
  isBeyond,
  isWithin,
  orderByDifference,
  type DifferenceOrder,
} from './byDifference.ts'
import {
  createStore,
  failed,
  idle,
  latestOnly,
  loaded,
  loading,
  request,
  type Loadable,
  type ReadableStore,
  type StoreContext,
} from './store.ts'

type ShowPlan = NonNullable<UpdateShowOutput['plan']>
/** One entry of the waiting plan (every class but unchanged). */
export type PlanEntryView = ShowPlan['entries'][number]
/** The classes reviewed one by one; the other entries (removed, failed) are listed, not decided. */
export type ReviewClass = 'new' | 'updated'
/** `beyond` (D-249): the modified elements beyond the threshold, or without a measure. */
export type ReviewFilter = 'all' | ReviewClass | 'beyond'
export type TakenDecision = 'accepted' | 'rejected'

export interface DecisionCounts {
  readonly total: number
  readonly pending: number
  readonly accepted: number
  readonly rejected: number
}

/** What an action did, for the label of its undo. */
export type DecisionAction =
  | { readonly kind: 'one'; readonly key: string; readonly decision: TakenDecision }
  | { readonly kind: 'class'; readonly class: ReviewClass; readonly decision: TakenDecision; readonly count: number }
  | { readonly kind: 'keys'; readonly decision: TakenDecision; readonly count: number }
  /** D-249: the pending modified elements within a threshold (% of the pixels). */
  | {
      readonly kind: 'threshold'
      readonly threshold: number
      readonly decision: TakenDecision
      readonly count: number
    }

export interface UndoStep {
  readonly id: number
  readonly action: DecisionAction
  /** The decision of each element before the action. */
  readonly before: Readonly<Record<string, PlanDecision>>
  /** The position of the review before the action; the undo brings the review back there. */
  readonly position: number
}

export interface DecisionsStoreState {
  readonly collectionId: string | null
  /** The staging area as last read; `data` is null when nothing is staged. */
  readonly staged: Loadable<UpdateShowOutput | null>
  /** Every entry of the waiting plan, in plan order, with the decisions the window shows. */
  readonly entries: readonly PlanEntryView[]
  readonly filter: ReviewFilter
  /** D-249: the order of the review (the plan's, or by the share of differing pixels). */
  readonly order: DifferenceOrder
  /** D-249: the threshold of the decision by difference and of the `beyond` filter, in % of the pixels. */
  readonly threshold: number
  /** The new and updated entries matching `filter`, in `order`. */
  readonly review: readonly PlanEntryView[]
  /** Index in `review`; `review.length` once the end is reached. */
  readonly position: number
  readonly counts: { readonly all: DecisionCounts; readonly new: DecisionCounts; readonly updated: DecisionCounts }
  /** Latest last, at most UNDO_LIMIT. */
  readonly undo: readonly UndoStep[]
  /** Decisions sent or waiting to be sent. */
  readonly sending: number
  /** The last decision the engine refused (it was rolled back); cleared by the next action. */
  readonly error: IpcError | null
  /** What an integration would do (`updates.integrationSummary`), read again after each decision once asked. */
  readonly summary: Loadable<UpdateIntegrateOutput>
}

/** The outcome of an action: the first refusal, else the last answer; null when there was nothing to do. */
export type DecisionOutcome = IpcOutcome<UpdateDecision> | null

export interface DecisionsStore extends ReadableStore<DecisionsStoreState> {
  /** Reads the staging area of a collection (again, for the one already open). */
  open(collectionId: string): Promise<void>
  close(): void
  setFilter(filter: ReviewFilter): void
  /** D-249: orders the review; it starts again from its first element. */
  setOrder(order: DifferenceOrder): void
  /** D-249: the threshold of the decision by difference; the element under review stays when still shown. */
  setThreshold(threshold: number): void
  next(): void
  previous(): void
  goTo(index: number): void
  goToKey(key: string): void
  /** Accepts the current entry and goes to the next one. */
  accept(): Promise<DecisionOutcome>
  /** Rejects the current entry and goes to the next one. */
  reject(): Promise<DecisionOutcome>
  /** Goes to the next entry without deciding. */
  skip(): void
  /** Every entry of a class (`allNew`, `allUpdated`). */
  decideClass(reviewClass: ReviewClass, decision: TakenDecision): Promise<DecisionOutcome>
  /** The entries of a filter of the screen; keys that are not reviewed here are left out. */
  decideKeys(keys: readonly string[], decision: TakenDecision): Promise<DecisionOutcome>
  /**
   * D-249: the keys shown as pending within the threshold. Only those still pending and within it are
   * decided, so an explicit decision is never overwritten; null when none is left.
   */
  decideWithin(keys: readonly string[], threshold: number, decision: TakenDecision): Promise<DecisionOutcome>
  /** Takes back the latest action. */
  undo(): Promise<DecisionOutcome>
  loadIntegrationSummary(): Promise<void>
  /** Reads the open staging area again (the engine came back). */
  refresh(): Promise<void>
  dispose(): void
}

export const UNDO_LIMIT = 200
/** Keys per `updates.decide` (the contract's limit). */
const KEYS_PER_REQUEST = 50_000

const ZERO: DecisionCounts = Object.freeze({ total: 0, pending: 0, accepted: 0, rejected: 0 })

export function isReviewable(entry: PlanEntryView): boolean {
  return (entry.class === 'new' || entry.class === 'updated') && entry.decision !== null
}

function chunks(keys: readonly string[]): string[][] {
  const parts: string[][] = []
  for (let index = 0; index < keys.length; index += KEYS_PER_REQUEST) {
    parts.push(keys.slice(index, index + KEYS_PER_REQUEST))
  }
  return parts
}

function countsOf(entries: readonly PlanEntryView[]): DecisionsStoreState['counts'] {
  const counts = { all: { ...ZERO }, new: { ...ZERO }, updated: { ...ZERO } }
  for (const entry of entries) {
    if (!isReviewable(entry) || entry.decision === null) continue
    const decision = entry.decision
    for (const part of [counts.all, entry.class === 'new' ? counts.new : counts.updated]) {
      part.total += 1
      part[decision] += 1
    }
  }
  return counts
}

function pick(record: Readonly<Record<string, PlanDecision>>, keys: readonly string[]): Record<string, PlanDecision> {
  const picked: Record<string, PlanDecision> = {}
  for (const key of keys) {
    const value = record[key]
    if (value !== undefined) picked[key] = value
  }
  return picked
}

interface Op {
  readonly collectionId: string
  readonly selection: DecisionSelection
  readonly decision: PlanDecision
  /** The entries it changes in the window, for the optimistic view. */
  readonly keys: readonly string[]
  /** The step an action created, or the step an undo takes back. */
  readonly step: UndoStep
  readonly undo: boolean
  /** The position the action left: a refusal brings the review back if it is still there. */
  readonly positionAfter: number
  readonly resolve: (outcome: IpcOutcome<UpdateDecision>) => void
}

export function createDecisionsStore(context: StoreContext): DecisionsStore {
  let collectionId: string | null = null
  let staged: Loadable<UpdateShowOutput | null> = idle()
  /** The entries with the decisions the engine confirmed. */
  let confirmed: readonly PlanEntryView[] = []
  let queue: readonly Op[] = []
  let undoSteps: readonly UndoStep[] = []
  let position = 0
  let filter: ReviewFilter = 'all'
  let order: DifferenceOrder = 'plan'
  let threshold = DEFAULT_DIFFERENCE_THRESHOLD
  let error: IpcError | null = null
  let summary: Loadable<UpdateIntegrateOutput> = idle()
  let summaryWanted = false
  let rereadWanted = false
  /** Counts the confirmed decisions: a read that crossed one is read again. */
  let epoch = 0
  let stepIds = 0
  let draining = false
  const beginRead = latestOnly()
  const beginSummary = latestOnly()

  const mine = (op: Op): boolean => op.collectionId === collectionId
  const shows = (entry: PlanEntryView): boolean =>
    filter === 'all' || (filter === 'beyond' ? isBeyond(entry, threshold) : entry.class === filter)

  function build(): DecisionsStoreState {
    const overrides = new Map<string, PlanDecision>()
    for (const op of queue) if (mine(op)) for (const key of op.keys) overrides.set(key, op.decision)
    const entries =
      overrides.size === 0
        ? confirmed
        : confirmed.map((entry) => {
            const decision = overrides.get(entry.key)
            return decision === undefined || decision === entry.decision || !isReviewable(entry)
              ? entry
              : { ...entry, decision }
          })
    const review = orderByDifference(
      entries.filter((entry) => isReviewable(entry) && shows(entry)),
      order,
    )
    position = Math.min(Math.max(0, position), review.length)
    return {
      collectionId,
      staged,
      entries,
      filter,
      order,
      threshold,
      review,
      position,
      counts: countsOf(entries),
      undo: undoSteps,
      sending: queue.filter(mine).length,
      error,
      summary,
    }
  }

  const store = createStore<DecisionsStoreState>(build())
  const publish = (): void => store.setState(build())

  function reset(): void {
    staged = idle()
    confirmed = []
    undoSteps = []
    position = 0
    filter = 'all'
    order = 'plan'
    threshold = DEFAULT_DIFFERENCE_THRESHOLD
    error = null
    summary = idle()
    summaryWanted = false
    rereadWanted = false
    beginRead()
    beginSummary()
  }

  /** Takes a staging area read from the engine; another plan starts a new review. */
  function adopt(show: UpdateShowOutput | null): void {
    const previous = staged.data?.plan ?? null
    const plan = show?.plan ?? null
    const samePlan =
      previous !== null && plan !== null && previous.version === plan.version && previous.createdAt === plan.createdAt
    staged = loaded(show)
    confirmed = plan?.entries ?? []
    if (!samePlan) {
      undoSteps = []
      position = 0
      error = null
      summary = idle()
      summaryWanted = false
      beginSummary()
    }
  }

  async function read(): Promise<void> {
    const id = collectionId
    if (id === null) return
    const isLatest = beginRead()
    const startedAt = epoch
    staged = loading(staged)
    publish()
    const outcome = await request(context, 'collections.get', { id })
    if (!isLatest() || id !== collectionId) return
    if (!outcome.ok) {
      staged = failed(staged, outcome.error)
      publish()
      return
    }
    // Decisions on their way: what was read may not hold them yet. Read again once they are answered.
    if (queue.some(mine)) {
      rereadWanted = true
      return
    }
    if (startedAt !== epoch) {
      await read()
      return
    }
    adopt(outcome.value.staged)
    publish()
  }

  async function loadIntegrationSummary(): Promise<void> {
    const id = collectionId
    if (id === null) return
    summaryWanted = true
    const isLatest = beginSummary()
    summary = loading(summary)
    publish()
    if (queue.some(mine)) return // read once the decisions are answered
    const outcome = await request(context, 'updates.integrationSummary', { id })
    if (!isLatest() || id !== collectionId) return
    summary = outcome.ok ? loaded(outcome.value) : failed(summary, outcome.error)
    publish()
  }

  function confirm(answer: UpdateDecision): void {
    const selected = new Set(answer.selected)
    const known = new Set<string>()
    confirmed = confirmed.map((entry) => {
      known.add(entry.key)
      if (!selected.has(entry.key) || !isReviewable(entry) || entry.decision === answer.decision) return entry
      return { ...entry, decision: answer.decision }
    })
    const show = staged.data
    if (show !== null && show.plan !== null) {
      staged = { ...staged, data: { ...show, plan: { ...show.plan, counts: answer.counts } } }
    }
    // The engine decided on elements this view does not hold: it is out of date.
    if (answer.selected.some((key) => !known.has(key))) rereadWanted = true
    epoch += 1
  }

  function refuse(op: Op, refusal: IpcError): void {
    error = refusal
    if (op.undo) {
      // The undo did not happen for these elements: it can be asked again.
      const before = pick(op.step.before, op.keys)
      if (Object.keys(before).length > 0) {
        stepIds += 1
        undoSteps = [...undoSteps, { ...op.step, id: stepIds, before }].slice(-UNDO_LIMIT)
      }
      return
    }
    // The action did not happen for these elements: nothing to undo for them.
    undoSteps = undoSteps.flatMap((step) => {
      if (step.id !== op.step.id) return [step]
      const rest = { ...step.before }
      for (const key of op.keys) delete rest[key]
      return Object.keys(rest).length === 0 ? [] : [{ ...step, before: rest }]
    })
    if (position === op.positionAfter) position = op.step.position
  }

  async function drain(): Promise<void> {
    if (draining) return
    draining = true
    try {
      for (let op = queue[0]; op !== undefined; op = queue[0]) {
        const outcome = await request(context, 'updates.decide', {
          id: op.collectionId,
          selection: op.selection,
          decision: op.decision,
        })
        queue = queue.slice(1)
        if (mine(op)) {
          if (outcome.ok) confirm(outcome.value)
          else refuse(op, outcome.error)
          publish()
        }
        op.resolve(outcome)
      }
    } finally {
      draining = false
    }
    const reads: Promise<void>[] = []
    if (rereadWanted) {
      rereadWanted = false
      reads.push(read())
    }
    if (summaryWanted) reads.push(loadIntegrationSummary())
    await Promise.all(reads)
  }

  function enqueue(parts: readonly Omit<Op, 'resolve'>[]): Promise<DecisionOutcome> {
    const answers = parts.map(
      (part) =>
        new Promise<IpcOutcome<UpdateDecision>>((resolve) => {
          queue = [...queue, { ...part, resolve }]
        }),
    )
    if (summaryWanted) {
      beginSummary()
      summary = loading(summary)
    }
    publish()
    void drain()
    return Promise.all(answers).then((outcomes) => outcomes.find((outcome) => !outcome.ok) ?? outcomes.at(-1) ?? null)
  }

  /** Records the action, shows it and sends it. */
  function act(
    action: DecisionAction,
    parts: readonly { readonly selection: DecisionSelection; readonly keys: readonly string[] }[],
    decision: TakenDecision,
    positionAfter: number,
  ): Promise<DecisionOutcome> {
    const id = collectionId
    if (id === null || parts.length === 0) return Promise.resolve(null)
    const state = store.getState()
    const current = new Map(state.entries.map((entry) => [entry.key, entry.decision]))
    const before: Record<string, PlanDecision> = {}
    for (const part of parts) for (const key of part.keys) before[key] = current.get(key) ?? 'pending'
    stepIds += 1
    const step: UndoStep = { id: stepIds, action, before, position: state.position }
    undoSteps = [...undoSteps, step].slice(-UNDO_LIMIT)
    position = positionAfter
    error = null
    return enqueue(parts.map((part) => ({ collectionId: id, ...part, decision, step, undo: false, positionAfter })))
  }

  function decideCurrent(decision: TakenDecision): Promise<DecisionOutcome> {
    const state = store.getState()
    const entry = state.review[state.position]
    if (entry === undefined) return Promise.resolve(null)
    return act(
      { kind: 'one', key: entry.key, decision },
      [{ selection: { keys: [entry.key] }, keys: [entry.key] }],
      decision,
      state.position + 1,
    )
  }

  function goTo(index: number): void {
    position = Math.trunc(index)
    publish()
  }

  /** Changes what the review shows, and stays on the element under review when it is still shown. */
  function reshape(change: () => void): void {
    const state = store.getState()
    const key = state.review[state.position]?.key
    change()
    position = 0
    publish()
    if (key === undefined) return
    const index = store.getState().review.findIndex((entry) => entry.key === key)
    if (index > 0) goTo(index)
  }

  const offChanged = context.client.on('library.changed', ({ collectionIds }) => {
    if (collectionId !== null && (collectionIds.length === 0 || collectionIds.includes(collectionId))) void read()
  })
  const offRecovered = context.client.on('library.recovered', (event) => {
    if (event.collectionId === collectionId) void read()
  })

  return {
    getState: store.getState,
    subscribe: store.subscribe,
    open(id) {
      if (id !== collectionId) {
        collectionId = id
        reset()
      }
      return read()
    },
    close() {
      collectionId = null
      reset()
      publish()
    },
    setFilter(next) {
      reshape(() => {
        filter = next
      })
    },
    setOrder(next) {
      order = next
      position = 0
      publish()
    },
    setThreshold(next) {
      reshape(() => {
        threshold = next
      })
    },
    next: () => goTo(store.getState().position + 1),
    previous: () => goTo(store.getState().position - 1),
    goTo,
    goToKey(key) {
      const index = store.getState().review.findIndex((entry) => entry.key === key)
      if (index >= 0) goTo(index)
    },
    accept: () => decideCurrent('accepted'),
    reject: () => decideCurrent('rejected'),
    skip: () => goTo(store.getState().position + 1),
    decideClass(reviewClass, decision) {
      const keys = store
        .getState()
        .entries.filter((entry) => isReviewable(entry) && entry.class === reviewClass)
        .map((entry) => entry.key)
      if (keys.length === 0) return Promise.resolve(null)
      const selection: DecisionSelection = reviewClass === 'new' ? { allNew: true } : { allUpdated: true }
      return act(
        { kind: 'class', class: reviewClass, decision, count: keys.length },
        [{ selection, keys }],
        decision,
        store.getState().position,
      )
    },
    decideKeys(keys, decision) {
      const wanted = new Set(keys)
      const chosen = store
        .getState()
        .entries.filter((entry) => wanted.has(entry.key) && isReviewable(entry))
        .map((entry) => entry.key)
      return act(
        { kind: 'keys', decision, count: chosen.length },
        chunks(chosen).map((part) => ({ selection: { keys: part }, keys: part })),
        decision,
        store.getState().position,
      )
    },
    decideWithin(keys, within, decision) {
      const wanted = new Set(keys)
      const chosen = store
        .getState()
        .entries.filter(
          (entry) =>
            wanted.has(entry.key) && isReviewable(entry) && entry.decision === 'pending' && isWithin(entry, within),
        )
        .map((entry) => entry.key)
      return act(
        { kind: 'threshold', threshold: within, decision, count: chosen.length },
        chunks(chosen).map((part) => ({ selection: { keys: part }, keys: part })),
        decision,
        store.getState().position,
      )
    },
    undo() {
      const step = undoSteps.at(-1)
      const id = collectionId
      if (step === undefined || id === null) return Promise.resolve(null)
      undoSteps = undoSteps.slice(0, -1)
      position = step.position
      error = null
      const byDecision = new Map<PlanDecision, string[]>()
      for (const [key, decision] of Object.entries(step.before)) {
        const keys = byDecision.get(decision) ?? []
        keys.push(key)
        byDecision.set(decision, keys)
      }
      const parts: Omit<Op, 'resolve'>[] = []
      for (const [decision, keys] of byDecision) {
        for (const part of chunks(keys)) {
          parts.push({
            collectionId: id,
            selection: { keys: part },
            decision,
            keys: part,
            step,
            undo: true,
            positionAfter: step.position,
          })
        }
      }
      return enqueue(parts)
    },
    loadIntegrationSummary,
    refresh: read,
    dispose() {
      offChanged()
      offRecovered()
    },
  }
}

// ---- selectors

/** The entry under review; null once the end is reached or when nothing is to review. */
export function selectCurrent(state: DecisionsStoreState): PlanEntryView | null {
  return state.review[state.position] ?? null
}

/** Nothing waits in the staging area of the open collection (after a read). */
export function selectNothingStaged(state: DecisionsStoreState): boolean {
  return state.staged.status === 'ready' && (state.staged.data === null || state.staged.data.plan === null)
}

/** The entries of one class of the plan, in plan order (a new array: memoise it). */
export function selectEntriesOfClass(state: DecisionsStoreState, planClass: PlanEntryView['class']): PlanEntryView[] {
  return state.entries.filter((entry) => entry.class === planClass)
}

/** The action the next undo takes back, if any. */
export function selectUndoable(state: DecisionsStoreState): UndoStep | null {
  return state.undo.at(-1) ?? null
}
