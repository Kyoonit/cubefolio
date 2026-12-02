// Size and position of the window, kept in <configDir>/window-state.json (docs/UI_DESIGN.md,
// section 7). On start the saved bounds are brought back inside a screen that still exists; a
// missing or unreadable file gives a centred default. Pure except load and save.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { WINDOW_STATE_FILE, WindowStateSchema, type WindowState } from '@mas/contracts'

export { WINDOW_STATE_FILE }
export type { WindowState }
export const MIN_WINDOW_WIDTH = 960
export const MIN_WINDOW_HEIGHT = 600
export const DEFAULT_WINDOW_WIDTH = 1280
export const DEFAULT_WINDOW_HEIGHT = 800
/** Part of the window that must lie on a screen for the saved position to be kept. */
const VISIBLE_WIDTH = 160
const VISIBLE_HEIGHT = 48

export interface Rect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface WindowPlacement {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly maximized: boolean
}

export function parseWindowState(value: unknown): WindowState | null {
  const parsed = WindowStateSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

function overlap(a: Rect, b: Rect): { width: number; height: number } {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return { width: Math.max(0, width), height: Math.max(0, height) }
}

function centred(width: number, height: number, area: Rect): Rect {
  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
    width,
    height,
  }
}

/** A size that fits the work area, never under the minimum size. */
function fitSize(width: number, height: number, area: Rect): { width: number; height: number } {
  return {
    width: Math.max(MIN_WINDOW_WIDTH, Math.min(width, area.width)),
    height: Math.max(MIN_WINDOW_HEIGHT, Math.min(height, area.height)),
  }
}

/**
 * Where the window opens. `workAreas` are those of the screens present now, `primary` the work area
 * of the main screen. The saved position is kept when enough of the window (its top, where the
 * title bar is) lies on one of the screens; otherwise the window is centred on the main screen.
 */
export function placeWindow(saved: WindowState | null, workAreas: readonly Rect[], primary: Rect): WindowPlacement {
  if (saved === null) {
    const size = fitSize(DEFAULT_WINDOW_WIDTH, DEFAULT_WINDOW_HEIGHT, primary)
    return { ...centred(size.width, size.height, primary), maximized: false }
  }
  const titleBar: Rect = { x: saved.x, y: saved.y, width: saved.width, height: VISIBLE_HEIGHT }
  const host = workAreas
    .map((area) => ({ area, seen: overlap(titleBar, area) }))
    .filter(({ seen }) => seen.width >= Math.min(VISIBLE_WIDTH, saved.width) && seen.height >= VISIBLE_HEIGHT / 2)
    .sort((a, b) => b.seen.width * b.seen.height - a.seen.width * a.seen.height)[0]?.area
  if (host === undefined) {
    const size = fitSize(saved.width, saved.height, primary)
    return { ...centred(size.width, size.height, primary), maximized: saved.maximized }
  }
  const size = fitSize(saved.width, saved.height, host)
  // Keep the window inside its screen when it was larger than it or half off it.
  const x = Math.min(Math.max(saved.x, host.x), host.x + Math.max(0, host.width - size.width))
  const y = Math.min(Math.max(saved.y, host.y), host.y + Math.max(0, host.height - size.height))
  return { x, y, width: size.width, height: size.height, maximized: saved.maximized }
}

/**
 * Windows at a fractional scale factor (175 % here) gives a window a few pixels more than asked,
 * so that a size saved as measured grows at every launch. The difference is measured once, right
 * after the window is created, and taken off what is saved. A larger difference is not rounding
 * (the system fitted the window): it is not compensated.
 */
export const MAX_DRIFT_PX = 16
export const NO_DRIFT: Rect = { x: 0, y: 0, width: 0, height: 0 }

export function boundsDrift(asked: Rect, measured: Rect): Rect {
  const difference = (key: keyof Rect) => {
    const value = Math.round(measured[key] - asked[key])
    return Math.abs(value) <= MAX_DRIFT_PX ? value : 0
  }
  return { x: difference('x'), y: difference('y'), width: difference('width'), height: difference('height') }
}

export function toWindowState(bounds: Rect, maximized: boolean, drift: Rect = NO_DRIFT): WindowState {
  return {
    version: 1,
    x: Math.round(bounds.x - drift.x),
    y: Math.round(bounds.y - drift.y),
    width: Math.max(1, Math.round(bounds.width - drift.width)),
    height: Math.max(1, Math.round(bounds.height - drift.height)),
    maximized,
  }
}

/** Reads the saved state; null when absent or unreadable (never an error at start). */
export function loadWindowState(configDir: string): WindowState | null {
  try {
    return parseWindowState(JSON.parse(readFileSync(path.join(configDir, WINDOW_STATE_FILE), 'utf8')))
  } catch {
    return null
  }
}

/** Writes the state through a temporary file and a rename, so a cut never leaves half a file. */
export function saveWindowState(configDir: string, state: WindowState): void {
  const file = path.join(configDir, WINDOW_STATE_FILE)
  const temporary = `${file}.${process.pid}.tmp`
  mkdirSync(configDir, { recursive: true })
  writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
  renameSync(temporary, file)
}
