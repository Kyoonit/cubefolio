// How a screen fills the inspector of the window (docs/UI_DESIGN.md, section 2): the shell owns the
// Frame and its inspector slot; a screen renders <ScreenInspector> wherever it likes, and its
// content is portalled into the slot. While no screen registers, the Frame has no inspector at all
// (the workspace takes the width), as on Settings (D-75).
import { createContext } from 'react'

export interface InspectorSlot {
  /** The element of the Frame's inspector slot; null until the slot is drawn. */
  readonly target: HTMLElement | null
  /** A screen wants the inspector; returns the release, called when it no longer does. */
  readonly register: () => () => void
}

export const InspectorSlotContext = createContext<InspectorSlot | null>(null)
