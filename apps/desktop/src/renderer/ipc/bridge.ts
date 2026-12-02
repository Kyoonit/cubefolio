// Where the window finds its bridge: `window.mas`, exposed by the preload script. The window never
// builds one itself; the simulated engine (src/renderer/testing/) is injected by the test and
// demonstration entry points instead.
import { type MasBridge } from '@mas/contracts/ipc'

/** True when `value` has the shape of a MasBridge (the preload script is the only author of one). */
export function isMasBridge(value: unknown): value is MasBridge {
  return (
    typeof value === 'object' &&
    value !== null &&
    'protocolVersion' in value &&
    typeof value.protocolVersion === 'number' &&
    'invoke' in value &&
    typeof value.invoke === 'function' &&
    'on' in value &&
    typeof value.on === 'function'
  )
}

/** The bridge the preload script exposed on `scope` (the window by default), or null without one. */
export function findBridge(scope: object = globalThis): MasBridge | null {
  const candidate: unknown = 'mas' in scope ? scope.mas : undefined
  return isMasBridge(candidate) ? candidate : null
}
