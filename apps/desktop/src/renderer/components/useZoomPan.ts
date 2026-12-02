// Zoom and move shared by the stages of the image viewer and of the comparator (one view for all of
// them: the comparator's two sides move together). The image fits its stage until the user zooms
// or drags; "recentre" fits it again. The wheel zooms at the pointer, a drag moves the image (a
// transform: nothing scrolls), the buttons zoom at the centre. Stages are the elements marked
// `data-zoom-stage` inside the surface; the first one, given `stageRef`, is measured.
import {
  type PointerEvent as ReactPointerEvent,
  type RefCallback,
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from 'react'
import { fitScale, panBy, stepScale, wheelScale, zoomAt, type Point, type Size, type View } from './zoomLogic.ts'

export interface StageHandlers {
  readonly onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void
  readonly onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void
  readonly onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void
  readonly onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => void
}

export interface ZoomPan {
  readonly view: View
  /** The scale that fits the image in the stage. */
  readonly fit: number
  /** Whether the image is fitted (no zoom or move of the user since the last recentre). */
  readonly fitted: boolean
  readonly stage: Size | null
  /** The element holding the stages: it receives the wheel. */
  readonly surfaceRef: RefCallback<HTMLElement>
  /** The stage that is measured (all stages have its size). */
  readonly stageRef: RefCallback<HTMLElement>
  readonly stageHandlers: StageHandlers
  readonly zoomIn: () => void
  readonly zoomOut: () => void
  readonly setScale: (scale: number) => void
  readonly recentre: () => void
  /** Whether a drag is under way (the stage then shows a closed hand). */
  readonly dragging: boolean
}

interface Drag {
  readonly pointer: number
  readonly x: number
  readonly y: number
  readonly view: View
}

/** The transform that places a layer in its stage for `view` (the layer is centred on the stage). */
export function stageTransform(view: View): string {
  return `translate(-50%, -50%) translate(${view.x}px, ${view.y}px) scale(${view.scale})`
}

/** Properties of a stage; the one measured (the first) gets `measured`. */
export function stageProps(zoom: ZoomPan, ready: boolean, measured: boolean) {
  return {
    ref: measured ? zoom.stageRef : undefined,
    'data-zoom-stage': '',
    'data-zoom-off': ready ? undefined : '',
    'data-dragging': zoom.dragging || undefined,
    ...(ready ? zoom.stageHandlers : {}),
  }
}

/** The point of a pointer event relative to the centre of the stage it happened on. */
function pointInStage(stage: Element, clientX: number, clientY: number): Point {
  const box = stage.getBoundingClientRect()
  return { x: clientX - (box.left + box.width / 2), y: clientY - (box.top + box.height / 2) }
}

export function useZoomPan(image: Size | null): ZoomPan {
  const [stage, setStage] = useState<Size | null>(null)
  const [surface, setSurface] = useState<HTMLElement | null>(null)
  // null while the image is fitted; the user's view otherwise.
  const [free, setFree] = useState<View | null>(null)
  const [dragging, setDragging] = useState(false)
  const drag = useRef<Drag | null>(null)
  const fit = fitScale(image, stage)
  const view = free ?? { scale: fit, x: 0, y: 0 }

  const stageRef = useCallback((element: HTMLElement | null) => {
    if (element === null || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      if (entry === undefined) return
      const { width, height } = entry.contentRect
      setStage((current) =>
        current !== null && current.width === width && current.height === height ? current : { width, height },
      )
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const surfaceRef = useCallback((element: HTMLElement | null) => {
    setSurface(element)
  }, [])

  const onWheel = useEffectEvent((event: WheelEvent, target: Element) => {
    const point = pointInStage(target, event.clientX, event.clientY)
    setFree(zoomAt(view, wheelScale(view.scale, event.deltaY), point))
  })
  useEffect(() => {
    if (surface === null) return
    const listener = (event: WheelEvent): void => {
      const target = event.target instanceof Element ? event.target.closest('[data-zoom-stage]') : null
      if (target === null || !surface.contains(target) || target.hasAttribute('data-zoom-off')) return
      event.preventDefault()
      onWheel(event, target)
    }
    // Not passive: the wheel zooms the image instead of scrolling the page while over a stage.
    surface.addEventListener('wheel', listener, { passive: false })
    return () => surface.removeEventListener('wheel', listener)
  }, [surface])

  const stageHandlers: StageHandlers = {
    onPointerDown: (event) => {
      if (event.button !== 0 || image === null) return
      event.currentTarget.setPointerCapture(event.pointerId)
      drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, view }
      setDragging(true)
    },
    onPointerMove: (event) => {
      const current = drag.current
      if (current === null || current.pointer !== event.pointerId) return
      setFree(panBy(current.view, event.clientX - current.x, event.clientY - current.y, image, stage))
    },
    onPointerUp: (event) => {
      if (drag.current?.pointer !== event.pointerId) return
      drag.current = null
      setDragging(false)
      if (event.currentTarget.hasPointerCapture(event.pointerId))
        event.currentTarget.releasePointerCapture(event.pointerId)
    },
    onPointerCancel: (event) => {
      if (drag.current?.pointer !== event.pointerId) return
      drag.current = null
      setDragging(false)
    },
  }

  return {
    view,
    fit,
    fitted: free === null,
    stage,
    surfaceRef,
    stageRef,
    stageHandlers,
    zoomIn: () => setFree(zoomAt(view, stepScale(view.scale, 1))),
    zoomOut: () => setFree(zoomAt(view, stepScale(view.scale, -1))),
    setScale: (scale) => setFree(zoomAt(view, scale)),
    recentre: () => setFree(null),
    dragging,
  }
}
