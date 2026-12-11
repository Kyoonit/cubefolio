// What the detail of a collection shows of a generation and of the staged images: the steps of the
// generation, its progress, how the last one ended, and what an integration or a discard touches.
// The lines are keys of the collections namespace with their values, so that the tests read them
// without React and the screen translates them.
import { type CollectionDetail, type OperationSnapshot, type OperationStage } from '@mas/contracts/ipc'

/** The steps shown while a generation runs, in their order (the engine's stages, grouped). */
export const GENERATION_STEPS = [
  'preparing',
  'opening',
  'enumerating',
  'planning',
  'rendering',
  'staging',
  'reporting',
] as const
export type GenerationStep = (typeof GENERATION_STEPS)[number]

const STEP_OF_STAGE: Readonly<Partial<Record<OperationStage, GenerationStep>>> = {
  preparing: 'preparing',
  opening: 'opening',
  enumerating: 'enumerating',
  planning: 'planning',
  rendering: 'rendering',
  comparing: 'rendering',
  staging: 'staging',
  reporting: 'reporting',
}

export type StepState = 'done' | 'current' | 'upcoming'

export interface StepView {
  readonly id: GenerationStep
  readonly state: StepState
}

/** The step of a stage; null for the stages before the first step (queued) or outside a generation. */
export function stepOfStage(stage: OperationStage): GenerationStep | null {
  return STEP_OF_STAGE[stage] ?? null
}

/**
 * Every step with its state. While queued, nothing is done yet; while stopping, the last step known
 * stays current (`previous`), or none when it is not known.
 */
export function stepViews(stage: OperationStage, previous: GenerationStep | null = null): StepView[] {
  const step = stage === 'stopping' ? previous : stepOfStage(stage)
  const current = step === null ? -1 : GENERATION_STEPS.indexOf(step)
  return GENERATION_STEPS.map((id, index) => ({
    id,
    state: index < current ? 'done' : index === current ? 'current' : 'upcoming',
  }))
}

export interface ProgressView {
  /** null while the total is not known: the bar is indeterminate. */
  readonly value: number | null
  readonly max: number
  readonly done: number
  readonly total: number | null
  readonly remaining: number | null
  readonly unit: NonNullable<OperationSnapshot['progress']>['unit']
}

export function progressView(operation: OperationSnapshot): ProgressView | null {
  const progress = operation.progress
  if (progress === null) return null
  const { done, total, unit } = progress
  if (total === null) return { value: null, max: 1, done, total, remaining: null, unit }
  return {
    value: Math.min(done, total),
    max: Math.max(total, 1),
    done,
    total,
    remaining: Math.max(0, total - done),
    unit,
  }
}

/** The generation shown by the detail: the running one, else the latest finished one. */
export function latestGeneration(operations: readonly OperationSnapshot[]): OperationSnapshot | null {
  return operations.find((operation) => operation.kind === 'generate') ?? null
}

/** A key of the collections namespace and its values. */
export interface Line {
  readonly key: string
  readonly values: Readonly<Record<string, string | number>>
}

const line = (key: string, values: Record<string, string | number> = {}): Line => ({ key, values })

export interface StagedSummary {
  readonly version: string
  readonly newImages: number
  readonly updatedImages: number
  readonly removed: number
  readonly failed: number
  readonly total: number
  /** New and updated elements rejected in Updates: "Integrate all" leaves them out (D-245). */
  readonly rejectedNew: number
  readonly rejectedUpdated: number
  /**
   * The plan was integrated already and these images were left out of it (D-245): they can only be
   * discarded; a new preview of the version brings their elements back.
   */
  readonly leftOver: boolean
  /** The preview targets an older version than the latest release. */
  readonly stale: boolean
  readonly planStatus: string | null
  /**
   * D-248: of `failed`, the failures the collection acknowledged as expected (same element, same code):
   * counted apart, never hidden.
   */
  readonly expectedFailed: number
}

