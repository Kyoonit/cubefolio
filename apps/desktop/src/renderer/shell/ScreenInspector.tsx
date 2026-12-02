// The inspector of a screen: <ScreenInspector><Inspector title=…>…</Inspector></ScreenInspector>.
// Its content goes into the Frame's inspector slot (on the right on a wide window, under the
// content otherwise). Outside the shell (a test, the demonstration page) it renders nothing.
import { type ReactNode, useContext, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { InspectorSlotContext } from './inspectorSlot.ts'

export function ScreenInspector({ children }: { readonly children: ReactNode }) {
  const slot = useContext(InspectorSlotContext)
  const register = slot?.register
  useEffect(() => register?.(), [register])
  if (slot === null || slot.target === null) return null
  return createPortal(children, slot.target)
}
