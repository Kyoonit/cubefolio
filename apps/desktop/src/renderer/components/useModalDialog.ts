// The native modal <dialog> driven by an `open` prop, shared by every dialog of the window
// (ConfirmDialog, ShortcutsHelp). Shown with showModal() (the keyboard stays inside), closed when
// `open` turns false. While it is open the page behind is locked (scrollLock.ts). Escape and a click
// on the backdrop (outside the box, and not the end of a drag that began inside it) both ask to
// dismiss through `onDismiss`; the owner decides whether it may close (a busy dialog does not).
// Focus goes back to the element that had it when the dialog opened. The dialog element is the
// full-window layer around the box (`.mas-dialog__panel`): when the box is taller than the window
// the layer scrolls, the page does not (docs/UI_DESIGN.md, section 5, rule 2).
import { type RefObject, useEffect, useRef } from 'react'
import { createScrollLock, type ScrollLock } from './scrollLock.ts'

let page: ScrollLock | null = null

/** The lock of the real page (the one `<html>` scrolls), shared by every dialog, created on first use. */
function pageScrollLock(): ScrollLock {
  page ??= createScrollLock({
    style: document.documentElement.style,
    scrollTop: () => window.scrollY,
    scrollTo: (top) => window.scrollTo({ top, behavior: 'instant' }),
    hasScrollbar: () => window.innerWidth - document.documentElement.clientWidth > 0,
  })
  return page
}

/** `onDismiss` returns `false` to refuse (a busy dialog); any other result means the owner closes it. */
export function useModalDialog(open: boolean, onDismiss?: () => unknown): RefObject<HTMLDialogElement | null> {
  const dialog = useRef<HTMLDialogElement>(null)
  const dismiss = useRef(onDismiss)
  useEffect(() => {
    dismiss.current = onDismiss
  })

  useEffect(() => {
    const element = dialog.current
    if (element === null || !open) return undefined
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const release = pageScrollLock().acquire()
    if (!element.open) element.showModal()
    // The first button may sit at the foot of a tall box: start the layer from the title.
    element.scrollTop = 0

    // The layer around the box is the dialog itself: a press and a release both there = the backdrop.
    let pressedOnBackdrop = false
    const onPointerDown = (event: PointerEvent): void => {
      pressedOnBackdrop = event.target === element
    }
    const onClick = (event: MouseEvent): void => {
      const hit = pressedOnBackdrop && event.target === element
      pressedOnBackdrop = false
      if (hit) dismiss.current?.()
    }
    const onCancel = (event: Event): void => {
      event.preventDefault()
      dismiss.current?.()
    }
    // Chromium's close watcher closes a modal dialog on a second Escape without a cancellable
    // `cancel`. The state still says open then: a refused dialog is shown again, an accepted one is
    // closed by its owner (the cleanup below puts the lock and the focus back).
    const onClose = (): void => {
      const refused = dismiss.current === undefined || dismiss.current() === false
      if (refused && !element.open) {
        element.showModal()
        element.scrollTop = 0
      }
    }
    element.addEventListener('pointerdown', onPointerDown)
    element.addEventListener('click', onClick)
    element.addEventListener('cancel', onCancel)
    element.addEventListener('close', onClose)
    return () => {
      element.removeEventListener('pointerdown', onPointerDown)
      element.removeEventListener('click', onClick)
      element.removeEventListener('cancel', onCancel)
      element.removeEventListener('close', onClose)
      if (element.open) element.close()
      release()
      if (opener?.isConnected === true) opener.focus({ preventScroll: true })
    }
  }, [open])

  return dialog
}
