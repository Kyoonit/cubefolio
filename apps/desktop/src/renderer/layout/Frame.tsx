// The window (docs/UI_DESIGN.md, section 2):
//
//   title bar   fixed, in the area Windows leaves left of its buttons (titlebar-area-* variables);
//   rail        fixed on the left, full height, the only part that may scroll on its own;
//   context bar stuck to the top of the workspace;
//   workspace   the screen, in <main>: the page scrolls, nothing inside it does;
//   inspector   on the right when the workspace is wide enough, under the content otherwise;
//   activity    stuck to the bottom, absent when nothing runs.
//
// Frame measures the context bar, the activity band and the notification stack and publishes their
// heights as CSS variables (--mas-contextbar-height, --mas-activity-height, --mas-notes-height): the
// inspector sticks under the context bar only while it fits between them and the notices (otherwise
// it scrolls with the page), notifications sit above the band, and the page keeps room under its
// content for them, so that a notice never hides a control the page cannot scroll out from under it.
// Pure: slots in, no state of the application.
import { type ReactNode, useEffect, useRef } from 'react'

export interface FrameProps {
  readonly titleBar: ReactNode
  readonly rail: ReactNode
  readonly contextBar?: ReactNode
  readonly inspector?: ReactNode
  readonly activity?: ReactNode
  /** The NotificationStack, placed above the activity band. */
  readonly notifications?: ReactNode
  /** The current screen. */
  readonly children: ReactNode
}

export function Frame({ titleBar, rail, contextBar, inspector, activity, notifications, children }: FrameProps) {
  const root = useRef<HTMLDivElement>(null)
  const titleArea = useRef<HTMLDivElement>(null)
  const contextArea = useRef<HTMLDivElement>(null)
  const activityArea = useRef<HTMLDivElement>(null)
  const inspectorArea = useRef<HTMLDivElement>(null)
  const inspectorContent = useRef<HTMLDivElement>(null)
  const notesArea = useRef<HTMLDivElement>(null)
  const hasInspector = inspector !== undefined && inspector !== null

  useEffect(() => {
    const frame = root.current
    if (frame === null) return
    const height = (element: HTMLElement | null): number => element?.getBoundingClientRect().height ?? 0
    const update = (): void => {
      const top = height(titleArea.current) + height(contextArea.current)
      const bottom = height(activityArea.current)
      // The stack comes and goes with the notices, and is fixed: measured itself, not its slot.
      const stack = notesArea.current?.firstElementChild
      const notes = stack instanceof HTMLElement ? height(stack) : 0
      frame.style.setProperty('--mas-contextbar-height', `${height(contextArea.current)}px`)
      frame.style.setProperty('--mas-activity-height', `${bottom}px`)
      frame.style.setProperty('--mas-notes-height', `${notes}px`)
      const aside = inspectorArea.current
      if (aside !== null) {
        const fits = height(inspectorContent.current) <= window.innerHeight - top - bottom - notes
        aside.dataset['sticky'] = fits ? 'true' : 'false'
      }
    }
    update()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(update)
    for (const element of [titleArea.current, contextArea.current, activityArea.current, inspectorContent.current]) {
      if (element !== null) observer.observe(element)
    }
    const watchNotes = (): void => {
      const stack = notesArea.current?.firstElementChild
      if (stack instanceof HTMLElement) observer.observe(stack)
      update()
    }
    const arrivals = typeof MutationObserver === 'undefined' ? null : new MutationObserver(watchNotes)
    if (notesArea.current !== null) arrivals?.observe(notesArea.current, { childList: true })
    watchNotes()
    window.addEventListener('resize', update)
    return () => {
      observer.disconnect()
      arrivals?.disconnect()
      window.removeEventListener('resize', update)
    }
  }, [hasInspector])

  return (
    <div className="mas-frame" ref={root}>
      <div className="mas-frame__titlebar" ref={titleArea}>
        {titleBar}
      </div>
      <div className="mas-frame__rail">{rail}</div>
      <div className="mas-frame__main">
        <div className="mas-frame__context" ref={contextArea}>
          {contextBar}
        </div>
        <div className="mas-frame__body" data-inspector={hasInspector || undefined}>
          <main className="mas-frame__workspace">{children}</main>
          {hasInspector ? (
            <div className="mas-frame__inspector" ref={inspectorArea}>
              <div className="mas-frame__inspector-content" ref={inspectorContent}>
                {inspector}
              </div>
            </div>
          ) : null}
        </div>
        <div className="mas-frame__activity" ref={activityArea}>
          {activity}
        </div>
      </div>
      <div className="mas-frame__notes" ref={notesArea}>
        {notifications}
      </div>
    </div>
  )
}
