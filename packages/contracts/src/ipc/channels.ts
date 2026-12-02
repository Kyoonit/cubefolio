// The constants the preload script needs, without zod (imported as @mas/contracts/ipc/channels, so
// that the sandboxed preload bundle stays small). envelope.ts re-exports them.

/** Electron channels between the window (preload) and the main process. */
export const IPC_CHANNELS = {
  /** ipcRenderer.invoke: one request, one response. */
  invoke: 'mas:invoke',
  /** webContents.send: events, from the engine or the main process. */
  event: 'mas:event',
} as const

/** Raised when an envelope, a command or an event changes in a way older code cannot read. */
export const IPC_PROTOCOL_VERSION = 1
