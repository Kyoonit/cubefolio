// The native modal <dialog> driven by an `open` prop: shown with showModal() (the keyboard stays
// inside, Escape cancels), closed when `open` turns false. A dialog taller than the window leaves
// the fixed centre for the page, from where it was opened, so the page scrolls to the rest of it
// (docs/UI_DESIGN.md, section 5, rule 2: a dialog never scrolls inside). Same placement as
// ConfirmDialog.
import { type RefObject, useEffect, useRef } from 'react'

export function useModalDialog(open: boolean): RefObject<HTMLDialogElement | null> {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    if (element === null) return
    if (open && !element.open) element.showModal()
    if (!open && element.open) element.close()
  }, [open])
  useEffect(() => {
    const element = dialog.current
    if (element === null || !open || typeof ResizeObserver === 'undefined') return
    const top = window.scrollY + 16
    const place = (): void => {
      const tall = element.offsetHeight + 32 > window.innerHeight
      element.toggleAttribute('data-tall', tall)
      if (tall) element.style.setProperty('--mas-dialog-top', `${top}px`)
      else element.style.removeProperty('--mas-dialog-top')
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(element)
    window.addEventListener('resize', place)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', place)
      element.removeAttribute('data-tall')
    }
  }, [open])
  return dialog
}
