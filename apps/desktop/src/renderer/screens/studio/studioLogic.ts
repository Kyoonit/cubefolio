// What the Rendering Studio shows of the game client (wave 08, section 6.4), without React: the
// state in plain words, the progress by render type and by category, the failures to render again,
// what a launch sends to the engine (a first generation, or a regeneration of types or categories),
// why a launch or a relaunch is not offered, and what resuming an interrupted session does. The
// screen translates the keys (studio namespace); the tests read them as they are.
import { ASSET_CATEGORIES, RENDER_TYPES, type AssetCategory, type RenderType } from '@mas/contracts'
import { type ClientState, type IpcPayload, type OperationSnapshot, type StudioSnapshot } from '@mas/contracts/ipc'
import { type StatusKind } from '../../components/StatusBadge.tsx'
import { type CollectionRow } from '../../state/collectionsStore.ts'

type Progress = NonNullable<StudioSnapshot['progress']>
type ErrorGroup = StudioSnapshot['errors'][number]

/** The client states in the order a session goes through them. */
export const STUDIO_STATES: readonly ClientState[] = [
  'stopped',
  'preparing',
  'starting',
  'ready',
  'rendering',
  'stopping',
  'error',
]

const STATE_BADGE: Readonly<Record<ClientState, StatusKind>> = {
  stopped: 'idle',
  preparing: 'running',
  starting: 'running',
  ready: 'ok',
  rendering: 'running',
  stopping: 'paused',
  error: 'error',
}

/** The badge of a client state; its words are `studio:state.<state>.title` and `.body`. */
export function stateBadge(state: ClientState): StatusKind {
  return STATE_BADGE[state]
}

/** The game runs (preparing to stopping): no other game session can start. */
export function isGameRunning(state: ClientState): boolean {
  return state !== 'stopped' && state !== 'error'
}

// ---- progress

export interface PartView {
  readonly done: number
  /** null while the enumeration has not listed the jobs. */
  readonly total: number | null
  readonly remaining: number | null
  /** From 0 to 1; null while the total is unknown. */
  readonly ratio: number | null
}

export function partView(done: number, total: number | null): PartView {
  if (total === null) return { done, total, remaining: null, ratio: null }
  return {
    done,
    total,
    remaining: Math.max(0, total - done),
    ratio: total === 0 ? 1 : Math.min(1, done / total),
  }
}

export interface RenderPart extends PartView {
  readonly render: RenderType
}

export interface CategoryPart extends PartView {
  readonly category: AssetCategory
}

/** The render types of the run, in the order of the contract. */
export function renderParts(progress: Progress | null): RenderPart[] {
  if (progress === null) return []
  return RENDER_TYPES.flatMap((render) => {
    const part = progress.byRender.find((item) => item.render === render)
    return part === undefined ? [] : [{ render, ...partView(part.done, part.total) }]
  })
}

/** The categories of the run, in the order of the contract (A.3). */
export function categoryParts(progress: Progress | null): CategoryPart[] {
  if (progress === null) return []
  return ASSET_CATEGORIES.flatMap((category) => {
    const part = progress.byCategory.find((item) => item.category === category)
    return part === undefined ? [] : [{ category, ...partView(part.done, part.total) }]
  })
}

export interface OverallView extends PartView {
  readonly rendered: number
  readonly failed: number
  /** Jobs per second, null before enough answers. */
  readonly ratePerSecond: number | null
  /** Milliseconds left, null when unknown. */
  readonly etaMs: number | null
}

export function overallView(progress: Progress | null): OverallView | null {
  if (progress === null) return null
  return {
    ...partView(progress.done, progress.total),
    rendered: progress.rendered,
    failed: progress.failed,
    ratePerSecond: progress.ratePerSecond,
    etaMs: progress.etaSeconds === null ? null : progress.etaSeconds * 1000,
  }
}

/** A rate as the screen writes it: one decimal under 10 per second, whole numbers above. */
export function roundedRate(rate: number): number {
  return rate < 10 ? Math.round(rate * 10) / 10 : Math.round(rate)
}

// ---- failures

export interface FailureSelection {
  /** The keys the snapshot lists, without duplicates, in their order. */
  readonly keys: readonly string[]
  /** Failures counted by the engine (a group lists 20 of them at most). */
  readonly total: number
  /** D-248: the failures the collection acknowledged as expected, counted apart (not in `total`). */
  readonly expected: number
}

/**
 * The elements a render again takes: those of the new failures only, unless `withExpected` (D-248: the
 * failures the collection acknowledged as expected are left out by default).
 */
