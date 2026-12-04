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
// heights as CSS variables (--mas-contextbar-height, --mas-activity-height, --mas-notes-height):
// notifications sit above the band, and the page keeps room under its content for them, so that a
// notice never hides a control the page cannot scroll out from under it. Beside the content, the
// inspector sticks under the context bar while it fits between them and the notices
// (data-sticky="true"). An inspector with a pinned block (`data-mas-pin`, layout/Inspector.tsx: the
// preview of the explorer's sheet) keeps that block stuck instead, the rest following in the page
// flow under it (data-sticky="pin", D-140); a block that does not fit either scrolls with the page.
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

/** The block of the inspector that stays in view (layout/Inspector.tsx), if it has one. */
function pinOf(content: HTMLElement | null): HTMLElement | null {
  return content?.querySelector<HTMLElement>('[data-mas-pin]') ?? null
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
        const room = window.innerHeight - top - bottom - notes
        const pin = pinOf(inspectorContent.current)
        // The pinned block counts what it holds, even past its box (an error, wrapped labels).
        let sticky = height(inspectorContent.current) <= room ? 'true' : 'false'
        if (pin !== null) sticky = Math.max(height(pin), pin.scrollHeight) <= room + 1 ? 'pin' : 'false'
        if (aside.dataset['sticky'] !== sticky) aside.dataset['sticky'] = sticky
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
    // The pinned block comes with the sheet of each selection: followed as it is drawn again.
    let pinned: HTMLElement | null = null
    const watchPin = (): void => {
      const pin = pinOf(inspectorContent.current)
      if (pin === pinned) return
      if (pinned !== null) observer.unobserve(pinned)
      pinned = pin
      if (pin !== null) observer.observe(pin)
      update()
    }
    const redraws = typeof MutationObserver === 'undefined' ? null : new MutationObserver(watchPin)
    if (inspectorContent.current !== null) {
      redraws?.observe(inspectorContent.current, { childList: true, subtree: true })
    }
    watchPin()
    window.addEventListener('resize', update)
    return () => {
      observer.disconnect()
      arrivals?.disconnect()
      redraws?.disconnect()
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
