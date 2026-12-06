// The live render feed of the Rendering Studio (wave U3, D-157), without React: which tiles of a
// snapshot are new, when each one enters, whether anything moves, the stages of the run and the
// sources of the images. The feed is driven only by the engine's snapshots: a tile enters when a
// tile with a larger `seq` than any seen arrives; no timer adds or invents a tile. Entering is
// opacity and transform only (studio.css), and only while the client renders and motion is wanted.
import {
  IMAGE_SOURCES,
  STUDIO_RECENT_MAX,
  STUDIO_STAGES,
  type ClientState,
  type ImageSource,
  type StudioSnapshot,
  type StudioStage,
  type StudioStageState,
} from '@mas/contracts/ipc'
import { type StatusKind } from '../../components/StatusBadge.tsx'

/**
 * The engine sends a studio snapshot at most this often (engine/studioObserver.ts,
 * STUDIO_EMIT_INTERVAL_MS): the new tiles of one snapshot enter within this time.
 */
export const FEED_SNAPSHOT_INTERVAL_MS = 250

export type RecentTile = StudioSnapshot['recent'][number]

export interface FeedTile extends RecentTile {
  /** Stable for the life of the tile: its run and its answer number. */
  readonly id: string
  /** When the tile starts entering after it is shown, in ms; null: it is shown in place, without motion. */
  readonly enterDelayMs: number | null
}

export interface FeedState {
  /** A snapshot was seen already (the first one shows its tiles in place). */
  readonly started: boolean
  /** The session of the run shown. */
  readonly sessionId: string | null
  /** The largest answer number seen in this run. */
  readonly maxSeq: number
  /** At most STUDIO_RECENT_MAX tiles, newest first. */
  readonly tiles: readonly FeedTile[]
}

export const EMPTY_FEED: FeedState = { started: false, sessionId: null, maxSeq: 0, tiles: [] }

export interface FeedOptions {
  /** Tiles may move (feedMotion). */
  readonly motion: boolean
  /** The measured throughput, answers per second; null when not known yet. */
  readonly ratePerSecond: number | null
}

/** Something moves only while the client renders, and only when less motion is not wanted. */
export function feedMotion(state: ClientState, reduceMotion: boolean): boolean {
  return state === 'rendering' && !reduceMotion
}

/**
 * Time between the entries of `count` new tiles of one snapshot: one answer every 1 / rate seconds
 * (the measured throughput), but never longer than the snapshot interval allows, so the entries of
 * one snapshot end before the next one arrives.
 */
export function entrySpacingMs(count: number, ratePerSecond: number | null): number {
  if (count <= 1) return 0
  const withinInterval = FEED_SNAPSHOT_INTERVAL_MS / count
  if (ratePerSecond === null || !(ratePerSecond > 0)) return withinInterval
  return Math.min(1000 / ratePerSecond, withinInterval)
}

/** The tiles of `recent` newer than `maxSeq`, oldest first (the order they enter in). */
export function newTiles(recent: readonly RecentTile[], maxSeq: number): RecentTile[] {
  return recent.filter((tile) => tile.seq > maxSeq).sort((a, b) => a.seq - b.seq)
}

const tileId = (tile: RecentTile): string => `${tile.sessionId}#${String(tile.seq)}`

/**
 * The feed after a snapshot. The first snapshot seen shows its tiles in place; afterwards a tile
 * whose seq is larger than any seen enters, the new tiles of one snapshot spread by
 * entrySpacingMs; a tile already shown keeps its entry while motion lasts (none afterwards); a new
 * run (another session, or answer numbers that start again) starts from zero.
 */
export function nextFeed(
  previous: FeedState,
  snapshot: { readonly sessionId: string | null; readonly recent: readonly RecentTile[] },
  options: FeedOptions,
): FeedState {
  const recent = snapshot.recent.slice(0, STUDIO_RECENT_MAX)
  const largest = recent.reduce((max, tile) => Math.max(max, tile.seq), 0)
  const sameRun = previous.sessionId === snapshot.sessionId && largest >= previous.maxSeq
  const base = sameRun ? previous.maxSeq : 0
  const known = new Map(sameRun ? previous.tiles.map((tile) => [tile.id, tile]) : [])
  const entering = previous.started && options.motion ? newTiles(recent, base) : []
  const spacing = entrySpacingMs(entering.length, options.ratePerSecond)
  const delays = new Map(entering.map((tile, position) => [tileId(tile), Math.round(position * spacing)]))
  const tiles = recent.map((tile): FeedTile => {
    const id = tileId(tile)
    const shown = known.get(id)
    // Without motion every entry is dropped, so that a tile never enters twice when motion resumes.
    const delay = shown === undefined ? (delays.get(id) ?? null) : shown.enterDelayMs
    return { ...tile, id, enterDelayMs: options.motion ? delay : null }
  })
  return { started: true, sessionId: snapshot.sessionId, maxSeq: Math.max(base, largest), tiles }
}

// ---- stages

const STAGE_BADGE: Readonly<Record<StudioStageState, StatusKind>> = {
  pending: 'idle',
  running: 'running',
  done: 'ok',
  failed: 'error',
  none: 'idle',
}

export interface StageView {
  readonly stage: StudioStage
  readonly state: StudioStageState
  readonly badge: StatusKind
}

/** The four stages in their order; their words are `studio:stages.<stage>` and `studio:stages.state.<state>`. */
export function stageViews(stages: StudioSnapshot['stages']): StageView[] {
  if (stages === null) return []
  return STUDIO_STAGES.map((stage) => ({ stage, state: stages[stage], badge: STAGE_BADGE[stages[stage]] }))
}

// ---- sources

/** The sources of the images shown, in the order of the contract; their words are `studio:source.<source>`. */
export function feedSources(recent: readonly RecentTile[]): ImageSource[] {
  return IMAGE_SOURCES.filter((source) => recent.some((tile) => tile.source === source))
}
