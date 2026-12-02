// Arithmetic of zoom and move for the image viewer and the comparator. A view is a scale (1 = one
// pixel of the image per CSS pixel) and the offset of the image's centre from the stage's centre, in
// CSS pixels. Zooming at a point keeps the pixel under it in place. Pure, tested without a page.

export interface Size {
  readonly width: number
  readonly height: number
}

export interface Point {
  readonly x: number
  readonly y: number
}

export interface View {
  readonly scale: number
  readonly x: number
  readonly y: number
}

export const MIN_SCALE = 1 / 32
export const MAX_SCALE = 64

/** The values offered in the zoom list, besides "fit". */
export const ZOOM_STEPS: readonly number[] = [0.25, 0.5, 1, 2, 4, 8, 16, 32]

export function clampScale(scale: number): number {
  if (!Number.isFinite(scale) || scale <= 0) return 1
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale))
}

/** The scale at which the whole image fits the stage (1 when a size is not known yet). */
export function fitScale(image: Size | null, stage: Size | null): number {
  if (image === null || stage === null) return 1
  if (!(image.width > 0 && image.height > 0 && stage.width > 0 && stage.height > 0)) return 1
  return clampScale(Math.min(stage.width / image.width, stage.height / image.height))
}

/** The view at `scale`, keeping the image point under `point` (from the stage's centre) in place. */
export function zoomAt(view: View, scale: number, point: Point = { x: 0, y: 0 }): View {
  const next = clampScale(scale)
  const ratio = next / view.scale
  return { scale: next, x: point.x - (point.x - view.x) * ratio, y: point.y - (point.y - view.y) * ratio }
}

/** The next value of the list above (`direction` 1) or below (-1) the scale; doubles past the list. */
export function stepScale(scale: number, direction: 1 | -1): number {
  const epsilon = 1e-6
  if (direction === 1) {
    const next = ZOOM_STEPS.find((step) => step > scale + epsilon)
    return clampScale(next ?? scale * 2)
  }
  const previous = [...ZOOM_STEPS].reverse().find((step) => step < scale - epsilon)
  return clampScale(previous ?? scale / 2)
}

/** The scale after one wheel movement (`deltaY` in pixels: negative zooms in). */
export function wheelScale(scale: number, deltaY: number): number {
  const delta = Math.max(-200, Math.min(200, deltaY))
  return clampScale(scale * Math.exp(-delta * 0.002))
}

/** The view moved by a drag, kept so that a part of the image always stays on the stage. */
export function panBy(view: View, dx: number, dy: number, image: Size | null, stage: Size | null): View {
  const moved = { scale: view.scale, x: view.x + dx, y: view.y + dy }
  if (image === null || stage === null) return moved
  // The image's centre may go as far as its half plus the stage's half, minus a margin left visible.
  const margin = 16
  const limitX = Math.max(0, (image.width * view.scale) / 2 + stage.width / 2 - margin)
  const limitY = Math.max(0, (image.height * view.scale) / 2 + stage.height / 2 - margin)
  return {
    scale: view.scale,
    x: Math.max(-limitX, Math.min(limitX, moved.x)),
    y: Math.max(-limitY, Math.min(limitY, moved.y)),
  }
}

/** The step of the list equal to the scale, if it is one. */
export function matchingStep(scale: number): number | null {
  return ZOOM_STEPS.find((step) => Math.abs(step - scale) < 1e-6) ?? null
}
