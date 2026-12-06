// Types shared by the library workflows (wave 06, sections 6 to 8): what the caller gives (the
// game, the clock, the generator) and what each workflow returns. workflows/ never prepares the game
// (it may not import minecraft/): the CLI or the window prepares the version and its agent, then
// hands over a GameAccess.
import type {
  AgentRevision,
  AssetCategory,
  Generator,
  PlanCounts,
  PlanDecision,
  RenderCacheUse,
  UpdateMode,
  UpdatePlan,
} from '@mas/contracts'
import type { IntegrationCounts } from '../diff/integrationPlan.ts'
import type { ReportLanguage } from '../diff/reportWriter.ts'
import type { DecisionSelection, PlanAlert } from '../diff/updatePlanner.ts'
import type { FmlOrderContext } from '../environments/modLayers.ts'
import type { ResolvedEnvironment } from '../environments/types.ts'
import type { LibraryHandle } from '../library/library.ts'
import type { RecoveryResult } from '../library/transaction.ts'
import type { Logger } from '../platform/logger.ts'
import type { RenderProgress } from '../session/renderRun.ts'
import type { ManagedRenderSession } from '../session/types.ts'
import type { RenderCacheAccess } from './renderCache.ts'

/** A library by its folder, or opened already. */
export type LibraryRef = LibraryHandle | string

/**
 * One prepared Minecraft version and its agent, as the caller (CLI, window) gives it. With the
 * CLI's PreparedGame: `version` is the version prepared, `clientJar` the client jar of the store,
 * `agent` the family and renderRevision of `prepared.agent.entry`, `openSession` wraps
 * openGameSession, `sessionsDir` is `<data>/sessions`.
 */
export interface GameAccess {
  /** The Minecraft version the sessions run: the target version of a preview. */
  readonly version: string
  /** The client jar of that version, read only (resource graph and source fingerprints). */
  readonly clientJar: string
  /** The agent the sessions load; every session's `hello` must announce the same. */
  readonly agent: AgentRevision
  /**
   * Wave U6A (D-217): the environment the sessions launch the game with, resolved by the caller from
   * the collection's `profile.resourcePacks` for `version`; absent or null for the game alone. A
   * workflow refuses a collection whose packs are not exactly these (same packs, same order), and
   * reads its resource graph and fingerprints through the same packs. Wave U6B (D-223, D-224): with
   * the collection's `profile.mods` too, which must be exactly the environment's mods (a set); the
   * mods' assets are read only when a mod of the environment loads mod resources.
   */
  readonly environment?: ResolvedEnvironment | null | undefined
  /**
   * Wave U6C (D-234), for NeoForge mods only: what the launch adds to FancyModLoader's load order of the
   * mods (the agent's mod id and its file name in mods/, the identifications of the jars NeoForge's own
   * jar nests), which decides which mod's file wins in the plan's layers as in the game. Absent: none.
   * A game of NeoForge mods is prepared with the version's NeoForge agent: `prepareVersion(services, v,
   * { loader: collectionAgentLoader(profile) })` (workflows/environment.ts).
   */
  readonly modOrder?: FmlOrderContext | undefined
  /**
   * Where render sessions are kept, outside any library (the CLI's `<data>/sessions`, emptied by
   * `mas cache clean --sessions`). Each workflow uses folders named after the collection.
   */
  readonly sessionsDir: string
  /**
   * Wave U7 (D-235): the render cache shared across collections, and the agent entry it keys its
   * buckets by (renderCacheAccessOf). Absent: the preview neither reads nor fills it, as before the wave.
   */
  readonly renderCache?: RenderCacheAccess | undefined
  /** A new game session writing into `sessionDir`, not started; called again after a crash. */
  openSession(attempt: number, sessionDir: string, sessionId: string): ManagedRenderSession
  readonly logger?: Logger | undefined
  /** Options of the render runs (tests shorten them). */
  readonly run?:
    | {
        readonly manifestIntervalMs?: number | undefined
        readonly abortDrainMs?: number | undefined
        readonly maxAttempts?: number | undefined
      }
    | undefined
}

