// Where the Frame puts the inspector: beside the content on a wide workspace, under it otherwise
// (styles/layout.css, the `64em` container query, which sets --mas-inspector-beside). A screen whose
// content is very long (the Explorer's grid) reads it to show its sheet in the page instead of
// after the whole content. Outside the frame (a test, the demonstration page) it says "beside".
import { useEffect, useState } from 'react'

/** The inspector sits beside the content now. */
export function inspectorBeside(): boolean {
  if (typeof document === 'undefined') return true
  const body = document.querySelector('.mas-frame__body')
  if (body === null) return true
  return getComputedStyle(body).getPropertyValue('--mas-inspector-beside').trim() === '1'
}

/** `inspectorBeside()`, followed through window, workspace and text size changes. */
export function useInspectorBeside(): boolean {
  const [beside, setBeside] = useState(inspectorBeside)
  useEffect(() => {
    const update = (): void => setBeside(inspectorBeside())
    update()
    window.addEventListener('resize', update)
    // The text size moves the threshold (in em) without resizing the window; it reflows the page.
    const main = document.querySelector('.mas-frame__main')
    const observer = typeof ResizeObserver === 'undefined' || main === null ? null : new ResizeObserver(update)
    if (main !== null) observer?.observe(main)
    return () => {
      window.removeEventListener('resize', update)
      observer?.disconnect()
    }
  }, [])
  return beside
}
