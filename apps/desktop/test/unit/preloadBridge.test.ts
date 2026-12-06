// bridge.pathForFile (wave U6B): the path on disk of a file dropped on the window, from Electron's
// webUtils.getPathForFile; '' for anything that has none, never an exception across the context bridge.
import { describe, expect, it, vi } from 'vitest'

const getPathForFile = vi.fn((file: { name: string }) => {
  if (file.name === 'web.jar') throw new TypeError('not a file of the disk')
  return `D:\\Mods\\${file.name}`
})
vi.mock('electron', () => ({ webUtils: { getPathForFile } }))

const { createBridge } = await import('../../src/preload/bridge.ts')

const ipc = { invoke: () => Promise.resolve(null), on: () => undefined }

describe('pathForFile', () => {
  it("gives the path Electron's webUtils knows for a dropped file", () => {
    const bridge = createBridge(ipc)
    expect(bridge.pathForFile({ name: 'ruby.jar' })).toBe('D:\\Mods\\ruby.jar')
    expect(getPathForFile).toHaveBeenCalledTimes(1)
  })

  it('gives an empty path for a file not on disk and for anything that is not a file', () => {
    const bridge = createBridge(ipc)
    expect(bridge.pathForFile({ name: 'web.jar' })).toBe('')
    expect(bridge.pathForFile('D:\\Mods\\ruby.jar')).toBe('')
    expect(bridge.pathForFile(null)).toBe('')
  })

  it('takes another source of paths, so that it runs without Electron', () => {
    const bridge = createBridge(
      ipc,
      () => 0,
      () => 'E:\\x.jar',
    )
    expect(bridge.pathForFile({ name: 'x.jar' })).toBe('E:\\x.jar')
  })
})