/** Stages a workflow reports while it works. */
export const WORKFLOW_STAGES = [
  'opening',
  'enumerating',
  'planning',
  'rendering',
  'comparing',
  'staging',
  'reporting',
  'integrating',
  'discarding',
] as const
export type WorkflowStage = (typeof WORKFLOW_STAGES)[number]

export interface WorkflowProgress {
  readonly collection: string
  readonly stage: WorkflowStage
  /** The progress of the render session, during `enumerating` and `rendering`. */
  readonly render?: RenderProgress | undefined
}

/** What every workflow needs besides its own options. */
export interface WorkflowEnv {
  /** Written into the index and the reports (GENERATOR_NAME and the version of the application). */
  readonly generator: Generator
  /** The clock; `new Date()` by default. */
  readonly now?: (() => Date) | undefined
  readonly logger?: Logger | undefined
  /** Stops a render: the session is left resumable and the workflow throws `interrupted`. */
  readonly signal?: AbortSignal | undefined
  readonly onProgress?: ((progress: WorkflowProgress) => void) | undefined
  /** Language of the HTML reports; English by default. */
  readonly reportLanguage?: ReportLanguage | undefined
}

export const WORKFLOW_ERROR_CODES = [
  /** The game prepared is not the version this collection may take. */
  'version-mismatch',
  /** A preview of another version waits: integrate it or discard it first. */
  'stale-preview',
  /** This version was previewed already: decide and integrate it, or discard it. */
  'preview-exists',
  /** Images of an earlier preview of this version are still staged: discard them first. */
  'staging-not-empty',
  /** A preview of this version waits with other options (mode, --full, scope). */
  'resume-mismatch',
  /** Nothing waits in the staging area (or not for that version). */
  'no-preview',
  /** Several versions wait: name the one meant. */
  'ambiguous-preview',
  /** The plan is not in the state the operation needs. */
  'plan-state',
  /** A destructive operation was not confirmed explicitly. */
  'not-confirmed',
  /** ARCHIVE/ already holds another image under the name an integration would use. */
  'archive-conflict',
  /** The agent of the session is not the one the game access announced. */
  'agent-mismatch',
  /** The render session failed: its files are kept, the preview can be run again. */
  'render-failed',
  /** The render was stopped (signal): run the preview again to resume it. */
  'interrupted',
  /** An option or a key that the workflow refuses. */
  'invalid-input',
] as const
export type WorkflowErrorCode = (typeof WORKFLOW_ERROR_CODES)[number]

/** A refusal of a workflow: a code for the program, a message for the person, and what it names. */
export class WorkflowError extends Error {
  readonly code: WorkflowErrorCode
  /** Keys, versions or files the refusal is about (sorted), when there are any. */
  readonly details: readonly string[]

  constructor(code: WorkflowErrorCode, message: string, details: readonly string[] = [], options?: ErrorOptions) {
    super(message, options)
    this.name = 'WorkflowError'
    this.code = code
    this.details = [...details]
  }
}

/** The collection a workflow works on, in a library. */
export interface CollectionRef {
  readonly library: LibraryRef
  /** The id of the collection (its folder name). */
  readonly collection: string
}

export interface PreviewOptions extends CollectionRef {
  /** The target version is `game.version`. */
  readonly game: GameAccess
  /** `--full`: every element present is rendered and compared. */
  readonly full?: boolean | undefined
  /** The latest stable version, to flag a plan made stale by a newer release in the report. */
  readonly latestVersion?: string | null | undefined
}

export interface RegenerateOptions extends CollectionRef {
  /** `game.version` must be the version of the collection. */
  readonly game: GameAccess
  /** Elements asked for: keys and categories, at least one of the two. */
  readonly scope: {
    readonly keys?: readonly string[] | null | undefined
    readonly categories?: readonly AssetCategory[] | null | undefined
  }
}

