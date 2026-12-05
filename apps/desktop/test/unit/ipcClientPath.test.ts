// IpcClient.pathForFile (wave U6B): the window asks its client, never `window.mas`, for the path of a
// dropped file, so the real window (preload bridge) and the development pages (simulated engine) take
// the same path; a bridge without pathForFile (an older preload) or one that throws gives ''.
import { IPC_PROTOCOL_VERSION, type MasBridge } from '@mas/contracts/ipc'
import { describe, expect, it } from 'vitest'
import { createIpcClient } from '../../src/renderer/ipc/ipcClient.ts'

const bridge = (pathForFile?: (file: unknown) => string): MasBridge =>
  ({
    protocolVersion: IPC_PROTOCOL_VERSION,
    invoke: () => Promise.resolve({ id: 'x', ok: true, result: null }),
    on: () => () => undefined,
    ...(pathForFile === undefined ? {} : { pathForFile }),
  }) as unknown as MasBridge

describe('IpcClient.pathForFile', () => {
  it("gives the bridge's path of a dropped file", () => {
    const client = createIpcClient(bridge((file) => `D:\\Mods\\${(file as { name: string }).name}`))
    expect(client.pathForFile({ name: 'ruby.jar' } as File)).toBe('D:\\Mods\\ruby.jar')
  })

  it('gives an empty path without pathForFile, or when the bridge throws', () => {
    expect(createIpcClient(bridge()).pathForFile({ name: 'a.jar' } as File)).toBe('')
    const throwing = createIpcClient(
      bridge(() => {
        throw new Error('no')
      }),
    )
    expect(throwing.pathForFile({ name: 'a.jar' } as File)).toBe('')
  })
})
