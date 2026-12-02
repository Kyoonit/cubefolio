// Size and position of the application window, kept by the main process in
// <configDir>/window-state.json (docs/UI_DESIGN.md, section 7). Internal file: nothing else reads it.
import { z } from 'zod'

export const WINDOW_STATE_FILE = 'window-state.json'

export const WindowStateSchema = z.object({
  version: z.literal(1),
  x: z.int(),
  y: z.int(),
  width: z.int().min(1),
  height: z.int().min(1),
  maximized: z.boolean(),
})
export type WindowState = z.infer<typeof WindowStateSchema>