export interface ReportFiles {
  /** The operation id: also the name of the files. */
  readonly id: string
  /** REPORTS/<id>.json, relative to the collection folder. */
  readonly json: string
  /** REPORTS/<id>.html. */
  readonly html: string
}

export interface PreviewResult {
  readonly collection: string
  readonly mode: UpdateMode
  readonly fromVersion: string | null
  readonly toVersion: string
  /** The staged plan, as written. */
  readonly plan: UpdatePlan
  /** UPDATED/<version>/update-plan.json, relative to the collection folder. */
  readonly planPath: string
  readonly counts: PlanCounts
  readonly report: ReportFiles
  readonly alerts: readonly PlanAlert[]
  /** True when an interrupted preview (or session) was continued. */
  readonly resumed: boolean
  /** Session ids, also the names of their folders under GameAccess.sessionsDir. */
  readonly sessions: { readonly enumeration: string | null; readonly render: string | null }
  /**
   * Wave U7 (D-235): what the preview took from the render cache (PreviewOutcome.cache); absent when no
   * bucket of the collection's context matched (the plan has no `cache`).
   */
  readonly cache?: RenderCacheUse | undefined
  /** What the opening did with a journal left by a cut. */
  readonly recovery: RecoveryResult
}

export interface PendingRef extends CollectionRef {
  /** The version of the preview; by default the only one that waits. */
  readonly version?: string | null | undefined
}

export interface DecideOptions extends PendingRef {
  readonly selection: DecisionSelection
  readonly decision: PlanDecision
}

export interface DecideResult {
  readonly collection: string
  readonly version: string
  readonly plan: UpdatePlan
  readonly planPath: string
  /** Keys the decision was applied to, sorted. */
  readonly selected: readonly string[]
  readonly counts: PlanCounts
}

export interface IntegrateOptions extends PendingRef {
  /** Must be true: an integration replaces images in LIBRARY/ (the old ones are archived). */
  readonly confirm: boolean
}

export interface IntegrateResult {
  readonly collection: string
  readonly version: string
  readonly mode: UpdateMode
  /** Revision of the collection after the integration. */
  readonly revision: number
  /** True when the collection is frozen now (a historical collection, from its first integration). */
  readonly frozen: boolean
  readonly counts: IntegrationCounts
  /** ARCHIVE/<version>/<path> written, relative to the collection folder. */
  readonly archived: readonly string[]
  /** Keys newly marked removed (their image is kept). */
  readonly removed: readonly string[]
  readonly report: ReportFiles
  /** METADATA/journals/<id>.json of the transaction. */
  readonly journal: string
  readonly plan: UpdatePlan
}

export interface DiscardOptions extends PendingRef {
  /** Must be true: the staged images, the plan and the difference images are removed. */
  readonly confirm: boolean
}

export interface DiscardResult {
  readonly collection: string
  readonly version: string
  /** Files removed from NEW/<version>/ and UPDATED/<version>/. */
  readonly files: number
  readonly report: ReportFiles
}

/** One operation of a queue, on one collection. */
export type QueueTask =
  | { readonly kind: 'preview'; readonly options: PreviewOptions }
  | { readonly kind: 'regenerate'; readonly options: RegenerateOptions }
  | { readonly kind: 'decide'; readonly options: DecideOptions }
  | { readonly kind: 'integrate'; readonly options: IntegrateOptions }
  | { readonly kind: 'discard'; readonly options: DiscardOptions }

export type QueueTaskResult = PreviewResult | DecideResult | IntegrateResult | DiscardResult

export interface QueueOutcome {
  readonly collection: string
  readonly kind: QueueTask['kind']
  /** done, failed (the error is given), or skipped (the queue was stopped before it). */
  readonly status: 'done' | 'failed' | 'skipped'
  readonly result: QueueTaskResult | null
  /** The error's name, its code (WorkflowError, LibraryError…) when it has one, and its message. */
  readonly error: { readonly name: string; readonly code: string | null; readonly message: string } | null
  readonly durationMs: number
}