export function failureSelection(errors: readonly ErrorGroup[], withExpected = false): FailureSelection {
  const taken = errors.filter((group) => withExpected || !group.expected)
  const keys = [...new Set(taken.flatMap((group) => group.items.map((item) => item.key)))]
  const count = (groups: readonly ErrorGroup[]) => groups.reduce((sum, group) => sum + group.count, 0)
  return {
    keys,
    total: count(taken),
    expected: count(errors.filter((group) => group.expected)),
  }
}

/** `inventory/minecraft:stone#lit@side` → `minecraft:stone#lit@side`: the element without its render type. */
export function elementLabel(key: string): string {
  const slash = key.indexOf('/')
  return slash < 0 ? key : key.slice(slash + 1)
}

/** Failures of a group the snapshot does not list. */
export function unlistedOf(group: ErrorGroup): number {
  return Math.max(0, group.count - group.items.length)
}

// ---- launching

export const LAUNCH_MODES = ['all', 'renders', 'categories'] as const
export type LaunchMode = (typeof LAUNCH_MODES)[number]

export interface LaunchChoice {
  readonly collectionId: string | null
  readonly mode: LaunchMode
  readonly renders: readonly RenderType[]
  readonly categories: readonly AssetCategory[]
}

export const EMPTY_CHOICE: LaunchChoice = { collectionId: null, mode: 'all', renders: [], categories: [] }

export type LaunchRequest =
  | { readonly command: 'collections.generate'; readonly payload: IpcPayload<'collections.generate'> }
  | { readonly command: 'collections.regenerate'; readonly payload: IpcPayload<'collections.regenerate'> }

/** A collection never integrated: its launch is a first generation, of everything. */
export function isFirstGeneration(row: CollectionRow): boolean {
  return (row.collection.revision ?? 0) === 0
}

/** What the launch sends; null when the choice names nothing. */
export function launchRequest(choice: LaunchChoice, row: CollectionRow | null): LaunchRequest | null {
  if (row === null || choice.collectionId !== row.id) return null
  if (isFirstGeneration(row)) return { command: 'collections.generate', payload: { id: row.id } }
  if (choice.mode === 'all') {
    return { command: 'collections.regenerate', payload: { id: row.id, renders: [...RENDER_TYPES] } }
  }
  if (choice.mode === 'renders') {
    const renders = RENDER_TYPES.filter((render) => choice.renders.includes(render))
    return renders.length === 0 ? null : { command: 'collections.regenerate', payload: { id: row.id, renders } }
  }
  const categories = ASSET_CATEGORIES.filter((category) => choice.categories.includes(category))
  return categories.length === 0 ? null : { command: 'collections.regenerate', payload: { id: row.id, categories } }
}

export type LaunchScope =
  | { readonly kind: 'all' }
  | { readonly kind: 'renders'; readonly renders: readonly RenderType[] }
  | { readonly kind: 'categories'; readonly categories: readonly AssetCategory[] }

/** What the launch renders, for its words; null when the choice names nothing. */
export function launchScope(choice: LaunchChoice, row: CollectionRow | null): LaunchScope | null {
  const request = launchRequest(choice, row)
  if (request === null) return null
  if (request.command === 'collections.generate' || choice.mode === 'all') return { kind: 'all' }
  const { renders, categories } = request.payload
  if (categories !== undefined) return { kind: 'categories', categories }
  return { kind: 'renders', renders: renders ?? [] }
}

/** Adds or removes one value, keeping the order of `all`. */
export function toggled<V extends string>(all: readonly V[], chosen: readonly V[], value: V, on: boolean): V[] {
  return all.filter((item) => (item === value ? on : chosen.includes(item)))
}

/** Why a launch or a relaunch is not offered (`studio:blocked.<reason>`). */
export type LaunchBlock =
  | 'noCollection'
  | 'problem'
  | 'recovering'
  | 'frozen'
  | 'gameRunning'
  | 'busy'
  | 'staged'
  | 'neverGenerated'
  | 'unsupported'
  | 'license'
  | 'nothingChosen'

export interface LaunchContext {
  /** A game session runs (only one at a time). */
  readonly gameRunning: boolean
  /** The operations running now (one per collection; a library verification blocks them all). */
  readonly active: readonly OperationSnapshot[]
  readonly licensed: boolean
  /** Whether a capture agent is built for the collection's version; null while unknown. */
  readonly supported: boolean | null
}

function collectionBlock(row: CollectionRow | null, context: LaunchContext): LaunchBlock | null {
  if (row === null) return 'noCollection'
  if (row.facts?.status === 'problem' || row.collection.problem !== null) return 'problem'
  if (row.facts?.status === 'recovering' || row.collection.transactionOpen) return 'recovering'
  if (row.collection.frozen === true) return 'frozen'
  if (context.gameRunning) return 'gameRunning'
  if (
    context.active.some(
      (operation) =>
        operation.collectionId === row.id ||
        (operation.kind === 'verify' && operation.collectionId === null) ||
        operation.kind === 'cache-clean',
    )
  ) {
    return 'busy'
  }
  // The status of the engine says whether a preview waits (not the images an integration left).
  if (row.facts === null ? row.collection.staged.length > 0 : row.facts.status === 'staged') return 'staged'
  return null
}