/** What waits in the staging area, from the preview `mas update show` reads; null when nothing does. */
export function stagedSummary(detail: CollectionDetail): StagedSummary | null {
  const staged = detail.staged
  if (staged === null) return null
  const version = staged.plan?.version ?? staged.staged[0]?.minecraftVersion ?? null
  if (version === null) return null
  const entry = staged.staged.find((item) => item.minecraftVersion === version)
  const counts = staged.plan?.counts
  const newImages = entry?.newImages ?? counts?.new ?? 0
  const updatedImages = entry?.updatedImages ?? counts?.updated ?? 0
  const entries = staged.plan?.entries ?? []
  const rejected = (kind: 'new' | 'updated') =>
    entries.filter((item) => item.class === kind && item.decision === 'rejected').length
  const planStatus = staged.plan?.status ?? entry?.planStatus ?? null
  const failed = counts?.failed ?? 0
  const expectedFailed = entries.filter((item) => item.class === 'failed' && item.expected === true).length
  return {
    version,
    newImages,
    updatedImages,
    removed: counts?.removed ?? 0,
    failed,
    expectedFailed: Math.min(failed, expectedFailed),
    total: newImages + updatedImages,
    rejectedNew: Math.min(newImages, rejected('new')),
    rejectedUpdated: Math.min(updatedImages, rejected('updated')),
    leftOver: planStatus === 'integrated',
    stale: staged.stale,
    planStatus,
  }
}

export interface Impact {
  readonly affects: readonly Line[]
  readonly untouched: readonly Line[]
}

const UNTOUCHED_ALWAYS: readonly Line[] = [line('impact.otherCollections'), line('impact.minecraft')]

/** The images "Integrate all" puts into the collection: what waits, less what was rejected (D-245). */
export function integratedImages(summary: StagedSummary): number {
  return summary.total - summary.rejectedNew - summary.rejectedUpdated
}

/** What integrating the staged images changes, and what it leaves as it is (the confirmation dialog). */
export function integrationImpact(detail: CollectionDetail, summary: StagedSummary): Impact {
  const manifest = detail.show.collection
  const affects: Line[] = []
  const added = summary.newImages - summary.rejectedNew
  const replaced = summary.updatedImages - summary.rejectedUpdated
  const rejected = summary.rejectedNew + summary.rejectedUpdated
  if (added > 0) affects.push(line('impact.newImages', { count: added }))
  if (replaced > 0) affects.push(line('impact.updatedImages', { count: replaced }))
  if (summary.removed > 0) affects.push(line('impact.removed', { count: summary.removed }))
  affects.push(line('impact.revision', { from: manifest.revision, to: manifest.revision + 1 }))
  affects.push(line('impact.history'))
  if (manifest.kind === 'historical') affects.push(line('impact.freezes'))
  const untouched: Line[] = []
  if (rejected > 0) untouched.push(line('impact.rejected', { count: rejected }))
  // D-248: the failures are not integrated; the new ones and the expected ones are counted apart.
  const newFailed = summary.failed - summary.expectedFailed
  if (newFailed > 0) untouched.push(line('impact.failedNew', { count: newFailed }))
  if (summary.expectedFailed > 0) untouched.push(line('impact.failedExpected', { count: summary.expectedFailed }))
  if (manifest.revision > 0) untouched.push(line('impact.unchangedImages'))
  untouched.push(...UNTOUCHED_ALWAYS, line('impact.cache'))
  return { affects, untouched }
}

/** What discarding the staged images removes, and what it leaves as it is. */
export function discardImpact(detail: CollectionDetail, summary: StagedSummary): Impact {
  const manifest = detail.show.collection
  return {
    affects: [line('impact.discardImages', { count: summary.total, version: summary.version }), line('impact.history')],
    untouched: [line('impact.collectionKept', { revision: manifest.revision }), ...UNTOUCHED_ALWAYS],
  }
}
