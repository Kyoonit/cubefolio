// The preload script of the window, sandboxed (CommonJS bundle): exposes `window.mas` and nothing
// else; ipcRenderer itself never reaches the page (wave 07, section 6.3).
import { contextBridge, ipcRenderer } from 'electron'
import { createBridge } from './bridge.ts'

contextBridge.exposeInMainWorld(
  'mas',
  createBridge({
    invoke: (channel, request) => ipcRenderer.invoke(channel, request),
    on: (channel, listener) => void ipcRenderer.on(channel, listener),
  }),
)