/** Why the launch of `choice` is not offered; null when it is. */
export function launchBlock(
  choice: LaunchChoice,
  row: CollectionRow | null,
  context: LaunchContext,
): LaunchBlock | null {
  const block = collectionBlock(row, context)
  if (block !== null) return block
  if (context.supported === false) return 'unsupported'
  if (!context.licensed) return 'license'
  if (launchRequest(choice, row) === null) return 'nothingChosen'
  return null
}

/** Why the failures of the last run cannot be rendered again now; null when they can. */
export function relaunchBlock(row: CollectionRow | null, context: LaunchContext): LaunchBlock | null {
  const block = collectionBlock(row, context)
  if (block !== null) return block
  if (row !== null && isFirstGeneration(row)) return 'neverGenerated'
  if (context.supported === false) return 'unsupported'
  if (!context.licensed) return 'license'
  return null
}

/** The collection the launch form starts with: the one of the last run, else the first that can run. */
export function initialCollection(rows: readonly CollectionRow[], lastRun: string | null): string | null {
  if (lastRun !== null && rows.some((row) => row.id === lastRun)) return lastRun
  const usable = rows.find((row) => row.collection.frozen !== true && row.collection.problem === null)
  return usable?.id ?? rows[0]?.id ?? null
}

// ---- resuming

export type ResumeAction =
  /** Run the first generation again: the engine resumes it. */
  | { readonly kind: 'generate'; readonly collectionId: string }
  /** A preview resumes from Updates, where its version is chosen. */
  | { readonly kind: 'updates'; readonly collectionId: string }
  /** A regeneration names its elements again: the launch form, on that collection. */
  | { readonly kind: 'choose'; readonly collectionId: string }

/**
 * What resuming offers: the run the studio says was interrupted, else an interrupted generation of
 * the operations store (the engine restarted and forgot its session). Nothing while the game runs.
 */
export function resumeAction(
  snapshot: StudioSnapshot | null,
  interrupted: OperationSnapshot | null,
): ResumeAction | null {
  if (snapshot !== null && isGameRunning(snapshot.state)) return null
  const resumable = snapshot?.resumable ?? null
  if (resumable !== null) {
    const { collectionId } = resumable
    if (resumable.kind === 'generate') return { kind: 'generate', collectionId }
    if (resumable.kind === 'preview') return { kind: 'updates', collectionId }
    return { kind: 'choose', collectionId }
  }
  if (interrupted !== null && interrupted.kind === 'generate' && interrupted.collectionId !== null) {
    return { kind: 'generate', collectionId: interrupted.collectionId }
  }
  return null
}

/** Minecraft was closed by hand (its window), not stopped by the studio. */
export function closedByHand(snapshot: StudioSnapshot | null): boolean {
  return snapshot !== null && !isGameRunning(snapshot.state) && snapshot.lastError?.code === 'client-closed'
}

/** The operation the studio can stop: the one running the game, while it runs. */
export function stoppableOperation(
  snapshot: StudioSnapshot | null,
  active: readonly OperationSnapshot[],
): OperationSnapshot | null {
  if (snapshot === null || snapshot.operation === null || !isGameRunning(snapshot.state)) return null
  const id = snapshot.operation.id
  return active.find((operation) => operation.id === id) ?? null
}

// ---- journal

type LogLevel = StudioSnapshot['logTail'][number]['level']

const LEVEL_BADGE: Readonly<Record<LogLevel, StatusKind>> = {
  debug: 'idle',
  info: 'info',
  warn: 'warning',
  error: 'error',
}

/** The badge of a journal line; its words are `studio:log.level.<level>`. */
export function levelBadge(level: LogLevel): StatusKind {
  return LEVEL_BADGE[level]
}

/** First and last line numbers (from 1) of a page of the journal; null for an empty page. */
export function logRange(offset: number, count: number): { readonly first: number; readonly last: number } | null {
  return count === 0 ? null : { first: offset + 1, last: offset + count }
}

// ---- capabilities

export const CAPABILITY_FLAGS = [
  'inventory',
  'blockstate',
  'entity',
  'variants',
  'hiddenWindow',
  'directAlpha',
] as const
export type CapabilityFlag = (typeof CAPABILITY_FLAGS)[number]

export interface CapabilityView {
  readonly flag: CapabilityFlag
  readonly available: boolean
}

export function capabilityViews(capabilities: StudioSnapshot['capabilities']): CapabilityView[] {
  if (capabilities === null) return []
  return CAPABILITY_FLAGS.map((flag) => ({ flag, available: capabilities[flag] }))
}
